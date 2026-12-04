// The public site works: every page opens with zero errors, nothing is wider than the screen, the menus switch
// pages, the theme switch works, every page also works without JavaScript, and the member profile is a proper
// dialog (Esc closes it and focus returns). Every page names the commit it was built from (BLD-5).
import { test, expect, ROUTES, KEY, shown, isPhone } from './fixtures.js';

for (const route of ROUTES) {
  test(`page "${KEY[route]}" opens with zero errors and fits the screen`, async ({ page, errors, theme }) => {
    await page.goto(route, { waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-route', KEY[route]);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('meta[name="build-commit"]')).toHaveAttribute('content', /^[0-9a-f]{40}$/);
    await expect(shown(page)).toHaveCount(1);
    await expect(shown(page)).toHaveAttribute('data-page', KEY[route]);
    // a real heading on every page
    await expect(shown(page).locator('h1').first()).toBeVisible();
    // let background page building and pictures finish, then scroll through the whole page
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += innerHeight * 0.8) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
      scrollTo(0, 0);
    });
    await page.waitForLoadState('networkidle');
    const over = await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
    expect(over, 'page is wider than the screen').toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

test('an unknown address shows the "not found" page', async ({ page }) => {
  const res = await page.goto('no-such-page/');
  expect(res.status()).toBe(404);
  await expect(page.locator('h1')).toContainText('Lost in an excited state');
  await expect(page.locator('meta[name="build-commit"]')).toHaveAttribute('content', /^[0-9a-f]{40}$/);
});

test('the menu switches pages without reloading, and Back returns', async ({ page, errors, baseURL }, testInfo) => {
  await page.goto('', { waitUntil: 'networkidle' });
  await page.evaluate(() => { window.__same = true; });
  const menu = isPhone(testInfo) ? page.locator('.tabbar a[data-tab="publications"]') : page.locator('.mainnav a[data-nav="publications"]');
  await menu.click();
  await expect(page).toHaveURL(/\/publications\/$/);
  await expect(shown(page)).toHaveAttribute('data-page', 'publications');
  await expect(shown(page).locator('h1')).toContainText('Publications');
  expect(await page.evaluate(() => window.__same)).toBe(true); // same document: no reload
  await page.goBack();
  await expect(page).toHaveURL(baseURL); // the home page's address
  await expect(shown(page)).toHaveAttribute('data-page', 'home');
  expect(errors).toEqual([]);
});

test('the theme switch changes the colours and is remembered', async ({ page, context, theme }, testInfo) => {
  await page.goto('', { waitUntil: 'networkidle' });
  const other = theme === 'dark' ? 'light' : 'dark';
  if (isPhone(testInfo)) {
    await page.locator('.tabbar [data-open-sheet]').click();
    await page.locator('#more-sheet [data-theme-toggle]').click();
  } else {
    await page.locator('.top-actions [data-theme-toggle]').click();
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', other);
  // a new visit (a fresh tab, without this test's own theme setting) opens in the chosen theme
  const again = await context.newPage();
  await again.goto('', { waitUntil: 'networkidle' });
  await expect(again.locator('html')).toHaveAttribute('data-theme', other);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  for (const route of ROUTES) {
    test(`page "${KEY[route]}" still shows its content`, async ({ page }) => {
      await page.goto(route);
      const own = page.locator(`[data-page="${KEY[route]}"]`);
      await expect(own.locator('h1').first()).toBeVisible();
      // the menu links are normal links to real pages
      await expect(page.locator('a[data-nav="people"]').first()).toHaveAttribute('href', 'people/');
    });
  }
});

// a screen reader must be able to say what every link and button is (Lighthouse "link-name", WCAG 4.1.2)
test('every visible link and button has a name a screen reader can read', async ({ page, theme }) => {
  test.skip(theme !== 'dark', 'names do not depend on the theme');
  for (const route of ROUTES) {
    await page.goto(route, { waitUntil: 'networkidle' });
    const nameless = await page.evaluate(() => {
      const shownEl = (el) => el.checkVisibility({ visibilityProperty: true });
      const hasName = (el) => {
        if ((el.getAttribute('aria-label') || '').trim() || (el.getAttribute('title') || '').trim()) return true;
        const by = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
        if (by.some((id) => (document.getElementById(id)?.textContent || '').trim())) return true;
        // text on screen, not inside anything hidden from screen readers; or a picture with a description
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
          acceptNode: (n) => {
            if (n.nodeType === Node.TEXT_NODE) return n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            if (n.getAttribute('aria-hidden') === 'true' || !shownEl(n)) return NodeFilter.FILTER_REJECT;
            return n.tagName === 'IMG' && (n.getAttribute('alt') || '').trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          },
        });
        return !!walk.nextNode();
      };
      return [...document.querySelectorAll('a[href], button')]
        .filter((el) => shownEl(el) && !el.closest('[aria-hidden="true"], [inert]') && !hasName(el))
        .map((el) => el.outerHTML.slice(0, 140));
    });
    expect(nameless, `links or buttons without a name on "${route || 'home'}"`).toEqual([]);
  }
  // the section tabs once more, by the browser's own accessibility tree
  for (const route of ['people/', 'research/']) {
    await page.goto(route, { waitUntil: 'networkidle' });
    for (const tab of await shown(page).locator('.subnav-item').all()) await expect(tab).toHaveAccessibleName(/\S/);
  }
});

test('a member profile opens as a dialog; Esc closes it and focus returns to the card', async ({ page, errors }, testInfo) => {
  await page.goto('people/', { waitUntil: 'networkidle' });
  const card = shown(page).locator('[data-member]').first();
  await card.scrollIntoViewIfNeeded();
  if (isPhone(testInfo)) await card.tap(); else await card.click();
  const dialog = page.locator('.profile');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.profile-name')).toHaveText(await card.locator('.member-name').innerText());
  expect(await page.evaluate(() => !!document.activeElement.closest('.profile'))).toBe(true);
  await page.waitForTimeout(700); // let the opening finish
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => document.activeElement.matches('[data-member]'))).toBe(true);
  expect(errors).toEqual([]);
});
