// Domain check (build context E1 and C9): checks the lab's own address the way a visitor reaches it, then runs the
// full header check there. Prints one line per check and ends with "All N checks passed" or what is wrong (exit 1).
//
//   node scripts/check-domain.mjs example.org [--wait 120]
//
// Run by the publishing workflow after every publish, once the repository variable SITE_ADDRESS names the domain
// (docs/CLOUDFLARE.md, section 8). It checks that
//   - https://<domain>/ is the site itself (the Worker's custom domain),
//   - http:// moves to https:// ("Always Use HTTPS"),
//   - www moves to the address without www, keeping the rest of the address (the redirect rule),
//   - each move is permanent (301 or 308) and never passes through another address,
// and then runs scripts/check-headers.mjs on https://<domain>/: every security and caching header, the connection
// (TLS 1.2 and 1.3 offered, 1.0 and 1.1 refused), and the search-engine setting (SITE_LIVE, read the same way).
// --wait N is passed on to the header check (see there).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { domainCases, domainOf, followMoves, judgeMoves } from './lib/domain.mjs';

const args = process.argv.slice(2);
const waitAt = args.indexOf('--wait');
const wait = waitAt >= 0 ? args[waitAt + 1] : null;
const value = args.find((a, i) => !a.startsWith('--') && (waitAt < 0 || i !== waitAt + 1));
let domain;
try {
  domain = domainOf(value);
} catch (e) {
  console.error(e.message);
  console.error('Usage: node scripts/check-domain.mjs example.org [--wait 120]');
  process.exit(2);
}
if (wait !== null && !(Number(wait) >= 0)) {
  console.error('--wait needs a number of seconds');
  process.exit(2);
}

/** One answer, moves not followed, with three tries for a network hiccup. */
async function ask(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'vsr-domain-check' } });
      await res.body?.cancel();
      return res;
    } catch (e) {
      if (attempt >= 3) throw new Error(`could not reach ${url}: ${e.cause?.code || e.cause?.message || e.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

const problems = [];
let checks = 0;
console.log(`The lab's domain: ${domain}\n`);
for (const c of domainCases(domain)) {
  checks++;
  let wrong;
  try {
    wrong = judgeMoves(await followMoves(c.start, ask), c.want, { domain, steps: c.steps });
  } catch (e) {
    wrong = e.message;
  }
  if (wrong) problems.push(`${c.what}: ${wrong}`);
  console.log(`${wrong ? 'FAIL' : 'ok  '} ${c.what}${wrong ? ` (${wrong})` : ''}`);
}

console.log(`\nThe headers, the connection and the search-engine setting on https://${domain}/:\n`);
const headerCheck = spawnSync(process.execPath, [fileURLToPath(new URL('./check-headers.mjs', import.meta.url)), `https://${domain}/`, ...(wait !== null ? ['--wait', wait] : [])], { stdio: 'inherit' });
if (headerCheck.status !== 0) problems.push(`the header check on https://${domain}/ did not pass (its list is just above)`);

console.log(problems.length
  ? `\nThe domain check FAILED (${problems.length}):\n  - ${problems.join('\n  - ')}\nWhat each one means and how to fix it: docs/CLOUDFLARE.md, section 8.`
  : `\nAll ${checks} moves are right, and the header check passed (${domain}).`);
process.exit(problems.length ? 1 : 0);
