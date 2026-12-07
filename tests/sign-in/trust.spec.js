// The email check every 3 days (build context C5, TFA-1 and TFA-2), in a real browser through the real sign-in window:
// a code on a new browser, none on day 2 and day 3, a code again on day 4 (also for a session left open), and a code
// on the 6th sign-in of a day even on a trusted browser. The calendar moves with the simulated clock (local.js).
import { test, expect, MASTER, PHD, freshAccount, daysPass, trustOf, clearMail, subjects, signInWithPassword, enterCode, signOut, isPhone, press, axe } from './local.js';

// the computers sign in as the Master, the phones as a PhD: every role gets the same rules
const account = (info) => (isPhone(info) ? PHD : MASTER);
const indiaDate = (plusDays) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(Date.now() + plusDays * 864e5);

test('a code on a new browser; no code on day 2 and day 3; a code again on day 4', async ({ page, net }, info) => {
  const who = account(info);
  const pw = await freshAccount(who);
  await page.goto('./', { waitUntil: 'load' });

  // day 1: this browser is new for the login
  const first = await signInWithPassword(page, info, who, pw);
  expect(first).toMatch(/^code: /);
  expect(first).toContain('This browser is new for your login');
  await axe(page, 'dialog.auth');
  await enterCode(page, who);
  expect(trustOf(who), 'trusted until 00:00 India time at the start of the 4th day').toEqual([
    { verified: indiaDate(0), until: `${indiaDate(3)} 00:00`, revoked: false },
  ]);
  await signOut(page);

  // day 2 and day 3: the password is enough, and no email is sent
  for (const day of [2, 3]) {
    daysPass(who, 1);
    net.fresh();
    await clearMail(who.email);
    expect(await signInWithPassword(page, info, who, pw), `day ${day}: no code`).toBe('ok');
    expect(await subjects(who.email), `day ${day}: no email`).toEqual([]);
    await signOut(page);
  }

  // day 4: a code again
  daysPass(who, 1);
  net.fresh();
  const fourth = await signInWithPassword(page, info, who, pw);
  expect(fourth, 'day 4: a code').toMatch(/^code: /);
  expect(fourth).toContain('It is time for the email check on this browser again');
  await enterCode(page, who);
  expect(trustOf(who)[0].until, 'trusted for 3 more days from today').toBe(`${indiaDate(3)} 00:00`);
});

test('a session left open asks on day 4 for the code, not the password', async ({ page, net }, info) => {
  const who = account(info);
  const pw = await freshAccount(who);
  await page.goto('./', { waitUntil: 'load' });
  expect(await signInWithPassword(page, info, who, pw)).toMatch(/^code: /);
  await enterCode(page, who);

  daysPass(who, 3);
  net.fresh();
  await page.goto('profile/', { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'Confirm it is you' })).toBeVisible();
  await clearMail(who.email);
  await press(info, page.getByRole('button', { name: 'Email me a code' }));
  await expect(page.locator('dialog.auth .code-row')).toBeVisible();
  await expect(page.locator('dialog.auth input[type=password]'), 'no password asked').toHaveCount(0);
  await enterCode(page, who);
  await expect(page.locator('[data-acct-title]')).toHaveText(/^Welcome back/);
  await expect(page.locator('#account .acct-li')).toHaveCount(1); // the trusted browsers
});

test('the 6th sign-in of a day asks for a code, even on a trusted browser', async ({ page, net }, info) => {
  const who = account(info);
  const pw = await freshAccount(who);
  await page.goto('./', { waitUntil: 'load' });
  // 1st sign-in today: new browser, so a code
  expect(await signInWithPassword(page, info, who, pw)).toMatch(/^code: /);
  await enterCode(page, who);
  await signOut(page);
  // 2nd to 5th: trusted, no code
  for (let n = 2; n <= 5; n++) {
    net.fresh();
    expect(await signInWithPassword(page, info, who, pw), `sign-in ${n} today: no code`).toBe('ok');
    await signOut(page);
  }
  // 6th: a code, and the window says why
  net.fresh();
  await clearMail(who.email);
  const sixth = await signInWithPassword(page, info, who, pw);
  expect(sixth, '6th sign-in today: a code').toMatch(/^code: /);
  expect(sixth).toContain('This is your 6th sign-in today');
  await enterCode(page, who);
  // the 6th sign-in moved nothing about the browser's trust
  expect(trustOf(who)).toEqual([{ verified: indiaDate(0), until: `${indiaDate(3)} 00:00`, revoked: false }]);
});
