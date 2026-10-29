import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appleAssociation, androidAssociation } from '../src/lib/server/associations';

test('link associations fail closed until verified store identifiers are configured', async () => {
  for (const response of [appleAssociation(), appleAssociation('placeholder','app.gambo.mobile'), androidAssociation(), androidAssociation('app.gambo.mobile','not-a-certificate')]) {
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).code, 'LINK_ASSOCIATION_NOT_CONFIGURED');
  }
});
test('valid association documents bind the configured app and intended link paths', async () => {
  const origin = 'https://verified.gambo.app'; // deterministic configuration fixture, not domain ownership evidence
  const apple = appleAssociation('ABC123DEF4','app.gambo.mobile',origin,origin);
  assert.equal(apple.status, 200);
  const a = await apple.json();
  assert.deepEqual(a.applinks.details, [{ appID: 'ABC123DEF4.app.gambo.mobile', paths: ['/s/*','/squad/*','/take/*'] }]);
  assert.deepEqual(a.webcredentials.apps, ['ABC123DEF4.app.gambo.mobile']);
  const fingerprint = Array.from({length:32},()=> 'AB').join(':');
  const android = androidAssociation('app.gambo.mobile',fingerprint,origin,origin);
  assert.equal(android.status, 200);
  const [d] = await android.json();
  assert.equal(d.target.package_name, 'app.gambo.mobile');
  assert.deepEqual(d.target.sha256_cert_fingerprints,[fingerprint]);
  assert.ok(d.relation.includes('delegate_permission/common.handle_all_urls'));
  assert.ok(d.relation.includes('delegate_permission/common.get_login_creds'));
});
