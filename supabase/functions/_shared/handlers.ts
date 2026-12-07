// The two server functions of Stage 4 (build context D12), written so the unit tests can run them with fake
// databases and mailboxes. supabase/functions/second-factor/index.ts and account/index.ts only read the settings and
// start them.
//
// Every request must come through the gatekeeper: it carries GATEWAY_SECRET, compared in constant time (C7). Requests
// for a signed-in user also carry the user's access token, whose signature and expiry are checked here again, and the
// database functions check that the sign-in still exists and the login is active. Logs hold only the request id, the
// action and the outcome: never an email address, password, code or token (C7).
import {
  BadInput, errorAnswer, fromHex, hmacSha256, is, jsonAnswer, newCode, pick, readJson, requestIdOf, sameBytes,
  sameSecret, toHex,
} from './core.ts';
import { BadToken, type Claims, type Jwk, usableKeys, verifyAccessToken } from './jwt.ts';
import { codeMail, type MailSettings, mailer, noticeMail, type SendMail, type Where } from './mail.ts';

export interface ServerEnv extends MailSettings {
  GATEWAY_SECRET?: string;
  CODE_PEPPER?: string;
  SUPABASE_URL?: string;
  SECRET_KEY?: string;
  PUBLISHABLE_KEY?: string;
  JWKS?: unknown;
}

export interface Deps {
  fetch?: typeof fetch;
  send?: SendMail;
  log?: (line: string) => void;
  now?: () => number;
}

type Json = Record<string, unknown>;

/** What is missing before the function may run; it refuses everything until then (fails closed). */
export function missingSettings(env: ServerEnv): string[] {
  const missing: string[] = [];
  if (!env.GATEWAY_SECRET || env.GATEWAY_SECRET.length < 32) missing.push('GATEWAY_SECRET (at least 32 characters)');
  if (!env.CODE_PEPPER || env.CODE_PEPPER.length < 32) missing.push('CODE_PEPPER (at least 32 characters)');
  if (!env.SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!env.SECRET_KEY) missing.push('the secret key (SUPABASE_SECRET_KEYS)');
  if (!env.PUBLISHABLE_KEY) missing.push('the publishable key (SUPABASE_PUBLISHABLE_KEYS)');
  if (!usableKeys(env.JWKS).length) missing.push('the signing keys (SUPABASE_JWKS)');
  return missing;
}

const bytea = (bytes: Uint8Array) => `\\x${toHex(bytes)}`;

export function context(env: ServerEnv, deps: Deps) {
  const fetchFn = deps.fetch ?? fetch;
  const log = deps.log ?? ((line: string) => console.log(line));
  const keys: Jwk[] = usableKeys(env.JWKS);
  let sendFn = deps.send;
  const send: SendMail = (mail) => {
    sendFn ??= mailer(env, fetchFn);
    return sendFn(mail);
  };

  async function rpc(name: string, args: Json): Promise<Json> {
    const res = await fetchFn(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: env.SECRET_KEY as string, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error(`database answered ${res.status} for ${name}`);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  async function user(request: Request): Promise<{ claims: Claims; token: string }> {
    const m = (request.headers.get('authorization') || '').match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/);
    if (!m) throw new BadToken('no token');
    return { claims: await verifyAccessToken(m[1], keys, deps.now ? deps.now() : Date.now()), token: m[1] };
  }

  const pepper = (purpose: string, value: string) => hmacSha256(env.CODE_PEPPER as string, `${purpose}:${value}`);
  const codeHmac = (c: Claims, code: string) => pepper('code', `${c.sub}:${c.session_id}:${code}`);

  return { fetchFn, log, send, rpc, user, pepper, codeHmac };
}

/** Wraps an action table into a request handler: method, settings, gateway secret, body (at most maxBytes), errors. */
export function serve(env: ServerEnv, deps: Deps, name: string,
               actions: Record<string, (body: Json, request: Request, rid: string) => Promise<Response>>, maxBytes = 8192) {
  const log = deps.log ?? ((line: string) => console.log(line));
  const missing = missingSettings(env);
  return async (request: Request): Promise<Response> => {
    const rid = requestIdOf(request);
    if (request.method !== 'POST') return errorAnswer(405, 'method', 'Only POST is accepted.', rid);
    if (missing.length) {
      log(`${name} ${rid} not set up`);
      return errorAnswer(503, 'not_set_up', 'Signing in is not set up yet.', rid);
    }
    if (!(await sameSecret(request.headers.get('x-vsr-gateway') || '', env.GATEWAY_SECRET as string))) {
      log(`${name} ${rid} refused: no gateway secret`);
      return errorAnswer(401, 'forbidden', 'Not allowed.', rid);
    }
    let action = '';
    try {
      const body = (await readJson(request, maxBytes)) as Json;
      action = typeof body?.action === 'string' ? body.action : '';
      const run = Object.hasOwn(actions, action) ? actions[action] : undefined;
      if (!run) throw new BadInput('unknown action');
      const res = await run(body, request, rid);
      log(`${name} ${rid} ${action} ${res.status}`);
      return res;
    } catch (e) {
      if (e instanceof BadInput) {
        log(`${name} ${rid} ${action || '-'} bad input`);
        return errorAnswer(400, 'bad_input', 'The request was not understood.', rid);
      }
      if (e instanceof BadToken) {
        log(`${name} ${rid} ${action || '-'} signed out (${e.message})`);
        return errorAnswer(401, 'signed_out', 'Please sign in again.', rid);
      }
      log(`${name} ${rid} ${action || '-'} failed: ${(e as Error).message}`);
      return errorAnswer(500, 'failed', 'Something went wrong. Please try again.', rid);
    }
  };
}

const where = (b: Json): Where => ({ browser: b.browser as string | undefined, place: b.place as string | undefined });

/** second-factor: the attempt limits, "is a code needed" (TFA-1), sending and checking the code (TFA-3). */
export function secondFactor(env: ServerEnv, deps: Deps = {}) {
  const c = context(env, deps);

  async function sendCode(claims: Claims, device: string, w: Where, rid: string): Promise<Json> {
    const code = newCode();
    const stored = await c.rpc('srv_code_store', {
      p_user: claims.sub, p_session: claims.session_id, p_device_hash: `\\x${device}`,
      p_code_hmac: bytea(await c.codeHmac(claims, code)),
    });
    if (!stored.ok) return { sent: false, reason: stored.reason, wait: stored.wait };
    try {
      await c.send(codeMail(env, claims.email, code, w));
    } catch (e) {
      c.log(`second-factor ${rid} code email failed: ${(e as Error).message}`);
      return { sent: false, reason: 'mail' };
    }
    return { sent: true };
  }

  return serve(env, deps, 'second-factor', {
    // before Supabase Auth is asked: the limits (SES-6)
    async begin(body) {
      const b = pick<Json>(body, { action: is.line(20), kind: is.oneOf('sign_in', 'step_up', 'reset'), email: is.email, ip: is.line(64) });
      const r = await c.rpc('srv_attempt_begin', {
        p_kind: b.kind,
        p_email_hash: bytea(await c.pepper('email', (b.email as string).trim().toLowerCase())),
        p_ip_hash: bytea(await c.pepper('ip', b.ip as string)),
      });
      return jsonAnswer(r);
    },

    // the bot check (Turnstile) refused the attempt, so no password was checked: it never counts against the login
    async refused(body) {
      const b = pick<Json>(body, { action: is.line(20), attempt: is.attempt });
      await c.rpc('srv_attempt_refused', { p_attempt: b.attempt });
      return jsonAnswer({ ok: true });
    },

    // a wrong password: maybe the 15-minute pause, maybe a notice to the login holder
    async failed(body, _req, rid) {
      const b = pick<Json>(body, { action: is.line(20), attempt: is.attempt, email: is.email,
        browser: is.optional(is.line(80)), place: is.optional(is.line(80)) });
      const r = await c.rpc('srv_attempt_failed', { p_attempt: b.attempt, p_email: (b.email as string).trim() });
      if (r.notify) {
        try {
          await c.send(noticeMail(env, (b.email as string).trim(), r.locked ? 'locked' : 'many', where(b)));
        } catch (e) {
          c.log(`second-factor ${rid} notice email failed: ${(e as Error).message}`);
        }
      }
      return jsonAnswer({ locked: r.locked === true });
    },

    // a reset email sent, or a step-up that worked (with the new sign-in's token)
    async done(body, request) {
      const b = pick<Json>(body, { action: is.line(20), attempt: is.attempt });
      let userId: string | null = null;
      if (request.headers.get('authorization')) userId = (await c.user(request)).claims.sub;
      await c.rpc('srv_attempt_done', { p_attempt: b.attempt, p_user: userId });
      return jsonAnswer({ ok: true });
    },

    // the password was right: trusted browser (verified now), or a code is needed (and sent)
    async 'signed-in'(body, request, rid) {
      const b = pick<Json>(body, { action: is.line(20), attempt: is.attempt, device: is.hex64,
        browser: is.line(80), place: is.optional(is.line(80)) });
      const { claims } = await c.user(request);
      const r = await c.rpc('srv_after_password', {
        p_attempt: b.attempt, p_user: claims.sub, p_session: claims.session_id, p_device_hash: `\\x${b.device}`,
      });
      if (r.state !== 'code') return jsonAnswer(r);
      // "reason" says why a code is needed; "problem" says why it could not be sent (too many codes, mail failed)
      const sent = await sendCode(claims, b.device as string, where(b), rid);
      return jsonAnswer({ state: 'code', reason: r.reason, sent: sent.sent,
        ...(sent.sent ? {} : { problem: sent.reason, ...(sent.wait === undefined ? {} : { wait: sent.wait }) }) });
    },

    // "Send a new code", or the first code for an open session whose trust ran out (day 4)
    async send(body, request, rid) {
      const b = pick<Json>(body, { action: is.line(20), device: is.hex64, browser: is.line(80), place: is.optional(is.line(80)) });
      const { claims } = await c.user(request);
      return jsonAnswer(await sendCode(claims, b.device as string, where(b), rid));
    },

    // the six digits typed by the user
    async verify(body, request) {
      const b = pick<Json>(body, { action: is.line(20), code: is.code, device: is.hex64, browser: is.line(80) });
      const { claims } = await c.user(request);
      const t = await c.rpc('srv_code_take', { p_user: claims.sub, p_session: claims.session_id });
      if (t.state !== 'check') return jsonAnswer({ ok: false, reason: t.state });
      const mine = await c.codeHmac(claims, b.code as string);
      if (!sameBytes(mine, fromHex(String(t.hmac)))) return jsonAnswer({ ok: false, reason: 'wrong', left: t.left });
      const a = await c.rpc('srv_code_accept', {
        p_user: claims.sub, p_session: claims.session_id, p_device_hash: `\\x${b.device}`, p_label: b.browser,
        p_code_hmac: bytea(mine),
      });
      return jsonAnswer(a.ok ? { ok: true, until: a.until } : { ok: false, reason: a.reason });
    },
  });
}

/** account: "Sign out everywhere" (SES-5) and the password-changed notice (C11). */
export function account(env: ServerEnv, deps: Deps = {}) {
  const c = context(env, deps);
  return serve(env, deps, 'account', {
    async 'sign-out-everywhere'(body, request, rid) {
      const b = pick<Json>(body, { action: is.line(30), browser: is.optional(is.line(80)), place: is.optional(is.line(80)) });
      const { claims, token } = await c.user(request);
      const r = await c.rpc('srv_sign_out_everywhere', { p_user: claims.sub, p_session: claims.session_id });
      if (!r.ok) return errorAnswer(403, 'code_needed', 'Please confirm the email code first.', rid);
      // the sign-ins themselves, in Supabase Auth (every browser, this one too)
      const out = await c.fetchFn(`${env.SUPABASE_URL}/auth/v1/logout?scope=global`, {
        method: 'POST', headers: { apikey: env.PUBLISHABLE_KEY as string, authorization: `Bearer ${token}` },
      });
      try {
        await c.send(noticeMail(env, claims.email, 'everywhere', where(b)));
      } catch (e) {
        c.log(`account ${rid} notice email failed: ${(e as Error).message}`);
      }
      return jsonAnswer({ ok: true, ended: out.ok });
    },

    async notice(body, request, rid) {
      const b = pick<Json>(body, { action: is.line(20), kind: is.oneOf('password'), browser: is.optional(is.line(80)),
        place: is.optional(is.line(80)) });
      const { claims } = await c.user(request);
      try {
        await c.send(noticeMail(env, claims.email, 'password', where(b)));
      } catch (e) {
        c.log(`account ${rid} notice email failed: ${(e as Error).message}`);
        return jsonAnswer({ ok: false });
      }
      return jsonAnswer({ ok: true });
    },
  });
}

/** The settings as the Edge runtime provides them (index.ts passes Deno.env.get). */
export function settingsFrom(get: (name: string) => string | undefined): ServerEnv {
  const parse = (name: string) => {
    try { return JSON.parse(get(name) || 'null'); } catch { return null; }
  };
  return {
    GATEWAY_SECRET: get('GATEWAY_SECRET'),
    CODE_PEPPER: get('CODE_PEPPER'),
    SUPABASE_URL: get('SUPABASE_URL'),
    SECRET_KEY: parse('SUPABASE_SECRET_KEYS')?.default,
    PUBLISHABLE_KEY: parse('SUPABASE_PUBLISHABLE_KEYS')?.default,
    JWKS: parse('SUPABASE_JWKS'),
    MAIL_DRIVER: get('MAIL_DRIVER'),
    RESEND_API_KEY: get('RESEND_API_KEY'),
    MAIL_FROM: get('MAIL_FROM'),
    MAILPIT_URL: get('MAILPIT_URL'),
    LAB_NAME: get('LAB_NAME'),
    LAB_PI_NAME: get('LAB_PI_NAME'),
  };
}
