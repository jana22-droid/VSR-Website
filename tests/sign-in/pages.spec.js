// The pages of signing in (build context C4, D2): Profile with "Account & security", changing the password, signing
// out, "Forgot password?" with its email and the reset page, and what visitors who never sign in get (D15).
import { test, expect, MASTER, PHD, PHD2, freshAccount, strongPassword, findMail, clearMail, signInWithPassword, enterCode, openSignIn, isPhone, press, axe } from './local.js';

const account = (info) => (isPhone(info) ? PHD : MASTER);

test('Profile: the trusted browser, a new password with its code, then signing out', async ({ page }, info) => {
  const who = account(info);
  const pw = await freshAccount(who);
  const NEW_PASSWORD = strongPassword();
  await page.goto('./', { waitUntil: 'load' });
  expect(await signInWithPassword(page, info, who, pw)).toMatch(/^code: /);
  await enterCode(page, who);

  await press(info, page.locator('.who-btn'));
  await expect(page).toHaveURL(/\/profile\/$/);
  await expect(page.locator('[data-acct-title]')).toHaveText(/^Welcome back/);
  await expect(page.locator('[data-acct-sub]')).toHaveText(/this browser is trusted until (Mon|Tue|Wed|Thu|Fri|Sat|Sun) night$/);
  await expect(page.locator('#account .acct-li')).toHaveCount(1); // the trusted browsers (Recent changes has rows too)
  await expect(page.locator('#account .acct-li')).toContainText('This browser');
  if (!isPhone(info)) await expect(page.locator('.nav-profile.is-active'), 'the menu marks Profile').toHaveCount(1);
  await axe(page, 'main');

  // the new password's rules while typing
  await press(info, page.getByRole('button', { name: 'Change password' }));
  await expect(page.locator('.acct-panel input[autocomplete=current-password]')).toBeFocused();
  await page.locator('.acct-panel input[autocomplete=current-password]').fill(pw);
  const [fresh, again] = await page.locator('.acct-panel input[autocomplete=new-password]').all();
  await fresh.fill('sunshine2024!!');
  await expect(page.locator('.pw-problem')).toHaveText(/well-known/);
  await fresh.fill(NEW_PASSWORD);
  await expect(page.locator('.pw-rules li.is-ok')).toHaveCount(3);
  await expect(page.locator('.pw-meter')).toHaveAttribute('data-level', '4');
  await again.fill(`${NEW_PASSWORD}x`);
  await press(info, page.locator('.acct-panel [data-go]'));
  await expect(page.locator('.acct-panel .auth-msg')).toHaveText(/not the same/);
  await axe(page, 'main');
  await again.fill(NEW_PASSWORD);
  await clearMail(who.email);
  await press(info, page.locator('.acct-panel [data-go]'));
  // the change is confirmed with an email code; the window says why
  await expect(page.locator('dialog.auth .code-row')).toBeVisible();
  await expect(page.locator('dialog.auth .auth-body')).toContainText('Your password was just changed');
  await enterCode(page, who);
  await expect(page.locator('.toast')).toHaveText(/Password changed/);
  await expect(page.locator('[data-acct-title]')).toHaveText(/^Welcome back/);
  expect(await findMail(who.email, /password was changed/), 'the "password was changed" email').toBeTruthy();

  // signing out: the avatar turns back into "Log in", nothing stays in the browser, the keyboard is not lost
  await press(info, page.getByRole('button', { name: 'Sign out', exact: true }));
  await expect(page.locator('html.who')).toHaveCount(0);
  await expect(page.locator('[data-acct-body]')).toContainText('Sign in to see your profile');
  expect(await page.evaluate(() => localStorage.getItem('vsr-who'))).toBeNull();
  await expect(page.locator('[data-acct-title]'), 'the keyboard moved to the page title').toBeFocused();
  // and the new password works (this browser is still trusted: no code)
  expect(await signInWithPassword(page, info, who, NEW_PASSWORD)).toBe('ok');
});

test('"Forgot password?": the email, the reset page, and the same link a second time', async ({ page }, info) => {
  const who = PHD2;
  await freshAccount(who);
  const NEW_PASSWORD = strongPassword();
  await page.goto('./', { waitUntil: 'load' });
  await openSignIn(page, info);
  await press(info, page.getByRole('button', { name: 'Forgot password?' }));
  await page.locator('dialog.auth input[type=email]').fill(who.email);
  await axe(page, 'dialog.auth');
  await press(info, page.locator('dialog.auth [data-go]'));
  await expect(page.getByText('If this email belongs to a lab login')).toBeVisible();
  const mail = await findMail(who.email, /new password/i);
  const href = (mail?.HTML || '').match(/href="([^"]*account\/reset\/#token_hash=[^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  expect(href, 'the email links to the site\'s own reset page, the key after #').toBeTruthy();
  expect(mail.Text, 'a plain-text copy too').toContain('/account/reset/#token_hash=');
  await press(info, page.getByRole('button', { name: 'Close' }));
  await expect(page.locator('dialog.auth[open]')).toHaveCount(0);

  const link = new URL(href);
  const local = new URL(`${link.pathname}${link.hash}`, page.url()).href;
  await page.goto(local, { waitUntil: 'load' });
  await expect(page.locator('.pw-fields')).toBeVisible();
  expect(page.url(), 'the one-time key left the address bar at once').not.toMatch(/#|token/);
  const [n1, n2] = await page.locator('input[autocomplete=new-password]').all();
  await n1.fill(NEW_PASSWORD);
  await n2.fill(`${NEW_PASSWORD}x`);
  await press(info, page.getByRole('button', { name: 'Save the new password' }));
  await expect(page.locator('.auth-msg')).toHaveText(/not the same/);
  await axe(page, 'main');
  await n2.fill(NEW_PASSWORD);
  await press(info, page.getByRole('button', { name: 'Save the new password' }));
  await expect(page.getByText('Your password is changed')).toBeVisible();
  await expect(page.locator('html.who'), 'the reset does not sign anyone in').toHaveCount(0);

  // the same link again: used up
  await page.goto('about:blank');
  await page.goto(local, { waitUntil: 'load' });
  await expect(page.locator('.pw-fields')).toBeVisible();
  const [a1, a2] = await page.locator('input[autocomplete=new-password]').all();
  const another = strongPassword();
  await a1.fill(another);
  await a2.fill(another);
  await press(info, page.getByRole('button', { name: 'Save the new password' }));
  await expect(page.getByRole('heading', { name: 'This link has expired' })).toBeVisible();

  // the new password signs in (a new browser for this login: with a code)
  await page.goto('./', { waitUntil: 'load' });
  expect(await signInWithPassword(page, info, who, NEW_PASSWORD)).toMatch(/^code: /);
});

test('a set-password link that is cut short says so, and how to get a new one', async ({ page }) => {
  await page.goto('account/welcome/#token_hash=short&type=invite', { waitUntil: 'load' });
  await expect(page.getByText('This link is not complete')).toBeVisible();
  expect(page.url()).not.toContain('#');
  await axe(page, 'main');
});

test('visitors who never sign in: nothing new is fetched (but the status dots), nothing moves', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => asked.push(new URL(r.url())));
  for (const path of ['./', 'people/']) {
    await page.goto(path, { waitUntil: 'load' });
    await page.waitForTimeout(2000);
    expect(await page.evaluate(() => window.__cls), `${path}: layout shift (budget 0.02)`).toBeLessThanOrEqual(0.02);
  }
  // the status dots (status.spec.js) are the one thing visitors ask the gatekeeper for
  const extra = asked.filter((u) => (u.pathname.startsWith('/api/') && u.pathname !== '/api/public/presence') || /account|avatars/.test(u.pathname) || u.hostname === 'challenges.cloudflare.com');
  expect(extra.map((u) => u.href), 'no sign-in request for visitors').toEqual([]);
  await expect(page.locator('[data-login]')).toBeVisible();
  await expect(page.locator('html.who')).toHaveCount(0);
});
