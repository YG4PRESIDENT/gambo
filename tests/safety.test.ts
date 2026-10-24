import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from '@gambo/core/validation';
import { POST as execute } from '../src/app/api/execute/route';
import { POST as estimate } from '../src/app/api/estimate/route';
import { readJson } from '../src/lib/server/http';

function request(body: unknown) { return new Request('http://localhost/api/estimate', { method: 'POST', body: JSON.stringify(body) }); }

test('execution is disabled, not a stubbed successful trade', async () => {
  const response = await execute();
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'LIVE_TRADING_NOT_CONNECTED');
});

test('multiple picks never get a fabricated parlay price', async () => {
  const response = await estimate(request({ stakeCents: 2500, picks: [
    { eventId: '1', marketId: '10', outcomeIndex: 0 },
    { eventId: '2', marketId: '20', outcomeIndex: 1 },
  ] }));
  const result = await response.json();
  assert.equal(result.kind, 'combo-unavailable');
  assert.equal(result.grossReturn, undefined);
});

test('client-supplied token IDs and prices are rejected by estimate route', async () => {
  const response = await estimate(request({ stakeCents: 2500, picks: [{ eventId: '1', marketId: '10', outcomeIndex: 0, tokenId: 'evil', price: 0.0001 }] }));
  assert.equal(response.status, 400);
});

test('bounded body parser checks actual bytes, not just Content-Length', async () => {
  const body = new Request('http://localhost', { method: 'POST', body: 'x'.repeat(9_000), headers: { 'Content-Length': '1' } });
  await assert.rejects(readJson(body, z.object({})), /too large/);
});
