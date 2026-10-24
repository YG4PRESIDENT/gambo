import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTake, encodeTake, parseStake, referenceOf, searchGames, takeSchema, togglePick } from '../src/lib/takes';
import { fixtureGames, makePick } from './fixtures';

const take = { v: 1 as const, text: 'Broncos take this. 🏈 Héritage.', picks: [referenceOf(makePick())], stakeCents: 2500 };

test('public links round trip Unicode without carrying prices, wallet IDs, or receipt claims', () => {
  const code = encodeTake(take);
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeTake(code), take);
  assert.equal(takeSchema.safeParse({ ...take, price: 0.001 }).success, false);
});

test('rejects malformed, huge, unknown-version, and contradictory takes', () => {
  assert.equal(decodeTake('x'.repeat(4_001)), null);
  assert.equal(decodeTake('not/a/link'), null);
  assert.equal(decodeTake(btoa('{"v":42}')), null);
  assert.equal(takeSchema.safeParse({ ...take, text: ' '.repeat(3) }).success, false);
  assert.equal(takeSchema.safeParse({ ...take, picks: [take.picks[0], take.picks[0]] }).success, false);
  assert.equal(takeSchema.safeParse({ ...take, picks: [{ eventId: 'https://bad.example', marketId: '1', outcomeIndex: 0 }] }).success, false);
});

test('strict decimal stake parsing never turns partial or exponent input into money', () => {
  for (const value of ['', '0', '-1', '1e2', '25abc', '1.234', '501', 'Infinity', '0.99']) assert.equal(parseStake(value), null, value);
  assert.equal(parseStake('25'), 2500);
  assert.equal(parseStake('1.05'), 105);
  assert.equal(parseStake('500.00'), 50_000);
});

test('match-winner alternatives replace each other, never form a contradictory combo', () => {
  const broncos = makePick();
  const chiefs = makePick({ key: '1001:1', outcomeIndex: 1, label: 'Chiefs' });
  assert.deepEqual(togglePick([broncos], chiefs), [chiefs]);
  assert.deepEqual(togglePick([broncos], broncos), []);
});

test('caps combinations at three games, but allows replacing a pick at the cap', () => {
  const current = fixtureGames.slice(0, 3).map((game) => game.picks[0]!);
  assert.equal(togglePick(current, fixtureGames[3]!.picks[0]!), current);
  assert.equal(togglePick(current, fixtureGames[0]!.picks[1]!).length, 3);
});

test('opinion search returns related existing games, never invented props or unrelated wins', () => {
  assert.equal(searchGames(fixtureGames, 'Broncos are winning this one')[0]?.id, '101');
  assert.equal(searchGames(fixtureGames, 'Sutton over 1.5 touchdowns').length, 0);
  assert.equal(searchGames(fixtureGames, 'winning tonight').length, 0);
  assert.equal(searchGames(fixtureGames, '').length, 4);
});
