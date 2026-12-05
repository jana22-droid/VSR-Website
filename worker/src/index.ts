// The gatekeeper (build context E1): a small program that runs on Cloudflare in front of the website.
//
// It only answers addresses that start with /api/ (Cloudflare serves every other address straight from the finished
// website files, without starting this code):
//   * the sign-in endpoints and /api/me, /api/dashboard (auth.ts; build context C4, C5, D12);
//   * /api/csp-report, where browsers report anything the page policy blocked (logged without personal data);
//   * every other /api/ address answers "not found".
import { handleAuth, type AuthDeps, type AuthEnv } from './auth.ts';
import { json, SECURITY_HEADERS } from './http.ts';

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

async function cspReport(request: Request, env: Env, log: (line: string) => void): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method', message: 'Use POST.' }, 405, { Allow: 'POST' });
  if (!REPORT_TYPES.test(request.headers.get('content-type') || '')) return json({ error: 'bad_input', message: 'Not a report.' }, 400);
  const ip = (request.headers.get('cf-connecting-ip') || 'unknown').slice(0, 64);
  if (env.API_LIMIT && !(await env.API_LIMIT.limit({ key: ip })).success) return new Response(null, { status: 204, headers: SECURITY_HEADERS });
  const text = await request.text();
  if (text.length <= 16_384) {
    try {
      for (const line of reportLines(JSON.parse(text)).slice(0, 5)) log(line);
    } catch {
      // not JSON: ignored
    }
  }
  return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' } });
}

export async function handle(request: Request, env: Env, deps: AuthDeps = {}): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    if (pathname === '/api/csp-report') return cspReport(request, env, deps.log ?? ((l) => console.log(l)));
    const answer = await handleAuth(request, env, deps);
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
