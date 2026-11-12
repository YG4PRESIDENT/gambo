import {resolve} from 'node:path';
import {z} from '@gambo/core/validation';
import {CANARY_ACK,canaryActionSchema,canaryStageSchema,assertCanaryActionStage} from '../packages/core/src/live-canary';
import {runCanaryHandshake} from '../src/lib/server/canary/handshake';
import {canaryApiOrigin,createCanaryAPI} from '../src/lib/server/canary/api';
import {openCanaryJournal,readCanaryManifest,readCanarySignature} from '../src/lib/server/canary/journal';
import {createCanaryRunner} from '../src/lib/server/canary/runner';
import {createCanaryEvidence} from '../src/lib/server/canary/evidence';
import {writeLiveCanaryReport} from '../src/lib/server/canary/report';
const help=`Live canary — three isolated stages; never an automatic money/signing loop.

npm run verify:live-canary -- --stage=1
  Default: no model completion, no financial mutation; model auth is not parse proof.
  --include-metered-parse additionally authorizes ONE approved/quota-reserved model
  attempt. It MAY COST MONEY and cannot be called a $0 test.

npm run verify:live-canary -- --stage=2 --manifest=.pi/state/live-canary/manifest.json --action=prepare-setup
  If a preparation acknowledgement is lost, use --action=reconcile-preparation:
  read the retained owner/key only; no new quote/signature/financial POST is sent.
  Repeat prepare-setup only after the original phase is verified. Each DEPLOY,
  APPROVALS and CREDENTIALS step has its own review and explicit submit action.
  Separate prepare-wrap / submit-wrap / reconcile-wrap checks the exact source.

npm run verify:live-canary -- --stage=3 --manifest=... --action=prepare-buy
  Then separately submit-buy/reconcile-buy, prepare-sell/submit-sell/reconcile-sell,
  prepare-withdrawal/submit-withdrawal/reconcile-withdrawal, and verify.
  BUY all-in debit is capped at 2 pUSD including fees. No automatic downsizing,
  substitution, unwind, new signatures, repeat financial POST or all-stage flag.

Every submit requires --approve-review=<64-hex-original-digest> and
--acknowledge-exact-action. Non-deployment submits also require
--signature-file=<0600 JSON containing operationId, reviewHash, signature>.
Obtain that exact purpose signature from the original owner-controlled wallet;
NEVER put an EOA private key in Node, this CLI or .env.local. Prepared identities
are persisted before any signing handoff. ERC20 caps do NOT bound the named
ERC1155 operators' authority over ALL positions in their contracts.

Stage2/3 require an accepted HTTPS LIVE Node API and independently verified owner,
customer/operator/provider/deployment/sponsorship/funding/money-out facts. Keys
and green CI do not supply those facts. Global US OPEN remains denied. Local
localhost:8081 stays Sandbox. Default --action=status never submits a money action.

--action=verify writes docs/acceptance/LIVE-CANARY-REPORT.md ONLY after independent
canonical receipt, custody, Data API v2 and original-ledger checks succeed.
Missing/unknown evidence never produces a live pass or placeholder hashes.
`;
function args(){const values=new Map<string,string>();for(const arg of process.argv.slice(2)){const m=/^--([a-z-]+)(?:=(.*))?$/.exec(arg);if(!m||values.has(m[1]!))throw new Error('CANARY_ARGUMENT_INVALID');values.set(m[1]!,m[2]??'true');}
 const allowed=['help','stage','action','manifest','approve-review','signature-file','acknowledge-exact-action','include-metered-parse'];if([...values.keys()].some(k=>!allowed.includes(k)))throw new Error('CANARY_ARGUMENT_INVALID');return values;}
async function main(){if(Number(process.versions.node.split('.')[0])!==24)throw new Error('CANARY_NODE_24_REQUIRED');const options=args();if(options.has('help')||!options.has('stage')){console.log(help);return;}
 const stage=canaryStageSchema.parse(options.get('stage')),action=canaryActionSchema.parse(options.get('action')??'status');assertCanaryActionStage(stage,action);
 if(stage==='1'){
  if(options.has('manifest')||options.has('signature-file')||options.has('approve-review')||options.has('acknowledge-exact-action'))throw new Error('CANARY_STAGE_ONE_ISOLATION_REQUIRED');
  // This isolated probe snapshot does not change process.env, the owned local
  // supervisor, its Sandbox configuration, live execution flags or any policies.
  const env={...process.env,EXECUTION_ENV:'live',SANDBOX_EXECUTION_MODE:'false'},result=await runCanaryHandshake(env,{includeMeteredParse:options.get('include-metered-parse')==='true'});
  console.log(JSON.stringify(result,null,2));if(result.state!=='PASSED')process.exitCode=2;return;
 }
 if(options.has('include-metered-parse'))throw new Error('CANARY_STAGE_ISOLATION_REQUIRED');
 const file=options.get('manifest');if(!file)throw new Error('CANARY_PRIVATE_MANIFEST_REQUIRED');
 const manifest=await readCanaryManifest(resolve(file)),api=await createCanaryAPI(process.env,manifest),journal=await openCanaryJournal(manifest,canaryApiOrigin(process.env.GAMBO_CANARY_API_ORIGIN));
 const runner=createCanaryRunner(journal,api,createCanaryEvidence(api));
 let signature:string|undefined;
 if(options.has('signature-file')){const run=await journal.load(),digest=options.get('approve-review'),original=run.originals.find(s=>s.reviewHash===digest);if(!original)throw new Error('CANARY_ORIGINAL_REVIEW_REQUIRED');signature=await readCanarySignature(resolve(options.get('signature-file')!),original.operationId,original.reviewHash);}
 const result=await runner.act({stage,action,approveReview:options.get('approve-review'),acknowledgement:options.get('acknowledge-exact-action')==='true'?CANARY_ACK:undefined,signature});
 if(action==='verify'){const run=await journal.load(),record=z.object({state:z.literal('VERIFIED'),verified:z.unknown()}).parse(result),path=await writeLiveCanaryReport(process.cwd(),run,record.verified);console.log(JSON.stringify({state:'VERIFIED',report:path,scope:'actual-operation-evidence-not-launch-or-jurisdiction-clearance'}));}
 else{const value={...result} as Record<string,unknown>;delete value.review;console.log(JSON.stringify({...value,originalArtifact:journal.file},null,2));}
}
void main().catch(error=>{const message=error instanceof Error&&/^[A-Z][A-Z0-9_]{2,100}$/.test(error.message)?error.message:error instanceof z.ZodError?'CANARY_INPUT_INVALID':'CANARY_UNCONFIRMED';console.error(JSON.stringify({state:'BLOCKED_OR_UNCONFIRMED',reason:message,mayResubmit:false,secretsPrinted:false}));process.exitCode=2;});
