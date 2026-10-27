import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

// Official PostgREST v16.5 GitHub release asset digest, independently checked
// against the release API. Local ARM Mac helper only; no global installation.
const url = 'https://github.com/PostgREST/postgrest/releases/download/v16.5/postgrest-v16.5-macos-aarch64.tar.xz';
const sha256 = 'd8095cb439de0a3151036df542139e7afca5cebb109ce7f1bae52b3a97e9846a';
const binarySha256 = '5658eb9d0b17f0c6733b13f644a7e36024617177b2503aeeb37b40bb129eb174';
export async function ensureLocalPostgrest(destination) {
  if (existsSync(destination)) {
    if (createHash('sha256').update(readFileSync(destination)).digest('hex') !== binarySha256) throw new Error('Existing local PostgREST does not match the verified release. It was not executed or overwritten.');
    return;
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('This local PostgREST helper supports ARM macOS only.');
  const directory = dirname(destination);
  mkdirSync(directory, { recursive: true, mode: 0o700 }); chmodSync(directory, 0o700);
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok || !response.body) throw new Error('Official PostgREST release download failed.');
  const chunks = []; let size = 0;
  for await (const bytes of response.body) {
    size += bytes.length;
    if (size > 15000000) throw new Error('PostgREST archive exceeds the pinned release bounds.');
    chunks.push(bytes);
  }
  const archive = Buffer.concat(chunks);
  if (createHash('sha256').update(archive).digest('hex') !== sha256) throw new Error('Official PostgREST release SHA-256 mismatch; nothing was executed.');
  const temporary = join(directory, 'postgrest-v16.5.tar.xz');
  writeFileSync(temporary, archive, { mode: 0o600 });
  try {
    const names = execFileSync('/usr/bin/tar', ['-tJf', temporary], { encoding: 'utf8' }).trim().split('\n');
    if (names.length !== 1 || !['postgrest', './postgrest'].includes(names[0])) throw new Error('Unexpected pinned PostgREST archive contents.');
    execFileSync('/usr/bin/tar', ['-xJf', temporary, '-C', directory, names[0]], { stdio: 'pipe' });
    if (createHash('sha256').update(readFileSync(destination)).digest('hex') !== binarySha256) throw new Error('Extracted PostgREST binary digest mismatch.');
    chmodSync(destination, 0o700);
  } finally { rmSync(temporary, { force: true }); }
  console.log('Installed checksum-verified official PostgREST v16.5 in ignored local state.');
}
