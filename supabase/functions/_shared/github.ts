// GitHub, as the website's GitHub App (build context C9, PUB-2): the only way the website writes to the repository.
//
// The App's private key (a Supabase secret) signs a JSON Web Token that lives 9 minutes; GitHub swaps it for an
// installation token that lives 1 hour, is limited to this one repository and to "Contents: read and write", and is
// tied to no one's personal account. The files are read and written through GitHub's Git Data API, so one publish is
// exactly one commit, made on top of the newest main (PUB-2, PUB-6).
//
// Plain TypeScript with Web Crypto only: it runs in Supabase's Edge Functions (Deno) and in the unit tests (Node).
import { fromB64url, toB64url } from './core.ts';

export interface GitHubSettings {
  appId: string;
  installationId: string;
  privateKey: string; // the App's private key as GitHub gives it (PEM), with or without its line breaks
  repo: string; // "owner/name"
  branch: string; // "main"
  api: string; // "https://api.github.com" (tests: a fake GitHub on this computer)
}

export class GitHubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const enc = new TextEncoder();
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
// the real GitHub, or (for the tests only) a fake one on this computer or its Docker network
const API = /^(https:\/\/api\.github\.com|http:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3})(:[0-9]{2,5})?)$/;

/** What is missing before the website may write to GitHub (publishing refuses everything until then). */
export function missingGitHubSettings(s: Partial<GitHubSettings>): string[] {
  const missing: string[] = [];
  if (!/^[0-9]{1,12}$|^Iv[0-9A-Za-z.]{8,40}$/.test(s.appId || '')) missing.push('GITHUB_APP_ID (the App ID number)');
  if (!/^[0-9]{1,15}$/.test(s.installationId || '')) missing.push('GITHUB_APP_INSTALLATION_ID (a number)');
  if (!pemBody(s.privateKey || '')) missing.push('GITHUB_APP_PRIVATE_KEY (the .pem file\'s text)');
  if (!REPO.test(s.repo || '')) missing.push('GITHUB_REPOSITORY (owner/name)');
  if (!BRANCH.test(s.branch || '')) missing.push('the branch name');
  if (!API.test(s.api || '')) missing.push('GITHUB_API');
  return missing;
}

/**
 * The key's bytes from its PEM text. Settings pages often lose the line breaks when the key is pasted, or keep them
 * as the two characters "\n"; both still give the same key.
 */
function pemBody(text: string): { der: Uint8Array; pkcs1: boolean } | null {
  const t = text.replace(/\\n/g, '\n');
  const m = t.match(/-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]*?)-----END (RSA )?PRIVATE KEY-----/);
  if (!m || (m[1] || '') !== (m[3] || '')) return null;
  const b64 = m[2].replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length < 400) return null;
  try {
    return { der: fromB64url(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')), pkcs1: !!m[1] };
  } catch {
    return null;
  }
}

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

/**
 * GitHub gives an App key in the PKCS #1 form ("BEGIN RSA PRIVATE KEY"); Web Crypto reads only PKCS #8. PKCS #8 is
 * the same key with a short header naming the algorithm (RFC 5208): SEQUENCE { 0, { rsaEncryption, NULL }, key }.
 */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = [0x02, 0x01, 0x00];
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octets = [0x04, ...derLength(pkcs1.length)];
  const inner = version.length + algorithm.length + octets.length + pkcs1.length;
  const head = [0x30, ...derLength(inner), ...version, ...algorithm, ...octets];
  const out = new Uint8Array(head.length + pkcs1.length);
  out.set(head, 0);
  out.set(pkcs1, head.length);
  return out;
}

async function signingKey(pem: string): Promise<CryptoKey> {
  const body = pemBody(pem);
  if (!body) throw new GitHubError(0, 'the App key is not readable');
  return crypto.subtle.importKey('pkcs8', body.pkcs1 ? pkcs1ToPkcs8(body.der) : body.der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

/** The App's own token (RS256): issued a minute in the past against clock drift, valid 9 of the 10 allowed minutes. */
export async function appJwt(appId: string, pem: string, nowMs: number): Promise<string> {
  const now = Math.floor(nowMs / 1000);
  const part = (o: unknown) => toB64url(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await signingKey(pem), enc.encode(unsigned));
  return `${unsigned}.${toB64url(new Uint8Array(sig))}`;
}

export interface TreeEntry { path: string; mode: string; type: 'blob' | 'tree' | 'commit'; sha: string; size?: number }
export type NewEntry =
  | { path: string; mode: '100644'; type: 'blob'; content: string }
  | { path: string; mode: '100644'; type: 'blob'; sha: string }
  | { path: string; mode: '100644'; type: 'blob'; sha: null };

/** One GitHub client per request; the installation token is kept between requests of the same server instance. */
let tokenCache: { key: string; token: string; until: number } | null = null;

export function resetGitHubToken(): void {
  tokenCache = null;
}

export function gitHub(s: GitHubSettings, fetchFn: typeof fetch, now: () => number) {
  const api = s.api.replace(/\/+$/, '');
  const repoName = s.repo.split('/')[1];
  const headers = (token: string) => ({
    accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'vsr-lab-website',
    authorization: `Bearer ${token}`,
  });

  async function token(): Promise<string> {
    const key = `${api} ${s.appId} ${s.installationId} ${s.repo}`;
    if (tokenCache && tokenCache.key === key && tokenCache.until > now()) return tokenCache.token;
    const res = await fetchFn(`${api}/app/installations/${s.installationId}/access_tokens`, {
      method: 'POST',
      headers: { ...headers(await appJwt(s.appId, s.privateKey, now())), 'content-type': 'application/json' },
      // only this repository and only its files, whatever else the App's installation may allow
      body: JSON.stringify({ repositories: [repoName], permissions: { contents: 'write' } }),
    });
    const data = await res.json().catch(() => ({})) as { token?: string; expires_at?: string };
    if (res.status !== 201 || typeof data.token !== 'string') throw new GitHubError(res.status, `the App could not sign in (${res.status})`);
    const expires = Date.parse(data.expires_at || '') || now() + 3_600_000;
    tokenCache = { key, token: data.token, until: expires - 5 * 60_000 };
    return data.token;
  }

  async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const send = async () => fetchFn(`${api}/repos/${s.repo}${path}`, {
      method,
      headers: { ...headers(await token()), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let res = await send();
    // a kept token that GitHub no longer takes (taken back early, or the App's key was changed): GitHub did nothing
    // with the request, so it is sent once more with a new token
    if (res.status === 401 && tokenCache) {
      tokenCache = null;
      await res.body?.cancel();
      res = await send();
    }
    const text = await res.text();
    let data: unknown = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    return { status: res.status, data: data as T };
  }

  async function must<T>(method: string, path: string, body?: unknown, ok = 200): Promise<T> {
    const r = await call<T & { message?: string }>(method, path, body);
    if (r.status !== ok) throw new GitHubError(r.status, `GitHub answered ${r.status} for ${method} ${path.split('?')[0].replace(/[0-9a-f]{40}/g, '...')}`);
    return r.data;
  }

  const checkSha = (sha: unknown): string => {
    if (typeof sha !== 'string' || !SHA.test(sha)) throw new GitHubError(0, 'GitHub sent something that is not a commit id');
    return sha;
  };

  return {
    /** The newest commit on the branch. */
    async head(): Promise<string> {
      const d = await must<{ object?: { sha?: string } }>('GET', `/git/ref/heads/${s.branch}`);
      return checkSha(d.object?.sha);
    },
    /** The tree (all folders and files) of a commit. */
    async treeOf(commit: string): Promise<string> {
      const d = await must<{ tree?: { sha?: string } }>('GET', `/git/commits/${checkSha(commit)}`);
      return checkSha(d.tree?.sha);
    },
    /** Every file of a tree, with folders; refuses a list GitHub had to cut short. */
    async files(tree: string): Promise<TreeEntry[]> {
      const d = await must<{ tree?: TreeEntry[]; truncated?: boolean }>('GET', `/git/trees/${checkSha(tree)}?recursive=1`);
      if (d.truncated || !Array.isArray(d.tree)) throw new GitHubError(0, 'the list of files was cut short');
      return d.tree;
    },
    /** A file's bytes. */
    async blob(sha: string): Promise<Uint8Array> {
      const d = await must<{ content?: string; encoding?: string }>('GET', `/git/blobs/${checkSha(sha)}`);
      if (d.encoding !== 'base64' || typeof d.content !== 'string') throw new GitHubError(0, 'GitHub sent a file in an unknown form');
      const b64 = d.content.replace(/\s+/g, '');
      return fromB64url(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    },
    /** Stores a file's bytes (not yet part of any commit) and returns its id. */
    async newBlob(bytes: Uint8Array): Promise<string> {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const d = await must<{ sha?: string }>('POST', '/git/blobs', { content: btoa(bin), encoding: 'base64' }, 201);
      return checkSha(d.sha);
    },
    async newTree(base: string, entries: NewEntry[]): Promise<string> {
      const d = await must<{ sha?: string }>('POST', '/git/trees', { base_tree: checkSha(base), tree: entries }, 201);
      return checkSha(d.sha);
    },
    async newCommit(message: string, tree: string, parent: string): Promise<string> {
      const d = await must<{ sha?: string }>('POST', '/git/commits', { message, tree: checkSha(tree), parents: [checkSha(parent)] }, 201);
      return checkSha(d.sha);
    },
    /**
     * Moves the branch to the new commit, but only forward: "moved" when someone else committed in the meantime (the
     * publish then starts again on the newest files), "refused" when a branch rule does not allow the App to commit.
     */
    async moveBranch(commit: string): Promise<'ok' | 'moved' | 'refused'> {
      const r = await call<{ message?: string }>('PATCH', `/git/refs/heads/${s.branch}`, { sha: checkSha(commit), force: false });
      if (r.status === 200) return 'ok';
      if (r.status === 422 && /fast.?forward/i.test(r.data?.message || '')) return 'moved';
      if (r.status === 409 || r.status === 422 || r.status === 403) return 'refused';
      throw new GitHubError(r.status, `GitHub answered ${r.status} when moving the branch`);
    },
    /** Whether `later` contains `commit` (it is the same commit or comes after it), or null when GitHub cannot say. */
    async contains(commit: string, later: string): Promise<boolean | null> {
      const r = await call<{ status?: string }>('GET', `/compare/${checkSha(commit)}...${checkSha(later)}`);
      if (r.status !== 200) return null;
      return r.data.status === 'identical' || r.data.status === 'ahead';
    },
  };
}

export type GitHub = ReturnType<typeof gitHub>;
