// Unit tests for the server functions of the sign-in (supabase/functions/_shared), with a fake database, a fake
// Supabase Auth and a fake mailbox (build context D16). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, missingSettings, secondFactor, type ServerEnv } from '../../supabase/functions/_shared/handlers.ts';
import { hmacSha256, newCode, sameBytes, sameSecret, toB64url, toHex, trustedUntilText } from '../../supabase/functions/_shared/core.ts';
import { verifyAccessToken, type Jwk } from '../../supabase/functions/_shared/jwt.ts';
import { htmlOf, mailer, type Mail } from '../../supabase/functions/_shared/mail.ts';

const enc = new TextEncoder();
const USER = 'a0000000-0000-4000-8000-000000000001';
const SESSION = 'c0000000-0000-4000-8000-000000000001';
const EMAIL = 'test-master@example.com';
const GATEWAY = 'g'.repeat(40);
const PEPPER = 'p'.repeat(40);
const DEVICE = 'd1'.repeat(32);

// a signing key like Supabase's (ES256), and tokens signed with it
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const pub = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'key-1', alg: 'ES256', use: 'sig' } as Jwk;
const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;

async function token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, key = pair.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const h = toB64url(enc.encode(JSON.stringify({ alg: 'ES256', kid: 'key-1', typ: 'JWT', ...header })));
  const p = toB64url(enc.encode(JSON.stringify({ sub: USER, session_id: SESSION, email: EMAIL, aud: 'authenticated', role: 'authenticated',
    iat: now, exp: now + 900, ...claims })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${toB64url(sig)}`;
}

const ENV: ServerEnv = {
  GATEWAY_SECRET: GATEWAY, CODE_PEPPER: PEPPER, SUPABASE_URL: 'http://db.test', SECRET_KEY: 'sb_secret_test',
  PUBLISHABLE_KEY: 'sb_publishable_test', JWKS: { keys: [pub] }, LAB_NAME: 'VSR Lab', LAB_PI_NAME: 'Dr. Siva',
};

/** A fake database and Supabase Auth: answers per function name, and a record of every call. */
function world(answers: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  const calls: { name: string; args: Record<string, unknown>; headers: Headers }[] = [];
  const mails: Mail[] = [];
  const logs: string[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const m = url.match(/^http:\/\/db\.test\/rest\/v1\/rpc\/(\w+)$/);
    if (m) {
      const args = JSON.parse(String(init?.body));
      calls.push({ name: m[1], args, headers });
      const answer = answers[m[1]];
      if (!answer) return new Response('{"message":"no"}', { status: 404 });
      return new Response(JSON.stringify(answer(args)), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('http://db.test/auth/v1/logout')) {
      calls.push({ name: 'logout', args: { url }, headers });
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  const deps = { fetch: fetchFn, send: async (m: Mail) => { mails.push(m); }, log: (l: string) => { logs.push(l); } };
  return { calls, mails, logs, deps };
}

function req(body: unknown, { gateway = GATEWAY, auth = '', method = 'POST', type = 'application/json' } = {}) {
  const headers: Record<string, string> = { 'content-type': type, 'x-request-id': 'test-request-1' };
  if (gateway) headers['x-vsr-gateway'] = gateway;
  if (auth) headers.authorization = `Bearer ${auth}`;
  return new Request('http://fn.test/', { method, headers, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
}

// ---- the doors -----------------------------------------------------------------------------------------------------

test('a function that is not fully set up refuses everything (fails closed)', async () => {
  for (const key of ['GATEWAY_SECRET', 'CODE_PEPPER', 'SECRET_KEY', 'PUBLISHABLE_KEY', 'JWKS', 'SUPABASE_URL'] as const) {
    const env = { ...ENV, [key]: undefined };
    assert.ok(missingSettings(env).length > 0, key);
    const res = await secondFactor(env, world().deps)(req({ action: 'begin' }));
    assert.equal(res.status, 503, key);
  }
  assert.equal((await secondFactor({ ...ENV, GATEWAY_SECRET: 'short' }, world().deps)(req({ action: 'begin' }, { gateway: 'short' }))).status, 503);
  assert.deepEqual(missingSettings(ENV), []);
});

test('only requests carrying the gateway secret are served (C7)', async () => {
  const w = world({ srv_attempt_begin: () => ({ ok: true, attempt: 1 }) });
  const fn = secondFactor(ENV, w.deps);
  const body = { action: 'begin', kind: 'sign_in', email: EMAIL, ip: '203.0.113.9' };
  assert.equal((await fn(req(body, { gateway: '' }))).status, 401);
  assert.equal((await fn(req(body, { gateway: 'x'.repeat(40) }))).status, 401);
  assert.equal((await fn(req(body, { gateway: GATEWAY.slice(0, -1) }))).status, 401);
  assert.equal(w.calls.length, 0, 'the database was never asked');
  assert.equal((await fn(req(body))).status, 200);
  assert.equal((await account(ENV, w.deps)(req({ action: 'notice', kind: 'password' }, { gateway: '' }))).status, 401);
});

test('requests are checked strictly: method, JSON, size, action and every field (C7)', async () => {
  const w = world({ srv_attempt_begin: () => ({ ok: true, attempt: 1 }) });
  const fn = secondFactor(ENV, w.deps);
  const good = { action: 'begin', kind: 'sign_in', email: EMAIL, ip: '203.0.113.9' };
  assert.equal((await fn(req(good, { method: 'GET' }))).status, 405);
  assert.equal((await fn(req(JSON.stringify(good), { type: 'text/plain' }))).status, 400);
  assert.equal((await fn(req('{not json'))).status, 400);
  assert.equal((await fn(req({ ...good, action: 'toString' }))).status, 400, 'no inherited names as actions');
  assert.equal((await fn(req({ ...good, extra: 1 }))).status, 400, 'unknown fields are refused');
  assert.equal((await fn(req({ ...good, kind: 'admin' }))).status, 400);
  assert.equal((await fn(req({ ...good, email: 'a@b' }))).status, 400);
  assert.equal((await fn(req({ ...good, email: 'x@example.com\nBcc: y@example.com' }))).status, 400, 'no line breaks');
  assert.equal((await fn(req({ ...good, ip: 'x'.repeat(65) }))).status, 400);
  assert.equal((await fn(req({ ...good, email: `${'a'.repeat(9000)}@example.com` }))).status, 400, 'bodies are capped');
  assert.equal(w.calls.length, 0);
  const res = await fn(req(good));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

// ---- the limits ----------------------------------------------------------------------------------------------------

test('begin: the address and network address reach the database only as keyed hashes', async () => {
  const w = world({ srv_attempt_begin: () => ({ ok: true, attempt: 7 }) });
  const fn = secondFactor(ENV, w.deps);
  const res = await fn(req({ action: 'begin', kind: 'sign_in', email: 'Test-Master@Example.com', ip: '203.0.113.9' }));
  assert.deepEqual(await res.json(), { ok: true, attempt: 7 });
  const { args, headers } = w.calls[0];
  assert.equal(headers.get('apikey'), 'sb_secret_test');
  assert.equal(args.p_kind, 'sign_in');
  assert.equal(args.p_email_hash, `\\x${toHex(await hmacSha256(PEPPER, `email:${EMAIL}`))}`, 'lower-cased (the gatekeeper trims)');
  assert.equal(args.p_ip_hash, `\\x${toHex(await hmacSha256(PEPPER, 'ip:203.0.113.9'))}`);
  assert.ok(!JSON.stringify(args).includes('example.com') && !JSON.stringify(args).includes('203.0.113'), 'nothing readable');
});

test('failed: the login holder is told about the pause, nobody else is', async () => {
  const w = world({ srv_attempt_failed: (a) => (a.p_attempt === 1 ? { locked: true, alert: false, notify: true } : { locked: true, alert: false, notify: false }) });
  const fn = secondFactor(ENV, w.deps);
  assert.deepEqual(await (await fn(req({ action: 'failed', attempt: 1, email: EMAIL, browser: 'Chrome on Windows' }))).json(), { locked: true });
  assert.equal(w.mails.length, 1);
  assert.equal(w.mails[0].to, EMAIL);
  assert.match(w.mails[0].subject, /paused for 15 minutes/);
  assert.doesNotMatch(w.mails[0].text, /password:/i);
  await fn(req({ action: 'failed', attempt: 2, email: 'nobody@example.com' }));
  assert.equal(w.mails.length, 1, 'an address that is not a login gets nothing');
});

test('refused: a bot-check refusal closes the attempt without a password failure, and sends nothing', async () => {
  const w = world({ srv_attempt_refused: () => null });
  const fn = secondFactor(ENV, w.deps);
  const res = await fn(req({ action: 'refused', attempt: 7 }));
  assert.equal(res.status, 200);
  assert.deepEqual(w.calls.map((c) => [c.name, c.args]), [['srv_attempt_refused', { p_attempt: 7 }]]);
  assert.equal(w.mails.length, 0);
  assert.equal((await fn(req({ action: 'refused', attempt: 7, email: EMAIL }))).status, 400, 'no extra fields');
  assert.equal((await fn(req({ action: 'refused', attempt: '7' }))).status, 400, 'the attempt is a number');
});

test('failed: a mail that cannot be sent does not break the answer', async () => {
  const w = world({ srv_attempt_failed: () => ({ locked: false, alert: true, notify: true }) });
  const fn = secondFactor(ENV, { ...w.deps, send: async () => { throw new Error('down'); } });
  const res = await fn(req({ action: 'failed', attempt: 1, email: EMAIL }));
  assert.equal(res.status, 200);
});

// ---- the token -----------------------------------------------------------------------------------------------------

test('signed-in: only a valid ES256 token of a signed-in user is accepted', async () => {
  const w = world({ srv_after_password: () => ({ state: 'ok', until: '2026-12-10T00:00:00+05:30' }) });
  const fn = secondFactor(ENV, w.deps);
  const body = { action: 'signed-in', attempt: 3, device: DEVICE, browser: 'Chrome on Windows' };
  const now = Math.floor(Date.now() / 1000);
  const bad = [
    '', 'a.b.c', await token({}, {}, other.privateKey), await token({ exp: now - 1 }), await token({ iat: now + 3600 }),
    await token({ aud: 'anon' }), await token({ role: 'service_role' }), await token({ is_anonymous: true }),
    await token({ session_id: 'nope' }), await token({}, { kid: 'other' }), await token({}, { alg: 'HS256' }),
    `${(await token()).split('.').slice(0, 2).join('.')}.`,
  ];
  // a token whose claims were changed after signing
  const good = await token();
  const [h, , s] = good.split('.');
  bad.push(`${h}.${toB64url(enc.encode(JSON.stringify({ sub: 'a0000000-0000-4000-8000-000000000002', session_id: SESSION, email: EMAIL,
    aud: 'authenticated', role: 'authenticated', iat: now, exp: now + 900 })))}.${s}`);
  for (const t of bad) {
    const res = await fn(req(body, { auth: t }));
    assert.equal(res.status, 401, t.slice(0, 30));
  }
  assert.equal(w.calls.length, 0, 'the database was never asked');
  const res = await fn(req(body, { auth: good }));
  assert.equal(res.status, 200);
  assert.deepEqual(w.calls[0].args, { p_attempt: 3, p_user: USER, p_session: SESSION, p_device_hash: `\\x${DEVICE}` });
});

test('signed-in: a code is needed: it is stored only as an HMAC and emailed to the login holder', async () => {
  let stored = '';
  const w = world({
    srv_after_password: () => ({ state: 'code', reason: 'new' }),
    srv_code_store: (a) => { stored = String(a.p_code_hmac); return { ok: true }; },
  });
  const fn = secondFactor(ENV, w.deps);
  const res = await fn(req({ action: 'signed-in', attempt: 3, device: DEVICE, browser: 'Chrome on Windows', place: 'Thiruvananthapuram' }, { auth: await token() }));
  assert.deepEqual(await res.json(), { state: 'code', reason: 'new', sent: true });
  assert.equal(w.mails.length, 1);
  const mail = w.mails[0];
  assert.equal(mail.to, EMAIL);
  const code = (mail.text.match(/code is (\d{3}) (\d{3})/) as RegExpMatchArray).slice(1).join('');
  assert.match(code, /^\d{6}$/);
  assert.match(mail.text, /Chrome on Windows, near Thiruvananthapuram/);
  assert.match(mail.text, /If this wasn't you, change your password and tell Dr\. Siva\./);
  assert.equal(stored, `\\x${toHex(await hmacSha256(PEPPER, `code:${USER}:${SESSION}:${code}`))}`, 'HMAC bound to login and session');
  assert.ok(!w.logs.join('\n').includes(code) && !w.logs.join('\n').includes(EMAIL), 'logs hold neither the code nor the address');
});

test('signed-in: when the code cannot be sent, why a code is needed and why it was not sent are both kept', async () => {
  const w = world({
    srv_after_password: () => ({ state: 'code', reason: 'many' }),
    srv_code_store: () => ({ ok: false, reason: 'wait', wait: 120 }),
  });
  const res = await secondFactor(ENV, w.deps)(req({ action: 'signed-in', attempt: 3, device: DEVICE, browser: 'Chrome on Windows' }, { auth: await token() }));
  assert.deepEqual(await res.json(), { state: 'code', reason: 'many', sent: false, problem: 'wait', wait: 120 });
  assert.equal(w.mails.length, 0);
});

test('send: too many codes: the wait is passed on and no email is sent', async () => {
  const w = world({ srv_code_store: () => ({ ok: false, reason: 'wait', wait: 300 }) });
  const res = await secondFactor(ENV, w.deps)(req({ action: 'send', device: DEVICE, browser: 'Chrome on Windows' }, { auth: await token() }));
  assert.deepEqual(await res.json(), { sent: false, reason: 'wait', wait: 300 });
  assert.equal(w.mails.length, 0);
});

test('send: if the email cannot be sent, the answer says so', async () => {
  const w = world({ srv_code_store: () => ({ ok: true }) });
  const res = await secondFactor(ENV, { ...w.deps, send: async () => { throw new Error('down'); } })(
    req({ action: 'send', device: DEVICE, browser: 'Chrome on Windows' }, { auth: await token() }));
  assert.deepEqual(await res.json(), { sent: false, reason: 'mail' });
});

// ---- the code ------------------------------------------------------------------------------------------------------

test('verify: a wrong code is refused with the tries left; the right one is accepted with its HMAC', async () => {
  const right = '493817';
  const hmac = toHex(await hmacSha256(PEPPER, `code:${USER}:${SESSION}:${right}`));
  let accepted: Record<string, unknown> | null = null;
  const w = world({
    srv_code_take: () => ({ state: 'check', hmac, left: 3 }),
    srv_code_accept: (a) => { accepted = a; return { ok: true, until: '2026-12-10T00:00:00+05:30' }; },
  });
  const fn = secondFactor(ENV, w.deps);
  const t = await token();
  assert.deepEqual(await (await fn(req({ action: 'verify', code: '493818', device: DEVICE, browser: 'Chrome on Windows' }, { auth: t }))).json(),
    { ok: false, reason: 'wrong', left: 3 });
  assert.equal(accepted, null);
  assert.deepEqual(await (await fn(req({ action: 'verify', code: right, device: DEVICE, browser: 'Chrome on Windows' }, { auth: t }))).json(),
    { ok: true, until: '2026-12-10T00:00:00+05:30' });
  assert.deepEqual(accepted, { p_user: USER, p_session: SESSION, p_device_hash: `\\x${DEVICE}`, p_label: 'Chrome on Windows', p_code_hmac: `\\x${hmac}` });
  for (const code of ['12345', '1234567', 'abcdef', '12 345', 123456]) {
    assert.equal((await fn(req({ action: 'verify', code, device: DEVICE, browser: 'x' }, { auth: t }))).status, 400, String(code));
  }
});

test('verify: an expired, dead or missing code is passed on as such', async () => {
  for (const state of ['expired', 'dead', 'none', 'gone']) {
    const w = world({ srv_code_take: () => ({ state }) });
    const res = await secondFactor(ENV, w.deps)(req({ action: 'verify', code: '000000', device: DEVICE, browser: 'x' }, { auth: await token() }));
    assert.deepEqual(await res.json(), { ok: false, reason: state });
    assert.equal(w.calls.length, 1, 'never accepted');
  }
});

// ---- account -------------------------------------------------------------------------------------------------------

test('sign out everywhere: only from a verified session; ends every sign-in in Supabase Auth and tells the holder', async () => {
  const w1 = world({ srv_sign_out_everywhere: () => ({ ok: false, reason: 'not_verified' }) });
  const t = await token();
  assert.equal((await account(ENV, w1.deps)(req({ action: 'sign-out-everywhere' }, { auth: t }))).status, 403);
  assert.equal(w1.calls.some((c) => c.name === 'logout'), false);
  assert.equal(w1.mails.length, 0);
  const w2 = world({ srv_sign_out_everywhere: () => ({ ok: true }) });
  const res = await account(ENV, w2.deps)(req({ action: 'sign-out-everywhere', browser: 'Safari on iPhone' }, { auth: t }));
  assert.deepEqual(await res.json(), { ok: true, ended: true });
  const out = w2.calls.find((c) => c.name === 'logout');
  assert.ok(out);
  assert.match(String(out.args.url), /scope=global$/);
  assert.equal(out.headers.get('authorization'), `Bearer ${t}`);
  assert.equal(out.headers.get('apikey'), 'sb_publishable_test');
  assert.equal(w2.mails[0].to, EMAIL);
  assert.match(w2.mails[0].text, /Safari on iPhone/);
});

test('notice: the password-changed email goes to the login holder only', async () => {
  const w = world();
  const res = await account(ENV, w.deps)(req({ action: 'notice', kind: 'password', browser: 'Chrome on Windows' }, { auth: await token() }));
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(w.mails[0].to, EMAIL);
  assert.match(w.mails[0].subject, /password was changed/);
  assert.equal((await account(ENV, w.deps)(req({ action: 'notice', kind: 'anything', to: 'x@example.com' }, { auth: await token() }))).status, 400,
    'nobody can make it write elsewhere or something else (C10)');
});

// ---- the small parts -----------------------------------------------------------------------------------------------

test('codes: six digits from the random source, evenly spread', () => {
  const counts = new Array(10).fill(0);
  for (let i = 0; i < 20000; i++) {
    const c = newCode();
    assert.match(c, /^\d{6}$/);
    counts[Number(c[0])]++;
  }
  for (const n of counts) assert.ok(n > 1700 && n < 2300, `first digit counts ${counts}`);
});

test('secrets and codes are compared in constant time, and correctly', async () => {
  assert.equal(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
  assert.equal(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
  assert.equal(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2])), false);
  assert.equal(sameBytes(new Uint8Array([]), new Uint8Array([0])), false);
  assert.equal(await sameSecret('abc', 'abc'), true);
  assert.equal(await sameSecret('abc', 'abd'), false);
  assert.equal(await sameSecret('', ''), false, 'an empty secret never matches');
});

test('"trusted until" in words: the last day the trust covers, India time', () => {
  assert.equal(trustedUntilText('2026-12-10T00:00:00+05:30'), 'Wed night');
  assert.equal(trustedUntilText('2026-12-09T18:30:00Z'), 'Wed night');
  assert.equal(trustedUntilText('2027-01-02T00:00:00+05:30'), 'Fri night');
  assert.equal(trustedUntilText('nonsense'), '');
});

test('tokens: claims are read only after the signature is checked', async () => {
  const claims = await verifyAccessToken(await token(), [pub]);
  assert.equal(claims.sub, USER);
  assert.equal(claims.session_id, SESSION);
  await assert.rejects(verifyAccessToken(await token(), []));
  await assert.rejects(verifyAccessToken(await token(), [{ ...pub, kid: 'key-2' }]));
});

test('mail: local mail only to the local catcher; online only with Resend settings; every email has a plain-text part', async () => {
  assert.throws(() => mailer({ MAIL_DRIVER: 'mailpit', MAILPIT_URL: 'https://evil.example' }));
  assert.throws(() => mailer({ MAIL_DRIVER: 'mailpit' }));
  assert.throws(() => mailer({}), /RESEND_API_KEY/);
  assert.throws(() => mailer({ MAIL_DRIVER: 'smtp' }));
  const seen: { url: string; init: RequestInit }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  await mailer({ RESEND_API_KEY: 're_test', MAIL_FROM: 'VSR Lab <login@mail.example.org>' }, fakeFetch)({ to: EMAIL, subject: 'S', text: 'Line <1>\n\nLine 2' });
  assert.equal(seen[0].url, 'https://api.resend.com/emails');
  assert.equal(new Headers(seen[0].init.headers).get('authorization'), 'Bearer re_test');
  const body = JSON.parse(String(seen[0].init.body));
  assert.deepEqual(body.to, [EMAIL]);
  assert.equal(body.text, 'Line <1>\n\nLine 2');
  assert.match(body.html, /Line &lt;1&gt;/, 'the HTML part is escaped');
  assert.match(htmlOf('a'), /^<!doctype html>/);
  const failing = (async () => new Response('{}', { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(mailer({ RESEND_API_KEY: 're_test', MAIL_FROM: 'x@example.org' }, failing)({ to: EMAIL, subject: 'S', text: 'T' }));
});
