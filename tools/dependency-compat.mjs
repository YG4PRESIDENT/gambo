import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// query-string 7's function-valued CJS import predates the fixed decoder's ESM
// release. Preserve its public API while executing the upstream FIXED decoder;
// do not copy an old decoder, suppress the advisory, or change crypto semantics.
const require = createRequire(import.meta.url);
const file = require.resolve('query-string');
const metadata = JSON.parse(readFileSync(require.resolve('query-string/package.json'), 'utf8'));
if (metadata.version !== '7.1.3') throw new Error('Review query-string compatibility before upgrading its pinned version.');
const before = "const decodeComponent = require('decode-uri-component');";
const after = "const decoderModule = require('decode-uri-component');\nconst decodeComponent = typeof decoderModule === 'function' ? decoderModule : decoderModule.default;";
const decoderFile = createRequire(file).resolve('decode-uri-component');
const decoder = JSON.parse(readFileSync(join(dirname(decoderFile), 'package.json'), 'utf8'));
if (decoder.version !== '0.5.1') throw new Error('Install the fixed upstream URI decoder before applying interop.');
const source = readFileSync(file, 'utf8');
if (!source.includes(after)) {
  if (source.split(before).length !== 2) throw new Error('Unexpected query-string decoder binding; refusing an unreviewed patch.');
  writeFileSync(file, source.replace(before, after));
}
const query = require('query-string');
if (query.parse('recipient=0x123&memo=hello%20world').memo !== 'hello world'
  || query.stringify({ recipient: '0x123', memo: 'hello world' }) !== 'memo=hello%20world&recipient=0x123') {
  throw new Error('Fixed URI decoder is not compatible with the installed query-string API.');
}
console.log('Verified fixed URI decoder / legacy query-string interop.');
