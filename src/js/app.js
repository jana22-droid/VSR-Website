// ===========================================================================
//  VSR lab website: app shell
//  Switching pages happens inside one document, so it is instant (no full
//  page reload). Each page file carries its own content; the other pages are
//  small "parts" fetched quietly in the background after the first page has
//  loaded (on slow or data-saver connections: only when a link is pointed at
//  or opened). URLs change normally and every page is also a real HTML file,
//  so links, bookmarks, search engines and browsers without JavaScript work.
// ===========================================================================
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const root = document.documentElement;
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const hoverable = window.matchMedia('(hover: hover) and (pointer: fine)');
const BASE = new URL(document.baseURI);

const ROUTES = {
  home: '', research: 'research/', funding: 'funding/', people: 'people/', pi: 'pi/', alumni: 'alumni/',
  publications: 'publications/', collaborators: 'collaborators/', gallery: 'gallery/', news: 'news/', contact: 'contact/',
};
const ORDER = Object.keys(ROUTES);
const NAV_OF = { funding: 'research', pi: 'people', alumni: 'people' };
const TAB_OF = { home: 'home', research: 'research', funding: 'research', people: 'people', pi: 'people', alumni: 'people', publications: 'publications' };
const SEG = Object.fromEntries(Object.entries(ROUTES).filter(([, p]) => p).map(([k, p]) => [p.replace(/\/$/, ''), k]));

const pages = Object.fromEntries($$('[data-page]').map((el) => [el.dataset.page, el]));
let current = root.dataset.route in pages ? root.dataset.route : 'home';
const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
// slow: data saver on, a 2G connection, or measured speed below ~300 kbit/s
function isSlow() {
  const c = navigator.connection || {};
  return !!(c.saveData || /2g$/.test(c.effectiveType || '') || (c.downlink > 0 && c.downlink < 0.3));
}
const idle = (fn, delay = 0, wait = 2500) => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: wait }) : fn()), delay);

// ---------------------------------------------------------------------------
//  Page parts: content of the pages that are not in this HTML file
// ---------------------------------------------------------------------------
const partText = {};
const isLoaded = (key) => !pages[key].hasAttribute('data-part');

function fetchPart(key, low = false) {
  if (isLoaded(key)) return Promise.resolve('');
  if (!partText[key]) {
    const opts = { credentials: 'same-origin' };
    if (low) opts.priority = 'low';
    const p = fetch(new URL(pages[key].dataset.part, BASE), opts)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .catch(() => { if (partText[key] === p) delete partText[key]; return null; });
    partText[key] = p;
  }
  return partText[key];
}

/** Makes sure a page's content is in the document. Resolves true when it is. */
async function ensure(key) {
  if (isLoaded(key)) return true;
  const html = await fetchPart(key);
  if (html === null) return false;
  if (!isLoaded(key)) {
    const el = pages[key];
    // Pictures further down wait until the visitor scrolls towards them, so the ones on screen come
    // first (a <template> does not load anything while we prepare it).
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    for (const img of tpl.content.querySelectorAll('picture > img[loading="lazy"][src]')) {
      const pic = img.parentElement;
      pic.setAttribute('data-defer', '');
      for (const s of pic.querySelectorAll('source[srcset]')) { s.dataset.srcset = s.getAttribute('srcset'); s.removeAttribute('srcset'); }
      img.dataset.src = img.getAttribute('src');
      img.removeAttribute('src');
    }
    el.replaceChildren(tpl.content);
    el.removeAttribute('data-part');
    el.removeAttribute('data-failed');
    hydrate(key);
  }
  return true;
}

// thin progress line, shown only if a page takes a moment to arrive
const progressEl = document.createElement('div');
progressEl.className = 'route-progress';
progressEl.setAttribute('aria-hidden', 'true');
document.body.appendChild(progressEl);
let progressTimer = 0;
function progress(on) {
  clearTimeout(progressTimer);
  if (on) progressTimer = setTimeout(() => progressEl.classList.add('is-on'), 120);
  else progressEl.classList.remove('is-on');
}

function showFailed(key) {
  const el = pages[key];
  if (isLoaded(key) || el.hasAttribute('data-failed')) return;
  el.setAttribute('data-failed', '');
  el.innerHTML = '<div class="container"><p class="empty" style="padding:40vh 0 0">This page could not be loaded. Please check your internet connection; it will appear as soon as you are back online.</p></div>';
}
window.addEventListener('online', () => { if (!isLoaded(current)) go(current, { push: false, hash: location.hash }); });

// ---------------------------------------------------------------------------
//  Transitions: the next page grows out of the button or card that was tapped,
//  covers the old page, and fades away to show the new one. Only a clip shape and
//  opacity are animated, so it stays smooth on phones; the menu stays live on top.
//  With "reduce motion" switched on, pages simply switch.
// ---------------------------------------------------------------------------
const morph = document.createElement('div');
morph.className = 'morph';
morph.hidden = true;
morph.setAttribute('aria-hidden', 'true');
document.body.appendChild(morph);
const COVER_MS = 280, REVEAL_MS = 320;
const EASE_GROW = 'cubic-bezier(.3, .8, .25, 1)';
const motionOK = () => !reduced.matches && typeof morph.animate === 'function';
let morphAnim = null, morphPhase = '', coverDone = null, morphSafety = 0;

/** Where something is on screen (with its corner radius), or null if it is not visible. */
function rectOf(box) {
  if (!box || !box.isConnected || !box.getBoundingClientRect) return null;
  const r = box.getBoundingClientRect();
  if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return null;
  const rad = parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0;
  return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, rad: Math.min(rad, r.width / 2, r.height / 2) };
}
/** The tapped button or card (not just the word or icon inside it). */
const originRect = (el) => rectOf(el && el.closest ? (el.closest('.btn, .glance-card, .stat, .pub-mini-item a, .news-card, .member, .collab, .tab, .mainnav-link, .sheet-link, .subnav-item, a, button') || el) : null);

/** Covers the screen, growing out of `o` (or fading in when there is no origin). Resolves once it is covered. */
function cover(o) {
  if (morphPhase === 'cover' || morphPhase === 'covered') return coverDone; // already on its way: keep going
  if (morphAnim) morphAnim.cancel();
  const W = innerWidth, H = innerHeight, full = 'inset(0px 0px 0px 0px round 0px)';
  morph.style.setProperty('--mx', o ? `${Math.round((o.l + o.r) / 2)}px` : '50%');
  morph.style.setProperty('--my', o ? `${Math.round((o.t + o.b) / 2)}px` : '50%');
  morph.hidden = false;
  const l = Math.max(0, o ? o.l : 0), t = Math.max(0, o ? o.t : 0), r = Math.max(0, o ? W - o.r : 0), b = Math.max(0, o ? H - o.b : 0);
  const dur = o ? COVER_MS : 200;
  const a = morph.animate(o
    ? [{ clipPath: `inset(${t}px ${r}px ${b}px ${l}px round ${o.rad}px)` }, { clipPath: full }]
    : [{ clipPath: full, opacity: 0 }, { clipPath: full, opacity: 1 }],
  { duration: dur, easing: o ? EASE_GROW : 'ease-out', fill: 'forwards' });
  morphAnim = a;
  morphPhase = 'cover';
  clearTimeout(morphSafety);
  morphSafety = setTimeout(uncover, 8000); // whatever happens, the page is never left covered
  // the growth eases out, so at 85% of its time the screen is covered: the page can switch then
  coverDone = new Promise((done) => {
    const fin = () => { if (morphAnim === a && morphPhase === 'cover') morphPhase = 'covered'; done(); };
    setTimeout(fin, Math.round(dur * 0.85));
    a.finished.then(fin, fin);
  });
  return coverDone;
}

/** Fades the cover away to show the page underneath. */
function uncover() {
  clearTimeout(morphSafety);
  if (!morphPhase || morphPhase === 'reveal') return;
  if (morphAnim) morphAnim.cancel();
  const a = morph.animate([{ opacity: 1 }, { opacity: 0 }], { duration: REVEAL_MS, easing: 'cubic-bezier(.15, 0, .2, 1)', fill: 'forwards' });
  morphAnim = a;
  morphPhase = 'reveal';
  const done = () => { if (morphAnim !== a) return; morph.hidden = true; a.cancel(); morphAnim = null; morphPhase = ''; };
  a.finished.then(done, () => {});
}

/** A panel or picture opens as if it grew out of `o` (transforms and opacity only). */
function growFrom(o, el, inner, ms = 460) {
  const to = el.getBoundingClientRect();
  if (!o || !to.width || !to.height) return null;
  const sx = o.w / to.width, sy = o.h / to.height;
  if (inner) inner.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' });
  return el.animate([
    { transformOrigin: '0 0', transform: `translate(${o.l - to.left}px, ${o.t - to.top}px) scale(${sx}, ${sy})`, opacity: 0.55 },
    { transformOrigin: '0 0', transform: 'none', opacity: 1 },
  ], { duration: ms, easing: 'cubic-bezier(.2, .85, .25, 1)' });
}
/** The reverse: shrinks back into `o`. Resolves when done. */
function shrinkInto(o, el, inner, ms = 300) {
  const fr = el.getBoundingClientRect();
  if (!o || !fr.width || !fr.height) return null;
  if (inner) inner.animate([{ opacity: 1 }, { opacity: 0, offset: 0.45 }, { opacity: 0 }], { duration: ms, fill: 'forwards' });
  return el.animate([
    { transformOrigin: '0 0', transform: 'none', opacity: 1 },
    { transformOrigin: '0 0', transform: `translate(${o.l - fr.left}px, ${o.t - fr.top}px) scale(${o.w / fr.width}, ${o.h / fr.height})`, opacity: 0.4 },
  ], { duration: ms, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' }).finished.catch(() => {});
}

// ---------------------------------------------------------------------------
//  Routing
// ---------------------------------------------------------------------------
function routeOf(href) {
  let url;
  try { url = new URL(href, BASE); } catch { return null; }
  if (url.origin !== location.origin) return null;
  if (!url.pathname.startsWith(BASE.pathname)) return null;
  const rest = url.pathname.slice(BASE.pathname.length).replace(/index\.html$/, '').replace(/^\/+/, '');
  const seg = rest.split('/')[0];
  if (!seg) return { key: 'home', hash: url.hash };
  return SEG[seg] ? { key: SEG[seg], hash: url.hash } : null;
}

function scrollToHash(hash, smooth) {
  if (!hash || hash.length < 2) return false;
  const el = document.getElementById(decodeURIComponent(hash.slice(1)));
  if (!el) return false;
  el.scrollIntoView({ behavior: smooth && !reduced.matches ? 'smooth' : 'auto', block: 'start' });
  return true;
}

function activate(key) {
  const prev = pages[current];
  const next = pages[key];
  if (prev && prev !== next) { prev.hidden = true; prev.removeAttribute('data-active'); }
  next.hidden = false;
  next.setAttribute('data-active', '');
  current = key;
  root.dataset.route = key;
  if (next.dataset.docTitle) document.title = next.dataset.docTitle;
  updateNav();
  watchTitle();
  onScroll();
  emit('vsr:route', { key });
}

let navToken = 0;
async function go(key, { hash = '', push = true, y = null, from = null } = {}) {
  if (!pages[key]) return;
  closeSheet(true);
  if (push) {
    const st = history.state || {};
    if (!st.key || st.key === current) history.replaceState({ ...st, key: current, y: window.scrollY }, '');
    const url = new URL(ROUTES[key], BASE);
    url.hash = hash || '';
    history.pushState({ key, y: 0 }, '', url);
  }
  const token = ++navToken;
  const moving = key !== current;
  if (moving) updateNav(key); // highlight moves at once, not after the page is ready
  // the next page grows out of what was tapped (back/forward: a short cross-fade)
  const covered = moving && motionOK() ? cover(from && from.nodeType ? originRect(from) : from) : null;
  try {
    if (!isLoaded(key)) {
      progress(true);
      const ok = await ensure(key);
      progress(false);
      if (token !== navToken) return; // the visitor has gone somewhere else meanwhile
      if (!ok) showFailed(key);
    }
    if (covered) {
      await covered;
      if (token !== navToken) return;
    }
    if (key === current) {
      updateNav();
      watchTitle();
      if (!scrollToHash(hash, true)) window.scrollTo({ top: y ?? 0, behavior: reduced.matches || y !== null ? 'auto' : 'smooth' });
      return;
    }
    root.dataset.dir = ORDER.indexOf(key) >= ORDER.indexOf(current) ? 'forward' : 'back';
    activate(key);
    if (!scrollToHash(hash, false)) window.scrollTo(0, y ?? 0);
    if (!reduced.matches) {
      const el = pages[key], cls = covered ? 'is-rising' : 'is-entering';
      el.classList.remove('is-entering', 'is-rising');
      void el.offsetWidth;
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), 520);
    }
  } finally {
    if (token === navToken) uncover(); // the newest navigation always takes the cover away
  }
}

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
history.replaceState({ ...(history.state || {}), key: current, y: window.scrollY }, '');

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a[href]');
  if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
  const href = a.getAttribute('href');
  if (/^(mailto:|tel:)/i.test(href)) return;
  if (a.hasAttribute('data-skip')) { e.preventDefault(); $('#main').focus({ preventScroll: false }); return; }
  const r = routeOf(a.href);
  if (!r) return;
  e.preventDefault();
  go(r.key, { hash: r.hash, from: a }).then(() => { if (a.dataset.scrollTo) flash(a.dataset.scrollTo); });
});

window.addEventListener('popstate', (e) => {
  if (modalOpen()) { closeModals(); return; }
  const st = e.state || {};
  const r = routeOf(location.href);
  const key = r ? r.key : st.key && pages[st.key] ? st.key : 'home';
  go(key, { hash: location.hash, push: false, y: typeof st.y === 'number' && st.key === key ? st.y : 0 });
});

// ---------------------------------------------------------------------------
//  Navigation indicators, top bar, app bar title
// ---------------------------------------------------------------------------
const topbar = $('[data-topbar]');
const navPill = $('.nav-pill');
const tabIndicator = $('.tab-indicator');
const appTitle = $('[data-appbar-title]');

function updateNav(key = current) {
  const nav = NAV_OF[key] || key;
  $$('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === nav;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const tab = TAB_OF[key] || 'more';
  const tabs = $$('.tabbar .tab');
  tabs.forEach((t) => t.classList.toggle('is-active', t.dataset.tab === tab));
  const idx = tabs.findIndex((t) => t.dataset.tab === tab);
  if (tabIndicator && idx >= 0) { tabIndicator.style.transform = `translateX(${idx * 100}%)`; tabIndicator.classList.add('is-ready'); }
  $$('.subnav-item').forEach((s) => {
    const on = routeOf(s.href)?.key === key;
    s.classList.toggle('is-active', on);
  });
  placePill();
  if (appTitle) {
    appTitle.textContent = key === 'home' ? '' : (pages[key].dataset.short || '');
    if (pages[key].dataset.tiny) appTitle.dataset.tiny = pages[key].dataset.tiny; else delete appTitle.dataset.tiny;
  }
}

function placePill() {
  if (!navPill) return;
  const active = $('.mainnav-link.is-active');
  if (!active || !active.offsetWidth) { navPill.classList.remove('is-ready'); return; }
  navPill.style.width = `${active.offsetWidth}px`;
  navPill.style.transform = `translateX(${active.offsetLeft}px)`;
  requestAnimationFrame(() => navPill.classList.add('is-ready'));
}

let titleObserver = null;
function watchTitle() {
  if (titleObserver) titleObserver.disconnect();
  topbar.classList.remove('show-title');
  const h = $('[data-page-title]', pages[current]);
  if (!h || !('IntersectionObserver' in window)) return;
  titleObserver = new IntersectionObserver(([en]) => {
    topbar.classList.toggle('show-title', !en.isIntersecting && en.boundingClientRect.top < 0);
  }, { rootMargin: `-${topbar.offsetHeight}px 0px 0px 0px` });
  titleObserver.observe(h);
}

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    topbar.classList.toggle('is-scrolled', window.scrollY > 8);
    ticking = false;
  });
}
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('resize', () => requestAnimationFrame(placePill), { passive: true });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(placePill);

// ---------------------------------------------------------------------------
//  Theme
// ---------------------------------------------------------------------------
const themeMeta = $('meta[name="theme-color"]');
function setTheme(t) {
  root.dataset.theme = t;
  try { localStorage.setItem('vsr-theme', t); } catch { /* private mode */ }
  if (themeMeta) themeMeta.content = t === 'light' ? '#f5f6fd' : '#070a1a';
  emit('vsr:theme', { theme: t });
}
$$('[data-theme-toggle]').forEach((b) => b.addEventListener('click', () => setTheme(root.dataset.theme === 'light' ? 'dark' : 'light')));
if (themeMeta) themeMeta.content = root.dataset.theme === 'light' ? '#f5f6fd' : '#070a1a';

// ---------------------------------------------------------------------------
//  Reveal on scroll · counters · pictures that wait until they are needed
// ---------------------------------------------------------------------------
const hasIO = 'IntersectionObserver' in window;
const revealIO = hasIO && !reduced.matches ? new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { en.target.classList.add('is-in'); revealIO.unobserve(en.target); }
}, { rootMargin: '0px 0px 12% 0px', threshold: 0 }) : null;

function revealSetup(scope) {
  const els = $$('.reveal', scope);
  if (!revealIO) { els.forEach((e) => e.classList.add('is-in')); return; }
  const vh = window.innerHeight;
  // things already on screen appear immediately (no flash), the rest animate in
  els.forEach((e) => {
    if (e.offsetParent !== null) {
      const r = e.getBoundingClientRect();
      if (r.top < vh && r.bottom > 0) e.classList.add('is-in');
    }
  });
  root.classList.add('reveal-on');
  els.forEach((e) => { if (!e.classList.contains('is-in')) revealIO.observe(e); });
}

const countIO = hasIO && !reduced.matches ? new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    countIO.unobserve(en.target);
    const el = en.target, to = Number(el.dataset.count) || 0, t0 = performance.now(), dur = 1300;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    el.textContent = '0';
    requestAnimationFrame(step);
  }
}, { threshold: 0.5 }) : null;
function countersSetup(scope) { if (countIO) $$('[data-count]', scope).forEach((n) => countIO.observe(n)); }

// <picture data-defer>: the files are requested only when the picture comes near the screen.
// In side-scrolling strips (cover carousel, cover strip) only the covers near the visible part load;
// the rest follow as the strip moves or is swiped.
function loadPicture(pic) {
  if (!pic.hasAttribute('data-defer')) return;
  pic.removeAttribute('data-defer');
  for (const s of $$('source[data-srcset]', pic)) { s.srcset = s.dataset.srcset; s.removeAttribute('data-srcset'); }
  const img = $('img[data-src]', pic);
  if (img) { img.src = img.dataset.src; img.removeAttribute('data-src'); }
}
function stripSetup(strip) {
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); loadPicture(en.target); }
  }, { root: strip, rootMargin: '0px 640px' });
  $$('picture[data-defer]', strip).forEach((p) => io.observe(p));
}
const deferIO = hasIO ? new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    deferIO.unobserve(en.target);
    if (en.target.matches('picture')) loadPicture(en.target); else stripSetup(en.target);
  }
}, { rootMargin: isSlow() ? '900px 0px' : '1400px 0px' }) : null;
function deferSetup(scope) {
  const pics = $$('picture[data-defer]', scope);
  if (!deferIO) { pics.forEach(loadPicture); return; }
  const targets = new Set(pics.map((p) => p.closest('[data-hscroll]') || p));
  targets.forEach((t) => deferIO.observe(t));
}

// ---------------------------------------------------------------------------
//  Toast + clipboard
// ---------------------------------------------------------------------------
const toastEl = $('.toast');
let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2200);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
/** "Authors, Title. Journal Vol(Issue), Pages (Year). https://doi.org/…" from what the list shows */
function citationOf(li) {
  const t = (sel) => ($(sel, li)?.textContent || '').replace(/\s+/g, ' ').trim();
  const doi = li.dataset.doi;
  return `${t('.pub-authors').replace(/\*/g, '')}, ${t('.pub-title')}. ${t('.pub-venue')}.${doi ? ` https://doi.org/${doi}` : ''}`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cite]');
  if (!b) return;
  const li = b.closest('.pub');
  const ok = await copy(b.dataset.cite || (li ? citationOf(li) : ''));
  toast(ok ? 'Citation copied to clipboard' : 'Could not copy. Please select the text manually.');
});

// ---------------------------------------------------------------------------
//  Modals: "More" sheet, member profile, lightbox
// ---------------------------------------------------------------------------
const sheet = $('#more-sheet');
const profile = $('.profile');
const lightbox = $('.lightbox');
let lastFocus = null;
const isOpen = (el) => !el.hidden && !el.classList.contains('is-closing');
const modalOpen = () => isOpen(sheet) || isOpen(profile) || isOpen(lightbox);

function lockScroll(on) {
  if (on) {
    const sb = window.innerWidth - root.clientWidth;
    root.style.overflow = 'hidden';
    if (sb > 0) document.body.style.paddingRight = `${sb}px`;
  } else {
    root.style.overflow = '';
    document.body.style.paddingRight = '';
  }
}
function openModal(el, focusSel) {
  if (el.classList.contains('is-closing')) finishClose(el); // reopened while it was closing
  lastFocus = document.activeElement;
  el.hidden = false;
  lockScroll(true);
  history.pushState({ ...(history.state || {}), modal: true }, '');
  const f = focusSel ? $(focusSel, el) : null;
  (f || el).focus?.({ preventScroll: true });
}
// a closing panel or picture: stop its animations and hide it
function finishClose(el) {
  for (const a of el.getAnimations ? el.getAnimations({ subtree: true }) : []) a.cancel();
  el.classList.remove('is-closing');
  el.hidden = true;
  if (el === profile) $('[data-profile-panel]', profile).style.animation = '';
}
// the profile shrinks back into its card, the photo back into its thumbnail (when they are on screen)
function closeAnimated(el) {
  if (!motionOK()) return false;
  let done = null;
  if (el === profile) {
    const panel = $('[data-profile-panel]', profile);
    done = shrinkInto(originRect(profileFrom), panel, $('[data-profile-body]', profile));
    profile.animate([{ opacity: 1 }, { opacity: 1, offset: done ? 0.5 : 0 }, { opacity: 0 }], { duration: done ? 300 : 180, fill: 'forwards' });
    if (!done) done = new Promise((r) => setTimeout(r, 180));
  } else if (el === lightbox) {
    const img = $('img', lbStage);
    done = img ? shrinkInto(rectOf(lbThumb()), img, null, 320) : null;
    lightbox.animate([{ opacity: 1 }, { opacity: 1, offset: done ? 0.55 : 0 }, { opacity: 0 }], { duration: done ? 320 : 180, fill: 'forwards' });
    if (!done) done = new Promise((r) => setTimeout(r, 180));
  }
  if (!done) return false;
  el.classList.add('is-closing');
  done.then(() => { if (el.classList.contains('is-closing')) finishClose(el); });
  return true;
}
function closeModals() {
  for (const el of [sheet, profile, lightbox]) {
    if (el.hidden || el.classList.contains('is-closing')) continue;
    if (el === sheet && !reduced.matches) {
      sheet.classList.add('is-closing');
      setTimeout(() => { sheet.hidden = true; sheet.classList.remove('is-closing'); $('[data-sheet-panel]', sheet).style.transform = ''; }, 260);
    } else if (!closeAnimated(el)) finishClose(el);
  }
  lockScroll(false);
  if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  emit('vsr:modal', { open: false });
}
// close via UI -> go back in history so the browser/phone back button stays in sync
function requestClose() {
  if (history.state && history.state.modal) history.back();
  else closeModals();
}
function closeSheet(silent) {
  if (!sheet.hidden && silent) { sheet.hidden = true; lockScroll(false); }
}

$$('[data-open-sheet]').forEach((b) => b.addEventListener('click', () => openModal(sheet, '.sheet-link')));
sheet.addEventListener('click', (e) => {
  if (e.target.closest('[data-close-sheet]')) requestClose();
  const link = e.target.closest('[data-close-sheet-link]');
  if (link) {
    // navigate after the sheet closes; replace the modal history entry
    e.preventDefault();
    e.stopPropagation();
    const r = routeOf(link.href);
    const from = motionOK() ? originRect(link) : null;
    sheet.hidden = true;
    lockScroll(false);
    if (history.state && history.state.modal) history.replaceState({ key: current, y: window.scrollY }, '');
    if (r) go(r.key, { hash: r.hash, from });
  }
});
// drag the sheet down to dismiss
(() => {
  const panel = $('[data-sheet-panel]', sheet);
  let y0 = null, dy = 0, t0 = 0;
  panel.addEventListener('pointerdown', (e) => { if (e.target.closest('a,button') && e.pointerType === 'mouse') return; y0 = e.clientY; dy = 0; t0 = performance.now(); });
  window.addEventListener('pointermove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    panel.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  window.addEventListener('pointerup', () => {
    if (y0 === null) return;
    const v = dy / Math.max(1, performance.now() - t0);
    y0 = null;
    if (dy > 90 || (v > 0.6 && dy > 20)) requestClose();
    else { panel.style.transition = 'transform .3s cubic-bezier(.16,1,.3,1)'; panel.style.transform = ''; setTimeout(() => { panel.style.transition = ''; }, 320); }
  });
})();

// member profile (the profiles live with the People page); it grows out of the card that was tapped
let profileFrom = null;
function openProfile(card) {
  const tpl = document.getElementById(`tpl-${card.dataset.member}`);
  if (!tpl) return false;
  const body = $('[data-profile-body]', profile);
  const panel = $('[data-profile-panel]', profile);
  body.replaceChildren(tpl.content.cloneNode(true));
  panel.scrollTop = 0;
  if (profile.classList.contains('is-closing')) finishClose(profile);
  profileFrom = card;
  const o = motionOK() ? originRect(card) : null;
  if (o) panel.style.animation = 'none'; // the grow-out replaces the usual rise
  openModal(profile, '.profile-close');
  if (o && !growFrom(o, panel, body)) panel.style.animation = '';
  return true;
}
document.addEventListener('click', (e) => {
  const card = e.target.closest('[data-member]');
  if (!card) return;
  if (!openProfile(card)) ensure('people').then((ok) => ok && openProfile(card));
});
profile.addEventListener('click', (e) => { if (e.target.closest('[data-close-profile]')) requestClose(); });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalOpen()) { e.preventDefault(); requestClose(); }
  if (!lightbox.hidden) {
    if (e.key === 'ArrowRight') lbStep(1);
    if (e.key === 'ArrowLeft') lbStep(-1);
  }
});

// ---- lightbox ----
const lbStage = $('[data-lb-stage]', lightbox);
const lbCaption = $('[data-lb-caption]', lightbox);
let lbItems = [], lbIndex = 0, lbZoom = false;

// AVIF is used for the big picture when the browser already shows AVIF pictures on the page
function avifSupported() {
  for (const img of $$('picture > img')) {
    const src = img.currentSrc;
    if (!src || !img.parentElement.querySelector('source[type="image/avif"][srcset]')) continue;
    return /\.avif(\?|$)/i.test(src);
  }
  return false;
}

function lbRender(dir = 0) {
  const it = lbItems[lbIndex];
  const big = (it.avif && avifSupported() ? it.avif : it.src);
  const img = new Image();
  img.decoding = 'async';
  img.alt = it.caption || '';
  if (it.w && it.h) { img.width = it.w; img.height = it.h; lbFit(img, it); }
  const fallback = () => { if (img.src !== new URL(it.fallback, BASE).href) img.src = it.fallback; };
  if (it.thumb && new URL(it.thumb, BASE).href !== new URL(big, BASE).href) {
    // show the picture that is already on screen at once, then swap in the big one when it is ready
    img.src = it.thumb;
    const full = new Image();
    full.decoding = 'async';
    full.onload = () => {
      const show = () => { if (img.isConnected && lbItems[lbIndex] === it) img.src = full.src; };
      (full.decode ? full.decode() : Promise.resolve()).then(show, show);
    };
    full.onerror = () => { if (full.src !== new URL(it.fallback, BASE).href) full.src = it.fallback; };
    full.src = big;
  } else {
    img.onerror = fallback;
    img.src = big;
  }
  if (dir && !reduced.matches) { img.style.opacity = '0'; img.style.transform = `translateX(${dir * 40}px)`; }
  lbStage.replaceChildren(img);
  if (dir && !reduced.matches) requestAnimationFrame(() => requestAnimationFrame(() => { img.style.opacity = ''; img.style.transform = ''; }));
  lbCaption.textContent = it.caption || '';
  lightbox.classList.toggle('is-single', lbItems.length < 2);
  lbZoom = false;
  // preload neighbours
  [1, -1].forEach((k) => { const n = lbItems[(lbIndex + k + lbItems.length) % lbItems.length]; if (n && n !== it) { const p = new Image(); p.src = n.avif && avifSupported() ? n.avif : n.src; } });
}
function lbStep(k) {
  if (lbItems.length < 2) return;
  lbIndex = (lbIndex + k + lbItems.length) % lbItems.length;
  lbRender(k);
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-lightbox]');
  if (!t) return;
  e.preventDefault();
  const group = t.dataset.group;
  const scope = pages[current] || document;
  const seen = new Set();
  lbItems = (group ? $$(`[data-lightbox][data-group="${CSS.escape(group)}"]`, scope) : [t])
    .filter((x) => { if (seen.has(x.dataset.lightbox)) return false; seen.add(x.dataset.lightbox); return true; })
    .map((x) => {
      const shown = $('img', x);
      return { src: x.dataset.lightbox, avif: x.dataset.avif || '', fallback: x.dataset.fallback || x.dataset.lightbox, caption: x.dataset.caption, w: +x.dataset.w || 0, h: +x.dataset.h || 0, thumb: shown && shown.complete && shown.naturalWidth ? shown.currentSrc : '' };
    });
  lbIndex = Math.max(0, lbItems.findIndex((x) => x.src === t.dataset.lightbox));
  const from = motionOK() ? rectOf($('picture, img', t) || t) : null;
  lbRender();
  openModal(lightbox, '[data-lb-close]');
  const img = $('img', lbStage);
  if (from && img) {
    // zoom out of the thumbnail: same centre, scaled to the thumbnail's width
    const to = img.getBoundingClientRect();
    if (to.width && to.height) {
      const s = from.w / to.width;
      img.animate([
        { transform: `translate(${from.l + from.w / 2 - (to.left + to.width / 2)}px, ${from.t + from.h / 2 - (to.top + to.height / 2)}px) scale(${s})`, opacity: 0.6 },
        { transform: 'none', opacity: 1 },
      ], { duration: 420, easing: EASE_GROW });
    }
  }
});
// the picture gets its final size at once (from the full photo's dimensions), so it does not jump when the
// sharp version replaces the thumbnail, and the zoom knows where it ends
function lbFit(img, it) {
  if (!it.w || !it.h) return;
  const k = Math.min(1, Math.min(innerWidth * 0.94, 1600) / it.w, Math.max(120, innerHeight - 150) / it.h);
  img.style.width = `${Math.round(it.w * k)}px`;
  img.style.height = `${Math.round(it.h * k)}px`;
}
window.addEventListener('resize', () => { const img = $('img', lbStage); if (!lightbox.hidden && img && lbItems[lbIndex]) lbFit(img, lbItems[lbIndex]); }, { passive: true });
// the thumbnail of the photo now shown, if it is on screen (to shrink back into)
function lbThumb() {
  const it = lbItems[lbIndex];
  if (!it) return null;
  for (const x of $$('[data-lightbox]', pages[current] || document)) {
    if (x.dataset.lightbox !== it.src || x.closest('[aria-hidden="true"]')) continue;
    const pic = $('picture, img', x) || x;
    if (rectOf(pic)) return pic;
  }
  return null;
}
lightbox.addEventListener('click', (e) => {
  if (e.target.closest('[data-lb-close]')) return requestClose();
  if (e.target.closest('[data-lb-prev]')) return lbStep(-1);
  if (e.target.closest('[data-lb-next]')) return lbStep(1);
});
// swipe / tap-to-zoom
(() => {
  let x0 = null, y0 = 0, dx = 0, moved = false;
  lbStage.addEventListener('pointerdown', (e) => { x0 = e.clientX; y0 = e.clientY; dx = 0; moved = false; });
  lbStage.addEventListener('pointermove', (e) => {
    if (x0 === null || lbZoom) return;
    dx = e.clientX - x0;
    if (Math.abs(dx) > 6) moved = true;
    const img = $('img', lbStage);
    if (img && moved) { img.style.transition = 'none'; img.style.transform = `translateX(${dx}px)`; }
  });
  const end = (e) => {
    if (x0 === null) return;
    const img = $('img', lbStage);
    const dy = e.clientY - y0;
    x0 = null;
    if (img) img.style.transition = '';
    if (!moved) {
      if (e.target === lbStage || e.target === lightbox) { requestClose(); return; }
      if (img && e.target === img) {
        lbZoom = !lbZoom;
        const r = img.getBoundingClientRect();
        img.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
        img.style.transform = lbZoom ? 'scale(2)' : '';
      }
      return;
    }
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) lbStep(dx < 0 ? 1 : -1);
    else if (img) img.style.transform = '';
  };
  lbStage.addEventListener('pointerup', end);
  lbStage.addEventListener('pointercancel', end);
})();

// ---------------------------------------------------------------------------
//  Publications: search, filters, year chart
// ---------------------------------------------------------------------------
const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
function initPublications(page) {
  const input = $('[data-pub-search]', page);
  const items = $$('.pub', page);
  if (!input || !items.length) return;
  const years = $$('[data-year-block]', page);
  const eras = $$('[data-era-block]', page);
  const count = $('[data-pub-count]', page);
  const empty = $('[data-pub-empty]', page);
  const bars = $$('.bar', page);
  const chips = $$('[data-filter]', page);
  let filter = 'all', year = null, timer;
  const hints = [input.placeholder, 'Search title, author, year…', 'Search papers…'];
  const ctx2d = document.createElement('canvas').getContext('2d');
  const fitHint = () => {
    const cs = getComputedStyle(input), room = input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (room <= 0) return;
    ctx2d.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    input.placeholder = hints.find((h) => ctx2d.measureText(h).width <= room) || hints[hints.length - 1];
  };
  if (window.ResizeObserver) new ResizeObserver(fitHint).observe(input);
  if (document.fonts) document.fonts.ready.then(fitHint);
  // what each paper can be found by: title, authors, journal, volume/pages, year, notes, DOI
  const index = new Map(items.map((el) => [el, norm(['.pub-title', '.pub-authors', '.pub-venue', '.pub-tags'].map((s) => $(s, el)?.textContent || '').join(' ') + ' ' + (el.dataset.doi || '')).replace(/\*/g, '')]));

  function apply() {
    const terms = norm(input.value.trim()).split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const el of items) {
      const d = el.dataset;
      let ok = true;
      if (filter === 'iiser') ok = d.era === 'iiser';
      else if (filter === 'before') ok = d.era === 'before';
      else if (filter === 'cover') ok = 'cover' in d;
      else if (filter === 'corresponding') ok = 'corr' in d;
      else if (filter === 'chapter') ok = d.type === 'chapter';
      if (ok && year) ok = d.year === year;
      if (ok && terms.length) { const s = index.get(el); ok = terms.every((t) => s.includes(t)); }
      el.classList.toggle('is-hidden', !ok);
      if (ok) shown++;
    }
    for (const y of years) {
      const n = $$('.pub:not(.is-hidden)', y).length;
      y.classList.toggle('is-hidden', n === 0);
      const c = $('[data-year-count]', y);
      if (c) c.textContent = n;
    }
    for (const e of eras) e.classList.toggle('is-hidden', !$('.pub:not(.is-hidden)', e));
    const total = items.length;
    count.textContent = shown === total ? `Showing all ${total}` : `Showing ${shown} of ${total}${year ? ` · ${year}` : ''}`;
    empty.hidden = shown !== 0;
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(apply, 70); });
  chips.forEach((c) => c.addEventListener('click', () => {
    filter = c.dataset.filter;
    chips.forEach((x) => { const on = x === c; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on); });
    apply();
  }));
  bars.forEach((b) => b.addEventListener('click', () => {
    year = year === b.dataset.year ? null : b.dataset.year;
    bars.forEach((x) => x.classList.toggle('is-active', x.dataset.year === year));
    apply();
    const tb = $('[data-pub-toolbar]', page);
    const top = tb.getBoundingClientRect().top + window.scrollY - topbar.offsetHeight - 8;
    if (window.scrollY < top || year) window.scrollTo({ top, behavior: reduced.matches ? 'auto' : 'smooth' });
  }));
  if (input.value) apply(); // text typed before the page was ready
}

// ---------------------------------------------------------------------------
//  People: batch filter · Alumni: search · Gallery: year filter
// ---------------------------------------------------------------------------
function chipFilter(container, attr, targets, groups) {
  if (!container) return;
  const chips = $$('.chip', container);
  chips.forEach((c) => c.addEventListener('click', () => {
    const v = c.dataset[attr];
    chips.forEach((x) => { const on = x === c; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on); });
    targets().forEach((t) => t.classList.toggle('is-filtered', v !== 'all' && t.dataset[attr] !== v));
    if (groups) groups().forEach((g) => { g.hidden = !$$(`:scope .member:not(.is-filtered)`, g).length; });
  }));
}

function initAlumni(al) {
  const input = $('[data-past-search]', al);
  if (!input) return;
  const groupsEls = $$('[data-past-group]', al);
  const empty = $('[data-past-empty]', al);
  input.addEventListener('input', () => {
    const q = norm(input.value).trim();
    let any = false;
    for (const grp of groupsEls) {
      let n = 0;
      for (const li of $$('[data-past-item]', grp)) {
        const ok = !q || norm(li.textContent).includes(q);
        li.hidden = !ok;
        if (ok) n++;
      }
      grp.hidden = n === 0;
      if (n) any = true;
    }
    empty.hidden = any;
  });
}

// ---------------------------------------------------------------------------
//  Research: timescale bands + diagrams · Collaborators: network
// ---------------------------------------------------------------------------
function initTimescale(scope) {
  const ts = $('[data-timescale]', scope);
  if (!ts) return;
  const info = $('[data-ts-info]', ts);
  const bands = $$('.ts-band', ts);
  const pick = (b) => { bands.forEach((x) => x.classList.toggle('is-active', x === b)); info.textContent = b.dataset.text; };
  bands.forEach((b) => { b.addEventListener('click', () => pick(b)); b.addEventListener('pointerenter', () => hoverable.matches && pick(b)); });
}

// research diagrams: animate only while they are on screen
function initDiagrams(scope) {
  const figs = $$('[data-dia]', scope);
  if (!figs.length || !hasIO) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) en.target.classList.toggle('is-paused', !en.isIntersecting);
  }, { rootMargin: '80px 0px' });
  figs.forEach((f) => io.observe(f));
}

function flash(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('is-flash');
  setTimeout(() => el.classList.remove('is-flash'), 1600);
}

function initNetwork(scope) {
  const net = $('[data-net]', scope);
  if (!net) return;
  const info = $('[data-net-info]', net);
  const tpl = $('[data-net-templates]', scope);
  const nodes = $$('[data-net-node]', net);
  let auto = null, idx = -1;
  const show = (i) => {
    idx = i;
    nodes.forEach((n) => n.classList.toggle('is-active', +n.dataset.netNode === i));
    const src = tpl && tpl.content.querySelector(`[data-net-tpl="${i}"]`);
    if (src) info.replaceChildren(src.cloneNode(true));
  };
  nodes.forEach((n) => n.addEventListener('click', () => { stop(); show(+n.dataset.netNode); }));
  const stop = () => { clearInterval(auto); auto = null; };
  const start = () => {
    if (auto || reduced.matches) return;
    auto = setInterval(() => show((idx + 1) % nodes.length), 3600);
  };
  show(0);
  window.addEventListener('vsr:route', (e) => (e.detail.key === 'collaborators' ? start() : stop()));
  if (current === 'collaborators' && !pages.collaborators.hidden) start();
  net.addEventListener('pointerdown', stop, { once: true });
}

// ---------------------------------------------------------------------------
//  Home: hero molecule + Jablonski diagram (loaded only when needed)
// ---------------------------------------------------------------------------
// computers and tablets, not phones: the same condition as the CSS that shows the molecule
const moleculeScreen = window.matchMedia('(min-width: 1080px), (min-width: 900px) and (min-height: 600px), (min-width: 600px) and (min-height: 600px) and (orientation: portrait)');
let heroLoaded = false, jabLoaded = false;
function maybeLoadHome() {
  if (current !== 'home' || !isLoaded('home')) return;
  if (!jabLoaded) {
    jabLoaded = true;
    const jab = $('[data-jablonski]');
    if (jab) import('./jablonski.js').then((m) => m.initJablonski(jab)).catch((err) => console.warn('jablonski', err));
  }
  if (!heroLoaded && moleculeScreen.matches) {
    heroLoaded = true;
    const canvas = $('[data-hero-canvas]');
    if (canvas) import('./hero.js').then((m) => m.initHero(canvas)).catch((err) => console.warn('hero', err));
  }
}
window.addEventListener('vsr:route', maybeLoadHome);
if (moleculeScreen.addEventListener) moleculeScreen.addEventListener('change', maybeLoadHome); // a window made bigger, a tablet turned

// ---------------------------------------------------------------------------
//  Per-page set-up, run once when a page's content is in the document
// ---------------------------------------------------------------------------
const INIT = {
  research: (el) => { initTimescale(el); initDiagrams(el); },
  people: (el) => chipFilter($('[data-batch-filter]', el), 'batch', () => $$('.member', el), () => $$('[data-member-group]', el)),
  alumni: initAlumni,
  gallery: (el) => chipFilter($('[data-gallery-filter]', el), 'year', () => $$('.g-item', el)),
  publications: initPublications,
  collaborators: initNetwork,
};
const hydrated = new Set();
function hydrate(key) {
  if (hydrated.has(key)) return;
  hydrated.add(key);
  const el = pages[key];
  revealSetup(el);
  countersSetup(el);
  deferSetup(el);
  if (INIT[key]) INIT[key](el);
}

// Fetch the other pages quietly once this one has loaded, so they open instantly.
// On slow or data-saver connections only the page a visitor points at / touches is fetched.
function preparePages() {
  const intent = (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    const r = a && routeOf(a.href);
    if (r && !isLoaded(r.key)) fetchPart(r.key);
  };
  document.addEventListener('pointerover', intent, { passive: true });
  document.addEventListener('touchstart', intent, { passive: true });
  document.addEventListener('focusin', intent);
  if (isSlow()) return;
  const queue = ['research', 'people', 'publications', 'pi', 'alumni', 'collaborators', 'gallery', 'news', 'contact', 'funding', 'home'].filter((k) => pages[k] && !isLoaded(k));
  const ready = [];
  // Build fetched pages (still hidden) while the browser has nothing else to do and the visitor is
  // not scrolling, so a later tap only has to show them: no long frame in the middle of the transition.
  let lastScroll = 0;
  window.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
  const build = (deadline) => {
    if (!ready.length) return;
    if (performance.now() - lastScroll < 800 || (deadline && deadline.timeRemaining() < 12 && !deadline.didTimeout)) { idle(build, 150, 900); return; }
    const k = ready.shift();
    if (!isLoaded(k) && k !== current) ensure(k);
    if (ready.length) idle(build, 120, 900);
  };
  const next = () => {
    const k = queue.shift();
    if (k) fetchPart(k, true).then((html) => { if (html) { ready.push(k); if (ready.length === 1) idle(build, 150, 900); } idle(next); });
  };
  const begin = () => idle(next, 600);
  if (document.readyState === 'complete') begin(); else window.addEventListener('load', begin, { once: true });
}

// ---------------------------------------------------------------------------
//  Self-repair: browsers can remember an old "moved permanently" answer for the
//  main address (e.g. after a custom domain was set and removed again) and keep
//  redirecting to a dead address. Re-fetching the main address with
//  cache:'reload' replaces that stored answer with the real page.
// ---------------------------------------------------------------------------
function healStoredRedirects() {
  const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!secure || !window.fetch) return;
  const cameViaOtherAddress = location.pathname !== BASE.pathname;
  if (/\/index\.html$/i.test(location.pathname)) {
    const clean = new URL(location.href);
    clean.pathname = clean.pathname.replace(/index\.html$/i, '');
    history.replaceState(history.state, '', clean);
  }
  // Visitors who opened the main address directly obviously have no stale answer for it.
  if (!cameViaOtherAddress) return;
  let done = false;
  try { done = sessionStorage.getItem('vsr-heal') === '1'; } catch { /* private mode */ }
  if (done) return;
  const run = async () => {
    try { await fetch(BASE.href, { cache: 'reload', credentials: 'same-origin', redirect: 'manual' }); } catch { /* offline */ }
    try { sessionStorage.setItem('vsr-heal', '1'); } catch { /* private mode */ }
  };
  if ('requestIdleCallback' in window) requestIdleCallback(() => run(), { timeout: 3000 }); else setTimeout(run, 1200);
}

// ---------------------------------------------------------------------------
//  Service worker (offline + instant repeat visits)
// ---------------------------------------------------------------------------
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  const reg = () => navigator.serviceWorker.register('sw.js').catch(() => {});
  if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg, { once: true });
}

// ---------------------------------------------------------------------------
//  Start
// ---------------------------------------------------------------------------
function start() {
  // the address bar decides which page is shown (also when an offline copy of another page was served)
  const fromUrl = routeOf(location.href);
  if (fromUrl && fromUrl.key !== current && pages[fromUrl.key]) {
    pages[current].hidden = true;
    pages[current].removeAttribute('data-active');
    current = fromUrl.key;
    root.dataset.route = current;
    pages[current].setAttribute('data-active', '');
    if (pages[current].dataset.docTitle) document.title = pages[current].dataset.docTitle;
  }
  pages[current].hidden = false;
  updateNav();
  watchTitle();
  onScroll();
  for (const key of Object.keys(pages)) if (isLoaded(key)) hydrate(key);
  if (isLoaded(current)) {
    maybeLoadHome();
    if (location.hash) requestAnimationFrame(() => scrollToHash(location.hash, false));
  } else {
    go(current, { push: false, hash: location.hash }).then(maybeLoadHome);
  }
  healStoredRedirects();
  registerSW();
  preparePages();
}
start();
