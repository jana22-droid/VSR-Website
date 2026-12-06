// npm run check-budget — the visitors' budget for signing in (build context D15): people who never sign in may get at
// most 3 kB (gzipped) of extra JavaScript on any page, compared with the site before signing in was added, and no
// sign-in file is loaded by a public page. Run it after a build (`npm run build`; with SIGN_IN=on for the copy that
// has signing in, which is the one that matters).
//
// What counts: every script a page runs as it loads (the small first script inside the page and app.js, with anything
// app.js itself imports at once). Files loaded later, on demand (the sign-in window, the molecule), do not count.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(ROOT, process.argv[2] || '_site');
const BUDGET = 3 * 1024;
// gzipped size (level 9) of the JavaScript every page ran before signing in was added (the end of Stage 3, commit
// c768d91): app.js 13,880 bytes and the first script inside the page 136 bytes. See docs/BASELINE.md.
const BEFORE = 13_880 + 136;
// pages that only exist for signing in load the sign-in code on purpose
const OWN_PAGES = /^(profile|account)\//;

const gz = (text) => zlib.gzipSync(text, { level: 9 }).length;

function pages(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.posix.join(rel, e.name);
    if (e.isDirectory()) out.push(...pages(dir, r));
    else if (e.name.endsWith('.html')) out.push(r);
  }
  return out;
}

/** A script file and every file it imports at once (`import … from`, not `import()`), each counted once. */
function withStaticImports(file, seen) {
  if (seen.has(file)) return 0;
  seen.add(file);
  const text = fs.readFileSync(file);
  let bytes = gz(text);
  for (const m of text.toString('utf8').matchAll(/(?:^|[;}\s])import\s*(?:[\w${},*\s]+from\s*)?["']([^"']+)["']/g)) {
    bytes += withStaticImports(path.resolve(path.dirname(file), m[1]), seen);
  }
  return bytes;
}

if (!fs.existsSync(path.join(SITE, 'index.html'))) {
  console.error(`No built site in ${path.relative(ROOT, SITE)}/. Run npm run build first.`);
  process.exit(1);
}
const rows = [];
const problems = [];
for (const page of pages(SITE).filter((p) => !OWN_PAGES.test(p))) {
  const html = fs.readFileSync(path.join(SITE, page), 'utf8');
  // scripts inside the page (not data such as type="application/ld+json")
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)]
    .filter((m) => !/\btype="(?!module"|text\/javascript")/.test(m[1])).map((m) => m[2]).filter((t) => t.trim());
  // addresses in the pages are relative to the site's root (<base href>)
  const files = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g), ...html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)]
    .map((m) => m[1]).filter((u) => !/^[a-z]+:/i.test(u)).map((u) => path.join(SITE, u.replace(/^\.?\//, '').split(/[?#]/)[0]));
  const seen = new Set();
  const js = inline.reduce((n, t) => n + gz(t), 0) + files.reduce((n, f) => n + withStaticImports(f, seen), 0);
  rows.push({ page, js });
  // what the page itself loads (a sign-in file named in a data- attribute is only fetched once someone presses "Log in")
  const loads = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g), ...html.matchAll(/<link\b[^>]*\bhref="([^"]+)"[^>]*>/g)].map((m) => m[1]);
  for (const u of loads.filter((x) => /(^|\/)account[-.][\w.-]*\.(js|css)$|challenges\.cloudflare\.com/.test(x))) {
    problems.push(`${page}: loads ${u}, a sign-in file, for every visitor`);
  }
}
const worst = rows.reduce((a, b) => (b.js > a.js ? b : a));
const extra = worst.js - BEFORE;
console.log(`Pages checked: ${rows.length}. Most JavaScript at load: ${worst.js} B gzipped (${worst.page}).`);
console.log(`Extra for visitors: ${extra} B of the ${BUDGET} B budget (before signing in: ${BEFORE} B).`);
if (extra > BUDGET) problems.push(`visitors get ${extra} B of extra JavaScript; the budget is ${BUDGET} B`);
for (const p of problems) console.error(`Over budget: ${p}`);
process.exit(problems.length ? 1 : 0);
