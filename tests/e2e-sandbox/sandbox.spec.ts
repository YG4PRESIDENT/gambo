import { test, expect, type Page } from '@playwright/test';

async function practice(page: Page) {
  await page.goto('/');
  await expect(page.getByText('SANDBOX · VIRTUAL $', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Practice markets', exact: true }).click();
  await expect(page.getByRole('button', { name: /Broncos.*: .*Broncos$/ })).toBeVisible();
}
async function pick(page: Page) {
  await practice(page);
  await page.getByLabel('Your sports take').fill('Broncos win');
  await page.getByRole('button', { name: 'Find exact markets', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to Lock In ($20)', exact: true })).toBeEnabled();
}
async function guestReview(page: Page) {
  await page.getByRole('button', { name: 'Continue to Lock In ($20)', exact: true }).click();
  await page.getByRole('button', { name: 'Continue in sandbox', exact: true }).click();
  await expect(page.getByText('Ready to back it?', { exact: true })).toBeVisible();
}
test('consumer slip has dollar chips, autosave, a single primary CTA and collapsed fees', async ({ page }) => {
  await practice(page);
  await expect(page.getByRole('button', { name: 'Select a Market Above to Build Slip', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: /Save/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Broncos.*: .*Broncos$/ }).click();
  if (await page.getByRole('button', { name: 'Expand slip drawer', exact: true }).count()) await page.getByRole('button', { name: 'Expand slip drawer', exact: true }).click();
  for (const amount of [10, 25, 50, 100]) await expect(page.getByRole('button', { name: `$${amount}`, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '$25', exact: true }).click();
  await expect(page.getByLabel('Stake ($)', { exact: true })).toHaveValue('25');
  await page.getByLabel('Stake ($)', { exact: true }).fill('30.000001');
  await expect(page.getByRole('button', { name: 'Continue to Lock In ($30.000001)', exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).some((value) => value.includes('30.000001')))).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'Expand slip drawer', exact: true }).click();
  await expect(page.getByLabel('Stake ($)', { exact: true })).toHaveValue('30.000001');
  await expect(page.getByLabel('Estimated payout', { exact: true })).not.toHaveText('—');
  await expect(page.getByRole('button', { name: 'Implied Spread & Builder Fee +', exact: false })).toHaveAttribute('aria-expanded', 'false');
  expect(await page.locator('body').innerText()).not.toContain('pUSD');
});

test('guest identity never buys; explicit signed buy, durable My Bets, early sale and reload reconcile exactly once', async ({ page }) => {
  const executions: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/sandbox/execute')) executions.push(request.postData()!); });
  await pick(page); await guestReview(page);
  expect(executions).toHaveLength(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Lock In Supertake ($20)', exact: true }).click();
  await expect(page).toHaveURL(/\/bets$/);
  expect(executions).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true })).toHaveCount(1);
  await page.reload();
  await page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true }).click();
  await page.getByRole('button', { name: /^Confirm Cash Out \(\$/ }).click();
  await expect(page.getByText('Cashed out.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByText('Cashed out', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true })).toHaveCount(0);
  expect(executions).toHaveLength(2);
  await page.getByRole('button', { name: 'New slip', exact: true }).click();
  await page.getByRole('button', { name: /Broncos.*: .*Chiefs$/ }).click();
  const lock = page.getByRole('button', { name: 'Lock In Supertake ($20)', exact: true });
  await expect(lock).toBeEnabled(); await lock.click();
  await expect(page).toHaveURL(/\/bets$/);
  expect(executions).toHaveLength(3);
});

test('Combo can settle, add funds and withdraw to an explicit practice recipient with durable receipts', async ({ page }) => {
  await practice(page);
  await page.getByLabel('Your sports take').fill('Broncos win and Steelers win');
  await page.getByRole('button', { name: 'Find exact markets', exact: true }).click();
  await expect(page.getByText('2 picks', { exact: true })).toBeVisible();
  await guestReview(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Lock In Supertake ($20)', exact: true }).click();
  await expect(page).toHaveURL(/\/bets$/);
  await page.getByRole('button', { name: 'Settle / Redeem', exact: true }).click();
  await page.getByRole('button', { name: 'Win + redeem', exact: true }).click();
  await page.getByRole('button', { name: /^Settle & Redeem \(/ }).click();
  await expect(page.getByText('Bet settled.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByText('Win · paid', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Your Account', exact: true }).click();
  await page.getByRole('button', { name: 'Add Funds', exact: true }).click();
  await page.getByLabel('Add funds amount ($)', { exact: true }).fill('25');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Add Funds ($25)', exact: true }).click();
  await expect(page.getByText('You’re funded.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const funded = await page.getByLabel('Available balance', { exact: true }).innerText();
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await page.getByLabel('Withdrawal amount ($)', { exact: true }).fill('10');
  const destination = '0x' + '9'.repeat(40);
  await page.getByLabel('Recipient address (optional)', { exact: true }).fill(destination);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText(`Destination ${destination}`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm Withdraw ($10)', exact: true }).click();
  await expect(page.getByText('Withdrawal complete.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByLabel('Available balance', { exact: true })).not.toHaveText(funded);
  const withdrawn = await page.getByLabel('Available balance', { exact: true }).innerText();
  await page.reload();
  await expect(page.getByLabel('Available balance', { exact: true })).toHaveText(withdrawn);
  await expect(page.getByText('Withdrawal', { exact: true })).toBeVisible();
  await expect(page.getByText('Funds added', { exact: true })).toBeVisible();
});

test('lost buy acknowledgement restores the original receipt without signing or submitting again', async ({ page }) => {
  let executeRequests = 0;
  await page.route('**/api/v1/sandbox/execute', async (route) => {
    executeRequests++;
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort('connectionreset');
  });
  await pick(page); await guestReview(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Lock In Supertake ($20)', exact: true }).click();
  await expect.poll(() => executeRequests).toBe(1);
  await page.goto('/account');
  await expect(page.getByText('Bet placed', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel unused practice review', exact: true })).toHaveCount(0);
  await page.goto('/bets');
  await expect(page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true })).toHaveCount(1);
  expect(executeRequests).toBe(1);
});
