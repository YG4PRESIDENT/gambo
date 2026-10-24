const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);

// viem's all-chain barrel reaches Tempo's Node-only worker pool even when
// only Polygon is used. Preserve official chain definitions, excluding Tempo;
// never stub worker_threads or relax the server-only import guard.
const fs = require('node:fs');
const path = require('node:path');
const chainDirectory = path.join(path.dirname(require.resolve('viem/package.json')), '_esm/chains');
const chainSource = fs.readFileSync(path.join(chainDirectory, 'index.js'), 'utf8');
const browserChains = chainSource
  .replace(/export\s*\{[^}]*\}\s*from\s*['"]\.\/definitions\/tempo[^'"]*['"];?/g, '')
  .replace(/from\s*['"](\.\.?\/[^'"]+)['"]/g, (_, relative) => `from ${JSON.stringify(path.resolve(chainDirectory, relative))}`)
  .replace(/\/\/# sourceMappingURL=.*$/gm, '');
const chainEntry = path.join(__dirname, '.expo/gambo/viem-chains.js');
fs.mkdirSync(path.dirname(chainEntry), { recursive: true });
fs.writeFileSync(chainEntry, browserChains);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith('@polymarket/') || moduleName === '@privy-io/node' || moduleName === 'server-only' || moduleName.startsWith('node:')) {
    throw new Error(`Server-only dependency cannot enter the Expo bundle: ${moduleName}`);
  }
  if (moduleName === 'viem/chains') return { type: 'sourceFile', filePath: chainEntry };
  if (moduleName === 'isows' || moduleName.startsWith('zustand')) {
    return context.resolveRequest({ ...context, unstable_enablePackageExports: false }, moduleName, platform);
  }
  if (moduleName === 'jose') {
    return context.resolveRequest({ ...context, unstable_conditionNames: ['browser'] }, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};
module.exports = config;
