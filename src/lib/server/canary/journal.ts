import 'server-only';
import {createHash,randomUUID} from 'node:crypto';
import {canaryRuntimeFS,canaryRuntimePath} from './runtime-fs';
import {canaryCanonicalJson,canaryManifestSchema,canaryRunSchema,type CanaryManifest,type CanaryRun,type CanaryStep} from '../../../../packages/core/src/live-canary';
export function canaryHash(value:unknown):string {
 return createHash('sha256').update(canaryCanonicalJson(value)).digest('hex');
}
function noSecrets(value:unknown){if(Array.isArray(value)){for(const x of value)noSecrets(x);}else if(value&&typeof value==='object')for(const[k,v]of Object.entries(value)){if(/^(?:signature|privateKey|accessToken|authorization|credentials|ciphertext|apiKey|secret|passphrase)$/i.test(k))throw new Error('CANARY_SECRET_PERSISTENCE_DENIED');noSecrets(v);}}
async function privateDirectory(path:string){const{mkdir,lstat}=await canaryRuntimeFS();await mkdir(path,{recursive:true,mode:0o700});const stat=await lstat(path);if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid?.()||(stat.mode&0o077)!==0)throw new Error('CANARY_PRIVATE_DIRECTORY_REQUIRED');}
async function privateRead(path:string,max=1048576){const{lstat,readFile}=await canaryRuntimeFS();const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid?.()||(stat.mode&0o077)!==0||stat.size>max)throw new Error('CANARY_PRIVATE_FILE_REQUIRED');return readFile(path,'utf8');}
async function exclusive(path:string,value:unknown){const{open}=await canaryRuntimeFS();const handle=await open(path,'wx',0o600);try{await handle.writeFile(JSON.stringify(value,null,2));await handle.sync();}finally{await handle.close();}}
export async function canaryStateDirectory(root=process.cwd()){const{resolve}=await canaryRuntimePath();return resolve(root,'.pi/state/live-canary');}
export async function readCanaryManifest(path:string):Promise<CanaryManifest>{return canaryManifestSchema.parse(JSON.parse(await privateRead(path,32768)));}
export async function readCanarySignature(path:string,operationId:string,reviewHash:string):Promise<string>{
 const v=JSON.parse(await privateRead(path,4096)) as Record<string,unknown>;
 if(Object.keys(v).sort().join(',')!=='operationId,reviewHash,signature'||v.operationId!==operationId||v.reviewHash!==reviewHash||typeof v.signature!=='string'||!/^0x[\da-fA-F]{130}$/.test(v.signature))throw new Error('CANARY_ORIGINAL_SIGNATURE_REQUIRED');return v.signature;
}
export async function openCanaryJournal(raw:unknown,apiOrigin:string,options:{root?:string;now?:()=>number}={}){
 const{rename,open,unlink,lstat}=await canaryRuntimeFS(),{join}=await canaryRuntimePath();const manifest=canaryManifestSchema.parse(raw),dir=await canaryStateDirectory(options.root),clock=options.now??Date.now;await privateDirectory(dir);
 const file=join(dir,`${manifest.runId}.json`),hash=canaryHash(manifest),pointer=join(dir,`owner-${manifest.ownerId}-${manifest.ownerEoa.toLowerCase()}.json`);
 try{const old=JSON.parse(await privateRead(pointer,4096));if(old.runId!==manifest.runId||old.manifestHash!==hash)throw new Error('CANARY_ORIGINAL_RUN_REQUIRED');}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;await exclusive(pointer,{runId:manifest.runId,manifestHash:hash});}
 let initial:CanaryRun;
 try{initial=canaryRunSchema.parse(JSON.parse(await privateRead(file)));}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;const now=new Date(clock()).toISOString();initial={version:1,manifest,manifestHash:hash,apiOrigin,boundWalletId:manifest.walletId,walletReady:false,draft:null,quote:null,originals:[],pendingPreparation:null,pendingOriginal:null,buyInventoryProof:null,createdAt:now,updatedAt:now,verifiedAt:null};await exclusive(file,initial);}
 function validate(run:CanaryRun){canaryRunSchema.parse(run);noSecrets(run);if(run.manifestHash!==hash||canaryHash(run.manifest)!==hash||run.apiOrigin!==apiOrigin)throw new Error('CANARY_ORIGINAL_CONTEXT_CHANGED');for(const s of run.originals)if(canaryHash(s.review)!==s.reviewHash)throw new Error('CANARY_ORIGINAL_REVIEW_CHANGED');}
 validate(initial);
 async function load(){const run=canaryRunSchema.parse(JSON.parse(await privateRead(file)));validate(run);for(const s of run.originals){try{const claim=JSON.parse(await privateRead(join(dir,`${manifest.runId}.${s.key}.once`),4096));if(claim.operationId!==s.operationId||claim.reviewHash!==s.reviewHash)throw new Error('CANARY_ORIGINAL_CLAIM_CHANGED');if(!s.submissionAttempted){s.submissionAttempted=true;s.state='unknown';}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}return run;}
 return {file,dir,load,
  async save(run:CanaryRun){validate(run);const old=await load();if(old.boundWalletId&&old.boundWalletId!==run.boundWalletId)throw new Error('CANARY_WALLET_REPLACEMENT_DENIED');
   for(const s of old.originals){const next=run.originals.find(n=>n.key===s.key);if(!next||next.operationId!==s.operationId||next.reviewHash!==s.reviewHash||s.submissionAttempted&&!next.submissionAttempted)throw new Error('CANARY_ORIGINAL_REPLACEMENT_DENIED');}
   const updated={...run,updatedAt:new Date(clock()).toISOString()},tmp=join(dir,`${manifest.runId}.${randomUUID()}.tmp`);await exclusive(tmp,updated);await rename(tmp,file);
  },
  async claimSubmission(key:CanaryStep,operationId:string,reviewHash:string){await exclusive(join(dir,`${manifest.runId}.${key}.once`),{operationId,reviewHash,claimedAt:new Date(clock()).toISOString()});},
  async withLock<T>(observationOnly:boolean,work:()=>Promise<T>):Promise<T>{const lock=join(dir,`${manifest.runId}.lock`);let handle;
   try{handle=await open(lock,'wx',0o600);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST'||!observationOnly)throw new Error('CANARY_ORIGINAL_RECONCILIATION_REQUIRED');
    const prior=JSON.parse(await privateRead(lock,4096));if(prior.runId!==manifest.runId||prior.manifestHash!==hash||!Number.isSafeInteger(prior.pid)||prior.pid<1)throw new Error('CANARY_LOCK_UNCONFIRMED');
    let alive=true;try{process.kill(prior.pid,0);}catch(e){if((e as NodeJS.ErrnoException).code==='ESRCH')alive=false;else throw new Error('CANARY_LOCK_UNCONFIRMED');}
    if(alive)throw new Error('CANARY_BUSY');await rename(lock,join(dir,`${manifest.runId}.${randomUUID()}.abandoned-lock`));handle=await open(lock,'wx',0o600);
   }
   const inode=(await handle.stat()).ino;try{await handle.writeFile(JSON.stringify({runId:manifest.runId,manifestHash:hash,pid:process.pid}));await handle.sync();return await work();}finally{await handle.close();const stat=await lstat(lock).catch(()=>null);if(stat?.ino===inode)await unlink(lock);}
  }};
}
export type CanaryJournal=Awaited<ReturnType<typeof openCanaryJournal>>;
