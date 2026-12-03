// Layout rule from the build context (A4): on screens 900 px and wider, only paragraphs of three or more lines are
// justified (one or two justified lines stretch their gaps); checked for every paragraph of the site, member profiles
// and collaborator notes included. (The member profile keeps its translucent background: the owner's choice.)
import { test, expect, ROUTES, isPhone } from './fixtures.js';

const JUSTIFIED = '.hero-lead, .theme-text p, .prose p, .pi-spot-bio, .profile-about p, .facility-text p, .join p, .net-info p, .block-lead, .lead';

// every paragraph that could be justified on the page that is showing, with its line count and alignment
async function paragraphs(page) {
  return page.evaluate((SEL) => {
    const out = [];
    const lines = (el) => {
      const range = document.createRange(); range.selectNodeContents(el);
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      const tops = [...range.getClientRects()].filter((q) => q.width > 0.5).map((q) => q.top).sort((a, b) => a - b);
      let n = 0, last = -1e9;
      for (const y of tops) if (y - last > lh * 0.5) { n++; last = y; }
      return n;
    };
    const take = (el, where) => {
      if (el.tagName !== 'P' || !el.getClientRects().length) return;
      out.push({ where, text: el.textContent.trim().slice(0, 60), lines: lines(el), align: getComputedStyle(el).textAlign });
    };
    const page = document.querySelector('[data-page]:not([hidden])');
    page.querySelectorAll(SEL).forEach((el) => take(el, page.dataset.page));
    if (page.dataset.page === 'people') {
      const prof = document.querySelector('.profile');
      const body = prof.querySelector('[data-profile-body]');
      prof.hidden = false;
      for (const tpl of document.querySelectorAll('template[id^="tpl-"]')) {
        body.replaceChildren(tpl.content.cloneNode(true));
        body.querySelectorAll(SEL).forEach((el) => take(el, tpl.id));
      }
      prof.hidden = true;
    }
    const tpls = page.querySelector('[data-net-templates]');
    const info = page.querySelector('[data-net-info]');
    if (tpls && info) {
      for (const t of tpls.content.querySelectorAll('[data-net-tpl]')) {
        info.replaceChildren(t.cloneNode(true));
        info.querySelectorAll('p').forEach((el) => take(el, `collaborator ${t.dataset.netTpl}`));
      }
    }
    return out;
  }, JUSTIFIED);
}

test.describe('justified text', () => {
  test.skip(({ isMobile, theme }) => isMobile || theme !== 'dark', 'computer widths; one theme is enough');
  for (const width of [900, 1024, 1280, 1440, 1920, 2560]) {
    test(`only paragraphs of three or more lines are justified at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const bad = [];
      let justified = 0, total = 0;
      for (const route of ROUTES) {
        await page.goto(route, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts.ready);
        for (const p of await paragraphs(page)) {
          total++;
          if (p.align === 'justify') { justified++; if (p.lines < 3) bad.push(`${p.where}: ${p.lines} line(s): "${p.text}…"`); }
        }
      }
      expect(total).toBeGreaterThan(40);
      expect(justified).toBeGreaterThan(5); // long texts are still justified
      expect(bad).toEqual([]);
    });
  }
});

test('phones keep text left-aligned', async ({ page }, testInfo) => {
  test.skip(!isPhone(testInfo), 'phones only');
  await page.goto('people/', { waitUntil: 'networkidle' });
  const aligns = await page.evaluate((SEL) => [...document.querySelectorAll(SEL)].filter((e) => e.tagName === 'P' && e.getClientRects().length).map((e) => getComputedStyle(e).textAlign), JUSTIFIED);
  expect(aligns.length).toBeGreaterThan(0);
  expect(aligns.filter((a) => a === 'justify')).toEqual([]);
});
