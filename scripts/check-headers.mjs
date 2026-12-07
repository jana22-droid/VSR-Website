// Header check (build context F1, Stage 1): asks a running copy of the Cloudflare site for its pages, files and
// /api/ addresses and checks every security and caching header. Prints one line per check and ends with
// "All N checks passed" or the list of what is wrong (exit code 1).
//
//   npx wrangler dev                                       (the Cloudflare copy on this computer), then:
//   node scripts/check-headers.mjs http://127.0.0.1:8787/
//   node scripts/check-headers.mjs https://vsr-lab.<account>.workers.dev/ --wait 300
//
// --wait N: first wait (up to N seconds) until every page answers, three rounds in a row. A site that Cloudflare
// has only just published can answer "nothing here yet" from some of its servers for the first minute or so, and
// right after an update some servers still answer with the previous version for a few seconds (seen on
// 4 December 2026: two pages had the old headers 8 seconds after the upload). So when the build is on this computer
// (_site/_headers), the wait also lasts until every page, the "not found" page and /api/ send exactly this build's
// headers. The wait only decides when to start: the checks after it are the same, and if the new headers never
// arrive, they fail.
// The site must be at the root of the address (as on Cloudflare), not in a folder as on GitHub Pages.
// On a real Cloudflare address (https://) it also checks the edge settings of the plan (E1): pages and scripts
// arrive compressed, and HTTP/3 is offered. (The copy on this computer does neither, so it skips those.) It also
// checks the connection the way SSL Labs grades it: TLS 1.3 and 1.2 offered, TLS 1.1 and 1.0 refused (a server that
// accepts them is capped at grade B). On workers.dev Cloudflare still accepts the old two and no account can change
// that, so there they are printed as a note instead of a failure; on any other address they must be refused.
// Until the launch (the repository variable SITE_LIVE is not "on"; the check reads it from SITE_LIVE, as the build
// does) every address must carry "X-Robots-Tag: noindex", the lab's domain too. After it, addresses on workers.dev
// (the test site and previews) still must; any other address must not (it would hide the real site from search
// engines).
import fs from 'node:fs';
import { headersOfRule, inlineHashes, liveSetting, securityHeaders, TRUSTED_TYPES_POLICY, TURNSTILE, YEAR } from './lib/headers.mjs';
import { tlsVersion, TLS_NAMES } from './lib/tls.mjs';

const base = process.argv.slice(2).find((a) => /^https?:\/\//.test(a));
if (!base || !base.endsWith('/')) {
  console.error('Usage: node scripts/check-headers.mjs <site address ending in />');
  process.exit(2);
}
const waitAt = process.argv.indexOf('--wait');
const WAIT = waitAt > 0 ? Number(process.argv[waitAt + 1]) : 0;
if (!Number.isFinite(WAIT) || WAIT < 0) {
  console.error('--wait needs a number of seconds');
  process.exit(2);
}
const testSite = new URL(base).hostname.endsWith('.workers.dev');
let live;
try {
  live = liveSetting(process.env.SITE_LIVE);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}
const hidden = testSite || !live; // must this address tell search engines to stay away?
const edge = base.startsWith('https://');
const ROUTES = ['', 'research/', 'funding/', 'people/', 'pi/', 'alumni/', 'publications/', 'collaborators/', 'gallery/', 'news/', 'contact/'];
const SECURITY = securityHeaders('');
delete SECURITY['Content-Security-Policy']; // checked on its own below (each page has its own inline code)
const HTML_CACHE = 'public, max-age=0, must-revalidate';
// the copy built with signing in (its pages have the "Log in" button) also lets in Cloudflare's bot check (Turnstile):
// its script and its frame, from that one address and nowhere else. Read from the home page below.
let signInSite = false;
const OWN_PAGES = ['profile/', 'account/welcome/', 'account/reset/'];

const problems = [];
let checks = 0;
const check = (ok, what) => {
  checks++;
  if (!ok) problems.push(what);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};

async function get(path, init = {}) {
  const url = new URL(path, base).href;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'manual', ...init, headers: { 'User-Agent': 'vsr-header-check', ...init.headers } });
      return { url, res, text: init.method === 'HEAD' ? '' : await res.text() };
    } catch (e) {
      if (attempt >= 3) throw new Error(`could not reach ${url}: ${e.cause?.code || e.cause?.message || e.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

const h = (res, name) => res.headers.get(name);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The headers the build on this computer gives every file: the "/*" rule of _site/_headers, which is what was just
 * published. null when there is no build here (the check then runs against a site built elsewhere).
 */
function builtHeaders() {
  let text;
  try {
    text = fs.readFileSync(new URL('../_site/_headers', import.meta.url), 'utf8');
  } catch {
    return null;
  }
  const all = headersOfRule(text);
  return Object.keys(all).length ? all : null;
}

const same = (a, b) => (a ?? '').replace(/\s+/g, ' ').trim() === (b ?? '').replace(/\s+/g, ' ').trim();

/**
 * Waits until every page answers 200, three rounds in a row (a newly published site reaches all servers in steps),
 * and, when the build is on this computer, until every page, the "not found" page and /api/ send exactly the headers
 * of that build (an updated site replaces the previous version on all servers in steps, too).
 */
async function settle(seconds) {
  const built = builtHeaders();
  // /api/ has its own policy, and no "noindex" (the gatekeeper's answers are not pages)
  const { 'Content-Security-Policy': _pagePolicy, 'X-Robots-Tag': _robots, ...gatekeeper } = built || {};
  const wanted = built
    ? [...ROUTES.map((r) => [r, 200, built]), ['no-such-page/', 404, built], ['api/anything', 404, gatekeeper]]
    : ROUTES.map((r) => [r, 200, {}]);
  const until = Date.now() + seconds * 1000;
  let rounds = 0;
  for (;;) {
    const answers = await Promise.all(wanted.map(async ([path, status, headers]) => {
      try {
        const res = await fetch(new URL(path, base), { redirect: 'manual', headers: { 'User-Agent': 'vsr-header-check' } });
        await res.body?.cancel();
        if (res.status !== status) return `/${path} ${res.status}`;
        const old = Object.keys(headers).filter((k) => !same(h(res, k), headers[k]));
        return old.length ? `/${path} other headers (${old.join(', ')})` : '';
      } catch (e) {
        return `/${path} no answer (${e.cause?.code || e.message})`;
      }
    }));
    const waiting = answers.filter(Boolean);
    rounds = waiting.length ? 0 : rounds + 1;
    if (rounds >= 3) {
      return console.log(built
        ? `Every page, the "not found" page and /api/ answer with this build's headers (checked three times in a row). Checking the headers now.\n`
        : `Every page answers (checked three times in a row). There is no build on this computer to compare with, so a server that still has the previous version could answer. Checking the headers now.\n`);
    }
    if (Date.now() > until) return console.log(`Not every address answered as expected within ${seconds} s (last round: ${waiting.join('; ')}). Checking anyway.\n`);
    await pause(rounds ? 2000 : 10000);
  }
}

// What the switched-on policy must always say, whatever the page (scripts/lib/headers.mjs, docs/SECURITY.md section 7)
const MUST = ["default-src 'none'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  "require-trusted-types-for 'script'", `trusted-types ${TRUSTED_TYPES_POLICY}`, 'upgrade-insecure-requests'];

/** The security headers every answer from the files must carry, the switched-on policy, and noindex where due. */
function securityOf(label, res) {
  const wrong = Object.entries(SECURITY).filter(([k, v]) => h(res, k) !== v).map(([k]) => k);
  check(!wrong.length, `${label}: security headers${wrong.length ? ` (missing or different: ${wrong.join(', ')})` : ''}`);
  const csp = h(res, 'Content-Security-Policy') || '';
  const missing = MUST.filter((d) => !csp.split(';').map((x) => x.trim()).includes(d));
  const directive = (name) => (csp.match(new RegExp(`(?:^|;)\\s*${name} ([^;]*)`)) || [])[1]?.trim().split(/\s+/) || null;
  // the bot check's one address, where it belongs (script-src and frame-src) and only on the copy with signing in
  const turnstileOk = signInSite
    ? (directive('script-src') || []).includes(TURNSTILE) && (directive('frame-src') || []).join(' ') === TURNSTILE
    : !directive('frame-src');
  const rest = signInSite
    ? csp.split(';').map((d) => d.trim().split(/\s+/)).map(([n, ...v]) => [n, ...(['script-src', 'frame-src'].includes(n) ? v.filter((x) => x !== TURNSTILE) : v)].join(' ')).join('; ')
    : csp;
  const script = (rest.match(/(?:^|;)\s*script-src ([^;]*)/) || [])[1] || '';
  const loose = /'unsafe-eval'|'unsafe-inline'|https?:|\*/.test(script) || /https?:\/\/|\*|data:|blob:/.test(rest);
  check(csp && !missing.length && !loose && turnstileOk && !h(res, 'Content-Security-Policy-Report-Only'),
    `${label}: the policy is switched on and strict (only the site itself${signInSite ? ', plus the bot check from challenges.cloudflare.com' : ''}; no other outside addresses, no eval)${missing.length ? ` (missing: ${missing.join(', ')})` : ''}${loose ? ' (allows something loose)' : ''}${turnstileOk ? '' : ' (the bot check is not where it should be)'}`);
  const robots = h(res, 'X-Robots-Tag');
  const why = testSite ? 'a workers.dev address' : 'not launched yet: SITE_LIVE is not on';
  const robotsOk = hidden ? robots === 'noindex' : !robots;
  check(robotsOk,
    `${label}: ${hidden ? `kept out of search engines (X-Robots-Tag: noindex; ${why})` : 'visible to search engines (no X-Robots-Tag; SITE_LIVE is on)'}${robotsOk ? '' : ` (sent: ${robots ? `X-Robots-Tag: ${robots}` : 'no X-Robots-Tag'})`}`);
}

/** A page: 200, HTML, checked with the server each time, security headers, and a policy that allows its inline code. */
async function page(path) {
  const { res, text } = await get(path);
  const label = `page /${path}`;
  check(res.status === 200, `${label}: opens (status ${res.status})`);
  check(/^text\/html/.test(h(res, 'Content-Type') || ''), `${label}: is HTML`);
  check(h(res, 'Cache-Control') === HTML_CACHE, `${label}: browsers check for a new version every time (${h(res, 'Cache-Control')})`);
  securityOf(label, res);
  const csp = h(res, 'Content-Security-Policy') || '';
  const { scripts, styles } = inlineHashes([text]);
  const missing = [...scripts, ...styles].filter((x) => !csp.includes(x));
  check(csp && !missing.length, `${label}: the policy allows each of its ${scripts.length + styles.length} inline scripts and styles, and nothing else inline${missing.length ? ` (missing ${missing.join(' ')})` : ''}`);
  return text;
}

/** A fingerprinted file: 200, the right type, kept for a year. */
async function fixedFile(path, type) {
  const { res } = await get(path);
  const label = `file /${path.split('?')[0]}`;
  check(res.status === 200, `${label}: opens (status ${res.status})`);
  check(type.test(h(res, 'Content-Type') || ''), `${label}: type ${h(res, 'Content-Type')}`);
  check(h(res, 'Cache-Control') === YEAR, `${label}: kept for a year (${h(res, 'Cache-Control')})`);
  check(h(res, 'X-Content-Type-Options') === 'nosniff', `${label}: nosniff`);
}

try {
  if (WAIT) await settle(WAIT);
  // is the site there at all?
  const first = await get('');
  if (first.res.status !== 200) throw new Error(`the home page did not open at ${base} (status ${first.res.status}): is the site running at this address?`);
  signInSite = /\sdata-login[\s>]/.test(first.text);
  console.log(signInSite ? 'This copy is built with signing in ("Log in" button).' : 'This copy is built without signing in.');
  console.log(hidden ? `This address must keep search engines away (${testSite ? 'a workers.dev address' : 'SITE_LIVE is not on'}).\n` : 'This address must be open to search engines (SITE_LIVE is on).\n');

  // every page, and the files the home page uses
  const home = await page('');
  for (const r of ROUTES.slice(1)) await page(r);
  const attr = (re) => [...home.matchAll(re)].map((m) => m[1]);
  const css = attr(/<link rel="stylesheet" href="([^"]+)"/g);
  const js = attr(/<script type="module" src="([^"]+)"/g);
  const fonts = attr(/<link rel="preload" href="([^"]+\.woff2)"/g);
  const part = attr(/data-part="(parts\/[^"]+)"/g)[0];
  const img = attr(/<img[^>]+?src="(img\/[^"]+)"/g)[0];
  check(css.length === 1 && js.length === 1 && fonts.length >= 1 && img, 'home page names its style sheet, script, fonts and pictures');
  for (const f of css) await fixedFile(f, /^text\/css/);
  for (const f of fonts) await fixedFile(f, /^font\/woff2/);
  if (edge) {
    for (const f of ['', ...js.slice(0, 1)]) {
      const { res } = await get(f, { headers: { 'Accept-Encoding': 'br, gzip' } });
      check(/^(br|gzip|zstd)$/.test(h(res, 'Content-Encoding') || ''), `/${f}: arrives compressed (${h(res, 'Content-Encoding') || 'not compressed'})`);
    }
    check(/h3=/.test(h(first.res, 'Alt-Svc') || ''), `HTTP/3 offered (Alt-Svc: ${h(first.res, 'Alt-Svc') || 'none'})`);
    // the connection itself (what SSL Labs grades): TLS 1.3 and 1.2 offered, the old TLS 1.1 and 1.0 refused
    const { hostname } = new URL(base);
    const port = Number(new URL(base).port) || 443;
    for (const v of ['TLSv1.3', 'TLSv1.2']) {
      const r = await tlsVersion(hostname, port, v);
      check(r.result === 'accepted', `connection: ${TLS_NAMES[v]} offered (${r.result}: ${r.detail})`);
    }
    for (const v of ['TLSv1.1', 'TLSv1']) {
      const r = await tlsVersion(hostname, port, v);
      if (testSite && r.result === 'accepted') {
        // not counted: no account can change it on workers.dev, so it would fail every preview for good
        console.log(`note connection: ${TLS_NAMES[v]} still accepted. On workers.dev this is Cloudflare's own setting, which no account can change (SSL Labs grade B there); the lab's domain must refuse it (docs/CLOUDFLARE.md, section 7)`);
      } else {
        check(r.result === 'refused', `connection: ${TLS_NAMES[v]} refused (${r.result}: ${r.detail})`);
      }
    }
  }
  for (const f of js) {
    await fixedFile(f, /javascript/);
    // the scripts the main script loads later (3D molecule, diagram)
    const { text } = await get(f);
    for (const [, lazy] of text.matchAll(/import\("\.\/([\w.-]+\.js)"\)/g)) await fixedFile(`js/${lazy}`, /javascript/);
  }
  if (img) await fixedFile(img, /^image\//);

  // page parts (fetched in the background) and the offline helper: always checked with the server
  if (part) {
    const { res } = await get(part);
    check(res.status === 200 && h(res, 'Cache-Control') === HTML_CACHE, `page part /${part.split('?')[0]}: opens and is checked with the server every time`);
  } else check(false, 'home page names its page parts');
  {
    const { res } = await get('sw.js');
    check(res.status === 200 && h(res, 'Cache-Control') === HTML_CACHE, `offline helper /sw.js: opens and is never kept for long (${h(res, 'Cache-Control')})`);
  }

  // an unknown address: the "not found" page, with every security header
  {
    const { res, text } = await get('no-such-page/');
    check(res.status === 404 && /Lost in an excited state/.test(text), `unknown address: the "not found" page with status 404 (status ${res.status})`);
    securityOf('unknown address', res);
    const csp = h(res, 'Content-Security-Policy') || '';
    const { scripts, styles } = inlineHashes([text]);
    const missing = [...scripts, ...styles].filter((x) => !csp.includes(x));
    check(!missing.length, `unknown address: the policy allows the "not found" page's ${scripts.length + styles.length} inline scripts and styles (it sends visitors home)${missing.length ? ` (missing ${missing.join(' ')})` : ''}`);
  }
  // a folder without the final slash moves to the address with it
  {
    const { res } = await get('people');
    check([301, 307, 308].includes(res.status) && /\/people\/$/.test(h(res, 'Location') || ''), `/people moves to /people/ (status ${res.status})`);
  }
  // the header rules file itself is never served
  {
    const { res } = await get('_headers');
    check(res.status === 404, `/_headers is not served (status ${res.status})`);
  }
  // the signed-in pages (Profile, the two password pages) are never stored, stay out of search engines and pass no
  // address on; on the copy with signing in they open, with every security header
  for (const path of OWN_PAGES) {
    const { res, text } = await get(path);
    const robots = (h(res, 'X-Robots-Tag') || '').split(',').map((x) => x.trim());
    check(h(res, 'Cache-Control') === 'no-store' && h(res, 'Referrer-Policy') === 'no-referrer' && robots.includes('noindex'),
      `/${path}: never stored, no referrer, not in search engines (${h(res, 'Cache-Control')}; ${h(res, 'Referrer-Policy')}; ${h(res, 'X-Robots-Tag')})`);
    if (!signInSite) continue;
    check(res.status === 200 && /^text\/html/.test(h(res, 'Content-Type') || '') && /<meta name="robots" content="noindex">/.test(text), `/${path}: opens (status ${res.status}), marked noindex in the page too`);
    const wrong = Object.entries(SECURITY).filter(([k, v]) => h(res, k) !== v && k !== 'Referrer-Policy').map(([k]) => k);
    const csp = h(res, 'Content-Security-Policy') || '';
    const { scripts, styles } = inlineHashes([text]);
    const missing = [...scripts, ...styles].filter((x) => !csp.includes(x));
    check(!wrong.length && csp.includes(`frame-src ${TURNSTILE}`) && !missing.length, `/${path}: security headers and a policy that allows its inline code${wrong.length ? ` (missing or different: ${wrong.join(', ')})` : ''}${missing.length ? ` (missing ${missing.join(' ')})` : ''}`);
  }
  // the gatekeeper: every /api/ address answers "not found" as JSON, never stored, with the security headers
  for (const [path, method] of [['api/anything', 'GET'], ['api/x', 'POST']]) {
    const { res, text } = await get(path, { method });
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    check(res.status === 404 && body?.error === 'not_found', `${method} /${path}: the gatekeeper answers "not found" as JSON (status ${res.status})`);
    check(h(res, 'Cache-Control') === 'no-store', `${method} /${path}: never stored (${h(res, 'Cache-Control')})`);
    const wrong = Object.entries(SECURITY).filter(([k, v]) => h(res, k) !== v).map(([k]) => k);
    check(!wrong.length && /default-src 'none'/.test(h(res, 'Content-Security-Policy') || ''), `${method} /${path}: security headers${wrong.length ? ` (missing or different: ${wrong.join(', ')})` : ''}`);
  }
  // the status dots (Stage 5): asked as the site's own pages ask, JSON for anyone (or 503 before the database is set
  // up), never stored by browsers, no cookie, not readable by other websites; asked from elsewhere, refused
  {
    const { res, text } = await get('api/public/presence', { headers: { 'X-VSR': '1', 'Sec-Fetch-Site': 'same-origin' } });
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    const ok = res.status === 200 ? !!body && typeof body.people === 'object' && text.length <= 2048 : res.status === 503 && !!body?.error;
    check(ok, `GET /api/public/presence: the status dots answer (status ${res.status}${res.status === 200 ? `, ${text.length} bytes` : ''})`);
    const wrong = Object.entries(SECURITY).filter(([k, v]) => h(res, k) !== v).map(([k]) => k);
    check(h(res, 'Cache-Control') === 'no-store' && !h(res, 'Set-Cookie') && !h(res, 'Access-Control-Allow-Origin') && !wrong.length,
      `GET /api/public/presence: never stored, no cookie, security headers${wrong.length ? ` (missing or different: ${wrong.join(', ')})` : ''}`);
    const other = await get('api/public/presence', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    check(other.res.status === 403, `GET /api/public/presence from another website: refused (status ${other.res.status})`);
  }
} catch (e) {
  check(false, e.message);
}

console.log(problems.length ? `\n${problems.length} of ${checks} checks FAILED:\n  - ${problems.join('\n  - ')}` : `\nAll ${checks} checks passed (${base}).`);
process.exit(problems.length ? 1 : 0);
