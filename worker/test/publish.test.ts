// Unit tests for the gatekeeper's publishing endpoints (worker/src/publish.ts, wired in auth.ts), with a fake Supabase:
// the publish and publish-status server functions and the database's recent_changes(). What the functions themselves
// do is tested in tests/functions/publish.test.ts; the whole path end to end in tests/e2e.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Env } from '../src/index.ts';
import { MAX_BODY, resetBuildCommit } from '../src/publish.ts';
import { seal, SESSION_COOKIE, type Session } from '../src/session.ts';
import { resetKeyCache } from '../src/supabase.ts';
import { toB64url } from '../../supabase/functions/_shared/core.ts';

const enc = new TextEncoder();
const SITE = 'https://vsr.example';
const SB = 'http://127.0.0.1:54321';
const USER = 'a0000000-0000-4000-8000-000000000003';
const SID = 'c0000000-0000-4000-8000-000000000003';
const JOB = 'f0000000-0000-4000-8000-000000000001';
const BUILD = 'b'.repeat(40);
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
const clock = Date.parse('2026-12-07T05:30:00Z');

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' };

async function token() {
  const t = Math.floor(clock / 1000);
  const h = toB64url(enc.encode(JSON.stringify({ alg: 'ES256', kid: 'k1', typ: 'JWT' })));
  const p = toB64url(enc.encode(JSON.stringify({ sub: USER, session_id: SID, email: 'phd@example.com', aud: 'authenticated', role: 'authenticated', iat: t, exp: t + 900 })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${toB64url(sig)}`;
}
const AT = await token();
const session: Session = { v: 1, at: AT, rt: 'rt-1', uid: USER, sid: SID, em: 'phd@example.com', iat: clock, seen: clock, su: 0 };
const COOKIE = `${SESSION_COOKIE}=${await seal(session, KEY)}`;

type Call = { path: string; body: Record<string, unknown>; auth: string; gateway: string | null };

/** A fake Supabase; `answer` decides what the publish functions say. */
function world(answer: (name: string, body: Record<string, unknown>) => [number, unknown] = () => [200, { ok: true }],
               page = `<!doctype html><meta name="build-commit" content="${BUILD}"><title>x</title>`) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const pages: string[] = [];
  const env: Env = {
    ASSETS: { fetch: async (r: Request) => { pages.push(new URL(r.url).pathname); return new Response(page, { status: 200 }); } },
    SESSION_KEY: KEY, GATEWAY_SECRET: 'g'.repeat(40), SUPABASE_URL: SB, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_testtesttest',
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const out = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/auth/v1/.well-known/jwks.json') return out(200, { keys: [jwk] });
    calls.push({ path: url.pathname, body, auth: (headers.get('authorization') || '').replace(/^Bearer /, ''), gateway: headers.get('x-vsr-gateway') });
    const fn = url.pathname.match(/^\/functions\/v1\/(publish|publish-status)$/);
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(recent_changes)$/);
    if (fn || rpc) {
      const [status, data] = answer((fn ?? rpc)![1], body);
      return out(status, data);
    }
    throw new Error(`unexpected call ${url.pathname}`);
  }) as typeof fetch;

  async function ask(path: string, body?: unknown, extra: { method?: string; cookie?: boolean; headers?: Record<string, string> } = {}) {
    const method = extra.method ?? (body === undefined ? 'GET' : 'POST');
    const headers: Record<string, string> = {
      'x-vsr': '1', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.7',
      ...(extra.cookie === false ? {} : { cookie: COOKIE }),
      ...(method === 'GET' ? {} : { origin: SITE, 'content-type': 'application/json' }),
      ...(extra.headers ?? {}),
    };
    const req = new Request(`${SITE}${path}`, { method, headers, body: method === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    const res = await handle(req, env, { fetch: fetchFn, now: () => clock, log: (l) => { logs.push(l); } });
    return { res, body: await res.json() as Record<string, unknown> };
  }
  return { ask, calls, logs, pages };
}

test.beforeEach(() => {
  resetKeyCache();
  resetBuildCommit();
});

test('the editor, a photo and the tray go to the publish function, with the gateway secret and the user\'s own token', async () => {
  const w = world((name, b) => [200, { name, echo: b }]);
  const read = await w.ask('/api/publish/read', { target: { member: 'me' } });
  assert.equal(read.res.status, 200);
  assert.deepEqual(read.body, { name: 'publish', echo: { action: 'read', target: { member: 'me' } } });
  const photo = await w.ask('/api/publish/photo', { data: 'AAAA' });
  assert.deepEqual(photo.body.echo, { action: 'photo', data: 'AAAA' });
  const changes = [{ target: { pi: true }, field: 'bio', was: 'a', value: 'b' }];
  const pub = await w.ask('/api/publish', { changes });
  assert.deepEqual(pub.body.echo, { action: 'publish', changes });
  for (const c of w.calls) {
    assert.equal(c.path, '/functions/v1/publish');
    assert.equal(c.gateway, 'g'.repeat(40), 'the gateway secret goes along');
    assert.equal(c.auth, AT, 'and the user\'s own token (the function and the database check who it is)');
  }
  assert.equal(read.res.headers.get('cache-control'), 'no-store');
});

test('targets are a member card, "me" or the PI page, never a file; requests are checked strictly', async () => {
  const w = world();
  for (const target of [{ path: 'members/2025/x.txt' }, { member: 'me', pi: true }, { pi: false }, { member: 'x'.repeat(81) }, 'me', null, ['me']]) {
    const r = await w.ask('/api/publish/read', { target });
    assert.equal(r.res.status, 400, JSON.stringify(target));
  }
  assert.equal((await w.ask('/api/publish/read', { target: { member: 'me' }, extra: 1 })).res.status, 400, 'no unknown fields');
  assert.equal((await w.ask('/api/publish', { changes: 'all' })).res.status, 400, 'changes are a list');
  assert.equal((await w.ask('/api/publish/photo', { data: '' })).res.status, 400, 'a photo has data');
  assert.equal((await w.ask('/api/publish/read', 'not json')).res.status, 400);
  assert.equal(w.calls.length, 0, 'nothing reached Supabase');
});

test('size limits: the editor 4 kB, the tray 512 kB, a photo 2.2 MB (1.5 MB as base64)', async () => {
  const w = world();
  const big = (n: number) => 'A'.repeat(n);
  assert.equal((await w.ask('/api/publish/read', { target: { member: big(MAX_BODY.read) } })).res.status, 400);
  const okPhoto = await w.ask('/api/publish/photo', { data: big(Math.ceil(1_572_864 / 3) * 4) });
  assert.equal(okPhoto.res.status, 200, 'a 1.5 MB photo fits');
  assert.equal((await w.ask('/api/publish/photo', { data: big(MAX_BODY.photo) })).res.status, 400, 'a bigger one does not');
  const okTray = await w.ask('/api/publish', { changes: [{ value: big(400_000) }] });
  assert.equal(okTray.res.status, 200);
  assert.equal((await w.ask('/api/publish', { changes: [{ value: big(MAX_BODY.publish) }] })).res.status, 400);
  assert.equal(w.calls.length, 2, 'only the two that fit reached the function');
});

test('signed out, or a forged request: refused before the publish function is asked', async () => {
  const w = world();
  const out = await w.ask('/api/publish', { changes: [] }, { cookie: false });
  assert.equal(out.res.status, 401);
  assert.equal(out.body.error, 'signed_out');
  const forged = await w.ask('/api/publish', { changes: [] }, { headers: { origin: 'https://evil.example' } });
  assert.equal(forged.res.status, 403);
  const noHeader = await w.ask(`/api/publish/${JOB}`, undefined, { headers: { 'x-vsr': '' } });
  assert.equal(noHeader.res.status, 403);
  assert.equal((await w.ask('/api/publish', undefined, { method: 'GET' })).res.status, 405, 'the tray is POST only');
  assert.equal((await w.ask(`/api/publish/${JOB}`, {}, { method: 'POST' })).res.status, 405, 'a job is GET only');
  assert.equal(w.calls.length, 0);
});

test('the function\'s refusals reach the page as they are (plain words, the conflicts, the wait), nothing else', async () => {
  const answers: [number, unknown][] = [
    [409, { error: 'changed', message: 'Someone changed this on GitHub.', conflicts: [{ profile: 'Anu', field: 'About' }], request_id: 'r1', secret: 'x' }],
    [429, { error: 'wait', message: 'You have published 30 times.', wait: 1200 }],
    [503, { error: 'not_set_up', message: 'Publishing is not set up yet.' }],
    [403, { error: 'code_needed', message: 'Please confirm the email code first.' }],
  ];
  let i = 0;
  const w = world(() => answers[i++]);
  const a = await w.ask('/api/publish', { changes: [] });
  assert.equal(a.res.status, 409);
  assert.deepEqual({ ...a.body, request_id: undefined }, {
    error: 'changed', message: 'Someone changed this on GitHub.', conflicts: [{ profile: 'Anu', field: 'About' }], request_id: undefined,
  }, 'only error, message and the known extras; the request id is the gatekeeper\'s own');
  const b = await w.ask('/api/publish', { changes: [] });
  assert.equal(b.res.status, 429);
  assert.equal(b.body.wait, 1200);
  assert.equal((await w.ask('/api/publish', { changes: [] })).body.error, 'not_set_up');
  assert.equal((await w.ask('/api/publish', { changes: [] })).body.error, 'code_needed');
});

test('a broken answer from the function: "not available", and the log says which', async () => {
  const w = world(() => [500, { oops: true }]);
  const r = await w.ask('/api/publish', { changes: [] });
  assert.equal(r.res.status, 503);
  assert.equal(r.body.error, 'unavailable');
  assert.ok(w.logs.some((l) => /publish answered 500/.test(l)));
  const w2 = world(() => [401, {}]);
  assert.equal((await w2.ask('/api/publish/read', { target: { pi: true } })).body.error, 'signed_out', 'a token the function refused: signed out');
});

test('GET /api/publish/<id>: the job, with the commit this website was built from (read once per running copy)', async () => {
  const w = world((name, b) => [200, { job: { id: b.id, status: 'live', name, build: b.build } }]);
  const r = await w.ask(`/api/publish/${JOB}`);
  assert.equal(r.res.status, 200);
  assert.deepEqual(r.body, { job: { id: JOB, status: 'live', name: 'publish-status', build: BUILD } });
  assert.deepEqual(w.calls[0].body, { action: 'status', id: JOB, build: BUILD });
  await w.ask(`/api/publish/${JOB}`);
  assert.deepEqual(w.pages, ['/'], 'the home page was read once');
  for (const bad of [`/api/publish/${JOB.toUpperCase()}`, `/api/publish/${JOB}x`, `/api/publish/${JOB}?build=${BUILD}`, '/api/publish/123']) {
    const x = await w.ask(bad);
    assert.ok([400, 404].includes(x.res.status), bad);
  }
  // a website without the tag (a local build outside git): asked without it, so the job stays "building"
  resetBuildCommit();
  const w2 = world((_, b) => [200, { job: { id: b.id, status: 'building', build: b.build ?? null } }], '<!doctype html><title>x</title>');
  assert.equal((await w2.ask(`/api/publish/${JOB}`)).res.status, 200);
  await w2.ask(`/api/publish/${JOB}`);
  assert.deepEqual(w2.calls[0].body, { action: 'status', id: JOB });
  assert.equal(w2.pages.length, 2, 'an unknown commit is asked for again');
  const missing = world(() => [404, { error: 'not_found', message: 'There is no such publish.' }]);
  assert.equal((await missing.ask(`/api/publish/${JOB}`)).res.status, 404);
});

test('GET /api/changes?before=: "Show more" in Recent changes, through the database\'s own rules', async () => {
  const items = [{ id: JOB, summary: 'Anu Raj updated Anu Raj (About)', status: 'live' }];
  const w = world((name, b) => (name === 'recent_changes' ? [200, { items, more: false, asked: b }] : [500, {}]));
  const r = await w.ask('/api/changes?before=2026-12-07T05:00:00.123456%2B00:00');
  assert.equal(r.res.status, 200);
  assert.deepEqual(r.body, { items, more: false });
  assert.deepEqual(w.calls[0], { path: '/rest/v1/rpc/recent_changes', body: { p_before: '2026-12-07T05:00:00.123456+00:00' }, auth: AT, gateway: null });
  for (const q of ['', '?before=yesterday', '?before=2026-12-07', '?before=2026-12-07T05:00:00Z&x=1', '?after=2026-12-07T05:00:00Z']) {
    assert.equal((await w.ask(`/api/changes${q}`)).res.status, 400, q);
  }
  const w2 = world(() => [403, { code: '42501' }]);
  assert.equal((await w2.ask('/api/changes?before=2026-12-07T05:00:00Z')).body.error, 'code_needed');
});
