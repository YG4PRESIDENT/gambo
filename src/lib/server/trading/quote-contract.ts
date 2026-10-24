import type { BuyQuote, DraftRevision } from '@gambo/core/bets';
import type { Actor, ExecutableQuote, WalletAccount } from './bridge';

/** Coordinator-owned interface shared by quote producers. No provider call or authority. */
export type QuoteCreationContext = {
  actor: Actor;
  wallet: WalletAccount;
  draft: DraftRevision;
  builderCode: string;
  now: number;
};
export type ProducedQuote =
  | { mode: 'single' | 'combo'; quote: BuyQuote; execution: ExecutableQuote }
  | { mode: 'basket'; quote: BuyQuote; executions: ExecutableQuote[] };
