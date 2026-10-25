import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const init = process.argv.includes('--init');
if (process.argv.slice(2).some((arg) => !['--init', '--check'].includes(arg))) throw new Error('Use --init or --check.');
const files = [['.env.local', '.env.example'], ['apps/client/.env.local', 'apps/client/.env.example']];
for (const [target, template] of files) {
  execFileSync('git', ['check-ignore', '-q', '--', target], { cwd: root });
  if (init && !fs.existsSync(path.join(root, target))) {
    let contents = fs.readFileSync(path.join(root, template), 'utf8');
    if (target === '.env.local') contents = contents.replace(/^GAMBO_CREDENTIALS_ENCRYPTION_KEY=$/m,
      `GAMBO_CREDENTIALS_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`);
    // Exclusive creation; never overwrite an owner's existing configuration.
    fs.writeFileSync(path.join(root, target), contents, { flag: 'wx', mode: 0o600 });
    console.log(`Prepared ignored ${target}; values are never printed.`);
  }
}
function values(relative) {
  if (!fs.existsSync(path.join(root, relative))) return {};
  return Object.fromEntries(fs.readFileSync(path.join(root, relative), 'utf8').split(/\r?\n/)
    .map((line) => /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line))
    .filter(Boolean).map((match) => [match[1], match[2].trim()]));
}
const backend = values('.env.local'), client = values('apps/client/.env.local');
const groups = {
  'Supabase development': ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
  'Privy backend verification': ['PRIVY_APP_ID', 'PRIVY_VERIFICATION_KEY'],
  'Venue/builder': ['POLY_BUILDER_API_KEY', 'POLY_BUILDER_SECRET', 'POLY_BUILDER_PASSPHRASE', 'POLY_BUILDER_CODE'],
};
for (const [label, names] of Object.entries(groups)) console.log(`${label}: ${names.every((name) => Boolean(backend[name])) ? 'values present, NOT verified' : 'setup pending'}`);
console.log(`Privy native client: ${['EXPO_PUBLIC_PRIVY_APP_ID', 'EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID'].every((name) => Boolean(client[name])) ? 'public IDs present, NOT verified' : 'setup pending'}`);
console.log(`Server credential vault: ${Boolean(backend.GAMBO_CREDENTIALS_ENCRYPTION_KEY) ? 'local key present, no venue credentials assumed' : 'setup pending'}`);
if (Object.keys(client).some((name) => /SECRET|PRIVATE_KEY|SERVICE_ROLE|ENCRYPTION_KEY|PASSWORD|POLY_BUILDER|OPENAI_API_KEY|SUPABASE/.test(name))) throw new Error('A server-secret variable was found in client configuration. Values were not printed.');
console.log('Configuration presence only. No provider contacted; no account, remote SQL, billing, deployment or financial action enabled.');
