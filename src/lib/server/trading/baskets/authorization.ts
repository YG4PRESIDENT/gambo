import { createHash } from 'node:crypto';
import type { BuyQuote } from '@gambo/core/bets';
import type { ExecutableQuote } from '../bridge';

export type BasketAuthorizationTerms = {
  version: 'gambo-basket-v1'; mode: 'basket';
  settlement: 'independent'; partialExecution: true; automaticUnwind: false;
  ownerEoa: string; depositWallet: string; quote: BuyQuote;
  weightsBps?: number[]; budgetUnits?: string;
  children: { legKey: string; allInCapUnits: string; execution: ExecutableQuote; prepared?: import('../sdk-signing').PreparedOrder }[];
};

/** Stable JSON for a server-owned terms commitment, NOT a signature or spending consent. */
function canonicalJSON(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJSON(object[key])}`).join(',')}}`;
  }
  throw new Error('Basket terms must be exact JSON; undefined, non-finite values and class instances are forbidden');
}

/** Includes every child ID, asset, fee, price/debit bound, builder, owner and actual expiry. */
export function basketAuthorizationHash(terms: BasketAuthorizationTerms): string {
  if (terms.quote.mode !== 'basket' || terms.mode !== 'basket' || terms.version !== 'gambo-basket-v1'
    || terms.settlement !== 'independent' || terms.partialExecution !== true || terms.automaticUnwind !== false) {
    throw new Error('Only an explicitly independent Basket can be committed');
  }
  return `0x${createHash('sha256').update(canonicalJSON(terms), 'utf8').digest('hex')}`;
}
