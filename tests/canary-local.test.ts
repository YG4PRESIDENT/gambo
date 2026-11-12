import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,chmod,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {localCanaryEnvironment,localCanaryAction} from '../src/lib/server/canary/local';

test('local canary reads only its owner-private env snapshot, not supervisor loopback DB overrides; unsafe/symlink files are rejected',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gambo-canary-private-env-')),url=process.env.SUPABASE_URL;
 try{process.env.SUPABASE_URL='http://127.0.0.1:3015';await writeFile(join(root,'.env.local'),'SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co\nGAMBO_CANARY_DEBUG_READ_ENABLED=false\n',{mode:0o600});
  const env=await localCanaryEnvironment(root);assert.equal(env.SUPABASE_URL,'https://abcdefghijklmnopqrst.supabase.co');assert.equal(process.env.SUPABASE_URL,'http://127.0.0.1:3015');assert.equal(env.GAMBO_CANARY_DEBUG_READ_ENABLED,'false');
  await chmod(join(root,'.env.local'),0o644);await assert.rejects(localCanaryEnvironment(root),/PRIVATE_ENV/);await rm(join(root,'.env.local'));await writeFile(join(root,'private'),'',{mode:0o600});await symlink(join(root,'private'),join(root,'.env.local'));await assert.rejects(localCanaryEnvironment(root),/PRIVATE_ENV/);
 }finally{if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;await rm(root,{recursive:true,force:true});}
});

test('actual local action handler denies external realm/origin, missing read gate, metered body flags and money preparation without any provider request or practice-token authority',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gambo-canary-local-')),cwd=process.cwd(),previous={...process.env},fetch=globalThis.fetch;let requests=0;
 try{process.chdir(root);Object.assign(process.env,{EXECUTION_ENV:'sandbox',SANDBOX_EXECUTION_MODE:'true',GAMBO_LOCAL_PROFILE:'true',SUPABASE_URL:'http://127.0.0.1:3015'});globalThis.fetch=async()=>{requests++;throw new Error('Unexpected provider request');};
  await writeFile(join(root,'.env.local'),'GAMBO_CANARY_DEBUG_READ_ENABLED=false\nGAMBO_CANARY_DEBUG_MONEY_ENABLED=false\n',{mode:0o600});
  const req=new Request('http://127.0.0.1:3010/api/local/live-canary'),input={stage:'1',action:'status',confirmLiveCanary:true};
  await assert.rejects(localCanaryAction(req,input),{code:'CANARY_DEBUG_DISABLED'});
  await assert.rejects(localCanaryAction(new Request('https://foreign.operator.org/api/local/live-canary'),input),{code:'NOT_FOUND'});
  await assert.rejects(localCanaryAction(req,{...input,includeMeteredParse:true}));
  await writeFile(join(root,'.env.local'),'GAMBO_CANARY_DEBUG_READ_ENABLED=true\nGAMBO_CANARY_DEBUG_MONEY_ENABLED=false\n',{mode:0o600});
  await assert.rejects(localCanaryAction(req,{...input,stage:'2',action:'prepare-setup'}),{code:'CANARY_LIVE_ACTION_DISABLED'});
  await assert.rejects(localCanaryAction(req,{...input,stage:'3',action:'submit-buy'}),{code:'CANARY_LIVE_ACTION_DISABLED'});
  await assert.rejects(localCanaryAction(new Request(req,{headers:{Authorization:'Bearer recorded-practice-not-a-real-owner'}}),{...input,stage:'2'}),{code:'CANARY_PRIVATE_MANIFEST_REQUIRED'});
  process.env.EXECUTION_ENV='live';process.env.SANDBOX_EXECUTION_MODE='false';await assert.rejects(localCanaryAction(req,input),{code:'NOT_FOUND'});assert.equal(requests,0);
 }finally{process.chdir(cwd);globalThis.fetch=fetch;for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous);await rm(root,{recursive:true,force:true});}
});
