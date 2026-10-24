import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { storedFundingPlanSchema, moneyPlanSchema, moneyOperationSchema, moneyAssetSchema, moneyDestinationSchema,
  sameMoneyAsset, type MoneyPlan, type MoneyAsset, type MoneyOperation } from '@gambo/core/funding';
import { positiveUnitsSchema } from '@gambo/core/money';
import type { Actor } from '../trading/bridge';

export class MoneyError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export type PersonalMoneyWallet = { id: string; ownerId: string; address: string; spendableAsset: MoneyAsset };
export interface MoneyStore {
  getPlan(id: string, ownerId: string): Promise<MoneyPlan | null>;
  putPlan(plan: MoneyPlan): Promise<MoneyPlan>;
  getOperation(id: string, ownerId: string): Promise<MoneyOperation | null>;
  begin(plan: MoneyPlan, now: string): Promise<MoneyOperation>;
  save(operation: MoneyOperation, expectedVersion: number, receiptKey?: string): Promise<MoneyOperation>;
}
/** Every method is a server dependency. Never construct this port from request JSON. */
export interface MoneyPlanPorts {
  store: MoneyStore;
  authorize(action: 'fund' | 'withdraw', actor: Actor): Promise<void>;
  wallet(actor: Actor): Promise<PersonalMoneyWallet>;
  assertMoneyOutReady(actor: Actor, wallet: PersonalMoneyWallet): Promise<void>;
  issue(input: { actor: Actor; wallet: PersonalMoneyWallet; kind: MoneyPlan['kind']; amountUnits: string; destinationId?: string }): Promise<unknown>;
  // Must prove provider/operator acceptance, KYC, owned destination, conversion,
  // complete costs, sponsor coverage and actual quote expiry for these exact terms.
  assertAcceptedRoute(plan: MoneyPlan, actor: Actor, wallet: PersonalMoneyWallet): Promise<void>;
  now?: () => number;
}
export const fundingRequestSchema = z.object({ amountUnits: positiveUnitsSchema }).strict();
export async function createFundingPlan(actor: Actor, body: unknown, ports: MoneyPlanPorts): Promise<MoneyPlan> {
  const input = fundingRequestSchema.parse(body);
  await ports.authorize('fund', actor);
  const wallet = await ports.wallet(actor);
  if (wallet.ownerId !== actor.id) throw new MoneyError(403, 'WALLET_OWNER_MISMATCH', 'Your personal wallet is required.');
  // Even a working onramp must not accept money before an actual exit is proven.
  await ports.assertMoneyOutReady(actor, wallet);
  const plan = storedFundingPlanSchema.parse(await ports.issue({ actor, wallet, kind: 'funding', amountUnits: input.amountUnits }));
  assertPlanBinding(plan, actor, wallet, ports.now?.() ?? Date.now());
  if (plan.maxDebitUnits !== input.amountUnits || !sameMoneyAsset(plan.legs.at(-1)!.outputAsset, wallet.spendableAsset)) {
    throw new MoneyError(409, 'COLLATERAL_ROUTE_UNPROVEN', 'This route does not deliver the verified spendable collateral.');
  }
  await ports.assertAcceptedRoute(plan, actor, wallet);
  return ports.store.putPlan(plan);
}
export function assertPlanBinding(plan: MoneyPlan, actor: Actor, wallet: PersonalMoneyWallet, now: number): void {
  if (wallet.ownerId !== actor.id || plan.ownerId !== actor.id || plan.walletId !== wallet.id
    || plan.personalWallet.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new MoneyError(403, 'PLAN_OWNER_MISMATCH', 'Plan does not belong to this personal wallet.');
  }
  if (Date.parse(plan.issuedAt) > now || Date.parse(plan.expiresAt) <= now) {
    throw new MoneyError(409, 'PLAN_EXPIRED', 'Review a fresh money plan.');
  }
}
/** Fetch by ID again immediately before a platform adapter is invoked. No caller plan/address is accepted. */
export async function loadOwnedPlan(store: MoneyStore, id: string, actor: Actor): Promise<MoneyPlan> {
  z.uuid().parse(id);
  const plan = await store.getPlan(id, actor.id);
  if (!plan || plan.ownerId !== actor.id) throw new MoneyError(404, 'PLAN_NOT_FOUND', 'Money plan not found.');
  return moneyPlanSchema.parse(plan);
}
export async function beginMoneyOperation(actor: Actor, planId: string, ports: MoneyPlanPorts): Promise<MoneyOperation> {
  const plan = await loadOwnedPlan(ports.store, planId, actor);
  await ports.authorize(plan.kind === 'funding' ? 'fund' : 'withdraw', actor);
  const wallet = await ports.wallet(actor);
  const now = ports.now?.() ?? Date.now();
  assertPlanBinding(plan, actor, wallet, now);
  if (plan.kind === 'funding') await ports.assertMoneyOutReady(actor, wallet);
  await ports.assertAcceptedRoute(plan, actor, wallet);
  // One operation per immutable plan, including failed/unknown retries. This only
  // reserves tracking; it neither signs nor authorizes an arbitrary transfer.
  return ports.store.begin(plan, new Date(now).toISOString());
}

const observationSchema = z.object({
  planId: z.uuid(), legId: z.uuid(), state: z.enum(['pending', 'confirmed', 'failed', 'unknown']),
  providerRef: z.string().min(1).max(300),
  receiptId: z.string().min(1).max(500).nullable(), receivedUnits: positiveUnitsSchema.nullable(),
  asset: moneyAssetSchema, destination: moneyDestinationSchema,
}).strict();
export interface MoneyReceiptPort {
  // Independently query/authenticate the original provider reference and chain
  // receipt/finality (or fiat payout confirmation). A modal callback/webhook body
  // alone must NEVER implement this method. receiptId must be canonical across
  // routes (chain/tx/log index for crypto; provider/payout ID for fiat), never an
  // app-generated confirmation ID. Return null for no verified evidence.
  inspect(plan: MoneyPlan, operation: MoneyOperation, legId: string): Promise<unknown | null>;
}
export async function reconcileMoneyOperation(store: MoneyStore, receipts: MoneyReceiptPort, actor: Actor,
  operationId: string, legId: string, now = Date.now()): Promise<MoneyOperation> {
  const operation = await store.getOperation(z.uuid().parse(operationId), actor.id);
  if (!operation || operation.ownerId !== actor.id) throw new MoneyError(404, 'OPERATION_NOT_FOUND', 'Money operation not found.');
  const plan = await loadOwnedPlan(store, operation.planId, actor);
  // Reconciliation remains available after plan expiry and when new funding is disabled.
  const index = plan.legs.findIndex((l) => l.id === legId);
  const current = operation.legs[index];
  if (index < 0 || !current || current.legId !== legId || operation.walletId !== plan.walletId) {
    throw new MoneyError(409, 'LEG_MISMATCH', 'The operation does not match its immutable plan.');
  }
  if (current.state === 'confirmed' || current.state === 'failed') return operation;
  if (operation.legs.slice(0, index).some((l) => l.state !== 'confirmed')) {
    throw new MoneyError(409, 'PREVIOUS_LEG_UNCONFIRMED', 'Earlier money legs require confirmation.');
  }
  const evidence = await receipts.inspect(plan, operation, legId);
  if (evidence === null) return operation;
  const observed = observationSchema.parse(evidence);
  const leg = plan.legs[index]!;
  const sameDestination = observed.destination.kind === 'wallet' && leg.destination.kind === 'wallet'
    ? observed.destination.address.toLowerCase() === leg.destination.address.toLowerCase()
    : observed.destination.kind === 'fiat_destination' && leg.destination.kind === 'fiat_destination'
      && observed.destination.destinationId === leg.destination.destinationId;
  if (observed.planId !== plan.id || observed.legId !== legId || !sameDestination
    || !sameMoneyAsset(observed.asset, leg.outputAsset)
    || (current.providerRef !== null && current.providerRef !== observed.providerRef)) {
    throw new MoneyError(409, 'RECEIPT_MISMATCH', 'Receipt does not match the original route, asset and recipient.');
  }
  if (observed.state === 'confirmed' && (!observed.receiptId || !observed.receivedUnits
    || BigInt(observed.receivedUnits) < BigInt(leg.minimumReceiveUnits))) {
    throw new MoneyError(409, 'DELIVERY_UNCONFIRMED', 'Actual minimum delivery is not confirmed.');
  }
  const legs = operation.legs.map((l, i) => i !== index ? l : {
    legId, state: observed.state, providerRef: observed.providerRef,
    receiptId: observed.state === 'confirmed' ? observed.receiptId : null,
    receivedUnits: observed.state === 'confirmed' ? observed.receivedUnits : null,
  });
  if (JSON.stringify(legs) === JSON.stringify(operation.legs)) return operation;
  // No local balance credit. Execution must obtain its own fresh authoritative
  // spendable-wallet balance; a receipt is not an available-balance cache.
  return store.save({ ...operation, legs, version: operation.version + 1, updatedAt: new Date(now).toISOString() },
    operation.version, observed.state === 'confirmed' ? observed.receiptId! : undefined);
}

export function createMoneyStore(db: SupabaseClient): MoneyStore {
  function storageError(): never { throw new MoneyError(503, 'MONEY_STORAGE_UNAVAILABLE', 'Money status is unavailable. Do not repeat an uncertain payment.'); }
  return {
    async getPlan(id, ownerId) {
      const { data, error } = await db.from('gambo_money_plans').select('payload').eq('id', id).eq('owner_id', ownerId).maybeSingle();
      if (error) storageError();
      return data ? moneyPlanSchema.parse(data.payload) : null;
    },
    async putPlan(plan) {
      const parsed = moneyPlanSchema.parse(plan);
      const { data, error } = await db.from('gambo_money_plans').insert({ id: parsed.id, owner_id: parsed.ownerId,
        wallet_id: parsed.walletId, kind: parsed.kind, expires_at: parsed.expiresAt, payload: parsed }).select('payload').single();
      if (error || !data) storageError();
      return moneyPlanSchema.parse(data.payload);
    },
    async getOperation(id, ownerId) {
      const { data, error } = await db.from('gambo_money_operations').select('payload').eq('id', id).eq('owner_id', ownerId).maybeSingle();
      if (error) storageError();
      return data ? moneyOperationSchema.parse(data.payload) : null;
    },
    async begin(plan, now) {
      const { data, error } = await db.rpc('gambo_begin_money_operation', { p_plan: plan.id, p_owner: plan.ownerId, p_now: now });
      if (error || !data) storageError();
      return moneyOperationSchema.parse(data);
    },
    async save(operation, expectedVersion, receiptKey) {
      const parsed = moneyOperationSchema.parse(operation);
      const { data, error } = await db.rpc('gambo_save_money_operation', { p_id: parsed.id, p_owner: parsed.ownerId,
        p_expected_version: expectedVersion, p_payload: parsed, p_receipt_key: receiptKey ?? null });
      if (error || !data) storageError();
      return moneyOperationSchema.parse(data);
    },
  };
}
