// The public status dots (build context D4, PRES-2 to PRES-5, D12): GET /api/public/presence, for anyone.
//
// Who is in right now, for the dots on the PI page, the home page, People and Contact: only logins that chose "Show
// my status on the website" (the database's public_presence(), which also applies the 19:00 rule). The answer holds
// no name, email or id: the Master's status, and for PhDs a 5-letter key that the site's member cards already end
// with (the first 5 hex digits of the SHA-1 of the member file, as scripts/build.mjs names them).
//
// The answer is kept for 30 seconds, so that thousands of visitors cause only a few database reads (PRES-5):
//   1. in this copy of the gatekeeper's memory (Cloudflare runs a few copies per data centre);
//   2. in Cloudflare's cache of the data centre (the Cache API). Cloudflare only keeps it there on the site's own
//      domain: on a *.workers.dev address the Cache API does nothing, and only (1) applies.
// The switch (PATCH /api/presence, auth.ts) clears both after a change (the memory of the copy that made the switch,
// and the cache of its data centre), so the next visitor there gets the new status at once; other copies catch up
// within 30 seconds. Only a database read counts towards the per-address request limit.
// Any problem answers 503, and the page then simply shows no dots (PRES-5).
import { fromOwnPage, missingAuthSettings, type AuthDeps, type AuthEnv } from './auth.ts';
import { json, SECURITY_HEADERS } from './http.ts';
import { supabase } from './supabase.ts';

export const PUBLIC_PRESENCE = '/api/public/presence';
export const FRESH_SECONDS = 30;
const RETRY_AFTER_FAILURE = 10_000; // ms: after a failed read, this copy waits before asking the database again
export const MAX_BYTES = 2048; // PRES-5: the answer stays under 2 kB

/** The Cache API, as far as the gatekeeper uses it (injected in tests). */
export interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
}
export interface PresenceDeps extends AuthDeps {
  cache?: EdgeCache | null;
}

const MEMBER_FILE = /^members\/[0-9]{4}\/[^/\u0000-\u001f\u007f]+\.txt$/;

/** The key of a member's card: the first 5 hex digits of the SHA-1 of the member file (scripts/build.mjs). */
export async function memberKey(memberPath: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(memberPath)));
  return [...digest.slice(0, 3)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 5);
}

/** "2026-12-06T05:12Z": the minute is all the page shows ("since 10:42"). */
function minute(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16) + 'Z' : null;
}

type Row = { member_path?: unknown; is_master?: unknown; status?: unknown; since?: unknown };
type Dot = { in: boolean; since: string };

/** The answer for the rows of public_presence(): {"pi": dot, "people": {key: dot}}, never over MAX_BYTES. */
export async function presenceBody(rows: unknown): Promise<string> {
  const out: { pi?: Dot; people: Record<string, Dot> } = { people: {} };
  const people: [string, Dot][] = [];
  for (const r of Array.isArray(rows) ? rows as Row[] : []) {
    if (!r || typeof r !== 'object' || (r.status !== 'in' && r.status !== 'out')) continue;
    const since = minute(r.since);
    if (!since) continue;
    const dot = { in: r.status === 'in', since };
    if (r.is_master === true) out.pi ??= dot;
    else if (typeof r.member_path === 'string' && MEMBER_FILE.test(r.member_path)) people.push([await memberKey(r.member_path), dot]);
  }
  people.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  // two member files with the same key would put a dot on the wrong card: neither is shown
  const seen = new Map<string, number>();
  for (const [k] of people) seen.set(k, (seen.get(k) ?? 0) + 1);
  for (const [k, dot] of people) if (seen.get(k) === 1) out.people[k] = dot;
  let body = JSON.stringify(out);
  const keys = Object.keys(out.people);
  while (body.length > MAX_BYTES && keys.length) {
    delete out.people[keys.pop() as string];
    body = JSON.stringify(out);
  }
  return body;
}

// what this copy of the gatekeeper remembers: the last answer read from the database, and when
let memo: { at: number; body: string } | null = null;
let failedAt = -Infinity;

/** Forgets the remembered answer (tests, and after a switch). */
export function resetPresenceMemo() {
  memo = null;
  failedAt = -Infinity;
}

function defaultCache(): EdgeCache | null {
  const c = (globalThis as { caches?: { default?: EdgeCache } }).caches;
  return c && c.default ? c.default : null;
}
const cacheKey = (url: URL) => new Request(url.origin + PUBLIC_PRESENCE, { method: 'GET' });

/** After a switch: this copy and this data centre's cache forget the answer (best effort). */
export async function forgetPublicPresence(request: Request, deps: PresenceDeps = {}): Promise<void> {
  memo = null;
  const cache = deps.cache === undefined ? defaultCache() : deps.cache;
  try {
    await cache?.delete(cacheKey(new URL(request.url)));
  } catch {
    // the copy in the cache ends after 30 seconds anyway
  }
}

const answer = (body: string) => new Response(body, {
  status: 200,
  headers: { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const unavailable = () => json({ error: 'unavailable', message: 'Not available just now.' }, 503);

export async function publicPresence(request: Request, env: AuthEnv, deps: PresenceDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== 'GET') return json({ error: 'method', message: 'Use GET.' }, 405, { Allow: 'GET' });
  // one address only: anything added to it would only be a way around the cache
  if (url.search) return json({ error: 'bad_input', message: 'The request was not understood.' }, 400);
  if (!fromOwnPage(request, url)) return json({ error: 'forbidden', message: 'This request is not allowed.' }, 403);
  if (missingAuthSettings(env).length) return json({ error: 'not_set_up', message: 'Not set up yet.' }, 503);
  if (env.MAINTENANCE === 'on') return unavailable();
  const now = deps.now ? deps.now() : Date.now();
  if (memo && now - memo.at >= 0 && now - memo.at < FRESH_SECONDS * 1000) return answer(memo.body);
  const cache = deps.cache === undefined ? defaultCache() : deps.cache;
  const key = cacheKey(url);
  try {
    const hit = await cache?.match(key);
    if (hit && hit.ok) return answer(await hit.text());
  } catch {
    // no cache just now: read from the database
  }
  if (now - failedAt >= 0 && now - failedAt < RETRY_AFTER_FAILURE) return unavailable();
  const ip = (request.headers.get('cf-connecting-ip') || 'unknown').slice(0, 64);
  if (env.API_LIMIT && !(await env.API_LIMIT.limit({ key: ip })).success) {
    return json({ error: 'wait', message: 'Too many requests.' }, 429);
  }
  const log = deps.log ?? ((line: string) => console.log(line));
  let body: string;
  try {
    const sb = supabase(env as Parameters<typeof supabase>[0], deps.fetch ?? fetch, 'presence', () => now);
    const r = await sb.publicRpc('public_presence');
    if (r.status !== 200 || !Array.isArray(r.data.value)) throw new Error(`public_presence answered ${r.status}`);
    body = await presenceBody(r.data.value);
  } catch (e) {
    failedAt = now;
    log(`api ${PUBLIC_PRESENCE} failed: ${(e as Error).message}`);
    return unavailable();
  }
  memo = { at: now, body };
  try {
    await cache?.put(key, new Response(body, {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${FRESH_SECONDS}` },
    }));
  } catch {
    // kept in memory all the same
  }
  return answer(body);
}
