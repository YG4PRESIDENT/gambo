/// <reference types="node" />
// Evaluated by Expo's Node configuration loader, never imported by app screens.
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
/** Native associations are emitted only from an actual read-only HTTPS association check.
 * No guessed domain, wildcard, placeholder certificate or ownership claim. */
export default ({ config }: ConfigContext): ExpoConfig => {
  let host: string | null = null;
  try {
    const file = resolve(__dirname, '.link-evidence.json');
    if (existsSync(file)) {
      const evidence = JSON.parse(readFileSync(file, 'utf8')), origin = new URL(evidence.origin);
      if (origin.protocol === 'https:' && origin.origin === process.env.EXPO_PUBLIC_LINK_ORIGIN && evidence.iosBundleId === config.ios?.bundleIdentifier
        && evidence.androidPackage === config.android?.package && evidence.appleValid === true && evidence.androidValid === true
        && Date.now() - Date.parse(evidence.checkedAt) >= 0 && Date.now() - Date.parse(evidence.checkedAt) < 86400000) host = origin.hostname;
    }
  } catch { /* Missing/unverified associations stay empty, not production-ready. */ }
  return { ...config, name: 'Gambo', slug: 'gambo', ios: { ...config.ios, usesAppleSignIn: true,
    associatedDomains: host ? [`applinks:${host}`, `webcredentials:${host}`] : [] }, android: { ...config.android,
    intentFilters: host ? [{ action: 'VIEW', autoVerify: true, category: ['BROWSABLE','DEFAULT'], data: ['/s/','/squad/','/take/'].map((pathPrefix) => ({ scheme: 'https', host, pathPrefix })) }] : [] } };
};
