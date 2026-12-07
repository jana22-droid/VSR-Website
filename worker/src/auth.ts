// Signing in through the gatekeeper (build context C4, C5, D1 and D12): the fixed list of /api/ endpoints the
// browser may call, and nothing else. The browser never sees a Supabase token: they travel only in the sealed,
// HttpOnly session cookie (session.ts). Supabase Auth checks passwords (and, with captcha switched on, the bot check
// token); the second-factor and account server functions decide about email codes and trusted browsers; the
// database's own rules (Row Level Security, session_ok) decide what a signed-in user may see.
import { BadInput, is, pick, randomId, readJson, trustedUntilText } from '../../supabase/functions/_shared/core.ts';
import { BadToken, type Claims } from '../../supabase/functions/_shared/jwt.ts';
import { passwordProblem } from '../../src/js/account-passwords.js';
import { browserLabel, placeOf } from './browser.ts';
import { json } from './http.ts';
import { buildCommitOf, PUBLISH_JOB, publishRoutes } from './publish.ts';
import {
  clearSessionCookie, cookiesOf, deviceCookie, deviceHash, deviceOf, expired, SESSION_COOKIE, type Session,
  sessionCookie, STEP_UP, touch, unseal, validSessionKey,
} from './session.ts';
import { type Answer, supabase, type Supabase } from './supabase.ts';

/** Cloudflare's rate limiting binding (wrangler.jsonc, "ratelimits"). */
export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface AuthEnv {
  SESSION_KEY?: string; // secret: 32 random bytes, base64 (seals the session cookie)
  GATEWAY_SECRET?: string; // secret: shared with the server functions
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  MAINTENANCE?: string; // "on": signing in is paused (the owner's emergency switch)
  MAINTENANCE_MESSAGE?: string;
  AUTH_LIMIT?: RateLimit; // sign-in, code, password and reset requests per network address
  API_LIMIT?: RateLimit; // everything else per network address
  ASSETS?: { fetch(request: Request): Promise<Response> }; // the website's files (the build's commit, publish.ts)
}

export interface AuthDeps {
  fetch?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** after a status switch: the public status dots forget their kept answer (presence.ts, index.ts) */
  afterSwitch?: (request: Request) => Promise<void>;
}

const WRONG = 'Email or password is not right.';
const SIGNED_OUT = 'Please sign in again.';
const UNAVAILABLE = 'Signing in is not available right now. Please try again in a few minutes.';
const CAPTCHA = 'The robot check did not work. Please try again.';
const RESET_SENT = 'If this email belongs to a lab login, a link to set a new password is on its way. It works for 1 hour.';
const LOCAL_SUPABASE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/;
const HOSTED_SUPABASE = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/;

/** What is missing before the endpoints may run; until then they refuse everything (fails closed). */
export function missingAuthSettings(env: AuthEnv): string[] {
  const missing: string[] = [];
  if (!validSessionKey(env.SESSION_KEY)) missing.push('SESSION_KEY (32 random bytes, base64)');
  if (!env.GATEWAY_SECRET || env.GATEWAY_SECRET.length < 32) missing.push('GATEWAY_SECRET (at least 32 characters)');
  if (!HOSTED_SUPABASE.test(env.SUPABASE_URL || '') && !LOCAL_SUPABASE.test(env.SUPABASE_URL || '')) missing.push('SUPABASE_URL');
  if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(env.SUPABASE_PUBLISHABLE_KEY || '')) missing.push('SUPABASE_PUBLISHABLE_KEY');
  return missing;
}

class Unavailable extends Error {}

interface Ctx {
  env: Required<Pick<AuthEnv, 'SESSION_KEY' | 'GATEWAY_SECRET' | 'SUPABASE_URL' | 'SUPABASE_PUBLISHABLE_KEY'>> & AuthEnv;
  request: Request;
  rid: string;
  now: number;
  sb: Supabase;
  cookies: Record<string, string>;
  setCookies: string[];
  ip: string;
  browser: string;
  place: string;
  afterSwitch?: AuthDeps['afterSwitch'];
}

type Json = Record<string, unknown>;

// ---- answers -------------------------------------------------------------------------------------------------------

function reply(ctx: Ctx, body: Json, status = 200): Response {
  const res = json(body, status, { 'X-Request-Id': ctx.rid });
  for (const c of ctx.setCookies) res.headers.append('Set-Cookie', c);
  return res;
}

function fail(ctx: Ctx, status: number, error: string, message: string, extra: Json = {}): Response {
  return reply(ctx, { error, message, request_id: ctx.rid, ...extra }, status);
}

const minutes = (seconds: number) => {
  const m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? '1 minute' : `${m} minutes`;
};

/** Why an attempt may not start now: the pause after failed sign-ins, too many tries, or maintenance (SES-6). */
function notNow(ctx: Ctx, data: Json): Response {
  if (data.reason === 'maintenance') {
    const text = typeof data.message === 'string' && data.message ? ` ${data.message.slice(0, 200)}` : '';
    return fail(ctx, 503, 'maintenance', `Signing in is paused for maintenance.${text}`);
  }
  const wait = Number.isFinite(data.wait) ? Math.max(1, Number(data.wait)) : 900;
  return fail(ctx, 429, 'wait', `Too many tries. Please wait ${minutes(wait)}, then try again.`, { wait });
}

function signedOut(ctx: Ctx): Response {
  return fail(ctx, 401, 'signed_out', SIGNED_OUT);
}

const isCaptchaRefusal = (a: Answer) =>
  a.data.error_code === 'captcha_failed' || /captcha/i.test(String(a.data.msg ?? a.data.error_description ?? ''));

/** The user's own status as the switch shows it (PRES-1): "in" or "out", since when, and "show on website". */
function presenceOf(p: unknown): Json | null {
  if (!p || typeof p !== 'object') return null;
  const { status, since, show } = p as Json;
  if ((status !== 'in' && status !== 'out') || typeof since !== 'string' || typeof show !== 'boolean') return null;
  return { status, since, show };
}

/** What a user's own data looks like to the page: name, initials, role, the trust's end in words, the own status. */
function who(me: Json): Json {
  const until = typeof me.until === 'string' ? me.until : '';
  return {
    who: { name: me.name ?? '', initials: me.initials ?? '', role: me.role ?? '', member: me.member ?? null },
    until, untilText: until ? trustedUntilText(until) : '', presence: presenceOf(me.presence), alerts: alertsOf(me.alerts),
  };
}

/** Things the person must look at (NOTE-4): a failed publish. */
function alertsOf(a: unknown): Json {
  return { publishFailed: !!a && typeof a === 'object' && (a as Json).publish_failed === true };
}

/** What happened to "send a code", in the page's terms ("problem" after a sign-in, "reason" after "send"). */
function sentInfo(data: Json): Json {
  if (data.sent === true) return { sent: true };
  const why = 'problem' in data ? data.problem : data.reason;
  if (why === 'wait') return { sent: false, wait: Number(data.wait) || 60 };
  return { sent: false, problem: 'mail' };
}

// ---- the session ---------------------------------------------------------------------------------------------------

function newSession(at: string, rt: string, claims: Claims, email: string, now: number): Session {
  return { v: 1, at, rt, uid: claims.sub, sid: claims.session_id, em: email, iat: now, seen: now, su: 0 };
}

async function freshTokens(ctx: Ctx, s: Session): Promise<{ at: string; rt: string } | null> {
  const r = await ctx.sb.auth('token?grant_type=refresh_token', { refresh_token: s.rt });
  if (r.status === 200 && typeof r.data.access_token === 'string' && typeof r.data.refresh_token === 'string') {
    return { at: r.data.access_token, rt: r.data.refresh_token };
  }
  if (r.status === 429 || r.status >= 500) throw new Unavailable(`refresh answered ${r.status}`);
  return null; // revoked, reused or expired: the sign-in has ended
}

/** Ends a sign-in in Supabase as well as here (best effort) and clears the cookie. */
async function endSession(ctx: Ctx, s: Session, clear = true): Promise<void> {
  let token = '';
  try {
    await ctx.sb.verify(s.at);
    token = s.at;
  } catch {
    try {
      token = (await freshTokens(ctx, s))?.at ?? '';
    } catch {
      token = '';
    }
  }
  if (token) await ctx.sb.logout(token, 'local');
  if (clear) ctx.setCookies.push(clearSessionCookie());
}

type Current = { kind: 'none' } | { kind: 'gone' } | { kind: 'ok'; s: Session; claims: Claims };

/**
 * The session of this request, with fresh tokens: the cookie is opened, its age checked (SES-3), the access token's
 * signature checked with Supabase's public key, and the token renewed when it has less than a minute left.
 */
async function current(ctx: Ctx): Promise<Current> {
  const raw = ctx.cookies[SESSION_COOKIE];
  if (!raw) return { kind: 'none' };
  const s = await unseal(raw, ctx.env.SESSION_KEY);
  if (!s) {
    ctx.setCookies.push(clearSessionCookie());
    return { kind: 'gone' };
  }
  if (expired(s, ctx.now)) {
    await endSession(ctx, s);
    return { kind: 'gone' };
  }
  let changed = false;
  let claims: Claims | null = null;
  try {
    claims = await ctx.sb.verify(s.at);
    if (claims.exp * 1000 - ctx.now < 60_000) claims = null;
  } catch (e) {
    if (!(e instanceof BadToken)) throw e;
  }
  if (!claims) {
    const t = await freshTokens(ctx, s);
    if (!t) {
      ctx.setCookies.push(clearSessionCookie());
      return { kind: 'gone' };
    }
    s.at = t.at;
    s.rt = t.rt;
    try {
      claims = await ctx.sb.verify(s.at);
    } catch (e) {
      if (!(e instanceof BadToken)) throw e;
      ctx.setCookies.push(clearSessionCookie());
      return { kind: 'gone' };
    }
    changed = true;
  }
  if (claims.sub !== s.uid || claims.session_id !== s.sid) {
    ctx.setCookies.push(clearSessionCookie());
    return { kind: 'gone' };
  }
  if (touch(s, ctx.now)) changed = true;
  if (changed) ctx.setCookies.push(await sessionCookie(s, ctx.env.SESSION_KEY, ctx.now));
  return { kind: 'ok', s, claims };
}

/** This browser's id (a new one gets its cookie) and the hash the database knows it by. */
async function device(ctx: Ctx, renew = false): Promise<string> {
  const d = deviceOf(ctx.cookies);
  if (d.fresh || renew) ctx.setCookies.push(deviceCookie(d.id));
  if (d.fresh) ctx.cookies = { ...ctx.cookies, '__Host-vsr_d': d.id };
  return deviceHash(d.id);
}

async function body(ctx: Ctx): Promise<Json> {
  const b = await readJson(ctx.request, 8192);
  if (b && typeof b === 'object' && !Array.isArray(b) && typeof (b as Json).email === 'string') {
    (b as Json).email = ((b as Json).email as string).trim().toLowerCase();
  }
  return b as Json;
}

const captcha = (v: unknown) => typeof v === 'string' && v.length >= 1 && v.length <= 4096 && !/[\s]/.test(v);
const where = (ctx: Ctx) => ({ browser: ctx.browser, ...(ctx.place ? { place: ctx.place } : {}) });

/** The user's own view of their session (the database's me()), or null when it cannot be read just now. */
async function me(ctx: Ctx, token: string): Promise<Json | null> {
  const r = await ctx.sb.rpc('me', {}, token);
  if (r.status === 200) return r.data;
  if (r.status === 401) return { state: 'gone' };
  return null;
}

/**
 * The password alone is not enough for the account's own settings (TFA-4): the step-up and a new password need a
 * session that has passed the email check. Null when it has; otherwise the answer to give.
 */
async function needsCode(ctx: Ctx, s: Session): Promise<Response | null> {
  const m = await me(ctx, s.at);
  if (!m) throw new Unavailable('me unavailable');
  if (m.state === 'gone') {
    await endSession(ctx, s);
    return signedOut(ctx);
  }
  return m.state === 'ok' ? null : fail(ctx, 403, 'code_needed', 'Please confirm the email code first.');
}

/**
 * Checks a password with Supabase Auth, inside the limits (SES-6): first the attempt is opened (pause, network
 * address and maintenance checks), then Supabase Auth checks the password and the bot check token, then the attempt
 * is closed as a failure (wrong password) or as refused by the bot check. A correct password gives new tokens.
 */
async function tryPassword(ctx: Ctx, kind: 'sign_in' | 'step_up', email: string, password: string, captchaToken: string,
  wrong: string): Promise<Response | { attempt: number; at: string; rt: string; claims: Claims }> {
  const begin = await ctx.sb.fn('second-factor', { action: 'begin', kind, email, ip: ctx.ip });
  if (begin.status !== 200) throw new Unavailable(`begin answered ${begin.status}`);
  if (begin.data.ok !== true) return notNow(ctx, begin.data);
  const attempt = Number(begin.data.attempt);
  let r: Answer;
  try {
    r = await ctx.sb.auth('token?grant_type=password', {
      email, password, gotrue_meta_security: { captcha_token: captchaToken },
    });
  } catch (e) {
    // Supabase could not be reached: no password was checked, so this try never counts as a wrong password
    await ctx.sb.fn('second-factor', { action: 'refused', attempt }).catch(() => null);
    throw new Unavailable(`password check failed: ${(e as Error).message}`);
  }
  if (r.status === 200 && typeof r.data.access_token === 'string' && typeof r.data.refresh_token === 'string') {
    try {
      return { attempt, at: r.data.access_token, rt: r.data.refresh_token, claims: await ctx.sb.verify(r.data.access_token) };
    } catch (e) {
      await ctx.sb.logout(r.data.access_token);
      await ctx.sb.fn('second-factor', { action: 'refused', attempt });
      throw new Unavailable(`token from Supabase Auth refused: ${(e as Error).message}`);
    }
  }
  if (isCaptchaRefusal(r)) {
    await ctx.sb.fn('second-factor', { action: 'refused', attempt });
    return fail(ctx, 400, 'captcha', CAPTCHA);
  }
  if ([400, 401, 403, 422].includes(r.status)) {
    // a wrong password, an unknown address and an ended login all look the same from outside (AUTH-4)
    const f = await ctx.sb.fn('second-factor', { action: 'failed', attempt, email, ...where(ctx) });
    const paused = f.status === 200 && f.data.locked === true;
    return fail(ctx, 401, 'wrong', paused ? `${wrong} Signing in is now paused for 15 minutes.` : wrong);
  }
  await ctx.sb.fn('second-factor', { action: 'refused', attempt });
  if (r.status === 429) return fail(ctx, 429, 'wait', 'Too many sign-ins right now. Please wait a minute, then try again.', { wait: 60 });
  throw new Unavailable(`password check answered ${r.status}`);
}

// ---- the endpoints -------------------------------------------------------------------------------------------------

async function signIn(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), { email: is.email, password: is.password, captcha });
  const t = await tryPassword(ctx, 'sign_in', b.email as string, b.password as string, b.captcha as string, WRONG);
  if (t instanceof Response) return t;
  const hash = await device(ctx);
  const after = await ctx.sb.fn('second-factor', { action: 'signed-in', attempt: t.attempt, device: hash, ...where(ctx) }, t.at);
  if (after.status !== 200) {
    await ctx.sb.logout(t.at);
    throw new Unavailable(`signed-in answered ${after.status}`);
  }
  if (after.data.state === 'gone') {
    // an ended login: signed out again at once, and the same answer as a wrong password (AUTH-4)
    await ctx.sb.logout(t.at);
    return fail(ctx, 401, 'wrong', WRONG);
  }
  // a session this browser had before (another login, or an old one) ends now
  const old = await unseal(ctx.cookies[SESSION_COOKIE], ctx.env.SESSION_KEY);
  if (old && old.sid !== t.claims.session_id) await endSession(ctx, old, false);
  const s = newSession(t.at, t.rt, t.claims, b.email as string, ctx.now);
  ctx.setCookies.push(await sessionCookie(s, ctx.env.SESSION_KEY, ctx.now));
  if (after.data.state === 'ok') {
    const m = await me(ctx, t.at);
    return reply(ctx, { state: 'ok', ...(m && m.state === 'ok' ? who(m) : {}) });
  }
  return reply(ctx, { state: 'code', reason: after.data.reason, ...sentInfo(after.data) });
}

async function code(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), { code: is.code });
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const hash = await device(ctx, true);
  const r = await ctx.sb.fn('second-factor', { action: 'verify', code: b.code, device: hash, browser: ctx.browser }, cur.s.at);
  if (r.status === 401) return signedOut(ctx);
  if (r.status !== 200) throw new Unavailable(`verify answered ${r.status}`);
  if (r.data.ok === true) {
    const m = await me(ctx, cur.s.at);
    return reply(ctx, { state: 'ok', ...(m && m.state === 'ok' ? who(m) : { until: r.data.until, untilText: trustedUntilText(String(r.data.until)) }) });
  }
  switch (r.data.reason) {
    case 'wrong': {
      const left = Number(r.data.left);
      return fail(ctx, 400, 'wrong_code', left > 0 ? `That code is not right. ${left === 1 ? '1 try' : `${left} tries`} left.`
        : 'That code is not right. Please ask for a new code.', { left: Number.isFinite(left) ? left : 0 });
    }
    case 'dead':
      return fail(ctx, 400, 'code_dead', 'Too many wrong tries. Please ask for a new code.');
    case 'gone':
      await endSession(ctx, cur.s);
      return signedOut(ctx);
    default:
      return fail(ctx, 400, 'code_expired', 'This code has expired. Please ask for a new code.');
  }
}

async function resend(ctx: Ctx): Promise<Response> {
  pick<Json>(await body(ctx), {});
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const r = await ctx.sb.fn('second-factor', { action: 'send', device: await device(ctx), ...where(ctx) }, cur.s.at);
  if (r.status === 401) return signedOut(ctx);
  if (r.status !== 200) throw new Unavailable(`send answered ${r.status}`);
  if (r.data.reason === 'gone') {
    await endSession(ctx, cur.s);
    return signedOut(ctx);
  }
  if (r.data.reason === 'verified') {
    const m = await me(ctx, cur.s.at);
    return reply(ctx, { state: 'ok', ...(m && m.state === 'ok' ? who(m) : {}) });
  }
  const info = sentInfo(r.data);
  if (info.wait) return fail(ctx, 429, 'wait', `Please wait ${minutes(Number(info.wait))} before asking for another code.`, info);
  if (info.problem) return fail(ctx, 502, 'mail', 'The email could not be sent. Please try again in a minute.');
  return reply(ctx, { state: 'code', ...info });
}

async function signOut(ctx: Ctx): Promise<Response> {
  pick<Json>(await body(ctx), {});
  const s = await unseal(ctx.cookies[SESSION_COOKIE], ctx.env.SESSION_KEY);
  if (s) await endSession(ctx, s);
  else if (ctx.cookies[SESSION_COOKIE]) ctx.setCookies.push(clearSessionCookie());
  return reply(ctx, { ok: true });
}

async function signOutEverywhere(ctx: Ctx): Promise<Response> {
  pick<Json>(await body(ctx), {});
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const r = await ctx.sb.fn('account', { action: 'sign-out-everywhere', ...where(ctx) }, cur.s.at);
  if (r.status === 401) return signedOut(ctx);
  if (r.status === 403) return fail(ctx, 403, 'code_needed', 'Please confirm the email code first.');
  if (r.status !== 200) throw new Unavailable(`sign-out-everywhere answered ${r.status}`);
  ctx.setCookies.push(clearSessionCookie());
  return reply(ctx, { ok: true });
}

async function stepUp(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), { password: is.password, captcha });
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const blocked = await needsCode(ctx, cur.s);
  if (blocked) return blocked;
  const t = await tryPassword(ctx, 'step_up', cur.s.em, b.password as string, b.captcha as string, 'The password is not right.');
  if (t instanceof Response) return t;
  await ctx.sb.fn('second-factor', { action: 'done', attempt: t.attempt }, t.at);
  // the password check made a second Supabase sign-in: it ends at once
  await ctx.sb.logout(t.at);
  if (t.claims.sub !== cur.s.uid) return fail(ctx, 401, 'wrong', 'The password is not right.');
  cur.s.su = ctx.now + STEP_UP;
  ctx.setCookies.push(await sessionCookie(cur.s, ctx.env.SESSION_KEY, ctx.now));
  return reply(ctx, { ok: true, until: new Date(cur.s.su).toISOString() });
}

async function changePassword(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), { password: is.password, new_password: is.password, captcha });
  const problem = passwordProblem(b.new_password as string);
  if (problem) return fail(ctx, 400, 'weak', problem);
  if (b.new_password === b.password) return fail(ctx, 400, 'same', 'The new password must be different from the old one.');
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const blocked = await needsCode(ctx, cur.s);
  if (blocked) return blocked;
  // the current password, retyped, is the step-up (SES-4); it also gives a brand-new sign-in, which Supabase's
  // "secure password change" accepts for a new password
  const t = await tryPassword(ctx, 'step_up', cur.s.em, b.password as string, b.captcha as string, 'The current password is not right.');
  if (t instanceof Response) return t;
  await ctx.sb.fn('second-factor', { action: 'done', attempt: t.attempt }, t.at);
  if (t.claims.sub !== cur.s.uid) {
    await ctx.sb.logout(t.at);
    return fail(ctx, 401, 'wrong', 'The current password is not right.');
  }
  const u = await ctx.sb.auth('user', { password: b.new_password }, t.at, 'PUT');
  if (u.status !== 200) {
    await ctx.sb.logout(t.at);
    if (u.data.error_code === 'same_password') return fail(ctx, 400, 'same', 'The new password must be different from the old one.');
    if (u.data.error_code === 'weak_password') return fail(ctx, 400, 'weak', 'This password is too easy to guess. Please choose another.');
    throw new Unavailable(`password change answered ${u.status}`);
  }
  // Supabase has ended every other sign-in of this login, and the database has ended the trust of every browser
  // (TFA-1): this browser carries on with the new sign-in, and confirms it with an email code
  await ctx.sb.logout(cur.s.at);
  const s = newSession(t.at, t.rt, t.claims, cur.s.em, ctx.now);
  s.su = ctx.now + STEP_UP;
  ctx.setCookies.push(await sessionCookie(s, ctx.env.SESSION_KEY, ctx.now));
  await ctx.sb.fn('account', { action: 'notice', kind: 'password', ...where(ctx) }, t.at).catch(() => null);
  const sent = await ctx.sb.fn('second-factor', { action: 'send', device: await device(ctx), ...where(ctx) }, t.at);
  return reply(ctx, { state: 'code', reason: 'password', ...sentInfo(sent.status === 200 ? sent.data : {}) });
}

async function resetRequest(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), { email: is.email, captcha });
  const begin = await ctx.sb.fn('second-factor', { action: 'begin', kind: 'reset', email: b.email, ip: ctx.ip });
  if (begin.status !== 200) throw new Unavailable(`begin answered ${begin.status}`);
  if (begin.data.ok !== true) return notNow(ctx, begin.data);
  const attempt = Number(begin.data.attempt);
  const r = await ctx.sb.auth('recover', { email: b.email, gotrue_meta_security: { captcha_token: b.captcha } });
  if (isCaptchaRefusal(r)) {
    await ctx.sb.fn('second-factor', { action: 'refused', attempt });
    return fail(ctx, 400, 'captcha', CAPTCHA);
  }
  if (r.status === 429 || r.status >= 500) {
    await ctx.sb.fn('second-factor', { action: 'refused', attempt });
    if (r.status === 429) return fail(ctx, 429, 'wait', 'Too many emails right now. Please try again later.', { wait: 3600 });
    throw new Unavailable(`recover answered ${r.status}`);
  }
  // the same answer whether or not the address is a login (no way to find out who has one)
  await ctx.sb.fn('second-factor', r.status === 200 ? { action: 'done', attempt } : { action: 'failed', attempt, email: b.email });
  return reply(ctx, { ok: true, message: RESET_SENT });
}

async function setPassword(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), {
    token_hash: (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{16,200}$/.test(v),
    type: is.oneOf('invite', 'recovery'),
    password: is.password,
  });
  const problem = passwordProblem(b.password as string);
  if (problem) return fail(ctx, 400, 'weak', problem);
  const v = await ctx.sb.auth('verify', { type: b.type, token_hash: b.token_hash });
  if (v.status >= 500) throw new Unavailable(`verify answered ${v.status}`);
  if (v.status !== 200 || typeof v.data.access_token !== 'string') {
    return fail(ctx, 400, 'link', 'This link has expired or was already used. Please ask for a new one with "Forgot password?" in the sign-in window.');
  }
  const at = v.data.access_token;
  const u = await ctx.sb.auth('user', { password: b.password }, at, 'PUT');
  if (u.status !== 200) {
    await ctx.sb.logout(at);
    if (u.data.error_code === 'same_password') return fail(ctx, 400, 'same', 'Please choose a password you have not used for this login before.');
    if (u.data.error_code === 'weak_password') return fail(ctx, 400, 'weak', 'This password is too easy to guess. Please choose another.');
    throw new Unavailable(`set password answered ${u.status}`);
  }
  if (b.type === 'recovery') await ctx.sb.fn('account', { action: 'notice', kind: 'password', ...where(ctx) }, at).catch(() => null);
  await ctx.sb.logout(at);
  if (ctx.cookies[SESSION_COOKIE]) ctx.setCookies.push(clearSessionCookie());
  return reply(ctx, { ok: true });
}

async function forgetBrowser(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), { id: is.attempt });
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const r = await ctx.sb.rpc('forget_browser', { p_id: b.id }, cur.s.at);
  if (r.status === 403) return fail(ctx, 403, 'code_needed', 'Please confirm the email code first.');
  if (r.status === 401) return signedOut(ctx);
  if (r.status !== 200) throw new Unavailable(`forget_browser answered ${r.status}`);
  return reply(ctx, { ok: r.data.value === true });
}

async function meEndpoint(ctx: Ctx): Promise<Response> {
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const m = await me(ctx, cur.s.at);
  if (!m) throw new Unavailable('me unavailable');
  if (m.state === 'gone') {
    await endSession(ctx, cur.s);
    return signedOut(ctx);
  }
  if (m.state !== 'ok') return reply(ctx, { state: 'code' });
  return reply(ctx, { state: 'ok', ...who(m), stepUp: cur.s.su > ctx.now });
}

/** The status switch and "Show my status on the website" (PRES-1, PRES-3): {status?: "in"|"out", show?: boolean}. */
async function presence(ctx: Ctx): Promise<Response> {
  const b = pick<Json>(await body(ctx), {
    status: is.optional(is.oneOf('in', 'out')),
    show: is.optional((v: unknown) => typeof v === 'boolean'),
  });
  if (b.status === undefined && b.show === undefined) throw new BadInput('nothing to change');
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const r = await ctx.sb.rpc('set_presence', { p_status: b.status ?? null, p_show: b.show ?? null }, cur.s.at);
  if (r.status === 403) return fail(ctx, 403, 'code_needed', 'Please confirm the email code first.');
  if (r.status === 401) return signedOut(ctx);
  const p = r.status === 200 ? presenceOf(r.data) : null;
  if (!p) throw new Unavailable(`set_presence answered ${r.status}`);
  if (ctx.afterSwitch) await ctx.afterSwitch(ctx.request);
  return reply(ctx, { presence: p });
}

async function dashboard(ctx: Ctx): Promise<Response> {
  const cur = await current(ctx);
  if (cur.kind !== 'ok') return signedOut(ctx);
  const r = await ctx.sb.rpc('dashboard', { p_device: await device(ctx) }, cur.s.at);
  if (r.status === 403) return fail(ctx, 403, 'code_needed', 'Please confirm the email code first.');
  if (r.status === 401) return signedOut(ctx);
  if (r.status !== 200) throw new Unavailable(`dashboard answered ${r.status}`);
  const account = (r.data.account ?? {}) as Json;
  const browsers = Array.isArray(account.browsers) ? account.browsers as Json[] : [];
  for (const x of browsers) x.untilText = typeof x.until === 'string' ? trustedUntilText(x.until) : '';
  return reply(ctx, {
    ...r.data, presence: presenceOf(r.data.presence), alerts: alertsOf(r.data.alerts), account: { ...account, browsers },
  });
}

// Editing and publishing (publish.ts): the routes get the session, the answers and the build's commit from here.
const publishing = publishRoutes<Ctx>({
  async token(ctx) {
    const cur = await current(ctx);
    return cur.kind === 'ok' ? cur.s.at : null;
  },
  fn: (ctx, name, b, token) => ctx.sb.fn(name, b, token),
  rpc: (ctx, name, args, token) => ctx.sb.rpc(name, args, token),
  reply, fail, signedOut,
  unavailable: (why) => new Unavailable(why),
  request: (ctx) => ctx.request,
  buildCommit: (ctx) => buildCommitOf(ctx.env.ASSETS, new URL(ctx.request.url).origin),
});

// ---- the list (D12) and the doors every request passes -------------------------------------------------------------

type Limit = 'auth' | 'api';
export const ROUTES: Record<string, { method: 'GET' | 'POST' | 'PATCH'; limit: Limit; run: (ctx: Ctx) => Promise<Response> }> = {
  '/api/auth/sign-in': { method: 'POST', limit: 'auth', run: signIn },
  '/api/auth/code': { method: 'POST', limit: 'auth', run: code },
  '/api/auth/resend': { method: 'POST', limit: 'auth', run: resend },
  '/api/auth/sign-out': { method: 'POST', limit: 'api', run: signOut },
  '/api/auth/sign-out-everywhere': { method: 'POST', limit: 'auth', run: signOutEverywhere },
  '/api/auth/step-up': { method: 'POST', limit: 'auth', run: stepUp },
  '/api/auth/password': { method: 'POST', limit: 'auth', run: changePassword },
  '/api/auth/reset-request': { method: 'POST', limit: 'auth', run: resetRequest },
  '/api/auth/set-password': { method: 'POST', limit: 'auth', run: setPassword },
  '/api/auth/forget-browser': { method: 'POST', limit: 'auth', run: forgetBrowser },
  '/api/me': { method: 'GET', limit: 'api', run: meEndpoint },
  '/api/dashboard': { method: 'GET', limit: 'api', run: dashboard },
  '/api/presence': { method: 'PATCH', limit: 'api', run: presence },
  '/api/publish/read': { method: 'POST', limit: 'api', run: publishing.read },
  '/api/publish/photo': { method: 'POST', limit: 'api', run: publishing.photo },
  '/api/publish': { method: 'POST', limit: 'api', run: publishing.publish },
  '/api/changes': { method: 'GET', limit: 'api', run: publishing.changes },
};
/** GET /api/publish/<job id>: the one address with a part that changes. */
const PUBLISH_STATUS = { method: 'GET', limit: 'api', run: publishing.status } as const;

/**
 * Forged requests (SES-2): every request must come from the site's own pages. The browser itself sets Origin and
 * Sec-Fetch-Site, which no other website can fake, and X-VSR is a header other sites cannot send without permission
 * (and /api/ gives no permission: there are no CORS headers).
 */
export function fromOwnPage(request: Request, url: URL): boolean {
  if (request.headers.get('x-vsr') !== '1') return false;
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (request.method !== 'GET' && origin !== url.origin) return false;
  return origin === null || origin === url.origin;
}

/** Answers one /api/ request from the list, or null when the address is not on it. */
export async function handleAuth(request: Request, env: AuthEnv, deps: AuthDeps = {}): Promise<Response | null> {
  const url = new URL(request.url);
  const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname]
    : PUBLISH_JOB.test(url.pathname) ? PUBLISH_STATUS : undefined;
  if (!route) return null;
  const now = deps.now ? deps.now() : Date.now();
  const log = deps.log ?? ((line: string) => console.log(line));
  const rid = randomId(12);
  const ip = (request.headers.get('cf-connecting-ip') || 'unknown').slice(0, 64);
  const ctx = {
    env, request, rid, now, cookies: cookiesOf(request), setCookies: [] as string[], ip,
    browser: browserLabel(request.headers.get('user-agent')),
    place: placeOf((request as Request & { cf?: unknown }).cf), afterSwitch: deps.afterSwitch,
  } as Ctx;
  let res: Response;
  try {
    if (request.method !== route.method) {
      res = fail(ctx, 405, 'method', `Use ${route.method}.`);
      res.headers.set('Allow', route.method);
    } else if (!fromOwnPage(request, url)) {
      res = fail(ctx, 403, 'forbidden', 'This request is not allowed.');
    } else if (missingAuthSettings(env).length) {
      res = fail(ctx, 503, 'not_set_up', 'Signing in is not set up yet.');
    } else if (env.MAINTENANCE === 'on' && url.pathname !== '/api/auth/sign-out') {
      res = fail(ctx, 503, 'maintenance', `Signing in is paused for maintenance.${env.MAINTENANCE_MESSAGE ? ` ${env.MAINTENANCE_MESSAGE.slice(0, 200)}` : ''}`);
    } else {
      const limiter = route.limit === 'auth' ? env.AUTH_LIMIT : env.API_LIMIT;
      if (limiter && !(await limiter.limit({ key: ip })).success) {
        res = fail(ctx, 429, 'wait', 'Too many requests. Please wait a minute, then try again.', { wait: 60 });
      } else {
        ctx.sb = supabase(env as Ctx['env'], deps.fetch ?? fetch, rid, () => (deps.now ? deps.now() : Date.now()));
        res = await route.run(ctx);
      }
    }
  } catch (e) {
    if (e instanceof BadInput) res = fail(ctx, 400, 'bad_input', 'The request was not understood.');
    else {
      log(`api ${rid} ${url.pathname} failed: ${(e as Error).message}`);
      res = fail(ctx, e instanceof Unavailable ? 503 : 500, 'unavailable', UNAVAILABLE);
    }
  }
  log(`api ${rid} ${request.method} ${url.pathname} ${res.status}`);
  return res;
}
