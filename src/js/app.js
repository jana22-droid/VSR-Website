// ===========================================================================
//  VSR lab website: app shell
//  Switching pages happens inside one document, so it is instant (no full
//  page reload). Each page file carries its own content; the other pages are
//  small "parts" fetched quietly in the background after the first page has
//  loaded (on slow connections too; with data saver on, only when a link is
//  pointed at or opened). URLs change normally and every page is also a real HTML file,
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
// the Profile and password pages (built only with signing in) are pages of their own: every link there opens normally
const standalone = !Object.keys(pages).length;
let current = standalone || root.dataset.route in pages ? root.dataset.route : 'home';
const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
// slow: data saver on, a 2G connection, or measured speed below ~300 kbit/s
function isSlow() {
  const c = navigator.connection || {};
  return !!(c.saveData || /2g$/.test(c.effectiveType || '') || (c.downlink > 0 && c.downlink < 0.3));
}
const idle = (fn, delay = 0, wait = 2500) => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: wait }) : fn()), delay);

// Trusted Types (build context C8): the site's security policy lets only this one policy turn text into page
// content, so any other code that tried would be stopped by the browser. It is used for the site's own page parts
// (fetched from its own address) and its own fixed messages, and it only accepts this site's sw.js as the offline
// helper and, for signing in, Cloudflare's bot check (Turnstile; the page policy lists it only when signing in is on).
// Browsers without Trusted Types, and copies without the policy (GitHub Pages), use the text as it is.
const TURNSTILE_JS = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const trusted = (() => {
  try {
    return window.trustedTypes?.createPolicy('vsr', {
      createHTML: (html) => html,
      createScriptURL: (url) => {
        if (url === TURNSTILE_JS) return url;
        const u = new URL(url, BASE);
        if (u.origin === location.origin && u.pathname.endsWith('/sw.js')) return u.href;
        throw new TypeError(`Only the site's own sw.js may be the offline helper, not ${u.href}`);
      },
    }) || null;
  } catch {
    return null;
  }
})();
const asHTML = (html) => (trusted ? trusted.createHTML(html) : html);
const asScriptURL = (url) => (trusted ? trusted.createScriptURL(url) : url);

// ---------------------------------------------------------------------------
//  Page parts: content of the pages that are not in this HTML file
// ---------------------------------------------------------------------------
const partText = {};
const partHere = new Set(); // pages whose content has been downloaded (not necessarily built yet)
const isLoaded = (key) => !pages[key].hasAttribute('data-part');

function fetchPart(key, low = false) {
  if (isLoaded(key)) return Promise.resolve('');
  if (!partText[key]) {
    const opts = { credentials: 'same-origin' };
    if (low) opts.priority = 'low';
    const p = fetch(new URL(pages[key].dataset.part, BASE), opts)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => { partHere.add(key); return t; })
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
    tpl.innerHTML = asHTML(html);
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
    warmFonts(el);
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
  el.innerHTML = asHTML('<div class="container"><p class="empty" style="padding:40vh 0 0">This page could not be loaded. Please check your internet connection; it will appear as soon as you are back online.</p></div>');
}
window.addEventListener('online', () => { if (!isLoaded(current)) go(current, { push: false, hash: location.hash }); });

// ---------------------------------------------------------------------------
//  "App opening": the home page's panels and buttons (and the PI card on the People
//  page) open their page the way a member's profile opens out of its card: a card
//  grows from the panel to the whole screen with a light spring and the page, laid
//  out in full, shows through it as it grows, while the page behind dims. Back (and
//  Home, for a page opened from the home page) closes it into the panel again, which
//  catches it with a small bounce. Only three plain layers move (the dimming, the
//  page, and the card above it), by transforms and opacity alone, so the graphics chip
//  does it all without extra drawing passes, on phones, tablets and computers alike.
//  Safari (and every browser on an iPad or iPhone, all of which are Safari inside) only
//  hands an animation to the graphics chip if its timing is a plain curve, so the spring
//  is written out as keyframes (see SPRING), never as a CSS linear() curve, and nothing
//  but transform and opacity is animated. While a panel is pressed, the page is laid out
//  in advance but kept invisible to the browser's tap checks (see prepare), so a single
//  tap opens it. A second click while a page opens or closes does not restart anything.
//  Everything else switches pages directly. With "reduce motion" on, nothing moves.
//  On a computer (a mouse), a panel opens as a card instead (see openCard, below).
// ---------------------------------------------------------------------------
const OPEN_MS = 560, CLOSE_MS = 400;
const EASE_GROW = 'cubic-bezier(.2, .85, .25, 1)';
/** A lightly damped spring that starts briskly, overshoots by about 2% and settles: how far along it is (0 to 1) at 41
 *  even steps in time. Animations follow it as keyframes with straight steps in between, which every browser hands to
 *  the graphics chip; the same curve as a CSS linear() easing would make Safari run the whole page on the main thread,
 *  frame by frame, where it stutters. */
const SPRING = (() => {
  const w = 10, z = 0.78, n = 2400, pts = [];
  let x = 0, v = 2;
  for (let i = 0; i <= n; i++) {
    if (i % 60 === 0) pts.push(i === n ? 1 : Math.round(x * 1e4) / 1e4);
    const a = -w * w * (x - 1) - 2 * z * w * v;
    v += a / n; x += v / n;
  }
  return pts;
})();
/** Keyframes that follow the spring, for a transform given by `at(p)` (p = 0 at the start, 1 at the end). */
const springFrames = (at) => SPRING.map((p, i) => ({ offset: i / (SPRING.length - 1), transform: at(p) }));
const r2 = (v) => Math.round(v * 100) / 100, r5 = (v) => Math.round(v * 1e5) / 1e5;
const motionOK = () => !reduced.matches && typeof root.animate === 'function';
const layer = (cls) => {
  const d = document.createElement('div');
  d.className = cls;
  d.hidden = true;
  d.setAttribute('aria-hidden', 'true');
  document.body.appendChild(d);
  return d;
};
const dim = layer('open-dim');   // dims the page you were on
const veil = layer('open-veil'); // the card: the page's own background, rounded and with a shadow, above the page
let opening = null;  // the page that is opening: { el, key, y, w, anims }
let closing = null;  // the page that is closing into its panel: { el, w, anims }
let opened = null;   // the page opened out of a panel, while it is shown: { key, origin, tile, y }
let prepared = null; // a page laid out in advance while its panel is pressed: { el, timer }
let pressed = null;  // the link a finger or the mouse button last went down on: { a, t }
let lastDown = { x: -999, y: -999 }; // where a finger or the mouse button last went down
let lastTapT = -1e9; // when a finger or the mouse button last went down, anywhere (see preparePages)
let ghost = null;    // just after a page has opened: { x, y, until } (see the click guard below)

/** Where something is on screen (with its corner radius), or null if it is not visible. */
function rectOf(box) {
  if (!box || !box.isConnected || !box.getBoundingClientRect) return null;
  const r = box.getBoundingClientRect();
  if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return null;
  const rad = parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0;
  return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, rad: Math.min(rad, r.width / 2, r.height / 2) };
}
/** The tapped button or card (not just the word or icon inside it). */
const tileOf = (el) => (el && el.closest ? el.closest('.btn, .glance-card, .stat, .pub-mini-item a, .news-card, .pi-strip, .member, .collab, a, button') || el : null);
const originRect = (el) => rectOf(tileOf(el));
/** Links that open their page out of themselves: everything on the home page, and the PI card on People. */
const opensOut = (a) => !!a.closest('[data-page="home"], .pi-strip');
/** The transform of a full-screen layer (its transform-origin is its top left corner, in the CSS) on the way from the
 *  panel's box `o` (p = 0) to the whole screen (p = 1); always the same two functions, so every browser animates them
 *  as they are. */
const boxAt = (o, W, H) => (p) => `translate(${r2(o.l * (1 - p))}px, ${r2(o.t * (1 - p))}px) scale(${r5(o.w / W + (1 - o.w / W) * p)}, ${r5(o.h / H + (1 - o.h / H) * p)})`;

/** Where page `el` (lifted out of the flow) must be scrolled to show section `hash`, as scrollIntoView would. */
function scrollFor(el, hash) {
  const target = hash && hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
  if (!target || !el.contains(target)) return 0;
  // parts skipped until seen (content-visibility) would only have estimated heights: lay them out for real,
  // so the section lands exactly where it should
  el.classList.add('is-deep');
  // where it sits in the layout (not where a fade-in offset shows it), less the room for the menu bar
  const pad = (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(target).scrollMarginTop) || 0);
  let off = 0, n = target;
  while (n && n !== el) { off += n.offsetTop; n = n.offsetParent; }
  const y = (n === el ? off : target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop) - pad;
  return Math.max(0, Math.min(Math.round(y), el.scrollHeight - el.clientHeight));
}

/** Safari on an iPhone or iPad (and so every browser there; the only ones that know -webkit-touch-callout) treats a
 *  tap during which links appear on screen as a mere "hover" and sends no click; to its checks a page that is only
 *  transparent does show its links (it looks no more than four levels up for a transparent parent). */
const TAP_CHECK = !!(window.CSS && CSS.supports && CSS.supports('-webkit-touch-callout', 'none'));
/** Lays page `key` out (at section `hash`, if any), unseen, while a finger or the mouse button is down on its panel:
 *  laid out and drawn in advance, transparent; for a finger on an iPhone or iPad (`unseen`), laid out only and kept
 *  `visibility: hidden` (see TAP_CHECK), so the tap is a click there. */
function prepare(key, hash, unseen) {
  const el = pages[key];
  if (!el || key === current || !el.hidden || opening || closing || !isLoaded(key)) return;
  unprepare();
  el.hidden = false;
  el.setAttribute('aria-hidden', 'true'); // drawn but not shown yet
  el.classList.add('is-preparing');
  el.classList.toggle('is-unseen', !!unseen);
  const y = scrollFor(el, hash);
  el.scrollTop = y;
  veil.hidden = false; // the card is drawn now too, unseen (see .open-veil.is-ready)
  veil.classList.add('is-ready');
  prepared = { el, hash: hash || '', y, timer: setTimeout(unprepare, 1500) };
}
function unprepare() {
  if (!prepared) return;
  const { el, timer } = prepared;
  prepared = null;
  clearTimeout(timer);
  el.classList.remove('is-preparing', 'is-unseen');
  el.removeAttribute('aria-hidden');
  veil.classList.remove('is-ready');
  if (!opening && !closing) veil.hidden = true;
  if (!el.classList.contains('is-opening') && pages[current] !== el) { el.classList.remove('is-deep'); el.scrollTop = 0; el.hidden = true; }
}
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const a = e.target.closest && e.target.closest('a[href]');
  pressed = a ? { a, t: performance.now() } : null;
  lastDown = { x: e.clientX, y: e.clientY };
  lastTapT = performance.now();
  lastPointer = e.pointerType || 'mouse';
  if (!a || !motionOK() || !opensOut(a)) return;
  const r = routeOf(a.href);
  // the pressed panel shows first; the page is prepared right after that frame, before the finger lifts (a frame
  // callback, not a timer: Safari waits for timers set during a touch before it decides whether to send the click)
  const unseen = TAP_CHECK && e.pointerType !== 'mouse';
  if (r && r.key !== current) {
    if (cardMode()) readyCard(); // a computer: the card is drawn in advance (see openCard)
    else requestAnimationFrame(() => setTimeout(() => { if (pressed && pressed.a === a) prepare(r.key, r.hash, unseen); }, 0));
  }
}, { passive: true });
document.addEventListener('pointercancel', () => { pressed = null; unprepare(); putCardAway(); }, { passive: true }); // the finger scrolled instead

// A tap on a link always does what a click on it does, even if the browser does not send the click (Safari on an
// iPad or iPhone may take a tap for a mere "hover"; nothing on this site gives it cause to now, see prepare): when a
// finger lifts on a link and no click follows, the link is clicked, 0.15 s after the browser has shown it as hovered
// without pressing it (the mouse events it makes up for a tap), or at the latest 0.65 s after the finger lifted. A
// long press (the link menu), a tap that stopped the page scrolling, a finger that moved and a second finger are
// left alone; a late click after all is not done twice.
let tapped = null;      // a finger lifted on a link and its click is due: { a, x, y, timer, done, fire }
let lastScrollT = -1e9; // when anything on the page last scrolled
window.addEventListener('scroll', (e) => {
  if (e.target && e.target.classList && e.target.classList.contains('page')) return; // a page being opened, set by us
  lastScrollT = performance.now();
}, { passive: true, capture: true });
document.addEventListener('pointerup', (e) => {
  const p = pressed;
  if (!p || e.pointerType === 'mouse' || !e.isPrimary || !p.a.isConnected) return;
  const now = performance.now();
  if (now - p.t > 600 || lastScrollT > p.t - 150) return;
  if (Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) > 10) return;
  if (p.a.hasAttribute('download') || p.a.target === '_blank') return;
  let url;
  try { url = new URL(p.a.href); } catch { return; }
  if (url.origin !== location.origin) return;
  if (tapped) clearTimeout(tapped.timer);
  const rec = tapped = { a: p.a, x: e.clientX, y: e.clientY, done: 0, timer: 0, hovered: false };
  rec.fire = () => {
    if (tapped !== rec || rec.done || !rec.a.isConnected) return;
    rec.done = performance.now();
    rec.a.click(); // everything a click on it does (a page, a profile, a photo)
  };
  rec.timer = setTimeout(rec.fire, 650);
}, { passive: true });
// the browser's made-up mouse events for the tap: a move without a press means it settled for a hover
document.addEventListener('mousemove', () => {
  const t = tapped;
  if (!t || t.done || t.hovered) return;
  t.hovered = true;
  clearTimeout(t.timer);
  t.timer = setTimeout(t.fire, 150);
}, { passive: true });
document.addEventListener('mousedown', () => {
  const t = tapped;
  if (!t || t.done) return;
  clearTimeout(t.timer); // the click is on its way
  t.timer = setTimeout(t.fire, 650);
}, { passive: true });

window.addEventListener('click', (e) => {
  if (tapped) {
    const t = tapped;
    // the click a tap made up for, arriving late after all: it has been done already
    if (t.done && e.isTrusted && performance.now() - t.done < 1500 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 40) {
      tapped = null; e.preventDefault(); e.stopPropagation(); return;
    }
    if (!(t.done && !e.isTrusted)) { clearTimeout(t.timer); tapped = null; } // the click came (or something else was clicked)
  }
  if (ghost && performance.now() < ghost.until && Math.hypot(e.clientX - ghost.x, e.clientY - ghost.y) < 40) { e.preventDefault(); e.stopPropagation(); }
  else ghost = null;
}, true);
// a click whose pointer drifts a few pixels must not turn into dragging a link or a picture (browsers without the
// CSS for this, e.g. Firefox): the drag is cancelled and the click goes ahead
document.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('a[data-link], button')) e.preventDefault(); });

/** Opens page `key` out of the panel `tile` (its box is `o`), scrolled to `hash` (if any). Resolves when it is in place. */
function openFrom(o, key, hash, tile) {
  const el = pages[key], W = innerWidth, H = innerHeight;
  const ready = prepared && prepared.el === el && prepared.hash === (hash || '') ? prepared : null; // laid out while pressed
  if (ready) { clearTimeout(ready.timer); prepared = null; } else unprepare();
  veil.classList.remove('is-ready');
  emit('vsr:opening', { key }); // the home page's own animations rest meanwhile
  opened = { key, origin: current, tile, y: window.scrollY };
  el.hidden = false;
  el.removeAttribute('aria-hidden');
  el.classList.remove('is-preparing', 'is-unseen');
  el.classList.add('is-opening'); // on top of the current page, as tall as the screen, laid out exactly as it will be
  const y = ready ? ready.y : scrollFor(el, hash);
  el.scrollTop = y;
  // its first screen is complete from the start: while it opens, its fade-in blocks show as they will be (CSS), and
  // the page's observers mark what is on screen and ask for its pictures, without reading any positions here.
  // The card and the page grow together from the panel's box to the whole screen; the card shows first and the
  // page shows through it as it grows (its square corners stay behind the card's rounded ones meanwhile)
  const at = boxAt(o, W, H);
  const grow = el.animate(springFrames(at), { duration: OPEN_MS });
  const card = veil.animate(springFrames(at), { duration: OPEN_MS });
  // the fades last only as long as they change anything (the page: 6 % to 30 % of the way; the card: 16 % to 50 %):
  // a layer whose opacity is animating is drawn separately and hides nothing beneath it, so once these are over the
  // opaque page simply covers what is under it, and the faded card is not drawn at all
  const show = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPEN_MS * 0.24, delay: OPEN_MS * 0.06, fill: 'backwards' });
  const lift = veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: OPEN_MS * 0.34, delay: OPEN_MS * 0.16, fill: 'both' });
  veil.hidden = false;
  dim.hidden = false;
  dim.classList.add('is-blocking'); // taps on the page behind wait until this one is open
  const shade = dim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPEN_MS * 0.6, easing: 'ease-out', fill: 'forwards' });
  // on computers (where pictures are fetched and decoded ahead, see warm), a picture that is not here yet waits,
  // unseen, until the page is in place: nothing arrives, is decoded and is drawn in the middle of the motion
  const later = hoverable.matches ? $$('img', el).filter((i) => !(i.complete && i.naturalWidth)) : [];
  for (const i of later) i.classList.add('is-later');
  const rec = opening = { el, key, y, w: W, x: lastDown.x, y0: lastDown.y, later, anims: [grow, card, shade, show, lift] };
  // once the card covers the whole screen, only the page's own plain top is behind the floating bars: they stop
  // redoing their blur in every frame until it settles (the same look; see .is-bar-still), and the dim under the page
  // has nothing left to show. Not when the page opens part way down, where its content passes behind the bars. Timed
  // on the motion's own clock (an animation without keyframes), so it always matches what is on screen.
  const gap = Math.max(o.l, o.t, W - o.r, H - o.b, 1);
  let covered = -1;
  if (y === 0) for (let i = SPRING.length - 1; i >= 0 && gap * (1 - SPRING[i]) <= 2; i--) covered = i;
  if (covered > 0) {
    const still = dim.animate([], { duration: (covered / (SPRING.length - 1)) * OPEN_MS + 16 });
    rec.anims.push(still);
    still.finished.then(() => {
      if (opening !== rec) return;
      root.classList.add('is-bar-still');
      dim.classList.add('is-clear'); // (it still holds taps back)
    }, () => {});
  }
  // the first frame shows the card on the panel while the browser does its first-frame work; it grows from the
  // next, so the motion itself starts smoothly
  for (const a of rec.anims) a.pause();
  nextFrame(() => nextFrame(() => { if (opening === rec) for (const a of rec.anims) a.play(); }));
  lift.finished.then(() => { if (opening === rec) veil.hidden = true; }, () => {}); // faded out: nothing left to draw
  return grow.finished.then(finishOpen, finishOpen);
}
/** Opens page `key` out of a panel before its content has arrived (a slow connection): the page's own background
 *  grows out of the panel at once, exactly as it always does, and the content fades in as soon as `arriving` brings
 *  it; then the page goes to section `hash`, if any. */
async function openArriving(o, key, hash, tile, arriving, token) {
  progress(true);
  const shown = openFrom(o, key, '', tile);
  const ok = await arriving;
  progress(false);
  if (token !== navToken) return; // the visitor has gone somewhere else meanwhile (the page is ready for later)
  const el = pages[key];
  if (!ok) showFailed(key);
  // arrived while it still opens: its pictures, too, wait until it is in place
  if (opening && opening.el === el && hoverable.matches) for (const i of $$('img', el)) if (!(i.complete && i.naturalWidth)) { i.classList.add('is-later'); opening.later.push(i); }
  el.classList.add('is-arriving');
  setTimeout(() => el.classList.remove('is-arriving'), 600);
  await shown;
  if (ok && hash && token === navToken) scrollToHash(hash, true);
}
/** Puts the opened page into the normal page flow at exactly the place it was shown, and hides the old page. */
function finishOpen() {
  const o = opening;
  if (!o || o.card) return;
  opening = null;
  // an impatient second click on the same spot right after the page has opened is not meant for the new page
  ghost = { x: o.x, y: o.y0, until: performance.now() + 350 };
  root.classList.remove('is-bar-still');
  for (const a of o.anims) a.cancel();
  dim.hidden = true;
  dim.classList.remove('is-blocking', 'is-clear');
  veil.hidden = true;
  o.el.classList.remove('is-opening', 'is-deep');
  o.el.scrollTop = 0;
  activate(o.key);
  window.scrollTo(0, o.y);
  // the pictures held back meanwhile come in now, fading in (those still on their way, as they arrive)
  for (const i of o.later) {
    i.classList.remove('is-later');
    if (i.complete && i.naturalWidth && motionOK()) i.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  }
}

/** Closes the page opened out of a panel back into it: the page underneath is shown where it was left, the card
 *  covers the page and shrinks into the panel, and the panel catches it with a small bounce. */
function closeInto(rec) {
  const el = pages[rec.key], W = innerWidth, H = innerHeight, from = window.scrollY;
  el.classList.add('is-opening', 'is-closing'); // lifted out of the page flow just as it is shown
  el.scrollTop = from;
  activate(rec.origin);
  el.hidden = false;
  window.scrollTo(0, rec.y);
  emit('vsr:opening', { key: rec.origin }); // its own animations wait until the page has closed
  const c = closing = { el, w: W, anims: [] };
  const tile = tileOf(rec.tile);
  const o = rectOf(tile);
  if (!o) { endClose(); return Promise.resolve(); } // the panel is not on screen: no animation
  const ease = { duration: CLOSE_MS, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' }; // as a profile closes
  const at = boxAt(o, W, H);
  const shrink = el.animate([{ transform: at(1) }, { transform: at(0) }], ease);
  const card = veil.animate([{ transform: at(1) }, { transform: at(0) }], ease);
  const cover = veil.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: CLOSE_MS, fill: 'forwards' });
  // the page fades under the card from 22 % to 36 % of the way, and is not drawn at all once it has
  const hide = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS * 0.14, delay: CLOSE_MS * 0.22, fill: 'forwards' });
  hide.finished.then(() => { if (closing === c) el.classList.add('is-gone'); }, () => {});
  veil.hidden = false;
  dim.hidden = false;
  dim.classList.remove('is-clear');
  const shade = dim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS, easing: 'ease-in', fill: 'forwards' });
  // the panel catches it with a small bounce, timed with the shrink (on the same clock, so it never drifts)
  const bounce = tile.animate(springFrames((p) => `scale(${r5(0.95 + 0.05 * p)})`), { duration: 520, delay: CLOSE_MS * 0.6 });
  c.anims.push(shrink, card, cover, hide, shade);
  // the page underneath is laid out and drawn first, while the closing page still covers the screen unchanged;
  // the shrink starts with the frame after, so nothing is left to do while it moves
  for (const a of [...c.anims, bounce]) a.pause();
  nextFrame(() => nextFrame(() => { if (closing === c) for (const a of [...c.anims, bounce]) a.play(); else bounce.cancel(); }));
  return shrink.finished.then(endClose, endClose);
}
/** Calls `fn` at the next frame (or after 100 ms, e.g. in a background tab, where frames stop). */
function nextFrame(fn) {
  let called = false;
  const go1 = () => { if (!called) { called = true; fn(); } };
  const t = setTimeout(go1, 100);
  requestAnimationFrame(() => { clearTimeout(t); go1(); });
}
function endClose() {
  const c = closing;
  if (!c || c.card) return;
  closing = null;
  for (const a of c.anims) a.cancel();
  dim.hidden = true;
  veil.hidden = true;
  c.el.classList.remove('is-opening', 'is-closing', 'is-deep', 'is-gone');
  c.el.scrollTop = 0;
  if (pages[current] !== c.el) c.el.hidden = true;
  emit('vsr:settled', {});
}
// ---------------------------------------------------------------------------
//  On a computer (a mouse), a panel opens its page as a card instead: a card in the page's own background light,
//  rounded and with a shadow, grows out of the panel with the same spring, quickly; once it covers the screen, the
//  page is put in place underneath it (laid out and drawn there, unseen, its first-screen pictures decoded), and the
//  card fades away to show it, complete and still. Back (and Home) does the reverse: the card fades in over the page,
//  the page you came from is put back underneath, and the card shrinks into its panel, which catches it with the
//  same small bounce. Only the card and the dimming move, so nothing of the page is laid out, decoded or redrawn
//  while anything visible moves. Phones and tablets keep the page itself growing out of the panel (above).
// ---------------------------------------------------------------------------
let lastPointer = 'mouse'; // what last pressed (see pointerdown): a finger on any screen keeps the page growing out
const cardMode = () => hoverable.matches && lastPointer === 'mouse';
const CARD_OPEN_MS = 400, CARD_SHOW_MS = 150, CARD_COVER_MS = 80, CARD_CLOSE_MS = 280;
/** How far the card reaches past each edge of the screen when it covers it (its inset in the CSS), so that its rounded
 *  corners and its shadow are off screen then. */
const CARD_M = 24;
const cardLayer = layer('open-card'); // the card (see .open-card in the CSS)
let cardTimer = 0; // the card, drawn in advance while a panel is pressed or pointed at, is put away again after this
/** The card's transform (its transform-origin is its top left corner, in the CSS) on the way from the panel's box `o`
 *  (p = 0) to covering the whole screen (p = 1). */
const cardBoxAt = (o, W, H) => {
  const w = W + 2 * CARD_M, h = H + 2 * CARD_M;
  return (p) => `translate(${r2((o.l + CARD_M) * (1 - p))}px, ${r2((o.t + CARD_M) * (1 - p))}px) scale(${r5(o.w / w + (1 - o.w / w) * p)}, ${r5(o.h / h + (1 - o.h / h) * p)})`;
};
// While a panel is pressed or pointed at, the card is drawn in advance, unseen (it holds no links), so the motion's
// first frame has nothing to draw but the card where it is
function readyCard(ms = 1500) {
  if (opening || closing) return;
  clearTimeout(cardTimer);
  cardLayer.hidden = false;
  cardLayer.classList.add('is-ready');
  cardTimer = setTimeout(putCardAway, ms);
}
function putCardAway() {
  clearTimeout(cardTimer);
  cardLayer.classList.remove('is-ready');
  if (!(opening && opening.card) && !(closing && closing.card)) cardLayer.hidden = true;
}
/** Opens page `key` out of the panel `tile` (its box is `o`), at section `hash` (if any), as a card. Resolves when the
 *  page is shown. */
function openCard(o, key, hash, tile) {
  const W = innerWidth, H = innerHeight;
  unprepare();
  clearTimeout(cardTimer);
  cardLayer.classList.remove('is-ready');
  cardLayer.hidden = false;
  dim.hidden = false;
  dim.classList.add('is-blocking'); // taps on the page behind wait until this one is shown
  emit('vsr:opening', { key }); // the home page's own animations rest meanwhile
  opened = { key, origin: current, tile, y: window.scrollY, card: true };
  root.dataset.motion = 'opening';
  const grow = cardLayer.animate(springFrames(cardBoxAt(o, W, H)), { duration: CARD_OPEN_MS, fill: 'forwards' });
  const shade = dim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: CARD_OPEN_MS * 0.4, easing: 'ease-out', fill: 'forwards' });
  // the moment the card first covers the whole screen, its rounded corners too (every edge at least 8 px past the
  // screen's, for good), on the motion's own clock (an animation without keyframes)
  const gap = Math.max(o.l, o.t, W - o.r, H - o.b, 1) + CARD_M;
  let covered = SPRING.length - 1;
  for (let i = SPRING.length - 1; i >= 0 && gap * (1 - SPRING[i]) <= CARD_M - 8; i--) covered = i;
  const cover = cardLayer.animate([], { duration: (covered / (SPRING.length - 1)) * CARD_OPEN_MS + 16 });
  const rec = opening = { card: true, key, hash: hash || '', w: W, x: lastDown.x, y0: lastDown.y, anims: [grow, shade, cover], placed: false, arriving: null };
  const done = new Promise((resolve) => { rec.resolve = resolve; });
  cover.finished.then(() => { if (opening === rec) placePage(rec); }, () => {});
  return done;
}
/** Under the card, which covers the screen: the page is put in place, and the card lifts once the page is drawn
 *  (and, on a slow connection, once its content has arrived). */
function placePage(rec) {
  rec.placed = true;
  const el = pages[rec.key];
  dim.classList.add('is-clear'); // covered by the card: nothing to draw (it still holds taps back)
  el.classList.add('is-landing'); // its fade-in blocks show as they will be (CSS); its observers mark what is on screen
  activate(rec.key);
  const place = () => {
    if (rec.hash) el.classList.add('is-deep'); // real heights above the section, so it lands exactly
    if (!scrollToHash(rec.hash, false)) window.scrollTo(0, 0);
    // two frames: it is laid out and drawn under the card, and has asked for the pictures on its first screen
    nextFrame(() => nextFrame(() => {
      if (opening !== rec) return;
      picturesReady(el).then(() => { if (opening === rec) showPage(rec); });
    }));
  };
  if (rec.arriving) rec.arriving.then(() => { if (opening === rec) place(); }); else place();
}
/** The pictures on the screen are fetched and decoded before the card lifts (they normally are already, see warm), so
 *  the page shows complete; at most PICS_MS. */
const PICS_MS = 300;
function picturesReady(el) {
  const H = innerHeight, W = innerWidth;
  const imgs = $$('img', el).filter((i) => {
    if (!i.currentSrc && !i.getAttribute('src')) return false; // not asked for yet
    const r = i.getBoundingClientRect();
    return r.width > 0 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W;
  });
  if (!imgs.length) return Promise.resolve();
  return Promise.race([
    Promise.all(imgs.map((i) => (i.decode ? i.decode().catch(() => {}) : null))),
    new Promise((resolve) => setTimeout(resolve, PICS_MS)),
  ]);
}
function showPage(rec) {
  const fade = cardLayer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CARD_SHOW_MS, easing: 'ease-out', fill: 'forwards' });
  rec.anims.push(fade);
  fade.finished.then(finishCard, () => {});
}
/** Opens page `key` out of a panel before its content has arrived (a slow connection): the card grows at once, exactly
 *  as it always does, and stays until the content is there. */
async function openCardArriving(o, key, hash, tile, arriving) {
  progress(true);
  const shown = openCard(o, key, hash, tile);
  if (opening && opening.card) opening.arriving = arriving;
  const ok = await arriving;
  progress(false);
  if (!ok) showFailed(key);
  await shown;
}
/** Ends a card opening: the page in place (put there now if the opening was cut short), the card and the dimming gone. */
function finishCard() {
  const o = opening;
  if (!o || !o.card) return;
  if (!o.placed) { o.placed = true; activate(o.key); if (!scrollToHash(o.hash, false)) window.scrollTo(0, 0); }
  opening = null;
  // an impatient second click on the same spot right after the page has opened is not meant for the new page
  ghost = { x: o.x, y: o.y0, until: performance.now() + 350 };
  delete root.dataset.motion;
  for (const a of o.anims) a.cancel();
  dim.hidden = true;
  dim.classList.remove('is-blocking', 'is-clear');
  cardLayer.hidden = true;
  pages[o.key].classList.remove('is-landing', 'is-deep');
  o.resolve();
}
/** Closes a page opened as a card back into its panel: the card fades in over the page, the page underneath is put
 *  back where it was left, and the card shrinks into the panel, which catches it with a small bounce. */
function closeCard(rec) {
  clearTimeout(cardTimer);
  cardLayer.classList.remove('is-ready');
  cardLayer.hidden = false;
  root.dataset.motion = 'closing';
  const c = closing = { card: true, rec, w: innerWidth, anims: [], placed: false };
  const done = new Promise((resolve) => { c.resolve = resolve; });
  const cover = cardLayer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: CARD_COVER_MS, easing: 'ease-out', fill: 'forwards' });
  c.anims.push(cover);
  cover.finished.then(() => { if (closing === c) placeBack(c); }, () => {});
  return done;
}
function placeBack(c) {
  c.placed = true;
  const rec = c.rec, W = innerWidth, H = innerHeight;
  activate(rec.origin);
  window.scrollTo(0, rec.y);
  emit('vsr:opening', { key: rec.origin }); // its own animations wait until the card has landed
  dim.hidden = false;
  const tile = tileOf(rec.tile);
  const o = rectOf(tile);
  nextFrame(() => nextFrame(() => {
    if (closing !== c) return;
    if (!o) { // the panel is not on screen: the card just lifts
      const fade = cardLayer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CARD_SHOW_MS, easing: 'ease-out', fill: 'forwards' });
      c.anims.push(fade, dim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CARD_SHOW_MS, fill: 'forwards' }));
      fade.finished.then(endCardClose, () => {});
      return;
    }
    const at = cardBoxAt(o, W, H);
    const shrink = cardLayer.animate([{ transform: at(1) }, { transform: at(0) }], { duration: CARD_CLOSE_MS, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' });
    const land = cardLayer.animate([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: CARD_CLOSE_MS, fill: 'forwards' });
    const shade = dim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CARD_CLOSE_MS, easing: 'ease-in', fill: 'forwards' });
    // the panel catches it with a small bounce, timed with the shrink (on the same clock, so it never drifts)
    tile.animate(springFrames((p) => `scale(${r5(0.95 + 0.05 * p)})`), { duration: 520, delay: CARD_CLOSE_MS * 0.6 });
    c.anims.push(shrink, land, shade);
    shrink.finished.then(endCardClose, () => {});
  }));
}
function endCardClose() {
  const c = closing;
  if (!c || !c.card) return;
  if (!c.placed) { c.placed = true; activate(c.rec.origin); window.scrollTo(0, c.rec.y); }
  closing = null;
  delete root.dataset.motion;
  for (const a of c.anims) a.cancel();
  dim.hidden = true;
  cardLayer.hidden = true;
  emit('vsr:settled', {});
  c.resolve();
}
/** Ends whatever opening or closing is under way at once (another page was asked for, or the width changed). */
function endOpening() { if (opening) { if (opening.card) finishCard(); else finishOpen(); } }
function endClosing() { if (closing) { if (closing.card) endCardClose(); else endClose(); } }
// the home page's intro (headline words rising, text fading up) plays once: coming back, it is as it was left
window.addEventListener('vsr:route', (e) => { if (e.detail.key !== 'home') { const h = $('[data-hero]'); if (h) h.classList.add('is-played'); } });
// a new width would change the page's layout, so it goes straight into place (a phone's address bar
// showing or hiding only changes the height, which the animations handle by themselves)
window.addEventListener('resize', () => {
  if (opening && innerWidth !== opening.w) endOpening();
  if (closing && innerWidth !== closing.w) endClosing();
}, { passive: true });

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
/** Resolves once the current frame has been painted (or after 120 ms, e.g. in a background tab). */
const afterPaint = () => new Promise((resolve) => {
  const t = setTimeout(resolve, 120);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); resolve(); }, 0));
});

async function go(key, { hash = '', push = true, y = null, from = null, ua = false } = {}) {
  if (!pages[key]) return;
  closeSheet(true);
  endOpening(); // a page still opening or closing jumps to the end first
  endClosing();
  if (prepared && prepared.el !== pages[key]) unprepare();
  if (push) {
    const st = history.state || {};
    if (!st.key || st.key === current) history.replaceState({ ...st, key: current, y: window.scrollY }, '');
    const url = new URL(ROUTES[key], BASE);
    url.hash = hash || '';
    history.pushState({ key, y: 0 }, '', url);
  }
  const token = ++navToken;
  if (key !== current) updateNav(key); // highlight moves at once, not after the page is ready
  let ok = true, arriving = null;
  if (!isLoaded(key)) {
    // still downloading (a slow connection: pages come in the background soon after the first one): a page opened
    // out of a panel opens at once all the same and its content fades in the moment it arrives (see openArriving);
    // any other page waits for it, with a thin progress line. Downloaded but not built yet: it is built at once.
    if (!partHere.has(key) && key !== current && from && motionOK() && originRect(from)) arriving = ensure(key);
    else {
      progress(true);
      ok = await ensure(key);
      progress(false);
      if (token !== navToken) return; // the visitor has gone somewhere else meanwhile
      if (!ok) showFailed(key);
    }
  }
  if (key === current) {
    updateNav();
    watchTitle();
    if (!scrollToHash(hash, true)) window.scrollTo({ top: y ?? 0, behavior: reduced.matches || y !== null ? 'auto' : 'smooth' });
    return;
  }
  root.dataset.dir = ORDER.indexOf(key) >= ORDER.indexOf(current) ? 'forward' : 'back';
  // leaving a page opened out of a panel: Back (or Home, for the home page's panels) closes it into the panel
  const rec = opened;
  if (rec && rec.key === current) {
    opened = null;
    if (key === rec.origin && (!push || key === 'home') && !hash && !ua && motionOK()) { await (rec.card ? closeCard(rec) : closeInto(rec)); return; }
  }
  // opened from a home-page panel: the page grows out of it
  const o = ok && from && motionOK() ? originRect(from) : null;
  if (o && arriving) {
    if (cardMode()) await openCardArriving(o, key, hash, from, arriving); else await openArriving(o, key, hash, from, arriving, token);
    return;
  }
  if (o) { await (cardMode() ? openCard(o, key, hash, from) : openFrom(o, key, hash, from)); return; }
  if (arriving) { // the panel has gone from the screen meanwhile: wait for the page as usual
    progress(true);
    ok = await arriving;
    progress(false);
    if (token !== navToken) return;
    if (!ok) showFailed(key);
  }
  unprepare();
  putCardAway();
  // the moved menu highlight is shown first; the page swaps in the next frame, so the tap answers at once
  await afterPaint();
  if (token !== navToken) return;
  activate(key);
  if (!scrollToHash(hash, false)) window.scrollTo(0, y ?? 0);
  if (!reduced.matches && !ua) {
    const el = pages[key];
    el.classList.remove('is-entering');
    void el.offsetWidth;
    el.classList.add('is-entering');
    setTimeout(() => el.classList.remove('is-entering'), 450);
  }
}

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
history.replaceState({ ...(history.state || {}), key: current, y: window.scrollY }, '');

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  let a = e.target.closest('a[href]');
  // a press that started on a link and was let go just outside it (a pressed panel gives a little) still counts
  if (!a && pressed && performance.now() - pressed.t < 1500 && pressed.a.isConnected) {
    const r = pressed.a.getBoundingClientRect(), m = 10;
    if (e.clientX >= r.left - m && e.clientX <= r.right + m && e.clientY >= r.top - m && e.clientY <= r.bottom + m) a = pressed.a;
  }
  pressed = null;
  if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
  const href = a.getAttribute('href');
  if (/^(mailto:|tel:)/i.test(href)) return;
  if (a.hasAttribute('data-skip')) { e.preventDefault(); $('#main').focus({ preventScroll: false }); return; }
  const r = standalone ? null : routeOf(a.href);
  if (!r) return;
  e.preventDefault();
  // the page it leads to is already on its way (a second click while it opens, or Home while it closes): let it be
  if ((opening && opening.key === r.key) || (closing && r.key === current)) return;
  go(r.key, { hash: r.hash, from: opensOut(a) ? a : null }).then(() => { if (a.dataset.scrollTo) flash(a.dataset.scrollTo); });
});

window.addEventListener('popstate', (e) => {
  if (modalOpen()) { closeModals(); return; }
  if (standalone) return;
  const st = e.state || {};
  const r = routeOf(location.href);
  const key = r ? r.key : st.key && pages[st.key] ? st.key : 'home';
  // ua: the browser has already animated this (an iPhone edge swipe, Android's back gesture), so no animation of ours
  go(key, { hash: location.hash, push: false, y: typeof st.y === 'number' && st.key === key ? st.y : 0, ua: !!e.hasUAVisualTransition });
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
  const pg = pages[key] || $('[data-account-page]');
  if (appTitle && pg) {
    appTitle.textContent = key === 'home' ? '' : (pg.dataset.short || '');
    if (pg.dataset.tiny) appTitle.dataset.tiny = pg.dataset.tiny; else delete appTitle.dataset.tiny;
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
  // this code has already decided the picture is near: fetch it now (the browser's own lazy loading would wait
  // until it is on screen, so covers sliding into a moving strip would arrive blank)
  if (img) { img.loading = 'eager'; img.src = img.dataset.src; img.removeAttribute('data-src'); }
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

// Warming a page that a panel opens, on computers (a mouse, a large screen): the pictures on its first screen are
// fetched and decoded in advance, when its panel is pointed at or in a quiet moment once the page is built, so it
// opens complete with nothing to fetch or decode in the middle of the motion. These are only the pictures its
// opening would show anyway; nothing is warmed on slow or data-saver connections.
const warmed = new Set();
const saveData = () => !!(navigator.connection && navigator.connection.saveData);
function warm(key) {
  const el = pages[key];
  if (!el || warmed.has(key) || !isLoaded(key) || !hoverable.matches || isSlow() || saveData()) return;
  if (key === current || !el.hidden || opening || closing) return;
  warmed.add(key);
  // where its pictures fall on its first screen: laid out for a moment, unseen, as when its panel is pressed (in
  // this one task, so nothing of it is ever drawn); a moving strip's next covers count too, as its own loader does
  el.hidden = false;
  el.classList.add('is-preparing', 'is-unseen', 'is-measuring'); // (long lists, which never reach the first screen, sit out)
  const H = innerHeight, Wd = innerWidth;
  const pics = $$('picture', el).filter((p) => {
    const r = p.getBoundingClientRect();
    return r.width > 0 && r.top < H && r.bottom > 0 && r.left < Wd + 640 && r.right > -640;
  });
  el.classList.remove('is-preparing', 'is-unseen', 'is-measuring');
  el.hidden = true;
  for (const p of pics) {
    loadPicture(p);
    const img = $('img', p);
    if (img && img.decode) img.decode().catch(() => {});
  }
}
// the font files a page's text needs (accented letters, Greek) are fetched as soon as the page is built, not when it
// first shows, when a font arriving would change its text in the middle of an opening
function warmFonts(el) {
  if (!document.fonts || !document.fonts.load || saveData()) return;
  const text = [...new Set(el.textContent)].join('');
  for (const f of ['1em "Source Sans 3"', '1em "Source Serif 4"']) document.fonts.load(f, text).catch(() => {});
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
// a window from another module (the sign-in window, account-ui.js): { isOpen(), close() }; it follows the same rules
let outside = null;
const modalOpen = () => isOpen(sheet) || isOpen(profile) || isOpen(lightbox) || !!(outside && outside.isOpen());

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
/** The sign-in window joins the panels: the page behind stays still, and Back or Escape closes it (see closeModals). */
function openOutside(win) {
  outside = win;
  lastFocus = document.activeElement;
  lockScroll(true);
  history.pushState({ ...(history.state || {}), modal: true }, '');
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
  if (outside) {
    const win = outside;
    outside = null;
    if (win.isOpen()) win.close();
  }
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
  // the moving journal-cover strip rests while it is off screen: no work, and no covers fetched that nobody sees
  home: (el) => {
    const m = $('[data-marquee]', el);
    if (m && hasIO) new IntersectionObserver(([en]) => m.classList.toggle('is-resting', !en.isIntersecting)).observe(m);
  },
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
  if (key === current) dots(); // a page whose content arrived later: its dots as soon as it is in place
}

// Fetch the other pages quietly once this one has loaded, so they open instantly, in the same way on every
// connection: on a slow one too (they are text only, about 70 kB in all; their pictures wait until they are seen),
// one after another and after everything on this page. Only with data saver on does a page come just when it is
// pointed at, touched or opened (and a panel's page then opens all the same, see openArriving).
function preparePages() {
  const intent = (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    const r = a && routeOf(a.href);
    if (r && !isLoaded(r.key)) fetchPart(r.key);
    else if (r && e.type === 'pointerover' && opensOut(a)) warm(r.key); // a panel pointed at (computers only, see warm)
    if (r && e.type === 'pointerover' && e.pointerType === 'mouse' && hoverable.matches && r.key !== current && motionOK() && opensOut(a)) readyCard(4000);
  };
  document.addEventListener('pointerover', intent, { passive: true });
  document.addEventListener('touchstart', intent, { passive: true });
  document.addEventListener('focusin', intent);
  if (navigator.connection && navigator.connection.saveData) return;
  // the pages the home page's panels open come first; on computers their first screens are then warmed (see warm)
  const PANEL_PAGES = ['research', 'people', 'publications', 'pi', 'alumni', 'news'];
  const queue = [...PANEL_PAGES, 'collaborators', 'gallery', 'contact', 'funding', 'home'].filter((k) => pages[k] && !isLoaded(k));
  const ready = [], toWarm = [];
  // Build fetched pages (still hidden) while the browser has nothing else to do and the visitor is not scrolling, so
  // a later tap only has to show them: no long frame in the middle of the transition. With something always moving
  // (the molecule) the browser may never have a long enough quiet moment, so after a short wait it builds anyway
  // (each build is short: a page that is still hidden is only read in, not laid out or drawn).
  let lastScroll = 0, since = 0;
  window.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
  const build = (deadline) => {
    if (!ready.length && !toWarm.length) return;
    const now = performance.now();
    if (!since) since = now;
    // never while a page opens or closes, a panel is pressed, or just after a tap (the page may be about to open)
    const busy = opening || closing || prepared || (pressed && now - pressed.t < 1500) || now - lastTapT < 1200;
    if (busy || now - lastScroll < 800 || (deadline && deadline.timeRemaining() < 12 && !deadline.didTimeout && now - since < 600)) { idle(build, 150, 900); return; }
    since = 0;
    if (ready.length) {
      const k = ready.shift();
      if (!isLoaded(k) && k !== current) ensure(k);
      if (PANEL_PAGES.includes(k)) toWarm.push(k);
    } else warm(toWarm.shift());
    if (ready.length || toWarm.length) idle(build, 120, 900);
  };
  const next = () => {
    const k = queue.shift();
    if (k) fetchPart(k, true).then((html) => { if (html) { ready.push(k); if (ready.length === 1) idle(build, 150, 900); } idle(next); });
  };
  const begin = () => idle(next, 600);
  if (document.readyState === 'complete') begin(); else window.addEventListener('load', begin, { once: true });
}

// ---------------------------------------------------------------------------
//  Signing in (build context C4, C5, D1): only in copies built with signing in switched on (the Cloudflare copy, which
//  has the gatekeeper). The sign-in window, the Profile page and the password pages live in account-ui.js, downloaded
//  the first time they are needed: visitors never download it. "vsr-who" (localStorage) holds only the initials, role
//  and photo address, so that the avatar paints at once (see the first script in each page); it holds no key: the
//  session is a sealed cookie that page code cannot read.
// ---------------------------------------------------------------------------
const whoSlot = $('[data-who-slot]');
let whoRole = '';
try { whoRole = JSON.parse(localStorage.getItem('vsr-who')).r || ''; } catch { /* none, or private mode */ }
function setWho(w) {
  if (w && /^\p{L}{1,3}$/u.test(w.i)) {
    root.style.setProperty('--who-i', `"${w.i}"`);
    if (/^\/[\w/.-]{1,200}\.webp$/.test(w.p || '')) root.style.setProperty('--who-p', `url("${w.p}")`); else root.style.removeProperty('--who-p');
    root.classList.add('who');
    whoRole = String(w.r || '');
    edit().then((u) => u.wake()).catch(() => {});
  } else { root.classList.remove('who', 'who-alert'); setStatus(null); editUI?.then((u) => u.stop(), () => {}); editUI = null; }
  try { if (root.classList.contains('who')) localStorage.setItem('vsr-who', JSON.stringify(w)); else localStorage.removeItem('vsr-who'); } catch { /* private mode */ }
  requestAnimationFrame(placePill); // the Profile item came or went: the menu's pill measures again
}
let accountUI = null;
// what the sign-in window reuses from this file: the panels' Back-button rules and their grow-out and shrink-back motion
const panelRules = { open: openOutside, close: requestClose };
const panelMotion = { origin: (el) => (motionOK() ? originRect(el) : null), grow: growFrom, shrink: shrinkInto };
const account = () => (accountUI ??= import('./account-ui.js').then((m) => m.init({ slot: whoSlot, base: BASE, trusted, toast, setWho, setStatus, edit: (t, o) => edit().then((u) => u.open(t, o)), modal: panelRules, motion: panelMotion })))
  .catch((err) => { accountUI = null; throw err; });
const accountFailed = () => toast('Signing in could not start. Please check your connection and try again.');
// editing and publishing (build context D5): the pencils, the editor, "Publish changes" and the red dot for a failed
// publish (NOTE-4) live in account-edit.js, downloaded only for someone signed in
let editUI = null;
function edit() {
  return (editUI ??= import('./account-edit.js').then((m) => m.init({ slot: whoSlot, toast, modal: panelRules })))
    .catch((err) => { editUI = null; throw err; });
}
if (whoSlot) {
  const login = $('[data-login]', whoSlot);
  login.addEventListener('click', () => account().then((u) => u.signIn({ from: login })).catch(accountFailed));
  // pointing at "Log in" (or reaching it with the keyboard) already fetches the window, so the click opens it at once
  for (const ev of ['pointerenter', 'focus']) login.addEventListener(ev, () => { if (!accountUI) account().catch(() => {}); }, { once: true, passive: true });
  // back on the site with the avatar showing: the gatekeeper confirms the session in the background, and the avatar
  // fades back into "Log in" if it has ended (a new initial or photo is picked up too)
  if (root.classList.contains('who') && !standalone) {
    idle(async () => {
      try {
        const res = await fetch('/api/me', { headers: { 'X-VSR': '1' }, credentials: 'same-origin', cache: 'no-store' });
        if (res.status === 401) { setWho(null); return; }
        const d = res.ok ? await res.json() : null;
        if (d && d.state === 'ok') { setStatus(d.presence); edit().then((u) => u.wake(d)).catch(() => {}); }
        let w = null;
        try { w = JSON.parse(localStorage.getItem('vsr-who')); } catch { /* private mode */ }
        const initials = d && d.who ? String(d.who.initials || '').replace(/[^\p{L}]/gu, '').slice(0, 3).toUpperCase() : '';
        if (d && d.state === 'ok' && d.who && (!w || (initials && initials !== w.i) || String(d.who.role || '') !== w.r)) account().then((u) => u.showWho(d.who)).catch(() => {});
      } catch { /* offline or the gatekeeper is busy: the avatar stays */ }
    }, 800);
  }
}

// ---------------------------------------------------------------------------
//  Status (build context D4, PRES-1 to PRES-5), also only in the copy with signing in.
//  The switch, for signed-in users (the top bar on computers, the More sheet on phones and tablets, the Profile page):
//  one tap changes it at once and puts it back if the gatekeeper says no. "In" switched on before the last 19:00
//  India time counts as "out" (worked out here too, so a page left open past 19:00 shows it).
//  The dots: only on a page with a place for one (data-dot), after it has loaded, at most once a minute while it is
//  in view; on any problem, no dots and no message. Pages without a dot never ask.
// ---------------------------------------------------------------------------
const IST = { timeZone: 'Asia/Kolkata' };
const lastSeven = () => Math.floor((Date.now() - 486e5) / 864e5) * 864e5 + 486e5; // 19:00 India time is 13:30 UTC
const isIn = (p) => !!p && p.status === 'in' && Date.parse(p.since) >= lastSeven();
const sinceOf = (p) => (p.status === 'in' && !isIn(p) ? new Date(lastSeven()).toISOString() : p.since);
function sinceText(iso) {
  const t = new Date(iso);
  if (isNaN(t)) return '';
  const day = (x) => x.toLocaleDateString('en-GB', IST);
  return `since ${day(t) === day(new Date())
    ? t.toLocaleTimeString('en-GB', { ...IST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + (new Date().getTimezoneOffset() === -330 ? '' : ' IST')
    : t.toLocaleDateString('en-GB', { ...IST, day: 'numeric', month: 'short' })}`;
}
const words = (pi, on) => (pi ? (on ? 'In office' : 'Not in office') : on ? 'In the lab' : 'Not in the lab');

let mine = null; // the signed-in user's own status: { status, since, show }
function setStatus(p) {
  mine = p && /^(in|out)$/.test(p.status) && typeof p.since === 'string' ? p : null;
  const now = mine ? `${words(whoRole === 'master', isIn(mine))}, ${sinceText(sinceOf(mine))}` : '';
  for (const b of $$('[data-status]')) {
    if (mine) b.dataset.state = isIn(mine) ? 'in' : 'out'; else delete b.dataset.state;
    const t = $('[data-status-text]', b);
    if (t) t.textContent = now ? now.replace(', ', ' · ') : 'My status';
    else b.setAttribute('aria-label', now ? `${now}. Change status` : 'My status');
    b.title = now ? `${now}. Tap to change.` : '';
  }
}
let switching = false;
async function switchStatus() {
  if (switching) return;
  switching = true;
  const before = mine;
  let s = 0, d = null;
  try {
    if (!before) { // not known yet (the check after loading has not answered): ask first, then switch
      const r = await fetch('/api/me', { headers: { 'X-VSR': '1' }, credentials: 'same-origin', cache: 'no-store' });
      const m = r.ok ? await r.json() : null;
      setStatus(m && m.presence);
    }
    if (mine) {
      const want = isIn(mine) ? 'out' : 'in';
      setStatus({ ...mine, status: want, since: new Date().toISOString() }); // at once; put back below if refused
      const r = await fetch('/api/presence', { method: 'PATCH', credentials: 'same-origin', cache: 'no-store', headers: { 'X-VSR': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ status: want }) });
      s = r.status;
      d = await r.json();
    }
  } catch { /* offline */ }
  switching = false;
  if (s === 200 && d && d.presence) {
    setStatus(d.presence);
    toast(`Status: ${words(whoRole === 'master', isIn(mine)).toLowerCase()}`);
    dotsAt = -1e9; // the public dots show the change at once
    dots();
    return;
  }
  setStatus(before);
  if (s === 401) setWho(null);
  toast(s > 0 && s < 500 && d && d.message ? d.message : 'Your status could not be changed. Please try again.');
}
document.addEventListener('click', (e) => { if (whoSlot && e.target.closest('[data-status]')) switchStatus(); });

let dots = () => {};
let dotsAt = -1e9;
if (whoSlot && !standalone) {
  let data = null, timer = 0, ready = false;
  const chip = (host, dot, pi, full, owner) => {
    if (!host) return;
    let c = host.querySelector(':scope > .dot-chip');
    if (!dot) {
      if (c) { c.remove(); host.classList.remove('dot-host'); owner?.removeAttribute('aria-describedby'); }
      return;
    }
    if (!c) {
      c = document.createElement('span');
      c.className = 'dot-chip';
      c.append(document.createElement('i'), document.createElement('span'), document.createElement('small'));
      host.classList.add('dot-host');
      host.append(c);
    }
    c.classList.toggle('is-in', dot.in === true);
    c.children[1].textContent = pi && dot.in === true ? 'In office now' : words(pi, dot.in === true);
    // the space keeps the words apart for screen readers; the "·" between them is drawn by the style sheet
    c.children[2].textContent = full ? ` ${sinceText(dot.since)}` : '';
    // on a member card the status is the card's description (its name stays what the card says, WCAG 2.5.3)
    if (owner) { c.id = `dot-${owner.dataset.member}`; c.setAttribute('aria-hidden', 'true'); owner.setAttribute('aria-describedby', c.id); }
  };
  const paint = () => {
    const people = (data && data.people) || {};
    for (const el of $$('[data-dot]')) chip(el, data && data.pi, true, true);
    // a member's key is the end of their card's id; two cards whose ids end alike get no dot (never the wrong one)
    const ids = {};
    for (const c of $$('[data-member]')) (ids[c.dataset.member.slice(-5)] ??= new Set()).add(c.dataset.member);
    const dotOf = (id) => { const k = id.slice(-5); return ids[k] && ids[k].size === 1 && Object.hasOwn(people, k) ? people[k] : null; };
    for (const c of $$('[data-member]')) chip($('.member-photo', c), dotOf(c.dataset.member), false, false, c);
    for (const t of $$('template[id^="tpl-"]')) chip(t.content.querySelector('.profile-photo'), dotOf(t.id.slice(4)), false, true);
    if (profileFrom && isOpen(profile)) chip($('[data-profile-body] .profile-photo', profile), dotOf(profileFrom.dataset.member), false, true);
  };
  dots = () => {
    clearTimeout(timer);
    if (!ready || document.hidden || !pages[current].querySelector('[data-dot]')) return;
    const wait = dotsAt + 6e4 - Date.now();
    if (wait > 0) { paint(); timer = setTimeout(dots, wait); return; }
    dotsAt = Date.now();
    fetch('/api/public/presence', { headers: { 'X-VSR': '1' }, credentials: 'omit', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => {
        data = d && typeof d === 'object' && d.people && typeof d.people === 'object' ? d : null;
        paint();
        timer = setTimeout(dots, 6e4);
      });
  };
  const begin = () => idle(() => { ready = true; dots(); }, 600);
  if (document.readyState === 'complete') begin(); else window.addEventListener('load', begin, { once: true });
  window.addEventListener('vsr:route', () => dots());
  document.addEventListener('visibilitychange', () => dots());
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
  const reg = () => { try { navigator.serviceWorker.register(asScriptURL('sw.js')).catch(() => {}); } catch { /* not this site's sw.js */ } };
  if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg, { once: true });
}

// ---------------------------------------------------------------------------
//  Start
// ---------------------------------------------------------------------------
function start() {
  if (standalone) {
    updateNav();
    onScroll();
    registerSW();
    const kind = $('[data-account-page]')?.dataset.accountPage;
    if (kind && whoSlot) account().then((u) => u.page(kind)).catch(accountFailed);
    return;
  }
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
