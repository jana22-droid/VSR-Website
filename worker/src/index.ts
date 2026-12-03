// The gatekeeper (build context E1): a small program that runs on Cloudflare in front of the website.
//
// Stage 1: it only answers addresses that start with /api/ (Cloudflare serves every other address straight from the
// finished website files, without starting this code). There are no server functions yet, so every /api/ address
// answers "not found". Later stages add sign-in and the dashboard here.

/** What Cloudflare hands the gatekeeper: the website's files (wrangler.jsonc, "assets"). */
export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

// The same security headers the website's files get from _headers (scripts/lib/headers.mjs). _headers only applies
// to files, so the gatekeeper adds them to its own answers. Answers from /api/ are data, never pages, so their policy
// allows nothing at all.
export const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

/** A JSON answer that no browser or cache keeps, with the security headers. */
export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return json({ error: 'not_found', message: 'There is nothing at this address yet.' }, 404);
    }
    // Not reached while run_worker_first only lists /api/*, but kept so that a wider setting can never break the site.
    return env.ASSETS.fetch(request);
  },
};
