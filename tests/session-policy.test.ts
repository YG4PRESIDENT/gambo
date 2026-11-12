import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { financialAssessmentSchema } from '../src/lib/server/security/financial-policy';
import { walletSetupAssessmentSchema } from '../src/lib/server/accounts/provision-policy';
import { autoFinancialAssessment, autoSessionPolicyEnabled, autoWalletSetupAssessment, featureEnabled } from '../src/lib/server/security/session-policy';

const ownerId = randomUUID(), walletId = randomUUID();
const ownerEoa = '0x1111111111111111111111111111111111111111';
const depositWallet = '0x2222222222222222222222222222222222222222';
const actor = { id: ownerId, did: 'did:privy:test-auto-policy' };
const account = { id: walletId, ownerEoa, depositWallet };

function fakeWalletDatabase() {
  const row = { id: walletId, owner_eoa: ownerEoa, deposit_address: depositWallet, provisioning_status: 'ready' };
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  query.limit = () => query;
  query.maybeSingle = async () => ({ data: row, error: null });
  return { from: () => query } as never;
}

test('automatic session policy is the local/staging default and can be explicitly disabled', () => {
  assert.equal(autoSessionPolicyEnabled({ NODE_ENV: 'development' }), true);
  assert.equal(autoSessionPolicyEnabled({ GAMBO_LOCAL_PROFILE: 'true' }), true);
  assert.equal(autoSessionPolicyEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(autoSessionPolicyEnabled({ NODE_ENV: 'production', AUTO_APPROVE_SESSION_POLICY: 'true' }), true);
  assert.equal(autoSessionPolicyEnabled({ GAMBO_LOCAL_PROFILE: 'true', AUTO_APPROVE_SESSION_POLICY: 'false' }), false);
});

test('feature kill switches stay explicit and false always wins', () => {
  assert.equal(featureEnabled('GAMBO_TRADING_ENABLED', { NODE_ENV: 'development' }), true);
  assert.equal(featureEnabled('GAMBO_TRADING_ENABLED', { NODE_ENV: 'development', GAMBO_TRADING_ENABLED: 'false' }), false);
  assert.equal(featureEnabled('GAMBO_TRADING_ENABLED', { NODE_ENV: 'production' }), false);
  assert.equal(featureEnabled('GAMBO_TRADING_ENABLED', { NODE_ENV: 'production', GAMBO_TRADING_ENABLED: 'true' }), true);
});

test('automatic financial assessment grants the full authenticated session scope and binds the wallet', async () => {
  const raw = await autoFinancialAssessment(fakeWalletDatabase(), actor, 'open', 1_800_000_000_000);
  const fact = financialAssessmentSchema.parse(raw);
  assert.equal(fact.decision, 'allow');
  assert.equal(fact.ownerId, ownerId);
  assert.equal(fact.walletBinding?.walletId, walletId);
  assert.equal(fact.walletBinding?.ownerDid, actor.did);
  assert.deepEqual(fact.purposes.sort(), ['buy','read_execution','read_money','redeem_positions','sell','transfer_collateral_to_owner','unwrap_collateral_to_usdce','wrap_collateral_to_pusd'].sort());
  assert.equal(fact.feePolicy?.sourceRef, 'auto-session-policy');
  assert.ok(fact.expiresAt > fact.checkedAt);
});

test('automatic wallet setup assessment authorizes all phases and the exact dual-v2 operator set', () => {
  const fact = walletSetupAssessmentSchema.parse(autoWalletSetupAssessment(actor, account, ['DEPLOY','APPROVALS','CREDENTIALS'], '2000000', 'dual-v2', 1_800_000_000_000));
  assert.equal(fact.decision, 'allow');
  assert.equal(fact.approvalVersion, 'dual-v2');
  assert.equal(fact.phases.length, 3);
  assert.equal(fact.positionOperators?.length, 6);
  assert.equal(fact.positionOperators?.some((pair) => pair.operator.toLowerCase() === '0xd91e80cf2e7be2e162c6513ced06f1dd0da35296'), true);
});
