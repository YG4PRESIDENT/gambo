import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDraft, reviseDraft } from '../packages/core/src/bets';
import { decodeSlip, editorInput, type SavedSlip } from '../apps/client/src/state/slip-model';

const legs = [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }, { eventId: '101', marketId: '1002', outcomeIndex: 1 }];
const input = { mode: 'basket' as const, text: 'Denver wins; opponent interceptions over 1.5, first half.', budgetUnits: '9007199254740993000001', legs, weightsBps: [3500, 6500] };
function saved(): SavedSlip {
  const first = createDraft(input);
  const second = reviseDraft(first, { ...input, text: `${input.text} Exact fixture retained.` }, 1);
  return { schema: 1, editor: { text: second.input.text, stake: '9007199254740993.000001', mode: 'basket', basketConsent: true,
    selections: legs.map((leg, index) => ({ leg, label: index === 0 ? 'Denver wins — Yes' : 'Opponent interceptions over 1.5 · First half — No', weight: String(input.weightsBps[index]) })) },
    revisions: [first, second], synced: null, pending: { quoteId: crypto.randomUUID(), challengeId: crypto.randomUUID(), draftRevisionId: second.id, startedAt: new Date().toISOString() } };
}

test('restart preserves exact immutable revisions, semantics and uncertain submission, never quote/consent', () => {
  const original = saved();
  const restored = decodeSlip(JSON.stringify({ ...original, quote: { invented: true }, signature: 'not-authority' }));
  assert.deepEqual(restored.revisions, original.revisions);
  assert.deepEqual(restored.pending, original.pending);
  assert.equal(restored.editor.selections[1]!.label, original.editor.selections[1]!.label);
  assert.equal(restored.editor.basketConsent, false);
  assert.equal('quote' in restored, false);
  assert.equal('signature' in restored, false);
  assert.throws(() => editorInput(restored.editor), /confirm the Basket weights again/);
  assert.deepEqual(editorInput({ ...restored.editor, basketConsent: true }), original.revisions[1]!.input);
});

test('restoration refuses broken revision chains and unbound submission markers rather than resetting a slip', () => {
  const original = saved();
  assert.throws(() => decodeSlip(JSON.stringify({ ...original, revisions: [original.revisions[1]] })), /revision chain/);
  assert.throws(() => decodeSlip(JSON.stringify({ ...original, pending: { ...original.pending, draftRevisionId: crypto.randomUUID() } })), /submission marker/);
  assert.throws(() => decodeSlip('{broken json'));
});

test('mode is never inferred from leg count and Basket weights cannot bypass exact-money validation', () => {
  const editor = saved().editor;
  assert.throws(() => editorInput({ ...editor, mode: 'single' }));
  assert.equal(editorInput({ ...editor, mode: 'combo' }).mode, 'combo');
  assert.throws(() => editorInput({ ...editor, selections: editor.selections.map((selection) => ({ ...selection, weight: '4999' })) }));
  assert.throws(() => editorInput({ ...editor, stake: '1e6' }));
});
