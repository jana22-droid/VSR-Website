// Guards for the panel animations the owner locked as perfect (main c87107d, PR 16). Later stages must not change
// which animation runs:
//  - a mouse click on a computer: the light card (.open-card) grows out of the panel, the page is placed under it;
//  - a finger on a phone: the page itself grows out of the panel (.page.is-opening), as in PR 14;
//  - Back closes into the panel the same way; "reduce motion" switches pages directly.
// The detailed frame-by-frame comparisons live outside the repository; these checks catch a wrong path or a break.
import { test, expect, shown, isPhone } from './fixtures.js';

// record every element that the site animates, and the class names it had at that moment
const RECORD = () => {
  window.__anims = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    window.__anims.push(String(this.className && this.className.baseVal !== undefined ? this.className.baseVal : this.className));
    return animate.apply(this, args);
  };
};

async function openPublicationsTile(page, testInfo) {
  await page.goto('', { waitUntil: 'networkidle' });
  // the Publications number tile on the home page
  const tile = shown(page).locator('a.stat[href="publications/"]').first();
  await tile.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800); // background page building after load
  await page.evaluate(() => { window.__anims = []; });
  if (isPhone(testInfo)) await tile.tap(); else await tile.click();
  await expect(page).toHaveURL(/\/publications\/$/);
  // while the page grows, both pages are on screen; when the motion has ended only the new one is
  await page.waitForFunction(() => !document.documentElement.dataset.motion && !document.querySelector('.page.is-opening, .page.is-landing'), null, { timeout: 5000 });
  await expect(shown(page)).toHaveAttribute('data-page', 'publications');
  return page.evaluate(() => window.__anims.splice(0));
}

test.describe('home panels', () => {
  test.skip(({ theme }) => theme !== 'dark', 'the motion does not depend on the theme');
  test.beforeEach(async ({ page }) => { await page.addInitScript(RECORD); });

  test('open their page with the locked animation for the pointer used, and Back closes into the panel', async ({ page, errors }, testInfo) => {
    const opened = await openPublicationsTile(page, testInfo);
    const card = opened.filter((c) => /\bopen-card\b/.test(c));
    const grow = opened.filter((c) => /\bpage\b/.test(c) && /\bis-opening\b/.test(c));
    if (isPhone(testInfo)) {
      expect(grow.length, 'the page grows out of the panel').toBeGreaterThan(0);
      expect(card, 'no card on phones').toEqual([]);
    } else {
      expect(card.length, 'the card grows out of the panel').toBeGreaterThan(0);
      expect(grow, 'the page itself does not move on computers').toEqual([]);
    }
    await page.waitForTimeout(600);
    await page.goBack();
    await page.waitForFunction(() => document.documentElement.dataset.route === 'home' && !document.documentElement.dataset.motion && document.querySelectorAll('[data-page]:not([hidden])').length === 1, null, { timeout: 5000 });
    await expect(shown(page)).toHaveAttribute('data-page', 'home');
    const closed = await page.evaluate(() => window.__anims.splice(0));
    if (isPhone(testInfo)) expect(closed.some((c) => /\bpage\b/.test(c)), 'the page shrinks back into the panel').toBe(true);
    else expect(closed.some((c) => /\bopen-card\b/.test(c)), 'the card shrinks back into the panel').toBe(true);
    expect(closed.some((c) => /\bstat\b/.test(c)), 'the panel bounces').toBe(true);
    expect(errors).toEqual([]);
  });

  test('switch directly when the visitor asks for reduced motion', async ({ page, errors }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const opened = await openPublicationsTile(page, testInfo);
    expect(opened.filter((c) => /\bopen-card\b|\bis-opening\b/.test(c))).toEqual([]);
    expect(errors).toEqual([]);
  });
});
