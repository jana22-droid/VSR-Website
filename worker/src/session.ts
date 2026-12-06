// The two sign-in cookies (build context SES-1 and SES-3).
//   __Host-vsr_s  the sealed session: Supabase's access and refresh tokens and a few times, encrypted and signed with
//                 AES-GCM (SESSION_KEY), so page JavaScript can't read it and nobody can change it unnoticed;
//   __Host-vsr_d  a random 256-bit browser id, kept 400 days, used for trusted browsers (only its hash leaves here).
// Both are HttpOnly, Secure, SameSite=Strict, with Path=/ and no domain (the __Host- prefix makes browsers insist).
import { fromB64url, sha256, toB64url, toHex } from '../../supabase/functions/_shared/core.ts';

export const SESSION_COOKIE = '__Host-vsr_s';
export const DEVICE_COOKIE = '__Host-vsr_d';
export const DAY = 86_400_000;
export const MAX_LIFE = 30 * DAY; // a session ends 30 days after signing in (SES-3)
export const MAX_IDLE = 14 * DAY; // or after 14 days without use
export const STEP_UP = 10 * 60_000; // a retyped password counts for 10 minutes (SES-4)
const DEVICE_AGE = 400 * 86_400; // seconds
const SEEN_EVERY = 3_600_000; // "last used" is renewed at most once an hour, so most answers set no cookie

export interface Session {
  v: 1;
  at: string; // Supabase access token (15 minutes)
  rt: string; // Supabase refresh token
  uid: string; // the user
  sid: string; // Supabase's session id
  em: string; // the login email (for step-up), lower case
  iat: number; // signed in at (ms)
  seen: number; // last used (ms)
  su: number; // step-up valid until (ms), 0 when none
}

const enc = new TextEncoder();
const AAD = enc.encode('vsr_s:v1');
const keyCache = new Map<string, Promise<CryptoKey>>();

/** SESSION_KEY: 32 random bytes in base64. Anything else is refused (the gatekeeper then reports "not set up"). */
export function validSessionKey(b64: string | undefined): boolean {
  if (!b64 || !/^[A-Za-z0-9+/]{43}=$/.test(b64)) return false;
  try {
    return atob(b64).length === 32;
  } catch {
    return false;
  }
}

function aesKey(b64: string): Promise<CryptoKey> {
  let key = keyCache.get(b64);
  if (!key) {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    key = crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    keyCache.set(b64, key);
  }
  return key;
}

export async function seal(s: Session, keyB64: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await aesKey(keyB64),
    enc.encode(JSON.stringify(s))));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  const value = toB64url(out);
  if (value.length > 3800) throw new Error('session cookie too large');
  return value;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The session in a cookie value, or null if it is missing, damaged, changed or sealed with another key. */
export async function unseal(value: string | undefined, keyB64: string): Promise<Session | null> {
  if (!value || value.length > 4000) return null;
  try {
    const bytes = fromB64url(value);
    if (bytes.length < 12 + 16 + 2) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: AAD },
      await aesKey(keyB64), bytes.slice(12));
    const s = JSON.parse(new TextDecoder().decode(plain)) as Session;
    const okShape = s && s.v === 1 && typeof s.at === 'string' && typeof s.rt === 'string' && UUID.test(s.uid)
      && UUID.test(s.sid) && typeof s.em === 'string' && Number.isFinite(s.iat) && Number.isFinite(s.seen)
      && Number.isFinite(s.su);
    return okShape ? s : null;
  } catch {
    return null;
  }
}

/** The cookies of a request (the first one wins when a name repeats). */
export function cookiesOf(request: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    if (!(name in out)) out[name] = part.slice(i + 1).trim();
  }
  return out;
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${Math.max(0, Math.floor(maxAge))}; Secure; HttpOnly; SameSite=Strict`;
}

/** Set-Cookie for a session: it lives until the session's 30 days are over. */
export async function sessionCookie(s: Session, keyB64: string, now: number): Promise<string> {
  return cookie(SESSION_COOKIE, await seal(s, keyB64), (s.iat + MAX_LIFE - now) / 1000);
}

export const clearSessionCookie = () => cookie(SESSION_COOKIE, '', 0);

/** The browser id from its cookie, or a new one (then `fresh` is true and the cookie must be set). */
export function deviceOf(cookies: Record<string, string>): { id: string; fresh: boolean } {
  const id = cookies[DEVICE_COOKIE];
  if (id && /^[A-Za-z0-9_-]{43}$/.test(id)) return { id, fresh: false };
  return { id: toB64url(crypto.getRandomValues(new Uint8Array(32))), fresh: true };
}

export const deviceCookie = (id: string) => cookie(DEVICE_COOKIE, id, DEVICE_AGE);

/** What the database knows of a browser: the SHA-256 of its id, in hex (the id itself never leaves the gatekeeper). */
export async function deviceHash(id: string): Promise<string> {
  return toHex(await sha256(`vsr-device:${id}`));
}

/** Why a session must end now even though its tokens may still work: too old, or unused too long (SES-3). */
export function expired(s: Session, now: number): boolean {
  return now - s.iat >= MAX_LIFE || now - s.seen >= MAX_IDLE || s.iat > now + 60_000;
}

/** Marks the session as used; true when the cookie needs writing again. */
export function touch(s: Session, now: number): boolean {
  if (now - s.seen < SEEN_EVERY) return false;
  s.seen = now;
  return true;
}
