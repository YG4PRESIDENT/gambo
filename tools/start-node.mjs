import { spawn } from 'node:child_process';
const mode=process.env.EXECUTION_ENV??'live';
if(mode!=='live')throw new Error('Hosted Node startup only accepts EXECUTION_ENV=live. Sandbox remains loopback solo:local infrastructure.');
if(process.env.SANDBOX_EXECUTION_MODE==='true'||process.env.GAMBO_LOCAL_PROFILE==='true')throw new Error('Refusing a mixed local Sandbox / hosted profile.');
if(Number(process.versions.node.split('.')[0])!==24)throw new Error('Node 24 is required.');
const worker=process.argv.includes('--worker');
const port=process.env.PORT??'3010';if(!/^\d{2,5}$/.test(port)||Number(port)>65535)throw new Error('Invalid Node port.');
const args=worker?['--conditions=react-server','--import','tsx','tools/reconcile-financials.ts','--watch']
  :['node_modules/next/dist/bin/next','start','--hostname','0.0.0.0','--port',port];
const child=spawn(process.execPath,args,{stdio:'inherit',env:{...process.env,EXECUTION_ENV:'live'}});
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>child.kill(signal));
child.once('exit',(code)=>{process.exitCode=code??1;});
child.once('error',()=>{console.error('Owned Node service failed to start. No migration or financial retry was attempted.');process.exitCode=1;});
