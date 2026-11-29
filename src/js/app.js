// ===========================================================================
//  VSR lab website — app shell
//  All pages live in one document, so switching pages is instant (no network
//  round trip). URLs still change normally, and every page also exists as its
//  own HTML file so links, bookmarks and search engines work.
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

function go(key, { hash = '', push = true, y = null } = {}) {
  if (!pages[key]) return;
  closeSheet(true);
  if (push) {
    history.replaceState({ ...(history.state || {}), key: current, y: window.scrollY }, '');
    const url = new URL(ROUTES[key], BASE);
    url.hash = hash || '';
    history.pushState({ key, y: 0 }, '', url);
  }
  if (key === current) {
    if (!scrollToHash(hash, true)) window.scrollTo({ top: y ?? 0, behavior: reduced.matches || y !== null ? 'auto' : 'smooth' });
    return;
  }
  root.dataset.dir = ORDER.indexOf(key) >= ORDER.indexOf(current) ? 'forward' : 'back';
  const swap = () => {
    activate(key);
    if (!scrollToHash(hash, false)) window.scrollTo(0, y ?? 0);
  };
  if (document.startViewTransition && !reduced.matches && document.visibilityState === 'visible') {
    try { document.startViewTransition(swap); } catch { swap(); }
  } else {
    swap();
    if (!reduced.matches) {
      const el = pages[key];
      el.classList.remove('is-entering');
      void el.offsetWidth;
      el.classList.add('is-entering');
      setTimeout(() => el.classList.remove('is-entering'), 500);
    }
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
  go(r.key, { hash: r.hash });
  if (a.dataset.scrollTo) flash(a.dataset.scrollTo);
});

window.addEventListener('popstate', (e) => {
  if (modalOpen()) { closeModals(); return; }
  const st = e.state || {};
  const r = routeOf(location.href) || { key: 'home', hash: '' };
  go(st.key && pages[st.key] ? st.key : r.key, { hash: location.hash, push: false, y: typeof st.y === 'number' ? st.y : 0 });
});

// ---------------------------------------------------------------------------
//  Navigation indicators, top bar, app bar title
// ---------------------------------------------------------------------------
const topbar = $('[data-topbar]');
const navPill = $('.nav-pill');
const tabIndicator = $('.tab-indicator');
const appTitle = $('[data-appbar-title]');

function updateNav() {
  const nav = NAV_OF[current] || current;
  $$('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === nav;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const tab = TAB_OF[current] || 'more';
  const tabs = $$('.tabbar .tab');
  tabs.forEach((t) => t.classList.toggle('is-active', t.dataset.tab === tab));
  const idx = tabs.findIndex((t) => t.dataset.tab === tab);
  if (tabIndicator && idx >= 0) { tabIndicator.style.transform = `translateX(${idx * 100}%)`; tabIndicator.classList.add('is-ready'); }
  $$('.subnav-item').forEach((s) => {
    const on = routeOf(s.href)?.key === current;
    s.classList.toggle('is-active', on);
  });
  placePill();
  if (appTitle) appTitle.textContent = current === 'home' ? '' : (pages[current].dataset.short || '');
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
//  Reveal on scroll + counters
// ---------------------------------------------------------------------------
function initReveal() {
  const els = $$('.reveal');
  if (!('IntersectionObserver' in window) || reduced.matches) { els.forEach((e) => e.classList.add('is-in')); return; }
  const vh = window.innerHeight;
  // things already on screen appear immediately (no flash), the rest animate in
  els.forEach((e) => {
    if (e.offsetParent !== null) {
      const r = e.getBoundingClientRect();
      if (r.top < vh && r.bottom > 0) e.classList.add('is-in');
    }
  });
  root.classList.add('reveal-on');
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
    }
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.08 });
  els.forEach((e) => { if (!e.classList.contains('is-in')) io.observe(e); });
}

function initCounters() {
  const nums = $$('[data-count]');
  if (!nums.length || !('IntersectionObserver' in window) || reduced.matches) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const el = en.target, to = Number(el.dataset.count) || 0, t0 = performance.now(), dur = 1300;
      const step = (t) => {
        const p = Math.min(1, (t - t0) / dur);
        el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(step);
      };
      el.textContent = '0';
      requestAnimationFrame(step);
    }
  }, { threshold: 0.5 });
  nums.forEach((n) => io.observe(n));
}

// spotlight effect that follows the pointer on cards
if (hoverable.matches) {
  document.addEventListener('pointermove', (e) => {
    const c = e.target.closest && e.target.closest('.spot');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${e.clientX - r.left}px`);
    c.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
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
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cite]');
  if (!b) return;
  const ok = await copy(b.dataset.cite);
  toast(ok ? 'Citation copied to clipboard' : 'Could not copy — please select the text manually');
});

// ---------------------------------------------------------------------------
//  Modals: "More" sheet, member profile, lightbox
// ---------------------------------------------------------------------------
const sheet = $('#more-sheet');
const profile = $('.profile');
const lightbox = $('.lightbox');
let lastFocus = null;
const modalOpen = () => !sheet.hidden || !profile.hidden || !lightbox.hidden;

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
  lastFocus = document.activeElement;
  el.hidden = false;
  lockScroll(true);
  history.pushState({ ...(history.state || {}), modal: true }, '');
  const f = focusSel ? $(focusSel, el) : null;
  (f || el).focus?.({ preventScroll: true });
}
function closeModals() {
  for (const el of [sheet, profile, lightbox]) {
    if (el.hidden) continue;
    if (el === sheet && !reduced.matches) {
      sheet.classList.add('is-closing');
      setTimeout(() => { sheet.hidden = true; sheet.classList.remove('is-closing'); $('[data-sheet-panel]', sheet).style.transform = ''; }, 260);
    } else el.hidden = true;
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
    sheet.hidden = true;
    lockScroll(false);
    if (history.state && history.state.modal) history.replaceState({ key: current, y: window.scrollY }, '');
    if (r) go(r.key, { hash: r.hash });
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

// member profile
document.addEventListener('click', (e) => {
  const card = e.target.closest('[data-member]');
  if (!card) return;
  const tpl = document.getElementById(`tpl-${card.dataset.member}`);
  if (!tpl) return;
  const body = $('[data-profile-body]', profile);
  body.replaceChildren(tpl.content.cloneNode(true));
  $('[data-profile-panel]', profile).scrollTop = 0;
  openModal(profile, '.profile-close');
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

function lbRender(dir = 0) {
  const it = lbItems[lbIndex];
  const img = new Image();
  img.decoding = 'async';
  img.alt = it.caption || '';
  if (it.w && it.h) { img.width = it.w; img.height = it.h; }
  img.onerror = () => { if (img.src !== new URL(it.fallback, BASE).href) img.src = it.fallback; };
  img.src = it.src;
  if (dir && !reduced.matches) { img.style.opacity = '0'; img.style.transform = `translateX(${dir * 40}px)`; }
  lbStage.replaceChildren(img);
  if (dir && !reduced.matches) requestAnimationFrame(() => requestAnimationFrame(() => { img.style.opacity = ''; img.style.transform = ''; }));
  lbCaption.textContent = it.caption || '';
  lightbox.classList.toggle('is-single', lbItems.length < 2);
  lbZoom = false;
  // preload neighbours
  [1, -1].forEach((k) => { const n = lbItems[(lbIndex + k + lbItems.length) % lbItems.length]; if (n && n !== it) { const p = new Image(); p.src = n.src; } });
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
    .map((x) => ({ src: x.dataset.lightbox, fallback: x.dataset.fallback || x.dataset.lightbox, caption: x.dataset.caption, w: +x.dataset.w || 0, h: +x.dataset.h || 0 }));
  lbIndex = Math.max(0, lbItems.findIndex((x) => x.src === t.dataset.lightbox));
  lbRender();
  openModal(lightbox, '[data-lb-close]');
});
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
function initPublications() {
  const page = pages.publications;
  if (!page) return;
  const input = $('[data-pub-search]', page);
  const items = $$('.pub', page);
  const years = $$('[data-year-block]', page);
  const eras = $$('[data-era-block]', page);
  const count = $('[data-pub-count]', page);
  const empty = $('[data-pub-empty]', page);
  const bars = $$('.bar', page);
  const chips = $$('[data-filter]', page);
  let filter = 'all', year = null, timer;
  const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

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
      if (ok && terms.length) ok = terms.every((t) => d.s.includes(t));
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

function initPeople() {
  const page = pages.people;
  if (page) chipFilter($('[data-batch-filter]', page), 'batch', () => $$('.member', page), () => $$('[data-member-group]', page));
  const g = pages.gallery;
  if (g) chipFilter($('[data-gallery-filter]', g), 'year', () => $$('.g-item', g));
  const al = pages.alumni;
  const input = al && $('[data-past-search]', al);
  if (input) {
    const groupsEls = $$('[data-past-group]', al);
    const empty = $('[data-past-empty]', al);
    input.addEventListener('input', () => {
      const q = input.value.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').trim();
      let any = false;
      for (const grp of groupsEls) {
        let n = 0;
        for (const li of $$('[data-past-item]', grp)) {
          const ok = !q || li.textContent.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').includes(q);
          li.hidden = !ok;
          if (ok) n++;
        }
        grp.hidden = n === 0;
        if (n) any = true;
      }
      empty.hidden = any;
    });
  }
}

// ---------------------------------------------------------------------------
//  Research: timescale bands · Collaborators: network
// ---------------------------------------------------------------------------
function initTimescale() {
  const ts = $('[data-timescale]');
  if (!ts) return;
  const info = $('[data-ts-info]', ts);
  const bands = $$('.ts-band', ts);
  const pick = (b) => { bands.forEach((x) => x.classList.toggle('is-active', x === b)); info.textContent = b.dataset.text; };
  bands.forEach((b) => { b.addEventListener('click', () => pick(b)); b.addEventListener('pointerenter', () => hoverable.matches && pick(b)); });
}

function flash(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('is-flash');
  setTimeout(() => el.classList.remove('is-flash'), 1600);
}

function initNetwork() {
  const net = $('[data-net]');
  if (!net) return;
  const info = $('[data-net-info]', net);
  const tpl = $('[data-net-templates]');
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
  if (current === 'collaborators') start();
  net.addEventListener('pointerdown', stop, { once: true });
}

// ---------------------------------------------------------------------------
//  Home: hero molecule + Jablonski diagram (loaded only when needed)
// ---------------------------------------------------------------------------
let heroLoaded = false;
function maybeLoadHome() {
  if (current !== 'home' || heroLoaded) return;
  heroLoaded = true;
  const canvas = $('[data-hero-canvas]');
  if (canvas) import('./hero.js').then((m) => m.initHero(canvas)).catch((err) => console.warn('hero', err));
  const jab = $('[data-jablonski]');
  if (jab) import('./jablonski.js').then((m) => m.initJablonski(jab)).catch((err) => console.warn('jablonski', err));
}
window.addEventListener('vsr:route', maybeLoadHome);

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
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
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
  initReveal();
  initCounters();
  initPublications();
  initPeople();
  initTimescale();
  initNetwork();
  maybeLoadHome();
  if (location.hash) requestAnimationFrame(() => scrollToHash(location.hash, false));
  healStoredRedirects();
  registerSW();
}
start();
