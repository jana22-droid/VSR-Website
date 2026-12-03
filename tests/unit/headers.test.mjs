// Unit tests for the security and caching headers (scripts/lib/headers.mjs) that the build writes to _site/_headers
// for Cloudflare. The live check of a running copy is scripts/check-headers.mjs. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { cspHash, inlineHashes, contentSecurityPolicy, securityHeaders, headersFile, IMMUTABLE, YEAR, MAX_LINE } from '../../scripts/lib/headers.mjs';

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

test('the policy follows the plan: nothing inline without a hash, no eval, no framing, no plugins', () => {
  const csp = contentSecurityPolicy({ scripts: [cspHash('a()')], styles: [cspHash('p{}')] });
  const dir = Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
  assert.deepEqual(dir['default-src'], ["'self'"]);
  assert.deepEqual(dir['script-src'], ["'self'", cspHash('a()'), 'https://challenges.cloudflare.com']);
  assert.deepEqual(dir['style-src'], ["'self'", cspHash('p{}')]);
  assert.deepEqual(dir['style-src-elem'], ["'self'", cspHash('p{}')]);
  assert.deepEqual(dir['style-src-attr'], ["'unsafe-inline'"]);
  assert.deepEqual(dir['frame-ancestors'], ["'none'"]);
  assert.deepEqual(dir['object-src'], ["'none'"]);
  assert.deepEqual(dir['base-uri'], ["'self'"]);
  assert.deepEqual(dir['form-action'], ["'self'"]);
  assert.deepEqual(dir['connect-src'], ["'self'"]);
  assert.deepEqual(dir['img-src'], ["'self'", 'data:', 'blob:']);
  for (const d of ['script-src', 'style-src', 'style-src-elem', 'default-src']) {
    assert.ok(!dir[d].includes("'unsafe-inline'") && !dir[d].includes("'unsafe-eval'"), d);
  }
});

test('the security headers are the ones in the plan, with the policy in report-only mode', () => {
  const h = securityHeaders('P');
  assert.equal(h['Content-Security-Policy-Report-Only'], 'P');
  assert.equal(h['Content-Security-Policy'], undefined);
  assert.equal(h['Strict-Transport-Security'], 'max-age=63072000; includeSubDomains; preload');
  assert.equal(h['X-Frame-Options'], 'DENY');
  assert.equal(h['X-Content-Type-Options'], 'nosniff');
  assert.equal(h['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(h['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(h['Cross-Origin-Resource-Policy'], 'same-origin');
  assert.match(h['Permissions-Policy'], /camera=\(\).*microphone=\(\).*geolocation=\(\).*payment=\(\).*usb=\(\)/);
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

test('the _headers file: security headers everywhere, a year only for fingerprinted files, noindex only on workers.dev', () => {
  const csp = contentSecurityPolicy({ scripts: [cspHash('a()')] });
  const rules = rulesOf(headersFile(csp));
  assert.deepEqual(Object.keys(rules), ['/*', ...IMMUTABLE, '/profile/*', 'https://:worker.:account.workers.dev/*']);
  assert.deepEqual(rules['/*'], securityHeaders(csp));
  // pages keep Cloudflare's default (checked every time): the catch-all rule must not set a cache time
  assert.equal(rules['/*']['Cache-Control'], undefined);
  for (const p of IMMUTABLE) assert.deepEqual(rules[p], { 'Cache-Control': YEAR });
  assert.deepEqual(rules['/profile/*'], { '!Referrer-Policy': true, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  assert.deepEqual(rules['https://:worker.:account.workers.dev/*'], { 'X-Robots-Tag': 'noindex' });
  // each rule has at most one *, as Cloudflare requires
  for (const p of Object.keys(rules)) assert.ok((p.match(/\*/g) || []).length <= 1, p);
});

test('_headers refuses a line longer than Cloudflare reads, instead of publishing a broken policy', () => {
  const many = Array.from({ length: 40 }, (_, i) => cspHash(`s${i}`));
  assert.throws(() => headersFile(contentSecurityPolicy({ scripts: many })), new RegExp(`Cloudflare allows ${MAX_LINE}`));
});
