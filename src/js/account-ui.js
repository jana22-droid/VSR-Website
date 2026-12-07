// ===========================================================================
//  Signing in (build context C4, C5, D1, D2): the sign-in window with its email-code step and "Forgot password?",
//  the Profile page's "Account & security" tile, and the two password pages (account/welcome/, account/reset/).
//
//  Downloaded only when someone presses "Log in" or opens one of those pages: visitors never download it, and the
//  offline helper never stores it (scripts/build.mjs leaves account-*.js out). Built only into the copy that has the
//  gatekeeper (SIGN_IN=on); GitHub Pages has no "Log in" button.
//
//  Safety: everything goes to the site's own gatekeeper (/api/...), which seals the session into a cookie this code
//  cannot read. No password, code or key is stored, logged or shown here; the window's content is thrown away when it
//  closes. Page content is built element by element (never from HTML text), so nothing typed or received can turn
//  into code. The only outside script is Cloudflare's bot check (Turnstile), which the page policy allows.
// ===========================================================================

const TURNSTILE_JS = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const OFFLINE = 'The website could not be reached. Please check your connection and try again.';
const BUSY = 'Something went wrong on our side. Please try again in a minute.';
const CHECK_FAILED = 'The robot check could not finish. Please check your connection, then try again.';
const CHECK_WAIT = 'Please finish the robot check above, then try again.';
const NS = 'http://www.w3.org/2000/svg';
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let ctx = null; // { slot, base, trusted, toast, setWho, setStatus, edit, modal, motion, siteKey, pi, css }
let cssReady = Promise.resolve();

/** Called once by app.js with what this module may use. */
export function init(c) {
  ctx = { ...c, siteKey: c.slot.dataset.siteKey || '', pi: c.slot.dataset.pi || 'the PI', css: c.slot.dataset.css || '' };
  cssReady = loadCss(ctx.css);
  return { signIn, page, showWho };
}

// ---- small helpers ---------------------------------------------------------------------------------------------------

/** An element with attributes, listeners (onclick: …) and children (text is always text, never HTML). */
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
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'ic' })) s.setAttribute(k, v);
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}
const X = 'M6 6l12 12M18 6 6 18';

function loadCss(href) {
  if (!href || document.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`)) return Promise.resolve();
  return new Promise((resolve) => {
    const l = h('link', { rel: 'stylesheet', href });
    const t = setTimeout(resolve, 4000);
    l.onload = l.onerror = () => { clearTimeout(t); resolve(); };
    document.head.append(l);
  });
}

/** One request to the gatekeeper: { status, data } (status 0: no connection). Never throws. */
async function api(path, body, method = 'POST') {
  const opts = { headers: { 'X-VSR': '1' }, credentials: 'same-origin', cache: 'no-store' };
  if (body !== undefined) Object.assign(opts, { method, headers: { 'X-VSR': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let res;
  try { res = await fetch(`/api/${path}`, opts); } catch { return { status: 0, data: { message: OFFLINE } }; }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  if (typeof data.message !== 'string' || !data.message) data.message = res.status >= 500 || !res.ok ? BUSY : '';
  return { status: res.status, data };
}

/** s••••@iisertvm.ac.in */
function masked(email) {
  const m = /^([^@\s]{1,64})@([^@\s]+)$/.exec(email || '');
  return m ? `${m[1][0]}${'•'.repeat(Math.min(6, Math.max(3, m[1].length - 1)))}@${m[2]}` : '';
}
/** The weekday in India, `plus` days from now ("Wednesday"). */
const dayName = (plus) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + plus * 864e5));

function field(label, input, extra) {
  const id = `f-${Math.random().toString(36).slice(2, 9)}`;
  input.id = id;
  return h('div', { class: 'auth-field' }, h('label', { for: id }, label), extra ? h('div', { class: 'auth-input-row' }, input, extra) : input);
}
function passwordInput(autocomplete) {
  const input = h('input', { type: 'password', autocomplete, required: true, maxlength: 256, spellcheck: 'false', autocapitalize: 'off' });
  const show = h('button', { type: 'button', class: 'auth-show', 'aria-pressed': 'false' }, 'Show');
  show.addEventListener('click', () => {
    const on = input.type === 'password';
    input.type = on ? 'text' : 'password';
    show.textContent = on ? 'Hide' : 'Show';
    show.setAttribute('aria-pressed', String(on));
    input.focus();
  });
  return { input, show };
}
const emailInput = (value = '') => h('input', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true, maxlength: 254, spellcheck: 'false', autocapitalize: 'off', value });
const cleanEmail = (v) => v.trim().toLowerCase();
const looksLikeEmail = (v) => v.length <= 254 && /^[^\s@<>()",;:\\[\]]{1,64}@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(v);
function message() { return h('p', { class: 'auth-msg', role: 'alert' }); }
function say(el, text, good = false) { el.textContent = text || ''; el.classList.toggle('is-good', !!good); }
function busy(form, on, label) {
  for (const el of form.querySelectorAll('input, button')) el.disabled = on;
  const go = form.querySelector('[data-go]');
  if (go) {
    if (on) { go.dataset.label = go.textContent; go.textContent = label; } else if (go.dataset.label) go.textContent = go.dataset.label;
    go.setAttribute('aria-busy', String(on));
  }
}

// ---- Cloudflare's bot check (Turnstile) --------------------------------------------------------------------------------
// Rendered in "managed" mode with appearance "interaction-only": usually nothing shows; only when Cloudflare is unsure
// does a small box ask for a click. Every token works once, so a new one is fetched after each try.

let turnstileLoad = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return (turnstileLoad ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = ctx.trusted ? ctx.trusted.createScriptURL(TURNSTILE_JS) : TURNSTILE_JS;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('no turnstile')));
    s.onerror = () => { turnstileLoad = null; reject(new Error('the bot check did not load')); };
    document.head.append(s);
  }));
}

class Check {
  constructor(box, action) {
    this.box = box; this.action = action; this.token = ''; this.failed = false; this.id = null; this.waiting = [];
    this.start();
  }
  async start() {
    try {
      const ts = await loadTurnstile();
      if (!this.box.isConnected || this.id !== null) return;
      this.id = ts.render(this.box, {
        sitekey: ctx.siteKey, action: this.action, appearance: 'interaction-only', size: 'flexible',
        theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
        'refresh-expired': 'auto', 'response-field': false,
        callback: (t) => { this.token = t; this.failed = false; this.wake(); },
        'expired-callback': () => { this.token = ''; },
        'error-callback': () => { this.token = ''; this.failed = true; this.wake(); },
      });
    } catch {
      this.failed = true;
      this.wake();
    }
  }
  wake() { const w = this.waiting; this.waiting = []; for (const f of w) f(); }
  /** A fresh token, or '' when the check failed or is still waiting for a click after `ms`. */
  async token1(ms = 45000) {
    if (!this.token && !this.failed) await new Promise((r) => { this.waiting.push(r); setTimeout(r, ms); });
    const t = this.token;
    this.token = '';
    return t;
  }
  /** After each try: a token works once, so the check runs again. */
  again() {
    this.token = '';
    this.failed = false;
    if (this.id !== null && window.turnstile) { try { window.turnstile.reset(this.id); } catch { /* removed already */ } } else if (this.id === null) this.start();
  }
  remove() {
    if (this.id !== null && window.turnstile) { try { window.turnstile.remove(this.id); } catch { /* gone */ } }
    this.id = null;
    this.token = '';
    this.wake();
  }
}
const checkFailedText = (c) => (c.failed ? CHECK_FAILED : CHECK_WAIT);

// ---- who is signed in: the avatar ---------------------------------------------------------------------------------------

let avatars = null;
async function photoOf(member) {
  avatars ??= fetch(new URL('account/avatars.json', ctx.base), { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const map = await avatars;
  const rel = map && typeof map === 'object' ? map[typeof member === 'string' ? member : ''] : null;
  return typeof rel === 'string' ? new URL(rel, ctx.base).pathname : '';
}
function initialsOf(who) {
  const own = String(who.initials || '').replace(/[^\p{L}]/gu, '').slice(0, 3).toUpperCase();
  if (own) return own;
  const words = String(who.name || '').replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '').split(/\s+/).filter(Boolean);
  return (words.map((w) => w.replace(/[^\p{L}]/gu, '')[0] || '').join('').slice(0, 2).toUpperCase()) || 'ME';
}
/** Paints the avatar for `who` (from the gatekeeper) and saves what the next visit needs to paint it at once. */
export async function showWho(who) {
  if (!who) return;
  ctx.setWho({ i: initialsOf(who), r: String(who.role || ''), p: await photoOf(who.member ?? null) });
}

// ---- the sign-in window ----------------------------------------------------------------------------------------------
// The browser's own modal window (it keeps the keyboard inside and the page behind out of reach), following the site's
// panel rules from app.js: it grows out of the button that opened it and shrinks back into it, the page behind stays
// still, and Back or Escape closes it (build context, "New dialogs must reuse these opening helpers").

let win = null; // { d: <dialog>, panel, body, check, onDone, opener, closing: Promise | null, ended }
function dialog() {
  if (win) return win;
  const body = h('div', { class: 'auth-body' });
  const panel = h('div', { class: 'auth-panel' },
    h('button', { type: 'button', class: 'auth-close', 'aria-label': 'Close', onclick: () => closeWindow() }, icon(X)),
    body);
  const d = h('dialog', { class: 'auth', 'aria-labelledby': 'auth-title' }, panel);
  // Escape is handled by app.js (as for every panel: one step back in the history); this is for the phone's back
  // gesture, which some browsers send to the window instead
  d.addEventListener('cancel', (e) => { e.preventDefault(); if (performance.now() - escAt > 500) closeWindow(); });
  // a click on the dimmed page around the window closes it (only when the press also started there: selecting text
  // in a field and letting go outside must not close it)
  let downOutside = false;
  d.addEventListener('pointerdown', (e) => { downOutside = e.target === d; });
  d.addEventListener('click', (e) => { if (e.target === d && downOutside) closeWindow(); downOutside = false; });
  document.body.append(d);
  win = { d, panel, body, check: null, onDone: null, opener: null, closing: null, ended: null };
  return win;
}
let escAt = -1e9;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') escAt = performance.now(); }, true);
function openWindow(w, from) {
  w.opener = from && from.isConnected ? from : document.activeElement;
  const o = ctx.motion ? ctx.motion.origin(w.opener) : null; // measured before the window covers it
  w.panel.style.animation = o ? 'none' : '';
  w.d.classList.remove('is-closing', 'is-fading');
  w.d.showModal();
  if (ctx.modal) ctx.modal.open({ isOpen: () => w.d.open && !w.finishing, close: () => finishWindow(w) });
  if (o && !ctx.motion.grow(o, w.panel, w.body)) w.panel.style.animation = '';
}
/** Closes the window the way every panel closes (through the history entry it added). Resolves once it is closed. */
function closeWindow() {
  const w = win;
  if (!w || !w.d.open) return Promise.resolve();
  if (!w.closing) {
    const mine = (w.closing = new Promise((r) => { w.ended = r; }));
    if (ctx.modal) ctx.modal.close(); else finishWindow(w);
    setTimeout(() => { if (w.closing === mine) finishWindow(w); }, 900); // in case the history step never comes back
  }
  return w.closing;
}
/** The window shrinks back into the button that opened it (or fades when that is gone), then is emptied. */
async function finishWindow(w) {
  if (!w.d.open || w.finishing) return;
  w.finishing = true;
  w.closing ??= new Promise((r) => { w.ended = r; });
  if (w.check) { w.check.remove(); w.check = null; }
  if (!reduced()) {
    w.d.classList.add('is-closing'); // the dimmed page fades back
    const to = ctx.motion ? ctx.motion.origin(w.opener) : null;
    const shrink = to ? ctx.motion.shrink(to, w.panel, w.body) : null;
    if (shrink) await shrink;
    else {
      w.d.classList.add('is-fading');
      await new Promise((r) => setTimeout(r, window.matchMedia('(max-width: 599px)').matches ? 280 : 180));
    }
  }
  if (w.d.open) w.d.close();
  for (const a of w.d.getAnimations ? w.d.getAnimations({ subtree: true }) : []) a.cancel();
  w.d.classList.remove('is-closing', 'is-fading');
  w.panel.style.animation = '';
  w.body.replaceChildren(); // nothing typed stays in the page
  // the keyboard goes back to the button that opened the window; if that button is gone (its section was redrawn),
  // to the page's title, or else to the avatar
  const back = w.opener && w.opener.isConnected ? w.opener : focusFallback();
  if (back && back.focus) back.focus({ preventScroll: true });
  w.finishing = false;
  const ended = w.ended;
  w.closing = null;
  w.ended = null;
  if (ended) ended();
}
function focusFallback() {
  const title = document.querySelector('.acct-title');
  if (title) { title.tabIndex = -1; return title; }
  return document.documentElement.classList.contains('who') ? ctx.slot.querySelector('.who-btn') : null;
}
// the last element the keyboard was on (a pressed button is switched off while it works, which drops the focus)
let lastFocused = null;
document.addEventListener('focusin', (e) => { lastFocused = e.target; }, true);
/** Replaces a page section's content. If the keyboard was in it (the pressed button goes away), it moves to the
 *  page's title instead of being lost. */
function refill(section, kids) {
  const a = document.activeElement;
  const had = section.contains(a) || ((!a || a === document.body) && !!lastFocused && section.contains(lastFocused));
  section.replaceChildren(...kids);
  if (had && !section.contains(document.activeElement)) focusFallback()?.focus({ preventScroll: true });
}
function show(title, ...content) {
  const w = dialog();
  if (w.check) { w.check.remove(); w.check = null; }
  w.body.replaceChildren(h('h2', { class: 'auth-title', id: 'auth-title' }, title), ...content);
  const first = w.body.querySelector('input:not([disabled]), button[data-go]');
  if (w.d.open && first) first.focus();
  return w;
}

/**
 * Opens the sign-in window, growing out of opts.from (the button pressed). opts: { step: 'code', reason, sent, wait,
 * problem, email, send } to start at the email code; onDone(who) after a successful sign-in.
 */
async function signIn(opts = {}) {
  await cssReady;
  const w = dialog();
  if (w.closing) await w.closing; // pressed again while it was closing: open it afresh
  w.onDone = opts.onDone || null;
  if (opts.step === 'code') stepCode(opts);
  else stepSignIn(opts.note);
  if (!w.d.open) {
    openWindow(w, opts.from);
    const first = w.body.querySelector('input:not([disabled]), button[data-go]');
    if (first) first.focus({ preventScroll: true });
  }
  if (opts.step !== 'code' && !opts.fresh) {
    // in the middle of signing in already (the password was right, the code is still due): straight back to the code
    const shown = w.body.firstChild;
    const me = await api('me');
    if (w.body.firstChild !== shown || !w.d.open) return; // something else happened meanwhile
    if (me.status === 200 && me.data.state === 'code') stepCode({ resumed: true });
    else if (me.status === 200 && me.data.state === 'ok') await done(me.data.who, me.data.presence);
  }
}

let lastEmail = '';
function stepSignIn(note) {
  const email = emailInput(lastEmail);
  const pw = passwordInput('current-password');
  const msg = message();
  const box = h('div', { class: 'auth-check' });
  const form = h('form', { class: 'auth-form', novalidate: true },
    field('Email', email),
    field('Password', pw.input, pw.show),
    box, msg,
    h('button', { type: 'submit', class: 'btn btn-primary auth-go', 'data-go': true }, 'Sign in'));
  const w = show('Sign in',
    h('p', { class: 'auth-lead' }, `For lab members. Logins are given by ${ctx.pi}.`),
    form,
    h('div', { class: 'auth-foot' },
      h('span', { class: 'auth-small' }, 'Protected by Cloudflare Turnstile'),
      h('button', { type: 'button', class: 'auth-link', onclick: () => stepForgot(cleanEmail(email.value)) }, 'Forgot password?')));
  if (note) say(msg, note);
  w.check = new Check(box, 'sign-in');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const address = cleanEmail(email.value);
    if (!looksLikeEmail(address)) { say(msg, 'Please type the email address of your lab login.'); email.focus(); return; }
    if (!pw.input.value) { say(msg, 'Please type your password.'); pw.input.focus(); return; }
    lastEmail = address;
    say(msg, '');
    busy(form, true, 'Signing in…');
    const token = await w.check.token1();
    if (!token) { busy(form, false); say(msg, checkFailedText(w.check)); w.check.again(); return; }
    const r = await api('auth/sign-in', { email: address, password: pw.input.value, captcha: token });
    busy(form, false);
    if (r.status === 200 && r.data.state === 'ok') { pw.input.value = ''; await done(r.data.who, r.data.presence); return; }
    if (r.status === 200 && r.data.state === 'code') { pw.input.value = ''; stepCode({ ...r.data, email: address }); return; }
    w.check.again();
    say(msg, r.data.message || BUSY);
    if (r.data.error === 'wrong') { pw.input.select(); pw.input.focus(); }
  });
}

const REASONS = {
  new: 'This browser is new for your login, so we check that it is really you.',
  expired: 'It is time for the email check on this browser again (every 3 days, and after a new password or “Sign out everywhere”).',
  many: 'This is your 6th sign-in today, so we check that it is really you.',
  password: 'Your password was just changed, so this browser confirms it with a code.',
};
function sentText(o) {
  if (o.resumed) return 'Type the 6-digit code from the email we sent you, or ask for a new one.';
  if (o.sent === false && o.wait) return `A code was sent a moment ago: please use the newest code in your email. You can ask for another in ${Math.ceil(o.wait / 60)} minute${o.wait > 60 ? 's' : ''}.`;
  if (o.sent === false) return 'The email with your code could not be sent just now. Please press “Send a new code” in a minute.';
  const to = masked(o.email);
  return `We sent a 6-digit code to ${to || 'your login email'}. It works for 10 minutes.`;
}

function codeBoxes(onFull) {
  const boxes = Array.from({ length: 6 }, (_, i) => h('input', {
    class: 'code-box', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: i === 0 ? 'one-time-code' : 'off',
    'aria-label': `Digit ${i + 1} of 6`, spellcheck: 'false',
  }));
  const code = () => boxes.map((b) => b.value).join('');
  const fill = (from, digits) => {
    let i = from;
    for (const ch of digits) { if (i > 5) break; boxes[i].value = ch; i++; }
    const next = boxes.find((b) => !b.value);
    (next || boxes[5]).focus();
    if (/^\d{6}$/.test(code())) onFull(code());
  };
  boxes.forEach((b, i) => {
    b.addEventListener('focus', () => b.select());
    b.addEventListener('input', () => {
      const digits = b.value.replace(/\D/g, '');
      b.value = '';
      if (digits) fill(i, digits.slice(0, 6 - i));
    });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !b.value && i > 0) { e.preventDefault(); boxes[i - 1].value = ''; boxes[i - 1].focus(); }
      else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); boxes[i - 1].focus(); }
      else if (e.key === 'ArrowRight' && i < 5) { e.preventDefault(); boxes[i + 1].focus(); }
    });
    b.addEventListener('paste', (e) => {
      const digits = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
      if (!digits) return;
      e.preventDefault();
      for (const x of boxes) x.value = '';
      fill(0, digits);
    });
  });
  const row = h('div', { class: 'code-row', role: 'group', 'aria-label': 'The 6-digit code' }, boxes);
  return { row, boxes, code, clear() { for (const x of boxes) x.value = ''; boxes[0].focus(); } };
}

function stepCode(o) {
  const msg = message();
  const lead = h('p', { class: 'auth-lead' }, o.send ? 'Sending a code to your login email…' : sentText(o));
  let submitting = false;
  const verify = async (value) => {
    if (submitting) return;
    if (!/^\d{6}$/.test(value)) { say(msg, 'Please type all 6 digits of the code.'); return; }
    submitting = true;
    say(msg, '');
    busy(form, true, 'Checking…');
    const r = await api('auth/code', { code: value });
    busy(form, false);
    submitting = false;
    if (r.status === 200 && r.data.state === 'ok') { await done(r.data.who, r.data.presence); return; }
    if (r.status === 401) { stepSignIn('Please sign in again.'); return; }
    say(msg, r.data.message || BUSY);
    boxes.clear();
    if (r.data.error === 'code_dead' || r.data.error === 'code_expired') resend.focus();
  };
  const boxes = codeBoxes(verify);
  const form = h('form', { class: 'auth-form', novalidate: true },
    boxes.row,
    h('p', { class: 'auth-trust' }, `This browser will be trusted until ${dayName(2)} night. On ${dayName(3)} the website will ask for a new code.`),
    msg,
    h('button', { type: 'submit', class: 'btn btn-primary auth-go', 'data-go': true }, 'Verify'));
  form.addEventListener('submit', (e) => { e.preventDefault(); verify(boxes.code()); });
  const resend = h('button', { type: 'button', class: 'auth-link' }, 'Send a new code');
  const sendCode = async (first) => {
    resend.disabled = true;
    const r = await api('auth/resend', {});
    resend.disabled = false;
    if (r.status === 200 && r.data.state === 'ok') { await done(r.data.who, r.data.presence); return; }
    if (r.status === 401) { stepSignIn('Please sign in again.'); return; }
    if (r.status === 200) {
      if (first) lead.textContent = 'We sent a 6-digit code to your login email. It works for 10 minutes.';
      else say(msg, 'A new code is on its way. It works for 10 minutes.', true);
      boxes.clear();
      return;
    }
    if (first) lead.textContent = 'Type the 6-digit code from the newest email we sent you.';
    say(msg, r.data.message || BUSY);
  };
  resend.addEventListener('click', () => sendCode(false));
  show('Check your email',
    lead,
    o.reason && REASONS[o.reason] ? h('p', { class: 'auth-small' }, REASONS[o.reason]) : null,
    form,
    h('div', { class: 'auth-foot' }, h('span', { class: 'auth-small' }, 'Didn’t get it? Check spam.'), resend));
  if (o.send) sendCode(true);
}

function stepForgot(prefill) {
  const email = emailInput(prefill || lastEmail);
  const msg = message();
  const box = h('div', { class: 'auth-check' });
  const form = h('form', { class: 'auth-form', novalidate: true },
    field('Email', email), box, msg,
    h('button', { type: 'submit', class: 'btn btn-primary auth-go', 'data-go': true }, 'Email me a link'));
  const back = () => stepSignIn();
  const w = show('Forgot your password?',
    h('p', { class: 'auth-lead' }, 'Type the email address of your lab login. We will email you a link to choose a new password. The link works once, for 1 hour.'),
    form,
    h('div', { class: 'auth-foot' }, h('button', { type: 'button', class: 'auth-link', onclick: back }, 'Back to sign in')));
  w.check = new Check(box, 'reset');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const address = cleanEmail(email.value);
    if (!looksLikeEmail(address)) { say(msg, 'Please type the email address of your lab login.'); email.focus(); return; }
    lastEmail = address;
    busy(form, true, 'Sending…');
    const token = await w.check.token1();
    if (!token) { busy(form, false); say(msg, checkFailedText(w.check)); w.check.again(); return; }
    const r = await api('auth/reset-request', { email: address, captcha: token });
    busy(form, false);
    if (r.status === 200 && r.data.ok) {
      show('Check your email',
        h('p', { class: 'auth-lead' }, r.data.message || 'If this email belongs to a lab login, a link is on its way.'),
        h('p', { class: 'auth-small' }, 'Didn’t get it? Check spam, or try again in a few minutes.'),
        h('div', { class: 'auth-foot' }, h('button', { type: 'button', class: 'auth-link', onclick: back }, 'Back to sign in')));
      return;
    }
    w.check.again();
    say(msg, r.data.message || BUSY);
  });
}

async function done(who, presence) {
  const w = win;
  const after = w && w.onDone;
  let me = who;
  if (!me || !me.initials) {
    const r = await api('me');
    me = r.status === 200 && r.data.who ? r.data.who : { initials: lastEmail.slice(0, 1).toUpperCase(), name: '' };
    presence = r.status === 200 ? r.data.presence : null;
  }
  await showWho(me);
  ctx.setStatus?.(presence); // the status switch in the top bar shows it at once
  // "Log in" fades out as the avatar takes its place: the window shrinks into the avatar, and the keyboard lands there
  if (w && w.opener && ctx.slot.contains(w.opener)) w.opener = ctx.slot.querySelector('.who-btn') || w.opener;
  await closeWindow();
  ctx.toast(me.name ? `Signed in as ${me.name}` : 'Signed in');
  if (after) after(me);
}

// ---- pages of their own: Profile and the two password pages ------------------------------------------------------------

async function page(kind) {
  await cssReady;
  if (kind === 'profile') return profilePage();
  if (kind === 'welcome' || kind === 'reset') return passwordPage(kind);
  return undefined;
}

const $ = (s) => document.querySelector(s);
const tile = (title, ...kids) => h('section', { class: 'acct-tile' }, h('h2', { class: 'acct-tile-title' }, title), ...kids);
const p = (text, cls) => h('p', { class: cls || null }, text);
const button = (label, onclick, cls = 'btn btn-ghost btn-sm') => h('button', { type: 'button', class: cls, onclick }, label);
const from = (e) => (e && e.currentTarget) || null;
const ROLE = { master: 'Master', submaster: 'Submaster', phd: 'PhD' };

async function profilePage() {
  const body = $('[data-acct-body]');
  const title = $('[data-acct-title]');
  const sub = $('[data-acct-sub]');
  const put = (...kids) => refill(body, kids);
  title.textContent = 'Your profile';
  sub.textContent = '';
  const me = await api('me');
  if (me.status === 401) {
    ctx.setWho(null);
    put(tile('Sign in', p('Sign in to see your profile and your account settings.'),
      h('div', { class: 'acct-actions' }, button('Log in', (e) => signIn({ from: from(e), onDone: () => profilePage() }), 'btn btn-primary'))));
    return;
  }
  if (me.status === 200 && me.data.state === 'code') {
    put(tile('Confirm it is you', p('It is time for the email check on this browser. We will email you a 6-digit code.'),
      h('div', { class: 'acct-actions' }, button('Email me a code', (e) => signIn({ from: from(e), step: 'code', send: true, onDone: () => profilePage() }), 'btn btn-primary'))));
    return;
  }
  if (me.status !== 200 || me.data.state !== 'ok' || !me.data.who) {
    put(tile('Not available just now', p(me.data.message || BUSY), h('div', { class: 'acct-actions' }, button('Try again', () => profilePage()))));
    return;
  }
  const who = me.data.who;
  showWho(who);
  title.textContent = who.name ? `Welcome back, ${who.name}` : 'Welcome back';
  sub.textContent = [ROLE[who.role] || '', me.data.untilText ? `this browser is trusted until ${me.data.untilText}` : ''].filter(Boolean).join(' · ');
  const dash = await api('dashboard');
  if (dash.status === 401) { profilePage(); return; }
  if (dash.status !== 200) {
    put(tile('Not available just now', p(dash.data.message || BUSY), h('div', { class: 'acct-actions' }, button('Try again', () => profilePage()))));
    return;
  }
  const alerted = !!(dash.data.alerts && dash.data.alerts.publishFailed);
  put(h('div', { class: 'acct-grid' }, dash.data.presence ? statusTile(dash.data.presence, who.role) : null,
    editTile(who), changesTile(dash.data.changes, alerted), accountTile((dash.data.account || {}).browsers || [])));
  ctx.setStatus?.(dash.data.presence); // fills in the big switch below as well as the one in the top bar
  // opening this page has shown the failed publish: the red dot goes (NOTE-4; the same as in account-edit.js)
  document.documentElement.classList.remove('who-alert');
  $('.who-btn')?.setAttribute('aria-label', 'Your profile');
}

/** "My profile" or, for the Master, "PI page" (build context D5): where editing starts, besides the pencils. */
function editTile(who) {
  const pi = who.role === 'master';
  const target = pi ? { pi: true } : { member: 'me' };
  const go = (e) => {
    const el = from(e);
    if (!ctx.edit) return;
    ctx.edit(target, { from: el }).catch(() => ctx.toast('Editing could not start. Please check your connection and try again.'));
  };
  const others = who.role === 'master' || who.role === 'submaster';
  return tile(pi ? 'PI page' : 'My profile',
    p(pi ? 'Change the PI page: the details, the biography, the lists and the photo.' : 'Change what your card and profile say, and your photo.'),
    others ? p('Every member\'s card on the People page has a pencil too.', 'acct-small') : null,
    p('Changes wait in a tray at the bottom of the screen until you press "Publish changes". The website shows them about 2 minutes later.', 'acct-small'),
    h('div', { class: 'acct-actions' },
      button(pi ? 'Edit the PI page' : 'Edit my profile', go, 'btn btn-primary btn-sm'),
      h('a', { class: 'btn btn-ghost btn-sm', href: new URL(pi ? 'pi/' : 'people/', ctx.base).pathname }, pi ? 'Open the PI page' : 'Open the People page')));
}

/** "Recent changes" (PUB-2, NOTE-4): what was published from the website, newest first; the Master and the Submaster
 *  see everyone's, a PhD their own. */
const CHANGE_STATUS = { committing: 'Saving', building: 'Publishing', live: 'Live', failed: 'Not published' };
const CHANGE_WHY = {
  changed: 'Someone changed it on GitHub first.',
  refused: 'GitHub did not accept it. The owner has to allow the website\'s GitHub App.',
  busy: 'Others were publishing at the same time.',
  github: 'GitHub could not be reached.',
  stopped: 'It stopped before it finished.',
  failed: 'Something went wrong.',
};
function changeTime(iso) {
  const t = new Date(iso);
  if (isNaN(t)) return '';
  const IST = { timeZone: 'Asia/Kolkata' };
  return t.toLocaleString('en-GB', { ...IST, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    + (new Date().getTimezoneOffset() === -330 ? '' : ' IST');
}
function changeItem(c, highlight) {
  const status = Object.hasOwn(CHANGE_STATUS, c.status) ? c.status : 'failed';
  const chip = h('span', { class: 'chg-status', 'data-status': status }, CHANGE_STATUS[status]);
  const why = status === 'failed' ? CHANGE_WHY[c.error] || CHANGE_WHY.failed : '';
  const li = h('li', { class: `acct-li${highlight ? ' chg-new' : ''}` },
    h('div', { class: 'acct-li-main' }, h('div', {}, String(c.summary || 'A change')),
      h('span', { class: 'acct-small' }, [changeTime(c.at), why].filter(Boolean).join(' \u00B7 '))),
    chip);
  return { li, chip, status, id: typeof c.id === 'string' ? c.id : '' };
}
function changesTile(changes, alerted) {
  const items = changes && Array.isArray(changes.items) ? changes.items : [];
  const list = h('ul', { class: 'acct-list' });
  const msg = message();
  let last = '';
  let marked = !alerted;
  const add = (batch) => {
    const shown = [];
    for (const c of batch) {
      if (!c || typeof c !== 'object') continue;
      const highlight = !marked && c.status === 'failed';
      if (highlight) marked = true;
      const it = changeItem(c, highlight);
      list.append(it.li);
      shown.push(it);
      if (typeof c.at === 'string') last = c.at;
    }
    return shown;
  };
  const first = add(items);
  const more = button('Show more', async (e) => {
    const b = from(e);
    b.disabled = true;
    const r = await api(`changes?before=${encodeURIComponent(last)}`);
    b.disabled = false;
    if (r.status === 401) { ctx.setWho(null); profilePage(); return; }
    if (r.status !== 200 || !Array.isArray(r.data.items)) { say(msg, r.data.message || BUSY); return; }
    say(msg, '');
    add(r.data.items);
    if (!r.data.more) b.remove();
  });
  // a change still publishing: asked once whether the website shows it yet (the chip after publishing may be gone)
  for (const it of first.filter((x) => x.status === 'building' && x.id).slice(0, 3)) {
    api(`publish/${it.id}`).then((r) => {
      if (r.status === 200 && r.data.job && r.data.job.status === 'live') { it.chip.dataset.status = 'live'; it.chip.textContent = CHANGE_STATUS.live; }
    });
  }
  return tile('Recent changes',
    items.length ? list : p('Nothing has been published from the website yet.', 'acct-muted'),
    items.length && changes.more && last ? h('div', { class: 'acct-actions' }, more) : null,
    msg);
}

/** "My status" (build context D4, PRES-1, PRES-4): the big switch (app.js handles every [data-status] button) and
 *  whether the website shows it at all. */
function statusTile(presence, role) {
  const msg = message();
  const show = h('input', { type: 'checkbox', class: 'acct-check-box', checked: presence.show !== false });
  show.addEventListener('change', async () => {
    const want = show.checked;
    show.disabled = true;
    const r = await api('presence', { show: want }, 'PATCH');
    show.disabled = false;
    if (r.status === 200 && r.data.presence) {
      say(msg, '');
      ctx.setStatus?.(r.data.presence);
      ctx.toast(want ? 'Your status now shows on the website' : 'Your status is now hidden from the website');
      return;
    }
    show.checked = !want;
    if (r.status === 401) { ctx.setWho(null); profilePage(); return; }
    say(msg, r.data.message || BUSY);
  });
  const out = role === 'master' ? 'Not in office' : 'Not in the lab';
  return tile('My status',
    h('button', { type: 'button', class: 'acct-status', 'data-status': true },
      h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', { 'data-status-text': true }, 'My status')),
    p(`Tap to switch. At 7 pm India time it goes back to "${out}" by itself.`, 'acct-small'),
    h('label', { class: 'acct-check' }, show, h('span', {}, 'Show my status on the website')),
    p('When this is off, no dot shows anywhere on the website. You still see your own status here and in the top bar.', 'acct-small'),
    msg);
}

function accountTile(browsers) {
  const msg = message();
  const list = h('ul', { class: 'acct-list' });
  for (const b of browsers) {
    const actions = h('span', { class: 'acct-li-actions' });
    const forget = button('Forget', () => {
      queueMicrotask(() => actions.querySelector('button:last-of-type')?.focus()); // the safe choice
      actions.replaceChildren(
        h('span', { class: 'acct-confirm' }, b.current ? 'Forget this browser? It will ask for a new code.' : 'Forget it?'),
        button('Forget', async (e) => {
          e.currentTarget.disabled = true;
          const r = await api('auth/forget-browser', { id: b.id });
          if (r.status === 200 && r.data.ok) { ctx.toast('Browser forgotten'); profilePage(); return; }
          say(msg, r.data.message || BUSY);
          actions.replaceChildren(forget);
          forget.focus();
        }, 'btn btn-ghost btn-sm acct-danger'),
        button('Keep', () => { actions.replaceChildren(forget); forget.focus(); }));
    });
    actions.append(forget);
    list.append(h('li', { class: 'acct-li' },
      h('span', { class: 'acct-li-main' }, h('b', {}, b.label || 'A browser'), h('span', { class: 'acct-muted' }, b.untilText ? ` · trusted until ${b.untilText}` : '')),
      b.current ? h('span', { class: 'acct-chip' }, 'This browser') : null,
      actions));
  }
  if (!browsers.length) list.append(h('li', { class: 'acct-li acct-muted' }, 'No trusted browsers right now.'));
  const panel = h('div', { class: 'acct-panel', hidden: true });
  const actions = h('div', { class: 'acct-actions' });
  const changeBtn = button('Change password', () => { actions.hidden = true; changePassword(panel, () => { panel.hidden = true; actions.hidden = false; changeBtn.focus(); }); });
  const outBtn = button('Sign out', async (e) => {
    e.currentTarget.disabled = true;
    await api('auth/sign-out', {});
    ctx.setWho(null);
    ctx.toast('Signed out');
    profilePage();
  });
  const everywhereBtn = button('Sign out everywhere', () => {
    queueMicrotask(() => actions.querySelector('button:last-of-type')?.focus()); // the safe choice
    actions.replaceChildren(
      p('Sign out on every browser, this one too? Each one will need your password and a new email code.', 'acct-confirm'),
      button('Sign out everywhere', async (e) => {
        e.currentTarget.disabled = true;
        const r = await api('auth/sign-out-everywhere', {});
        if (r.status === 200 && r.data.ok) { ctx.setWho(null); ctx.toast('Signed out on every browser'); profilePage(); return; }
        say(msg, r.data.message || BUSY);
        actions.replaceChildren(changeBtn, outBtn, everywhereBtn);
        everywhereBtn.focus();
      }, 'btn btn-ghost btn-sm acct-danger'),
      button('Cancel', () => { actions.replaceChildren(changeBtn, outBtn, everywhereBtn); everywhereBtn.focus(); }));
  });
  actions.append(changeBtn, outBtn, everywhereBtn);
  return h('section', { class: 'acct-tile', id: 'account' },
    h('h2', { class: 'acct-tile-title' }, 'Account & security'),
    h('h3', { class: 'acct-h3' }, 'Trusted browsers'),
    list,
    p('A trusted browser signs in with your password alone until the night shown. After that, or once forgotten, it asks for an email code again.', 'acct-small'),
    actions, panel, msg);
}

/** New password + repeat, with the rules and a strength meter (shared by the Profile page and the password pages). */
async function newPasswordFields() {
  const rules = await import('./account-passwords.js');
  const pw = passwordInput('new-password');
  const again = passwordInput('new-password');
  const bars = h('span', { class: 'pw-meter', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));
  const word = h('span', { class: 'pw-word' });
  const ruleItems = [
    ['12 characters or more', (v) => [...v].length >= rules.MIN_LENGTH],
    ['Letters (a to z) and digits (0 to 9)', (v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v)],
    ['Not a well-known password', (v) => v.length > 0 && !/well-known/.test(rules.passwordProblem(v))],
  ].map(([label, test]) => ({ li: h('li', {}, label), test }));
  const problem = h('p', { class: 'pw-problem', 'aria-live': 'polite' });
  const update = () => {
    const v = pw.input.value;
    for (const r of ruleItems) r.li.classList.toggle('is-ok', r.test(v));
    const level = v ? rules.passwordStrength(v) : 0;
    bars.dataset.level = String(level);
    word.textContent = !v ? '' : ['Not allowed yet', '', 'Okay', 'Good', 'Strong'][level];
    problem.textContent = v && [...v].length >= rules.MIN_LENGTH ? rules.passwordProblem(v) : '';
  };
  pw.input.addEventListener('input', update);
  update();
  const el = h('div', { class: 'pw-fields' },
    field('New password', pw.input, pw.show),
    h('div', { class: 'pw-strength' }, bars, word),
    h('ul', { class: 'pw-rules' }, ruleItems.map((r) => r.li)),
    problem,
    field('Type the new password again', again.input, again.show));
  return {
    el, input: pw.input,
    value: () => pw.input.value,
    /** what is wrong, or '' */
    check() {
      const bad = rules.passwordProblem(pw.input.value);
      if (bad) return bad;
      if (again.input.value !== pw.input.value) return 'The two new passwords are not the same.';
      return '';
    },
    clear() { pw.input.value = ''; again.input.value = ''; update(); },
  };
}

async function changePassword(panel, closePanel) {
  const current = passwordInput('current-password');
  const fresh = await newPasswordFields();
  const msg = message();
  const box = h('div', { class: 'auth-check' });
  const form = h('form', { class: 'auth-form', novalidate: true },
    field('Current password', current.input, current.show),
    fresh.el, box, msg,
    h('div', { class: 'acct-actions' },
      h('button', { type: 'submit', class: 'btn btn-primary btn-sm', 'data-go': true }, 'Change password'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { check.remove(); panel.replaceChildren(); closePanel(); } }, 'Cancel')));
  panel.replaceChildren(h('h3', { class: 'acct-h3' }, 'Change password'),
    p('Every other browser is signed out, and this one confirms the change with an email code.', 'acct-small'), form);
  panel.hidden = false;
  current.input.focus();
  const check = new Check(box, 'password');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!current.input.value) { say(msg, 'Please type your current password.'); current.input.focus(); return; }
    const bad = fresh.check();
    if (bad) { say(msg, bad); fresh.input.focus(); return; }
    if (fresh.value() === current.input.value) { say(msg, 'The new password must be different from the old one.'); return; }
    busy(form, true, 'Changing…');
    const token = await check.token1();
    if (!token) { busy(form, false); say(msg, checkFailedText(check)); check.again(); return; }
    const r = await api('auth/password', { password: current.input.value, new_password: fresh.value(), captcha: token });
    busy(form, false);
    if (r.status === 200 && r.data.state === 'code') {
      current.input.value = '';
      fresh.clear();
      check.remove();
      signIn({ step: 'code', ...r.data, onDone: () => { ctx.toast('Password changed'); profilePage(); } });
      profilePage();
      return;
    }
    if (r.status === 401 && r.data.error === 'signed_out') { profilePage(); return; }
    check.again();
    say(msg, r.data.message || BUSY);
  });
}

async function passwordPage(kind) {
  const body = $('[data-acct-body]');
  const put = (...kids) => refill(body, kids);
  // the link's one-time key is read once and leaves the address bar at once (it is never sent to the server as part of
  // an address, and does not stay in the history)
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('token_hash') || '';
  const type = params.get('type') || '';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const want = kind === 'welcome' ? 'invite' : 'recovery';
  const forgot = (e) => signIn({ from: from(e), fresh: true }).then(() => stepForgot());
  const askAgain = kind === 'welcome'
    ? p(`Please ask ${ctx.pi} to send you a new invitation.`)
    : h('div', { class: 'acct-actions' }, button('Ask for a new link', forgot, 'btn btn-primary btn-sm'));
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(token) || type !== want) {
    put(tile('This link is not complete', p('Please open the link from the email again (the whole link). If it still does not work, the link may have expired.'), askAgain));
    return;
  }
  const fresh = await newPasswordFields();
  const msg = message();
  const form = h('form', { class: 'auth-form', novalidate: true }, fresh.el, msg,
    h('button', { type: 'submit', class: 'btn btn-primary', 'data-go': true }, kind === 'welcome' ? 'Set my password' : 'Save the new password'));
  put(tile(kind === 'welcome' ? 'Choose your password' : 'Choose a new password',
    p('A few unrelated words with a number, like a short odd sentence, are easy to remember and hard to guess.', 'acct-small'), form));
  fresh.input.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bad = fresh.check();
    if (bad) { say(msg, bad); fresh.input.focus(); return; }
    busy(form, true, 'Saving…');
    const r = await api('auth/set-password', { token_hash: token, type, password: fresh.value() });
    busy(form, false);
    if (r.status === 200 && r.data.ok) {
      fresh.clear();
      ctx.setWho(null);
      put(tile(kind === 'welcome' ? 'Your password is set' : 'Your password is changed',
        p(kind === 'welcome'
          ? 'Sign in with your email address and the new password. The first time, we also email you a 6-digit code.'
          : 'Every browser now needs the new password and an email code. Sign in with your email address and the new password.'),
        h('div', { class: 'acct-actions' }, button('Sign in', (e) => signIn({ from: from(e), fresh: true, onDone: () => { location.href = new URL('profile/', ctx.base).href; } }), 'btn btn-primary'))));
      return;
    }
    if (r.data.error === 'link') { put(tile('This link has expired', p(r.data.message), askAgain)); return; }
    say(msg, r.data.message || BUSY);
  });
}
