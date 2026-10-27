import 'server-only';
import { verifiedLinkOrigin } from '../associations';

/** Public, deliberately coarse. Presence is NOT validity, connectivity, approval or health. */
export function configurationReadiness(env: Readonly<Record<string, string | undefined>>) {
  const has = (...names: string[]) => names.every((name) => Boolean(env[name]?.trim()));
  const configuration = {
    identity: has('PRIVY_APP_ID', 'PRIVY_VERIFICATION_KEY'),
    database: has('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'),
    encryptedAccountStorage: has('GAMBO_CREDENTIALS_ENCRYPTION_KEY'),
    builder: has('POLY_BUILDER_API_KEY', 'POLY_BUILDER_SECRET', 'POLY_BUILDER_PASSPHRASE', 'POLY_BUILDER_CODE'),
    comboGateway: true, // Fixed pinned-SDK origin, not a configurable trading proxy or connectivity claim.
    publicLinkOrigin: verifiedLinkOrigin(env.GAMBO_VERIFIED_LINK_ORIGIN) !== null,
    appleIdentifiers: has('APPLE_TEAM_ID', 'APPLE_BUNDLE_ID'),
    androidIdentifiers: has('ANDROID_PACKAGE', 'ANDROID_SHA256_FINGERPRINTS'),
  };
  const missing = Object.entries(configuration).filter(([, configured]) => !configured).map(([name]) => `configuration:${name}`);
  return { scope: 'configuration-only' as const, configuration, blockers: [...missing,
    'Verify migrations, RLS, identity mapping and recovery against the owner-controlled project.',
    'Obtain action-specific customer/operator/provider and deployment assessments; no legal-clearance flag is recognized.',
    'Prove owned money-out and conversion/destination routes before enabling deposits.',
    'Verify current provider quotes, purpose-specific native signing and durable reconciliation before execution.',
    'Verify domain ownership, matching installed app identifiers and OS link handling; configuration is not association proof.',
    'Complete security-advisory remediation and applicable store classification/territory approvals before release.',
  ], financialReadiness: 'not-attested' as const };
}
