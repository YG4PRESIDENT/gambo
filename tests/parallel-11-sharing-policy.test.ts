import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotDraft, publicSlipSchema } from '../packages/core/src/sharing';
import type { CatalogEvent } from '../packages/core/src/markets';
import { evaluateActionPolicy, type PolicyEvidence } from '../src/lib/server/security/action-policy';
import { appleAssociation, androidAssociation } from '../src/lib/server/associations';

const event: CatalogEvent = {
  id: '1', title: 'Exact fixture', slug: 'fixture', competition: 'nfl', sport: 'american-football',
  startsAt: '2026-10-25T20:00:00Z', live: false, volume: 0,
  markets: [{ id: '2', eventId: '1', question: 'Opponent interceptions over 1.5 in first half?', slug: 'exact-market',
    marketType: 'player-stat', rules: 'First half only. Interceptions, not passing touchdowns.', conditionId: null,
    groupTitle: 'Opponent interceptions', line: '1.5', clobStatus: 'open', comboStatus: 'unknown',
    outcomes: [{ index: 0, label: 'Over', clobTokenId: null, comboPositionId: null, referencePrice: '0.4' },
      { index: 1, label: 'Under', clobTokenId: null, comboPositionId: null, referencePrice: '0.6' }] }],
};
const id = '00000000-0000-4000-8000-000000000011';
const input = { mode: 'single' as const, text: 'PRIVATE take with private information', budgetUnits: '123456789', legs: [{ eventId: '1', marketId: '2', outcomeIndex: 0 }] };

test('public snapshots preserve exact stat/threshold/period/rules but exclude personal and price context', () => {
  const share = snapshotDraft(input, [event], id, '2026-10-25T00:00:00Z');
  assert.equal(share.legs[0]!.question, event.markets[0]!.question);
  assert.equal(share.legs[0]!.rules, event.markets[0]!.rules);
  assert.equal(share.legs[0]!.line, '1.5');
  assert.equal(share.priceKind, 'none');
  const json = JSON.stringify(share);
  for (const forbidden of ['PRIVATE', '123456789', 'budgetUnits', 'referencePrice', 'clobTokenId', 'signature', 'ownerId', 'balance']) assert.equal(json.includes(forbidden), false);
  assert.equal(publicSlipSchema.safeParse({ ...share, signature: 'secret' }).success, false);
  assert.equal(publicSlipSchema.safeParse({ ...share, legs: [{ ...share.legs[0], balance: '1' }] }).success, false);
});

test('sharing refuses absent exact outcomes/rules and never substitutes a similar contract', () => {
  assert.throws(() => snapshotDraft({ ...input, legs: [{ ...input.legs[0]!, outcomeIndex: 9 }] }, [event], id, '2026-10-25T00:00:00Z'));
  assert.throws(() => snapshotDraft(input, [{ ...event, markets: [{ ...event.markets[0]!, rules: null }] }], id, '2026-10-25T00:00:00Z'));
});

test('action evidence is owner-, action- and freshness-specific; an open denial does not deny reads/exits', () => {
  const read: PolicyEvidence = { ownerId: 'owner', action: 'read', decision: 'allow', checkedAt: 1000, expiresAt: 3000, source: 'server-policy-adapter' };
  assert.equal(evaluateActionPolicy('read', 'owner', read, 2000), 'allow');
  assert.equal(evaluateActionPolicy('open', 'owner', { ...read, action: 'open', decision: 'deny' }, 2000), 'deny');
  assert.equal(evaluateActionPolicy('close', 'owner', { ...read, action: 'close' }, 2000), 'allow');
  assert.equal(evaluateActionPolicy('withdraw', 'owner', read, 2000), 'assessment_required');
  assert.equal(evaluateActionPolicy('read', 'other', read, 2000), 'assessment_required');
  assert.equal(evaluateActionPolicy('read', 'owner', read, 3000), 'assessment_required');
  assert.equal(evaluateActionPolicy('open', 'owner', null, 2000), 'assessment_required');
});

test('HTTPS associations require a matching owner-verified origin as well as public app IDs', async () => {
  assert.equal(appleAssociation('ABC123DEF4', 'app.gambo.mobile').status, 503);
  assert.equal(appleAssociation('ABC123DEF4', 'app.gambo.mobile', 'https://links.gambo.app', 'https://other.gambo.app').status, 503);
  const response = appleAssociation('ABC123DEF4', 'app.gambo.mobile', 'https://links.gambo.app', 'https://links.gambo.app');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).applinks.details[0].paths, ['/s/*','/squad/*','/take/*']);
  const fingerprint = Array.from({ length: 32 }, () => 'AB').join(':');
  assert.equal(androidAssociation('app.gambo.mobile', fingerprint).status, 503);
});
