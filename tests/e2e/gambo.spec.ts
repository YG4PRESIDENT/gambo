import { test, expect, type Page } from '@playwright/test';
import { fixtureFeed, fixtureGames } from '../fixtures';
import { encodeTake, referenceOf } from '../../src/lib/takes';

async function mockFeed(page: Page) {
  await page.route('**/api/markets', (route) => route.fulfill({ json: { ...fixtureFeed, fetchedAt: new Date().toISOString() } }));
  await page.route('**/api/estimate', (route) => route.fulfill({ json: { kind: 'unavailable', reason: 'A fresh return estimate is unavailable. You can still share your opinion.' } }));
  await page.route('**/api/takes/resolve', async (route) => {
    const body = route.request().postDataJSON() as { picks: { marketId: string; outcomeIndex: number }[] };
    const picks = body.picks.flatMap((ref) => fixtureGames.flatMap((game) => game.picks).filter((pick) => pick.marketId === ref.marketId && pick.outcomeIndex === ref.outcomeIndex));
    await route.fulfill({ json: { picks, unavailable: body.picks.length - picks.length } });
  });
}

async function review(page: Page, mobile: boolean) {
  if (mobile) await page.getByRole('button', { name: /YOUR TAKE.*Review/ }).click();
  return mobile ? page.getByRole('dialog', { name: 'Your take', exact: true }) : page.getByRole('complementary', { name: 'Your take slip' });
}

test('compose → exact pick → share → open a freshly resolved take', async ({ page, isMobile }) => {
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  let executions = 0;
  page.on('request', (request) => { if (request.url().endsWith('/api/execute')) executions++; });
  await mockFeed(page);
  await page.goto('/');
  await page.getByRole('textbox', { name: /What.s your take/ }).fill('Broncos are taking this one. Defense shows up.');
  await page.getByRole('button', { name: /^Broncos, market/ }).click();
  const slip = await review(page, isMobile);
  await expect(slip.getByText('Broncos to win', { exact: true })).toBeVisible();
  await slip.getByRole('button', { name: 'Share this take' }).click();
  const shared = page.getByRole('dialog', { name: 'Good take. Pass it on.' });
  await expect(shared.getByText('UNBACKED TAKE')).toBeVisible();
  const url = await shared.getByRole('textbox', { name: 'Public take link' }).inputValue();
  expect(url).toContain('/take/');
  await shared.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: /^Your takes/ }).click();
  await expect(page.locator('.saved-card')).toHaveCount(1);
  await page.reload();
  await page.getByRole('button', { name: /^Your takes/ }).click();
  await expect(page.locator('.saved-card')).toHaveCount(1);
  await expect(page.locator('.saved-card')).toContainText('Broncos are taking this one. Defense shows up.');
  await page.goto(url);
  await expect(page.getByRole('heading', { name: /SOMEONE.S.*GOT A TAKE/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make it my take' })).toBeEnabled();
  expect(executions).toBe(0);
  expect(consoleErrors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('combinations explain all-must-win and show no invented payout', async ({ page, isMobile }) => {
  await mockFeed(page); await page.goto('/');
  await page.getByRole('textbox', { name: /What.s your take/ }).fill('My two-team take.');
  await page.getByRole('button', { name: /^Broncos, market/ }).click();
  await page.getByRole('button', { name: /^Bills, market/ }).click();
  const slip = await review(page, isMobile);
  await expect(slip.getByText('All 2 picks must win.')).toBeVisible();
  await expect(slip.getByText(/Combo trading isn’t connected yet/)).toBeVisible();
  await expect(slip.getByText(/Return if your pick wins/)).toHaveCount(0);
});

test('one side per game and max three games per take', async ({ page }) => {
  await mockFeed(page); await page.goto('/');
  await page.getByRole('button', { name: /^Broncos, market/ }).click();
  await page.getByRole('button', { name: /^Chiefs, market/ }).click();
  await expect(page.getByRole('button', { name: /^Broncos, market/ })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: /^Bills, market/ }).click();
  await page.getByRole('button', { name: /^Warriors, market/ }).click();
  await page.getByRole('button', { name: /^Georgia, market/ }).click();
  await expect(page.locator('.pick-option[aria-pressed="true"]')).toHaveCount(3);
  await expect(page.getByRole('status')).toContainText('Keep this take to three picks');
});

test('league filtering, opinion search, and rules use exact catalog data', async ({ page }) => {
  await mockFeed(page); await page.goto('/');
  await page.getByRole('button', { name: 'NBA', exact: true }).click();
  await expect(page.locator('.game-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'All games', exact: true }).click();
  await page.getByRole('textbox', { name: /What.s your take/ }).fill('Broncos are winning this one');
  await page.getByRole('button', { name: 'Find my pick' }).click();
  await expect(page.locator('.game-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Market rules' }).click();
  await expect(page.getByRole('dialog', { name: 'Know the pick.' })).toContainText('including overtime');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('provider outage shows an honest error, not fabricated fallback games', async ({ page }) => {
  await page.route('**/api/markets', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }));
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'The live board is taking a breather' })).toBeVisible();
  await expect(page.locator('.game-card')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('cannot silently drop an unavailable leg from someone else’s take', async ({ page }) => {
  const code = encodeTake({ v: 1, text: 'Both must win.', stakeCents: 2500, picks: [referenceOf(fixtureGames[0]!.picks[0]!), referenceOf(fixtureGames[1]!.picks[0]!)] });
  await mockFeed(page);
  await page.route('**/api/takes/resolve', (route) => route.fulfill({ json: { picks: [fixtureGames[0]!.picks[0]!], unavailable: 1 } }));
  await page.goto(`/take/${code}`);
  await expect(page.getByRole('button', { name: 'Make it my take' })).toBeDisabled();
  await expect(page.getByText('This take can’t be fully refreshed.')).toBeVisible();
});

test('invalid public link returns 404 and execution endpoint stays disabled', async ({ page, request }) => {
  const response = await page.goto('/take/not-a-valid-take');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'That take went out of bounds.' })).toBeVisible();
  const execution = await request.post('/api/execute', { data: { region: 'anything', order: 'anything' } });
  expect(execution.status()).toBe(409);
  expect((await execution.json()).code).toBe('LIVE_TRADING_NOT_CONNECTED');
  const liveness = await request.get('/api/health/live');
  expect(liveness.ok()).toBe(true); expect((await liveness.json()).scope).toBe('process-liveness');
  const readiness = await request.get('/api/health/readiness');
  expect(readiness.status()).toBe(503);
  const health = (await readiness.json()).data;
  expect(health.ready).toBe(false); expect(health.database.migrations.expected).toBe(23);
  expect(health.scope).toBe('infrastructure-only'); expect(health.financialClearance).toBe(false);
  const capabilities = await request.get('/api/health/capabilities'); expect(capabilities.status()).toBe(200);
  const facts = (await capabilities.json()).data;
  expect(facts.financialReady).toBe(false); expect(facts.venue_execution.credentialAcceptanceVerified).toBe(false);
  expect(facts.kalshi_feed.critical).toBe(false);
  expect(facts.kalshi_feed.liveModelFallback).toBe(false);
  for (const path of ['/api/wallet/ensure-ready', '/api/v1/wallet/ensure-ready']) {
    expect((await request.post(path, { data: { action: 'prepare' } })).status()).toBe(401);
    expect((await request.post(path, { headers: { Authorization: 'Bearer malformed extra' }, data: { action: 'prepare' } })).status()).toBe(401);
  }
});
