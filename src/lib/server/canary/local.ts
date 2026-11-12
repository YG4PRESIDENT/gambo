import 'server-only';
import {canaryRuntimeFS,canaryRuntimePath} from './runtime-fs';
import {parseEnv} from 'node:util';
import {z} from '@gambo/core/validation';
import {signatureSchema} from '@gambo/core/signing';
import {CANARY_ACK,canaryActionSchema,assertCanaryActionStage} from '../../../../packages/core/src/live-canary';
import {ApiError} from '../api-v1';
import {assertSandboxRequest} from '../sandbox/access';
import {runCanaryHandshake} from './handshake';
import {canaryApiOrigin,createCanaryAPI} from './api';
import {openCanaryJournal,readCanaryManifest} from './journal';
import {createCanaryEvidence} from './evidence';
import {createCanaryRunner} from './runner';
import {writeLiveCanaryReport} from './report';
const inputSchema=z.object({stage:z.enum(['1','2','3']),action:canaryActionSchema.default('status'),confirmLiveCanary:z.literal(true),approveReview:z.string().regex(/^[a-f0-9]{64}$/).optional(),acknowledgement:z.literal(CANARY_ACK).optional(),signature:signatureSchema.optional()}).strict();
export async function localCanaryEnvironment(root=process.cwd()):Promise<NodeJS.ProcessEnv>{
 const {lstat,readFile}=await canaryRuntimeFS(),{resolve}=await canaryRuntimePath();const file=resolve(root,'.env.local'),stat=await lstat(file).catch(()=>null);if(!stat||!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid?.()||stat.size>131072||(stat.mode&0o077)!==0)throw new Error('CANARY_PRIVATE_ENV_FILE_REQUIRED');
 // Explicitly reload the private file, NEVER the local supervisor's loopback DB
 // override. Only NODE_ENV/PATH are harmless host metadata; no values go to Expo.
 return {...parseEnv(await readFile(file,'utf8')),NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH};
}
export async function localCanaryAction(request:Request,raw:unknown){
 assertSandboxRequest(request);const input=inputSchema.parse(raw);assertCanaryActionStage(input.stage,input.action);const env=await localCanaryEnvironment();
 if(env.GAMBO_CANARY_DEBUG_READ_ENABLED!=='true')throw new ApiError(403,'CANARY_DEBUG_DISABLED','Explicit local canary read enablement is required. No probe or money action ran.');
 if(input.stage==='1'){
  if(input.action!=='status'||input.signature||input.approveReview||input.acknowledgement)throw new ApiError(400,'CANARY_STAGE_ONE_ISOLATION_REQUIRED','Stage1 in /debug is strictly read-only. Metered model parsing requires separate CLI opt-in.');
  return runCanaryHandshake({...env,EXECUTION_ENV:'live',SANDBOX_EXECUTION_MODE:'false'},{includeMeteredParse:false});
 }
 const observation=input.action==='status'||input.action==='verify'||input.action.startsWith('reconcile-');
 if(!observation&&env.GAMBO_CANARY_DEBUG_MONEY_ENABLED!=='true')throw new ApiError(403,'CANARY_LIVE_ACTION_DISABLED','Real canary preparation/signing/submission requires separate explicit local enablement and the original live owner.');
 const bearer=/^Bearer ([^\s]+)$/.exec(request.headers.get('authorization')??'')?.[1];if(!bearer)throw new ApiError(401,'CANARY_REAL_OWNER_REQUIRED','A real Privy owner session is required. A practice signer/token is never accepted.');
 const {resolve,sep}=await canaryRuntimePath();const base=resolve(process.cwd(),'.pi/state/live-canary'),path=resolve(env.GAMBO_CANARY_MANIFEST_PATH??'');if(!path.startsWith(base+sep))throw new ApiError(503,'CANARY_PRIVATE_MANIFEST_REQUIRED','Configure the exact private canary manifest under .pi/state/live-canary.');
 const manifest=await readCanaryManifest(path),api=await createCanaryAPI({...env,GAMBO_CANARY_OWNER_ACCESS_TOKEN:bearer},manifest),journal=await openCanaryJournal(manifest,canaryApiOrigin(env.GAMBO_CANARY_API_ORIGIN));
 // Real session and exact manifest identity are verified before opening an
 // original journal. Root Sandbox auth, SQL/storage and slip state are unused.
 const result=await createCanaryRunner(journal,api,createCanaryEvidence(api)).act({...input,stage:input.stage});
 if(input.action==='verify'){const run=await journal.load();const record=z.object({state:z.literal('VERIFIED'),verified:z.unknown()}).parse(result);await writeLiveCanaryReport(process.cwd(),run,record.verified);}
 const retained=(await journal.load()).originals.at(-1),review=retained?.state==='prepared'&&!retained.submissionAttempted?retained.review:undefined;
 return {...result,...(review?{review}:{}),runId:manifest.runId,ownerDid:manifest.ownerDid,capUnits:manifest.budgetUnits,localSandboxUnchanged:true};
}
