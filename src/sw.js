/* Service worker: makes repeat visits instant and lets the site open offline.
   - Pages (HTML) are network-first, so updates always show up immediately.
   - Images, fonts, CSS and JS have unique hashed names → cached safely.
   The build script fills in VERSION and CORE below. */
const VERSION = '__VERSION__';
const CORE = __CORE__;
const STATIC = `vsr-static-${VERSION}`;
const RUNTIME = 'vsr-runtime-v1';
const MAX_RUNTIME = 220;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC);
    await Promise.all(CORE.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('vsr-static-') && k !== STATIC).map((k) => caches.delete(k)));
    if (self.registration.navigationPreload) { try { await self.registration.navigationPreload.enable(); } catch (e) { /* ignore */ } }
    await self.clients.claim();
  })());
});

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_RUNTIME) await Promise.all(keys.slice(0, keys.length - MAX_RUNTIME).map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const preload = await event.preloadResponse;
        if (preload) return preload;
        const res = await fetch(req);
        if (res && res.ok) {
          const c = await caches.open(STATIC);
          c.put(req, res.clone());
        }
        return res;
      } catch (e) {
        const hit = (await caches.match(req, { ignoreSearch: true })) || (await caches.match(new URL('./', self.registration.scope).href));
        return hit || new Response('<h1>Offline</h1><p>Please check your connection.</p>', { headers: { 'Content-Type': 'text/html' } });
      }
    })());
    return;
  }

  const immutable = /\/(img|fonts|icons)\//.test(url.pathname) || url.searchParams.has('v');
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
