// Status dots (Stage 5, build context D4, PRES-1 to PRES-5): the switch for signed-in users (top bar on computers, the
// More sheet on phones, the Profile page), what visitors then see, "Show my status on the website", and how often
// visitors' pages ask (only pages with a place for a dot, once after loading, at most once a minute).
import { test, expect, MASTER, PHD, freshAccount, signInWithPassword, enterCode, isPhone, press, axe, sql } from './local.js';

const PRESENCE = '/api/public/presence';
// the statuses every new login gets: out; only the Master shown on the website (PRES-3)
const startingStatuses = () => sql(`update public.presence p set status = 'out',
  show_public = (select role = 'master' from public.profiles where user_id = p.user_id);`);
const statusOf = (who) => sql(`select status || ' ' || show_public from public.presence where user_id = '${who.id}'::uuid;`);
const SINCE = 'since \\d\\d:\\d\\d( IST)?'; // switched today ("since 10:42"; " IST" when the browser is not on India time)
const SINCE_ANY = 'since (\\d\\d:\\d\\d( IST)?|\\d{1,2} [A-Z][a-z]{2})'; // or an earlier day ("since 6 Dec")

test.afterEach(() => startingStatuses());

test('the switch: one tap, visitors see it at once; put back when refused; "Show my status" hides the dot', async ({ page, browser, baseURL }, info) => {
  const phone = isPhone(info);
  const who = phone ? PHD : MASTER;
  const [IN, OUT] = phone ? ['In the lab', 'Not in the lab'] : ['In office', 'Not in office'];
  startingStatuses();
  sql(`update public.presence set show_public = true where user_id = '${who.id}'::uuid;`);
  const pw = await freshAccount(who);
  await page.goto('./', { waitUntil: 'load' });
  expect(await signInWithPassword(page, info, who, pw)).toMatch(/^code: /);
  await enterCode(page, who);

  // where the switch is: the top bar on computers, the More sheet on phones and tablets
  const sw = page.locator(phone ? '.sheet-status' : '.status-btn');
  const openSheet = async () => { if (phone) { await press(info, page.locator('[data-open-sheet]')); await expect(sw).toBeVisible(); } };
  if (phone) await expect(page.locator('.status-btn')).toBeHidden();
  await openSheet();
  await expect(sw).toBeVisible();
  await expect(sw).toHaveAttribute('data-state', 'out');
  if (phone) await expect(sw).toHaveText(new RegExp(`^${OUT} · ${SINCE}$`));
  else await expect(sw).toHaveAccessibleName(new RegExp(`^${OUT}, ${SINCE}\\. Change status$`));

  // one tap: "in" at once, in the database, with a short message
  await press(info, sw);
  await expect(sw).toHaveAttribute('data-state', 'in');
  await expect(page.locator('.toast')).toHaveText(`Status: ${IN.toLowerCase()}`);
  await expect.poll(() => statusOf(who)).toBe('in true');
  if (phone) {
    const gap = () => page.evaluate(() => document.querySelector('[data-sheet-panel]').getBoundingClientRect().top - document.querySelector('.toast').getBoundingClientRect().bottom);
    await expect.poll(gap, 'the message comes from the top, above the open sheet').toBeGreaterThan(0);
  }

  // a visitor (another browser) sees it straight away: the switch makes the gatekeeper forget its kept answer
  const visitor = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
  const v = await visitor.newPage();
  const dotOf = () => (phone ? v.getByRole('button', { name: /^Sharan B,/ }).locator('.dot-chip') : v.locator('.pi-spot-photo > .dot-chip'));
  await v.goto(new URL(phone ? 'people/' : './', baseURL).href, { waitUntil: 'load' });
  await expect(dotOf()).toHaveText(phone ? 'In the lab' : new RegExp(`^In office now ${SINCE}$`));
  await expect(dotOf()).toHaveClass(/is-in/);

  // refused by the gatekeeper: put back as it was, with the reason
  await page.route('**/api/presence', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'bad_input', message: 'The request was not understood.' }) }));
  await press(info, sw);
  await expect(page.locator('.toast')).toHaveText('The request was not understood.');
  await expect(sw).toHaveAttribute('data-state', 'in');
  expect(statusOf(who)).toBe('in true');
  await page.unroute('**/api/presence');
  if (phone) await page.keyboard.press('Escape');

  // computers narrower than 1440 px: the switch takes the place of "Join us", and the menu keeps its room
  if (!phone) {
    for (const width of [1439, 1200, 1080]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(sw).toBeVisible();
      await expect(page.locator('.join-btn')).toBeHidden();
      const room = await page.evaluate(() => document.querySelector('.top-actions').getBoundingClientRect().left - document.querySelector('.mainnav').getBoundingClientRect().right);
      expect(room, `${width} px: room between the menu and the buttons`).toBeGreaterThanOrEqual(12);
    }
    await page.setViewportSize({ width: 1079, height: 900 });
    await expect(sw, 'below 1080 px the switch is in the More sheet').toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // the Profile page: the big switch and "Show my status on the website"
  await page.goto('profile/', { waitUntil: 'load' });
  const big = page.locator('.acct-status');
  await expect(page.getByRole('heading', { name: 'My status' })).toBeVisible();
  await expect(big).toHaveText(new RegExp(`^${IN} · ${SINCE}$`));
  const show = page.getByLabel('Show my status on the website');
  await expect(show).toBeChecked();
  await axe(page, 'main');
  await show.uncheck();
  await expect(page.locator('.toast')).toHaveText('Your status is now hidden from the website');
  await expect.poll(() => statusOf(who)).toBe('in false');
  await v.reload({ waitUntil: 'load' });
  await v.waitForResponse((r) => r.url().endsWith(PRESENCE));
  await v.waitForTimeout(500);
  await expect(dotOf(), 'hidden: no dot for visitors').toHaveCount(0);
  await show.check();
  await expect.poll(() => statusOf(who)).toBe('in true');
  // the big switch works like the small one, and both show the same
  await press(info, big);
  await expect(big).toHaveAttribute('data-state', 'out');
  await expect.poll(() => statusOf(who)).toBe('out true');
  await expect(page.locator('[data-status][data-state="in"]')).toHaveCount(0);
  await visitor.close();

  // the session has ended meanwhile: the avatar turns back into "Log in"
  await page.route('**/api/presence', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'signed_out', message: 'Please sign in again.' }) }));
  await press(info, big);
  await expect(page.locator('html.who')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText('Please sign in again.');
  await page.unroute('**/api/presence');
});

test('visitors: dots only where there is a place for one, one request after loading, at most one a minute; odd answers show none', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname === PRESENCE) asked.push(r); });
  await page.clock.install();

  // a page without a place for a dot never asks
  await page.goto('publications/', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  expect(asked.length, 'publications: no request').toBe(0);

  // People: one request once the page has loaded; the dots match the answer exactly
  await page.goto('people/', { waitUntil: 'load' });
  await expect.poll(() => asked.length).toBe(1);
  const answer = await (await asked[0].response()).json();
  await page.waitForTimeout(800);
  const pi = page.locator('.pi-strip > .dot-chip');
  if (answer.pi) await expect(pi).toHaveText(new RegExp(`^${answer.pi.in ? 'In office now' : 'Not in office'} ${SINCE_ANY}$`));
  else await expect(pi).toHaveCount(0);
  const cards = await page.locator('[data-member]').evaluateAll((cs) => cs.map((c) => {
    const chip = c.querySelector('.dot-chip');
    const said = c.getAttribute('aria-describedby');
    return { key: c.dataset.member.slice(-5), text: chip ? chip.textContent : null, described: said ? document.getElementById(said)?.textContent ?? 'missing' : null };
  }));
  for (const c of cards) {
    const dot = answer.people[c.key];
    expect(c.text, `card ${c.key}`).toBe(dot ? (dot.in ? 'In the lab' : 'Not in the lab') : null);
    expect(c.described, `card ${c.key}: screen readers hear the status`).toBe(c.text);
  }
  expect(await page.evaluate(() => window.__cls), 'the dots move nothing (layout shift budget 0.02)').toBeLessThanOrEqual(0.02);
  await axe(page, 'main');

  // still on the page: nothing more within the minute, then one more
  await page.clock.fastForward('00:40');
  await page.waitForTimeout(500);
  expect(asked.length, 'no second request within the minute').toBe(1);
  await page.clock.fastForward('00:25');
  await expect.poll(() => asked.length).toBe(2);
  await page.waitForTimeout(1500);
  expect(asked.length).toBe(2);

  // an answer that makes no sense: no dots, no message
  for (const body of ['{"people":"nope"}', 'not json', '[]']) {
    await page.route(`**${PRESENCE}`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body }));
    const before = asked.length;
    await page.goto('./', { waitUntil: 'load' });
    await expect.poll(() => asked.length).toBe(before + 1);
    await page.waitForTimeout(600);
    await expect(page.locator('.dot-chip'), `answer ${body}: no dots`).toHaveCount(0);
    await page.unroute(`**${PRESENCE}`);
  }
});
