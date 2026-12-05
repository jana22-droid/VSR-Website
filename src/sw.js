/* Service worker: makes repeat visits instant and lets the site open offline.
   - Pages (HTML) are network-first, so updates always show up immediately.
   - Images, fonts, CSS and JS have unique hashed names → cached safely.
   - The website's server functions (api/…) and the signed-in pages (profile/, account/…) are never touched: they
     always go straight to the server and are never stored.
   The build script fills in VERSION and CORE below. */
const VERSION = '__VERSION__';
const CORE = __CORE__;
const PARTS = __PARTS__; // the content of every page, kept for offline use
const STATIC = `vsr-static-${VERSION}`;
const RUNTIME = 'vsr-runtime-v1';
const MAX_RUNTIME = 220;
// a file whose name carries a fingerprint of its content ("app.3f2a9c1d.js") or whose address has ?v= never changes
const FIXED = /\.[0-9a-f]{8}\.(?:js|css|woff2)$/;
const fixed = (url) => FIXED.test(url.pathname) || url.searchParams.has('v');
const API = new URL('api/', self.registration.scope).pathname;
// the Profile page and the password pages (account/…) are about one person: never stored, never answered from a copy
const OWN = ['profile/', 'account/'].map((p) => new URL(p, self.registration.scope).pathname);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC);
    // Fingerprinted files never change, so a copy the browser already has is reused
    // (no second download); the page itself is checked with the server.
    // Slow or data-saver connections only keep the essentials; pages are then kept as they are visited.
    const net = self.navigator && self.navigator.connection;
    const slow = net && (net.saveData || /2g$/.test(net.effectiveType || '') || (net.downlink > 0 && net.downlink < 0.3));
    const list = slow ? CORE : CORE.concat(PARTS);
    await Promise.all(list.map((u) => cache.add(new Request(u, { cache: fixed(new URL(u, self.registration.scope)) ? 'default' : 'no-cache' })).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('vsr-static-') && k !== STATIC).map((k) => caches.delete(k)));
    // Navigation preload would reuse whatever the browser has stored (including stale
    // "moved permanently" answers), so it is switched off; pages are fetched fresh below.
    if (self.registration.navigationPreload) { try { await self.registration.navigationPreload.disable(); } catch (e) { /* ignore */ } }
    await self.clients.claim();
  })());
});

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_RUNTIME) await Promise.all(keys.slice(0, keys.length - MAX_RUNTIME).map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // server functions (sign-in and the like, later stages): never stored, never answered from a copy
  if (url.pathname.startsWith(API)) return;
  if (OWN.some((p) => url.pathname.startsWith(p) || url.pathname === p.slice(0, -1))) return;
  if (req.method !== 'GET') return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        // Always ask the server (revalidate), never trust a stored redirect for a page.
        const withMode = (mode) => { try { return new Request(req, { cache: mode }); } catch (e) { return req; } };
        let res = await fetch(withMode('no-cache'));
        // A redirect could still come from the browser's memory: confirm it with the server.
        if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) res = await fetch(withMode('reload'));
        if (res && res.ok) {
          const c = await caches.open(STATIC);
          c.put(req, res.clone());
        }
        return res;
      } catch (e) {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        // Offline and this page was never opened: serve the home copy with its <base> adjusted to
        // this page's folder depth; the page script then shows the right page from the saved parts.
        const home = await caches.match(new URL('./', self.registration.scope).href);
        if (home) {
          const rest = new URL(req.url).pathname.slice(new URL(self.registration.scope).pathname.length);
          const depth = (rest.match(/\//g) || []).length;
          const html = (await home.text()).replace('<base href="./">', `<base href="${depth ? '../'.repeat(depth) : './'}">`);
          // keep the stored copy's security headers (policy, framing, isolation), but not the ones that describe the
          // stored body itself, which no longer apply to the changed text
          const headers = new Headers(home.headers);
          for (const h of ['Content-Length', 'Content-Encoding', 'ETag', 'Last-Modified']) headers.delete(h);
          headers.set('Content-Type', 'text/html; charset=utf-8');
          return new Response(html, { headers });
        }
        return new Response('<h1>Offline</h1><p>Please check your connection.</p>', {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' },
        });
      }
    })());
    return;
  }

  const immutable = /\/(img|fonts|icons)\//.test(url.pathname) || fixed(url);
  if (immutable) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') {
        const c = await caches.open(RUNTIME);
        c.put(req, res.clone());
        trim(c);
      }
      return res;
    })());
    return;
  }

  // everything else: stale-while-revalidate
  event.respondWith((async () => {
    const c = await caches.open(RUNTIME);
    const hit = await c.match(req);
    const net = fetch(req).then((res) => { if (res && res.ok && res.type === 'basic') c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })());
});
