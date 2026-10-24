import { draftRevisionSchema } from '@gambo/core/bets';
import { TradeError } from '../bridge';
import type { QuoteCreationContext } from '../quote-contract';

export function quoteFailure(code: string, message: string): never {
  throw new TradeError(409, code, message);
}

/** The caller must additionally apply its action-specific open-position policy. */
export function assertQuoteContext(context: QuoteCreationContext, mode: 'combo' | 'basket'): void {
  const draft = draftRevisionSchema.parse(context.draft);
  if (draft.input.mode !== mode) quoteFailure('MODE_REVIEW_REQUIRED', `A reviewed ${mode} revision is required.`);
  if (draft.ownerId !== context.actor.id || context.wallet.ownerId !== context.actor.id) {
    quoteFailure('QUOTE_OWNER_MISMATCH', 'An immutable owned draft and personal wallet are required.');
  }
  if (!/^0x[\da-fA-F]{64}$/.test(context.builderCode)
    || !/^0x[\da-fA-F]{40}$/.test(context.wallet.ownerEoa)
    || !/^0x[\da-fA-F]{40}$/.test(context.wallet.depositWallet)
    || context.wallet.ownerEoa.toLowerCase() === context.wallet.depositWallet.toLowerCase()) {
    quoteFailure('QUOTE_ACCOUNT_INVALID', 'A configured builder and personal Deposit Wallet are required.');
  }
  assertQuoteClock(context.now);
}

export function assertQuoteClock(now: number): void {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    quoteFailure('QUOTE_CLOCK_INVALID', 'A valid server clock is required.');
  }
}

export function requireLiveExpiry(expiresAt: number, now: number): void {
  assertQuoteClock(now);
  if (!Number.isSafeInteger(expiresAt) || !Number.isFinite(new Date(expiresAt).getTime()) || expiresAt <= now) {
    quoteFailure('QUOTE_EXPIRED', 'The actual provider quote has expired. Request fresh terms.');
  }
}
