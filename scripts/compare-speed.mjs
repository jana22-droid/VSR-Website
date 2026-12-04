// Puts two speed measurements (from scripts/measure.mjs --out) side by side (build context E3) and says whether the
// second site is at least as fast as the first.
//
//   node scripts/measure.mjs https://jana22-droid.github.io/VSR-Website/ --out github-pages.json
//   node scripts/measure.mjs https://vsr-lab.<account>.workers.dev/ --out cloudflare.json
//   node scripts/compare-speed.mjs github-pages.json cloudflare.json
//
// "At least as fast" (the rule for moving the real address to Cloudflare): on every page, device and visit, the
// median time to first byte, LCP and total load of the second site is no more than 5 % (or 20 ms, whichever is
// larger) above the first site's. The allowance covers normal run-to-run noise.
import fs from 'node:fs';

const [fileA, fileB] = process.argv.slice(2);
if (!fileA || !fileB) {
  console.error('Usage: node scripts/compare-speed.mjs <first.json> <second.json>');
  process.exit(2);
}
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const A = read(fileA);
const B = read(fileB);
const name = (x) => new URL(x.base).hostname;
const key = (r) => `${r.page}|${r.profile}|${r.visit}`;
const byKey = new Map(B.results.map((r) => [key(r), r]));

const TOLERANCE = (a) => Math.max(a * 0.05, 20);
const ms = (x) => `${Math.round(x)} ms`;
const change = (a, b) => {
  const d = b - a;
  const pct = a ? Math.round((d / a) * 100) : 0;
  return `${d <= 0 ? '−' : '+'}${Math.abs(Math.round(d))} ms (${d <= 0 ? '−' : '+'}${Math.abs(pct)} %)`;
};

const slower = [];
console.log(`First: ${name(A)} (${A.date}) · Second: ${name(B)} (${B.date}) · ${A.runs} and ${B.runs} runs, medians\n`);
console.log('| Page | Device | Visit | First byte: first → second | LCP: first → second | Total load: first → second |');
console.log('|---|---|---|---|---|---|');
for (const a of A.results) {
  const b = byKey.get(key(a));
  if (!b) continue;
  const cell = (k) => {
    const worse = b[k] > a[k] + TOLERANCE(a[k]);
    if (worse) slower.push(`${a.page.replace(/\/$/, '')} ${a.profile} ${a.visit}: ${k} ${ms(a[k])} → ${ms(b[k])}`);
    return `${ms(a[k])} → ${ms(b[k])} · ${change(a[k], b[k])}${worse ? ' **slower**' : ''}`;
  };
  console.log(`| ${a.page.replace(/\/$/, '')} | ${a.profile} | ${a.visit} | ${cell('ttfb')} | ${cell('lcp')} | ${cell('load')} |`);
}
console.log(slower.length
  ? `\n**Verdict: ${name(B)} is slower than ${name(A)} in ${slower.length} place(s):**\n${slower.map((s) => `- ${s}`).join('\n')}`
  : `\n**Verdict: ${name(B)} is at least as fast as ${name(A)} everywhere** (within 5 % or 20 ms).`);
process.exitCode = slower.length ? 1 : 0;
