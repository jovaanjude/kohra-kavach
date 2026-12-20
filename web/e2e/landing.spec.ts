import { expect, test } from '@playwright/test';

test('landing page: the brake button shows who is warned, and both screens are linked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Know before you can see.');
  await expect(page.getByText('Simulation', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Brake hard' }).click();
  await expect(page.getByRole('status')).toContainText('three cars behind are warned');
  await expect(page.getByText('Warned', { exact: true })).toHaveCount(3);

  await page.getByRole('link', { name: 'Try Driver Mode' }).first().click();
  await expect(page).toHaveURL(/\/drive/);
  expect(errors).toEqual([]);
});
