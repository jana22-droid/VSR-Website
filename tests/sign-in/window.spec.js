// The sign-in window and the top bar (build context D1, C4), on a computer and a phone, dark and light: how it opens
// and closes, wrong answers, the code, the avatar taking the place of "Log in" without moving anything, the next visit,
// keyboard-only use and accessibility (axe).
import { test, expect, MASTER, PHD, freshAccount, codeFor, openSignIn, enterCode, settled, isPhone, press, axe } from './local.js';

const account = (info) => (isPhone(info) ? PHD : MASTER);

test('the window opens from "Log in"; Escape and the Back button close it and stay on the page', async ({ page }, info) => {
  await page.goto('./', { waitUntil: 'load' });
  const url = page.url();
  const history0 = await page.evaluate(() => history.length);
  const login = page.locator('[data-login]');
  await expect(login).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(page.getByRole('button', { name: 'Log in', exact: true })).toHaveCount(1);

  await press(info, login);
  await page.locator('dialog.auth[open]').waitFor();
  if (!isPhone(info)) {
    const grew = await page.evaluate(() => document.querySelector('.auth-panel').getAnimations()
      .some((a) => String(a.effect?.getKeyframes?.()[0]?.transform || '').includes('scale')));
    expect(grew, 'it grows out of the "Log in" button, like the site\'s panels').toBe(true);
  }
  await expect(page.locator('dialog.auth input[type=email]')).toBeFocused();
  await settled(page);
  if (isPhone(info)) {
    const sheet = await page.locator('.auth-panel').boundingBox();
    expect(sheet.y + sheet.height, 'on phones it is a sheet at the bottom').toBeGreaterThan(page.viewportSize().height - 24);
  }
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'the page behind stays still').toBe('hidden');
  await axe(page, 'dialog.auth');

  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.auth[open]')).toHaveCount(0);
  expect(page.url()).toBe(url);
  expect(await page.evaluate(() => history.length), 'Escape used up the history entry the window added').toBe(history0 + 1);
  await expect(login, 'the keyboard is back on "Log in"').toBeFocused();

  await openSignIn(page, info);
  await page.locator('dialog.auth input[type=email]').fill('someone@example.com');
  await page.waitForTimeout(500);
  await page.goBack();
  await expect(page.locator('dialog.auth[open]')).toHaveCount(0);
  expect(page.url(), 'Back closed the window and stayed on the page').toBe(url);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden');
  expect(await page.locator('dialog.auth .auth-body').evaluate((b) => b.childElementCount), 'nothing typed stays in the page').toBe(0);
});

test('a wrong password, a wrong code, then the right code: the avatar takes the place of "Log in"', async ({ page }, info) => {
  const who = account(info);
  const pw = await freshAccount(who);
  await page.goto('./', { waitUntil: 'load' });
  const bar = await page.locator('.top-actions').boundingBox();
  const loginBox = await page.locator('[data-login]').boundingBox();

  await openSignIn(page, info);
  await page.locator('dialog.auth input[type=email]').fill(who.email.replace(/^t/, 'T'));
  await page.locator('dialog.auth input[type=password]').fill('Wrong-password-12');
  await press(info, page.locator('dialog.auth [data-go]'));
  await expect(page.locator('dialog.auth .auth-msg')).toHaveText(/not right/i);
  await expect(page.locator('dialog.auth input[type=password]'), 'the password is selected to type again').toBeFocused();

  await page.locator('dialog.auth input[type=password]').fill(pw);
  await press(info, page.locator('dialog.auth [data-go]'));
  await expect(page.locator('dialog.auth .code-row')).toBeVisible();
  await expect(page.locator('dialog.auth .code-box').first()).toBeFocused();
  await expect(page.locator('dialog.auth .auth-lead'), 'the code step names the masked address').toHaveText(/t•+@example\.com/);
  await expect(page.locator('dialog.auth .code-box')).toHaveCount(6);
  await axe(page, 'dialog.auth');

  const code = await codeFor(who.email);
  const wrong = code === '000000' ? '111111' : '000000';
  await page.keyboard.type(wrong);
  await expect(page.locator('dialog.auth .auth-msg')).toHaveText(/4 tries left/);
  // the boxes were emptied and the first is focused again: typing the 6 digits sends them
  await page.keyboard.type(code);
  await expect(page.locator('html.who')).toBeAttached();
  await expect(page.locator('dialog.auth[open]')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText(/Signed in as/);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('vsr-who')));
  expect(saved.i).toMatch(/^\p{L}{1,3}$/u);
  expect(saved.r).toBe(who.role);
  const after = await page.locator('.top-actions').boundingBox();
  const avatar = await page.locator('.who-btn').boundingBox();
  // the right end of the top bar stays put; on computers the one new thing is the status switch (Stage 5, PRES-1: left
  // of the theme button, so the buttons left of the avatar make room for it once, as the window closes)
  const sw = await page.locator('.status-btn').boundingBox();
  const gap = await page.locator('.top-actions').evaluate((el) => parseFloat(getComputedStyle(el).columnGap) || 0);
  expect(Math.abs(after.x + after.width - (bar.x + bar.width)), 'the right end of the top bar did not move').toBeLessThan(1);
  expect(Math.abs(after.width - bar.width - (sw ? sw.width + gap : 0)), 'the only change in the top bar is the status switch').toBeLessThan(1);
  if (isPhone(info)) expect(sw, 'phones: the switch is in the More sheet, the top bar is unchanged').toBeNull();
  expect(Math.abs(avatar.x + avatar.width - (loginBox.x + loginBox.width)), 'the avatar ends where "Log in" ended').toBeLessThan(1);
  if (isPhone(info)) expect(Math.round(avatar.width), 'phones: the same 42 px round place').toBe(42);

  // the next visit: the avatar is there before the first frame, and nothing moves
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__whoAtStart), 'avatar set before the page shows').toBe(true);
  expect(await page.evaluate(() => window.__cls), 'layout shift (budget 0.02)').toBeLessThanOrEqual(0.02);
  if (isPhone(info)) {
    await page.locator('[data-open-sheet]').tap();
    await expect(page.locator('.sheet-profile'), '"More" lists Profile when signed in').toBeVisible();
  } else {
    await expect(page.locator('.nav-profile'), 'the menu shows Profile when signed in').toBeVisible();
  }
});

test('keyboard only: Tab to "Log in", sign in with the code, all without a mouse', async ({ page }, info) => {
  test.skip(isPhone(info), 'phones have no keyboard');
  const who = account(info);
  const pw = await freshAccount(who);
  await page.goto('./', { waitUntil: 'load' });
  const login = page.locator('[data-login]');
  let reached = false;
  for (let i = 0; i < 40 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await login.evaluate((el) => el === document.activeElement);
  }
  expect(reached, '"Log in" can be reached with Tab').toBe(true);
  expect(await login.evaluate((el) => getComputedStyle(el).outlineStyle !== 'none' || getComputedStyle(el).boxShadow !== 'none'), 'and shows where the keyboard is').toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog.auth input[type=email]')).toBeFocused();
  // while the window is open, Tab never reaches the page behind it
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => { const a = document.activeElement; return !a || a === document.body || !!a.closest('dialog.auth'); }), 'Tab stays in the window').toBe(true);
  }
  await page.locator('dialog.auth input[type=email]').focus();
  await page.keyboard.type(who.email);
  await page.keyboard.press('Tab');
  await expect(page.locator('dialog.auth input[type=password]')).toBeFocused();
  await page.keyboard.type(pw);
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog.auth .code-row')).toBeVisible();
  await enterCode(page, who);
  await expect(page.locator('.who-btn'), 'the keyboard lands on the avatar that took the place of "Log in"').toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page, 'Enter on the avatar opens the Profile page').toHaveURL(/\/profile\/$/);
});
