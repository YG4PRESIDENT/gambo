import 'server-only';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { ApiError } from '../api-v1';

/** This is an explicitly requested LOCAL test inspector, NOT customer execution.
 * The fixed tests use isolated SQL, ephemeral fixture identities and recorded
 * transports. No app credentials/env file or customer signer enters the child.
 * Production/live/remote admission is enforced by the caller's Sandbox gate. */
const files = ['tests/solo-wrap.test.ts', 'tests/solo-basket.test.ts', 'tests/solo-history.test.ts', 'tests/solo-attribution.test.ts', 'tests/solo-inventory.test.ts', 'tests/solo-history-complete.test.ts', 'tests/solo-custody.test.ts', 'tests/solo-acceptance.test.ts'];
type Proof = { id: string; owner: string; state: 'running' | 'passed' | 'failed'; sourceDigest: string; startedAt: string; finishedAt?: string; tests?: number; passed?: number; failed?: number; skipped?: number; cases?: string[]; reason?: string };
const globalProofs = globalThis as typeof globalThis & { __gamboSoloProofs?: Map<string, Proof> };
const proofs = globalProofs.__gamboSoloProofs ??= new Map<string, Proof>();
const roots = ['packages/core/src', 'src/lib/server', 'src/app/api', 'apps/client/src', 'supabase/migrations', 'tests', 'tools', 'config'];
async function digest() {
  const paths: string[] = [];
  async function walk(path: string) { for (const entry of await readdir(path, { withFileTypes: true })) { const child = join(path, entry.name); if (entry.isDirectory()) await walk(child); else if (entry.isFile() && /\.(ts|tsx|mjs|cjs|sql|json)$/.test(entry.name)) paths.push(child); } }
  for (const root of roots) await walk(root);
  paths.push(...files, 'package.json', 'package-lock.json', 'packages/core/package.json', 'apps/client/package.json');
  const hash = createHash('sha256');
  for (const path of [...new Set(paths)].sort()) { hash.update(relative(process.cwd(), path)); hash.update('\0'); hash.update(await readFile(path)); hash.update('\0'); }
  return hash.digest('hex');
}
function view(p: Proof) { const { owner: _owner, ...publicProof } = p; void _owner; return { ...publicProof,
  scope: 'isolated-SQL-and-recorded-protocol-tests', actualCustomerMoneyMoved: false, providerAcceptance: false,
  assets: ['native Polygon USDC', 'USDC.e', 'pUSD'], assetSpecificAcceptanceRequired: true, nativeUsdcDirectWrapImplemented: true,
  evidence: 'Exact source-bound test results, NOT live venue fills, a customer balance, provider permission or a real withdrawal.' };
}
export function readSoloProof(owner: string, id: string) {
  const proof = proofs.get(id);
  if (!proof || proof.owner !== owner) throw new ApiError(404, 'SOLO_PROOF_NOT_FOUND', 'Original owned local proof not found; no financial operation was submitted.');
  return view(proof);
}
export async function startSoloProof(owner: string) {
  for (const [id, p] of proofs) if (Date.now() - Date.parse(p.startedAt) > 900000 && p.state !== 'running') proofs.delete(id);
  const active = [...proofs.values()].find(p => p.state === 'running');
  if (active) { if (active.owner === owner) return view(active); throw new ApiError(409, 'SOLO_PROOF_BUSY', 'One bounded local protocol proof is already running.'); }
  if (proofs.size >= 8) throw new ApiError(429, 'SOLO_PROOF_LIMIT', 'Local proof history is bounded. Wait for expiry; no money is involved.');
  let sourceDigest: string;
  try { sourceDigest = await digest(); } catch { throw new ApiError(503, 'SOLO_PROOF_SOURCE_UNAVAILABLE', 'The exact local financial test sources are unavailable. No simulated pass was substituted.'); }
  // Recheck after async hashing so two requests cannot start parallel heavy jobs.
  const racing = [...proofs.values()].find(p => p.state === 'running');
  if (racing) { if (racing.owner === owner) return view(racing); throw new ApiError(409, 'SOLO_PROOF_BUSY', 'A local proof is already running.'); }
  const proof: Proof = { id: randomUUID(), owner, state: 'running', sourceDigest, startedAt: new Date().toISOString() };
  proofs.set(proof.id, proof);
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp', TEMP: process.env.TEMP,
    NODE_OPTIONS: '--max-old-space-size=192', EXECUTION_ENV: 'live', CI: 'true', GAMBO_SOLO_OFFLINE_TEST: 'true' };
  const child = spawn(process.execPath, ['--wasm-lazy-compilation', '--liftoff-only', '--conditions=react-server', '--import', './tools/solo-offline-network-guard.mjs', '--import', 'tsx',
    '--test', '--test-concurrency=1', '--test-timeout=90000', '--test-reporter=tap', ...files], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', bytes = 0, overflow = false;
  const collect = (chunk: Buffer, output: boolean) => { bytes += chunk.length; if (bytes > 1048576) { overflow = true; child.kill('SIGTERM'); } else if (output) stdout += chunk.toString('utf8'); };
  child.stdout.on('data', (chunk: Buffer) => collect(chunk, true));
  child.stderr.on('data', (chunk: Buffer) => collect(chunk, false));
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 2000).unref(); }, 150000);
  child.on('error', () => { proof.state = 'failed'; proof.reason = 'LOCAL_TEST_PROCESS_UNAVAILABLE'; });
  child.on('close', (code) => { void (async () => {
    clearTimeout(timer);
    const count = (name: string) => Number([...stdout.matchAll(new RegExp(`^# ${name} (\\d+)$`, 'gm'))].at(-1)?.[1] ?? -1);
    proof.tests = count('tests'); proof.passed = count('pass'); proof.failed = count('fail'); proof.skipped = count('skipped');
    proof.cases = [...stdout.matchAll(/^(?:ok|not ok) \d+ - (.{1,240})$/gm)].map(m => m[1]!).slice(0, 100);
    let unchanged = false; try { unchanged = await digest() === proof.sourceDigest; } catch { /* Missing/changed source is not a pass. */ }
    const passed = code === 0 && !timedOut && !overflow && unchanged && proof.tests > 0 && proof.passed === proof.tests && proof.failed === 0 && proof.skipped === 0;
    proof.state = passed ? 'passed' : 'failed'; proof.finishedAt = new Date().toISOString();
    if (!passed) proof.reason = timedOut ? 'BOUNDED_PROOF_TIMEOUT' : overflow ? 'PROOF_OUTPUT_BOUND' : !unchanged ? 'SOURCE_CHANGED_DURING_PROOF' : 'FINANCIAL_PROTOCOL_ASSERTION_FAILED';
  })().catch(() => { proof.state = 'failed'; proof.reason = 'PROOF_COMPLETION_UNCONFIRMED'; proof.finishedAt = new Date().toISOString(); }); });
  return view(proof);
}
