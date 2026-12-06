// Checks a Supabase Auth access token with the project's public signing keys (ES256, build context C2 and C4): the
// gatekeeper and the server functions read who is signed in from a token only after its signature, expiry and
// audience have been checked. Shared by worker/src and supabase/functions.
import { fromB64url } from './core.ts';

export interface Jwk { kty: string; crv?: string; x?: string; y?: string; kid?: string; alg?: string; use?: string }
export interface Claims {
  sub: string;
  session_id: string;
  email: string;
  exp: number;
  iat: number;
  role: string;
  aud: string | string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keyCache = new Map<string, Promise<CryptoKey>>();

function importKey(jwk: Jwk): Promise<CryptoKey> {
  const id = `${jwk.kid}:${jwk.x}:${jwk.y}`;
  let key = keyCache.get(id);
  if (!key) {
    key = crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    keyCache.set(id, key);
  }
  return key;
}

export class BadToken extends Error {}

/**
 * The claims of a valid access token, or a BadToken error. Only ES256 tokens signed by one of the given keys are
 * accepted (never "none", never a shared-secret HS256 token), and only for a signed-in user of this project.
 */
export async function verifyAccessToken(token: string, keys: Jwk[], now = Date.now()): Promise<Claims> {
  if (typeof token !== 'string' || token.length > 4096) throw new BadToken('no token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new BadToken('malformed token');
  let header: { alg?: string; kid?: string; typ?: string };
  let claims: Claims & { is_anonymous?: boolean };
  try {
    header = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
  } catch {
    throw new BadToken('malformed token');
  }
  if (header.alg !== 'ES256') throw new BadToken('wrong algorithm');
  const jwk = keys.find((k) => k.kty === 'EC' && k.crv === 'P-256' && k.kid === header.kid && k.x && k.y);
  if (!jwk) throw new BadToken('unknown signing key');
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await importKey(jwk),
    fromB64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new BadToken('bad signature');
  const seconds = Math.floor(now / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= seconds) throw new BadToken('expired');
  if (typeof claims.iat !== 'number' || claims.iat > seconds + 60) throw new BadToken('issued in the future');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes('authenticated') || claims.role !== 'authenticated' || claims.is_anonymous === true) {
    throw new BadToken('not a signed-in user');
  }
  if (!UUID.test(claims.sub ?? '') || !UUID.test(claims.session_id ?? '')) throw new BadToken('no user or session');
  return claims;
}

/** The signing keys of a JWKS document, keeping only those that can sign user tokens here (EC P-256). */
export function usableKeys(jwks: unknown): Jwk[] {
  const keys = (jwks as { keys?: Jwk[] } | null)?.keys;
  return Array.isArray(keys) ? keys.filter((k) => k && k.kty === 'EC' && k.crv === 'P-256' && typeof k.kid === 'string') : [];
}
