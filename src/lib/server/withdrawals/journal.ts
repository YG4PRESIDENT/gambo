import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { walletActionChallengeSchema, walletActionStateSchema, walletActionViewSchema,
  validateWalletActionChallenge, type WalletActionChallenge, type WalletActionState } from '@gambo/core/wallet-actions';
import { ApiError } from '../api-v1';
import { walletActionDigest } from './sdk';

export type WalletActionRecord = { id: string; ownerId: string; walletId: string; request: unknown;
  challenge: WalletActionChallenge; digest: string; state: WalletActionState; providerRef: string | null; transactionHash: string | null };
const nullableRef = z.string().min(1).max(300).nullable();
export function walletActionRecord(raw: unknown): WalletActionRecord {
  const row = z.object({ id: z.uuid(), owner_id: z.uuid(), wallet_id: z.uuid(), request: z.unknown(), payload: walletActionChallengeSchema,
    signing_digest: z.string(), state: walletActionStateSchema, provider_ref: nullableRef,
    transaction_hash: z.string().regex(/^0x[\da-fA-F]{64}$/).nullable() }).parse(raw);
  const challenge = validateWalletActionChallenge(row.payload, row.payload.review, row.payload.review.ownerEoa, Date.parse(row.payload.review.issuedAt));
  if (row.id !== challenge.review.id || row.owner_id !== challenge.review.ownerId || row.wallet_id !== challenge.review.walletId
    || row.signing_digest !== walletActionDigest(challenge)) throw new ApiError(503, 'WALLET_ACTION_INTEGRITY', 'Original wallet-action terms require reconciliation.');
  return { id: row.id, ownerId: row.owner_id, walletId: row.wallet_id, request: row.request, challenge, digest: row.signing_digest,
    state: row.state, providerRef: row.provider_ref, transactionHash: row.transaction_hash };
}
export function walletActionView(record: WalletActionRecord) {
  return walletActionViewSchema.parse({ id: record.id, ownerId: record.ownerId, walletId: record.walletId,
    state: record.state, challenge: record.challenge, providerRef: record.providerRef, transactionHash: record.transactionHash,
    mayResubmit: false, balanceCredited: false });
}
const unavailable = () => new ApiError(503, 'WALLET_ACTION_STORAGE_UNAVAILABLE', 'Wallet-action status is unavailable. Keep the original operation; do not submit a replacement.');
export function walletActionStore(db: SupabaseClient) {
  return {
    async get(ownerId: string, id: string): Promise<WalletActionRecord | null> {
      const { data, error } = await db.from('gambo_wallet_actions').select('*').eq('owner_id', ownerId).eq('id', id).maybeSingle();
      if (error) throw unavailable();
      return data ? walletActionRecord(data) : null;
    },
    async find(ownerId: string, key: string): Promise<WalletActionRecord | null> {
      const { data, error } = await db.from('gambo_wallet_actions').select('*').eq('owner_id', ownerId).eq('idempotency_key', key).maybeSingle();
      if (error) throw unavailable();
      return data ? walletActionRecord(data) : null;
    },
    async put(key: string, request: unknown, challenge: WalletActionChallenge): Promise<WalletActionRecord> {
      const { review } = challenge;
      const { data, error } = await db.rpc('gambo_store_wallet_action', { p_id: review.id, p_owner: review.ownerId,
        p_wallet: review.walletId, p_key: key, p_request: request, p_payload: challenge, p_digest: walletActionDigest(challenge) });
      if (error?.code === '22023') throw new ApiError(409, 'WALLET_ACTION_CONFLICT', 'This key or wallet belongs to different reviewed terms.');
      if (error || !data) throw unavailable();
      return walletActionRecord(data);
    },
    async claim(ownerId: string, id: string): Promise<boolean> {
      const { data, error } = await db.rpc('gambo_claim_wallet_action', { p_id: id, p_owner: ownerId });
      if (error) throw unavailable();
      return data === true;
    },
    async revoke(ownerId: string, id: string): Promise<boolean> {
      const { data, error } = await db.rpc('gambo_revoke_wallet_action', { p_id: id, p_owner: ownerId });
      if (error) throw unavailable();
      return data === true;
    },
    async finish(ownerId: string, id: string, state: 'submitted' | 'unknown' | 'confirmed' | 'failed', providerRef: string | null,
      transactionHash: string | null, receiptKey: string | null = null, accountingEvidence: unknown = null): Promise<void> {
      const { error } = await db.rpc('gambo_finish_wallet_action_accounted', { p_id: id, p_owner: ownerId, p_state: state,
        p_provider: providerRef, p_hash: transactionHash, p_receipt: receiptKey, p_evidence: accountingEvidence });
      if (error) throw unavailable();
    },
  };
}
