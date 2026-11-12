import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGammaEvent } from '../src/lib/server/markets/gamma';
import { createCatalogCandidateRetriever } from '../src/lib/server/markets/retrieval';
import { rawEvent } from './fixtures';

const context = { competition: 'nfl', seriesId: '12185' } as const;
const positions=[((1n<<248n)+(17n<<120n)).toString(),((1n<<248n)+(17n<<120n)+1n).toString()];
function proposition(changes: Record<string, unknown> = {}) {
  const base = rawEvent();
  return normalizeGammaEvent({ ...base, live: true, markets: [{ ...base.markets[0],
    question: 'Bo Nix: Over 1.500 interceptions?', sportsMarketType: 'player_passing_interceptions', line: '1.5',
    description: 'First half only. Excluding overtime.', outcomes: ['Yes', 'No'],
    version: 'v2', positionIds: positions, comboStatus: 'enabled', ...changes,
  }] }, context)!.markets[0]!;
}

test('interceptions, player, exact decimal/operator, first-half rules and NO side survive normalization', () => {
  const market = proposition();
  assert.equal(market.semantics?.statistic, 'passing_interceptions');
  assert.deepEqual(market.semantics?.subject, { kind: 'player', name: 'Bo Nix' });
  assert.deepEqual(market.semantics?.threshold, { operator: 'gt', value: '1.500', source: 'question' });
  assert.equal(market.semantics?.period, 'first_half');
  assert.equal(market.semantics?.resolution.overtime, 'excluded');
  assert.equal(market.semantics?.outcomeMeanings[1]?.kind, 'rejection');
  assert.equal(market.protocolVersion, 'v2');
  assert.equal(market.outcomes[0]?.clobTokenId, positions[0]);
  assert.equal(market.outcomes[0]?.comboPositionId, positions[0]);
  assert.equal(market.comboStatus, 'enabled');
});

test('team totals are never normalized as game totals and ambiguous periods/thresholds fail closed', () => {
  const team = proposition({ question: 'Chiefs: Under 21.5 points?', sportsMarketType: 'team_total', line: '21.5', description: 'Full game including overtime.' });
  assert.deepEqual(team.semantics?.subject, { kind: 'team', name: 'Chiefs' });
  assert.equal(team.semantics?.threshold?.operator, 'lt');
  const wrongScope = proposition({ question: 'Chiefs: Under 21.5 points?', sportsMarketType: 'totals', line: '21.5' });
  assert.equal(wrongScope.semantics?.subject.kind, 'unknown');
  const conflict = proposition({ line: '2.5', description: null });
  assert.equal(conflict.semantics?.threshold, null);
  assert.equal(conflict.semantics?.period, 'unknown');
  assert.ok(conflict.semantics?.issues.includes('question_line_conflict'));
  assert.equal(proposition({ description: 'First half only. Full game including overtime.' }).semantics?.period, 'unknown');
  const wrongStatistic = proposition({ question: 'Bo Nix: Over 1.5 passing touchdowns?' });
  assert.equal(wrongStatistic.semantics?.statistic, 'unknown');
  assert.equal(wrongStatistic.question, 'Bo Nix: Over 1.5 passing touchdowns?');
});

test('ambiguous league membership or cross-event market IDs cannot enter the normalized catalog', () => {
  const base = rawEvent();
  assert.equal(normalizeGammaEvent({ ...base, series: [{ id: '12185' }, { id: '999' }] }, context), null);
  assert.equal(normalizeGammaEvent({ ...base, markets: [{ ...base.markets[0], eventId: '999' }] }, context), null);
});

test('candidate port explicitly bounds fallback coverage and rejects stale observations', async () => {
  const now = Date.parse('2099-01-01T00:00:00Z');
  const event = normalizeGammaEvent(rawEvent(), context)!;
  const retrieve = createCatalogCandidateRetriever({ now: () => now, fallback: async () => ({
    source: 'polymarket-gamma', priceKind: 'indicative', fetchedAt: new Date(now - 1000).toISOString(),
    coverage: { eventEndDateMin: new Date(now - 86400000).toISOString() }, events: [event],
    unavailableCompetitions: ['cfb'], truncatedCompetitions: ['nfl'],
  }) });
  const result = await retrieve.retrieveCandidates({ competition: 'nfl', text: 'Broncos', limit: 1 });
  assert.equal(result.source, 'bounded-gamma-fallback');
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.coverage.truncatedCompetitions, ['nfl']);
  await assert.rejects(retrieve.retrieveCandidates({ maxAgeMs: 500 }), /stale/);
  await assert.rejects(retrieve.retrieveCandidates({ limit: 51 }));
});
