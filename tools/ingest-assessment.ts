import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { verifyIssuedAssessment } from '../src/lib/server/security/issued-assessment';
import { namedDatabaseTarget } from './deploy-db.mjs';
async function main(){
  const args=process.argv.slice(2),value=(name:string)=>args.find((v)=>v.startsWith(`--${name}=`))?.slice(name.length+3);
  if(args.some((v)=>!/^--(?:file|target|confirm-target)=/.test(v)&&v!=='--apply'))throw new Error('Only --file, --target, --confirm-target and explicit --apply are supported.');
  const file=value('file');if(!file)throw new Error('A private signed assessment file is required.');
  const bytes=await readFile(file);if(bytes.length>96000)throw new Error('Issuer statement exceeds the bound.');
  const fact=await verifyIssuedAssessment(bytes.toString('utf8').trim());
  if(!args.includes('--apply')){console.log(JSON.stringify({verified:true,kind:fact.kind,id:fact.id,applied:false,authority:'issuer provenance only; not customer financial consent'}));return;}
  const target=value('target'),confirm=value('confirm-target');if(!target||target!==confirm)throw new Error('Explicit matching named target confirmations required.');
  let env:NodeJS.ProcessEnv;
  if(target==='gambo_local'){
    const state=resolve('.pi/state/solo-local'),secret=JSON.parse(await readFile(resolve(state,'database.json'),'utf8'));
    env={...process.env,PGHOST:resolve(state,'socket'),PGPORT:'54327',PGDATABASE:'gambo_local',PGUSER:'gambo_local_admin',PGPASSWORD:secret.adminPassword};
  }else env={...process.env,...namedDatabaseTarget(process.env,target,confirm)};
  const literal=JSON.stringify(fact.row).replaceAll("'","''");
  // Fixed allowlisted table, no caller SQL/role/column identifiers. Application credentials cannot do this.
  const sql=`begin;set local role gambo_policy_issuer;do $body$ declare existing jsonb; incoming jsonb:='${literal}'::jsonb; begin select to_jsonb(jsonb_populate_record(null::public.${fact.table},incoming)) into incoming; select to_jsonb(t) into existing from public.${fact.table} t where id='${fact.id}'; if found then if existing is distinct from incoming then raise exception 'Original issuer record differs'; end if; else insert into public.${fact.table} select * from jsonb_populate_record(null::public.${fact.table},incoming); end if; end $body$;commit;`;
  try{execFileSync(process.env.GAMBO_PSQL_BIN??(target==='gambo_local'?'/opt/homebrew/opt/postgresql@17/bin/psql':'psql'),['-X','-q','-v','ON_ERROR_STOP=1'],{env,input:sql,stdio:['pipe','pipe','pipe'],timeout:20000});}
  catch{throw new Error('Issuer persistence is unconfirmed. Inspect this original record ID with the operator; do not mint a replacement permission. Details/credentials were not logged.');}
  console.log(JSON.stringify({verified:true,kind:fact.kind,id:fact.id,applied:true}));
}
void main().catch(()=>{console.error('Independent assessment verification/persistence failed. No approval was inferred; private details withheld.');process.exitCode=1;});
