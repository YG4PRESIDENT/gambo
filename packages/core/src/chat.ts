import { z } from './validation';
import { draftInputSchema } from './bets';
import { unitsSchema } from './money';
export const chatChannelSchema=z.enum(['imessage','whatsapp','telegram']);
export type ChatChannel=z.infer<typeof chatChannelSchema>;
export const visualSlipSchema=z.object({id:z.uuid(),roomId:z.uuid().nullable(),realm:z.enum(['sandbox','live']),input:draftInputSchema.nullable(),
 legs:z.array(z.object({label:z.string().max(500),pricePpm:unitsSchema.nullable()})).max(10),stakeUnits:unitsSchema.nullable(),payoutUnits:unitsSchema.nullable(),
 pricingSource:z.enum(['sandbox-model','indicative-public','unavailable']),questions:z.array(z.string().max(1000)).max(20),
 benchmark:z.string().max(300),authorization:z.literal('none')}).strict();
export type VisualSlip=z.infer<typeof visualSlipSchema>;
export type ChatMessage={id:string;direction:'in'|'out';kind:'basic'|'typing'|'reaction'|'card'|'receipt';payload:{text?:string;slipId?:string;roomId?:string;effect?:string;emoji?:string;receiptKind?:string;stakeUnits?:string;payoutUnits?:string};state:string;created_at:string};
export type ChatTranscript={id:string;viewer:string;channel:ChatChannel;deliveryMode:'local'|'flow';roomId:string|null;messages:ChatMessage[];slips:VisualSlip[];groupSupport:string};
export function chatAmount(units:string){const n=BigInt(units),whole=n/1000000n,f=(n%1000000n).toString().padStart(6,'0');return `$${whole}.${f.replace(/0+$/,'').padEnd(2,'0')}`;}
