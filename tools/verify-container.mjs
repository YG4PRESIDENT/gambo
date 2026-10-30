import{execFileSync,spawn,spawnSync}from'node:child_process';
import{readFile}from'node:fs/promises';
import{randomBytes}from'node:crypto';
import{SignJWT}from'jose';
import{migrationManifest}from'./lib/migrations.mjs';
if(process.env.GAMBO_CI_CONTAINER_SMOKE!=='true')throw new Error('Only the isolated ephemeral CI container fixture may run this command.');
const image=process.argv[2];if(!/^gambo-verify:[a-f0-9]{7,40}$/.test(image??''))throw new Error('An exact reviewed local build image is required.');
const suffix=process.pid,network=`gambo-ci-${suffix}`,names=[],secret=randomBytes(40).toString('hex'),password=randomBytes(32).toString('hex'),sandboxSecret=randomBytes(40).toString('hex'),secrets=[secret,password,sandboxSecret];
const owner=randomBytes(16).toString('hex');
let metro,networkCreated=false,stage='network';
const docker=(args,options={})=>execFileSync('docker',args,{encoding:'utf8',stdio:['pipe','pipe','pipe'],...options});
const dockerLogs=(name,tail=80)=>{const r=spawnSync('docker',['logs','--tail',String(tail),name],{encoding:'utf8',maxBuffer:524288});return String(r.stdout??'')+String(r.stderr??'');};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const redact=text=>secrets.reduce((out,value)=>out.replaceAll(value,'[fixture-secret-redacted]'),String(text)).replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[fixture-jwt-redacted]');
async function wait(url){for(let i=0;i<120;i++){try{const r=await fetch(url,{signal:AbortSignal.timeout(3000)});if(r.ok)return;}catch{/* owned fixture startup */}await pause(500);}throw new Error('Fixture readiness timeout');}
try{
 docker(['network','create','--label',`app.gambo.verify=${owner}`,network]);networkCreated=true;stage='postgres';
 const database=`gambo-ci-db-${suffix}`;names.push(database);
 docker(['run','-d','--name',database,'--label',`app.gambo.verify=${owner}`,'--network',network,'--network-alias','database','-e',`POSTGRES_PASSWORD=${password}`,'-e','POSTGRES_DB=gambo_local','postgres:17.10-bookworm']);
 let connected=false;for(let i=0;i<40;i++){try{docker(['exec',database,'pg_isready','-h','127.0.0.1','-U','postgres','-d','gambo_local']);connected=true;break;}catch{await pause(500);}}if(!connected)throw new Error('Fixture database unavailable');
 stage='immutable-migrations';
 const manifest=await migrationManifest();let sql="create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;grant usage on schema public to service_role;create role authenticator login noinherit password '"+password+"';grant anon,authenticated,service_role to authenticator;create table public.gambo_local_migrations(name text primary key,sha256 text not null);";
 for(const item of manifest)sql+=`\nbegin;${item.sql}\ninsert into gambo_local_migrations values('${item.name}','${item.sha256}');commit;\n`;
 docker(['exec','-i',database,'psql','-X','-q','-v','ON_ERROR_STOP=1','-U','postgres','-d','gambo_local'],{input:sql});stage='postgrest';
 const rest=`gambo-ci-rest-${suffix}`;names.push(rest);
 docker(['run','-d','--name',rest,'--label',`app.gambo.verify=${owner}`,'--network',network,'--network-alias','rest','-e',`PGRST_DB_URI=postgres://authenticator:${password}@database:5432/gambo_local`,'-e',`PGRST_JWT_SECRET=${secret}`,'-e','PGRST_DB_ANON_ROLE=anon','postgrest/postgrest:v16.5']);
 const gateway=`gambo-ci-gateway-${suffix}`;names.push(gateway);
 docker(['run','-d','--name',gateway,'--label',`app.gambo.verify=${owner}`,'--network',network,'--network-alias','gateway','-p','127.0.0.1:3015:3015','-e','GAMBO_CI_CONTAINER_SMOKE=true',image,'node','tools/ci-rest-gateway.mjs']);
 const token=await new SignJWT({role:'service_role'}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('30m').sign(new TextEncoder().encode(secret));secrets.push(token);
 stage='production-api-and-worker';const api=`gambo-ci-api-${suffix}`;names.push(api);
 docker(['run','-d','--name',api,'--label',`app.gambo.verify=${owner}`,'--network',network,'-p','127.0.0.1:3019:3010','-e','EXECUTION_ENV=live','-e','SUPABASE_URL=http://gateway:3015','-e',`SUPABASE_SERVICE_ROLE_KEY=${token}`,'-e','GAMBO_RECONCILIATION_ENABLED=true','-e','GAMBO_TRADING_ENABLED=false','-e','GAMBO_EXITS_ENABLED=false',image,'node','tools/start-node.mjs','--all']);
 await wait('http://127.0.0.1:3019/api/health/live');stage='schema-and-truthful-readiness';
 await wait('http://127.0.0.1:3019/api/health/readiness');
 const readiness=await fetch('http://127.0.0.1:3019/api/health/readiness'),data=(await readiness.json()).data;
 if(readiness.status!==200||data.ready!==true||data.scope!=='infrastructure-only'||data.financialClearance!==false||!data.worker.ready||!data.database.migrations.verified||data.database.migrations.expected!==manifest.length||data.database.scope!=='local')throw new Error('Actual infrastructure/schema/worker evidence mismatch');
 const capabilities=await fetch('http://127.0.0.1:3019/api/health/capabilities'),facts=(await capabilities.json()).data;
 if(capabilities.status!==200||facts.financialReady!==false||facts.venue_execution.credentialAcceptanceVerified!==false||facts.kalshi_feed.critical!==false)throw new Error('Capabilities must stay readable and separate from money permission');
 stage='durable-worker-ticks';await pause(32000);const logs=dockerLogs(api);if(!logs.includes('"enabled":true')||!logs.includes('"ledgerInspected":0')||!logs.includes('"chatInspected":{"inbox":0,"outbound":0}')||logs.includes('RECOVERY_TICK_UNCONFIRMED')||logs.includes('CHAT_RECOVERY_UNCONFIRMED'))throw new Error('Actual durable worker tick failed');
 stage='signal-drain';docker(['stop','--time','25',api]);if(docker(['inspect','--format','{{.State.ExitCode}}',api]).trim()!=='0')throw new Error('Owned API/worker shutdown failed');
 console.log(JSON.stringify({dockerBuilt:true,nodeApi:true,durableWorker:true,migrations:manifest.length,isolatedDatabase:'gambo_local CI fixture',shutdownVerified:true,infrastructureReady:true,productionFinancialReadiness:false}));
 // Separate explicit Sandbox profile, namespace, signing key and loopback request/storage.
 // No live credentials, approvals or customer profiles are reused. PostgreSQL remains ephemeral.
 stage='sandbox-schema';docker(['exec','-i',database,'psql','-X','-q','-v','ON_ERROR_STOP=1','-U','postgres','-d','gambo_local'],{input:(await readFile('tools/sandbox-schema.sql','utf8'))+'\n'+(await readFile('tools/sandbox-debug-schema.sql','utf8'))+"\nNOTIFY pgrst, 'reload schema';"});await pause(1000);
 const practice=`gambo-ci-sandbox-${suffix}`;names.push(practice);
 docker(['run','-d','--name',practice,'--label',`app.gambo.verify=${owner}`,'--network','host','-e','NODE_ENV=development','-e','EXECUTION_ENV=sandbox','-e','SANDBOX_EXECUTION_MODE=true','-e','GAMBO_LOCAL_PROFILE=true','-e','GAMBO_CLIENT_ORIGINS=http://localhost:8081,http://127.0.0.1:8081','-e','SUPABASE_URL=http://127.0.0.1:3015','-e',`SUPABASE_SERVICE_ROLE_KEY=${token}`,'-e',`GAMBO_SANDBOX_JWT_SECRET=${sandboxSecret}`,'-e','GAMBO_TRADING_ENABLED=false','-e','GAMBO_EXITS_ENABLED=false',image,'node','node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3010']);
 stage='sandbox-api';await wait('http://127.0.0.1:3010/api/v1/sandbox/config');
 stage='sandbox-metro';
 const clientEnv={};for(const key of['PATH','HOME','TMPDIR','TEMP','SystemRoot'])if(process.env[key])clientEnv[key]=process.env[key];
 Object.assign(clientEnv,{CI:'true',BROWSER:'none',EXPO_NO_TELEMETRY:'1',EXPO_NO_DOTENV:'1',EXPO_PUBLIC_EXECUTION_ENV:'sandbox',EXPO_PUBLIC_SANDBOX_EXECUTION_MODE:'true',EXPO_PUBLIC_API_URL:'http://127.0.0.1:3010',EXPO_PUBLIC_PRIVY_APP_ID:'',EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID:'',NODE_OPTIONS:'--max-old-space-size=2048'});
 metro=spawn('npm',['exec','--workspace=@gambo/client','--','expo','start','--dev-client','--web','--host','localhost','--port','8081','--max-workers','1'],{env:clientEnv,stdio:'inherit',detached:true});
 await wait('http://localhost:8081/status');stage='warm-current-sandbox-bundle';
 const html=await(await fetch('http://localhost:8081')).text();
 for(const match of html.matchAll(/<script[^>]+src="([^"]+bundle[^\"]*)"/g)){const url=new URL(match[1].replaceAll('&amp;','&'),'http://localhost:8081');if(url.origin!=='http://localhost:8081')throw new Error('Nonlocal bundle');const response=await fetch(url,{signal:AbortSignal.timeout(120000)});if(!response.ok||!response.body)throw new Error('Current bundle unavailable');let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>33554432)throw new Error('Bundle bound exceeded');}}
 stage='actual-sandbox-browser-journeys';
 execFileSync('npm',['run','test:e2e:sandbox'],{env:{...clientEnv,PATH:process.env.PATH},stdio:'inherit',timeout:480000});
 console.log('Current isolated Sandbox browser journeys verified with this exact commit/native patch.');
}catch(error){console.error(`Container verification failed at ${stage}; no credentials/private environment logged.`);
 if(stage==='immutable-migrations')console.error(redact(error.stderr??''));
 if(stage==='schema-and-truthful-readiness')try{const r=await fetch('http://127.0.0.1:3019/api/health/readiness',{signal:AbortSignal.timeout(4000)});const h=(await r.json()).data;console.error(JSON.stringify({status:r.status,scope:h?.scope,database:h?.database,worker:h?.worker}));}catch{/* bounded public health evidence only */}
 for(const name of names)try{if(docker(['inspect','--format','{{index .Config.Labels "app.gambo.verify"}}',name]).trim()===owner)console.error(`${name}: ${redact(dockerLogs(name,25))}`);}catch{/* owned fixture log unavailable */}process.exitCode=1;}
finally{if(metro?.pid){try{process.kill(-metro.pid,'SIGTERM');}catch{/* exact owned group only */}await pause(1500);try{process.kill(-metro.pid,'SIGKILL');}catch{/* already exited */}}
 for(const name of names.reverse())try{if(docker(['inspect','--format','{{index .Config.Labels "app.gambo.verify"}}',name]).trim()===owner)docker(['rm','-f','-v',name]);}catch{/* exact ownership label; fixture volumes only */}if(networkCreated)try{docker(['network','rm',network]);}catch{/* exact network created above only */}}
