import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve,dirname } from 'node:path';
import { migrationManifest, migrationHistoryMatches } from './lib/migrations.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export function namedDatabaseTarget(env,target,confirmation){
  if(!/^[a-z0-9]{20}$/.test(target??'')||target!==confirmation)throw new Error('Supply the same explicit --target and --confirm-target project ref.');
  const api=new URL(env.SUPABASE_URL??''),db=new URL(env.DATABASE_URL??'');
  const pool=db.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(db.username)===`postgres.${target}`;
  if(api.protocol!=='https:'||api.hostname!==`${target}.supabase.co`||api.username||api.password
    ||!['postgres:','postgresql:'].includes(db.protocol)||(!pool&&db.hostname!==`db.${target}.supabase.co`)
    ||db.pathname!=='/postgres'||!db.password||!['5432','6543',''].includes(db.port))throw new Error('Named Supabase project/API/direct SQL targets do not match.');
  return {PGHOST:db.hostname,PGPORT:db.port||'5432',PGDATABASE:'postgres',PGUSER:decodeURIComponent(db.username),PGPASSWORD:decodeURIComponent(db.password),
    PGSSLMODE:'verify-full',...(env.PGSSLROOTCERT?{PGSSLROOTCERT:env.PGSSLROOTCERT}:{}),PGCONNECT_TIMEOUT:'10'};
}
export function migrationSql(manifest){
  const expected=manifest.map((m)=>`('${m.name}','${m.sha256}')`).join(',');
  let sql=`\\set ON_ERROR_STOP on\nbegin;\nselect pg_advisory_xact_lock(7190720);\ncreate table if not exists public.gambo_schema_migrations(name text primary key,sha256 text not null,applied_at timestamptz not null default now());\nrevoke all on public.gambo_schema_migrations from public,anon,authenticated,service_role;\n`;
  sql+=`do $history$ begin if exists(select 1 from public.gambo_schema_migrations h where not exists(select 1 from (values ${expected}) as e(name,sha256) where e.name=h.name and e.sha256=h.sha256)) then raise exception 'Unknown or changed migration history'; end if; end $history$;\n`;
  for(const m of manifest)sql+=`select not exists(select 1 from public.gambo_schema_migrations where name='${m.name}') as apply_migration \\gset\n\\if :apply_migration\n${m.sql}\ninsert into public.gambo_schema_migrations(name,sha256) values('${m.name}','${m.sha256}');\n\\endif\n`;
  return sql+'commit;\n';
}
async function main(){
  const args=process.argv.slice(2),apply=args.includes('--apply'),verify=args.includes('--verify');
  if(args.some((a)=>!['--apply','--verify'].includes(a)&&!/^--(?:target|confirm-target)=[a-z0-9]+$/.test(a))||apply&&verify)throw new Error('Use --apply OR --verify plus --target=<ref> --confirm-target=<ref>. Default is an offline plan.');
  const manifest=await migrationManifest(root);console.log(JSON.stringify({mode:apply?'apply':verify?'verify':'offline-plan',migrations:manifest.map(({name,sha256})=>({name,sha256})),count:manifest.length}));
  if(!apply&&!verify){console.log('No database connection or migration attempted. Review the plan; named-target apply requires separate owner approval.');return;}
  const target=args.find((a)=>a.startsWith('--target='))?.split('=')[1],confirmation=args.find((a)=>a.startsWith('--confirm-target='))?.split('=')[1];
  const env=namedDatabaseTarget(process.env,target,confirmation);
  // Password is passed only through the child environment, never argv/stdout/connection URI logs.
  const sql=apply?migrationSql(manifest):"select coalesce(json_agg(json_build_object('name',name,'sha256',sha256) order by name),'[]'::json)::text from public.gambo_schema_migrations;\n";
  const result=spawnSync('psql',['-X','-q','-t','-A','-v','ON_ERROR_STOP=1'],{env:{PATH:process.env.PATH,HOME:process.env.HOME,...env},input:sql,encoding:'utf8',maxBuffer:1048576});
  if(result.status!==0)throw new Error('Named SQL operation was not confirmed. Inspect the target with its owner; after a lost COMMIT acknowledgement verify history before considering another apply. No raw credentials/errors were printed.');
  if(verify&&!migrationHistoryMatches(manifest,JSON.parse(result.stdout.trim())))throw new Error('Named target history does not match every current migration checksum.');
  console.log(verify?'Every named target migration checksum verified.':'Named target migration transaction confirmed. No policy approvals/customer balances were seeded.');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch((e)=>{console.error(e.message);process.exitCode=1;});
