import { draftInputSchema, draftRevisionSchema, legSchema, type DraftInput, type DraftRevision, type Leg } from '@gambo/core/bets';
import { parseUnits } from '@gambo/core/money';

export type Selection = { leg: Leg; label: string; weight: string };
export type Editor = { text: string; stake: string; mode: 'single' | 'combo' | 'basket'; selections: Selection[]; basketConsent: boolean };
export type SavedSlip = { schema: 1; editor: Editor; revisions: DraftRevision[]; synced: { ownerId: string; revision: number; canonical: DraftRevision } | null;
  pending: { quoteId: string; challengeId: string; draftRevisionId: string; startedAt: string } | null };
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
  // Restore returns an explicit allowlist: no persisted quote, signature or consent is accepted.
  return { schema: 1, editor: { text: editor.text, stake: editor.stake, mode: editor.mode, selections: editor.selections.map((selection) => ({ leg: legSchema.parse(selection.leg), label: selection.label, weight: selection.weight })), basketConsent: false }, revisions, synced: value.synced ?? null, pending: value.pending ?? null };
}
export function editorInput(editor: Editor): DraftInput {
  const common = { text: editor.text, budgetUnits: parseUnits(editor.stake).toString(), legs: editor.selections.map((selection) => selection.leg) };
  if (editor.mode === 'basket') {
    if (!editor.basketConsent) throw new Error('Review independent settlement and confirm the Basket weights again.');
    return draftInputSchema.parse({ ...common, mode: 'basket', weightsBps: editor.selections.map((selection) => Number(selection.weight)) });
  }
  return draftInputSchema.parse({ ...common, mode: editor.mode });
}
