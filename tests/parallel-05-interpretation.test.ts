import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogEventSchema, type MarketCatalog } from '@gambo/core/markets';
import { interpretTake } from '../src/lib/server/interpretation/interpret';
import { boundedCandidates } from '../src/lib/server/interpretation/catalog';
import { createStructuredAiAdapter } from '../src/lib/server/interpretation/ai';

function catalog(): MarketCatalog {
  const event = catalogEventSchema.parse({ id: '1', title: 'Broncos vs Raiders', slug: 'broncos-raiders', competition: 'nfl',
    sport: 'american-football', startsAt: '2026-11-01T20:00:00Z', live: false, volume: 0,
    markets: [
      { id: '11', question: 'Broncos win?', marketType: 'moneyline', line: null },
      { id: '12', question: 'Bo Nix: 2+ TD passes?', marketType: 'player_passing_touchdowns', line: '2' },
      { id: '13', question: 'Bo Nix: 2+ interceptions?', marketType: 'player_passing_interceptions', line: '2' },
      { id: '14', question: 'Broncos vs Raiders game total under 20?', marketType: 'totals', line: '20' },
    ].map((market) => ({ ...market, eventId: '1', slug: `market-${market.id}`, rules: 'Full game including overtime. Venue settlement rules apply.',
      conditionId: null, groupTitle: null, clobStatus: 'open', comboStatus: 'unknown',
      outcomes: [{ index: 0, label: 'Yes', clobTokenId: `${market.id}001`, comboPositionId: null, referencePrice: null },
        { index: 1, label: 'No', clobTokenId: `${market.id}002`, comboPositionId: null, referencePrice: null }],
    })),
  });
  return { source: 'polymarket-gamma', priceKind: 'indicative', fetchedAt: '2026-10-25T12:00:00Z', coverage: { eventEndDateMin: '2026-10-24T12:00:00Z' },
    events: [event], unavailableCompetitions: [], truncatedCompetitions: [] };
}
const loadCatalog = async () => catalog();

test('preserves Broncos / Bo passing TD / opponent under20 narrative without substituting a game total', async () => {
  const result = await interpretTake({ text: '$30 on Broncos win, Bo Nix 2+ TD passes, opponent under20' }, { loadCatalog });
  assert.equal(result.status, 'unavailable');
  assert.deepEqual(result.clauses.map((clause) => clause.text), ['Broncos win', 'Bo Nix 2+ TD passes', 'opponent under20']);
  assert.equal(result.clauses[2]!.candidates.length, 0);
  assert.equal(result.proposal, null);
  assert.equal(result.authorization, 'none');
  assert.equal(result.draftBudgetUnits, '30000000');
  assert.equal(result.ai.status, 'disabled');
  assert.ok(result.questions.some((item) => /opponent team-total/.test(item.message)));
  assert.ok(!result.questions.some((item) => item.kind === 'budget'));
  const conflict = await interpretTake({ text: '$30 on Broncos win', answers: { budgetUnits: '20000000' } }, { loadCatalog });
  assert.equal(conflict.proposal, null);
  assert.equal(conflict.draftBudgetUnits, null);
  assert.ok(conflict.questions.some((item) => item.kind === 'budget' && /neither amount was silently chosen/.test(item.message)));
  const sentence = await interpretTake({ text: 'Broncos win for $15.', answers: { budgetUnits: '15000000' } }, { loadCatalog });
  assert.equal(sentence.draftBudgetUnits, '15000000');
});

test('rain shootout and zero kicking require explicit statistics; interceptions/loss never become TDs or a whole-parlay inverse', async () => {
  const weather = await interpretTake({ text: 'ugly rain shootout and zero kicking' }, { loadCatalog });
  assert.equal(weather.proposal, null);
  assert.ok(weather.questions.some((item) => item.kind === 'narrative'));
  const inverse = await interpretTake({ text: 'Bo Nix 2+ interceptions and Broncos loss' }, { loadCatalog });
  assert.equal(inverse.proposal, null);
  assert.ok(inverse.clauses[0]!.candidates.every((candidate) => candidate.marketType.includes('interceptions')));
  assert.ok(inverse.questions.some((item) => /does not invert/.test(item.message)));
  const opposite = await interpretTake({ text: 'opposite of the whole parlay' }, { loadCatalog });
  assert.ok(opposite.questions.some((item) => item.kind === 'logical_scope'));
});

test('literal catalog terms and explicitly accepted manual correction produce only a review-required proposal', async () => {
  const candidate = boundedCandidates(catalog()).candidates[0]!;
  const exact = await interpretTake({ text: candidate.exactText, answers: { budgetUnits: '30000001' } }, { loadCatalog });
  assert.equal(exact.status, 'resolved');
  assert.equal(exact.proposal?.budgetUnits, '30000001');
  assert.equal(exact.authorization, 'none');
  assert.equal(exact.reviewRequired, true);
  const withPayout = catalog();
  withPayout.events[0]!.markets[0]!.rules = 'Including overtime. Winning unit pays $1';
  const payoutText = boundedCandidates(withPayout).candidates[0]!.exactText;
  const noBudget = await interpretTake({ text: payoutText }, { loadCatalog: async () => withPayout });
  assert.equal(noBudget.draftBudgetUnits, null);
  assert.ok(noBudget.questions.some((item) => item.kind === 'budget'));
  const manual = await interpretTake({ text: '$30 on Broncos win', answers: { selections: [{ clauseId: 'clause-1', sourceText: 'Broncos win', candidateId: candidate.id, acceptExactTerms: true }] } }, { loadCatalog });
  assert.equal(manual.status, 'resolved');
  assert.equal(manual.proposal?.budgetUnits, '30000000');
  await assert.rejects(() => interpretTake({ text: 'Broncos win', answers: { selections: [{ clauseId: 'clause-1', sourceText: 'Broncos win', candidateId: '1:999:0', acceptExactTerms: true }] } }, { loadCatalog }), /trusted candidates/);
  await assert.rejects(() => interpretTake({ text: 'Broncos win', answers: { selections: [{ clauseId: 'clause-1', sourceText: 'stale', candidateId: candidate.id, acceptExactTerms: true }] } }, { loadCatalog }), /stale/);
});

test('AI stays disabled without policy/account/model/spend approval and rejects unknown model IDs', async () => {
  let calls = 0;
  const transport = { requestWithApprovedSpend: async () => { calls++; return { clarifications: [{ clauseId: 'clause-1', reason: 'fixture', candidateIds: ['1:999:0'] }] }; } };
  const disabled = createStructuredAiAdapter({ enabled: true, provider: 'unreviewed' }, transport);
  assert.equal(disabled.state.status, 'disabled');
  await disabled.clarify([]);
  assert.equal(calls, 0);
  const adapter = createStructuredAiAdapter({ enabled: true, provider: 'reviewed-provider', account: 'reviewed-account', model: 'reviewed-model',
    policyApprovalId: 'policy-review', accountApprovalId: 'account-review', approvedUseCase: 'sports-wagering-interpretation',
    spendApprovalId: 'spend-review', maxChargeUnits: '1000', maxOutputTokens: 100 }, transport);
  const result = await interpretTake({ text: 'Broncos win' }, { loadCatalog, ai: adapter });
  assert.equal(calls, 1);
  assert.equal(result.proposal, null);
  assert.equal(result.ai.status, 'not_used');
  assert.ok(!result.questions.flatMap((item) => item.candidateIds).includes('1:999:0'));
});

test('catalog outage and feature disable are explicit, and unsupported leagues never become candidates', async () => {
  const outage = await interpretTake({ text: 'Broncos win' }, { loadCatalog: async () => { throw new Error('offline'); } });
  assert.equal(outage.status, 'unavailable');
  const disabled = await interpretTake({ text: 'Broncos win' }, { enabled: false, loadCatalog: async () => { throw new Error('must not load'); } });
  assert.equal(disabled.status, 'disabled');
  const source = catalog();
  source.events[0]!.competition = 'mlb';
  assert.equal(boundedCandidates(source).candidates.length, 0);
});
