import { spawn } from 'node:child_process';
const mode=process.env.EXECUTION_ENV??'live',args=process.argv.slice(2);
if(mode!=='live')throw new Error('Hosted Node startup only accepts EXECUTION_ENV=live. Sandbox remains loopback solo:local infrastructure.');
if(process.env.SANDBOX_EXECUTION_MODE==='true'||process.env.GAMBO_LOCAL_PROFILE==='true')throw new Error('Refusing a mixed local Sandbox / hosted profile.');
if(Number(process.versions.node.split('.')[0])!==24)throw new Error('Node 24 is required.');
if(args.some(v=>!['--worker','--all'].includes(v))||args.includes('--worker')&&args.includes('--all'))throw new Error('Choose API, --worker or explicit --all.');
if(args.includes('--all')&&process.env.GAMBO_RECONCILIATION_ENABLED!=='true')throw new Error('Combined startup requires an explicitly enabled durable read-only worker.');
const port=process.env.PORT??'3010';if(!/^\d{2,5}$/.test(port)||Number(port)>65535)throw new Error('Invalid Node port.');
const api=['node_modules/next/dist/bin/next','start','--hostname','0.0.0.0','--port',port],worker=['--conditions=react-server','--import','tsx','tools/reconcile-financials.ts','--watch'];
const children=[];let stopping=false,drain;
function stop(code,signal='SIGTERM'){
 if(stopping)return;stopping=true;process.exitCode=code;
 for(const child of children)if(child.exitCode===null)child.kill(signal);
 drain=setTimeout(()=>{for(const child of children)if(child.exitCode===null)child.kill('SIGKILL');},20000);drain.unref();
}
for(const command of args.includes('--all')?[api,worker]:[args.includes('--worker')?worker:api]){
 const child=spawn(process.execPath,command,{stdio:'inherit',env:{...process.env,EXECUTION_ENV:'live'}});children.push(child);
 child.once('error',()=>{console.error('Owned Node service failed. No migration or financial replay was attempted.');stop(1);});
 child.once('exit',()=>{if(!stopping)stop(1);if(children.every(c=>c.exitCode!==null||c.signalCode!==null))clearTimeout(drain);});
}
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>stop(0,signal));
