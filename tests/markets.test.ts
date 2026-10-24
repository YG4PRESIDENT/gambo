import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGammaEvent } from '../src/lib/server/markets/gamma';
import { legacyGame } from '../src/lib/server/polymarket';
import { rawEvent } from './fixtures';

const context = { competition: 'nfl', seriesId: '12185' } as const;

test('normalizes exact provider outcomes and keeps CLOB and Combo IDs distinct', () => {
  const event = rawEvent();
  const result = normalizeGammaEvent({ ...event, markets: [{ ...event.markets[0], positionIds: ['999111', '999222'], comboStatus: 'enabled' }] }, context)!;
  assert.equal(result.markets[0]?.outcomes[0]?.clobTokenId, '123456');
  assert.equal(result.markets[0]?.outcomes[0]?.comboPositionId, '999111');
  assert.equal(result.markets[0]?.comboStatus, 'enabled');
  assert.equal(result.markets[0]?.rules, 'Including overtime.');
  assert.equal(result.markets[0]?.outcomes[0]?.referencePrice, '0.6');
});

test('accepts live events, spreads, totals, and interception props without substituting markets', () => {
  const base = rawEvent();
  const markets = ['moneyline', 'spreads', 'totals', 'player_passing_interceptions'].map((kind, i) => ({
    ...base.markets[0], id: String(1000 + i), sportsMarketType: kind, question: kind === 'player_passing_interceptions' ? 'Bo Nix: Over 1.5 interceptions?' : kind,
    line: i === 3 ? 1.5 : null,
  }));
  const result = normalizeGammaEvent({ ...base, startTime: '2000-01-01T20:00:00Z', live: true, markets }, context)!;
  assert.equal(result.markets.length, 4);
  assert.equal(result.live, true);
  assert.equal(result.markets[3]?.line, '1.5');
  assert.equal(result.markets[3]?.marketType, 'player_passing_interceptions');
  assert.equal(result.markets[3]?.question, 'Bo Nix: Over 1.5 interceptions?');
});

test('keeps both YES and NO outcomes and marks missing quotes/paused markets honestly', () => {
  const base = rawEvent();
  const result = normalizeGammaEvent({ ...base, startTime: null, markets: [{ ...base.markets[0], acceptingOrders: false,
    outcomes: '["Yes","No"]', outcomePrices: '["NaN","0.4"]', clobTokenIds: 'not-json', comboStatus: 'enabled' }] }, context)!;
  assert.equal(result.startsAt, null);
  assert.equal(result.markets[0]?.clobStatus, 'paused');
  assert.equal(result.markets[0]?.comboStatus, 'unknown');
  assert.deepEqual(result.markets[0]?.outcomes.map((outcome) => outcome.label), ['Yes', 'No']);
  assert.equal(result.markets[0]?.outcomes[0]?.referencePrice, null);
  assert.ok(result.markets[0]?.outcomes.every((outcome) => outcome.clobTokenId === null && outcome.comboPositionId === null));
});

test('fails closed on wrong/missing league membership instead of trusting a slug or caller label', () => {
  const base = rawEvent();
  for (const changes of [{ series: [{ id: '999' }] }, { series: undefined }, { sport: { sport: 'epl' } }, { closed: true }, { active: false }]) {
    assert.equal(normalizeGammaEvent({ ...base, ...changes }, context), null);
  }
  assert.equal(normalizeGammaEvent(base, { competition: 'cfb', seriesId: '12185' }), null);
});

test('invalid/misaligned token IDs never become executable identifiers or Combo eligibility', () => {
  const base = rawEvent();
  const result = normalizeGammaEvent({ ...base, markets: [{ ...base.markets[0], clobTokenIds: '["123456"]',
    positionIds: ['123456', '123456'], comboStatus: 'enabled' }] }, context)!;
  assert.equal(result.markets[0]?.clobStatus, 'paused');
  assert.equal(result.markets[0]?.comboStatus, 'unknown');
  assert.ok(result.markets[0]?.outcomes.every((outcome) => outcome.clobTokenId === null && outcome.comboPositionId === null));
});

test('closed or malformed markets are omitted without dropping valid neighbors', () => {
  const base = rawEvent();
  const result = normalizeGammaEvent({ ...base, markets: [null, { ...base.markets[0], id: '2', closed: true },
    { ...base.markets[0], id: '3', outcomes: 'bad' }, base.markets[0]] }, context)!;
  assert.equal(result.markets.length, 1);
  assert.equal(result.markets[0]?.id, '1001');
});

test('legacy projection remains a read/share compatibility path, not the canonical catalog', () => {
  const event = normalizeGammaEvent(rawEvent(), context)!;
  const game = legacyGame(event)!;
  assert.equal(game.picks[0]?.label, 'Broncos');
  assert.equal(game.picks[1]?.tokenId, '654321');
  assert.equal(game.league, 'nfl');
  assert.equal(legacyGame({ ...event, competition: 'epl' }), null);
});
