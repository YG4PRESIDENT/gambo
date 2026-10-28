import { draftInputSchema, draftRevisionSchema, legSchema, type DraftInput, type DraftRevision, type Leg } from '@gambo/core/bets';
import { formatUnits, parseUnits } from '@gambo/core/money';
import { executionOperationSchema, terminalAcknowledgementSchema, type TerminalAcknowledgement } from '@gambo/core/operations';
import { z } from '@gambo/core/validation';
import { squadBindingSchema, type SquadBinding } from '@gambo/core/squads';

export type Selection = { leg: Leg; label: string; weight: string };
export type Editor = { text: string; stake: string; mode: 'single' | 'combo' | 'basket'; selections: Selection[]; basketConsent: boolean };
export type SavedSlip = { schema: 1; editor: Editor; revisions: DraftRevision[]; synced: { ownerId: string; revision: number; canonical: DraftRevision } | null;
  pending: { quoteId: string; challengeId: string; draftRevisionId: string; startedAt: string } | null;
  terminal?: TerminalAcknowledgement | null; squad?: SquadBinding | null };
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export function decodeSlip(raw: string): SavedSlip {
  const value = JSON.parse(raw) as SavedSlip;
  if (!value || value.schema !== 1 || !value.editor || !Array.isArray(value.revisions)) throw new Error('Unsupported saved slip.');
  const editor = value.editor;
  if (typeof editor.text !== 'string' || editor.text.length > 4000 || typeof editor.stake !== 'string' || editor.stake.length > 40 || !['single', 'combo', 'basket'].includes(editor.mode) || !Array.isArray(editor.selections) || editor.selections.length > 10) throw new Error('Saved slip is invalid.');
  for (const selection of editor.selections) {
    if (!selection || typeof selection !== 'object') throw new Error('Saved selection is invalid.');
    legSchema.parse(selection.leg);
    if (typeof selection.label !== 'string' || selection.label.length > 192000 || typeof selection.weight !== 'string' || !/^\d{0,5}$/.test(selection.weight)) throw new Error('Saved selection is invalid.');
  }
  const revisions = value.revisions.map((revision) => draftRevisionSchema.parse(revision));
  revisions.forEach((revision, index) => {
    if (revision.revision !== index + 1 || (index > 0 && revision.draftId !== revisions[0]!.draftId) || revisions.slice(0, index).some((prior) => prior.id === revision.id)) throw new Error('Saved revision chain is invalid.');
  });
  if (value.synced && (!uuid.test(value.synced.ownerId) || !Number.isInteger(value.synced.revision) || value.synced.revision < 1 || value.synced.revision > revisions.length)) throw new Error('Saved owner binding is invalid.');
  if (value.synced) {
    const canonical = draftRevisionSchema.parse(value.synced.canonical);
    const original = revisions[value.synced.revision - 1]!;
    if (canonical.ownerId !== value.synced.ownerId || canonical.id !== original.id || canonical.draftId !== original.draftId || canonical.revision !== original.revision || JSON.stringify(canonical.input) !== JSON.stringify(original.input)) throw new Error('Saved canonical revision is invalid.');
  }
  if (value.pending && (!uuid.test(value.pending.quoteId) || !uuid.test(value.pending.challengeId) || !revisions.some((revision) => revision.id === value.pending!.draftRevisionId) || !Number.isFinite(Date.parse(value.pending.startedAt)))) throw new Error('Saved submission marker is invalid.');
  const terminal = value.terminal ? terminalAcknowledgementSchema.parse(value.terminal) : null;
  if (terminal && (value.pending || !value.synced || terminal.ownerId !== value.synced.ownerId
    || !revisions.some((revision) => revision.id === terminal.draftRevisionId))) throw new Error('Saved terminal acknowledgement is invalid.');
  // Restore returns an explicit allowlist: no persisted quote, signature or consent is accepted.
  return { schema: 1, terminal, squad: value.squad ? squadBindingSchema.parse(value.squad) : null, editor: { text: editor.text, stake: editor.stake, mode: editor.mode, selections: editor.selections.map((selection) => ({ leg: legSchema.parse(selection.leg), label: selection.label, weight: selection.weight })), basketConsent: false }, revisions, synced: value.synced ?? null, pending: value.pending ?? null };
}
export function blankSlip(current: SavedSlip): SavedSlip {
  if (current.pending) throw new Error('An operation still needs reconciliation. Starting over cannot erase it.');
  return { schema: 1, editor: { text: '', stake: '20', mode: 'single', selections: [], basketConsent: false },
    revisions: [], synced: null, pending: null, terminal: null, squad: null };
}

export const ownedHistorySchema = z.object({
  revisions: z.array(draftRevisionSchema).min(1).max(128),
  blockingOperation: executionOperationSchema.nullable(),
}).strict();
export function restoredOwnedSlip(raw: unknown, selections: Selection[]): SavedSlip {
  const history = ownedHistorySchema.parse(raw);
  if (history.blockingOperation) throw new Error('This saved slip already has an unresolved purchase. Open My Bets and reconcile it; nothing was restored or purchased.');
  const latest = history.revisions.at(-1)!;
  if (!latest.ownerId || history.revisions.some((revision) => revision.ownerId !== latest.ownerId)) throw new Error('Saved draft ownership is inconsistent.');
  if (JSON.stringify(selections.map((selection) => selection.leg)) !== JSON.stringify(latest.input.legs)) throw new Error('Restored selections differ from the exact saved revision.');
  return decodeSlip(JSON.stringify({ schema: 1,
    editor: { text: latest.input.text, stake: formatUnits(BigInt(latest.input.budgetUnits)), mode: latest.input.mode,
      selections, basketConsent: false }, revisions: history.revisions,
    synced: { ownerId: latest.ownerId, revision: latest.revision, canonical: latest }, pending: null, terminal: null }));
}

export function editedSlipEditor(current: SavedSlip, patch: Partial<Editor>): Editor {
  if (current.squad && (patch.selections !== undefined || patch.mode !== undefined)) throw new Error('Detach the Squad slip before changing its locked picks or mode. Your stake is personal.');
  return { ...current.editor, ...patch, basketConsent: patch.basketConsent ?? (!!current.squad && current.editor.basketConsent) };
}

export function editorInput(editor: Editor): DraftInput {
  const common = { text: editor.text, budgetUnits: parseUnits(editor.stake).toString(), legs: editor.selections.map((selection) => selection.leg) };
  if (editor.mode === 'basket') {
    if (!editor.basketConsent) throw new Error('Review independent settlement and confirm the Basket weights again.');
    return draftInputSchema.parse({ ...common, mode: 'basket', weightsBps: editor.selections.map((selection) => Number(selection.weight)) });
  }
  return draftInputSchema.parse({ ...common, mode: editor.mode });
}
