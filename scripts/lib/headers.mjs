// Security and caching headers for the Cloudflare site (build context C8 and E2).
//
// The build writes them to _site/_headers. Cloudflare reads that file when the site is published and adds the
// headers to every file it serves; the file itself is never served. (GitHub Pages ignores it, so the build of the
// GitHub Pages copy leaves it out.) The Worker's own answers (/api/...) set the same security headers in code,
// because this file only applies to files.
//
// The Content Security Policy (CSP) tells the browser which scripts, styles, pictures and fonts the site may use.
// It starts as "report only": the browser obeys nothing yet, it only notes what it would have blocked. Once a stage
// has run without a single report, the next stage switches it on (build context C8).
import crypto from 'node:crypto';

// Cloudflare's limits for _headers: at most 100 rules and 2,000 characters per line.
export const MAX_RULES = 100;
export const MAX_LINE = 2000;

/** The CSP form of a SHA-256 hash of some text: 'sha256-…'. */
export const cspHash = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/**
 * The hashes of every inline <script> and <style> element in the given HTML texts: the CSP allows exactly these
 * and no other inline code. Scripts loaded from a file (src="…") need no hash, and data blocks such as JSON
 * (type="application/ld+json") never run, so neither is counted.
 */
export function inlineHashes(htmls) {
  const scripts = new Set();
  const styles = new Set();
  for (const html of htmls) {
    for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      if (/\bsrc\s*=/i.test(attrs)) continue;
      const type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
      if (type && !/^(module|text\/javascript|application\/javascript)$/i.test(type)) continue;
      scripts.add(cspHash(body));
    }
    for (const [, body] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) styles.add(cspHash(body));
  }
  return { scripts: [...scripts].sort(), styles: [...styles].sort() };
}

/**
 * The policy (build context C8), with two changes the site needs, both explained in docs/SECURITY.md:
 *  - base-uri 'self' instead of 'none': every page uses <base href> so that it works in any folder;
 *  - style-src-attr 'unsafe-inline': the pages use small style="…" attributes (animation delays, picture shapes);
 *    style elements still need an exact hash (style-src-elem).
 * upgrade-insecure-requests joins when the policy is switched on: browsers ignore it in a report-only policy
 * (and say so in the console). Every address is already https, and HSTS makes browsers use https anyway.
 */
export function contentSecurityPolicy({ scripts = [], styles = [] } = {}) {
  const with_ = (base, hashes) => [base, ...hashes].join(' ');
  return [
    "default-src 'self'",
    with_("script-src 'self'", [...scripts, 'https://challenges.cloudflare.com']),
    with_("style-src 'self'", styles),
    with_("style-src-elem 'self'", styles),
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    'frame-src https://challenges.cloudflare.com',
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** The security headers every answer carries (the Worker uses the same list for its own answers). */
export function securityHeaders(csp) {
  return {
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'Content-Security-Policy-Report-Only': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
  };
}

// Files whose names carry a fingerprint of their content (the build changes the name whenever the content
// changes), so a browser may keep them for a year without asking again.
export const IMMUTABLE = ['/img/*', '/js/*', '/css/*', '/fonts/*.woff2'];
export const YEAR = 'public, max-age=31536000, immutable';

/**
 * The text of _site/_headers. Pages and everything else keep Cloudflare's default
 * "public, max-age=0, must-revalidate": the browser checks with the server each time (a tiny "not changed"
 * answer when nothing changed), so an update shows at once.
 */
export function headersFile(csp) {
  const block = (path, headers, unset = []) => [path, ...unset.map((h) => `  ! ${h}`), ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`)].join('\n');
  const rules = [
    block('/*', securityHeaders(csp)),
    ...IMMUTABLE.map((p) => block(p, { 'Cache-Control': YEAR })),
    // signed-in pages (later stages): never stored, and no address passed on to other sites
    block('/profile/*', { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }, ['Referrer-Policy']),
    // the test site and pull-request previews on workers.dev stay out of search engines; the real address does not match
    block('https://:worker.:account.workers.dev/*', { 'X-Robots-Tag': 'noindex' }),
  ];
  const text = [
    '# Made by scripts/build.mjs (scripts/lib/headers.mjs) on every build: do not edit by hand.',
    '# Cloudflare adds these headers to the files it serves (build context C8 and E2).',
    '',
    rules.join('\n\n'),
    '',
  ].join('\n');
  if (rules.length > MAX_RULES) throw new Error(`_headers has ${rules.length} rules; Cloudflare allows ${MAX_RULES}`);
  const long = text.split('\n').find((l) => l.length > MAX_LINE);
  if (long) throw new Error(`_headers has a line of ${long.length} characters; Cloudflare allows ${MAX_LINE}: ${long.slice(0, 80)}…`);
  return text;
}
