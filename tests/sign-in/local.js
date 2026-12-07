// Helpers for the sign-in tests (build context D16): the local Supabase on this computer (or the test machine), its
// test accounts and its mail catcher (Mailpit), and a browser set up like a visitor's.
//
// These tests change the local test accounts' passwords and clear their sign-in records, so they refuse to run
// against anything that is not on this computer. They never print a password, a code, a token or a cookie's value.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

/** The running local Supabase: its addresses and keys, read from `supabase status` (never printed). */
function stack() {
  let out;
  try {
    out = execFileSync(path.join(ROOT, 'tools/supabase/node_modules/.bin/supabase'), ['status', '-o', 'env'],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    throw new Error('The local database is not running. Start it with: npm run auth:start (docs/SIGN-IN.md, "Tests")');
  }
  const st = Object.fromEntries(out.split('\n').map((l) => l.match(/^([A-Z_]+)="(.*)"$/)).filter(Boolean).map((m) => [m[1], m[2]]));
  const mail = st.MAILPIT_URL || st.INBUCKET_URL;
  if (!LOCAL.test(st.API_URL || '') || !LOCAL.test(mail || '') || !st.SECRET_KEY) {
    throw new Error('These tests only run against the local database on this computer.');
  }
  return { api: st.API_URL, mail, secret: st.SECRET_KEY };
}
const ST = stack();
const PROJECT = (fs.readFileSync(path.join(ROOT, 'supabase/config.toml'), 'utf8').match(/^project_id\s*=\s*"([^"]+)"/m) || [])[1];

// the seeded test accounts (supabase/seed.sql)
export const MASTER = { id: 'a0000000-0000-4000-8000-000000000001', email: 'test-master@example.com', role: 'master' };
export const SUBMASTER = { id: 'a0000000-0000-4000-8000-000000000002', email: 'test-submaster@example.com', role: 'submaster' };
export const PHD = { id: 'a0000000-0000-4000-8000-000000000003', email: 'test-phd-1@example.com', role: 'phd' };
export const PHD2 = { id: 'a0000000-0000-4000-8000-000000000004', email: 'test-phd-2@example.com', role: 'phd' };

/** A fresh strong password for a test account, made new for every test. */
export const strongPassword = () => `Vsr-${crypto.randomBytes(12).toString('base64url')}-9`;

/** Runs SQL in the local database as its owner (test set-up only: moving the clock, clearing records). */
export function sql(text) {
  return execFileSync('docker', ['exec', '-i', `supabase_db_${PROJECT}`, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A'],
    { input: text, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
const uuid = (id) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('not a user id');
  return `'${id}'::uuid`;
};

/** A clean start for one account: a new password, no trusted browsers, codes, sign-ins or pauses. */
export async function freshAccount(who) {
  sql(`delete from private.trusted_devices where user_id = ${uuid(who.id)};
       delete from private.verified_sessions where user_id = ${uuid(who.id)};
       delete from private.second_factor_codes where user_id = ${uuid(who.id)};
       delete from private.sign_in_events;
       delete from private.sign_in_guard;`);
  const password = strongPassword();
  const r = await fetch(`${ST.api}/auth/v1/admin/users/${who.id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', apikey: ST.secret, authorization: `Bearer ${ST.secret}` },
    body: JSON.stringify({ password }),
  });
  if (!r.ok) throw new Error(`could not set the test password (${r.status})`);
  await clearMail(who.email);
  return password;
}

/**
 * The simulated clock (D16): moves everything this account's trust depends on back by `days` days, which is the same,
 * for the gatekeeper and the database, as the calendar moving forward by `days`. India time has no summer time, so a
 * day is always 24 hours. Sign-ins move too, so they count for the day they now fall on.
 */
export function daysPass(who, days) {
  if (!Number.isInteger(days) || days < 1 || days > 30) throw new Error('days: 1 to 30');
  const back = `interval '${days} days'`;
  sql(`update private.trusted_devices set verified_at = verified_at - ${back}, trusted_until = trusted_until - ${back},
         last_seen = last_seen - ${back} where user_id = ${uuid(who.id)};
       update private.verified_sessions set until = until - ${back} where user_id = ${uuid(who.id)};
       update private.sign_in_events set at = at - ${back} where user_id = ${uuid(who.id)};`);
}

/** The trusted browsers of an account, as the database has them (no ids or hashes). */
export function trustOf(who) {
  const rows = sql(`select to_char(trusted_until at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || '|' ||
      to_char(verified_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') || '|' || revoked
    from private.trusted_devices where user_id = ${uuid(who.id)} order by id;`);
  return rows ? rows.split('\n').map((l) => { const [until, verified, revoked] = l.split('|'); return { until, verified, revoked: revoked === 't' }; }) : [];
}

// ---- the mail catcher -------------------------------------------------------------------------------------------------
async function messages() {
  const r = await fetch(`${ST.mail}/api/v1/messages?limit=200`);
  return (await r.json()).messages || [];
}
/** Deletes the emails to one address (or all of them). */
export async function clearMail(to) {
  const ids = (await messages()).filter((m) => !to || m.To?.some((t) => t.Address === to)).map((m) => m.ID);
  if (ids.length) await fetch(`${ST.mail}/api/v1/messages`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ IDs: ids }) });
}
/** The newest email to `to` whose subject matches, waiting up to 10 s for it. */
export async function findMail(to, subject) {
  for (let i = 0; i < 40; i++) {
    const m = (await messages()).find((x) => x.To?.some((t) => t.Address === to) && subject.test(x.Subject));
    if (m) return (await fetch(`${ST.mail}/api/v1/message/${m.ID}`)).json();
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}
/** The subjects of every email to `to`. */
export async function subjects(to) {
  return (await messages()).filter((m) => m.To?.some((t) => t.Address === to)).map((m) => m.Subject);
}
/** The 6-digit code from the newest sign-in code email to `to`. */
export async function codeFor(to) {
  const m = await findMail(to, /sign-in code/);
  const code = m?.Text?.match(/code is (\d{3}) (\d{3})/)?.slice(1).join('');
  if (!code) throw new Error('no sign-in code arrived');
  return code;
}

// ---- the browser ---------------------------------------------------------------------------------------------------------
// Cloudflare's bot check (Turnstile) cannot be reached from some computers (this container, for example). Then a
// stand-in answers with the same calls; on the test machine (CI) the real one runs with Cloudflare's test keys
// (TURNSTILE=real), which shows whether it works with the site's strict page policy and Trusted Types.
const TURNSTILE_STUB = `window.turnstile=(()=>{let n=0;const w={};const give=(id)=>setTimeout(()=>{const o=w[id];if(o)o.callback('XXXX.DUMMY.TOKEN.XXXX');},150);
return{render(el,o){const id='t'+(++n);w[id]=o;give(id);return id;},reset(id){give(id);},remove(id){delete w[id];}};})();`;
export const realTurnstile = process.env.TURNSTILE === 'real';
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
const SANDBOX_NOTE = /^Blocked script execution in 'about:blank' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/;

let ipSeq = 0;
const RUN = crypto.randomInt(1, 255);
/** A network address of its own for each test, so Cloudflare's limit per address (10 a minute) never mixes tests. */
export const newAddress = () => { ipSeq += 1; return `10.${RUN}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`; };

/**
 * The test fixture: `page` is a visitor's page with the theme of the project, its own network address, the stand-in
 * bot check if needed, and watchers for console errors, page-policy violations and layout shifts. Every test fails if
 * the page logged an error or the page policy blocked anything.
 */
export const test = base.extend({
  // the visitor's network address; net.fresh() moves to a new one (as a phone does between Wi-Fi and mobile data)
  net: async ({}, use) => { await use({ ip: newAddress(), fresh() { this.ip = newAddress(); } }); },
  context: async ({ context, baseURL, net }, use, info) => {
    const theme = info.project.use.theme || 'dark';
    const site = new URL(baseURL).origin;
    // the local copy of the gatekeeper takes the visitor's address from this header; on Cloudflare only Cloudflare sets it
    await context.route(`${site}/api/**`, (r) => r.continue({ headers: { ...r.request().headers(), 'cf-connecting-ip': net.ip } }));
    if (!realTurnstile) {
      await context.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: TURNSTILE_STUB }));
    }
    await context.addInitScript((t) => {
      try { localStorage.setItem('vsr-theme', t); } catch { /* private mode */ }
      window.__csp = []; window.__cls = 0; window.__whoAtStart = null;
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.effectiveDirective} ${e.blockedURI}`));
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
      // whether the avatar is showing as the page is first parsed (before any module script or network answer)
      document.addEventListener('readystatechange', () => { if (window.__whoAtStart === null) window.__whoAtStart = document.documentElement.classList.contains('who'); });
    }, theme);
    await use(context);
  },
  // answers a test causes on purpose (a publish refused with 409 or 502): the browser notes them as errors too
  expectedStatuses: [[], { option: true }],
  page: async ({ page, expectedStatuses }, use) => {
    const errors = [];
    // the browser notes every 401 or 400 answer as "Failed to load resource": expected for signed-out and wrong answers
    const expected = new RegExp(`^Failed to load resource: the server responded with a status of (${[401, 400, ...expectedStatuses].join('|')}) `);
    page.on('console', (m) => { if (m.type() === 'error' && !expected.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    // every frame the page ever had, with its parent and the addresses it showed
    const parentOf = new Map();
    const urlsOf = new Map();
    page.on('frameattached', (f) => { parentOf.set(f, f.parentFrame()); urlsOf.set(f, new Set([f.url()])); });
    page.on('framenavigated', (f) => { if (!urlsOf.has(f)) urlsOf.set(f, new Set()); urlsOf.get(f).add(f.url()); });
    await use(page);
    // The real bot check tests the browser inside its own frame with sandboxed blank frames, and Chrome notes each one
    // as "Blocked script execution in 'about:blank'…". That note is accepted only from Cloudflare: when the real bot
    // check ran and every frame the page had was Cloudflare's frame or inside it (the site itself makes no frames).
    const cloudflare = (f) => {
      for (let x = f; x; x = parentOf.get(x)) if ([...(urlsOf.get(x) || [])].some((u) => u.startsWith(`${TURNSTILE_ORIGIN}/`))) return true;
      return false;
    };
    const otherFrames = [...parentOf.keys()].filter((f) => !cloudflare(f)).map((f) => [...(urlsOf.get(f) || [])].join(' > ') || '(no address)');
    const cloudflareNote = (t) => realTurnstile && !otherFrames.length && SANDBOX_NOTE.test(t);
    expect(errors.filter((t) => !cloudflareNote(t)), `no console errors${otherFrames.length ? ` (frames not from Cloudflare: ${otherFrames.join(', ')})` : ''}`).toEqual([]);
    if (!page.isClosed() && page.url().startsWith('http')) {
      expect(await page.evaluate(() => window.__csp || []), 'nothing blocked by the page policy').toEqual([]);
    }
  },
});
export { expect };

export const isPhone = (info) => !!info.project.use.isMobile;
export const press = (info, locator) => (isPhone(info) ? locator.tap() : locator.click());

/** Opens the sign-in window from the top bar's "Log in". */
export async function openSignIn(page, info) {
  const login = page.locator('[data-login]');
  await expect(login).toBeVisible();
  await press(info, login);
  await expect(page.locator('dialog.auth[open] input[type=email]')).toBeFocused();
  await settled(page);
}

/** Waits until the window's opening (or closing) motion has finished. */
export async function settled(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('dialog.auth')]
    .every((d) => d.getAnimations({ subtree: true }).every((a) => a.playState !== 'running')));
}

/**
 * Signs in through the window with email and password. Returns 'ok' when the avatar appears without a code, or the
 * reason line of the code step ('code: <text>').
 */
export async function signInWithPassword(page, info, who, password) {
  await openSignIn(page, info);
  await page.locator('dialog.auth input[type=email]').fill(who.email);
  await page.locator('dialog.auth input[type=password]').fill(password);
  await clearMail(who.email); // so the code read later is the one this sign-in sends
  await press(info, page.locator('dialog.auth [data-go]'));
  const codeStep = page.locator('dialog.auth .code-row');
  const avatar = page.locator('html.who');
  await expect(codeStep.or(avatar).first()).toBeAttached({ timeout: 15_000 });
  if (await codeStep.count()) return `code: ${(await page.locator('dialog.auth .auth-body').textContent()).replace(/\s+/g, ' ')}`;
  await expect(page.locator('dialog.auth[open]')).toHaveCount(0);
  return 'ok';
}

/** Types the emailed code into the code step and waits for the avatar. */
export async function enterCode(page, who) {
  const code = await codeFor(who.email);
  await expect(page.locator('dialog.auth .code-box').first()).toBeFocused();
  await page.keyboard.type(code);
  await expect(page.locator('html.who')).toBeAttached({ timeout: 15_000 });
  await expect(page.locator('dialog.auth[open]')).toHaveCount(0);
}

/** Signs out through the gatekeeper, as the Profile page's button does, and comes back to the home page. */
export async function signOut(page) {
  const status = await page.evaluate(async () => (await fetch('/api/auth/sign-out', {
    method: 'POST', headers: { 'X-VSR': '1', 'content-type': 'application/json' }, body: '{}', credentials: 'same-origin',
  })).status);
  expect(status).toBe(200);
  await page.evaluate(() => localStorage.removeItem('vsr-who'));
  await page.goto('./', { waitUntil: 'load' });
  await expect(page.locator('html.who')).toHaveCount(0);
}

/** axe accessibility check (WCAG 2.1 A and AA) of the part of the page given, or the whole page. */
export async function axe(page, include) {
  const b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (include) b.include(include);
  const { violations } = await b.analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), 'axe: no accessibility problems').toEqual([]);
}
