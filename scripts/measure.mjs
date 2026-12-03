// Speed measurement (build context E3): time to first byte, largest contentful paint (LCP) and total load
// for Home, People and Gallery, on a phone over mobile data and on a computer, cold and warm, 5 runs each,
// medians reported. Also counts the JavaScript each page loads.
//
//   node scripts/measure.mjs https://jana22-droid.github.io/VSR-Website/
//   node scripts/measure.mjs https://jana22-droid.github.io/VSR-Website/ --runs 5 --out speed.json
//
// Stage 1 runs it against GitHub Pages and the Cloudflare test site from the same machine, so the two
// can be compared fairly. Numbers depend on where the machine is: always say where it ran.
//
// What "phone" and "computer" mean here:
//   phone    - Pixel 7 size (360 x 740), mobile data as Lighthouse models it (562.5 ms per request,
//              1.47 Mbit/s down, 0.68 Mbit/s up) and a processor 4 times slower;
//   computer - 1440 x 900, the machine's own connection and processor.
// "cold" is a first visit in a fresh browser (nothing cached, no open connection);
// "warm" is the same page opened again straight after, with the browser cache and the site's offline
// helper (service worker) in place, as for a returning visitor. The helper still asks the server for the page,
// and Chrome's phone emulation does not slow the helper's own requests, so warm phone numbers are a best case.
import { chromium, devices } from '@playwright/test';
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const base = args.find((a) => /^https?:\/\//.test(a));
if (!base) {
  console.error('Usage: node scripts/measure.mjs <site address ending in /> [--runs 5] [--out file.json] [--pages ",people/,gallery/"]');
  process.exit(2);
}
const RUNS = Math.max(1, Number(opt('runs', 5)) || 5);
const PAGES = opt('pages', ',people/,gallery/').split(',');
const OUT = opt('out', '');

const PROFILES = {
  phone: {
    context: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } },
    network: { offline: false, latency: 562.5, downloadThroughput: (1474.56 * 1024) / 8, uploadThroughput: (675 * 1024) / 8 },
    cpu: 4,
  },
  computer: { context: { viewport: { width: 1440, height: 900 } }, network: null, cpu: 1 },
};

// read the timings of the page that is showing, once it has loaded and settled
async function readTimings(page) {
  return page.evaluate(async () => {
    const [lcp, lcpElement] = await new Promise((resolve) => {
      let last = 0, what = '';
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          last = e.renderTime || e.loadTime || e.startTime;
          const el = e.element;
          what = el ? `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}` : e.url;
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      // let late candidates arrive (the home page's intro rises in): at least 1.5 s after load and 3.5 s after the start
      setTimeout(() => resolve([last, what]), Math.max(1500, 3500 - performance.now()));
    });
    const nav = performance.getEntriesByType('navigation')[0];
    const js = performance.getEntriesByType('resource').filter((r) => r.initiatorType === 'script' || /\.m?js(\?|$)/.test(r.name));
    const sum = (k) => js.reduce((n, r) => n + (r[k] || 0), 0);
    return {
      ttfb: nav.responseStart,
      lcp,
      lcpElement, // which element was the largest one painted
      load: nav.loadEventEnd,
      jsFiles: js.length,
      jsNames: js.map((r) => new URL(r.name).pathname.split('/').pop()).sort(),
      jsWire: sum('transferSize'), // bytes over the network (0 when cached)
      jsCompressed: sum('encodedBodySize'), // as sent by the server (gzip/brotli)
      jsRaw: sum('decodedBodySize'), // after unpacking
    };
  });
}

async function measureOnce(url, profile) {
  const P = PROFILES[profile];
  const browser = await chromium.launch(); // a fresh browser for every cold visit: no cache, no connection
  try {
    const context = await browser.newContext({ ...P.context, serviceWorkers: 'allow' });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    if (P.network) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', P.network); }
    if (P.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: P.cpu });

    await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
    const cold = await readTimings(page);

    // let the offline helper finish storing the site, as it would while a visitor reads the page
    await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
    await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
    const warm = await readTimings(page);
    return { cold, warm };
  } finally {
    await browser.close();
  }
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const ms = (x) => `${Math.round(x)} ms`;
const kb = (x) => `${(x / 1024).toFixed(1)} kB`;

const results = [];
for (const path of PAGES) {
  const url = new URL(path, base).href;
  for (const profile of Object.keys(PROFILES)) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      runs.push(await measureOnce(url, profile));
      process.stderr.write('.');
    }
    for (const visit of ['cold', 'warm']) {
      const r = runs.map((x) => x[visit]);
      results.push({
        page: path || 'home', profile, visit, runs: r.length,
        ttfb: median(r.map((x) => x.ttfb)), lcp: median(r.map((x) => x.lcp)), load: median(r.map((x) => x.load)),
        jsFiles: median(r.map((x) => x.jsFiles)), jsWire: median(r.map((x) => x.jsWire)),
        jsCompressed: median(r.map((x) => x.jsCompressed)), jsRaw: median(r.map((x) => x.jsRaw)),
        all: r,
      });
    }
  }
}
process.stderr.write('\n');

console.log(`Site: ${base}  ·  ${RUNS} runs each, medians  ·  ${new Date().toISOString()}\n`);
console.log('| Page | Device | Visit | First byte | LCP | Total load | JS files | JS over the network | JS unpacked |');
console.log('|---|---|---|---:|---:|---:|---:|---:|---:|');
for (const r of results) {
  console.log(`| ${r.page.replace(/\/$/, '')} | ${r.profile} | ${r.visit} | ${ms(r.ttfb)} | ${ms(r.lcp)} | ${ms(r.load)} | ${r.jsFiles} | ${kb(r.jsWire)} | ${kb(r.jsRaw)} |`);
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ base, runs: RUNS, date: new Date().toISOString(), results }, null, 2));
