// Security and caching headers for the Cloudflare site (build context C8 and E2).
//
// The build writes them to _site/_headers. Cloudflare reads that file when the site is published and adds the
// headers to every file it serves; the file itself is never served. (GitHub Pages ignores it, so the build of the
// GitHub Pages copy leaves it out.) The Worker's own answers (/api/...) set the same security headers in code,
// because this file only applies to files.
//
// The Content Security Policy (CSP) tells the browser which scripts, styles, pictures and fonts the site may use, and
// the browser blocks everything else. It ran as "report only" through Stage 1 (build context C8) and is switched on
// since 4 December 2026, after every browser test ran without a single report.
//
// The other headers follow OWASP's Secure Headers Project list (ci/headers_add.json, 23 November 2026), with the
// differences explained in docs/SECURITY.md, section 7.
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

/** The name of the site's only Trusted Types policy (src/js/app.js): no other code may turn text into page content. */
export const TRUSTED_TYPES_POLICY = 'vsr';

/**
 * The policy (build context C8). Everything is blocked unless it is listed (default-src 'none'), and only the site
 * itself is listed. The differences from the plan's example, all explained in docs/SECURITY.md, section 7:
 *  - base-uri 'self' instead of 'none': every page uses <base href> so that it works in any folder;
 *  - style-src-attr 'unsafe-inline': the pages use small style="…" attributes (animation delays, picture shapes);
 *    style elements still need an exact hash (style-src-elem). style-src itself is read only by old browsers that
 *    know neither of the two (Safari before 15.4, Firefox before 108), so it allows inline styles for them;
 *  - Cloudflare's bot check (Turnstile, challenges.cloudflare.com: its script and its frame) is listed only when the
 *    build has signing in switched on (turnstile: true), the only part of the site that uses it so far;
 *  - Trusted Types: only the site's own policy may create page content from text, which stops a whole family of
 *    attacks (DOM-based cross-site scripting) in the browsers that support it; the others ignore these two lines.
 */
export const TURNSTILE = 'https://challenges.cloudflare.com';
export const REPORT_PATH = '/api/csp-report';

export function contentSecurityPolicy({ scripts = [], styles = [], turnstile = false } = {}) {
  const with_ = (base, hashes) => [base, ...hashes].join(' ');
  return [
    "default-src 'none'",
    with_(turnstile ? `script-src 'self' ${TURNSTILE}` : "script-src 'self'", scripts),
    "style-src 'self' 'unsafe-inline'",
    with_("style-src-elem 'self'", styles),
    "style-src-attr 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    ...(turnstile ? [`frame-src ${TURNSTILE}`] : []),
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "require-trusted-types-for 'script'",
    `trusted-types ${TRUSTED_TYPES_POLICY}`,
    'upgrade-insecure-requests',
    // browsers report anything the policy blocks to the gatekeeper, which logs the rule and the blocked site only
    `report-uri ${REPORT_PATH}`,
  ].join('; ');
}

/**
 * Browser features no page of the site uses, switched off for the pages and anything they might embed: OWASP's list
 * (ci/headers_add.json, 23 November 2026) with three changes: copying to the clipboard stays allowed for the site
 * itself (the "Copy citation" button), sync-xhr and local-fonts are switched off completely (the site uses neither),
 * and interest-cohort is left out (Chrome removed that feature and reports the name as an error).
 */
export const PERMISSIONS = [
  'accelerometer', 'autoplay', 'bluetooth', 'camera', 'clipboard-read', 'compute-pressure', 'cross-origin-isolated',
  'display-capture', 'encrypted-media', 'fullscreen', 'gamepad', 'geolocation', 'gyroscope', 'hid', 'idle-detection',
  'keyboard-map', 'local-fonts', 'magnetometer', 'microphone', 'midi', 'payment', 'picture-in-picture',
  'publickey-credentials-get', 'screen-wake-lock', 'serial', 'sync-xhr', 'unload', 'usb', 'web-share',
  'xr-spatial-tracking',
].map((f) => `${f}=()`).concat('clipboard-write=(self)').join(', ');

/** The security headers every answer carries (the Worker sends the same, with its own policy, for /api/). */
export function securityHeaders(csp) {
  return {
    // HTTPS only, for two years, on this address and every address under it. "preload" (asking browsers to build
    // the rule in) is added only a week after the launch, once HTTPS on the lab's domain has proved stable (C8).
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': PERMISSIONS,
    'Cross-Origin-Opener-Policy': 'same-origin',
    // (no Cross-Origin-Embedder-Policy: it would block the bot check's frame from Cloudflare, it protects nothing the
    // site has, and the build context's list, C8, leaves it out; docs/SECURITY.md, section 7)
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'X-DNS-Prefetch-Control': 'off',
    'X-Permitted-Cross-Domain-Policies': 'none',
  };
}

// Files whose names carry a fingerprint of their content (the build changes the name whenever the content
// changes), so a browser may keep them for a year without asking again.
export const IMMUTABLE = ['/img/*', '/js/*', '/css/*', '/fonts/*.woff2'];
export const YEAR = 'public, max-age=31536000, immutable';

/**
 * Whether the site has launched (build context E1 and G2, step 9): the repository variable SITE_LIVE = on. Until then
 * every address of the Cloudflare copy, the lab's domain included, tells search engines to stay away (GitHub Pages
 * stays the site people find). After it, only the test address on workers.dev and the previews do. Empty or "off"
 * means not launched; anything else stops the build and the header check, so a typo can neither let the test copy
 * into search results nor hide the real site.
 */
export function liveSetting(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === '' || v === 'off') return false;
  if (v === 'on') return true;
  throw new Error(`SITE_LIVE must be "on" or "off", not "${value}" (docs/CLOUDFLARE.md, section 8)`);
}

/**
 * The text of _site/_headers. Pages and everything else keep Cloudflare's default
 * "public, max-age=0, must-revalidate": the browser checks with the server each time (a tiny "not changed"
 * answer when nothing changed), so an update shows at once. `live` is liveSetting(): before the launch every address
 * gets "X-Robots-Tag: noindex"; after it, only workers.dev.
 */
export function headersFile(csp, { live = false } = {}) {
  const block = (path, headers, unset = []) => [path, ...unset.map((h) => `  ! ${h}`), ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`)].join('\n');
  const rules = [
    // before the launch, "noindex" on every address of this copy (the test address, the previews and the lab's domain)
    block('/*', live ? securityHeaders(csp) : { ...securityHeaders(csp), 'X-Robots-Tag': 'noindex' }),
    ...IMMUTABLE.map((p) => block(p, { 'Cache-Control': YEAR })),
    // signed-in pages (the Profile page, the two password pages): never stored, kept out of search engines, and no
    // address passed on to other sites
    ...['/profile/*', '/account/*'].map((p) => block(p, { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' }, ['Referrer-Policy'])),
    // after the launch, the test site and pull-request previews on workers.dev still stay out of search engines; the
    // lab's domain does not match. (Before it, the first rule covers them already: a second rule would send it twice.)
    ...(live ? [block('https://:worker.:account.workers.dev/*', { 'X-Robots-Tag': 'noindex' })] : []),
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

/**
 * The headers one rule of a _headers text sets ("/*", every file, unless another rule is named): the reverse of
 * headersFile. The header check uses it to tell this build's answers from a previous version's.
 */
export function headersOfRule(text, rule = '/*') {
  const set = {};
  let inRule = false;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) inRule = false;
    else if (!/^\s/.test(line)) inRule = line.trim() === rule;
    else if (inRule) {
      const m = line.match(/^\s+([A-Za-z0-9-]+):\s*(.*)$/);
      if (m) set[m[1]] = m[2].trim();
    }
  }
  return set;
}
