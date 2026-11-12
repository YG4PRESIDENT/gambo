import {z} from './validation';
import {legSchema,draftRevisionSchema} from './bets';
import {positiveUnitsSchema} from './money';
import {addressSchema} from './signing';
import {POLYGON_USDCE} from './collateral-offramp';
import {POLYGON_NATIVE_USDC} from './collateral-wrap';
export const CANARY_CAP_UNITS='2000000' as const;
/** Locale-independent public review serialization; never includes signatures. */
export function canaryCanonicalJson(value:unknown):string{const normalize=(v:unknown):unknown=>Array.isArray(v)?v.map(normalize):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,normalize(x)])):v;return JSON.stringify(normalize(value));}
export const CANARY_ACK='I authorize only this exact reviewed canary action. Setup, conversion, BUY, SELL and USDC.e withdrawal are separate. Unknown originals cannot be signed or submitted again.' as const;
export const canaryStageSchema=z.enum(['1','2','3']);
export const canaryManifestSchema=z.object({version:z.literal(1),runId:z.uuid(),ownerId:z.uuid(),ownerDid:z.string().startsWith('did:privy:').max(200),
 ownerEoa:addressSchema,depositWallet:addressSchema,walletId:z.uuid().nullable(),leg:legSchema,protocolVersion:z.enum(['v1','v2']),
 take:z.string().min(1).max(4000),budgetUnits:positiveUnitsSchema.refine(n=>BigInt(n)<=BigInt(CANARY_CAP_UNITS),'Canary all-in BUY cap is 2 pUSD, including fees.'),
 sourceAsset:z.enum([POLYGON_USDCE,POLYGON_NATIVE_USDC]),wrapUnits:positiveUnitsSchema.refine(n=>BigInt(n)<=BigInt(CANARY_CAP_UNITS),'Canary conversion cap is 2 source units.'),
 withdrawalRecipient:addressSchema,outputAsset:z.literal(POLYGON_USDCE),allowanceUnits:positiveUnitsSchema.refine(n=>BigInt(n)<=BigInt(CANARY_CAP_UNITS),'Canary per-spender ERC20 cap is 2 pUSD.')
}).strict().superRefine((m,c)=>{if(m.withdrawalRecipient.toLowerCase()!==m.ownerEoa.toLowerCase())c.addIssue({code:'custom',message:'Canary withdrawal returns only to the verified original owner EOA.'});if(BigInt(m.wrapUnits)<BigInt(m.budgetUnits)||BigInt(m.allowanceUnits)<BigInt(m.budgetUnits))c.addIssue({code:'custom',message:'Explicit conversion/allocation and per-spender cap must cover the exact wager budget.'});});
export type CanaryManifest=z.infer<typeof canaryManifestSchema>;
export const canaryStepSchema=z.enum(['DEPLOY','APPROVALS','CREDENTIALS','WRAP','BUY','SELL','WITHDRAW']);
export type CanaryStep=z.infer<typeof canaryStepSchema>;
export const canaryActionSchema=z.enum(['status','reconcile-preparation','prepare-setup','prepare-renewal','submit-setup','reconcile-setup','prepare-wrap','submit-wrap','reconcile-wrap','prepare-buy','submit-buy','reconcile-buy','prepare-sell','submit-sell','reconcile-sell','prepare-withdrawal','submit-withdrawal','reconcile-withdrawal','verify']);
export type CanaryAction=z.infer<typeof canaryActionSchema>;
export const canaryOriginalSchema=z.object({key:canaryStepSchema,operationId:z.uuid(),reviewHash:z.string().regex(/^[a-f0-9]{64}$/),review:z.record(z.string(),z.unknown()),
 state:z.enum(['prepared','attempting','unknown','observed']),submissionAttempted:z.boolean(),result:z.record(z.string(),z.unknown()).nullable(),createdAt:z.iso.datetime()}).strict();
export type CanaryOriginal=z.infer<typeof canaryOriginalSchema>;
export const canaryRunSchema=z.object({version:z.literal(1),manifest:canaryManifestSchema,manifestHash:z.string().regex(/^[a-f0-9]{64}$/),apiOrigin:z.string().url(),
 boundWalletId:z.uuid().nullable(),walletReady:z.boolean(),draft:draftRevisionSchema.nullable(),quote:z.record(z.string(),z.unknown()).nullable(),
 originals:z.array(canaryOriginalSchema).max(7),pendingPreparation:z.string().max(60).nullable(),pendingOriginal:z.object({kind:z.enum(['setup','wallet','buy','sell']),key:z.uuid()}).strict().nullable().default(null),buyInventoryProof:z.record(z.string(),z.unknown()).nullable(),
 createdAt:z.iso.datetime(),updatedAt:z.iso.datetime(),verifiedAt:z.iso.datetime().nullable()}).strict();
export type CanaryRun=z.infer<typeof canaryRunSchema>;
export const canaryClientReferenceSchema=z.object({runId:z.uuid(),ownerDid:z.string().startsWith('did:privy:').max(200),operationId:z.uuid(),reviewHash:z.string().regex(/^[a-f0-9]{64}$/),key:canaryStepSchema,stage:z.enum(['reviewed','signing','submitting'])}).strict();
export type CanaryClientReference=z.infer<typeof canaryClientReferenceSchema>;
export function assertCanaryActionStage(stage:'1'|'2'|'3',action:CanaryAction){
 if(stage==='1'&&action!=='status'||stage==='2'&&!['status','reconcile-preparation','prepare-setup','prepare-renewal','submit-setup','reconcile-setup','prepare-wrap','submit-wrap','reconcile-wrap'].includes(action)||stage==='3'&&!['status','reconcile-preparation','prepare-buy','submit-buy','reconcile-buy','prepare-sell','submit-sell','reconcile-sell','prepare-withdrawal','submit-withdrawal','reconcile-withdrawal','verify'].includes(action))throw new Error('CANARY_ACTION_STAGE_MISMATCH');
}
