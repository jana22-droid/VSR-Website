// ===========================================================================
//  Editing and publishing (build context D5, PUB-1 to PUB-6): the pencils, the editor, the tray ("Publish changes (3)"
//  and "Discard") and the "Publishing... / Live" chip.
//
//  Downloaded only for someone signed in (app.js loads it after the page has settled); visitors never download it, and
//  the offline helper never stores it (scripts/build.mjs leaves account-*.js out).
//
//  Who may change what is decided by the server (the publish function and the database); this file only shows pencils
//  where they will be accepted: a PhD on their own card, the Master and the Submaster on every card, the Master on the
//  PI page. The browser never names a file: a change says "me", a card's id or "the PI page", the field, the value it
//  started from and the new value, so an edit made on GitHub in the meantime is never overwritten (PUB-6).
//
//  Safety: everything is built element by element (never from HTML text), so nothing typed or received can turn into
//  code. Waiting changes are kept in this tab only (sessionStorage), never in a cookie or on the server, and are
//  forgotten on signing out. A new photo is made smaller, turned upright and re-encoded here (which drops its hidden
//  camera data), then checked and cleaned again on the server (PUB-4).
// ===========================================================================

const OFFLINE = 'The website could not be reached. Please check your connection and try again.';
const BUSY = 'Something went wrong on our side. Please try again in a minute.';
const SLOW = 'The website took too long to answer. Your changes are still here; pressing Publish again is safe (nothing is published twice).';
const NS = 'http://www.w3.org/2000/svg';
const PEN = 'M4 20h4.5L19 9.5 14.5 5 4 15.5V20zM13 6.5l4.5 4.5';
const X = 'M6 6l12 12M18 6 6 18';
const MAX_PHOTO = 1_572_864; // 1.5 MB (PUB-4)
const MAX_SIDE = 2000;
const TRAY_KEY = 'vsr-tray';
const JOB_KEY = 'vsr-publishing';
const POLL_EVERY = 15_000;
const POLL_FOR = 20 * 60_000;
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let ctx = null; // { slot, base, toast, modal, motion, setAlert }
let me = null; // { role, member, name, key }: who is signed in (key: the 5 letters their card id ends with)
let tray = [];
let stopped = false;
const watchers = [];

/** Called by app.js after signing in (again after signing out and in). wake() starts the pencils, at once or after the
 *  email check (it can be given the /api/me answer app.js already has, which saves asking twice). */
export function init(c) {
  ctx = c;
  stopped = false;
  return { open: (target, opts) => wake().then(() => open(target, opts)), stop, wake };
}
let starting = null;
function wake(known) {
  if (!me && !stopped) starting ??= start(known).finally(() => { starting = null; });
  return starting || Promise.resolve();
}

// ---- small helpers ---------------------------------------------------------------------------------------------------

/** An element with attributes, listeners (onclick: ...) and children (text is always text, never HTML). */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
function icon(d) {
  const s = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'ic' })) s.setAttribute(k, v);
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function loadCss(href) {
  if (!href || document.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`)) return Promise.resolve();
  return new Promise((resolve) => {
    const l = h('link', { rel: 'stylesheet', href });
    const t = setTimeout(resolve, 4000);
    l.onload = l.onerror = () => { clearTimeout(t); resolve(); };
    document.head.append(l);
  });
}

/** One request to the gatekeeper: { status, data } (status 0: no connection, or no answer within `wait` ms). Never
 *  throws. */
async function api(path, body, method = 'POST', wait = 0) {
  const opts = { headers: { 'X-VSR': '1' }, credentials: 'same-origin', cache: 'no-store' };
  if (body !== undefined) Object.assign(opts, { method, headers: { 'X-VSR': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (wait && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) opts.signal = AbortSignal.timeout(wait);
  let res;
  try { res = await fetch(`/api/${path}`, opts); } catch (e) { return { status: 0, data: { message: e && e.name === 'TimeoutError' ? SLOW : OFFLINE } }; }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  if (typeof data.message !== 'string' || !data.message) data.message = res.status >= 500 || !res.ok ? BUSY : '';
  return { status: res.status, data };
}

function remember(key, value) {
  try {
    if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value));
  } catch { /* private mode: kept in this page only */ }
}
function recall(key) {
  try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { return null; }
}

async function sha1Hex(text) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The way the server compares a field (paragraphs of single-spaced lines; lists without empty lines). */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029]/g;
const plain = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(CONTROL, '');
const oneLine = (v) => plain(v).replace(/\s+/g, ' ').trim();
function textForm(v) {
  return plain(v).replace(/\u00A0/g, ' ').split(/\n[ \t]*\n\s*/)
    .map((p) => oneLine(p.split('\n').map((l) => l.trim()).filter(Boolean).join(' '))).filter(Boolean).join('\n\n');
}
function formOf(kind, v) {
  if (kind === 'list') return (Array.isArray(v) ? v : plain(v).split('\n')).map(oneLine).filter(Boolean);
  if (kind === 'text') return textForm(v);
  const s = oneLine(v);
  return kind === 'choice' || kind === 'focus' ? s.toLowerCase() : s;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- who is signed in, and where the pencils go ------------------------------------------------------------------------

const isAdmin = () => !!me && (me.role === 'master' || me.role === 'submaster');
const ownCard = (id) => !!me && !!me.key && typeof id === 'string' && id.endsWith(`-${me.key}`);
const canEditCard = (id) => !!me && (isAdmin() || ownCard(id));
/** A card's target: the signed-in person's own card is "me" (one profile is never named in two ways). */
const cardTarget = (id) => (ownCard(id) ? { member: 'me' } : { member: id });
const keyOf = (t) => (t.pi ? 'pi' : t.member);

async function start(known) {
  const css = loadCss(ctx.slot ? ctx.slot.dataset.css : '');
  const r = known && known.who ? { status: 200, data: known } : await api('me');
  if (stopped || r.status !== 200 || r.data.state !== 'ok' || !r.data.who) return;
  const who = r.data.who;
  const member = typeof who.member === 'string' ? who.member : null;
  const key = member ? (await sha1Hex(member)).slice(0, 5) : '';
  await css;
  if (stopped) return;
  me = { role: String(who.role || ''), member, name: String(who.name || ''), key };
  if (r.data.alerts) setAlert(r.data.alerts.publishFailed === true);
  tray = Array.isArray(recall(TRAY_KEY)) ? recall(TRAY_KEY).filter((e) => e && typeof e.k === 'string' && e.target) : [];
  decorate();
  renderTray();
  const job = recall(JOB_KEY);
  if (job && typeof job.id === 'string' && Date.now() - job.at < POLL_FOR) follow(job);

  // pencils on whatever the page shows next: page parts load later, the profile window is filled when it opens
  let pending = 0;
  const later = () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; decorate(); }); };
  const main = $('main');
  if (main) watch(new MutationObserver(later), main, { childList: true, subtree: true });
  const body = $('[data-profile-body]');
  if (body) watch(new MutationObserver(() => decorateProfile(body)), body, { childList: true });
  on(document, 'click', pencilClick, true);
  // The tray is kept in this tab, so going to another page of this site (a link, the avatar) loses nothing: the
  // browser's "Leave site?" question is only for closing the tab or going to another website.
  let inSite = 0;
  on(document, 'click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (a && a.origin === location.origin && (!a.target || a.target === '_self') && !a.hasAttribute('download')) inSite = Date.now();
  }, true);
  on(window, 'beforeunload', (e) => { if (tray.length && Date.now() - inSite > 5000) { e.preventDefault(); e.returnValue = ''; } });
}
/** The red dot on the avatar, the Profile link and the More tab: a publish did not go through (NOTE-4). */
function setAlert(on) {
  document.documentElement.classList.toggle('who-alert', !!on);
  $('.who-btn')?.setAttribute('aria-label', on ? 'Your profile, 1 new item' : 'Your profile');
}
function watch(o, el, opts) { o.observe(el, opts); watchers.push(() => o.disconnect()); }
function on(target, type, fn, capture = false) {
  target.addEventListener(type, fn, capture);
  watchers.push(() => target.removeEventListener(type, fn, capture));
}

/** Signing out: no pencils, no tray, nothing kept. */
function stop() {
  stopped = true;
  if (ed && ed.d.open) finishEditor(ed);
  for (const off of watchers.splice(0)) off();
  for (const p of $$('.edit-pen')) p.remove();
  tray = [];
  remember(TRAY_KEY, null);
  remember(JOB_KEY, null);
  trayGone();
  chipEl?.remove();
  chipEl = null;
  clearTimeout(pollTimer);
  me = null;
}

function pen(label, data, inline = false) {
  return h('button', { type: 'button', class: `edit-pen${inline ? ' edit-pen-inline' : ''}`, 'aria-label': label, title: label, ...data }, icon(PEN));
}

/** Puts the pencils on what this person may change (PUB-1). Runs again whenever the page changes. */
function decorate() {
  if (!me || stopped) return;
  for (const card of $$('[data-member]')) {
    const id = card.dataset.member;
    const photo = $('.member-photo', card);
    if (!photo || $(':scope > .edit-pen', photo) || !canEditCard(id)) continue;
    // a decoration inside the card (a button cannot hold another button): the card itself still opens the profile,
    // where the same pencils are real buttons for the keyboard and screen readers
    photo.append(h('span', { class: 'edit-pen edit-pen-card', 'aria-hidden': 'true', 'data-edit-card': id, title: 'Edit' }, icon(PEN)));
  }
  if (me.role === 'master') decoratePi();
}

/** The member's profile window: one pencil per part (the name opens all of it). */
let lastCard = '';
function decorateProfile(body) {
  if (!me || stopped || !lastCard || !canEditCard(lastCard) || $('.edit-pen', body)) return;
  const id = lastCard;
  const mine = ownCard(id);
  const name = $('.profile-name', body);
  const label = (what) => (mine ? `Change your ${what}` : `Change ${what}`);
  if (name) name.append(pen(mine ? 'Edit your profile' : `Edit ${name.textContent.trim()}'s profile`, { 'data-edit-member': id }, true));
  const photo = $('.profile-photo', body);
  if (photo) photo.append(pen(label('photo'), { 'data-edit-member': id, 'data-field': 'photo' }));
  const parts = [['.profile-about', 'about', 'About text'], ['dl.kv', 'from', 'details'], ['.award-list', 'award', 'awards']];
  for (const [sel, field, what] of parts) {
    const el = $(sel, body);
    if (el) el.before(h('div', { class: 'edit-pen-row' }, pen(label(what), { 'data-edit-member': id, 'data-field': field }, true)));
  }
}

/** The PI page (the Master): the details, the photo and each list. */
function decoratePi() {
  const page = $('[data-page="pi"]');
  const intro = page && $('.pi-intro .page-title', page);
  if (!intro || $('.edit-pen', intro)) return;
  intro.append(pen('Edit the PI details', { 'data-edit-pi': '', 'data-field': 'name' }, true));
  const photo = $('.pi-photo', page);
  if (photo) photo.append(pen('Change the PI photo', { 'data-edit-pi': '', 'data-field': 'photo' }));
  const fields = [[/biography/i, 'bio'], [/position/i, 'position'], [/education/i, 'education'], [/award/i, 'award'], [/teaching/i, 'teaching']];
  for (const head of $$('.section-h', page)) {
    const f = fields.find(([re]) => re.test(head.textContent));
    if (f && !$('.edit-pen', head)) head.append(pen(`Change ${head.textContent.trim()}`, { 'data-edit-pi': '', 'data-field': f[1] }, true));
  }
}

/** A pencil was pressed (or a card was pressed: remember which, for its profile window). */
function pencilClick(e) {
  const card = e.target.closest && e.target.closest('[data-member]');
  if (card) lastCard = card.dataset.member;
  const p = e.target.closest && e.target.closest('[data-edit-card], [data-edit-member], [data-edit-pi]');
  if (!p) return;
  e.preventDefault();
  e.stopPropagation();
  if (p.hasAttribute('data-edit-pi')) { open({ pi: true }, { from: p, field: p.dataset.field }); return; }
  const id = p.dataset.editCard || p.dataset.editMember;
  // from the profile window, the card it grew out of is where the editor comes back to
  const from = p.dataset.editCard ? p : document.querySelector(`[data-member="${CSS.escape(id)}"]`) || p;
  open(cardTarget(id), { from, field: p.dataset.field });
}

// ---- the editor ------------------------------------------------------------------------------------------------------
// A window like the sign-in window: the browser's own modal window, Back and Escape close it (through app.js), the
// page behind stays still. The member profile closes first (the site has one window at a time).

let ed = null; // { d, panel, body, opener, closing }
function editor() {
  if (ed) return ed;
  const body = h('div', { class: 'ed-body' });
  const panel = h('div', { class: 'auth-panel ed-panel' },
    h('button', { type: 'button', class: 'auth-close', 'aria-label': 'Close', onclick: () => closeEditor() }, icon(X)),
    body);
  const d = h('dialog', { class: 'auth ed', 'aria-labelledby': 'ed-title' }, panel);
  d.addEventListener('cancel', (e) => { e.preventDefault(); closeEditor(); });
  let downOutside = false;
  d.addEventListener('pointerdown', (e) => { downOutside = e.target === d; });
  d.addEventListener('click', (e) => { if (e.target === d && downOutside) closeEditor(); downOutside = false; });
  document.body.append(d);
  ed = { d, panel, body, opener: null, closing: null, done: null };
  return ed;
}
function openEditor(from) {
  const w = editor();
  w.opener = from && from.isConnected ? from : document.activeElement;
  w.d.classList.remove('is-closing', 'is-fading');
  w.d.showModal();
  if (ctx.modal) ctx.modal.open({ isOpen: () => w.d.open && !w.finishing, close: () => finishEditor(w) });
}
function closeEditor() {
  const w = ed;
  if (!w || !w.d.open) return Promise.resolve();
  if (!w.closing) {
    const mine = (w.closing = new Promise((r) => { w.done = r; }));
    if (ctx.modal) ctx.modal.close(); else finishEditor(w);
    setTimeout(() => { if (w.closing === mine) finishEditor(w); }, 900);
  }
  return w.closing;
}
async function finishEditor(w) {
  if (!w.d.open || w.finishing) return;
  w.finishing = true;
  w.closing ??= new Promise((r) => { w.done = r; });
  if (!reduced()) {
    w.d.classList.add('is-closing', 'is-fading');
    await new Promise((r) => setTimeout(r, window.matchMedia('(max-width: 599px)').matches ? 280 : 180));
  }
  if (w.d.open) w.d.close();
  w.d.classList.remove('is-closing', 'is-fading');
  w.body.replaceChildren();
  const back = w.opener && w.opener.isConnected ? w.opener : null;
  if (back && back.focus) back.focus({ preventScroll: true });
  w.finishing = false;
  const done = w.done;
  w.closing = null;
  w.done = null;
  if (done) done();
}

/** Waits until the member profile window has closed (it shrinks back into its card). */
async function profileClosed() {
  const p = $('.profile');
  if (!p || p.hidden) return;
  ctx.modal?.close();
  const t0 = performance.now();
  while (!p.hidden && performance.now() - t0 < 1200) await new Promise((r) => requestAnimationFrame(r));
}

const HINTS = {
  member: {
    about: 'A few sentences about the work. Leave an empty line between paragraphs.',
    award: 'One award per line.',
    alias: 'How the name is written in papers, one per line, so the publications can be matched.',
    website: 'A web address starting with https://',
    from: 'Home state or country.',
    focus: 'Which part of the photo stays in view on the card.',
    showid: 'Whether the ID shows on the website.',
    now: 'For alumni: where they are now.',
  },
  pi: {
    bio: 'Leave an empty line between paragraphs.',
    interest: 'One per line.',
    position: 'One per line, as: period | title | place',
    education: 'One per line, as: period | title | place',
    award: 'One per line.',
    teaching: 'One course per line.',
    focus: 'Which part of the photo stays in view.',
  },
};

let opening = false;
/** Opens the editor for a member ("me" or a card id) or the PI page; `field` is the part to start at. */
async function open(target, opts = {}) {
  if (!me || opening) return;
  opening = true;
  try {
    await profileClosed();
    const w = editor();
    w.body.replaceChildren(h('h2', { class: 'auth-title', id: 'ed-title' }, 'Loading...'), h('p', { class: 'auth-lead' }, 'Getting the newest text from the website.'));
    openEditor(opts.from);
    const r = await api('publish/read', { target });
    if (!w.d.open) return;
    if (r.status !== 200 || !r.data || !Array.isArray(r.data.fields)) {
      const why = r.status === 401 ? 'Please sign in again.' : r.status === 403 && r.data.error === 'code_needed' ? 'Please confirm the email code first: open your Profile page.' : r.data.message || BUSY;
      w.body.replaceChildren(h('h2', { class: 'auth-title', id: 'ed-title' }, 'Cannot edit just now'), h('p', { class: 'auth-msg', role: 'alert' }, why),
        h('div', { class: 'ed-actions' }, h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => closeEditor() }, 'Close')));
      return;
    }
    form(w, target, r.data, opts.field);
  } finally {
    opening = false;
  }
}

function form(w, target, data, start) {
  const k = keyOf(target);
  const hints = target.pi ? HINTS.pi : HINTS.member;
  const inputs = [];
  const fields = h('div', { class: 'ed-fields' });
  for (const f of data.fields) {
    if (!f || typeof f.key !== 'string') continue;
    const id = `ed-${f.key}`;
    const waiting = tray.find((e) => e.k === `${k} ${f.key}`);
    const now = waiting ? waiting.value : data.values[f.key];
    let input;
    if (f.kind === 'text') input = h('textarea', { id, rows: f.key === 'bio' ? 9 : 5, maxlength: f.max });
    else if (f.kind === 'list') input = h('textarea', { id, rows: Math.min(10, Math.max(3, (now || []).length + 1)), class: 'ed-list' });
    else if (f.kind === 'choice') {
      const shown = now === 'yes' ? 'yes' : '';
      input = h('select', { id }, h('option', { value: shown }, 'Show'), h('option', { value: 'no' }, 'Hide'));
    } else if (f.kind === 'focus') {
      input = h('select', { id }, h('option', { value: '' }, 'Middle (the usual)'), h('option', { value: 'top' }, 'Top'),
        h('option', { value: 'center' }, 'Centre'), h('option', { value: 'bottom' }, 'Bottom'));
      if (now && !['top', 'center', 'bottom'].includes(now)) input.append(h('option', { value: now }, now));
    } else {
      input = h('input', { id, type: f.kind === 'email' ? 'email' : f.kind === 'url' ? 'url' : 'text', maxlength: f.max, autocomplete: 'off', spellcheck: f.kind === 'line' ? 'true' : 'false' });
    }
    input.value = f.kind === 'list' ? (now || []).join('\n') : now ?? '';
    if (f.kind === 'choice') input.value = now === 'no' ? 'no' : input.options[0].value;
    const hint = hints[f.key];
    fields.append(h('div', { class: 'auth-field ed-field', 'data-field': f.key },
      h('label', { for: id }, f.label), input, hint ? h('span', { class: 'auth-small ed-hint' }, hint) : null));
    inputs.push({ f, input, was: data.values[f.key] });
  }

  // the photo (PUB-4)
  const photo = { now: data.photo ?? null, next: undefined, file: null }; // next: undefined (no change), null (remove), {blob,w,h}
  const waitingPhoto = tray.find((e) => e.k === `${k} photo`);
  let photoBox = null;
  if (data.photoEditable === false) {
    photoBox = h('div', { class: 'ed-photo', 'data-field': 'photo' }, h('h3', { class: 'acct-h3' }, 'Photo'),
      h('p', { class: 'auth-small' }, 'This profile names its photo inside its file, so the photo can only be changed on GitHub.'));
  } else {
    const preview = h('div', { class: 'ed-photo-preview' });
    const note = h('p', { class: 'auth-small ed-photo-note', role: 'status' });
    const pick = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/*', class: 'ed-file', id: 'ed-photo' });
    const current = currentPhoto(target);
    const showCurrent = () => {
      preview.replaceChildren(current ? h('img', { src: current, alt: '', width: 120, height: 150 }) : h('span', { class: 'ed-photo-none' }, data.photo ? 'Current photo' : 'No photo yet'));
    };
    showCurrent();
    if (waitingPhoto) note.textContent = waitingPhoto.photo ? 'A new photo is waiting to be published.' : 'The photo will be removed when you publish.';
    pick.addEventListener('change', async () => {
      const file = pick.files && pick.files[0];
      pick.value = '';
      if (!file) return;
      note.textContent = 'Preparing the photo...';
      try {
        const p = await preparePhoto(file);
        photo.next = p;
        const c = p.canvas;
        c.className = 'ed-photo-canvas';
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', 'The new photo');
        preview.replaceChildren(c);
        note.textContent = `New photo ready: ${p.w} by ${p.h} pixels, ${Math.round(p.blob.size / 1024)} kB. It goes up when you add it to your changes.`;
        undo.hidden = false;
      } catch (err) {
        note.textContent = err && err.message ? err.message : 'This photo could not be read. Please choose a JPEG or PNG photo.';
      }
    });
    const undo = h('button', { type: 'button', class: 'auth-link', hidden: true, onclick: () => { photo.next = undefined; showCurrent(); note.textContent = ''; undo.hidden = true; } }, 'Keep the current photo');
    const remove = !target.pi && data.photo
      ? h('button', { type: 'button', class: 'auth-link acct-danger', onclick: () => { photo.next = null; preview.replaceChildren(h('span', { class: 'ed-photo-none' }, 'No photo')); note.textContent = 'The photo will be removed when you publish.'; undo.hidden = false; } }, 'Remove the photo')
      : null;
    photoBox = h('div', { class: 'ed-photo', 'data-field': 'photo' },
      h('h3', { class: 'acct-h3' }, 'Photo'),
      h('div', { class: 'ed-photo-row' }, preview,
        h('div', { class: 'ed-photo-actions' },
          h('label', { class: 'btn btn-ghost btn-sm', for: 'ed-photo' }, data.photo ? 'Choose a new photo' : 'Choose a photo'), pick,
          undo, remove)),
      note);
  }

  const msg = h('p', { class: 'auth-msg', role: 'alert' });
  const save = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Add to my changes');
  const el = h('form', { class: 'ed-form', novalidate: true },
    h('p', { class: 'auth-small' }, 'Nothing changes on the website until you press "Publish changes". Changes are checked again when you publish.'),
    photoBox, fields, msg,
    h('div', { class: 'ed-actions' }, h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => closeEditor() }, 'Cancel'), save));
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    const changes = [];
    for (const { f, input, was } of inputs) {
      const value = formOf(f.kind, input.value);
      const problem = check(f, value);
      if (problem) { msg.textContent = `${f.label}: ${problem}`; input.focus(); return; }
      changes.push({ k: `${k} ${f.key}`, target, name: data.name, field: f.key, label: f.label, was: formOf(f.kind, was), value });
    }
    save.disabled = true;
    let photoChange = null;
    if (photo.next === null) photoChange = { photo: null };
    else if (photo.next) {
      save.textContent = 'Sending the photo...';
      const up = await api('publish/photo', { data: await base64(photo.next.blob) });
      save.textContent = 'Add to my changes';
      if (up.status !== 200 || !up.data.photo) {
        save.disabled = false;
        msg.textContent = up.status === 401 ? 'Please sign in again.' : up.data.message || BUSY;
        return;
      }
      photoChange = { photo: up.data.photo };
    }
    save.disabled = false;
    let n = 0;
    for (const c of changes) {
      const i = tray.findIndex((e) => e.k === c.k);
      const keepWas = i >= 0 ? tray[i].was : c.was; // the value first started from stays the one checked (PUB-6)
      if (same(c.value, keepWas)) { if (i >= 0) { tray.splice(i, 1); n++; } continue; }
      if (i >= 0 && same(tray[i].value, c.value)) continue;
      const entry = { ...c, was: keepWas };
      if (i >= 0) tray[i] = entry; else tray.push(entry);
      n++;
    }
    if (photoChange) {
      const i = tray.findIndex((e) => e.k === `${k} photo`);
      const entry = { k: `${k} photo`, target, name: data.name, field: 'photo', label: 'Photo', was: i >= 0 ? tray[i].was : photo.now, ...photoChange };
      if (i >= 0) tray[i] = entry; else tray.push(entry);
      n++;
    }
    saveTray();
    renderTray();
    await closeEditor();
    ctx.toast(n ? 'Added to your changes. Press "Publish changes" when you are ready.' : 'Nothing was changed.');
  });
  w.body.replaceChildren(h('h2', { class: 'auth-title', id: 'ed-title' }, target.pi ? 'Edit the PI page' : `Edit ${data.name || 'profile'}`), el);
  const first = start && $(`[data-field="${CSS.escape(start)}"]`, el);
  if (first) {
    first.scrollIntoView({ block: 'nearest' });
    const input = $('textarea, input, select, label.btn', first);
    if (input) input.focus({ preventScroll: true });
  } else $('textarea, input, select', fields)?.focus({ preventScroll: true });
}

/** What is wrong with a value, in plain words (the server checks again). */
function check(f, v) {
  if (f.kind === 'list') {
    if (v.length > (f.items || 20)) return `at most ${f.items || 20} lines`;
    if (v.some((x) => x.length > f.max)) return `each line can have at most ${f.max} characters`;
    return '';
  }
  if (v.length > f.max) return `at most ${f.max} characters`;
  if (!v) return '';
  if (f.kind === 'email' && !/^[^\s@<>()",;:\\[\]]{1,64}@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(v)) return 'this is not an email address';
  if (f.kind === 'url') {
    let ok = false;
    try { ok = /^https?:$/.test(new URL(v).protocol) && /^https?:\/\/[^\s<>"]+$/i.test(v); } catch { ok = false; }
    if (!ok) return 'this must be a web address starting with https://';
  }
  return '';
}

/** The photo the page shows now for this profile (an address on this website), or ''. */
function currentPhoto(target) {
  let img = null;
  if (target.pi) img = $('.pi-photo img');
  else {
    const id = target.member === 'me' ? $$('[data-member]').map((c) => c.dataset.member).find(ownCard) : target.member;
    if (id) img = $(`[data-member="${CSS.escape(id)}"] .member-photo img`);
  }
  const src = img ? img.currentSrc || img.src : '';
  try { return src && new URL(src).origin === location.origin ? src : ''; } catch { return ''; }
}

/** A photo made ready to send: upright, at most 2000 pixels on its longest side, JPEG, at most 1.5 MB (PUB-4). */
async function preparePhoto(file) {
  if (!/^image\//.test(file.type || 'image/')) throw new Error('This is not a photo. Please choose a JPEG or PNG photo.');
  if (file.size > 60e6) throw new Error('This file is too large to be a photo.');
  if (!window.createImageBitmap) throw new Error('This browser cannot prepare photos. Please use a newer browser.');
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This photo could not be read here. Please choose a JPEG or PNG photo.');
  }
  let scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  let quality = 0.85;
  for (let i = 0; i < 8; i++) {
    const w = Math.max(1, Math.round(bmp.width * scale));
    const hgt = Math.max(1, Math.round(bmp.height * scale));
    const canvas = h('canvas', { width: w, height: hgt });
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; // a see-through PNG gets a white background, as JPEG has none
    g.fillRect(0, 0, w, hgt);
    g.drawImage(bmp, 0, 0, w, hgt);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_PHOTO) {
      bmp.close?.();
      return { blob, canvas, w, h: hgt };
    }
    if (quality > 0.71) quality -= 0.07; else scale *= 0.85;
  }
  bmp.close?.();
  throw new Error('This photo could not be made small enough. Please choose a smaller one.');
}
function base64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// ---- the tray: "Publish changes (3)" and "Discard" (PUB-1, PUB-2) -------------------------------------------------------

let trayEl = null;
// The toast ("Added to your changes", ...) sits just above the tray, however tall the tray is (its list open, a message),
// so it never covers what the tray says.
let traySize = null;
function trayGone() {
  traySize?.disconnect();
  traySize = null;
  trayEl?.remove();
  trayEl = null;
  document.documentElement.style.removeProperty('--tray-h');
}
function newTray() {
  const el = document.body.appendChild(h('div', { class: 'tray', role: 'region', 'aria-label': 'Changes waiting to be published' }));
  if (typeof ResizeObserver === 'function') {
    traySize = new ResizeObserver(() => document.documentElement.style.setProperty('--tray-h', `${Math.ceil(el.offsetHeight)}px`));
    traySize.observe(el);
  }
  return el;
}
let listOpen = false;
let discardArmed = 0;
function saveTray() { remember(TRAY_KEY, tray.length ? tray : null); }

function renderTray(message = '') {
  if (!tray.length && !message) { trayGone(); listOpen = false; return; }
  trayEl ??= newTray();
  const n = tray.length;
  const list = h('ul', { class: 'tray-list', id: 'tray-list', hidden: !listOpen || !n },
    tray.map((e) => h('li', { class: 'tray-li' },
      h('span', { class: 'tray-li-text' }, `${e.target.pi ? 'PI page' : e.name || 'Profile'}: ${e.label}${e.field === 'photo' && !e.photo ? ' (remove)' : ''}`),
      h('button', { type: 'button', class: 'tray-x', 'aria-label': `Take back ${e.label}`, onclick: () => { tray = tray.filter((x) => x !== e); saveTray(); renderTray(); } }, icon(X)))));
  const msg = h('p', { class: 'tray-msg', role: 'status' }, message);
  const row = n ? h('div', { class: 'tray-row' },
    h('button', { type: 'button', class: 'tray-count', 'aria-expanded': String(listOpen), 'aria-controls': 'tray-list', onclick: () => { listOpen = !listOpen; renderTray(); } },
      n === 1 ? '1 change' : `${n} changes`),
    h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: (e) => discard(e.currentTarget) }, 'Discard'),
    h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-publish': '', onclick: (e) => publish(e.currentTarget) }, `Publish changes (${n})`))
    : h('div', { class: 'tray-row' }, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => renderTray() }, 'OK'));
  trayEl.replaceChildren(list, msg, row);
}

function discard(btn) {
  if (!discardArmed) {
    discardArmed = setTimeout(() => { discardArmed = 0; if (btn.isConnected) btn.textContent = 'Discard'; }, 4000);
    btn.textContent = 'Discard all?';
    return;
  }
  clearTimeout(discardArmed);
  discardArmed = 0;
  tray = [];
  saveTray();
  renderTray();
  ctx.toast('Your changes were discarded.');
}

const wire = (e) => (e.field === 'photo' ? { target: e.target, was: e.was ?? null, photo: e.photo ?? null } : { target: e.target, field: e.field, was: e.was, value: e.value });

let publishing = false;
async function publish(btn) {
  if (publishing || !tray.length) return;
  publishing = true;
  btn.disabled = true;
  btn.textContent = 'Publishing...';
  const sent = tray.slice();
  // a stalled connection gives up after 90 s; the server makes a second press harmless (what GitHub already says is
  // left alone, so nothing is published twice)
  const r = await api('publish', { changes: sent.map(wire) }, 'POST', 90_000);
  publishing = false;
  if (r.status === 200 && r.data.status === 'unchanged') {
    tray = tray.filter((e) => !sent.includes(e));
    saveTray();
    renderTray('Nothing to publish: GitHub already has this. If you published it just now, it shows on the website within a few minutes.');
    return;
  }
  if (r.status === 200 && typeof r.data.job === 'string') {
    tray = tray.filter((e) => !sent.includes(e));
    saveTray();
    renderTray();
    preview(sent);
    setAlert(false);
    const job = { id: r.data.job, at: Date.now(), commit: r.data.commit || '' };
    remember(JOB_KEY, job);
    follow(job);
    return;
  }
  if (r.status === 409 && Array.isArray(r.data.conflicts)) {
    // the edits GitHub has changed since are taken out (they cannot go through); the rest stay to publish again
    const hit = new Set(r.data.conflicts.map((c) => `${c.profile} ${c.field}`));
    tray = tray.filter((e) => !hit.has(`${e.name} ${e.label}`));
    saveTray();
    const which = r.data.conflicts.map((c) => `${c.profile} (${c.field})`).join(', ');
    renderTray(`Someone changed ${which} on GitHub in the meantime, so nothing was published and those edits were taken out. Reload the page to see the new text.${tray.length ? ' The other changes are still here.' : ''}`);
    return;
  }
  if (r.status === 401) { renderTray('Please sign in again. Your changes are kept in this tab.'); return; }
  if (r.status === 403 && r.data.error === 'code_needed') { renderTray('Please confirm the email code first (open your Profile page). Your changes are kept.'); return; }
  if (r.status === 400 && r.data.error === 'bad_value') { renderTray(`${r.data.message} Please change it and try again.`); return; }
  renderTray(r.data.message || BUSY);
}

/** What the page shows at once after publishing (PUB-3): the new text in the profile and on the PI page. */
function preview(sent) {
  for (const e of sent) {
    if (e.field === 'photo') continue;
    try {
      if (e.target.pi) previewPi(e); else previewMember(e);
    } catch { /* the page shows it after the next build */ }
  }
}
const paragraphs = (v) => String(v || '').split('\n\n').filter(Boolean).map((p) => h('p', { class: 'ragged' }, p));
function previewMember(e) {
  const id = e.target.member === 'me' ? $$('[data-member]').map((c) => c.dataset.member).find(ownCard) : e.target.member;
  const tpl = id && document.getElementById(`tpl-${id}`);
  for (const root of [tpl && tpl.content, id && lastCard === id ? $('[data-profile-body]') : null]) {
    if (!root) continue;
    if (e.field === 'about') {
      const about = $('.profile-about', root);
      if (about) about.replaceChildren(...paragraphs(e.value));
    }
    if (e.field === 'from') {
      const dt = $$('dl.kv dt', root).find((x) => x.textContent.trim() === 'From');
      if (dt && dt.nextElementSibling) { if (e.value) dt.nextElementSibling.textContent = e.value; else dt.parentElement.remove(); }
    }
    if (e.field === 'award') {
      const list = $('.award-list', root);
      const first = list && $('li', list);
      if (list && first) {
        list.replaceChildren(...e.value.map((a) => { const li = first.cloneNode(true); $('span', li).textContent = a; return li; }));
      }
    }
  }
}
function previewPi(e) {
  if (e.field === 'bio') {
    const head = $$('[data-page="pi"] .section-h').find((x) => /biography/i.test(x.textContent));
    const prose = head && $('.prose', head.parentElement);
    if (prose) prose.replaceChildren(...paragraphs(e.value).map((p) => { p.className = ''; return p; }));
  }
}

// ---- the chip: "Publishing... live in about 2 minutes", then "Live" (PUB-3) -------------------------------------------------

let chipEl = null;
let pollTimer = 0;
function chip(text, state, sticky = false) {
  chipEl ??= document.body.appendChild(h('div', { class: 'pub-chip', role: 'status' }));
  chipEl.dataset.state = state;
  chipEl.replaceChildren(h('span', { class: 'pub-chip-dot', 'aria-hidden': 'true' }), h('span', {}, text));
  chipEl.classList.add('is-on');
  if (!sticky) {
    clearTimeout(chipEl.hideTimer);
    chipEl.hideTimer = setTimeout(() => chipEl?.classList.remove('is-on'), state === 'live' ? 6000 : 12000);
  }
}
function follow(job) {
  clearTimeout(pollTimer);
  chip('Publishing... live in about 2 minutes', 'busy', true);
  const tick = async () => {
    if (stopped) return;
    if (document.hidden) { pollTimer = setTimeout(tick, POLL_EVERY); return; }
    const r = await api(`publish/${job.id}`);
    const s = r.status === 200 && r.data.job ? r.data.job.status : null;
    if (s === 'live') { remember(JOB_KEY, null); chip('Live \u2713', 'live'); return; }
    if (r.status === 401 || r.status === 404) { remember(JOB_KEY, null); chipEl?.classList.remove('is-on'); return; }
    if (s === 'failed') {
      remember(JOB_KEY, null);
      chip('Not published. See Recent changes on your Profile page.', 'failed');
      setAlert(true);
      return;
    }
    if (Date.now() - job.at > POLL_FOR) {
      remember(JOB_KEY, null);
      chip('Saved on GitHub. The website has not updated yet; it will show after the next build.', 'slow');
      return;
    }
    pollTimer = setTimeout(tick, POLL_EVERY);
  };
  pollTimer = setTimeout(tick, Math.min(POLL_EVERY, 5000));
}
