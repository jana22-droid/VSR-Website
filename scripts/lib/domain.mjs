// The lab's own address (build context E1): the domain without www is the site; www and plain http:// move there,
// keeping the rest of the address. Used by scripts/check-domain.mjs after every publish; tested in
// tests/unit/domain.test.mjs.

/**
 * The domain from the repository variable SITE_ADDRESS, written the plain way: "example.org". Forgives what people
 * often paste around it (https://, a final slash, capitals, spaces), but refuses www (the address without it is the
 * site), a path, a port, or anything that is not a domain name, with a sentence saying what to write instead.
 */
export function domainOf(value) {
  const raw = String(value ?? '').trim();
  const v = raw.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!v) throw new Error('SITE_ADDRESS is empty: write the lab\'s domain, for example example.org');
  if (/^www\./.test(v)) throw new Error(`SITE_ADDRESS should be the domain without www: ${v.slice(4)}, not ${raw}`);
  if (/[/:?#@\s]/.test(v)) throw new Error(`SITE_ADDRESS should be the domain alone, for example example.org, not ${raw}`);
  const label = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
  const parts = v.split('.');
  if (v.length > 253 || parts.length < 2 || !parts.every((p) => label.test(p)) || !/^[a-z]{2,63}$/.test(parts.at(-1))) {
    throw new Error(`SITE_ADDRESS is not a domain name: ${raw} (write it like example.org)`);
  }
  return v;
}

/** A permanent move: search engines and browsers remember these (a temporary one would keep both addresses alive). */
export const PERMANENT = [301, 308];

/**
 * Asks for `start` and follows its moves one at a time, up to `max` of them, without letting the browser follow
 * them. Returns every answer as { url, status, location } (location: the full address it moves to, or null).
 * `fetchFn(url)` gives { status, headers: { get(name) } }; it is fetch with redirect: 'manual' in real use.
 */
export async function followMoves(start, fetchFn, max = 3) {
  const hops = [];
  let url = start;
  for (let i = 0; i <= max; i++) {
    const res = await fetchFn(url);
    const to = res.headers.get('location');
    const location = to ? new URL(to, url).href : null;
    hops.push({ url, status: res.status, location });
    if (res.status < 300 || res.status > 399 || !location) break;
    url = location;
  }
  return hops;
}

/**
 * Judges the answers of followMoves: every step a permanent move to one of the lab's two addresses (never anywhere
 * else), ending at exactly `want` (path and query kept) with the page itself (200), in at most `steps` moves.
 * Returns '' when all is well, or one plain sentence saying what is wrong.
 */
export function judgeMoves(hops, want, { domain, steps }) {
  const own = new Set([domain, `www.${domain}`]);
  const moves = hops.filter((h) => h.status >= 300 && h.status <= 399);
  const path = hops.map((h) => `${h.url} (${h.status})`).join(' → ');
  for (const h of moves) {
    if (!h.location) return `${h.url} answered ${h.status} without saying where to go: ${path}`;
    const host = new URL(h.location).hostname;
    if (!own.has(host)) return `${h.url} moves to another address, ${h.location}: ${path}`;
    if (!PERMANENT.includes(h.status)) return `${h.url} moves with ${h.status}, a temporary move (it should be 301, permanent): ${path}`;
  }
  const last = hops.at(-1);
  if (last.status >= 300 && last.status <= 399) return `still moving after ${moves.length} steps: ${path}`;
  if (moves.length > steps) return `${moves.length} moves where ${steps} should do: ${path}`;
  if (last.url !== want) return `ends at ${last.url} instead of ${want}: ${path}`;
  if (last.status !== 200) return `${last.url} answered ${last.status} instead of the page (200): ${path}`;
  return '';
}

/**
 * What to ask for on the lab's domain, and where each must end: the page People (with a made-up query, to see the
 * rest of the address kept) on the plain https:// address, and from http://, www, and http://www.
 */
export function domainCases(domain) {
  const rest = 'people/?from=domain-check';
  const want = `https://${domain}/${rest}`;
  return [
    { what: `https://${domain}/ answers itself`, start: want, want, steps: 0 },
    { what: `http://${domain} moves to https:// ("Always Use HTTPS")`, start: `http://${domain}/${rest}`, want, steps: 1 },
    { what: `www moves to the address without www (the redirect rule), keeping the rest of the address`, start: `https://www.${domain}/${rest}`, want, steps: 1 },
    { what: `http://www moves to https://${domain}`, start: `http://www.${domain}/${rest}`, want, steps: 2 },
  ];
}
