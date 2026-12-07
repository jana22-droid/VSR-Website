// Unit tests for the security and caching headers (scripts/lib/headers.mjs) that the build writes to _site/_headers
// for Cloudflare. The live check of a running copy is scripts/check-headers.mjs. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { cspHash, inlineHashes, contentSecurityPolicy, securityHeaders, headersFile, headersOfRule, liveSetting, PERMISSIONS, IMMUTABLE, YEAR, MAX_LINE } from '../../scripts/lib/headers.mjs';

test('cspHash gives the SHA-256 form browsers expect', () => {
  // the well-known hash of empty text, and of a short script (checked against Chrome's own report)
  assert.equal(cspHash(''), "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='");
  assert.equal(cspHash('alert(1)'), "'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='");
});

test('inlineHashes counts each inline script and style once, and nothing loaded from a file', () => {
  const page = `<!doctype html><script>a()</script><script type="module" src="js/app.1234abcd.js"></script>
    <script type="module">b()</script><script type="application/ld+json">{"x":1}</script>
    <style>p{}</style><svg><style>.d{}</style></svg><SCRIPT>a()</SCRIPT>`;
  const { scripts, styles } = inlineHashes([page, '<script>a()</script>']);
  assert.deepEqual(scripts, [cspHash('a()'), cspHash('b()')].sort());
  assert.deepEqual(styles, [cspHash('p{}'), cspHash('.d{}')].sort());
  assert.deepEqual(inlineHashes(['<p>no code here</p>']), { scripts: [], styles: [] });
});

test('the policy blocks everything except the site itself: nothing inline without a hash, no eval, no framing', () => {
  const csp = contentSecurityPolicy({ scripts: [cspHash('a()')], styles: [cspHash('p{}')] });
  const dir = Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
  assert.deepEqual(dir['default-src'], ["'none'"]);
  assert.deepEqual(dir['script-src'], ["'self'", cspHash('a()')]);
  // style-src is read only by browsers that know neither style-src-elem nor style-src-attr (old Safari and Firefox)
  assert.deepEqual(dir['style-src'], ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(dir['style-src-elem'], ["'self'", cspHash('p{}')]);
  assert.deepEqual(dir['style-src-attr'], ["'unsafe-inline'"]);
  assert.deepEqual(dir['img-src'], ["'self'"]);
  for (const d of ['font-src', 'connect-src', 'manifest-src', 'worker-src', 'base-uri', 'form-action']) assert.deepEqual(dir[d], ["'self'"], d);
  assert.deepEqual(dir['frame-ancestors'], ["'none'"]);
  assert.deepEqual(dir['object-src'], ["'none'"]);
  assert.deepEqual(dir['require-trusted-types-for'], ["'script'"]);
  assert.deepEqual(dir['trusted-types'], ['vsr']);
  assert.deepEqual(dir['upgrade-insecure-requests'], []);
  assert.deepEqual(dir['report-uri'], ['/api/csp-report'], 'blocked things are reported to the gatekeeper');
  // no frames, no outside addresses (Cloudflare's bot check is listed only when signing in is switched on)
  assert.equal(dir['frame-src'], undefined);
  assert.doesNotMatch(csp, /https?:|data:|blob:|\*/);
  for (const d of ['script-src', 'style-src-elem', 'default-src']) {
    assert.ok(!dir[d].includes("'unsafe-inline'") && !dir[d].includes("'unsafe-eval'"), d);
  }
  assert.doesNotMatch(csp, /'unsafe-eval'|'unsafe-hashes'|'strict-dynamic'/);
});

test('with signing in switched on, the policy adds exactly Cloudflare\'s bot check: its script and its frame', () => {
  const plain = contentSecurityPolicy({ scripts: [cspHash('a()')], styles: [cspHash('p{}')] });
  const csp = contentSecurityPolicy({ scripts: [cspHash('a()')], styles: [cspHash('p{}')], turnstile: true });
  const dir = Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
  assert.deepEqual(dir['script-src'], ["'self'", 'https://challenges.cloudflare.com', cspHash('a()')]);
  assert.deepEqual(dir['frame-src'], ['https://challenges.cloudflare.com']);
  assert.deepEqual(dir['connect-src'], ["'self'"]);
  const rest = (p) => p.split('; ').filter((d) => !/^(script-src|frame-src) /.test(d));
  assert.deepEqual(rest(csp), rest(plain), 'nothing else changes');
  assert.equal((csp.match(/https:/g) || []).length, 2);
});

test('the security headers: OWASP\'s list, with the policy switched on and no HSTS preload before the launch', () => {
  const h = securityHeaders('P');
  assert.equal(h['Content-Security-Policy'], 'P');
  assert.equal(h['Content-Security-Policy-Report-Only'], undefined);
  assert.equal(h['Strict-Transport-Security'], 'max-age=63072000; includeSubDomains');
  assert.equal(h['X-Frame-Options'], 'DENY');
  assert.equal(h['X-Content-Type-Options'], 'nosniff');
  assert.equal(h['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(h['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(h['Cross-Origin-Embedder-Policy'], undefined, 'it would block the bot check frame (C8 leaves it out)');
  assert.equal(h['Cross-Origin-Resource-Policy'], 'same-origin');
  assert.equal(h['X-DNS-Prefetch-Control'], 'off');
  assert.equal(h['X-Permitted-Cross-Domain-Policies'], 'none');
  assert.equal(h['Permissions-Policy'], PERMISSIONS);
  assert.equal(Object.keys(h).length, 10);
});

test('Permissions-Policy: every feature off except copying to the clipboard from the site itself', () => {
  const parts = PERMISSIONS.split(', ');
  const owasp = ['accelerometer', 'autoplay', 'camera', 'cross-origin-isolated', 'display-capture', 'encrypted-media', 'fullscreen',
    'geolocation', 'gyroscope', 'keyboard-map', 'magnetometer', 'microphone', 'midi', 'payment', 'picture-in-picture',
    'publickey-credentials-get', 'screen-wake-lock', 'sync-xhr', 'usb', 'web-share', 'xr-spatial-tracking', 'clipboard-read',
    'clipboard-write', 'gamepad', 'hid', 'idle-detection', 'serial', 'unload', 'local-fonts', 'bluetooth', 'compute-pressure'];
  const named = parts.map((p) => p.split('=')[0]);
  assert.deepEqual([...named].sort(), [...owasp].sort(), 'OWASP\'s list without interest-cohort');
  assert.equal(new Set(named).size, named.length, 'each feature once');
  for (const p of parts) assert.equal(p, p.startsWith('clipboard-write=') ? 'clipboard-write=(self)' : `${p.split('=')[0]}=()`);
});

// reads the rules the way Cloudflare does: a line starting with / or https:// opens a rule, indented lines are headers
const rulesOf = (text) => {
  const rules = {};
  let cur = null;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (/^(\/|https:\/\/)/.test(line)) rules[(cur = line.trim())] = {};
    else if (line.trim().startsWith('! ')) rules[cur]['!' + line.trim().slice(2)] = true;
    else { const i = line.indexOf(':'); rules[cur][line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  }
  return rules;
};

test('the _headers file before the launch: security headers and noindex on every address, a year only for fingerprinted files', () => {
  const csp = contentSecurityPolicy({ scripts: [cspHash('a()')] });
  for (const rules of [rulesOf(headersFile(csp)), rulesOf(headersFile(csp, { live: false }))]) {
    // no separate workers.dev rule: the first rule covers it, and a second one would send "noindex, noindex"
    assert.deepEqual(Object.keys(rules), ['/*', ...IMMUTABLE, '/profile/*', '/account/*']);
    assert.deepEqual(rules['/*'], { ...securityHeaders(csp), 'X-Robots-Tag': 'noindex' });
    for (const p of IMMUTABLE) assert.deepEqual(rules[p], { 'Cache-Control': YEAR });
    for (const p of ['/profile/*', '/account/*']) assert.deepEqual(rules[p], { '!Referrer-Policy': true, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  }
});

test('the _headers file after the launch: security headers everywhere, a year only for fingerprinted files, noindex only on workers.dev', () => {
  const csp = contentSecurityPolicy({ scripts: [cspHash('a()')] });
  const rules = rulesOf(headersFile(csp, { live: true }));
  assert.deepEqual(Object.keys(rules), ['/*', ...IMMUTABLE, '/profile/*', '/account/*', 'https://:worker.:account.workers.dev/*']);
  assert.deepEqual(rules['/*'], securityHeaders(csp));
  // pages keep Cloudflare's default (checked every time): the catch-all rule must not set a cache time
  assert.equal(rules['/*']['Cache-Control'], undefined);
  for (const p of IMMUTABLE) assert.deepEqual(rules[p], { 'Cache-Control': YEAR });
  for (const p of ['/profile/*', '/account/*']) assert.deepEqual(rules[p], { '!Referrer-Policy': true, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  assert.deepEqual(rules['https://:worker.:account.workers.dev/*'], { 'X-Robots-Tag': 'noindex' });
  // each rule has at most one *, as Cloudflare requires
  for (const p of Object.keys(rules)) assert.ok((p.match(/\*/g) || []).length <= 1, p);
});

test('the launch switch (SITE_LIVE): only "on" opens the site to search engines; a typo stops the build', () => {
  for (const v of [undefined, null, '', '  ', 'off', 'OFF', ' Off ']) assert.equal(liveSetting(v), false, String(v));
  for (const v of ['on', 'ON', ' On ']) assert.equal(liveSetting(v), true, v);
  for (const v of ['yes', 'true', '1', 'onn', 'live', 'of']) assert.throws(() => liveSetting(v), /SITE_LIVE must be "on" or "off"/, v);
});

test('headersOfRule reads back exactly what headersFile wrote (the header check waits for these)', () => {
  const csp = contentSecurityPolicy({ scripts: [cspHash('a()')], styles: [cspHash('b{}')] });
  assert.deepEqual(headersOfRule(headersFile(csp, { live: true })), securityHeaders(csp));
  assert.deepEqual(headersOfRule(headersFile(csp, { live: false })), { ...securityHeaders(csp), 'X-Robots-Tag': 'noindex' });
  const text = headersFile(csp);
  assert.deepEqual(headersOfRule(text, '/profile/*'), { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  assert.deepEqual(headersOfRule(text, '/account/*'), { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  assert.deepEqual(headersOfRule(text, '/js/*'), { 'Cache-Control': YEAR });
  assert.deepEqual(headersOfRule(text, '/nothing/*'), {});
  assert.deepEqual(headersOfRule(''), {});
});

test('_headers refuses a line longer than Cloudflare reads, instead of publishing a broken policy', () => {
  const many = Array.from({ length: 40 }, (_, i) => cspHash(`s${i}`));
  assert.throws(() => headersFile(contentSecurityPolicy({ scripts: many })), new RegExp(`Cloudflare allows ${MAX_LINE}`));
});
