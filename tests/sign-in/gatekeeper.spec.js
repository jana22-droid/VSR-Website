// The gatekeeper's sign-in addresses (build context C4, C5, SES-1 to SES-6), asked directly like a browser would, against
// the local Supabase: sealed cookies, forged requests, the email code, step-up, a new password, the limits, "Forgot
// password?" and "Sign out everywhere". Runs once (on the computer-dark project): it has no screen to look at.
import { test, expect, MASTER, PHD, PHD2, freshAccount, strongPassword, codeFor, clearMail, subjects, findMail, newAddress } from './local.js';

// Cloudflare's test bot-check token: the local database does not check it; on the test machine (CI) Supabase checks it
// with Cloudflare's always-passing test secret
const CAPTCHA = 'XXXX.DUMMY.TOKEN.XXXX';
// A whole token: "eyJ", then three parts joined by dots. The sealed cookie is random-looking letters with no dots, so
// "eyJ" alone appears in it by chance about once in 200 sign-ins: the test looks for a whole token instead.
const TOKEN = /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/;
/** True when a token, a token's field name or an email address can be read from a cookie value or its bytes. */
function readable(value) {
  const bytes = Buffer.from(value, 'base64url').toString('latin1');
  return TOKEN.test(value) || TOKEN.test(bytes) || /"(at|rt|em|access_token|refresh_token)"|@example\.com/.test(bytes);
}
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

/** A browser reduced to its cookie jar and network address. */
function browser(site) {
  const jar = {};
  const b = {
    jar,
    ip: newAddress(),
    async ask(path, body, { method, headers = {} } = {}) {
      const m = method || (body === undefined ? 'GET' : 'POST');
      const h = { 'cf-connecting-ip': b.ip, 'x-vsr': '1', 'sec-fetch-site': 'same-origin', 'user-agent': UA,
        ...(m === 'GET' ? {} : { origin: site, 'content-type': 'application/json' }), ...headers };
      const c = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
      if (c) h.cookie = c;
      const res = await fetch(`${site}${path}`, { method: m, headers: h, body: m === 'GET' ? undefined : JSON.stringify(body ?? {}) });
      const set = res.headers.getSetCookie();
      for (const line of set) {
        const [pair] = line.split(';');
        const i = pair.indexOf('=');
        if (/Max-Age=0\b/i.test(line)) delete jar[pair.slice(0, i)]; else jar[pair.slice(0, i)] = pair.slice(i + 1);
      }
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data, set };
    },
  };
  return b;
}

test.beforeEach(({}, info) => test.skip(info.project.name !== 'computer-dark', 'asked once: no screen involved'));

test('sealed cookies, forged requests, the email code, step-up, a new password and the limits', async ({ baseURL }) => {
  const site = new URL(baseURL).origin;
  const pw = await freshAccount(MASTER);
  const b = browser(site);

  let r = await b.ask('/api/me');
  expect([r.status, r.data.error], 'not signed in').toEqual([401, 'signed_out']);

  // a new browser: the address is cleaned up (spaces, capitals), the code step follows
  r = await b.ask('/api/auth/sign-in', { email: ' Test-Master@Example.com ', password: pw, captcha: CAPTCHA });
  expect(r.status).toBe(200);
  expect(r.data).toMatchObject({ state: 'code', reason: 'new', sent: true });
  const session = r.set.find((x) => x.startsWith('__Host-vsr_s='));
  expect(session, 'a session cookie').toBeTruthy();
  for (const flag of [/;\s*HttpOnly/i, /;\s*Secure/i, /;\s*SameSite=Strict/i, /;\s*Path=\//i]) expect(session).toMatch(flag);
  expect(readable(session.slice('__Host-vsr_s='.length).split(';')[0]), 'no readable token inside (the value is not printed)').toBe(false);
  expect(r.set.some((x) => x.startsWith('__Host-vsr_d=')), 'a browser id cookie').toBe(true);
  expect(JSON.stringify(r.data), 'no token in the answer').not.toMatch(/eyJ|access_token|refresh_token/);

  r = await b.ask('/api/me');
  expect([r.status, r.data.state], 'before the code').toEqual([200, 'code']);
  r = await b.ask('/api/dashboard');
  expect(r.status, 'before the code: no dashboard').toBe(403);

  const code = await codeFor(MASTER.email);
  r = await b.ask('/api/auth/code', { code: code === '000000' ? '111111' : '000000' });
  expect([r.status, r.data.error, r.data.left], 'a wrong code: 4 tries left').toEqual([400, 'wrong_code', 4]);
  r = await b.ask('/api/auth/code', { code });
  expect(r.status).toBe(200);
  expect(r.data.state).toBe('ok');
  expect(r.data.who.initials).toMatch(/^\p{L}{1,3}$/u);

  r = await b.ask('/api/me');
  expect(r.data).toMatchObject({ state: 'ok', stepUp: false });
  r = await b.ask('/api/dashboard');
  expect(r.status).toBe(200);
  expect(r.data.account.browsers).toHaveLength(1);
  expect(r.data.account.browsers[0]).toMatchObject({ current: true, label: 'Chrome on Linux' });

  // signing out ends the session and keeps the browser trusted
  r = await b.ask('/api/auth/sign-out', {});
  expect(r.status).toBe(200);
  expect(b.jar['__Host-vsr_s'], 'session cookie gone').toBeUndefined();
  expect(b.jar['__Host-vsr_d'], 'browser id kept').toBeTruthy();
  expect((await b.ask('/api/me')).status).toBe(401);
  await clearMail(MASTER.email);
  r = await b.ask('/api/auth/sign-in', { email: MASTER.email, password: pw, captcha: CAPTCHA });
  expect(r.data.state, 'the same browser again: no code').toBe('ok');
  expect(await subjects(MASTER.email), 'no email for a trusted browser').toEqual([]);

  // forged requests: from another site, even with the cookies; without the site's own header
  const evil = browser(site);
  Object.assign(evil.jar, b.jar);
  r = await evil.ask('/api/auth/sign-out-everywhere', {}, { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } });
  expect(r.status, 'a request from another site is refused').toBe(403);
  r = await evil.ask('/api/me', undefined, { headers: { 'x-vsr': '' } });
  expect(r.status, 'without the X-VSR header: refused').toBe(403);

  // step-up: the password again for 10 minutes
  r = await b.ask('/api/auth/step-up', { password: 'Wrong-password-1', captcha: CAPTCHA });
  expect(r.status, 'step-up with a wrong password').toBe(401);
  r = await b.ask('/api/auth/step-up', { password: pw, captcha: CAPTCHA });
  expect(r.status).toBe(200);
  expect((await b.ask('/api/me')).data.stepUp).toBe(true);

  // a new password: a well-known one is refused; a good one ends the trust, so this browser confirms with a code
  await clearMail(MASTER.email);
  const pw2 = strongPassword();
  r = await b.ask('/api/auth/password', { password: pw, new_password: 'sunshine2024!!', captcha: CAPTCHA });
  expect([r.status, r.data.error], 'a well-known password').toEqual([400, 'weak']);
  r = await b.ask('/api/auth/password', { password: pw, new_password: pw2, captcha: CAPTCHA });
  expect(r.status).toBe(200);
  expect(r.data).toMatchObject({ state: 'code', sent: true });
  expect(await findMail(MASTER.email, /password was changed/), 'the "password was changed" email').toBeTruthy();
  expect((await b.ask('/api/me')).data.state).toBe('code');
  r = await b.ask('/api/auth/code', { code: await codeFor(MASTER.email) });
  expect(r.data.state).toBe('ok');
  r = await b.ask('/api/auth/sign-in', { email: MASTER.email, password: pw, captcha: CAPTCHA });
  expect(r.status, 'the old password no longer works').toBe(401);

  // the 11th sign-in request from one network address within a minute: Cloudflare's limit answers first
  r = await b.ask('/api/auth/step-up', { password: pw2, captcha: CAPTCHA });
  expect([r.status, r.data.wait]).toEqual([429, 60]);

  // sign out everywhere (from a new network address): every browser of the login is signed out
  b.ip = newAddress();
  const d = browser(site);
  r = await d.ask('/api/auth/sign-in', { email: MASTER.email, password: pw2, captcha: CAPTCHA });
  expect(r.data.state, 'a second browser: code step').toBe('code');
  r = await b.ask('/api/auth/sign-out-everywhere', {});
  expect(r.status).toBe(200);
  expect((await d.ask('/api/me')).status, 'the second browser is signed out').toBe(401);
  expect((await b.ask('/api/me')).status, 'the first browser too').toBe(401);
  r = await b.ask('/api/auth/sign-in', { email: MASTER.email, password: pw2, captcha: CAPTCHA });
  expect(r.data, 'afterwards even the first browser needs a code').toMatchObject({ state: 'code', reason: 'expired' });
});

test('the password alone (before the email code) cannot change the password or give the step-up', async ({ baseURL }) => {
  const site = new URL(baseURL).origin;
  const pw = await freshAccount(PHD2);
  const x = browser(site);
  let r = await x.ask('/api/auth/sign-in', { email: PHD2.email, password: pw, captcha: CAPTCHA });
  expect(r.data, 'a new browser stops at the code step').toMatchObject({ state: 'code', reason: 'new' });
  r = await x.ask('/api/auth/password', { password: pw, new_password: strongPassword(), captcha: CAPTCHA });
  expect([r.status, r.data.error], 'no new password before the code').toEqual([403, 'code_needed']);
  r = await x.ask('/api/auth/step-up', { password: pw, captcha: CAPTCHA });
  expect([r.status, r.data.error], 'no step-up before the code').toEqual([403, 'code_needed']);
  expect((await subjects(PHD2.email)).filter((t) => /password was changed/.test(t)), 'no "password was changed" email').toEqual([]);
  // the old password still works, and after the code the same requests are allowed
  r = await x.ask('/api/auth/code', { code: await codeFor(PHD2.email) });
  expect(r.data.state).toBe('ok');
  r = await x.ask('/api/auth/step-up', { password: pw, captcha: CAPTCHA });
  expect(r.status, 'step-up after the code').toBe(200);
});

test('wrong passwords: the 5th pauses the login and tells its holder; "Forgot password?" says the same for anyone', async ({ baseURL }) => {
  const site = new URL(baseURL).origin;
  const phdPw = await freshAccount(PHD);
  const c = browser(site);
  let last;
  for (let i = 0; i < 5; i++) last = await c.ask('/api/auth/sign-in', { email: PHD.email, password: `Wrong-password-${i}`, captcha: CAPTCHA });
  expect(last.status).toBe(401);
  expect(last.data.message).toMatch(/paused for 15 minutes/);
  const r = await c.ask('/api/auth/sign-in', { email: PHD.email, password: phdPw, captcha: CAPTCHA });
  expect(r.status, 'even the right password waits').toBe(429);
  expect(r.data.wait).toBeGreaterThan(800);
  expect(await findMail(PHD.email, /paused/), 'the PhD was told by email').toBeTruthy();

  // the same answer whether or not the address belongs to a login (no way to find out who has one)
  const e = browser(site);
  const unknown = await e.ask('/api/auth/reset-request', { email: 'nobody@example.com', captcha: CAPTCHA });
  const known = await e.ask('/api/auth/reset-request', { email: MASTER.email, captcha: CAPTCHA });
  expect(unknown.status).toBe(200);
  expect(known.status).toBe(200);
  expect(unknown.data).toEqual(known.data);
});

test('nothing else is reachable: no way through to the database; policy reports are accepted', async ({ baseURL }) => {
  const site = new URL(baseURL).origin;
  const b = browser(site);
  expect((await b.ask('/api/rest/v1/profiles')).status).toBe(404);
  expect((await b.ask('/api/auth/v1/token', {})).status).toBe(404);
  const rep = await fetch(`${site}/api/csp-report`, { method: 'POST', headers: { 'content-type': 'application/csp-report', 'cf-connecting-ip': b.ip },
    body: JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'https://x.example/a.png', 'document-uri': `${site}/` } }) });
  expect(rep.status).toBe(204);
});
