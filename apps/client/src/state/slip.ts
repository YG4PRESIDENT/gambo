import { useEffect, useSyncExternalStore } from 'react';
import * as Crypto from 'expo-crypto';
import { createDraft, reviseDraft, draftRevisionSchema, assertQuoteMatchesDraft, type DraftRevision, type BuyQuote } from '@gambo/core/bets';
import { blankSlip, decodeSlip, editedSlipEditor, editorInput, restoredOwnedSlip, type Editor, type SavedSlip, type Selection } from './slip-model';
import { acknowledgeOperation, terminalAcknowledgementSchema } from '@gambo/core/operations';
import { acknowledgeBasket } from '@gambo/core/basket-signing';
export type { Selection } from './slip-model';
import { observeSlipChanges, readSlipBytes, writeSlipBytes } from '../storage/slip';
import { apiV1Request } from '../api';
import { squadBindingSchema, type SquadBinding } from '@gambo/core/squads';

type Snapshot = SavedSlip & { ready: boolean; saving: boolean; error: string; version: number; contextEpoch: number; contextLoading: boolean; quote: BuyQuote | null };
const emptyEditor = (): Editor => ({ text: '', stake: '20', mode: 'single', selections: [], basketConsent: false });
let snapshot: Snapshot = { schema: 1, editor: emptyEditor(), revisions: [], synced: null, pending: null, ready: false, saving: false, error: '', version: 0, contextEpoch: 0, contextLoading: false, quote: null };
const listeners = new Set<() => void>();
let hydration: Promise<void> | null = null;
let writes: Promise<void> = Promise.resolve();
let synchronizations: Promise<unknown> = Promise.resolve();
let observing = false;
function emit(next: Snapshot) { snapshot = next; listeners.forEach((listener) => listener()); }
function persisted(state: Snapshot): SavedSlip { return { schema: 1, editor: state.editor, revisions: state.revisions, synced: state.synced, pending: state.pending, terminal: state.terminal ?? null, squad: state.squad ?? null }; }
export async function hydrateSlip(): Promise<void> {
  if (hydration) return hydration;
  if (!observing) {
    observeSlipChanges(() => {
      hydration = null;
      emit({ ...snapshot, ready: false, quote: null, contextEpoch: snapshot.contextEpoch + 1, error: 'Another browser tab changed this slip. Close the other tab, then retry restore; no new purchase is allowed.' });
    });
    observing = true;
  }
  hydration = (async () => {
    try {
      const raw = await readSlipBytes();
      emit({ ...snapshot, ...(raw ? decodeSlip(raw) : {}), ready: true, error: '', quote: null });
    } catch (error) {
      // Do not overwrite an unreadable slip with a blank editor.
      emit({ ...snapshot, ready: false, error: error instanceof Error ? error.message : 'Could not restore the saved slip.' });
      hydration = null;
    }
  })();
  return hydration;
}
function commit(patch: Partial<SavedSlip>): Promise<void> {
  if (!snapshot.ready) return Promise.reject(new Error('Restore the saved slip before editing.'));
  const next = { ...snapshot, ...patch, version: snapshot.version + 1, quote: null, saving: true, error: '' };
  const bytes = JSON.stringify(persisted(next));
  const version = next.version;
  emit(next);
  const write = writes.catch(() => undefined).then(() => writeSlipBytes(bytes));
  writes = write;
  void write.then(() => { if (snapshot.version === version) emit({ ...snapshot, saving: false }); }, (error: unknown) => {
    if (snapshot.version === version) emit({ ...snapshot, saving: false, error: error instanceof Error ? error.message : 'This slip was not saved.' });
  });
  return write;
}
export function useSlip(): Snapshot {
  const state = useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => snapshot, () => snapshot);
  useEffect(() => { void hydrateSlip(); }, []);
  return state;
}
export const getSlip = () => snapshot;
export async function flushSlip(): Promise<void> { await writes; if (snapshot.error) throw new Error(snapshot.error); }
export async function editSlip(patch: Partial<Editor>): Promise<void> {
  return commit({ editor: editedSlipEditor(snapshot, patch) });
}
// Synchronous exclusion BEFORE the first remote context read. This is not a
// financial marker and never clears/replaces an original money operation.
export async function withSlipContextLoad<T>(work: (current: () => boolean) => Promise<T>): Promise<T> {
  if (snapshot.contextLoading) throw new Error('Wait for the original room context to load.');
  const epoch = snapshot.contextEpoch + 1;
  emit({ ...snapshot, contextLoading: true, quote: null, contextEpoch: epoch });
  try { return await work(() => snapshot.contextEpoch === epoch); }
  finally { emit({ ...snapshot, contextLoading: false }); }
}
export async function loadSquadSlip(editor: Editor, squad: SquadBinding, current: () => boolean = () => true): Promise<void> {
  await flushSlip();
  if (!current()) throw new Error('The original account or room context changed.');
  if (snapshot.pending) throw new Error('Reconcile your original purchase first.');
  await commit({ editor, squad: squadBindingSchema.parse(squad), revisions: [], synced: null, pending: null, terminal: null });
}
export async function detachSquadSlip(): Promise<void> {
  if (snapshot.pending) throw new Error('Reconcile your original purchase first.');
  await commit({ squad: null, revisions: [], synced: null, terminal: null });
}
export async function sealSlip(): Promise<DraftRevision> {
  const epoch = snapshot.contextEpoch;
  if (snapshot.contextLoading) throw new Error('Wait for the exact incoming room context before Lock In.');
  await flushSlip();
  if (snapshot.contextLoading || snapshot.contextEpoch !== epoch) throw new Error('The reviewed slip context changed.');
  const input = editorInput(snapshot.editor);
  const previous = snapshot.revisions.at(-1);
  const runtime = { randomUUID: Crypto.randomUUID, now: () => new Date() };
  const candidate = previous ? reviseDraft(previous, input, previous.revision, runtime) : createDraft(input, null, runtime);
  if (previous && JSON.stringify(previous.input) === JSON.stringify(candidate.input)) return previous;
  await commit({ revisions: [...snapshot.revisions, candidate] });
  return candidate;
}
export function synchronizeSlip(token: string, guard: () => boolean): Promise<DraftRevision> {
  const task = synchronizations.catch(() => undefined).then(() => synchronizeOwnedSlip(token, guard));
  synchronizations = task;
  return task;
}
async function synchronizeOwnedSlip(token: string, guard: () => boolean): Promise<DraftRevision> {
  const chain = [...snapshot.revisions];
  if (!chain.length) throw new Error('Save a reviewed draft first.');
  const binding = snapshot.synced;
  if (binding) {
    // A local owner binding is not proof that the current login owns this draft.
    const result = await apiV1Request<{ draft: DraftRevision }>(`/api/v1/drafts/${chain[0]!.draftId}`, { token });
    const remote = draftRevisionSchema.parse(result.draft);
    const known = chain[binding.revision - 1];
    if (!guard() || !known || remote.ownerId !== binding.ownerId || remote.id !== known.id || JSON.stringify(remote.input) !== JSON.stringify(known.input)) throw new Error('Owner/revision conflict. Sign in with the original account; your local slip was retained.');
  }
  for (const local of chain) {
    if (!guard()) throw new Error('Account or slip changed. Review again.');
    const acknowledged = snapshot.synced?.revision ?? 0;
    if (local.revision <= acknowledged) continue;
    let result: { draft: DraftRevision };
    try {
      result = await apiV1Request<{ draft: DraftRevision }>(acknowledged ? `/api/v1/drafts/${local.draftId}` : '/api/v1/drafts', {
        token, body: acknowledged ? { revision: local, expectedRevision: acknowledged } : { revision: local },
      });
    } catch (error) {
      // A timed-out draft write may have committed. Read it, never invent a new revision/id.
      try { result = await apiV1Request<{ draft: DraftRevision }>(`/api/v1/drafts/${local.draftId}`, { token }); }
      catch { throw error; }
    }
    const remote = draftRevisionSchema.parse(result.draft);
    if (!guard()) throw new Error('Account or slip changed. Review again.');
    if (!remote.ownerId || remote.id !== local.id || remote.draftId !== local.draftId || remote.revision !== local.revision || JSON.stringify(remote.input) !== JSON.stringify(local.input) || (snapshot.synced && snapshot.synced.ownerId !== remote.ownerId)) throw new Error('Draft conflict: server revision differs. Your local slip was retained.');
    // Retain guest revision bytes and separately adopt the server's canonical owner/time.
    await commit({ synced: { ownerId: remote.ownerId, revision: remote.revision, canonical: remote } });
  }
  return snapshot.synced?.canonical ?? chain.at(-1)!;
}
export function acceptQuote(raw: unknown, draft: DraftRevision): BuyQuote {
  if (!snapshot.synced || snapshot.synced.revision !== draft.revision || snapshot.revisions.at(-1)?.id !== draft.id || snapshot.pending) throw new Error('This slip is not ready for a new quote.');
  // walletId comes from the authenticated quote, then the signing challenge verifies the actual EOA/Deposit Wallet.
  const walletId = raw && typeof raw === 'object' && 'walletId' in raw ? String(raw.walletId) : '';
  const quote = assertQuoteMatchesDraft(raw, draft, { ownerId: snapshot.synced.ownerId, walletId });
  emit({ ...snapshot, quote });
  return quote;
}
export function clearQuote(): void {
  emit({ ...snapshot, quote: null, contextEpoch: snapshot.contextEpoch + 1,
    editor: snapshot.editor.basketConsent ? { ...snapshot.editor, basketConsent: false } : snapshot.editor });
}
export async function startBlankSlip(expectedVersion: number): Promise<void> {
  await flushSlip();
  if (snapshot.version !== expectedVersion) throw new Error('The local draft changed. Review starting over again.');
  await commit(blankSlip(snapshot));
}
/** Explicit replacement only; the caller confirms discarding local-only edits first. */
export async function restoreOwnedSlip(raw: unknown, selections: Selection[], guard: () => boolean): Promise<void> {
  await flushSlip();
  if (snapshot.pending || !guard()) throw new Error('Current slip/account changed or still needs reconciliation.');
  const restored = restoredOwnedSlip(raw, selections);
  if (encodeURIComponent(JSON.stringify(restored)).length > 192000) throw new Error('This full history exceeds safe device storage. Your current slip was retained.');
  if (snapshot.synced && snapshot.synced.ownerId !== restored.synced!.ownerId) throw new Error('This device has another owner’s slip. Start a blank slip explicitly before switching owners.');
  await commit(restored);
}
export async function acknowledgeTerminal(raw: unknown, guard: () => boolean): Promise<void> {
  await flushSlip();
  if (!snapshot.pending || !snapshot.synced || !guard()) throw new Error('The owned operation context changed.');
  const terminal = terminalAcknowledgementSchema.parse(raw&&typeof raw==='object'&&'mode' in raw&&raw.mode==='basket'
    ? acknowledgeBasket(raw,snapshot.pending,snapshot.synced.ownerId)
    : acknowledgeOperation(raw, snapshot.pending, snapshot.synced.ownerId));
  await commit({ pending: null, terminal });
}
export async function recordSubmission(quoteId: string, challengeId: string): Promise<void> {
  if (snapshot.pending) throw new Error('A submission already needs reconciliation. Do not place another copy.');
  const revision = snapshot.revisions.at(-1);
  if (!revision || snapshot.quote?.id !== quoteId) throw new Error('Quote context changed. Request fresh terms.');
  await commit({ pending: { quoteId, challengeId, draftRevisionId: revision.id, startedAt: new Date().toISOString() }, terminal: null });
}
