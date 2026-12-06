// The public status dots (worker/src/presence.ts; build context PRES-2 to PRES-5): what visitors get, how long it is
// kept, and that any problem simply means "no dots".
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { handle, type Env } from '../src/index.ts';
import { FRESH_SECONDS, MAX_BYTES, memberKey, presenceBody, resetPresenceMemo, type EdgeCache } from '../src/presence.ts';

const SITE = 'https://vsr.example';
const SB = 'http://127.0.0.1:54321';
const ENV: Env = {
  ASSETS: { fetch: async () => new Response('file') },
  SESSION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1))),
  GATEWAY_SECRET: 'g'.repeat(40),
  SUPABASE_URL: SB,
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_testtesttest',
};
const ROWS = [
  { member_path: null, is_master: true, status: 'in', since: '2026-12-07T05:12:41.123456+00:00' },
  { member_path: 'members/2025/Sharan B.txt', is_master: false, status: 'out', since: '2026-12-06T13:30:00+00:00' },
];

let clock = Date.parse('2026-12-07T05:30:00Z');

/** A fake database and Cloudflare cache; counts what reaches each. */
function world(opts: { rows?: unknown; status?: number; cache?: boolean } = {}) {
  const calls: { url: string; headers: Headers; body: string }[] = [];
  const store = new Map<string, { body: string; headers: Headers }>();
  const logs: string[] = [];
  const cache: EdgeCache = {
    async match(r) { const e = store.get(r.url); return e ? new Response(e.body, { headers: e.headers }) : undefined; },
    async put(r, res) { store.set(r.url, { body: await res.text(), headers: res.headers }); },
    async delete(r) { return store.delete(r.url); },
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers), body: String(init?.body ?? '') });
    if (opts.status && opts.status !== 200) return new Response('{"message":"down"}', { status: opts.status });
    return new Response(JSON.stringify(opts.rows ?? ROWS), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const deps = { fetch: fetchFn, now: () => clock, log: (l: string) => { logs.push(l); }, cache: opts.cache === false ? null : cache };
  async function ask(extra: { method?: string; headers?: Record<string, string>; env?: Partial<Env>; path?: string } = {}) {
    const headers: Record<string, string> = { 'x-vsr': '1', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.7', ...(extra.headers ?? {}) };
    for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k];
    const res = await handle(new Request(`${SITE}${extra.path ?? '/api/public/presence'}`, { method: extra.method ?? 'GET', headers }), { ...ENV, ...(extra.env ?? {}) } as Env, deps);
    const text = await res.text();
    return { res, text, body: text ? JSON.parse(text) : null };
  }
  return { ask, calls, store, logs, deps };
}

test.beforeEach(() => {
  resetPresenceMemo();
  clock = Date.parse('2026-12-07T05:30:00Z');
});

const sha1Key = (p: string) => crypto.createHash('sha1').update(p).digest('hex').slice(0, 5);

test('the answer: the Master\'s status and a 5-letter key per PhD, to the minute; no name, email or id', async () => {
  const w = world();
  const { res, body, text } = await w.ask();
  assert.equal(res.status, 200);
  assert.deepEqual(body, { pi: { in: true, since: '2026-12-07T05:12Z' }, people: { [sha1Key('members/2025/Sharan B.txt')]: { in: false, since: '2026-12-06T13:30Z' } } });
  assert.ok(!/Sharan|members\/|@|a0000000/.test(text), 'nothing that names anyone');
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-store', 'browsers do not keep it: only Cloudflare does, for 30 seconds');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  // the database is asked as a visitor: the publishable key alone, never a user's token
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url, `${SB}/rest/v1/rpc/public_presence`);
  assert.equal(w.calls[0].headers.get('apikey'), ENV.SUPABASE_PUBLISHABLE_KEY);
  assert.equal(w.calls[0].headers.get('authorization'), null);
});

test('the key is the one the site\'s member cards end with (SHA-1 of the member file, as scripts/build.mjs makes it)', async () => {
  for (const p of ['members/2022/Anshuman Bera.txt', 'members/2026/Hibathu Rahma.txt', 'members/2019/Aïsha Ñúñez.txt']) {
    assert.equal(await memberKey(p), sha1Key(p), p);
  }
});

test('kept for 30 seconds: in memory, and in Cloudflare\'s cache for the other copies of the gatekeeper', async () => {
  const w = world();
  await w.ask();
  for (let i = 0; i < 50; i += 1) assert.equal((await w.ask()).res.status, 200);
  assert.equal(w.calls.length, 1, '51 visitors, 1 database read');
  const stored = w.store.get(`${SITE}/api/public/presence`)!;
  assert.equal(stored.headers.get('cache-control'), `public, max-age=${FRESH_SECONDS}`);
  // another copy of the gatekeeper (empty memory) answers from the cache
  resetPresenceMemo();
  assert.equal((await w.ask()).res.status, 200);
  assert.equal(w.calls.length, 1);
  // after 30 seconds this copy reads again (the cache's own copy ends after 30 seconds as well)
  clock += FRESH_SECONDS * 1000;
  w.store.clear();
  await w.ask();
  assert.equal(w.calls.length, 2);
});

test('only one address: anything added to it is refused, so it cannot be used to get round the cache', async () => {
  const w = world();
  for (const path of ['/api/public/presence?x=1', '/api/public/presence?', '/api/public/presence?t=' + Date.now()]) {
    const { res } = await w.ask({ path });
    assert.equal(res.status, path.endsWith('?') ? 200 : 400, path); // a bare "?" is no query at all
  }
  assert.equal(w.calls.length, 1);
});

test('the same doors as every /api/ address: own pages only, GET only, set up, not in maintenance', async () => {
  const w = world();
  assert.equal((await w.ask({ headers: { 'x-vsr': '' } })).res.status, 403);
  assert.equal((await w.ask({ headers: { 'sec-fetch-site': 'cross-site' } })).res.status, 403);
  assert.equal((await w.ask({ headers: { origin: 'https://evil.example' } })).res.status, 403);
  const post = await w.ask({ method: 'POST', headers: { origin: SITE } });
  assert.equal(post.res.status, 405);
  assert.equal(post.res.headers.get('allow'), 'GET');
  assert.equal((await w.ask({ env: { SUPABASE_PUBLISHABLE_KEY: undefined } })).res.status, 503);
  assert.equal((await w.ask({ env: { MAINTENANCE: 'on' } })).res.status, 503);
  assert.equal(w.calls.length, 0, 'none of these reached the database');
});

test('any problem: 503 and no dots; a failed read is not repeated for 10 seconds; nothing personal is logged', async () => {
  const w = world({ status: 500 });
  const { res, body } = await w.ask();
  assert.equal(res.status, 503);
  assert.equal(body.error, 'unavailable');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  await w.ask();
  assert.equal(w.calls.length, 1, 'the database is not hammered while it is down');
  assert.equal(w.store.size, 0, 'a failure is never kept in the cache');
  clock += 10_000;
  await w.ask();
  assert.equal(w.calls.length, 2);
  assert.ok(w.logs.every((l) => !l.includes('203.0.113.7')));
  // an answer that is not a list is a problem too
  resetPresenceMemo();
  assert.equal((await world({ rows: { message: 'odd' } }).ask()).res.status, 503);
});

test('the limit per network address applies only when the database is asked', async () => {
  const w = world();
  let asked = 0;
  const env = { API_LIMIT: { limit: async () => { asked += 1; return { success: asked <= 1 }; } } };
  assert.equal((await w.ask({ env })).res.status, 200);
  for (let i = 0; i < 20; i += 1) assert.equal((await w.ask({ env })).res.status, 200, 'kept answers are not limited');
  assert.equal(asked, 1);
  clock += FRESH_SECONDS * 1000;
  w.store.clear();
  assert.equal((await w.ask({ env })).res.status, 429);
});

test('a switch makes this copy and this data centre forget the kept answer', async () => {
  const { forgetPublicPresence } = await import('../src/presence.ts');
  const w = world();
  await w.ask();
  await forgetPublicPresence(new Request(`${SITE}/api/presence`, { method: 'PATCH' }), w.deps);
  assert.equal(w.store.size, 0);
  await w.ask();
  assert.equal(w.calls.length, 2, 'the next visitor gets the new status straight from the database');
});

test('without Cloudflare\'s cache (a *.workers.dev address), memory alone keeps it', async () => {
  const w = world({ cache: false });
  await w.ask();
  await w.ask();
  assert.equal(w.calls.length, 1);
});

test('the answer stays under 2 kB however many people show their status, and odd rows are left out', async () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ member_path: `members/2026/Member number ${i}.txt`, is_master: false, status: i % 2 ? 'in' : 'out', since: '2026-12-07T05:00:00Z' }));
  const body = await presenceBody([...ROWS, ...many]);
  assert.ok(body.length <= MAX_BYTES, `${body.length} bytes`);
  const parsed = JSON.parse(body);
  assert.deepEqual(parsed.pi, { in: true, since: '2026-12-07T05:12Z' }, 'the Master is never the one left out');
  assert.ok(Object.keys(parsed.people).length > 25);
  const odd = await presenceBody([
    { member_path: '../secret.txt', is_master: false, status: 'in', since: '2026-12-07T05:00:00Z' },
    { member_path: 'members/2025/X.txt', is_master: false, status: 'maybe', since: '2026-12-07T05:00:00Z' },
    { member_path: 'members/2025/Y.txt', is_master: false, status: 'in', since: 'yesterday' },
    { member_path: 'members/2025/Z.txt', is_master: 'yes', status: 'in', since: '2026-12-07T05:00:00Z' },
    null, 7,
  ]);
  assert.deepEqual(JSON.parse(odd), { people: { [sha1Key('members/2025/Z.txt')]: { in: true, since: '2026-12-07T05:00Z' } } });
  assert.equal(await presenceBody({ not: 'a list' }), '{"people":{}}');
});

test('two member files with the same key: neither gets a dot (never a dot on the wrong card)', async () => {
  // find two paths whose keys collide (20 bits: a few thousand tries)
  const seen = new Map<string, string>();
  let pair: [string, string] | null = null;
  for (let i = 0; !pair; i += 1) {
    const p = `members/2026/Person ${i}.txt`;
    const k = sha1Key(p);
    if (seen.has(k)) pair = [seen.get(k)!, p]; else seen.set(k, p);
  }
  const body = JSON.parse(await presenceBody([
    { member_path: pair[0], is_master: false, status: 'in', since: '2026-12-07T05:00:00Z' },
    { member_path: pair[1], is_master: false, status: 'out', since: '2026-12-07T05:00:00Z' },
    { member_path: 'members/2025/Sharan B.txt', is_master: false, status: 'in', since: '2026-12-07T05:00:00Z' },
  ]));
  assert.deepEqual(Object.keys(body.people), [sha1Key('members/2025/Sharan B.txt')]);
});
