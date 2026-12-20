import { expect, test, type Page } from '@playwright/test';

/** Two simulated phones, the real app and the real handlers (local backend). */
async function start(page: Page, query: string) {
  await page.goto(`/drive?sim=1&dev=1&${query}`);
  await page.getByRole('button', { name: /English only/ }).click();
  await page.getByRole('button', { name: 'Start simulated drive' }).click();
  await expect(page.getByText('Connected')).toBeVisible({ timeout: 15_000 });
}

test('a hard stop in the front car shows the sign in the car behind, not on the other side', async ({ browser }) => {
  const pages = await Promise.all(['front', 'behind', 'opposite'].map(() => browser.newPage()));
  const [front, behind, opposite] = pages as [Page, Page, Page];
  const errors: string[] = [];
  for (const p of pages) p.on('pageerror', (e) => errors.push(String(e)));
  await Promise.all([
    start(front, 'km=46&speed=75'),
    start(behind, 'km=45.1&speed=75'),
    start(opposite, 'road=YEW-N&km=118.6&speed=75'), // the same place, driving the other way
  ]);
  await expect(behind.getByText('Simulated drive')).toBeVisible();

  await front.waitForTimeout(13_000); // the server asks for proof of movement first
  await front.getByRole('button', { name: 'Test brake' }).click();
  await expect(front.getByText('Hard braking noticed and reported')).toBeVisible();

  const sign = behind.locator('.kk-sign');
  await expect(sign).toBeVisible();
  await expect(sign).toContainText('Braking ahead');
  const metres = async () => Number((await sign.locator('.kk-sign-distance').innerText()).replace(/\D/g, ''));
  const first = await metres();
  expect(first).toBeGreaterThan(700);
  expect(first).toBeLessThanOrEqual(950);
  await behind.waitForTimeout(3000);
  expect(await metres()).toBeLessThan(first - 20);

  await expect(opposite.locator('.kk-sign')).toHaveCount(0);
  await expect(front.locator('.kk-sign')).toHaveCount(0);
  expect(errors).toEqual([]);
});
