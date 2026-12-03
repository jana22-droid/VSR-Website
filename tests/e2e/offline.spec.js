// Offline: after one visit, the service worker keeps the site, so pages still open without a connection.
import { test, expect, shown } from './fixtures.js';

test.use({ serviceWorkers: 'allow' });

test('pages open offline after one visit', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'computer-dark' && testInfo.project.name !== 'phone-dark', 'one theme is enough');
  await page.goto('', { waitUntil: 'networkidle' });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  // the worker keeps every page's content when it installs; wait until it holds them
  await page.waitForFunction(async () => {
    const keys = await caches.keys();
    const c = keys.find((k) => k.startsWith('vsr-static-'));
    if (!c) return false;
    const reqs = await (await caches.open(c)).keys();
    return reqs.filter((r) => /\/parts\//.test(r.url)).length >= 10;
  }, null, { timeout: 20_000 });
  await context.setOffline(true);
  // a page never opened before, loaded fresh while offline
  await page.goto('research/');
  await expect(shown(page)).toHaveAttribute('data-page', 'research');
  await expect(shown(page).locator('h1')).toBeVisible();
  await page.goto('people/');
  await expect(shown(page)).toHaveAttribute('data-page', 'people');
  await expect(shown(page).locator('.member').first()).toBeVisible();
  await context.setOffline(false);
});
