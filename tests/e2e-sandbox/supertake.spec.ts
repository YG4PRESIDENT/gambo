import { test, expect, type Page } from '@playwright/test';
async function studio(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Practice markets', exact: true }).click();
}
async function expand(page: Page) {
  await expect(page.getByRole('button', { name: 'Find exact markets', exact: true })).toBeEnabled();
  const button = page.getByRole('button', { name: 'Expand slip drawer', exact: true });
  if (await button.count()) await button.click();
}
async function authenticate(page: Page) {
  await page.getByRole('button', { name: 'Continue in sandbox', exact: true }).click();
}
async function join(page: Page, url: string, name: string) {
  await page.goto(url);
  await page.getByLabel('Squad display name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Sign in to join Squad', exact: true }).click();
  await authenticate(page);
  await page.getByRole('button', { name: 'Join Squad Room', exact: true }).click();
  await expect(page.getByText(`${name} · you`, { exact: true })).toBeVisible();
}

async function reviewedRoomLockIn(page: Page) {
  await page.getByRole('button', { name: 'Lock In Supertake ($20)', exact: true }).click();
  const review = page.getByText('Ready to back it?', { exact: true });
  const placed = page.getByRole('button', { name: 'Cash Out My Share', exact: true });
  // A cold/new room revision can invalidate the old preview. Review that exact
  // newly returned quote explicitly; never re-click/retry the purchase button.
  await expect.poll(async () => await review.isVisible() || await placed.isVisible(), { timeout: 20000 }).toBe(true);
  if (await review.isVisible()) await page.getByRole('dialog').getByRole('button', { name: 'Lock In Supertake ($20)', exact: true }).click();
  await expect(placed).toBeVisible({ timeout: 20000 });
}

test('AI take → exact-stat Co-Pilot → labeled Sharp Edge → Basket slider → explicit independent positions', async ({ page }) => {
  await studio(page);
  await page.getByLabel('Your sports take').fill('Broncos roll, Bo Nix 2+ TD passes, defense holds them under 20 — put $30 on it');
  await page.getByRole('button', { name: 'Find exact markets', exact: true }).click();
  await expect(page.getByLabel('Gambo Co-Pilot Response')).toContainText('3 exact picks');
  await expect(page.getByLabel('Gambo Co-Pilot Response')).toContainText('passing touchdowns');
  await expect(page.getByLabel('Gambo Co-Pilot Response')).toContainText('team total');
  await expand(page);
  await expect(page.getByText(/Simulated Sharp Edge · model reference/)).toHaveCount(3);
  await page.getByRole('button', { name: 'Basket', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Max Heater', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Safe Floor', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Max Heater', exact: true })).toBeEnabled();
  const floor = await page.getByLabel('Estimated payout', { exact: true }).innerText();
  await page.getByRole('button', { name: 'Max Heater', exact: true }).click();
  await expect(page.getByLabel('Estimated payout', { exact: true })).not.toHaveText(floor);
  await page.getByRole('button', { name: '$25', exact: true }).click();
  const weightedPayout = await page.getByLabel('Estimated payout', { exact: true }).innerText();
  await page.reload(); await expand(page);
  await expect(page.getByRole('button', { name: 'Equal Split', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Review these independent Basket weights', exact: true }).click();
  await expect(page.getByLabel('Estimated payout', { exact: true })).toHaveText(weightedPayout);
  await expect(page.getByLabel('Slip Edge Saved')).toContainText('modeled');
  await page.getByRole('button', { name: 'Continue to Lock In ($25)', exact: true }).click();
  await authenticate(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Lock In Supertake ($25)', exact: true }).click();
  await expect(page).toHaveURL(/\/bets$/);
  await expect(page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true })).toHaveCount(3);
  await expect(page.getByText('BASKET · INDEPENDENT LEG', { exact: true })).toHaveCount(3);
  await page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true }).first().click();
  await page.getByRole('button', { name: /^Confirm Cash Out \(/ }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true })).toHaveCount(2);
});

test('three independent users co-draft, lock, Tail, legwise Fade and cash out without changing friends’ positions', async ({ page, browser }) => {
  const b = await browser.newContext({ baseURL: 'http://localhost:8081', viewport: page.viewportSize()! });
  const c = await browser.newContext({ baseURL: 'http://localhost:8081', viewport: page.viewportSize()! });
  try {
    // Deliberately stale PREVIEW identity only: execution still uses the actual
    // server quote and signature, with explicit fresh-review consent in the UI.
    await page.route('**/api/v1/sandbox/preview', async (route) => {
      const response = await route.fetch(), body = await response.json();
      if (body.ok && body.data?.preview) body.data.preview.fingerprint = `0x${'0'.repeat(64)}`;
      await route.fulfill({ response, json: body });
    });
    await page.route('**/api/v1/sandbox/rooms/*', async (route) => {
      if (route.request().method() === 'POST' && route.request().postDataJSON()?.action === 'copy') await new Promise((done) => setTimeout(done, 900));
      await route.continue();
    });
    await studio(page);
    await page.getByLabel('Your sports take').fill('Broncos win and Steelers win');
    await page.getByRole('button', { name: 'Find exact markets', exact: true }).click();
    await expand(page);
    await page.getByRole('button', { name: 'Start Squad Room', exact: true }).click();
    await authenticate(page);
    await page.getByRole('button', { name: 'Start Squad Room', exact: true }).click();
    await page.getByLabel('Your squad display name', { exact: true }).fill('Yahir');
    await page.getByRole('button', { name: 'Create Squad Room', exact: true }).click();
    await expect(page).toHaveURL(/\/squad\/[\da-f-]{36}$/);
    const url = page.url(), friend = await b.newPage(), fader = await c.newPage();
    await join(friend, url, 'Sam');
    await friend.getByRole('button', { name: 'Add / toggle my picks', exact: true }).click();
    await friend.getByRole('button', { name: /team total.*: Yes · Chiefs under 20$/ }).click();
    await expect(page.getByText('revision 2', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Lock Squad Draft (r2)', exact: true }).click();
    await page.getByRole('button', { name: 'Load My Personal Take (own stake)', exact: true }).click();
    // Do not let a matching OLD $20 CTA spend the previous Solo draft while
    // the different room picks/binding are still loading over the network.
    await expect(page.getByRole('button', { name: 'Lock In Supertake ($20)', exact: true })).toBeDisabled();
    // Shared room reference budgets and Tail/Fade never replace a personal stake.
    await expect(page.getByRole('button', { name: 'Lock In Supertake ($20)', exact: true })).toBeEnabled();
    await reviewedRoomLockIn(page);
    await expect(friend.getByText('Yahir locked in $20 🔥', { exact: true })).toBeVisible({ timeout: 20000 });
    await friend.getByRole('button', { name: '🔥 Tail Take ($20)', exact: true }).first().click();
    await expect(friend.getByRole('button', { name: 'Lock In Supertake ($20)', exact: true })).toBeEnabled();
    await reviewedRoomLockIn(friend);
    await join(fader, url, 'Alex');
    await fader.getByRole('button', { name: '💀 Fade Take ($20)', exact: true }).first().click();
    await expect(fader.getByText('Opposite outcomes on every leg', { exact: false })).toBeVisible();
    await expect(fader.getByRole('button', { name: 'Lock In Supertake ($20)', exact: true })).toBeEnabled();
    await reviewedRoomLockIn(fader);
    await expect(page.getByLabel('Squad Sweat Header')).toHaveText('🔥 2 Riding · 💀 1 Fading');
    await page.getByRole('button', { name: 'Cash Out My Share', exact: true }).click();
    await page.getByRole('button', { name: /^Confirm Cash Out \(/ }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cash Out My Share', exact: true })).toHaveCount(0);
    await expect(friend.getByRole('button', { name: 'Cash Out My Share', exact: true })).toBeVisible();
    await expect(fader.getByRole('button', { name: 'Cash Out My Share', exact: true })).toBeVisible();
    await expect(friend.getByLabel('Squad Sweat Header')).toHaveText('🔥 1 Riding · 💀 1 Fading');
    await expect(friend.getByText(/Yahir cashed out/)).toBeVisible();
    const previousMark = await friend.getByLabel('P&L Sam', { exact: true }).innerText();
    await expect(friend.getByLabel('P&L Sam', { exact: true })).not.toHaveText(previousMark, { timeout: 20000 });
    const roomId = url.split('/').at(-1)!;
    const preview = await page.request.get(`http://127.0.0.1:3010/squad/${roomId}`, { headers: { 'User-Agent': 'Twitterbot' } });
    expect(preview.ok()).toBe(true);
    const html = await preview.text(), image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
    expect(image).toBeTruthy();
    const imageUrl = new URL(image!.replaceAll('&amp;', '&'));
    expect(['localhost', '127.0.0.1']).toContain(imageUrl.hostname); expect(imageUrl.port).toBe('3010');
    const png = await page.request.get(imageUrl.href), bytes = await png.body();
    expect(png.ok()).toBe(true); expect(png.headers()['content-type']).toContain('image/png');
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
  } finally { await b.close(); await c.close(); }
});

test('Fuel scan consumes once; signed virtual $4.99 top-up adds twenty without buying a bet', async ({ page }) => {
  await studio(page);
  await page.getByLabel('Your sports take').fill('Broncos win');
  await page.getByRole('button', { name: 'Find exact markets', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to Lock In ($20)', exact: true }).click();
  await authenticate(page);
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
  if (await page.getByRole('button', { name: 'Collapse slip drawer', exact: true }).count()) await page.getByRole('button', { name: 'Collapse slip drawer', exact: true }).click();
  await page.route('**/api/v1/sandbox/fuel', async (route) => {
    const first = await route.fetch(), replay = await route.fetch();
    expect(first.ok()).toBe(true); expect(replay.ok()).toBe(true);
    expect((await replay.json()).data.account.fuel).toBe(4);
    await route.fulfill({ response: first });
  });
  await page.getByRole('button', { name: 'AI Deep Edge Scan · 1 Fuel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Gambo Fuel', exact: true })).toHaveText('⚡ 4 Fuel');
  await page.getByRole('button', { name: 'Gambo Fuel', exact: true }).click();
  await page.getByRole('button', { name: '$4.99 Top Up Fuel', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm Fuel Top Up ($4.99)', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Gambo Fuel', exact: true })).toHaveText('⚡ 24 Fuel');
  await page.goto('/bets');
  await expect(page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true })).toHaveCount(0);
});
