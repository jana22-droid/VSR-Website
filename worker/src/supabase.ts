// How the gatekeeper talks to Supabase (build context C4): Supabase Auth and the Data API with the publishable key
// (the user's own token decides what the database allows), and the server functions with GATEWAY_SECRET. Plain fetch,
// no library. The public signing keys are cached, so checking a token costs no request.
import { BadToken, type Claims, type Jwk, usableKeys, verifyAccessToken } from '../../supabase/functions/_shared/jwt.ts';

export interface SupabaseSettings {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  GATEWAY_SECRET: string;
}

export interface Answer {
  status: number;
  data: Record<string, unknown>;
}

const KEYS_FOR = 10 * 60_000; // the signing keys are fetched again after 10 minutes
const UNKNOWN_KEY_WAIT = 30_000; // and at most every 30 seconds when a token names a key we don't have yet
let keyCache: { url: string; keys: Jwk[]; at: number; forcedAt: number } | null = null;

/** Forgets the cached signing keys (tests). */
export function resetKeyCache() {
  keyCache = null;
}

async function parse(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v };
  } catch {
    return {};
  }
}

export function supabase(env: SupabaseSettings, fetchFn: typeof fetch, requestId: string, now: () => number) {
  const base = env.SUPABASE_URL.replace(/\/+$/, '');
  const json = { 'content-type': 'application/json' };

  async function call(url: string, init: RequestInit): Promise<Answer> {
    const res = await fetchFn(url, init);
    return { status: res.status, data: await parse(res) };
  }

  /** Supabase Auth (GoTrue). */
  function auth(path: string, body: unknown, token?: string, method = 'POST'): Promise<Answer> {
    return call(`${base}/auth/v1/${path}`, {
      method,
      headers: { ...json, apikey: env.SUPABASE_PUBLISHABLE_KEY, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  /** A database function, run as the signed-in user (Row Level Security applies). */
  function rpc(name: string, args: Record<string, unknown>, token: string): Promise<Answer> {
    return call(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { ...json, accept: 'application/json', apikey: env.SUPABASE_PUBLISHABLE_KEY, authorization: `Bearer ${token}` },
      body: JSON.stringify(args),
    });
  }

  /** A public database function, as a visitor (the publishable key alone): public_presence(). */
  function publicRpc(name: string): Promise<Answer> {
    return call(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { ...json, accept: 'application/json', apikey: env.SUPABASE_PUBLISHABLE_KEY },
      body: '{}',
    });
  }

  /** A server function (second-factor, account), with the gateway secret and, when signed in, the user's token. */
  function fn(name: string, body: Record<string, unknown>, token?: string): Promise<Answer> {
    return call(`${base}/functions/v1/${name}`, {
      method: 'POST',
      headers: {
        ...json, 'x-vsr-gateway': env.GATEWAY_SECRET, 'x-request-id': requestId,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  async function signingKeys(force: boolean): Promise<Jwk[]> {
    const url = `${base}/auth/v1/.well-known/jwks.json`;
    const t = now();
    const cached = keyCache && keyCache.url === url ? keyCache : null;
    if (cached && !force && t - cached.at < KEYS_FOR) return cached.keys;
    if (cached && force && t - cached.forcedAt < UNKNOWN_KEY_WAIT) return cached.keys;
    let keys: Jwk[] = [];
    try {
      const res = await fetchFn(url, { headers: { accept: 'application/json' } });
      if (res.ok) keys = usableKeys(await res.json());
    } catch {
      keys = [];
    }
    if (!keys.length) {
      if (cached) return cached.keys; // keep the last good keys if Supabase is briefly unreachable
      throw new Error('signing keys unavailable');
    }
    keyCache = { url, keys, at: t, forcedAt: force ? t : cached?.forcedAt ?? 0 };
    return keys;
  }

  /** The claims of a valid access token; a token signed with a key we have not seen yet makes us fetch the keys once. */
  async function verify(token: string): Promise<Claims> {
    try {
      return await verifyAccessToken(token, await signingKeys(false), now());
    } catch (e) {
      if (e instanceof BadToken && e.message === 'unknown signing key') {
        return verifyAccessToken(token, await signingKeys(true), now());
      }
      throw e;
    }
  }

  /** Ends one Supabase sign-in (best effort: a sign-in that is already gone is fine). */
  async function logout(token: string, scope: 'local' | 'global' = 'local'): Promise<void> {
    try {
      await auth(`logout?scope=${scope}`, undefined, token);
    } catch {
      // nothing to do: the cookie is cleared anyway
    }
  }

  return { auth, rpc, publicRpc, fn, verify, logout };
}

export type Supabase = ReturnType<typeof supabase>;
