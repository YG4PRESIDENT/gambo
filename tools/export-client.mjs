import { spawnSync } from 'node:child_process';
import { resolve,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
export function publicClientEnvironment(env){
  const mode=env.EXECUTION_ENV??'live';if(!['live','sandbox'].includes(mode))throw new Error('EXECUTION_ENV must be live or sandbox.');
  if(mode==='sandbox'&&env.NODE_ENV==='production')throw new Error('Do not publish the local Sandbox as a production finance app.');
  const result={};for(const key of ['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','LANG','TERM'])if(env[key])result[key]=env[key];
  for(const key of ['EXPO_PUBLIC_API_URL','EXPO_PUBLIC_LINK_ORIGIN','EXPO_PUBLIC_PRIVY_APP_ID','EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID','EXPO_PUBLIC_WALLET_LINK_AUDIENCE'])if(env[key])result[key]=env[key];
  if(env.NODE_ENV==='production'){
    const api=new URL(result.EXPO_PUBLIC_API_URL??'');if(api.protocol!=='https:'||api.username||api.password||api.search||api.hash)throw new Error('Production client requires its exact trusted HTTPS API URL.');
  }
  return {...result,EXECUTION_ENV:undefined,EXPO_PUBLIC_EXECUTION_ENV:mode,EXPO_PUBLIC_SANDBOX_EXECUTION_MODE:String(mode==='sandbox'),EXPO_NO_DOTENV:'1',EXPO_NO_TELEMETRY:'1',CI:'1',NODE_OPTIONS:'--max-old-space-size=1024'};
}
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);if(args.some((arg)=>!['--platform','web','all','ios','android','--output-dir'].includes(arg)&&!/^[/a-zA-Z0-9._-]+$/.test(arg)))throw new Error('Invalid export arguments.');
  const result=spawnSync(process.execPath,[resolve(root,'node_modules/expo/bin/cli'),'export','--max-workers','1',...(args.length?args:['--platform','web'])],
    {cwd:resolve(root,'apps/client'),env:publicClientEnvironment(process.env),stdio:'inherit'});process.exitCode=result.status??1;
}
