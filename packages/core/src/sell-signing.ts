import { z } from './validation';
import { exitQuoteSchema, exitReviewSchema, type ExitQuote } from './exits';
import { unitsSchema } from './money';
import { addressSchema, orderMessageSchema, orderTypedDataSchema, signatureSchema } from './signing';

// Retain every original exchange/domain/type/owner check without widening the
// existing BUY schema. SELL has its own literal side and financial purpose.
export const sellTypedDataSchema=z.object({...orderTypedDataSchema.shape,
  message:orderTypedDataSchema.shape.message.extend({contents:orderMessageSchema.extend({side:z.literal(1)})}),
}).strict().superRefine((value,ctx)=>{
  const structure=orderTypedDataSchema.safeParse({...value,message:{...value.message,contents:{...value.message.contents,side:0}}});
  if(!structure.success)ctx.addIssue({code:'custom',message:'Unapproved SELL exchange, signing types or Deposit Wallet'});
});
export type SellTypedData=z.infer<typeof sellTypedDataSchema>;
export const sellChallengeSchema=z.object({id:z.uuid(),ownerId:z.uuid(),walletId:z.uuid(),
  purpose:z.literal('sell_owned_position'),ownerEoa:addressSchema,quote:exitQuoteSchema,typedData:sellTypedDataSchema,
}).strict();
export type SellChallenge=z.infer<typeof sellChallengeSchema>;
export const sellFillSchema=z.object({id:z.string().min(1).max(256),positionId:z.string(),quantityUnits:unitsSchema,grossReceiveUnits:unitsSchema,
  platformFeeUnits:unitsSchema,builderFeeUnits:unitsSchema,netReceiveUnits:unitsSchema,transactionHash:z.string().regex(/^0x[0-9a-fA-F]{64}$/)}).strict();
export type SellFill=z.infer<typeof sellFillSchema>;
export const sellOperationViewSchema = z.object({
  id: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(), quoteId: z.uuid(), purpose: z.literal('sell_owned_position'),
  state: z.enum(['awaiting_signature', 'submitting', 'submitted', 'unknown', 'partially_filled', 'filled', 'revoked']),
  challenge: sellChallengeSchema, providerRef: z.string().min(1).max(300).nullable(),
  fills: z.array(sellFillSchema).max(500), recovery: z.enum(['not_needed', 'pending', 'manual_review']),
  mayResubmit: z.literal(false), balanceCredited: z.literal(false),
  intent: z.object({ id: z.uuid(), state: z.literal('awaiting_exit_signature'), review: exitReviewSchema }).strict().optional(),
}).strict().superRefine((value, ctx) => {
  const challenge = value.challenge;
  if (value.id !== challenge.id || value.ownerId !== challenge.ownerId || value.walletId !== challenge.walletId
    || value.quoteId !== challenge.quote.id || challenge.quote.ownerId !== value.ownerId || challenge.quote.walletId !== value.walletId
    || value.intent && (value.intent.id !== value.id || JSON.stringify(value.intent.review.quote) !== JSON.stringify(challenge.quote))) {
    ctx.addIssue({ code: 'custom', message: 'Original SELL operation identity does not match its signing review' });
  }
});
export type SellOperationView = z.infer<typeof sellOperationViewSchema>;
export function validateSellChallenge(raw:unknown,expected:ExitQuote,ownerEoa:string,now=Date.now()):SellChallenge{
  const value=sellChallengeSchema.parse(raw),quote=exitQuoteSchema.parse(expected),order=value.typedData.message.contents;
  const asset=quote.asset.kind==='combo'?quote.asset.positionId:quote.asset.tokenId;
  if(value.ownerId!==quote.ownerId||value.walletId!==quote.walletId||JSON.stringify(value.quote)!==JSON.stringify(quote)
    ||value.ownerEoa.toLowerCase()!==ownerEoa.toLowerCase()||order.tokenId!==asset||order.makerAmount!==quote.sizeUnits
    ||order.takerAmount!==quote.grossReceiveUnits||order.maker.toLowerCase()!==quote.depositWallet.toLowerCase()
    ||Date.parse(quote.expiresAt)<=now||Date.parse(quote.issuedAt)>now)throw new Error('SELL purpose, account, exact units or proceeds changed. Review again.');
  return value;
}
export async function requestSellSignature(raw:unknown,quote:ExitQuote,ownerEoa:string,
  rpc:(request:{method:'eth_signTypedData_v4';params:[string,string]})=>Promise<unknown>,now=Date.now()):Promise<string>{
  const challenge=validateSellChallenge(raw,quote,ownerEoa,now);
  return signatureSchema.parse(await rpc({method:'eth_signTypedData_v4',params:[ownerEoa,JSON.stringify(challenge.typedData)]}));
}
