import { test as base, expect } from '@playwright/test';
import { normalizeGammaEvent } from '../../src/lib/server/markets/gamma';
import { rawEvent } from '../fixtures';
import { snapshotDraft } from '@gambo/core/sharing';

const test = base.extend<{ runtimeErrors: void }>({
  runtimeErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && !/Failed to load resource: the server responded with a status of (404|503)/.test(message.text())) errors.push(message.text());
    });
    await use();
    expect(errors, 'The universal client must not hide runtime/hook errors').toEqual([]);
  }, { auto: true }],
});

// Deterministic test-only catalog. The real public-data smoke is run separately;
// these fixtures never become an application fallback or an executable quote.
const event = normalizeGammaEvent(rawEvent(), { competition: 'nfl', seriesId: '12185' })!;
test('Expo client selects exact outcomes and validates a shared-core draft without spending', async ({ page }) => {
  const trades: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/')) trades.push(request.url()); });
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { markets: event.markets, priceKind: 'indicative' } }));
  await page.goto('/');
  await page.getByRole('link', { name: 'Or choose market outcomes yourself', exact: true }).click();
  await page.getByRole('button', { name: 'Broncos vs. Chiefs: Broncos', exact: true }).click();
  await page.getByRole('button', { name: 'Review slip (1)', exact: true }).click();
  await expect(page.getByLabel('Your sports take')).toHaveValue('Manual selections (no written take).');
  await page.getByLabel('Your sports take').fill('Broncos win this game.');
  await page.getByRole('link', { name: 'Or choose market outcomes yourself', exact: true }).click();
  await page.getByRole('button', { name: 'Broncos vs. Chiefs: Chiefs', exact: true }).click();
  await page.getByRole('button', { name: 'Review slip (1)', exact: true }).click();
  await expect(page.getByText('Broncos vs. Chiefs — Chiefs', { exact: true })).toBeVisible();
  await expect(page.getByText('Broncos vs. Chiefs — Broncos', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Your sports take')).toHaveValue('Broncos win this game.');
  await page.getByLabel('Maximum all-in trading amount').fill('30');
  await page.getByRole('button', { name: 'Save slip', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Saved revision 1. No quote or bet has been created.');
  await page.reload();
  await expect(page.getByLabel('Your sports take')).toHaveValue('Broncos win this game.');
  await expect(page.getByLabel('Maximum all-in trading amount')).toHaveValue('30');
  await expect(page.getByText('Broncos vs. Chiefs — Chiefs', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Saved slips / start blank', exact: true }).click();
  await page.getByRole('button', { name: 'Review starting a blank slip', exact: true }).click();
  await expect(page.getByLabel('Current local take', { exact: true })).toHaveText('Broncos win this game.');
  await page.getByRole('button', { name: 'Discard this local draft and start blank', exact: true }).click();
  await expect(page.getByLabel('Your sports take')).toHaveValue('');
  await expect(page.getByLabel('Maximum all-in trading amount')).toHaveValue('20');
  expect(trades).toEqual([]);
});

test('shared Expo web route preserves the slip ID without automatic financial actions', async ({ page }) => {
  const financial: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/')) financial.push(request.url()); });
  const id = '616b27dc-c11b-43d0-8510-4819446963fd';
  const share = snapshotDraft({ text: 'Private source text must not be shared', mode: 'single', budgetUnits: '999000000',
    legs: [{ eventId: event.id, marketId: event.markets[0]!.id, outcomeIndex: 0 }] }, [event], id, '2026-10-24T12:00:00.000Z');
  await page.route(`**/api/v1/shares/${id}`, (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: true, data: { share } } }));
  await page.route('**/api/v1/catalog?eventId=*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: true, data: { event } } }));
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { markets: event.markets } }));
  await page.goto(`/s/${id}`);
  await expect(page).toHaveURL(new RegExp(`/s/${id}$`));
  await expect(page.getByText('Opening this link never signs or spends money.', { exact: false })).toBeVisible();
  await expect(page.getByText('Private source text must not be shared', { exact: false })).toHaveCount(0);
  await page.getByRole('link', { name: 'Continue in Create', exact: true }).click();
  await page.getByRole('button', { name: 'Recheck exact terms and copy as single', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Exact selections copied, not a bet.');
  await expect(page.getByLabel('Maximum all-in trading amount')).toHaveValue('20');
  await page.getByRole('button', { name: 'Save slip', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Saved revision 1.' })).toBeVisible();
  expect(financial).toEqual([]);
});

test('unconfigured Privy is explicit and cannot present a working sign-in or funding flow', async ({ page }) => {
  await page.goto('/account');
  await expect(page.getByText('Sign-in requires a configured Privy application', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  await expect(page.getByText('Funding stays unavailable until a server-owned destination', { exact: false })).toBeVisible();
});

test('Expo catalog outages are visible, not replaced by invented games', async ({ page }) => {
  await page.route('**/api/catalog?*', (route) => route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, json: { error: 'Catalog temporarily unavailable' } }));
  await page.goto('/markets');
  await expect(page.getByRole('alert')).toHaveText('Catalog temporarily unavailable');
  await expect(page.getByRole('button', { name: /Broncos vs\. Chiefs:/ })).toHaveCount(0);
});
