import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { z } from '@gambo/core/validation';

const require = createRequire(import.meta.url);
test('all locked Zod paths resolve patched v4; bounded collections fail before visiting excessive children', async () => {
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const versions = Object.entries(lock.packages).filter(([path]) => path.endsWith('/zod')).map(([, value]) => (value as { version: string }).version);
  assert.ok(versions.length > 0); assert.deepEqual([...new Set(versions)], ['4.6.7']);
  let visited = 0;
  const result = z.array(z.string().transform((value) => { visited++; return value; })).max(2).safeParse(Array(10000).fill('x'));
  assert.equal(result.success, false); assert.equal(visited, 0);
  assert.equal(require('zod/package.json').version, '4.6.7');
  // Expo's new CLI schema consumers use the same patched release, not a hidden v3.
  const pluginModule = require('../node_modules/expo/node_modules/@expo/cli/build/src/start/server/DevToolsPlugin.schema.js');
  const mcpModule = require('../node_modules/expo/node_modules/@expo/cli/build/src/start/server/createMCPDevToolsExtensionSchema.js');
  const plugin = pluginModule.PluginSchema.parse({ packageName: 'fixture-only', packageRoot: '/tmp/fixture-only', cliExtensions: { description: 'Schema construction only; no plugin is executed', entryPoint: 'unused.js', commands: [{ name: 'read', title: 'Read fixture', environments: ['mcp'], parameters: [{ name: 'count', type: 'number' }] }] } });
  const command = mcpModule.createMCPDevToolsExtensionSchema(plugin);
  assert.equal(command.safeParse({ command: 'read', count: 2 }).success, true);
  assert.equal(command.safeParse({ command: 'read', count: 'two' }).success, false);
});

test('installed wallet iframe RPC, user, network and theme schemas construct and validate on Zod 4', async () => {
  const schema = await import(new URL('../node_modules/@reown/appkit-wallet/dist/esm/src/W3mFrameSchema.js', import.meta.url).href);
  assert.equal(schema.AppSyncThemeRequest.safeParse({ themeMode: 'light', themeVariables: { '--color': '#123', '--radius': 4 } }).success, true);
  assert.equal(schema.AppSyncThemeRequest.safeParse({ themeVariables: { '--color': false } }).success, false);
  assert.equal(schema.AppSwitchNetworkRequest.safeParse({ chainId: 137 }).success, true);
  assert.equal(schema.RpcEthSignTypedDataV4.safeParse({ method: 'eth_signTypedData_v4', params: ['0x' + '1'.repeat(40), '{}'] }).success, true);
  assert.equal(schema.RpcEthSignTypedDataV4.safeParse({ method: 'eth_sendTransaction', params: [] }).success, false);
  assert.equal(schema.FrameGetUserResponse.safeParse({ address: '0x' + '1'.repeat(40), chainId: 137, accounts: [] }).success, true);
  // Actual Privy dependency module construction, not a copied replacement schema.
  assert.ok(Object.keys(await import('@privy-io/api-base')).length > 0);
});
