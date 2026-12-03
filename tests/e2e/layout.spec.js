// Layout rules from the build context (A4):
//  - on screens 900 px and wider, only paragraphs of three or more lines are justified (one or two justified lines
//    stretch their gaps); checked for every paragraph of the site, member profiles and collaborator notes included;
//  - the open member profile is solid: nothing behind it shows through its text.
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

test('the member profile is solid: the page behind does not show through its text', async ({ page }, testInfo) => {
  await page.goto('people/', { waitUntil: 'networkidle' });
  const card = page.locator('[data-page="people"] .member:has(img)').nth(2);
  await card.scrollIntoViewIfNeeded();
  if (isPhone(testInfo)) await card.tap(); else await card.click();
  await expect(page.locator('.profile')).toBeVisible();
  await page.waitForTimeout(1200); // the opening has finished
  const fill = await page.evaluate(() => getComputedStyle(document.querySelector('.profile-panel')).backgroundColor);
  expect(fill).toMatch(/^rgb\(/); // rgb(...) has no transparency; rgba(...) or color(... / a) would
  // and in pixels: the text side looks the same with the page behind hidden
  const clip = await page.evaluate(() => {
    const r = document.querySelector('.profile-info').getBoundingClientRect();
    const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom);
    return { x: Math.ceil(r.left) + 2, y: Math.ceil(top) + 2, width: Math.floor(r.width) - 4, height: Math.floor(bottom - top) - 4 };
  });
  const before = await page.screenshot({ clip });
  await page.addStyleTag({ content: '.page, .topbar, .tabbar, .footer { visibility: hidden !important; }' });
  const after = await page.screenshot({ clip });
  const changed = await page.evaluate(async ([a, b]) => {
    const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = `data:image/png;base64,${s}`; });
    const px = (i) => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height).data; };
    const [A, B] = (await Promise.all([load(a), load(b)])).map(px);
    let n = 0;
    for (let k = 0; k < A.length; k += 4) if (Math.abs(A[k] - B[k]) + Math.abs(A[k + 1] - B[k + 1]) + Math.abs(A[k + 2] - B[k + 2]) > 6) n++;
    return n / (A.length / 4);
  }, [before.toString('base64'), after.toString('base64')]);
  expect(changed).toBeLessThan(0.002);
});
