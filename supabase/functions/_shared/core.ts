// Small building blocks shared by the server functions (second-factor, account) and the gatekeeper (worker/src):
// encodings, hashes, constant-time comparison, the email code, input checks and JSON answers.
// Plain TypeScript with Web Crypto only: it runs unchanged in Supabase's Edge Functions (Deno), in Cloudflare Workers
// and in the unit tests (Node), and it imports nothing from the internet.

const enc = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export function fromHex(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new Error('not hex');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('not base64url');
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256(data: string | Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
}

export async function hmacSha256(key: string, message: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(message)));
}

/** Compares two byte strings without stopping early, so the time taken tells nothing about where they differ. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Compares two secrets in constant time (both are hashed first, so their lengths do not matter either). */
export async function sameSecret(given: string, expected: string): Promise<boolean> {
  if (!expected) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  return sameBytes(a, b);
}

/** Six digits from the cryptographic random source, every value equally likely (TFA-3). */
export function newCode(): string {
  const limit = 4294967296 - (4294967296 % 1000000);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1000000).padStart(6, '0');
  }
}

/** n random bytes as base64url (ids, keys). */
export function randomId(n = 32): string {
  return toB64url(crypto.getRandomValues(new Uint8Array(n)));
}

// ---- input checks (C7: types, lengths, allowed characters, no unknown fields) ----------------------------------------

export class BadInput extends Error {}

export type Check = (v: unknown) => boolean;
export const is = {
  /** an email address as a login name: one line, at most 254 characters, one @, a dot in the domain */
  email: (v: unknown) => typeof v === 'string' && v.length <= 254 && /^[^\s@<>()",;:\\[\]]{1,64}@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(v),
  /** one line of text: no line breaks or other control characters, at most max characters */
  line: (max: number) => (v: unknown) => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v),
  /** a password as typed: 1 to 256 characters (the rules for a new one are checked separately) */
  password: (v: unknown) => typeof v === 'string' && v.length >= 1 && v.length <= 256,
  code: (v: unknown) => typeof v === 'string' && /^[0-9]{6}$/.test(v),
  hex64: (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v),
  attempt: (v: unknown) => Number.isSafeInteger(v) && (v as number) > 0,
  oneOf: (...options: string[]) => (v: unknown) => typeof v === 'string' && options.includes(v),
  optional: (check: Check) => (v: unknown) => v === undefined || check(v),
};

/** Keeps exactly the listed fields, each passing its check; anything else is refused. */
export function pick<T extends Record<string, unknown>>(body: unknown, shape: Record<keyof T & string, Check>): T {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadInput('the request must be a JSON object');
  for (const key of Object.keys(body)) if (!(key in shape)) throw new BadInput(`unknown field: ${key.slice(0, 40)}`);
  for (const [key, check] of Object.entries(shape)) {
    if (!check((body as Record<string, unknown>)[key])) throw new BadInput(`missing or wrong field: ${key}`);
  }
  return body as T;
}

/** Reads a JSON body of at most maxBytes (C7 caps request bodies). */
export async function readJson(request: Request, maxBytes = 8192): Promise<unknown> {
  const type = request.headers.get('content-type') || '';
  if (!/^application\/json\b/i.test(type)) throw new BadInput('the request must be JSON');
  const declared = Number(request.headers.get('content-length') || '0');
  if (declared > maxBytes) throw new BadInput('the request is too large');
  const reader = request.body?.getReader();
  if (!reader) throw new BadInput('the request is empty');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new BadInput('the request is too large');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  try {
    return JSON.parse(new TextDecoder().decode(all));
  } catch {
    throw new BadInput('the request is not valid JSON');
  }
}

/** A JSON answer that is never stored. */
export function jsonAnswer(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** A short, generic error with the request's id (C7: no details, nothing personal). */
export function errorAnswer(status: number, error: string, message: string, requestId: string, extra: Record<string, unknown> = {}): Response {
  return jsonAnswer({ error, message, request_id: requestId, ...extra }, status);
}

/** A request id: the gatekeeper's, when it sent a well-formed one, else a new one. */
export function requestIdOf(request: Request): string {
  const given = request.headers.get('x-request-id') || '';
  return /^[A-Za-z0-9_-]{8,64}$/.test(given) ? given : randomId(12);
}

/** "Tue night" style: the last day the trust covers, in India time (00:00 Thursday -> "Wed night"). */
export function trustedUntilText(untilIso: string): string {
  const until = new Date(untilIso);
  if (Number.isNaN(until.getTime())) return '';
  const lastDay = new Date(until.getTime() - 1000);
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(lastDay);
  return `${day} night`;
}
