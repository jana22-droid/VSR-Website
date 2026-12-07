// Editing and publishing (Stage 6, build context D5, PUB-1 to PUB-6, NOTE-4): the pencils, the editor, the tray
// ("Publish changes (2)"), the "Publishing... / Live" chip, photos, a change made on GitHub in the meantime, a failed
// publish with its red dot, and Recent changes on the Profile page.
//
// The local server functions publish to a pretend GitHub on this computer (tests/support/fake-github.mjs on port
// 54399; scripts/local-secrets.mjs points them at it), never to the real one. It starts with this repository's own
// member files and PI page, so the cards on the built pages are the ones it holds.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect, MASTER, SUBMASTER, PHD, freshAccount, signInWithPassword, enterCode, isPhone, press, axe, sql } from './local.js';
import { fakeGitHub, serveFakeGitHub } from '../support/fake-github.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHARAN = 'members/2025/Sharan B.txt';
const SHARAN_PHOTO = 'members/2025/Sharan B.jpg';
const cardOf = (file, name) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.createHash('sha1').update(file).digest('hex').slice(0, 5)}`;
const SHARAN_CARD = cardOf(SHARAN, 'Sharan B');

// the App key the local server functions sign with (made by scripts/local-secrets.mjs; never printed)
function appPublicKey() {
  const env = fs.readFileSync(path.join(ROOT, 'supabase/functions/.env'), 'utf8');
  const line = env.split('\n').find((l) => l.startsWith('GITHUB_APP_PRIVATE_KEY='));
  if (!line) throw new Error('supabase/functions/.env has no test App key: run npm run auth:start');
  const pem = line.slice('GITHUB_APP_PRIVATE_KEY='.length).replace(/^"|"$/g, '').replace(/\\n/g, '\n');
  return crypto.createPublicKey(pem).export({ type: 'spki', format: 'pem' });
}
// what the pretend GitHub starts with: this repository's member files and PI page, as committed
const ORIGINAL = Object.fromEntries(execFileSync('git', ['ls-files', '-z', 'members', 'content/pi.txt', 'content/pi.jpg'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0').filter(Boolean).map((f) => [f, fs.readFileSync(path.join(ROOT, f))]));

let gh = null;
let server = null;
test.beforeAll(async () => {
  gh = fakeGitHub({ repo: 'lab/site', publicKey: appPublicKey(), files: ORIGINAL });
  server = await serveFakeGitHub(gh, { port: 54399 });
});
test.afterAll(async () => {
  await server?.close();
  sql('delete from public.publish_jobs; delete from private.photo_uploads;'); // nothing left for the other test files
});
test.beforeEach(() => {
  gh.edit(ORIGINAL, 'Back to the start');
  gh.hooks.failNext = null;
  gh.hooks.refuseMoves = false;
  sql('delete from public.publish_jobs; delete from private.photo_uploads;');
});

async function signIn(page, info, who, where = './') {
  const pw = await freshAccount(who);
  await page.goto(where, { waitUntil: 'load' });
  expect(await signInWithPassword(page, info, who, pw)).toMatch(/^code: /);
  await enterCode(page, who);
}
const editor = (page) => page.locator('dialog.ed[open]');
const tray = (page) => page.locator('.tray');
const chip = (page) => page.locator('.pub-chip');
/** The deploy, which the local copy cannot do: the job's commit is now on the website. */
const deployed = () => sql("update public.publish_jobs set status = 'live' where status = 'building';");

test('a PhD changes their own profile: one pencil, the editor, the tray survives a reload, Publish, Live', async ({ page }, info) => {
  const phone = isPhone(info);
  await signIn(page, info, PHD, 'people/');

  // a pencil on their own card only (PUB-1)
  const own = page.locator(`[data-member="${SHARAN_CARD}"] .edit-pen`);
  await expect(own).toBeVisible();
  await expect(page.locator('[data-member] .edit-pen')).toHaveCount(1);
  // 28 px, with a 44 px tap area (PUB-1): a tap just beside the button still hits it
  expect(Math.round((await own.boundingBox()).width)).toBe(28);
  const reach = await own.evaluate((el) => {
    el.scrollIntoView({ block: 'center' }); // on a phone the card can start under the tab bar
    const r = el.getBoundingClientRect();
    // 7.5 px past the edge on three sides (the ring reaches 8 px; the card's photo edge is 10 px away)
    return [[r.left - 7.5, r.top + r.height / 2], [r.right + 7.5, r.top + r.height / 2], [r.left + r.width / 2, r.bottom + 7.5]]
      .every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
  });
  expect(reach, 'the 44 px tap area').toBe(true);

  // the pencil opens the editor (not the profile), with the newest text from GitHub
  await press(info, own);
  await expect(editor(page)).toBeVisible();
  await expect(page.locator('.profile')).toBeHidden();
  await expect(editor(page).getByRole('heading', { name: 'Edit Sharan B' })).toBeVisible();
  await expect(editor(page).getByLabel('About')).toHaveValue('Working on triplet generation in photoexcited molecules.');
  await expect(editor(page).getByLabel('From')).toHaveValue('Kerala');
  // role, ID and dates are not here (C3)
  await expect(editor(page).getByLabel('Role')).toHaveCount(0);
  if (!phone && info.project.use.theme === 'dark') await axe(page, 'dialog.ed');

  await editor(page).getByLabel('About').fill('Working on triplet generation in photoexcited molecules.\n\nAlso building machine-learned potentials.');
  await editor(page).getByLabel('From').fill('Kerala, India');
  await press(info, editor(page).getByRole('button', { name: 'Add to my changes' }));
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText('Added to your changes. Press "Publish changes" when you are ready.');
  await expect(tray(page).getByRole('button', { name: 'Publish changes (2)' })).toBeVisible();
  expect(gh.read(SHARAN)).toBe(ORIGINAL[SHARAN].toString()); // nothing on GitHub yet
  // the toast sits above the tray, never on what the tray says
  const toastClear = () => page.evaluate(() => document.querySelector('.toast').getBoundingClientRect().bottom <= document.querySelector('.tray').getBoundingClientRect().top);
  await expect.poll(toastClear, { timeout: 2000 }).toBe(true);
  // scrolled to the very end, the footer is fully above the tray (the page leaves room for it)
  const footClear = () => page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    return document.querySelector('.footer, footer').getBoundingClientRect().bottom <= document.querySelector('.tray').getBoundingClientRect().top;
  });
  await expect.poll(footClear, { timeout: 2000 }).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));

  // the tray stays above the tab bar on phones
  if (phone) {
    const gap = await page.evaluate(() => document.querySelector('.tabbar').getBoundingClientRect().top - document.querySelector('.tray').getBoundingClientRect().bottom);
    expect(gap).toBeGreaterThan(0);
  }

  // the changes wait in this tab, through a reload (sessionStorage), and can be reviewed
  await page.reload({ waitUntil: 'load' });
  await expect(tray(page).getByRole('button', { name: 'Publish changes (2)' })).toBeVisible();
  await press(info, tray(page).getByRole('button', { name: '2 changes' }));
  await expect(tray(page).locator('.tray-li')).toHaveText(['Sharan B: From', 'Sharan B: About']);

  // going to another page of the site (the avatar, a link) keeps them and asks nothing ("Leave site?" would wrongly
  // say they may be lost); closing the tab or going to another website still asks first
  const asked = [];
  const onDialog = (d) => { asked.push(d.type()); d.dismiss().catch(() => {}); };
  page.on('dialog', onDialog);
  await press(info, page.locator('.who-btn'));
  await expect(page).toHaveURL(/\/profile\/$/);
  await expect(tray(page).getByRole('button', { name: 'Publish changes (2)' })).toBeVisible();
  await press(info, page.getByRole('link', { name: 'Open the People page' }));
  await expect(page).toHaveURL(/\/people\/$/);
  await expect(tray(page).getByRole('button', { name: 'Publish changes (2)' })).toBeVisible();
  expect(asked, 'no "Leave site?" inside the site').toEqual([]);
  page.off('dialog', onDialog);
  const wouldAsk = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(wouldAsk, 'closing the tab asks first').toBe(true);

  // Publish: one commit on GitHub with both changes, and the chip
  const before = gh.commitCount();
  await press(info, tray(page).getByRole('button', { name: 'Publish changes (2)' }));
  await expect(chip(page)).toHaveText('Publishing... live in about 2 minutes');
  await expect(tray(page)).toHaveCount(0);
  expect(gh.commitCount()).toBe(before + 1);
  const text = gh.read(SHARAN);
  expect(text).toContain('From: Kerala, India');
  expect(text).toContain('About: Working on triplet generation in photoexcited molecules.\n\nAlso building machine-learned potentials.');
  expect(text).toContain('ID: PHD25007'); // every other line as it was
  expect(gh.commit().message).toMatch(/^Website: Sharan B updated Sharan B \(From, About\)\n/);
  expect(sql("select status from public.publish_jobs")).toBe('building');

  // the page shows the new text at once (PUB-3): the profile window
  await press(info, page.locator(`[data-member="${SHARAN_CARD}"] .member-body`));
  await expect(page.locator('.profile .profile-about')).toContainText('Also building machine-learned potentials.');
  await page.keyboard.press('Escape');
  await expect(page.locator('.profile')).toBeHidden();

  // the website has been rebuilt: "Live"
  deployed();
  await expect(chip(page)).toHaveText('Live ✓', { timeout: 25_000 });

  // Recent changes on the Profile page
  await page.goto('profile/', { waitUntil: 'load' });
  const recent = page.locator('.acct-tile', { has: page.getByRole('heading', { name: 'Recent changes' }) });
  await expect(recent.locator('.acct-li').first()).toContainText('Sharan B updated Sharan B (From, About)');
  await expect(recent.locator('.chg-status').first()).toHaveText('Live');
  await expect(page.getByRole('button', { name: 'Edit my profile' })).toBeVisible();
});

test.describe('refusals', () => {
test.use({ expectedStatuses: [409, 502] });
test('a change made on GitHub in the meantime is never overwritten; a failed publish shows a red dot until seen', async ({ page }, info) => {
  test.skip(info.project.name !== 'computer-dark', 'one screen is enough for the failures');
  await signIn(page, info, PHD, 'people/');
  await press(info, page.locator(`[data-member="${SHARAN_CARD}"] .edit-pen`));
  await editor(page).getByLabel('About').fill('My new About text.');
  await press(info, editor(page).getByRole('button', { name: 'Add to my changes' }));
  await expect(tray(page).getByRole('button', { name: 'Publish changes (1)' })).toBeVisible();

  // someone edits the same text on GitHub before Publish (PUB-6)
  gh.edit({ [SHARAN]: ORIGINAL[SHARAN].toString().replace('About: Working', 'About: Now working') });
  const before = gh.commitCount();
  await press(info, tray(page).getByRole('button', { name: 'Publish changes (1)' }));
  await expect(tray(page).locator('.tray-msg')).toContainText('Someone changed Sharan B (About) on GitHub in the meantime');
  await expect(tray(page).getByRole('button', { name: /Publish changes/ })).toHaveCount(0); // the edit was taken out
  expect(gh.commitCount()).toBe(before);
  expect(gh.read(SHARAN)).toContain('About: Now working');

  // GitHub cannot be reached: nothing changes, the reason is shown, and the red dot appears (NOTE-4)
  await press(info, tray(page).getByRole('button', { name: 'OK' }));
  await expect(tray(page)).toHaveCount(0);
  await press(info, page.locator(`[data-member="${SHARAN_CARD}"] .edit-pen`));
  await expect(editor(page).getByLabel('About')).toHaveValue('Now working on triplet generation in photoexcited molecules.');
  await editor(page).getByLabel('From').fill('Kochi');
  await press(info, editor(page).getByRole('button', { name: 'Add to my changes' }));
  gh.hooks.failNext = (method, p) => method === 'POST' && p.endsWith('/git/trees');
  await press(info, tray(page).getByRole('button', { name: 'Publish changes (1)' }));
  await expect(tray(page).locator('.tray-msg')).toHaveText('GitHub could not be reached just now. Nothing was changed. Please try again in a few minutes.');
  await expect(tray(page).getByRole('button', { name: 'Publish changes (1)' })).toBeVisible(); // kept, to try again
  expect(gh.read(SHARAN)).not.toContain('Kochi');

  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('html.who-alert')).toBeAttached();
  await expect(page.locator('.who-btn')).toHaveAccessibleName('Your profile, 1 new item');
  const dot = await page.evaluate(() => getComputedStyle(document.querySelector('.who-slot'), '::after').backgroundColor);
  expect(dot).toBe('rgb(255, 77, 79)');

  // the Profile page shows it, and the dot goes
  await page.goto('profile/', { waitUntil: 'load' });
  const recent = page.locator('.acct-tile', { has: page.getByRole('heading', { name: 'Recent changes' }) });
  await expect(recent.locator('.acct-li.chg-new')).toContainText('GitHub could not be reached.');
  await expect(recent.locator('.chg-status').first()).toHaveText('Not published');
  await expect(page.locator('html.who-alert')).toHaveCount(0);
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('.acct-li').first()).toBeVisible();
  await expect(page.locator('html.who-alert')).toHaveCount(0);

  // trying again works (the tray kept the change)
  await expect(tray(page).getByRole('button', { name: 'Publish changes (1)' })).toBeVisible();
  await press(info, tray(page).getByRole('button', { name: 'Publish changes (1)' }));
  await expect(chip(page)).toHaveText('Publishing... live in about 2 minutes');
  expect(gh.read(SHARAN)).toContain('From: Kochi');
});
});

test('the Master edits the PI page and every card; the Submaster every card; a visitor never gets the editing code', async ({ page, browser, baseURL }, info) => {
  test.skip(info.project.name !== 'computer-light', 'one screen is enough for the roles');
  // a visitor: no pencils, and the editing code is never downloaded
  const visitor = await browser.newContext({ serviceWorkers: 'block' });
  const v = await visitor.newPage();
  const asked = [];
  v.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await v.goto(new URL('people/', baseURL).href, { waitUntil: 'load' });
  await v.waitForTimeout(1500);
  await expect(v.locator('.edit-pen')).toHaveCount(0);
  expect(asked.filter((p) => /account-/.test(p))).toEqual([]);
  await visitor.close();

  await signIn(page, info, MASTER, 'pi/');
  const bio = page.getByRole('button', { name: 'Change Biography' });
  await expect(bio).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit the PI details' })).toBeVisible();
  await press(info, bio);
  await expect(editor(page).getByRole('heading', { name: 'Edit the PI page' })).toBeVisible();
  await expect(editor(page).getByLabel('Bio')).toBeFocused();
  await expect(editor(page).getByLabel('Positions')).toHaveValue(/^December 2022 – present \| Associate Professor \| IISER Thiruvananthapuram\n/);
  await axe(page, 'dialog.ed');
  await editor(page).getByLabel('Bio').fill('A new biography.\n\nIts second paragraph.');
  await press(info, editor(page).getByRole('button', { name: 'Add to my changes' }));
  await press(info, tray(page).getByRole('button', { name: 'Publish changes (1)' }));
  await expect(chip(page)).toHaveText('Publishing... live in about 2 minutes');
  expect(gh.read('content/pi.txt')).toContain('Bio: A new biography.\n\nIts second paragraph.\n');
  expect(gh.read('content/pi.txt')).toContain('ORCID: 0000-0002-8252-9586');
  await expect(page.locator('[data-page="pi"] .prose')).toHaveText(/^A new biography\.\s*Its second paragraph\.$/);

  // every member's card has a pencil for the Master
  await page.goto('people/', { waitUntil: 'load' });
  const cards = await page.locator('[data-member]').count();
  await expect(page.locator('[data-member] .edit-pen')).toHaveCount(cards);
});

test('the Submaster: a pencil on every card, and another member\'s profile opens with their fields', async ({ page }, info) => {
  test.skip(info.project.name !== 'computer-dark', 'one screen is enough for the roles');
  await signIn(page, info, SUBMASTER, 'people/');
  const cards = await page.locator('[data-member]').count();
  await expect(page.locator('[data-member] .edit-pen')).toHaveCount(cards);
  // from the profile window: the pencil by the name closes the profile, then opens the editor
  await press(info, page.locator(`[data-member="${SHARAN_CARD}"]`));
  await expect(page.locator('.profile')).toBeVisible();
  await press(info, page.locator('.profile').getByRole('button', { name: "Edit Sharan B's profile" }));
  await expect(page.locator('.profile')).toBeHidden();
  await expect(editor(page).getByRole('heading', { name: 'Edit Sharan B' })).toBeVisible();
  // "Show ID" stays Sharan's own choice; "Now" and "Thesis" are for the Master and the Submaster
  await expect(editor(page).getByLabel('Show ID')).toHaveCount(0);
  await expect(editor(page).getByLabel('Thesis')).toBeVisible();
  // Escape closes it, and the keyboard goes back to the card
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
});

test('a new photo: prepared in the browser, sent, and published as the member\'s photo', async ({ page }, info) => {
  test.skip(!['phone-dark', 'computer-dark'].includes(info.project.name), 'a phone and a computer');
  await signIn(page, info, PHD);
  await page.goto('profile/', { waitUntil: 'load' });
  await press(info, page.getByRole('button', { name: 'Edit my profile' }));
  await expect(editor(page).getByRole('heading', { name: 'Edit Sharan B' })).toBeVisible();

  // a large PNG, as a phone camera roll might give (made here)
  const sharp = (await import('sharp')).default;
  const png = await sharp({ create: { width: 2400, height: 3000, channels: 3, background: { r: 40, g: 90, b: 160 } } }).png().toBuffer();
  await editor(page).locator('#ed-photo').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: png });
  await expect(editor(page).locator('.ed-photo-note')).toHaveText(/^New photo ready: 1600 by 2000 pixels, \d+ kB\./);
  await expect(editor(page).locator('canvas.ed-photo-canvas')).toBeVisible();
  await press(info, editor(page).getByRole('button', { name: 'Add to my changes' }));
  await expect(tray(page).getByRole('button', { name: 'Publish changes (1)' })).toBeVisible();
  await press(info, tray(page).getByRole('button', { name: 'Publish changes (1)' }));
  await expect(chip(page)).toHaveText('Publishing... live in about 2 minutes');
  const jpg = gh.bytes(SHARAN_PHOTO);
  expect(jpg.subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(jpg.equals(ORIGINAL[SHARAN_PHOTO])).toBe(false);
  const meta = await sharp(jpg).metadata();
  expect([meta.width, meta.height]).toEqual([1600, 2000]);
  expect(meta.exif).toBeUndefined();
  expect(gh.commit().message).toMatch(/^Website: Sharan B updated Sharan B \(Photo\)\n/);
});
