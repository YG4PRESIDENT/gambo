import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashMessage } from 'viem';
import { applySandboxQuote, newSandboxAccount, sandboxPrice, sandboxQuoteSchema, SANDBOX_DOMAIN, SANDBOX_TYPES,
  type SandboxAccount, type SandboxQuote } from '@gambo/core/sandbox';
import { walletBatchSchema } from '@gambo/core/wallet-actions';
import { matchSandboxTake } from '../src/lib/server/sandbox/catalog';
import { assetAmount, dollars, exactDollars } from '../apps/client/src/presentation/money';
import { assertSandboxRequest } from '../src/lib/server/sandbox/runtime';

const owner = `0x${'1'.repeat(40)}`, now = Date.now();
function review(kind: SandboxQuote['kind'], amountUnits: string, resultUnits: string, preview: SandboxQuote['preview'] = null, positionId: string | null = null) {
  const id = crypto.randomUUID();
  const base = { realm: 'sandbox', id, owner, kind, draftRevisionId: kind === 'buy' ? crypto.randomUUID() : null,
    amountUnits, resultUnits, positionId, outcome: kind === 'redeem' ? 'loss' : null, recipient: null, preview,
    issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString() };
  return sandboxQuoteSchema.parse({ ...base, typedData: { domain: SANDBOX_DOMAIN, types: SANDBOX_TYPES, primaryType: 'SandboxAction',
    message: { operationId: hashMessage(id), quoteHash: hashMessage(JSON.stringify(base)), owner, amount: amountUnits, resultUnits,
      nonce: hashMessage(id), deadline: String(Math.ceil((now + 60000) / 1000)), purpose: kind } } });
}
function run(account: SandboxAccount, quote: SandboxQuote) { return applySandboxQuote({ ...account, quotes: [...account.quotes, quote] }, quote, now + 1); }

test('sandbox uses lossless dollars, immutable original reviews and separately settling closed positions', () => {
  const input = { text: 'Fixture only', mode: 'single' as const, budgetUnits: '30000001',
    legs: [{ eventId: '991', marketId: '992', outcomeIndex: 0 }] };
  const priced = sandboxPrice(input, [{ ...input.legs[0]!, label: 'Practice team win', pricePpm: '500000', source: 'practice-fixture' }]);
  const preview = { ...priced, fingerprint: hashMessage('fixture'), expiresAt: new Date(now + 60000).toISOString() };
  const original = review('buy', input.budgetUnits, priced.payoutUnits, preview);
  const opened = run(newSandboxAccount(owner), original);
  assert.equal(exactDollars('30000001'), '$30.000001'); assert.equal(dollars('30009999'), '$30.00');
  assert.equal(opened.account.balanceUnits, '969999999'); assert.equal(opened.account.positions.length, 1);
  assert.equal(walletBatchSchema.safeParse(original.typedData).success, false, 'sandbox signatures cannot become Polygon DepositWallet actions');
  assert.throws(() => applySandboxQuote(opened.account, original, now + 2), /original practice receipt/);
  const duplicate = { ...original, id: crypto.randomUUID() };
  assert.throws(() => run(opened.account, duplicate), /already in My Bets/);
  const position = opened.account.positions[0]!;
  const sale = review('sell', '0', position.cashOutUnits, null, position.id);
  const closed = run(opened.account, sale);
  assert.equal(closed.account.positions[0]!.state, 'cashed_out');
  assert.equal(BigInt(closed.account.balanceUnits), BigInt(opened.account.balanceUnits) + BigInt(position.cashOutUnits));
  assert.throws(() => run(closed.account, review('redeem', '0', '0', null, position.id)), /already closed/);
});

test('practice funding/withdrawal are bounded and never debit more than the isolated balance', () => {
  assert.equal(assetAmount('1234', { kind: 'fiat', currency: 'EUR', decimals: 2 }), '12.34 EUR');
  assert.equal(assetAmount('1234', { kind: 'fiat', currency: 'USD', decimals: 2 }), '$12.34');
  const funded = run(newSandboxAccount(owner), review('add_funds', '25000001', '25000001'));
  const withdrawn = run(funded.account, review('withdraw', '10000001', '10000001'));
  assert.equal(withdrawn.account.balanceUnits, '1015000000');
  assert.throws(() => run(withdrawn.account, review('withdraw', '1015000001', '1015000001')), /within your practice balance/);
  const quote = review('withdraw', '1', '1');
  assert.throws(() => applySandboxQuote(newSandboxAccount(owner), quote, now + 1), /another practice account/);
});

test('practice matcher preserves explicit budgets and clarifies negations or oversized takes instead of changing meaning', async () => {
  const matched = await matchSandboxTake('Broncos win for $30.000001', 'practice');
  assert.equal(matched.mentionedAmount, '30.000001'); assert.equal(matched.selections.length, 1);
  assert.equal((await matchSandboxTake("Broncos don't lose", 'practice')).selections.length, 0);
  const oversized = await matchSandboxTake(Array(11).fill('Broncos win').join('; '), 'practice');
  assert.equal(oversized.selections.length, 0); assert.match(oversized.questions[0]!, /10 exact picks/);
});

test('sandbox execution requires all explicit local gates and cannot target a hosted financial database', () => {
  const names = ['SANDBOX_EXECUTION_MODE', 'GAMBO_LOCAL_PROFILE', 'SUPABASE_URL'] as const;
  const prior = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    process.env.SANDBOX_EXECUTION_MODE = 'true'; process.env.GAMBO_LOCAL_PROFILE = 'true'; process.env.SUPABASE_URL = 'http://127.0.0.1:3015';
    assert.doesNotThrow(() => assertSandboxRequest(new Request('http://127.0.0.1:3010/api/v1/sandbox/state')));
    assert.throws(() => assertSandboxRequest(new Request('https://gambo.example/api/v1/sandbox/state')));
    process.env.GAMBO_LOCAL_PROFILE = 'false';
    assert.throws(() => assertSandboxRequest(new Request('http://localhost:3010/api/v1/sandbox/state')));
    process.env.GAMBO_LOCAL_PROFILE = 'true'; process.env.SUPABASE_URL = 'https://hosted.example';
    assert.throws(() => assertSandboxRequest(new Request('http://localhost:3010/api/v1/sandbox/state')));
  } finally { for (const name of names) { if (prior[name] === undefined) delete process.env[name]; else process.env[name] = prior[name]; } }
});
