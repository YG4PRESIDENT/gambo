import { z } from './validation';
import { buyQuoteSchema, type BuyQuote } from './bets';
import { allocateUnits, positiveUnitsSchema, unitsSchema } from './money';
import { executionStateSchema, executionReferencesSchema, executionFillSchema } from './operations';
import { addressSchema, signingChallengeSchema, validateReviewedChallenge, type SigningChallenge } from './signing';

/** Aggregate review is NOT venue authority. Every original child still needs its own
 * Polymarket TypedDataSign signature; no app-message signature can replace it. */
export const basketSigningSchema = z.object({
  id: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(), draftRevisionId: z.uuid(),
  ownerEoa: addressSchema, depositWallet: addressSchema, quote: buyQuoteSchema,
  settlement: z.literal('independent'), partialExecution: z.literal(true), automaticUnwind: z.literal(false),
  budgetUnits: positiveUnitsSchema, weightsBps: z.array(z.number().int().positive().max(10000)).min(2).max(10),
  children: z.array(z.object({ legKey: z.string().min(1), allInCapUnits: positiveUnitsSchema,
    orderDigest: z.string().regex(/^0x[\da-fA-F]{64}$/), challenge: signingChallengeSchema }).strict()).min(2).max(10),
}).strict();
export type BasketSigningChallenge = z.infer<typeof basketSigningSchema>;
export const basketStatusSchema=z.object({
  id:z.uuid(),quoteId:z.uuid(),ownerId:z.uuid(),walletId:z.uuid(),draftRevisionId:z.uuid(),
  mode:z.literal('basket'),settlement:z.literal('independent'),atomic:z.literal(false),mayResubmit:z.literal(false),claimed:z.boolean(),
  state:z.enum(['awaiting_signature','unknown','partial_unknown','filled','partial','failed','canceled']),complete:z.boolean(),
  maxDebitUnits:positiveUnitsSchema,consumedUnits:unitsSchema,lockedUnits:unitsSchema,releasedUnits:unitsSchema,unreservedBudgetUnits:unitsSchema,
  children:z.array(z.object({id:z.uuid(),quoteId:z.uuid(),legKey:z.string().min(1),state:executionStateSchema,maxDebitUnits:positiveUnitsSchema,
    consumedUnits:unitsSchema,references:executionReferencesSchema,fills:z.array(executionFillSchema).max(1000)}).strict()).min(2).max(10),
}).strict().superRefine((s,ctx)=>{
  const terminal=s.children.every(c=>['filled','failed','canceled'].includes(c.state));
  const consumed=s.children.reduce((n,c)=>n+BigInt(c.consumedUnits),0n),caps=s.children.reduce((n,c)=>n+BigInt(c.maxDebitUnits),0n);
  const anyFill=s.children.some(c=>c.fills.length>0);
  const expected=terminal?(s.children.every(c=>c.state==='filled')?'filled':anyFill?'partial':s.children.every(c=>c.state==='canceled')?'canceled':'failed'):!s.claimed?'awaiting_signature':anyFill?'partial_unknown':'unknown';
  const badFill=s.children.some(c=>c.fills.reduce((n,f)=>n+BigInt(f.principalUnits)+BigInt(f.platformFeeUnits)+BigInt(f.builderFeeUnits),0n)!==BigInt(c.consumedUnits)||BigInt(c.consumedUnits)>BigInt(c.maxDebitUnits));
  if(s.state!==expected||badFill||s.id!==s.quoteId||s.complete!==terminal||consumed.toString()!==s.consumedUnits||caps.toString()!==s.maxDebitUnits
    ||new Set(s.children.map(c=>c.id)).size!==s.children.length
    ||(s.claimed&&BigInt(s.consumedUnits)+BigInt(s.lockedUnits)+BigInt(s.releasedUnits)!==caps)
    ||(s.complete&&BigInt(s.lockedUnits)!==0n))ctx.addIssue({code:'custom',message:'Basket receipt/reservation summary is inconsistent'});
});
export type BasketStatus=z.infer<typeof basketStatusSchema>;
/** Explicit terminal acknowledgement preserves partial versus all-filled semantics.
 * Storage must accept this separate Basket receipt, not coerce it to a Single. */
export function acknowledgeBasket(raw:unknown,pending:{challengeId:string;quoteId:string;draftRevisionId:string},ownerId:string,now=new Date()){
  const status=basketStatusSchema.parse(raw);
  if(status.ownerId!==ownerId||status.id!==pending.challengeId||status.quoteId!==pending.quoteId||status.draftRevisionId!==pending.draftRevisionId
    ||!status.complete||!['filled','partial','failed','canceled'].includes(status.state))throw new Error('Original owned Basket is not terminal; retain its reference');
  return {operationId:status.id,ownerId,quoteId:status.quoteId,draftRevisionId:status.draftRevisionId,mode:'basket' as const,state:status.state,acknowledgedAt:now.toISOString()};
}

/** Historical integrity check is allowed after expiry; freshness is checked separately
 * for explicit signing/submission, never used to classify an original venue outcome. */
export function assertBasketSigningIntegrity(raw: unknown): BasketSigningChallenge {
  const value = basketSigningSchema.parse(raw), quote = value.quote;
  if (quote.mode !== 'basket' || quote.id !== value.id || quote.ownerId !== value.ownerId || quote.walletId !== value.walletId
    || quote.draftRevisionId !== value.draftRevisionId || value.weightsBps.length !== value.children.length
    || quote.allocations.length !== value.children.length || value.weightsBps.reduce((a,b)=>a+b,0) !== 10000
    || new Set(value.children.map(c=>c.challenge.id)).size !== value.children.length
    || new Set(value.children.map(c=>c.challenge.review.quoteId)).size !== value.children.length
    || new Set(value.children.map(c=>c.challenge.review.order.tokenId)).size !== value.children.length) throw new Error('Basket identity or child set changed');
  const caps = allocateUnits(BigInt(value.budgetUnits), value.weightsBps);
  let principal=0n, platform=0n, builder=0n, debit=0n;
  value.children.forEach((child,index)=>{
    const { challenge }=child, r=challenge.review, cost=quote.allocations[index]!.cost;
    if (child.legKey !== quote.legKeys[index] || child.legKey !== quote.allocations[index]!.legKey
      || child.allInCapUnits !== caps[index]!.toString() || r.budgetUnits !== child.allInCapUnits
      || r.mode !== 'single' || r.draftRevisionId !== value.draftRevisionId || r.ownerEoa.toLowerCase() !== value.ownerEoa.toLowerCase()
      || r.depositWallet.toLowerCase() !== value.depositWallet.toLowerCase() || r.order.builder.toLowerCase() !== quote.builderCode.toLowerCase()
      || r.totalDebitUnits !== cost.totalDebitUnits || r.order.makerAmount !== cost.principalUnits
      || r.platformFeeUnits !== cost.platformFeeUnits || r.builderFeeUnits !== cost.builderFeeUnits
      || Date.parse(challenge.expiresAt) < Date.parse(quote.expiresAt)) throw new Error('Basket child differs from reviewed allocation');
    // Reuse the exact Single envelope validator without treating it as standalone authority.
    validateReviewedChallenge(challenge,r,value.ownerEoa,Math.min(Date.parse(challenge.expiresAt),Date.parse(quote.expiresAt))-1);
    principal+=BigInt(cost.principalUnits); platform+=BigInt(cost.platformFeeUnits); builder+=BigInt(cost.builderFeeUnits); debit+=BigInt(cost.totalDebitUnits);
  });
  if (principal.toString()!==quote.cost.principalUnits || platform.toString()!==quote.cost.platformFeeUnits
    || builder.toString()!==quote.cost.builderFeeUnits || debit.toString()!==quote.cost.totalDebitUnits || debit>BigInt(value.budgetUnits)) throw new Error('Basket totals changed');
  return value;
}
export function validateReviewedBasket(raw: unknown, approvedQuote: BuyQuote, ownerEoa: string, now=Date.now()): BasketSigningChallenge {
  const value=assertBasketSigningIntegrity(raw);
  if (JSON.stringify(value.quote)!==JSON.stringify(buyQuoteSchema.parse(approvedQuote)) || value.ownerEoa.toLowerCase()!==ownerEoa.toLowerCase()
    || !Number.isFinite(now) || Date.parse(value.quote.expiresAt)<=now) throw new Error('Basket review changed or expired');
  value.children.forEach(c=>validateReviewedChallenge(c.challenge,c.challenge.review,ownerEoa,now));
  return value;
}
/** Only call from an explicit aggregate review gesture. No submission or retry. */
export async function signReviewedBasket(value: BasketSigningChallenge, quote: BuyQuote, owner: string,
  sign: (challenge: SigningChallenge)=>Promise<string>, stillCurrent:()=>boolean): Promise<{challengeId:string;signature:string}[]> {
  const reviewed=validateReviewedBasket(value,quote,owner), signatures:{challengeId:string;signature:string}[]=[];
  for(const child of reviewed.children){
    if(!stillCurrent())throw new Error('Basket context changed before signing');
    validateReviewedBasket(reviewed,quote,owner);
    const signature=await sign(child.challenge);
    if(!/^0x[\da-fA-F]{130}$/.test(signature)||!stillCurrent())throw new Error('Basket signing interrupted; nothing submitted');
    signatures.push({challengeId:child.challenge.id,signature});
  }
  return signatures;
}
