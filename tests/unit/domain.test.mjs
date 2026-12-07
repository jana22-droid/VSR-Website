// Unit tests for the lab's domain (scripts/lib/domain.mjs, scripts/check-domain.mjs; build context E1): the domain
// without www is the site, www and http:// move there for good keeping the rest of the address, the domain stays
// out of search engines until the launch (SITE_LIVE), and the custom domains stay in Cloudflare's dashboard.
// Pretend servers stand in for Cloudflare. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { domainCases, domainOf, followMoves, judgeMoves } from '../../scripts/lib/domain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const D = 'example.org';

test('SITE_ADDRESS: the plain domain, forgiving what people paste around it, refusing www, paths and non-domains', () => {
  for (const v of ['example.org', ' Example.ORG ', 'https://example.org/', 'http://example.org', 'example.org//']) assert.equal(domainOf(v), 'example.org', v);
  assert.equal(domainOf('lab-site.example.co.in'), 'lab-site.example.co.in');
  assert.throws(() => domainOf('www.example.org'), /without www: example\.org/);
  assert.throws(() => domainOf('https://www.example.org/'), /without www/);
  for (const v of ['', undefined, '   ']) assert.throws(() => domainOf(v), /empty/);
  for (const v of ['example.org/people', 'example.org:8443', 'me@example.org', 'example.org?x', 'exa mple.org']) assert.throws(() => domainOf(v), /domain alone/, v);
  for (const v of ['example', '-bad.org', 'bad-.org', 'a..org', 'example.123', 'exa_mple.org', `${'a'.repeat(64)}.org`]) assert.throws(() => domainOf(v), /not a domain name/, v);
});

/**
 * A pretend Cloudflare zone: the Worker answers only on its custom domains, "Always Use HTTPS" moves http:// to
 * https:// on the same name, and the redirect rule (Cloudflare's "Redirect from WWW to root": https://www.* →
 * https://${1}, 301, query kept) moves https://www to the address without www. Each part can be switched off or
 * changed, to see that the check notices.
 */
function zone({ apexDomain = true, alwaysHttps = 301, wwwRule = 301, keepPath = true, wwwDomain = true, elsewhere = null } = {}) {
  const asked = [];
  const fetchFn = async (href) => {
    asked.push(href);
    const u = new URL(href);
    const answer = (status, location = null) => ({ status, headers: { get: (n) => (n.toLowerCase() === 'location' ? location : null) } });
    if (u.protocol === 'http:' && alwaysHttps) return answer(alwaysHttps, href.replace(/^http:/, 'https:'));
    if (u.hostname === `www.${D}`) {
      if (elsewhere) return answer(301, elsewhere);
      if (wwwRule) return answer(wwwRule, keepPath ? `https://${D}${u.pathname}${u.search}` : `https://${D}/`);
      return answer(wwwDomain ? 200 : 522);
    }
    if (u.hostname === D) return answer(apexDomain ? 200 : 522);
    return answer(404);
  };
  return { fetchFn, asked };
}

async function run(z) {
  const out = {};
  for (const c of domainCases(D)) out[c.start] = judgeMoves(await followMoves(c.start, z.fetchFn), c.want, { domain: D, steps: c.steps });
  return out;
}

test('a zone set up as docs/CLOUDFLARE.md says passes every case, and only the lab\'s two addresses are asked', async () => {
  const z = zone();
  const out = await run(z);
  assert.deepEqual(Object.values(out), ['', '', '', '']);
  assert.ok(z.asked.every((u) => [D, `www.${D}`].includes(new URL(u).hostname)));
  // http://www takes two steps (https first, then the redirect rule) and ends at the page with the query kept
  const hops = await followMoves(`http://www.${D}/people/?from=domain-check`, zone().fetchFn);
  assert.deepEqual(hops.map((h) => h.status), [301, 301, 200]);
  assert.equal(hops.at(-1).url, `https://${D}/people/?from=domain-check`);
  // 308 is a permanent move too
  assert.deepEqual(Object.values(await run(zone({ alwaysHttps: 308, wwwRule: 308 }))), ['', '', '', '']);
});

test('the check notices each thing that can be missing or wrong in Cloudflare', async () => {
  const www = `https://www.${D}/people/?from=domain-check`;
  const httpApex = `http://${D}/people/?from=domain-check`;
  const apex = `https://${D}/people/?from=domain-check`;
  // no redirect rule: www answers the site itself (the www custom domain)
  assert.match((await run(zone({ wwwRule: 0 })))[www], /^ends at https:\/\/www\.example\.org\/people\/\?from=domain-check instead of https:\/\/example\.org\//);
  // the rule throws the rest of the address away
  assert.match((await run(zone({ keepPath: false })))[www], /^ends at https:\/\/example\.org\/ instead of/);
  // a temporary move
  assert.match((await run(zone({ wwwRule: 302 })))[www], /302, a temporary move/);
  assert.match((await run(zone({ alwaysHttps: 307 })))[httpApex], /307, a temporary move/);
  // "Always Use HTTPS" off: http answers itself
  assert.match((await run(zone({ alwaysHttps: 0 })))[httpApex], /^ends at http:\/\/example\.org\//);
  // the address without www is not connected to the Worker yet
  assert.match((await run(zone({ apexDomain: false })))[apex], /answered 522 instead of the page \(200\)/);
  // www sends people to another address
  assert.match((await run(zone({ elsewhere: 'https://elsewhere.example.net/' })))[www], /moves to another address, https:\/\/elsewhere\.example\.net\//);
});

test('a move without an address, too many moves and an endless loop are reported, never followed for ever', async () => {
  const answer = (status, location = null) => ({ status, headers: { get: () => location } });
  assert.match(judgeMoves(await followMoves('https://example.org/', async () => answer(301)), 'https://example.org/', { domain: D, steps: 1 }), /without saying where to go/);
  let n = 0;
  const loop = await followMoves('https://example.org/a', async () => answer(301, `https://example.org/${++n}`));
  assert.equal(loop.length, 4); // the first answer and three moves, then it stops asking
  assert.match(judgeMoves(loop, 'https://example.org/a', { domain: D, steps: 1 }), /still moving after 4 steps/);
  // a relative Location is read against the address that sent it
  const rel = await followMoves('http://example.org/x', async (u) => (u.startsWith('http:') ? answer(301, '/y') : answer(200)));
  assert.equal(rel[1].url, 'http://example.org/y');
  // two moves where one should do
  const two = [{ url: 'https://www.example.org/p', status: 301, location: 'https://www.example.org/q' }, { url: 'https://www.example.org/q', status: 301, location: 'https://example.org/p' }, { url: 'https://example.org/p', status: 200, location: null }];
  assert.match(judgeMoves(two, 'https://example.org/p', { domain: D, steps: 1 }), /2 moves where 1 should do/);
});

test('check-domain.mjs refuses a wrongly written domain before asking anything', () => {
  for (const [arg, why] of [['www.example.org', /without www/], ['example.org/people', /domain alone/], ['', /empty/]]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-domain.mjs'), ...(arg ? [arg] : [])], { encoding: 'utf8' });
    assert.equal(r.status, 2, arg);
    assert.match(r.stderr, why, arg);
  }
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-domain.mjs'), 'example.org', '--wait', 'soon'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--wait needs a number/);
});

test('the header check refuses a wrongly written SITE_LIVE before asking anything', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-headers.mjs'), 'http://127.0.0.1:9/'], { encoding: 'utf8', env: { ...process.env, SITE_LIVE: 'yes' } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /SITE_LIVE must be "on" or "off", not "yes"/);
});

/** wrangler.jsonc without its comments (a "//" inside a string, such as an address, is kept). */
function jsonc(text) {
  let out = '';
  for (let i = 0, inString = false; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i];
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else out += c;
  }
  return JSON.parse(out);
}

test('wrangler.jsonc lists no routes or custom domains, so publishing never changes the ones in the dashboard', () => {
  const config = jsonc(fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8'));
  assert.equal(config.name, 'vsr-lab');
  for (const key of ['routes', 'route']) assert.equal(config[key], undefined, `wrangler.jsonc must not have "${key}" (docs/CLOUDFLARE.md, section 8)`);
  for (const env of Object.values(config.env || {})) for (const key of ['routes', 'route']) assert.equal(env[key], undefined);
  assert.equal(config.workers_dev, true); // the test address stays
});

test('every build and header check of the Cloudflare copy reads the launch switch (SITE_LIVE) from the repository variable', () => {
  const steps = (file) => {
    const text = fs.readFileSync(path.join(ROOT, '.github/workflows', file), 'utf8');
    return text.split(/\n(?=      - )/).filter((s) => /^      - /.test(s));
  };
  for (const [file, builds, checks] of [['deploy.yml', 2, 2], ['cloudflare-preview.yml', 1, 1]]) {
    const all = steps(file);
    const build = all.filter((s) => /run: npm run build/.test(s));
    const check = all.filter((s) => /node scripts\/check-(headers|domain)\.mjs/.test(s));
    assert.equal(build.length, builds, `${file}: builds`);
    assert.equal(check.length, checks, `${file}: header and domain checks`);
    for (const s of [...build, ...check]) assert.match(s, /\n {10}SITE_LIVE: \$\{\{ vars\.SITE_LIVE \}\}/, `${file}: ${s.split('\n')[0]}`);
  }
  // the domain is checked only when SITE_ADDRESS is set, from the variable, never written into the workflow
  const deploy = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
  assert.match(deploy, /SITE_ADDRESS: \$\{\{ vars\.SITE_ADDRESS \}\}/);
  assert.match(deploy, /node scripts\/check-domain\.mjs "\$SITE_ADDRESS" --wait \d+/);
});
