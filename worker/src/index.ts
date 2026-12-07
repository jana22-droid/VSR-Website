// The gatekeeper (build context E1): a small program that runs on Cloudflare in front of the website.
//
// It only answers addresses that start with /api/ (Cloudflare serves every other address straight from the finished
// website files, without starting this code):
//   * the sign-in endpoints and /api/me, /api/dashboard, /api/presence (auth.ts; build context C4, C5, D4, D12);
//   * editing and publishing: /api/publish/read, /api/publish/photo, /api/publish, /api/publish/<id> and
//     /api/changes (publish.ts, wired in auth.ts; D5);
//   * /api/public/presence, the public status dots, kept for 30 seconds (presence.ts; PRES-5);
//   * /api/csp-report, where browsers report anything the page policy blocked (logged without personal data);
//   * every other /api/ address answers "not found".
import { handleAuth, type AuthDeps, type AuthEnv } from './auth.ts';
import { json, SECURITY_HEADERS } from './http.ts';
import { forgetPublicPresence, PUBLIC_PRESENCE, publicPresence, type PresenceDeps } from './presence.ts';

export { json, SECURITY_HEADERS };

/** What Cloudflare hands the gatekeeper: the website's files (wrangler.jsonc, "assets"), settings and secrets. */
export interface Env extends AuthEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const REPORT_TYPES = /^application\/(csp-report|reports\+json)\b/i;

/** One line per report: the rule, the blocked kind or site (never a full address), and the page. */
export function reportLines(body: unknown): string[] {
  const items: Record<string, unknown>[] = [];
  if (Array.isArray(body)) {
    for (const r of body.slice(0, 20)) if (r && typeof r === 'object' && (r as { type?: string }).type === 'csp-violation') items.push((r as { body?: Record<string, unknown> }).body ?? {});
  } else if (body && typeof body === 'object' && (body as Record<string, unknown>)['csp-report']) {
    items.push((body as Record<string, Record<string, unknown>>)['csp-report']);
  }
  const word = (v: unknown) => (typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v) ? v : '?');
  const site = (v: unknown) => {
    if (typeof v !== 'string' || !v) return '?';
    if (/^[a-z-]{1,30}$/.test(v)) return v; // inline, eval, trusted-types-sink, …
    try {
      const u = new URL(v);
      return /^https?:$/.test(u.protocol) ? u.origin : u.protocol.replace(':', '');
    } catch {
      return '?';
    }
  };
  const page = (v: unknown) => {
    try {
      return new URL(String(v)).pathname.replace(/[^\w/.-]/g, '').slice(0, 80) || '/';
    } catch {
      return '?';
    }
  };
  return items.map((r) => `csp ${word(r.effectiveDirective ?? r['effective-directive'] ?? r['violated-directive'])} `
    + `${site(r.blockedURL ?? r['blocked-uri'])} on ${page(r.documentURL ?? r['document-uri'])}`);
}

const REPORT_MAX = 16_384; // bytes: a report is small; anything bigger is not read further

/** The body as text, or null once it passes `max` bytes (reading stops there, so a huge body is never held). */
async function cappedText(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') || '0') > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return new TextDecoder().decode(all);
}

async function cspReport(request: Request, env: Env, log: (line: string) => void): Promise<Response> {
  const done = () => new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'method', message: 'Use POST.' }, 405, { Allow: 'POST' });
  if (!REPORT_TYPES.test(request.headers.get('content-type') || '')) return json({ error: 'bad_input', message: 'Not a report.' }, 400);
  const ip = (request.headers.get('cf-connecting-ip') || 'unknown').slice(0, 64);
  if (env.API_LIMIT && !(await env.API_LIMIT.limit({ key: ip })).success) return done();
  const text = await cappedText(request, REPORT_MAX);
  if (text !== null) {
    try {
      for (const line of reportLines(JSON.parse(text)).slice(0, 5)) log(line);
    } catch {
      // not JSON: ignored
    }
  }
  return done();
}

export async function handle(request: Request, env: Env, deps: AuthDeps & PresenceDeps = {}): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    if (pathname === '/api/csp-report') return cspReport(request, env, deps.log ?? ((l) => console.log(l)));
    if (pathname === PUBLIC_PRESENCE) return publicPresence(request, env, deps);
    const answer = await handleAuth(request, env, { afterSwitch: (r) => forgetPublicPresence(r, deps), ...deps });
    if (answer) return answer;
    return json({ error: 'not_found', message: 'There is nothing at this address.' }, 404);
  }
  // Not reached while run_worker_first only lists /api/*, but kept so that a wider setting can never break the site.
  return env.ASSETS.fetch(request);
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env);
  },
};
