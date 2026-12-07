// Unit tests for the gatekeeper's sign-in endpoints (worker/src/auth.ts), with a fake Supabase (Auth, the database's
// functions and the two server functions). The real thing is tested end to end in tests/e2e/sign-in.spec.mjs.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, reportLines, type Env } from '../src/index.ts';
import { missingAuthSettings } from '../src/auth.ts';
import { browserLabel, placeOf } from '../src/browser.ts';
import { MAX_IDLE, MAX_LIFE, seal, type Session, unseal } from '../src/session.ts';
import { resetKeyCache } from '../src/supabase.ts';
import { toB64url } from '../../supabase/functions/_shared/core.ts';

const enc = new TextEncoder();
const SITE = 'https://vsr.example';
const SB = 'http://127.0.0.1:54321';
const USER = 'a0000000-0000-4000-8000-000000000001';
const OTHER = 'a0000000-0000-4000-8000-000000000002';
const EMAIL = 'test-master@example.com';
const PASSWORD = 'Right-password-123';
const NEW_PASSWORD = 'Mango-river-42-lake'; // gitleaks:allow (made up for these tests, not a real password)
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
const ENV: Env = {
  ASSETS: { fetch: async () => new Response('file') },
  SESSION_KEY: KEY,
  GATEWAY_SECRET: 'g'.repeat(40),
  SUPABASE_URL: SB,
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_testtesttest',
};

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' };

let clock = Date.parse('2026-12-07T05:30:00Z'); // a Monday, 11:00 in India
const now = () => clock;

async function token(sub: string, sid: string, life = 900) {
  const t = Math.floor(clock / 1000);
  const h = toB64url(enc.encode(JSON.stringify({ alg: 'ES256', kid: 'k1', typ: 'JWT' })));
  const p = toB64url(enc.encode(JSON.stringify({ sub, session_id: sid, email: EMAIL, aud: 'authenticated', role: 'authenticated', iat: t, exp: t + life })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${toB64url(sig)}`;
}

/** A fake Supabase with one login. `afterPassword` says what the second-factor function answers after a right password. */
function world(opts: { afterPassword?: Record<string, unknown>; captcha?: boolean; locked?: boolean; me?: Record<string, unknown>; tokenLife?: number } = {}) {
  const calls: { what: string; body: Record<string, unknown>; auth: string }[] = [];
  const logs: string[] = [];
  const sessions = new Map<string, { user: string; alive: boolean }>();
  const refresh = new Map<string, string>(); // refresh token -> session id
  let n = 0;
  let failures = 0;
  const state = { password: PASSWORD, code: '246810', verified: new Set<string>(), sessions, refresh,
    presence: { status: 'out', since: '2026-12-06T13:30:00+00:00', show: true } as Record<string, unknown> };

  async function newSession(user = USER) {
    const sid = `c0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    sessions.set(sid, { user, alive: true });
    const rt = `rt-${n}-${crypto.randomUUID()}`;
    refresh.set(rt, sid);
    return { access_token: await token(user, sid, opts.tokenLife ?? 900), refresh_token: rt, sid };
  }

  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const auth = (headers.get('authorization') || '').replace(/^Bearer /, '');
    const out = (status: number, data: unknown) => new Response(data === null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    const path = url.pathname + url.search;
    calls.push({ what: path, body, auth });
    if (url.origin !== SB) throw new Error(`unexpected host ${url.origin}`);
    if (path === '/auth/v1/.well-known/jwks.json') return out(200, { keys: [jwk] });
    if (path.startsWith('/auth/v1/') && headers.get('apikey') !== ENV.SUPABASE_PUBLISHABLE_KEY) return out(401, { msg: 'no key' });
    if (path === '/auth/v1/token?grant_type=password') {
      if (opts.captcha === false) return out(400, { error_code: 'captcha_failed', msg: 'captcha protection: request disallowed' });
      if (body.email !== EMAIL || body.password !== state.password) return out(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      return out(200, await newSession());
    }
    if (path === '/auth/v1/token?grant_type=refresh_token') {
      const sid = refresh.get(body.refresh_token);
      if (!sid || !sessions.get(sid)?.alive) return out(400, { error_code: 'refresh_token_not_found' });
      refresh.delete(body.refresh_token);
      const rt = `rt-${++n}-${crypto.randomUUID()}`;
      refresh.set(rt, sid);
      return out(200, { access_token: await token(sessions.get(sid)!.user, sid), refresh_token: rt });
    }
    if (path.startsWith('/auth/v1/logout')) {
      const claims = JSON.parse(atob(auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      for (const [sid, s] of sessions) if (url.searchParams.get('scope') === 'global' ? s.user === claims.sub : sid === claims.session_id) s.alive = false;
      return out(204, null);
    }
    if (path === '/auth/v1/user') {
      if (body.password === state.password) return out(422, { error_code: 'same_password' });
      const claims = JSON.parse(atob(auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      state.password = body.password;
      for (const [sid, s] of sessions) if (sid !== claims.session_id) s.alive = false; // Supabase ends the other sign-ins
      return out(200, { id: USER });
    }
    if (path === '/auth/v1/verify') {
      if (body.token_hash !== 'a'.repeat(56)) return out(403, { error_code: 'otp_expired' });
      return out(200, await newSession());
    }
    if (path === '/auth/v1/recover') {
      if (opts.captcha === false) return out(400, { error_code: 'captcha_failed' });
      return out(200, {});
    }
    if (path.startsWith('/rest/v1/rpc/')) {
      const claims = JSON.parse(atob(auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      const live = sessions.get(claims.session_id)?.alive;
      const name = path.slice('/rest/v1/rpc/'.length);
      if (name === 'me') {
        if (opts.me) return out(200, opts.me);
        if (!live) return out(200, { state: 'gone' });
        return out(200, state.verified.has(claims.session_id)
          ? { state: 'ok', role: 'master', name: 'Dr. Siva', initials: 'VS', member: null, until: '2026-12-09T18:30:00+00:00', presence: state.presence }
          : { state: 'code' });
      }
      if (!state.verified.has(claims.session_id)) return out(403, { code: '42501' });
      if (name === 'dashboard') return out(200, { presence: state.presence, account: { browsers: [{ id: 1, label: 'Chrome on Windows', until: '2026-12-09T18:30:00+00:00', current: true }] } });
      if (name === 'set_presence') {
        if (body.p_status !== null) state.presence = { ...state.presence, status: body.p_status, since: new Date(clock).toISOString() };
        if (body.p_show !== null) state.presence = { ...state.presence, show: body.p_show };
        return out(200, state.presence);
      }
      if (name === 'forget_browser') return out(200, true);
    }
    if (path === '/functions/v1/second-factor' || path === '/functions/v1/account') {
      assert.equal(headers.get('x-vsr-gateway'), ENV.GATEWAY_SECRET, 'the gateway secret goes with every server function call');
      const claims = auth ? JSON.parse(atob(auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) : null;
      switch (body.action) {
        case 'begin':
          return out(200, opts.locked ? { ok: false, reason: 'locked', wait: 840 } : { ok: true, attempt: 77 });
        case 'failed':
          failures += 1;
          return out(200, { locked: failures >= 5 });
        case 'refused':
        case 'done':
          return out(200, { ok: true });
        case 'signed-in': {
          const a = opts.afterPassword ?? { state: 'ok', until: '2026-12-09T18:30:00+00:00' };
          if (a.state === 'ok') state.verified.add(claims.session_id);
          return out(200, a);
        }
        case 'send':
          return out(200, { sent: true });
        case 'verify':
          if (body.code !== state.code) return out(200, { ok: false, reason: 'wrong', left: 4 });
          state.verified.add(claims.session_id);
          return out(200, { ok: true, until: '2026-12-09T18:30:00+00:00' });
        case 'sign-out-everywhere':
          if (!state.verified.has(claims.session_id)) return out(403, { error: 'code_needed' });
          for (const s of sessions.values()) if (s.user === claims.sub) s.alive = false;
          return out(200, { ok: true, ended: true });
        case 'notice':
          return out(200, { ok: true });
      }
    }
    throw new Error(`unexpected call ${path}`);
  }) as typeof fetch;

  const deps = { fetch: fetchFn, now, log: (l: string) => { logs.push(l); } };
  let jar: Record<string, string> = {};

  /** A request from the site's own page, with this browser's cookies. */
  async function ask(path: string, body?: unknown, extra: { method?: string; headers?: Record<string, string>; env?: Partial<Env>; noCookies?: boolean } = {}) {
    const method = extra.method ?? (body === undefined ? 'GET' : 'POST');
    const headers: Record<string, string> = {
      'x-vsr': '1', 'sec-fetch-site': 'same-origin', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
      'cf-connecting-ip': '203.0.113.7',
      ...(method === 'GET' ? {} : { origin: SITE, 'content-type': 'application/json' }),
    };
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookie && !extra.noCookies) headers.cookie = cookie;
    Object.assign(headers, extra.headers ?? {});
    for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k];
    const req = new Request(`${SITE}${path}`, { method, headers, body: method === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body ?? {})) });
    const res = await handle(req, { ...ENV, ...(extra.env ?? {}) } as Env, deps);
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const i = pair.indexOf('=');
      const value = pair.slice(i + 1);
      if (/Max-Age=0\b/.test(line)) delete jar[pair.slice(0, i)];
      else jar[pair.slice(0, i)] = value;
    }
    return { res, body: res.status === 204 ? null : await res.json(), cookies: res.headers.getSetCookie() };
  }

  return { ask, calls, logs, state, sessions, newSession, get jar() { return jar; }, set jar(v) { jar = v; }, deps };
}

const signIn = (w: ReturnType<typeof world>, extra: Record<string, unknown> = {}) =>
  w.ask('/api/auth/sign-in', { email: ` ${EMAIL.toUpperCase()} `, password: PASSWORD, captcha: 'XXXX.DUMMY.TOKEN', ...extra });

test.beforeEach(() => {
  resetKeyCache();
  clock = Date.parse('2026-12-07T05:30:00Z');
});

// ---- the doors -------------------------------------------------------------------------------------------------------

test('forged requests are refused before anything else happens (SES-2)', async () => {
  const w = world();
  for (const [name, headers] of [
    ['no X-VSR header', { 'x-vsr': '' }],
    ['another site (Origin)', { origin: 'https://evil.example' }],
    ['no Origin on a POST', { origin: '' }],
    ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site' }],
    ['Sec-Fetch-Site same-site (a sister address)', { 'sec-fetch-site': 'same-site' }],
    ['no Sec-Fetch-Site', { 'sec-fetch-site': '' }],
  ] as const) {
    const { res, body } = await signIn(w, {}).then(() => w.ask('/api/auth/sign-in', { email: EMAIL, password: PASSWORD, captcha: 'x' }, { headers }));
    assert.equal(res.status, 403, name);
    assert.equal(body.error, 'forbidden', name);
  }
  const before = w.calls.length;
  await w.ask('/api/me', undefined, { headers: { origin: 'https://evil.example' } });
  assert.equal(w.calls.length, before, 'a GET from another site reaches nothing either');
  const res = await w.ask('/api/me', undefined, { headers: { origin: 'https://evil.example' } });
  assert.equal(res.res.status, 403);
  assert.equal(res.res.headers.get('access-control-allow-origin'), null, 'no CORS headers on /api/');
});

test('a gatekeeper that is not set up refuses everything, and calls nobody (fails closed)', async () => {
  for (const env of [{ SESSION_KEY: undefined }, { SESSION_KEY: 'c2hvcnQ=' }, { GATEWAY_SECRET: 'short' }, { SUPABASE_URL: 'http://evil.example' },
    // An old-style key shape (made up), which the gatekeeper must refuse:
    { SUPABASE_URL: 'https://example.com' }, { SUPABASE_PUBLISHABLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.legacy' }]) { // gitleaks:allow
    const w = world();
    const { res, body } = await w.ask('/api/auth/sign-in', { email: EMAIL, password: PASSWORD, captcha: 'x' }, { env });
    assert.equal(res.status, 503, JSON.stringify(env));
    assert.equal(body.error, 'not_set_up');
    assert.equal(w.calls.length, 0);
    assert.ok(missingAuthSettings({ ...ENV, ...env }).length > 0);
  }
  assert.deepEqual(missingAuthSettings(ENV), []);
  assert.deepEqual(missingAuthSettings({ ...ENV, SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' }), []);
});

test('only the listed endpoints, each with its own method; other /api/ addresses are "not found"', async () => {
  const w = world();
  const wrong = await w.ask('/api/me', {}, { method: 'POST' });
  assert.equal(wrong.res.status, 405);
  assert.equal(wrong.res.headers.get('allow'), 'GET');
  assert.equal((await w.ask('/api/auth/sign-in')).res.status, 405);
  for (const p of ['/api/rest/v1/profiles', '/api/auth/v1/token', '/api/functions/v1/account', '/api/auth/sign-in/', '/api/ME']) {
    assert.equal((await w.ask(p)).res.status, 404, p);
  }
  assert.equal(w.calls.length, 0);
});

test('the maintenance switch pauses everything except signing out', async () => {
  const w = world();
  const env = { MAINTENANCE: 'on', MAINTENANCE_MESSAGE: 'Back at 18:00.' };
  const { res, body } = await w.ask('/api/auth/sign-in', { email: EMAIL, password: PASSWORD, captcha: 'x' }, { env });
  assert.equal(res.status, 503);
  assert.equal(body.message, 'Signing in is paused for maintenance. Back at 18:00.');
  assert.equal((await w.ask('/api/auth/sign-out', {}, { env })).res.status, 200);
});

test('Cloudflare\'s limit per network address stops a flood before Supabase is asked', async () => {
  const w = world();
  const seen: string[] = [];
  const env = { AUTH_LIMIT: { limit: async (o: { key: string }) => { seen.push(o.key); return { success: false }; } } };
  const { res, body } = await w.ask('/api/auth/sign-in', { email: EMAIL, password: PASSWORD, captcha: 'x' }, { env });
  assert.equal(res.status, 429);
  assert.equal(body.wait, 60);
  assert.deepEqual(seen, ['203.0.113.7']);
  assert.equal(w.calls.length, 0);
});

test('requests are checked strictly: JSON only, at most 8 kB, no unknown fields, a real address', async () => {
  const w = world();
  const cases: [string, unknown, Record<string, string>][] = [
    ['extra field', { email: EMAIL, password: PASSWORD, captcha: 'x', role: 'master' }, {}],
    ['no captcha', { email: EMAIL, password: PASSWORD }, {}],
    ['not an address', { email: 'master', password: PASSWORD, captcha: 'x' }, {}],
    ['a list', [EMAIL], {}],
    ['form data', 'email=x', { 'content-type': 'application/x-www-form-urlencoded' }],
    ['too large', { email: EMAIL, password: 'x'.repeat(9000), captcha: 'x' }, {}],
    ['broken JSON', '{"email":', {}],
  ];
  for (const [name, body, headers] of cases) {
    const { res } = await w.ask('/api/auth/sign-in', body, { headers });
    assert.equal(res.status, 400, name);
  }
  assert.equal(w.calls.length, 0);
});

// ---- signing in ------------------------------------------------------------------------------------------------------

test('sign-in on a trusted browser: one sealed HttpOnly cookie, no token in the page, the name for the toast', async () => {
  const w = world();
  const { res, body, cookies } = await signIn(w);
  assert.equal(res.status, 200);
  assert.equal(body.state, 'ok');
  assert.deepEqual(body.who, { name: 'Dr. Siva', initials: 'VS', role: 'master', member: null });
  assert.equal(body.untilText, 'Wed night');
  assert.doesNotMatch(JSON.stringify(body), /eyJ|rt-/, 'no token reaches the page');
  const s = cookies.find((c) => c.startsWith('__Host-vsr_s='))!;
  assert.match(s, /; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict$/);
  assert.doesNotMatch(s, /Domain=/i);
  // the cookie holds both tokens, sealed: they cannot be read from it, nor from its bytes (looking for "eyJ" alone
  // would fail about once in 100 runs, as the sealed bytes are random and can spell it by chance)
  const value = s.slice('__Host-vsr_s='.length).split(';')[0];
  const inside = (await unseal(value, KEY))!;
  assert.ok(inside && inside.at.startsWith('eyJ') && w.state.refresh.has(inside.rt), 'the session opens with the key');
  const bytes = Buffer.from(value, 'base64url').toString('latin1');
  for (const secret of [inside.at, inside.at.split('.')[1], inside.rt, EMAIL]) {
    assert.ok(!value.includes(secret) && !bytes.includes(secret), 'the cookie is sealed: the tokens cannot be read from it');
  }
  const d = cookies.find((c) => c.startsWith('__Host-vsr_d='))!;
  assert.match(d, /^__Host-vsr_d=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=34560000; Secure; HttpOnly; SameSite=Strict$/);
  // the address went to Supabase trimmed and in small letters; the attempt was opened first, with the network address
  const begin = w.calls.find((c) => c.body.action === 'begin')!;
  assert.deepEqual(begin.body, { action: 'begin', kind: 'sign_in', email: EMAIL, ip: '203.0.113.7' });
  const grant = w.calls.find((c) => c.what === '/auth/v1/token?grant_type=password')!;
  assert.deepEqual(grant.body, { email: EMAIL, password: PASSWORD, gotrue_meta_security: { captcha_token: 'XXXX.DUMMY.TOKEN' } });
  const after = w.calls.find((c) => c.body.action === 'signed-in')!;
  assert.match(String(after.body.device), /^[0-9a-f]{64}$/, 'only a hash of the browser id leaves the gatekeeper');
  assert.equal(after.body.browser, 'Chrome on Windows');
  assert.ok(w.calls.indexOf(begin) < w.calls.indexOf(grant), 'limits are checked before the password');
});

test('sign-in on a new browser: the code step; a wrong code says how many tries are left; the right one signs in', async () => {
  const w = world({ afterPassword: { state: 'code', reason: 'new', sent: true } });
  const first = await signIn(w);
  assert.deepEqual(first.body, { state: 'code', reason: 'new', sent: true });
  const me1 = await w.ask('/api/me');
  assert.deepEqual(me1.body, { state: 'code' }, 'before the code the session shows nothing about the account');
  const dash = await w.ask('/api/dashboard');
  assert.equal(dash.res.status, 403);
  const wrong = await w.ask('/api/auth/code', { code: '000000' });
  assert.equal(wrong.res.status, 400);
  assert.equal(wrong.body.message, 'That code is not right. 4 tries left.');
  assert.equal((await w.ask('/api/auth/code', { code: '12345' })).res.status, 400, 'six digits only');
  const right = await w.ask('/api/auth/code', { code: '246810' });
  assert.equal(right.body.state, 'ok');
  assert.equal(right.body.who.name, 'Dr. Siva');
  assert.ok(right.cookies.some((c) => c.startsWith('__Host-vsr_d=')), 'the browser id is kept another 400 days');
  assert.equal((await w.ask('/api/me')).body.state, 'ok');
  const resend = await w.ask('/api/auth/resend', {});
  assert.equal(resend.res.status, 200);
});

test('a wrong password, an unknown address and an ended login all get the same answer (AUTH-4); the 5th pauses', async () => {
  const w = world();
  const a = await signIn(w, { password: 'Wrong-password-1' });
  const b = await w.ask('/api/auth/sign-in', { email: 'nobody@example.com', password: PASSWORD, captcha: 'x' });
  assert.equal(a.res.status, 401);
  assert.deepEqual([a.body.error, a.body.message], ['wrong', 'Email or password is not right.']);
  assert.deepEqual([b.body.error, b.body.message], ['wrong', 'Email or password is not right.']);
  const failed = w.calls.filter((c) => c.body.action === 'failed');
  assert.equal(failed.length, 2);
  assert.equal(failed[0].body.email, EMAIL);
  for (let i = 0; i < 2; i++) await signIn(w, { password: 'Wrong-password-1' });
  const fifth = await signIn(w, { password: 'Wrong-password-1' });
  assert.equal(fifth.body.message, 'Email or password is not right. Signing in is now paused for 15 minutes.');
  assert.equal(a.cookies.length, 0, 'no cookie for a failed sign-in');

  const ended = world({ afterPassword: { state: 'gone' } });
  const c = await signIn(ended);
  assert.deepEqual([c.res.status, c.body.message], [401, 'Email or password is not right.']);
  assert.ok(ended.calls.some((x) => x.what.startsWith('/auth/v1/logout')), 'the ended login is signed out again at once');
  assert.ok(!c.cookies.some((x) => x.startsWith('__Host-vsr_s=')));
});

test('while paused, the wait is shown and Supabase is not asked', async () => {
  const w = world({ locked: true });
  const { res, body } = await signIn(w);
  assert.equal(res.status, 429);
  assert.equal(body.message, 'Too many tries. Please wait 14 minutes, then try again.');
  assert.equal(body.wait, 840);
  assert.ok(!w.calls.some((c) => c.what.startsWith('/auth/')));
});

test('a refused bot check is not a wrong password: it never counts against the login', async () => {
  const w = world({ captcha: false });
  const { res, body } = await signIn(w);
  assert.equal(res.status, 400);
  assert.equal(body.error, 'captcha');
  assert.ok(w.calls.some((c) => c.body.action === 'refused'));
  assert.ok(!w.calls.some((c) => c.body.action === 'failed'));
});

test('Supabase out of reach: "not available", and the attempt is closed, so it never counts as a wrong password', async () => {
  const w = world();
  const real = w.deps.fetch;
  w.deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/auth/v1/token?grant_type=password')) throw new TypeError('fetch failed');
    return real(input, init);
  }) as typeof fetch;
  const { res, body } = await signIn(w);
  assert.deepEqual([res.status, body.error], [503, 'unavailable']);
  assert.deepEqual(w.calls.filter((c) => c.body.action).map((c) => c.body.action), ['begin', 'refused']);
});

// ---- the session -----------------------------------------------------------------------------------------------------

test('the session cookie cannot be changed or moved to another key', async () => {
  const w = world();
  await signIn(w);
  const value = w.jar['__Host-vsr_s'];
  const s = (await unseal(value, KEY))!;
  assert.equal(s.uid, USER);
  assert.equal(await unseal(value, btoa('x'.repeat(32))), null, 'another key cannot open it');
  const flipped = value.slice(0, 20) + (value[20] === 'A' ? 'B' : 'A') + value.slice(21);
  assert.equal(await unseal(flipped, KEY), null, 'one changed character and it is refused');
  // a forged session for another user, sealed with a wrong key, is refused and cleared
  w.jar['__Host-vsr_s'] = await seal({ ...s, uid: OTHER }, btoa('y'.repeat(32)));
  const { res, cookies } = await w.ask('/api/me');
  assert.equal(res.status, 401);
  assert.ok(cookies.some((c) => /^__Host-vsr_s=; .*Max-Age=0/.test(c)));
});

test('the access token is renewed when it runs out; a revoked sign-in is signed out', async () => {
  const w = world();
  await signIn(w);
  clock += 16 * 60_000;
  const a = await w.ask('/api/me');
  assert.equal(a.body.state, 'ok');
  assert.ok(w.calls.some((c) => c.what === '/auth/v1/token?grant_type=refresh_token'));
  assert.ok(a.cookies.some((c) => c.startsWith('__Host-vsr_s=') && !/Max-Age=0/.test(c)), 'the renewed tokens are sealed again');
  for (const s of w.sessions.values()) s.alive = false; // e.g. signed out everywhere from another browser
  clock += 16 * 60_000;
  const b = await w.ask('/api/me');
  assert.equal(b.res.status, 401);
  assert.ok(b.cookies.some((c) => /^__Host-vsr_s=; .*Max-Age=0/.test(c)));
});

test('a session ends after 14 days unused or 30 days in all (SES-3), and Supabase is told', async () => {
  for (const [label, move] of [['14 days unused', MAX_IDLE], ['30 days in all', MAX_LIFE]] as const) {
    const w = world();
    await signIn(w);
    if (label === '30 days in all') {
      for (let d = 0; d < 30; d += 10) { clock += 10 * 86_400_000; await w.ask('/api/me'); } // used every 10 days
    } else clock += move;
    const { res } = await w.ask('/api/me');
    assert.equal(res.status, 401, label);
    assert.ok(w.calls.some((c) => c.what === '/auth/v1/logout?scope=local'), `${label}: the Supabase sign-in ends too`);
  }
});

test('/api/me: who is signed in; a sign-in that ended in the database is cleared here too', async () => {
  const w = world();
  assert.equal((await w.ask('/api/me')).res.status, 401, 'no cookie: signed out');
  await signIn(w);
  const ok = await w.ask('/api/me');
  assert.deepEqual(ok.body, { state: 'ok', who: { name: 'Dr. Siva', initials: 'VS', role: 'master', member: null },
    until: '2026-12-09T18:30:00+00:00', untilText: 'Wed night', stepUp: false,
    presence: { status: 'out', since: '2026-12-06T13:30:00+00:00', show: true }, alerts: { publishFailed: false } });
  // NOTE-4: a failed publish to look at
  const failed = world({ me: { state: 'ok', role: 'phd', name: 'Anu Raj', initials: 'AR', member: 'members/2026/Anu Raj.txt',
    until: '2026-12-09T18:30:00+00:00', alerts: { publish_failed: true } } });
  await signIn(failed);
  assert.deepEqual((await failed.ask('/api/me')).body.alerts, { publishFailed: true });
  const gone = world({ me: { state: 'gone' } });
  await signIn(gone);
  const g = await gone.ask('/api/me');
  assert.equal(g.res.status, 401);
  assert.ok(g.cookies.some((c) => /^__Host-vsr_s=; .*Max-Age=0/.test(c)));
});

test('signing out ends the Supabase sign-in and the cookie; the browser stays trusted', async () => {
  const w = world();
  await signIn(w);
  const { res, cookies } = await w.ask('/api/auth/sign-out', {});
  assert.equal(res.status, 200);
  assert.ok(w.calls.some((c) => c.what === '/auth/v1/logout?scope=local'));
  assert.ok(cookies.some((c) => /^__Host-vsr_s=; .*Max-Age=0/.test(c)));
  assert.ok(!cookies.some((c) => c.startsWith('__Host-vsr_d=')), 'the trusted-browser id is kept');
  assert.equal([...w.sessions.values()].filter((s) => s.alive).length, 0);
  assert.equal((await w.ask('/api/auth/sign-out', {})).res.status, 200, 'signing out twice is fine');
});

test('sign out everywhere: only after the email check; every sign-in of the login ends', async () => {
  const fresh = world({ afterPassword: { state: 'code', reason: 'new', sent: true } });
  await signIn(fresh);
  const refused = await fresh.ask('/api/auth/sign-out-everywhere', {});
  assert.equal(refused.res.status, 403);
  const w = world();
  await signIn(w);
  const other = await w.newSession();
  const { res, cookies } = await w.ask('/api/auth/sign-out-everywhere', {});
  assert.equal(res.status, 200);
  assert.equal(w.sessions.get(other.sid)!.alive, false);
  assert.ok(cookies.some((c) => /^__Host-vsr_s=; .*Max-Age=0/.test(c)));
});

// ---- passwords ---------------------------------------------------------------------------------------------------------

test('step-up and a new password: only after the email check, never with the password alone', async () => {
  const w = world({ afterPassword: { state: 'code', reason: 'new', sent: true } });
  await signIn(w);
  const before = w.calls.length;
  const pw = await w.ask('/api/auth/password', { password: PASSWORD, new_password: NEW_PASSWORD, captcha: 'x' });
  assert.deepEqual([pw.res.status, pw.body.error], [403, 'code_needed']);
  const up = await w.ask('/api/auth/step-up', { password: PASSWORD, captcha: 'x' });
  assert.deepEqual([up.res.status, up.body.error], [403, 'code_needed']);
  assert.equal(w.state.password, PASSWORD, 'the password is unchanged');
  assert.ok(!w.calls.slice(before).some((c) => c.what === '/auth/v1/token?grant_type=password' || c.body.action === 'begin'),
    'no password is checked and no attempt counted');
  assert.equal((await w.ask('/api/auth/code', { code: w.state.code })).body.state, 'ok');
  assert.equal((await w.ask('/api/auth/step-up', { password: PASSWORD, captcha: 'x' })).res.status, 200, 'after the code: allowed');
});

test('step-up: the password again, valid 10 minutes; the extra Supabase sign-in ends at once', async () => {
  const w = world();
  await signIn(w);
  const wrong = await w.ask('/api/auth/step-up', { password: 'Wrong-password-1', captcha: 'x' });
  assert.deepEqual([wrong.res.status, wrong.body.message], [401, 'The password is not right.']);
  const ok = await w.ask('/api/auth/step-up', { password: PASSWORD, captcha: 'x' });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.until, new Date(clock + 600_000).toISOString());
  assert.equal([...w.sessions.values()].filter((s) => s.alive).length, 1, 'only the browser\'s own sign-in is left');
  assert.equal((await w.ask('/api/me')).body.stepUp, true);
  clock += 11 * 60_000;
  assert.equal((await w.ask('/api/me')).body.stepUp, false);
  const begin = w.calls.filter((c) => c.body.action === 'begin').pop()!;
  assert.equal(begin.body.kind, 'step_up');
});

test('changing the password: rules first, then the old password, then a new sign-in that needs the email code', async () => {
  const w = world();
  await signIn(w);
  const before = w.calls.length;
  const weak = await w.ask('/api/auth/password', { password: PASSWORD, new_password: 'sunshine2024!!', captcha: 'x' });
  assert.equal(weak.res.status, 400);
  assert.match(weak.body.message, /well-known password/);
  const same = await w.ask('/api/auth/password', { password: PASSWORD, new_password: PASSWORD, captcha: 'x' });
  assert.equal(same.res.status, 400);
  assert.equal(w.calls.length, before, 'Supabase is not asked about a password that breaks the rules');
  const wrongOld = await w.ask('/api/auth/password', { password: 'Wrong-password-1', new_password: NEW_PASSWORD, captcha: 'x' });
  assert.deepEqual([wrongOld.res.status, wrongOld.body.message], [401, 'The current password is not right.']);
  const ok = await w.ask('/api/auth/password', { password: PASSWORD, new_password: NEW_PASSWORD, captcha: 'x' });
  assert.equal(ok.res.status, 200);
  assert.deepEqual(ok.body, { state: 'code', reason: 'password', sent: true });
  assert.equal(w.state.password, NEW_PASSWORD);
  assert.ok(w.calls.some((c) => c.body.action === 'notice' && c.body.kind === 'password'), 'the login holder is told');
  assert.equal([...w.sessions.values()].filter((s) => s.alive).length, 1, 'every other sign-in ended');
  assert.equal((await w.ask('/api/me')).body.state, 'code', 'this browser confirms with an email code');
});

test('forgot password: the same answer for every address; the bot check and the limits apply', async () => {
  const w = world();
  const a = await w.ask('/api/auth/reset-request', { email: EMAIL, captcha: 'x' });
  const b = await w.ask('/api/auth/reset-request', { email: 'nobody@example.com', captcha: 'x' });
  assert.deepEqual(a.body, b.body);
  assert.match(a.body.message, /If this email belongs to a lab login/);
  assert.equal(w.calls.filter((c) => c.body.action === 'begin' && c.body.kind === 'reset').length, 2);
  const bot = world({ captcha: false });
  assert.equal((await bot.ask('/api/auth/reset-request', { email: EMAIL, captcha: 'x' })).body.error, 'captcha');
  const busy = world({ locked: true });
  assert.equal((await busy.ask('/api/auth/reset-request', { email: EMAIL, captcha: 'x' })).res.status, 429);
});

test('set-password link: the rules, a used or expired link, and no sign-in left behind', async () => {
  const w = world();
  const weak = await w.ask('/api/auth/set-password', { token_hash: 'a'.repeat(56), type: 'invite', password: 'password1234' });
  assert.equal(weak.res.status, 400);
  assert.equal(w.calls.length, 0);
  const bad = await w.ask('/api/auth/set-password', { token_hash: 'b'.repeat(56), type: 'recovery', password: NEW_PASSWORD });
  assert.deepEqual([bad.res.status, bad.body.error], [400, 'link']);
  const ok = await w.ask('/api/auth/set-password', { token_hash: 'a'.repeat(56), type: 'recovery', password: NEW_PASSWORD });
  assert.equal(ok.res.status, 200);
  assert.equal(w.state.password, NEW_PASSWORD);
  assert.ok(w.calls.some((c) => c.body.action === 'notice'), 'a reset tells the login holder');
  assert.equal([...w.sessions.values()].filter((s) => s.alive).length, 0, 'the link\'s sign-in is ended: the user signs in normally');
  const invite = world();
  await invite.ask('/api/auth/set-password', { token_hash: 'a'.repeat(56), type: 'invite', password: NEW_PASSWORD });
  assert.ok(!invite.calls.some((c) => c.body.action === 'notice'), 'no "password changed" notice for a first password');
  assert.equal((await w.ask('/api/auth/set-password', { token_hash: '../../etc', type: 'recovery', password: NEW_PASSWORD })).res.status, 400);
});

// ---- the Account tile --------------------------------------------------------------------------------------------------

test('dashboard and "Forget this browser": only after the email check', async () => {
  const w = world();
  await signIn(w);
  const d = await w.ask('/api/dashboard');
  assert.equal(d.res.status, 200);
  assert.deepEqual(d.body.account.browsers[0], { id: 1, label: 'Chrome on Windows', until: '2026-12-09T18:30:00+00:00', current: true, untilText: 'Wed night' });
  const rpc = w.calls.find((c) => c.what === '/rest/v1/rpc/dashboard')!;
  assert.match(String(rpc.body.p_device), /^[0-9a-f]{64}$/);
  assert.match(rpc.auth, /^eyJ/, 'the database is asked with the user\'s own token (Row Level Security applies)');
  const f = await w.ask('/api/auth/forget-browser', { id: 1 });
  assert.deepEqual(f.body, { ok: true });
  assert.equal((await w.ask('/api/auth/forget-browser', { id: 'all' })).res.status, 400);
});

test('the status switch (PATCH /api/presence): own status only, after the email check, strictly checked', async () => {
  const w = world({ afterPassword: { state: 'code', reason: 'new', sent: true } });
  const patch = (body: unknown, extra: Record<string, unknown> = {}) => w.ask('/api/presence', body, { method: 'PATCH', ...extra });
  assert.equal((await patch({ status: 'in' })).res.status, 401, 'signed out: refused');
  await signIn(w);
  const early = await patch({ status: 'in' });
  assert.equal(early.res.status, 403, 'password right, email code not entered yet: refused');
  assert.equal(early.body.error, 'code_needed');
  await w.ask('/api/auth/code', { code: '246810' });
  let forgotten = 0;
  w.deps.afterSwitch = async () => { forgotten += 1; };
  const on = await patch({ status: 'in' });
  assert.equal(on.res.status, 200);
  assert.deepEqual(on.body, { presence: { status: 'in', since: new Date(clock).toISOString(), show: true } });
  assert.equal(on.res.headers.get('cache-control'), 'no-store');
  const rpc = w.calls.filter((c) => c.what === '/rest/v1/rpc/set_presence').at(-1)!;
  assert.deepEqual(rpc.body, { p_status: 'in', p_show: null });
  assert.match(rpc.auth, /^eyJ/, 'the database is asked with the user\'s own token');
  assert.equal(forgotten, 1, 'the public dots forget their kept answer, so the change shows at once');
  const hide = await patch({ show: false });
  assert.deepEqual(hide.body.presence, { status: 'in', since: new Date(clock).toISOString(), show: false });
  for (const [name, body] of [['nothing to change', {}], ['a third state', { status: 'away' }], ['show as text', { show: 'yes' }],
    ['someone else', { status: 'in', user: OTHER }], ['a list', ['in']]] as const) {
    assert.equal((await patch(body)).res.status, 400, name);
  }
  assert.equal((await w.ask('/api/presence', { status: 'in' })).res.status, 405, 'POST is not the method');
  assert.equal((await patch({ status: 'in' }, { headers: { origin: 'https://evil.example' } })).res.status, 403, 'another site cannot switch it');
  assert.equal(forgotten, 2);
});

test('logs hold no address, password, token or code', async () => {
  const w = world({ afterPassword: { state: 'code', reason: 'new', sent: true } });
  await signIn(w);
  await w.ask('/api/auth/code', { code: '246810' });
  await signIn(w, { password: 'Wrong-password-1' });
  const text = w.logs.join('\n');
  for (const secret of [EMAIL, PASSWORD, 'Wrong-password-1', '246810', 'eyJ', 'rt-', '203.0.113.7']) assert.ok(!text.includes(secret), secret);
  assert.match(text, /^api [\w-]+ POST \/api\/auth\/sign-in 200$/m);
});

// ---- small parts -------------------------------------------------------------------------------------------------------

test('browser names and places for the emails and the trusted-browser list', () => {
  const cases: [string, string][] = [
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', 'Chrome on Windows'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0', 'Edge on Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'Safari on iPhone'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', 'Safari on Mac'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36', 'Chrome on Android'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox on Linux'],
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0 Mobile/15E148 Safari/604.1', 'Chrome on iPad'],
    ['curl/8.0', 'A browser'],
    ['', 'A browser'],
  ];
  for (const [ua, label] of cases) assert.equal(browserLabel(ua), label, ua);
  assert.equal(placeOf({ city: 'Thiruvananthapuram', country: 'IN' }), 'Thiruvananthapuram');
  assert.equal(placeOf({ region: 'Kerala' }), 'Kerala');
  assert.equal(placeOf({ city: 'Evil\nLine' }), '');
  assert.equal(placeOf(undefined), '');
});

test('policy reports: logged as rule, blocked site and page only; anything else is ignored', async () => {
  const logs: string[] = [];
  const deps = { log: (l: string) => { logs.push(l); } };
  const send = (body: string, type = 'application/csp-report') => handle(new Request(`${SITE}/api/csp-report`, { method: 'POST', headers: { 'content-type': type }, body }), ENV, deps);
  const r1 = await send(JSON.stringify({ 'csp-report': { 'document-uri': `${SITE}/people/?name=secret#x`, 'effective-directive': 'script-src-elem', 'blocked-uri': 'https://evil.example/x.js?token=abc' } }));
  assert.equal(r1.status, 204);
  const r2 = await send(JSON.stringify([{ type: 'csp-violation', body: { documentURL: `${SITE}/`, effectiveDirective: 'require-trusted-types-for', blockedURL: 'trusted-types-sink' } }]), 'application/reports+json');
  assert.equal(r2.status, 204);
  assert.deepEqual(logs, ['csp script-src-elem https://evil.example on /people/', 'csp require-trusted-types-for trusted-types-sink on /']);
  assert.equal((await send('{}', 'text/plain')).status, 400);
  assert.equal(r1.headers.get('cache-control'), 'no-store');
  // a body over 16 kB is not read to its end and not logged, whether or not it says its length
  const big = JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': `https://x.example/${'a'.repeat(20_000)}` } });
  assert.equal((await send(big)).status, 204);
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) { pulled += 1; if (pulled > 100) c.close(); else c.enqueue(new Uint8Array(4096)); },
  });
  const streamed = await handle(new Request(`${SITE}/api/csp-report`, { method: 'POST', headers: { 'content-type': 'application/csp-report' }, body: stream, duplex: 'half' } as RequestInit), ENV, deps);
  assert.equal(streamed.status, 204);
  assert.ok(pulled < 10, `reading stopped early (${pulled} pieces read)`);
  assert.equal(logs.length, 2, 'nothing more logged');
  assert.deepEqual(reportLines({ 'csp-report': { 'effective-directive': 'x\ny', 'blocked-uri': 'javascript:alert(1)' } }), ['csp ? javascript on ?']);
});
