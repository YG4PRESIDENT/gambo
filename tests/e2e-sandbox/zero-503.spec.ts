import { test, expect, type Page } from '@playwright/test';

async function practice(page: Page) {
  await page.goto('/');
  await expect(page.getByText('SANDBOX · VIRTUAL $', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Practice markets', exact: true }).click();
  await expect(page.getByRole('button', { name: /Broncos.*: .*Broncos$/ })).toBeVisible();
}

test('text take -> add funds -> lock in -> portfolio -> cash out -> withdraw completes with zero 503 responses', async ({ page }) => {
  const unavailable: string[] = [];
  page.on('response', (response) => {
    if (response.status() === 503) unavailable.push(`${response.request().method()} ${new URL(response.url()).pathname}`);
  });

  await practice(page);
  await page.getByLabel('Your sports take').fill('Broncos win');
  await page.getByRole('button', { name: 'Find exact markets', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to Lock In ($20)', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Continue to Lock In ($20)', exact: true }).click();
  await page.getByRole('button', { name: 'Continue in sandbox', exact: true }).click();
  await expect(page.getByText('Ready to back it?', { exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Lock In Supertake ($20)', exact: true }).click();
  await expect(page).toHaveURL(/\/bets$/);
  await expect(page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Cash Out Early (Sell)', exact: true }).click();
  await page.getByRole('button', { name: /^Confirm Cash Out \(\$/ }).click();
  await expect(page.getByText('Cashed out.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  await page.getByRole('link', { name: 'Your Account', exact: true }).click();
  await page.getByRole('button', { name: 'Add Funds', exact: true }).click();
  await page.getByLabel('Add funds amount ($)', { exact: true }).fill('25');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Add Funds ($25)', exact: true }).click();
  await expect(page.getByText('You’re funded.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await page.getByLabel('Withdrawal amount ($)', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: /^Confirm Withdraw \(\$5\)$/ }).click();
  await expect(page.getByText('Withdrawal complete.', { exact: true })).toBeVisible();

  expect(unavailable).toEqual([]);
});
