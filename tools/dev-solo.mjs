import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { parseEnv } from 'node:util';
import { SignJWT } from 'jose';
import { ensureLocalPostgrest } from './install-postgrest.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const state = join(root, '.pi/state/solo-local');
const logs = join(state, 'logs');
const manifest = join(state, 'processes.json');
const pg = '/opt/homebrew/opt/postgresql@17/bin';
const data = join(state, 'postgres');
const socket = join(state, 'socket');
const ports = { database: 54327, rest: 3016, gateway: 3015, api: 3010, expo: 8081 };
const appUrl = `http://localhost:${ports.expo}`;
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const environment = (file) => existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
function privateWrite(file, value) { writeFileSync(file, value, { mode: 0o600 }); chmodSync(file, 0o600); }
function running(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function ownedProcess(pid, expected) {
  try {
    return execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).includes(expected)
      && execFileSync('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).split('\n').includes(`n${root}`);
  }
  catch { return false; }
}
function readManifest() { try { return JSON.parse(readFileSync(manifest, 'utf8')); } catch { return null; } }
function stop() {
  const previous = readManifest();
  if (previous && previous.root === root && ownedProcess(previous.pid, 'tools/dev-solo.mjs')) {
    process.kill(previous.pid, 'SIGTERM'); console.log('Stopping this repository’s local Solo stack.');
  } else console.log('No owned Solo supervisor is running.');
}
if (process.argv.includes('--stop')) { stop(); process.exit(0); }
if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('Use Node 24 (see .nvmrc), then run npm run solo:local.');
const previous = readManifest();
if (previous && previous.root === root && ownedProcess(previous.pid, 'tools/dev-solo.mjs')) {
  console.log(`Solo is already running: ${appUrl}`); process.exit(0);
}
for (const directory of [state, logs, socket]) { mkdirSync(directory, { recursive: true, mode: 0o700 }); chmodSync(directory, 0o700); }
if (!existsSync(join(pg, 'initdb'))) throw new Error('Local mode requires Homebrew PostgreSQL 17. No hosted database was touched.');
const secretsFile = join(state, 'database.json');
if (!existsSync(secretsFile)) privateWrite(secretsFile, JSON.stringify({ adminPassword: randomBytes(32).toString('hex'),
  rolePassword: randomBytes(32).toString('hex'), jwtSecret: randomBytes(48).toString('base64') }));
const secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
const localConfiguration = { ...environment(join(root, '.env')), ...environment(join(root, '.env.local')) };
const selectedMode = process.env.EXECUTION_ENV ?? localConfiguration.EXECUTION_ENV;
if (selectedMode !== undefined && !['sandbox','live'].includes(selectedMode)) throw new Error('EXECUTION_ENV must be sandbox or live.');
const legacyMode = process.env.SANDBOX_EXECUTION_MODE ?? localConfiguration.SANDBOX_EXECUTION_MODE;
if (selectedMode && legacyMode !== undefined && (selectedMode === 'sandbox') !== (legacyMode === 'true')) throw new Error('Conflicting execution realms.');
const sandboxMode = selectedMode ? selectedMode === 'sandbox' : (legacyMode ?? 'true') === 'true';
const sandboxKeyFile = join(state, 'sandbox-key');
if (sandboxMode && !existsSync(sandboxKeyFile)) privateWrite(sandboxKeyFile, randomBytes(48).toString('hex'));
const children = [];
let gateway, stopping = false;
function record() { privateWrite(manifest, JSON.stringify({ root, pid: process.pid, appUrl,
  children: children.map(({ name, process: child }) => ({ name, pid: child.pid })) }, null, 2)); }
function command(program, args, options = {}) {
  try { return execFileSync(program, args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options }); }
  catch { throw new Error(`Local ${program.split('/').at(-1)} failed. No remote database or provider action was attempted.`); }
}
function sql(text, database = 'gambo_local') {
  try { return execFileSync(join(pg, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', String(ports.database),
    '-U', 'gambo_local_admin', '-d', database], { input: text, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PGPASSWORD: secrets.adminPassword } }); }
  catch (error) {
    let diagnostic = String(error.stderr ?? 'PostgreSQL command failed.');
    for (const secret of Object.values(secrets)) diagnostic = diagnostic.replaceAll(secret, '[redacted]');
    privateWrite(join(logs, 'migration-error.log'), diagnostic);
    throw new Error('Local database migration failed; data was preserved. See .pi/state/solo-local/logs/migration-error.log.');
  }
}
function launch(name, program, args, env, cwd = root) {
  const logFile = join(logs, `${name}.log`);
  const child = spawn(program, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  // Keep generated logs private; never dump environment or provider credentials.
  privateWrite(logFile, '');
  const append = (bytes) => { writeFileSync(logFile, bytes, { flag: 'a', mode: 0o600 }); };
  child.stdout.on('data', append); child.stderr.on('data', append);
  child.on('error', () => { console.error(`${name} failed to start. See ${logFile}.`); void shutdown(1); });
  child.on('exit', (code) => { if (!stopping) { console.error(`${name} stopped (${code ?? 'signal'}). See ${logFile}.`); void shutdown(1); } });
  children.push({ name, process: child }); record(); return child;
}
async function shutdown(code = 0) {
  if (stopping) return; stopping = true;
  gateway?.close();
  for (const { process: child } of [...children].reverse()) { try { if (child.pid) process.kill(-child.pid, 'SIGTERM'); } catch { /* own group already exited */ } }
  await delay(1500);
  for (const { process: child } of children) { try { if (child.pid && running(-child.pid)) process.kill(-child.pid, 'SIGKILL'); } catch { /* own group already exited */ } }
  try { command(join(pg, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop']); } catch { /* preserve data for restart */ }
  rmSync(manifest, { force: true }); process.exit(code);
}
process.on('SIGTERM', () => void shutdown()); process.on('SIGINT', () => void shutdown());
async function waitFor(url, timeoutMs = 120000, headers = {}) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !stopping) {
    try { const response = await fetch(url, { headers, signal: AbortSignal.timeout(3000) }); if (response.ok) return; }
    catch { /* wait only; never submit, sign or repeat a financial operation */ }
    await delay(750);
  }
  throw new Error(`Local service did not become ready: ${url}. See private stack logs.`);
}
async function main() {
  // Local-only fresh target. Existing hosted SUPABASE_URL/DATABASE_URL are never
  // used for migrations. No fake Privy tokens, policy assessments or balances.
  if (!existsSync(join(data, 'PG_VERSION'))) {
    const passwordFile = join(state, 'admin-password'); privateWrite(passwordFile, secrets.adminPassword);
    try { command(join(pg, 'initdb'), ['-D', data, '-U', 'gambo_local_admin', '--auth-local=trust', '--auth-host=scram-sha-256',
      `--pwfile=${passwordFile}`, '--encoding=UTF8', '--no-locale', '--data-checksums']); }
    finally { rmSync(passwordFile, { force: true }); }
  }
  let active = false;
  try { command(join(pg, 'pg_ctl'), ['-D', data, 'status']); active = true; } catch { /* own data only */ }
  if (!active) command(join(pg, 'pg_ctl'), ['-D', data, '-l', join(logs, 'postgres.log'), '-w', 'start', '-o',
    `-h 127.0.0.1 -p ${ports.database} -k ${socket} -c shared_buffers=32MB -c max_connections=20`]);
  sql(`SELECT 'CREATE DATABASE gambo_local' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='gambo_local')\\gexec\n`, 'postgres');
  sql(`DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='gambo_local_authenticator') THEN
      CREATE ROLE gambo_local_authenticator LOGIN NOINHERIT PASSWORD '${secrets.rolePassword}'; END IF;
  END $$;
  GRANT anon, authenticated, service_role TO gambo_local_authenticator;
  CREATE TABLE IF NOT EXISTS public.gambo_local_migrations (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
  REVOKE ALL ON public.gambo_local_migrations FROM PUBLIC, anon, authenticated, service_role;`);
  let migrationCount = 0;
  for (const name of readdirSync(join(root, 'supabase/migrations')).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
    const source = readFileSync(join(root, 'supabase/migrations', name), 'utf8');
    const hash = createHash('sha256').update(source).digest('hex');
    const existing = sql(`SELECT sha256 FROM gambo_local_migrations WHERE name='${name}';`);
    if (existing.includes(hash)) { migrationCount++; continue; }
    if (/[a-f0-9]{64}/.test(existing)) throw new Error(`Applied migration ${name} changed; refusing to rewrite database history.`);
    sql(`BEGIN;\n${source}\nINSERT INTO gambo_local_migrations(name,sha256) VALUES ('${name}','${hash}');\nCOMMIT;`); migrationCount++;
  }
  console.log(`Applied/verified ${migrationCount} migrations on LOCAL gambo_local (127.0.0.1:${ports.database}). No hosted migrations.`);
  if (sandboxMode) for (const file of ['sandbox-schema.sql', 'sandbox-debug-schema.sql']) sql(readFileSync(join(root, 'tools', file), 'utf8'));
  if (process.argv.includes('--migrate-only')) {
    command(join(pg, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop']);
    console.log('Local database checks complete; data preserved and temporary server stopped.'); return;
  }
  const token = await new SignJWT({ role: 'service_role' }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer('gambo-local-development').setIssuedAt().setExpirationTime('7d').sign(new TextEncoder().encode(secrets.jwtSecret));
  const postgrest = join(state, 'tools/postgrest');
  await ensureLocalPostgrest(postgrest);
  launch('postgrest', postgrest, [], { ...process.env, PGRST_DB_URI: `postgres://gambo_local_authenticator:${secrets.rolePassword}@127.0.0.1:${ports.database}/gambo_local`,
    PGRST_DB_ANON_ROLE: 'anon', PGRST_DB_SCHEMAS: 'public', PGRST_DB_POOL: '4', PGRST_JWT_SECRET: secrets.jwtSecret,
    PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(ports.rest), PGRST_LOG_LEVEL: 'error' });
  await waitFor(`http://127.0.0.1:${ports.rest}/`, 15000, { Authorization: `Bearer ${token}` });
  gateway = createServer(async (request, response) => {
    if (!request.url?.startsWith('/rest/v1/')) { response.writeHead(404); response.end(); return; }
    const controller = new AbortController();
    response.on('close', () => controller.abort());
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) if (typeof value === 'string') headers.set(key, value);
      for (const key of ['connection', 'keep-alive', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length']) headers.delete(key);
      headers.set('Accept-Encoding', 'identity');
      const upstream = await fetch(`http://127.0.0.1:${ports.rest}/${request.url.slice('/rest/v1/'.length)}`, {
        method: request.method, headers,
        ...(!['GET', 'HEAD'].includes(request.method ?? 'GET') ? { body: request, duplex: 'half' } : {}), signal: controller.signal });
      response.writeHead(upstream.status, Object.fromEntries(upstream.headers));
      if (upstream.body) for await (const chunk of upstream.body) { if (!response.write(chunk)) await new Promise((done) => response.once('drain', done)); }
      response.end();
    } catch { if (!response.headersSent) response.writeHead(503); response.end(); }
  });
  await new Promise((done, reject) => { gateway.once('error', reject); gateway.listen(ports.gateway, '127.0.0.1', done); });
  const serverEnv = { ...localConfiguration, ...process.env,
    GAMBO_LOCAL_PROFILE: 'true', EXECUTION_ENV: sandboxMode ? 'sandbox' : 'live', SANDBOX_EXECUTION_MODE: String(sandboxMode),
    ...(sandboxMode ? { GAMBO_SANDBOX_JWT_SECRET: readFileSync(sandboxKeyFile, 'utf8') } : {}),
    SUPABASE_URL: `http://127.0.0.1:${ports.gateway}`, SUPABASE_SERVICE_ROLE_KEY: token,
    GAMBO_CLIENT_ORIGINS: `${appUrl},http://127.0.0.1:${ports.expo}`,
    AUTO_APPROVE_SESSION_POLICY: 'true',
    GAMBO_TRADING_ENABLED: 'true', GAMBO_EXITS_ENABLED: 'true', GAMBO_FUNDING_ENABLED: 'true', NODE_ENV: 'development', NODE_OPTIONS: '--max-old-space-size=768', NEXT_TELEMETRY_DISABLED: '1' };
  launch('api', process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(ports.api)], serverEnv);
  // The user explicitly requested a running recovery worker. This is READ-ONLY
  // provider reconciliation on the empty local journal, never order submission.
  launch('worker', process.execPath, ['--conditions=react-server', '--import', 'tsx', 'tools/reconcile-financials.ts', '--watch'],
    { ...serverEnv, GAMBO_RECONCILIATION_ENABLED: 'true' });
  const clientEnv = {};
  for (const key of ['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','LANG','TERM','DEVELOPER_DIR','SDKROOT']) if (process.env[key]) clientEnv[key] = process.env[key];
  const clientConfiguration = environment(join(root, 'apps/client/.env.local'));
  const publicKeys = new Set(['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_LINK_ORIGIN', 'EXPO_PUBLIC_PRIVY_APP_ID', 'EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID', 'EXPO_PUBLIC_WALLET_LINK_AUDIENCE', 'EXPO_PUBLIC_SANDBOX_EXECUTION_MODE', 'EXPO_PUBLIC_EXECUTION_ENV']);
  if (Object.keys(clientConfiguration).some((key) => !publicKeys.has(key))) throw new Error('Client env must contain approved public client configuration only.');
  for (const key of publicKeys) {
    if (localConfiguration[key] !== undefined) clientConfiguration[key] = localConfiguration[key];
    if (process.env[key] !== undefined) clientConfiguration[key] = process.env[key];
  }
  Object.assign(clientEnv, clientConfiguration, { NODE_OPTIONS: '--max-old-space-size=1024', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1', BROWSER: 'none',
    // Use platform defaults: Android emulator 10.0.2.2; web/iOS simulator 127.0.0.1.
    // This loopback profile is not a reachable physical-device HTTPS deployment.
    EXPO_PUBLIC_API_URL: sandboxMode ? '' : (clientConfiguration.EXPO_PUBLIC_API_URL || ''), EXPO_PUBLIC_EXECUTION_ENV: sandboxMode ? 'sandbox' : 'live', EXPO_PUBLIC_SANDBOX_EXECUTION_MODE: String(sandboxMode) });
  launch('expo', process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'start', '--dev-client', '--web', '--host', 'localhost', '--port', String(ports.expo), '--max-workers', '1'],
    clientEnv, join(root, 'apps/client'));
  await waitFor(appUrl, 180000);
  console.log(`Solo client: ${appUrl}\nNode API: http://127.0.0.1:${ports.api}\nRecovery worker: running (read-only; local journal).\nStop: npm run solo:stop`);
  console.log(sandboxMode ? 'Sandbox enabled: virtual balances, EIP-712 practice signatures, local fills. Live credentials are never used for sandbox execution.' : 'Live profile selected. Provider integrations and existing live execution controls apply.');
}
main().catch((error) => { console.error(error.message); void shutdown(1); });
