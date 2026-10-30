import { test as base, expect, type Page } from '@playwright/test';
import { normalizeGammaEvent } from '../../src/lib/server/markets/gamma';
import { rawEvent } from '../fixtures';
import { snapshotDraft } from '@gambo/core/sharing';
const test = base.extend<{ runtimeErrors: void }>({
  runtimeErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    await page.route('**/api/v1/reference*', (route) => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: true, data: { feed: { available: false, count: 0, checkedAt: new Date().toISOString() }, reviewedPairs: 0 } } }));
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && !/Failed to load resource: the server responded with a status of (404|503)/.test(message.text())) errors.push(message.text());
    });
    await use(); expect(errors, 'The universal client must not hide runtime/hook errors').toEqual([]);
  }, { auto: true }],
});
async function expandSlip(page: Page) {
  const button = page.getByRole('button', { name: 'Expand slip drawer', exact: true });
  if (await button.count()) await button.click();
}
// Test-only HTTP fixtures. Sandbox's separate suite exercises actual local SQL/signatures.
const event = normalizeGammaEvent(rawEvent(), { competition: 'nfl', seriesId: '12185' })!;
test('exact outcomes and custom dollar stakes autosave without manual Save or spending', async ({ page }) => {
  const trades: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/')) trades.push(request.url()); });
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { markets: event.markets, priceKind: 'indicative' } }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Select a Market Above to Build Slip', exact: true })).toBeDisabled();
  await page.getByRole('link', { name: 'Or choose market outcomes yourself', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pick your side.', exact: true })).toBeVisible();
  await page.getByRole('heading', { name: 'Pick your side.', exact: true }).locator('..').getByRole('button', { name: 'Broncos vs. Chiefs: Broncos', exact: true }).click();
  await page.getByRole('button', { name: 'Review slip (1)', exact: true }).click();
  await expect(page.getByLabel('Your sports take')).toHaveValue('Manual selections (no written take).');
  await page.getByLabel('Your sports take').fill('Broncos win this game.');
  await page.getByRole('link', { name: 'Or choose market outcomes yourself', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pick your side.', exact: true })).toBeVisible();
  await page.getByRole('heading', { name: 'Pick your side.', exact: true }).locator('..').getByRole('button', { name: 'Broncos vs. Chiefs: Chiefs', exact: true }).click();
  await page.getByRole('button', { name: 'Review slip (1)', exact: true }).click();
  await expandSlip(page);
  await expect(page.getByText('Broncos vs. Chiefs — Chiefs', { exact: false })).toBeVisible();
  await expect(page.getByText('Broncos vs. Chiefs — Broncos', { exact: false })).toHaveCount(0);
  await expandSlip(page);
  await page.getByLabel('Stake ($)', { exact: true }).fill('30.000001');
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).some((value) => value.includes('30.000001')))).toBe(true);
  await page.reload();
  await expect(page.getByLabel('Your sports take')).toHaveValue('Broncos win this game.');
  await expandSlip(page);
  await expect(page.getByLabel('Stake ($)' , { exact: true })).toHaveValue('30.000001');
  await expect(page.getByRole('button', { name: /Save/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Your slips ↗', exact: true }).click();
  await page.getByRole('button', { name: 'Review starting a blank slip', exact: true }).click();
  await expect(page.getByLabel('Current local take', { exact: true })).toHaveText('Broncos win this game.');
  await page.getByRole('button', { name: 'Discard this local draft and start blank', exact: true }).click();
  await expect(page.getByLabel('Your sports take')).toHaveValue('');
  await expect(page.getByLabel('Stake ($)', { exact: true })).toHaveValue('20');
  expect(trades).toEqual([]);
});

test('shared context rechecks exact picks without copying private take, stake or authority', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/')) posts.push(request.url()); });
  const id = '616b27dc-c11b-43d0-8510-4819446963fd';
  const share = snapshotDraft({ text: 'Private source text must not be shared', mode: 'single', budgetUnits: '999000000',
    legs: [{ eventId: event.id, marketId: event.markets[0]!.id, outcomeIndex: 0 }] }, [event], id, '2026-10-24T12:00:00.000Z');
  await page.route(`**/api/v1/shares/${id}`, (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: true, data: { share } } }));
  await page.route('**/api/v1/catalog?eventId=*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: true, data: { event } } }));
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { markets: event.markets } }));
  await page.goto(`/s/${id}`);
  await expect(page.getByText('Private source text must not be shared', { exact: false })).toHaveCount(0);
  await page.getByRole('link', { name: 'Continue in Create', exact: true }).click();
  await page.getByRole('button', { name: 'Recheck exact terms and copy as single', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Selections added. Your stake stays the same.');
  await expandSlip(page);
  await expect(page.getByLabel('Stake ($)' , { exact: true })).toHaveValue('20');
  expect(posts).toEqual([]);
});

test('non-sandbox Privy remains explicit and cannot pretend to be a configured provider', async ({ page }) => {
  await page.goto('/account');
  await expect(page.getByText('Sign-in requires a configured Privy application', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
});

test('non-sandbox catalog outage does not become invented practice games', async ({ page }) => {
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, json: { error: 'Catalog temporarily unavailable' } }));
  await page.goto('/markets');
  await expect(page.getByRole('alert')).toHaveText('Couldn’t load markets. Try again.');
  await expect(page.getByRole('button', { name: /Broncos vs\. Chiefs:/ })).toHaveCount(0);
});

test('guest Continue preserves the exact autosaved stake through an unavailable identity boundary', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/')) posts.push(request.url()); });
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { markets: event.markets, priceKind: 'indicative' } }));
  await page.goto('/');
  await page.getByLabel('Your sports take').fill('Chiefs win this exact game.');
  await page.getByRole('button', { name: 'Broncos vs. Chiefs: Chiefs', exact: true }).click();
  await expandSlip(page);
  await page.getByLabel('Stake ($)', { exact: true }).fill('30.000001');
  await page.getByRole('button', { name: 'Continue to Lock In ($30.000001)', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Sign-in is not connected yet. Your picks are saved.' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Your sports take')).toHaveValue('Chiefs win this exact game.');
  await expandSlip(page);
  await expect(page.getByLabel('Stake ($)', { exact: true })).toHaveValue('30.000001');
  await expect(page.getByText('Broncos vs. Chiefs — Chiefs', { exact: false })).toBeVisible();
  expect(posts).toEqual([]);
});

test('cold-restored uncertain live money-out preserves identity, blocks another purchase and reveals no foreign owner', async ({ page }) => {
  const reference = { kind: 'wallet', operationId: '891fd925-8564-442f-b224-b2d2c3707503', ownerId: 'a6841648-7483-4c5a-9747-4a890ad0e916',
    walletId: '773a78f6-4bfb-4a51-b3f9-72408b754415', ownerDid: 'did:privy:unfundedfixture', ownerEoa: `0x${'1'.repeat(40)}`, phase: 'submitting' };
  await page.addInitScript((value) => localStorage.setItem('gambo.financial-reference.v1', JSON.stringify(value)), reference);
  const posts: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/')) posts.push(request.url()); });
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { markets: event.markets } }));
  await page.goto('/money');
  await expect(page.getByText('Sign back in to the original personal wallet', { exact: false })).toBeVisible();
  await expect(page.getByText(reference.operationId, { exact: false })).toHaveCount(0);
  await page.reload();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gambo.financial-reference.v1')!))).toEqual(reference);
  await page.goto('/');
  await page.getByRole('button', { name: 'Broncos vs. Chiefs: Chiefs', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to Lock In ($20)', exact: true })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Check pending order →', exact: true })).toBeVisible();
  expect(posts).toEqual([]);
});
