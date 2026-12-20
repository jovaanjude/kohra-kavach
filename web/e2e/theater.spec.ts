import { expect, test } from '@playwright/test';

test('Fog Theater renders both panes, counts, and runs the simulation', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/theater?clock=manual');
  await expect(page.getByRole('heading', { name: 'Without Kohra Kavach' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'With Kohra Kavach' })).toBeVisible();
  await expect(page.getByText('Simulation', { exact: true })).toBeVisible();
  await page.waitForFunction(() => (window as unknown as { kkTheater?: unknown }).kkTheater !== undefined);
  await expect(page.locator('canvas')).toHaveCount(4); // 2 × WebGL + 2 × timeline

  // Run to 40 s: the network-off pane must have collisions, the network-on pane warnings.
  await page.evaluate(() => (window as unknown as { kkTheater: { step: (n: number) => number } }).kkTheater.step(40 * 60));
  const off = page.getByRole('region', { name: 'Without Kohra Kavach' });
  const on = page.getByRole('region', { name: 'With Kohra Kavach' });
  await expect(off.locator('dd').first()).not.toHaveText('0');
  await expect(on.locator('dd').first()).toHaveText('0');
  await expect(on.locator('dd').nth(1)).not.toHaveText('0');

  // The 3D view really draws: a rendered frame is detailed (large PNG) and changes over time.
  const view = on.locator('canvas').first();
  await page.waitForTimeout(1500);
  const a = await view.screenshot();
  await page.evaluate(() => (window as unknown as { kkTheater: { step: (n: number) => number } }).kkTheater.step(120));
  await page.waitForTimeout(1500);
  const b = await view.screenshot();
  expect(a.length).toBeGreaterThan(20_000);
  expect(Buffer.compare(a, b)).not.toBe(0);

  expect(errors).toEqual([]);
});

test('physics card opens from the keyboard and shows SPEC numbers', async ({ page }) => {
  await page.goto('/theater?clock=manual');
  const button = page.getByRole('button', { name: 'Why pile-ups happen' });
  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Why pile-ups happen' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('62 m');
  await expect(dialog).toContainText('1.4 s');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Live mode: simulated drivers are warned only when the backend answers', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/theater?net=live&pane=on');
  const status = page.getByRole('status');
  await expect(status).toContainText('11 cars connected', { timeout: 20_000 });
  const warned = page.getByRole('region', { name: 'With Kohra Kavach' }).locator('dd').nth(1);
  await expect(warned).toHaveText('0');
  await expect(status).toContainText(/warning received by 11 of 11 cars in \d+ ms \(a local backend\)/, { timeout: 50_000 });
  await expect(warned).not.toHaveText('0');

  // Replaying at once works, although the first run still holds its connections.
  await page.getByRole('button', { name: /Replay/ }).click();
  await expect(status).toContainText('cars connected', { timeout: 20_000 });
  expect(errors).toEqual([]);
});
