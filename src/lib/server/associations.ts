/** Config records an owner-verified domain; it does not verify ownership by itself. */
export function verifiedLinkOrigin(value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash
      || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(url.hostname)
      || /\.(test|invalid|localhost|example)$/i.test(url.hostname) || ['example.com', 'example.org', 'example.net'].includes(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}
function matchesDomain(configured?: string, requestOrigin?: string): boolean {
  const origin = verifiedLinkOrigin(configured);
  return origin !== null && origin === requestOrigin;
}
export function appleAssociation(teamId?: string, bundleId?: string, domain?: string, requestOrigin?: string): Response {
  if (!matchesDomain(domain, requestOrigin) || !teamId || !/^[A-Z0-9]{10}$/.test(teamId) || !bundleId || !/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(bundleId)) return notConfigured();
  const appID = `${teamId}.${bundleId}`;
  return Response.json({ applinks: { apps: [], details: [{ appID, paths: ['/s/*','/squad/*','/take/*'] }] }, webcredentials: { apps: [appID] } }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
export function androidAssociation(packageName?: string, fingerprintList?: string, domain?: string, requestOrigin?: string): Response {
  const fingerprints = fingerprintList?.split(',').map((value) => value.trim());
  if (!matchesDomain(domain, requestOrigin) || !packageName || !/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(packageName) || !fingerprints?.length || fingerprints.some((value) => !/^([\dA-Fa-f]{2}:){31}[\dA-Fa-f]{2}$/.test(value))) return notConfigured();
  return Response.json([{ relation: ['delegate_permission/common.handle_all_urls','delegate_permission/common.get_login_creds'], target: { namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: fingerprints } }], { headers: { 'Cache-Control': 'public, max-age=300' } });
}
function notConfigured(): Response {
  return Response.json({ code: 'LINK_ASSOCIATION_NOT_CONFIGURED', error: 'An owner-verified HTTPS domain and actual public app identifiers are required.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
