import{execFileSync}from'node:child_process';
import{randomBytes}from'node:crypto';
import{SignJWT}from'jose';
import{migrationManifest}from'./lib/migrations.mjs';
if(process.env.GAMBO_CI_CONTAINER_SMOKE!=='true')throw new Error('Only the isolated ephemeral CI container fixture may run this command.');
const image=process.argv[2];if(!/^gambo-verify:[a-f0-9]{7,40}$/.test(image??''))throw new Error('An exact reviewed local build image is required.');
const suffix=process.pid,network=`gambo-ci-${suffix}`,names=[],secret=randomBytes(40).toString('hex'),password=randomBytes(32).toString('hex');
const docker=(args,options={})=>execFileSync('docker',args,{encoding:'utf8',stdio:['pipe','pipe','pipe'],...options});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 docker(['network','create',network]);
 const database=`gambo-ci-db-${suffix}`;names.push(database);
 docker(['run','-d','--name',database,'--network',network,'--network-alias','database','-e',`POSTGRES_PASSWORD=${password}`,'-e','POSTGRES_DB=gambo_local','postgres:17.10-bookworm']);
 let connected=false;for(let i=0;i<40;i++){try{docker(['exec',database,'pg_isready','-h','127.0.0.1','-U','postgres','-d','gambo_local']);connected=true;break;}catch{await pause(500);}}if(!connected)throw new Error('Fixture database unavailable');
 const manifest=await migrationManifest();let sql="create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;grant usage on schema public to service_role;create role authenticator login noinherit password '"+password+"';grant anon,authenticated,service_role to authenticator;create table public.gambo_local_migrations(name text primary key,sha256 text not null);";
 for(const item of manifest)sql+=`\nbegin;${item.sql}\ninsert into gambo_local_migrations values('${item.name}','${item.sha256}');commit;\n`;
 docker(['exec','-i',database,'psql','-X','-q','-v','ON_ERROR_STOP=1','-U','postgres','-d','gambo_local'],{input:sql});
 const rest=`gambo-ci-rest-${suffix}`;names.push(rest);
 docker(['run','-d','--name',rest,'--network',network,'--network-alias','rest','-e',`PGRST_DB_URI=postgres://authenticator:${password}@database:5432/gambo_local`,'-e',`PGRST_JWT_SECRET=${secret}`,'-e','PGRST_DB_ANON_ROLE=anon','postgrest/postgrest:v16.5']);
 const gateway=`gambo-ci-gateway-${suffix}`;names.push(gateway);
 docker(['run','-d','--name',gateway,'--network',network,'--network-alias','gateway','-e','GAMBO_CI_CONTAINER_SMOKE=true',image,'node','tools/ci-rest-gateway.mjs']);
 const token=await new SignJWT({role:'service_role'}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('30m').sign(new TextEncoder().encode(secret));
 const api=`gambo-ci-api-${suffix}`;names.push(api);
 docker(['run','-d','--name',api,'--network',network,'-p','127.0.0.1:3019:3010','-e','EXECUTION_ENV=live','-e','SUPABASE_URL=http://gateway:3015','-e',`SUPABASE_SERVICE_ROLE_KEY=${token}`,'-e','GAMBO_RECONCILIATION_ENABLED=true','-e','GAMBO_TRADING_ENABLED=false','-e','GAMBO_EXITS_ENABLED=false',image,'node','tools/start-node.mjs','--all']);
 let healthy=false;for(let i=0;i<90;i++){try{const r=await fetch('http://127.0.0.1:3019/api/health/live');if(r.ok){healthy=true;break;}}catch{/* fixture startup */}await pause(500);}if(!healthy)throw new Error('API startup failed');
 const readiness=await fetch('http://127.0.0.1:3019/api/health/readiness'),data=(await readiness.json()).data;
 if(readiness.status!==503||data.ready!==false||!data.database.migrations.verified||data.database.migrations.expected!==manifest.length||data.database.scope!=='local')throw new Error('Truthful runtime/schema evidence mismatch');
 await pause(32000);const logs=docker(['logs',api]);if(!logs.includes('"enabled":true')||!logs.includes('"ledgerInspected":0')||logs.includes('RECOVERY_TICK_UNCONFIRMED'))throw new Error('Actual durable worker tick failed');
 docker(['stop','--time','25',api]);if(docker(['inspect','--format','{{.State.ExitCode}}',api]).trim()!=='0')throw new Error('Owned API/worker shutdown failed');
 console.log(JSON.stringify({dockerBuilt:true,nodeApi:true,durableWorker:true,migrations:manifest.length,isolatedDatabase:'gambo_local CI fixture',shutdownVerified:true,productionFinancialReadiness:false}));
}catch{console.error('Container verification failed; no credentials/private environment logged.');process.exitCode=1;}
finally{for(const name of names.reverse())try{docker(['rm','-f',name]);}catch{/* only exact containers created above */}try{docker(['network','rm',network]);}catch{/* owned network only */}}
