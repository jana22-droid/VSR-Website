// Editing and publishing through the gatekeeper (build context D5, PUB-1 to PUB-6; DASH-4):
//   POST /api/publish/read   {target}   what a profile says now, and the fields this person may change
//   POST /api/publish/photo  {data}     one photo (base64 JPEG), checked and stored at GitHub; answers its id
//   POST /api/publish        {changes}  every change in the tray, as one commit
//   GET  /api/publish/<id>              where a publish stands; "live" once this website carries its commit (PUB-3)
//   GET  /api/changes?before=<time>     "Show more" in Recent changes (25 at a time)
// The browser never names a file: targets are "me", a member card's id or the PI page, and the publish server function
// (supabase/functions/publish) decides everything else. The signed-in user's own token goes along, so the function
// and the database check who it is; the gateway secret proves the request came through here.
import { BadInput, pick, readJson } from '../../supabase/functions/_shared/core.ts';
import type { Answer } from './supabase.ts';

type Json = Record<string, unknown>;

/** What the sign-in code (auth.ts) lends these routes: its view of the request and its answers. */
export interface PublishKit<C> {
  /** the user's token when signed in, or null (the answer to give is then "signed out") */
  token(ctx: C): Promise<string | null>;
  fn(ctx: C, name: string, body: Json, token: string): Promise<Answer>;
  rpc(ctx: C, name: string, args: Json, token: string): Promise<Answer>;
  reply(ctx: C, body: Json, status?: number): Response;
  fail(ctx: C, status: number, error: string, message: string, extra?: Json): Response;
  signedOut(ctx: C): Response;
  unavailable(why: string): Error;
  request(ctx: C): Request;
  /** the commit this website was built from (its <meta name="build-commit">), or null */
  buildCommit(ctx: C): Promise<string | null>;
}

export const PUBLISH_JOB = /^\/api\/publish\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
// The largest request each route reads (the photo: 1.5 MB as base64, PUB-4; the tray: up to 60 changes, some of them
// long lists, in any script).
export const MAX_BODY = { read: 4096, photo: 2_200_000, publish: 512_000 };

const CODE = /^[a-z_]{1,30}$/;
const KEPT = ['job', 'wait', 'conflicts'];

/** The publish function's answer, passed on: its data, or its plain refusal (error, message and a few known extras). */
function passOn<C>(k: PublishKit<C>, ctx: C, r: Answer, what: string): Response {
  if (r.status === 200) return k.reply(ctx, r.data);
  if (r.status === 401) return k.signedOut(ctx);
  const { error, message } = r.data;
  if (typeof error === 'string' && CODE.test(error) && typeof message === 'string' && message.length <= 400
      && r.status >= 400 && r.status <= 599) {
    const extra: Json = {};
    for (const key of KEPT) if (key in r.data) extra[key] = r.data[key];
    return k.fail(ctx, r.status, error, message, extra);
  }
  throw k.unavailable(`${what} answered ${r.status}`);
}

async function bodyOf<C>(k: PublishKit<C>, ctx: C, max: number): Promise<Json> {
  const b = await readJson(k.request(ctx), max);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadInput('the request must be an object');
  return b as Json;
}

const isTarget = (v: unknown) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const t = v as Json;
  const keys = Object.keys(t);
  if (keys.length !== 1) return false;
  if (keys[0] === 'pi') return t.pi === true;
  return keys[0] === 'member' && typeof t.member === 'string' && t.member.length <= 80;
};

export function publishRoutes<C>(k: PublishKit<C>) {
  return {
    async read(ctx: C): Promise<Response> {
      const b = pick<Json>(await bodyOf(k, ctx, MAX_BODY.read), { target: isTarget });
      const token = await k.token(ctx);
      if (!token) return k.signedOut(ctx);
      return passOn(k, ctx, await k.fn(ctx, 'publish', { action: 'read', target: b.target }, token), 'publish read');
    },

    async photo(ctx: C): Promise<Response> {
      const b = pick<Json>(await bodyOf(k, ctx, MAX_BODY.photo), { data: (v: unknown) => typeof v === 'string' && v.length > 0 });
      const token = await k.token(ctx);
      if (!token) return k.signedOut(ctx);
      return passOn(k, ctx, await k.fn(ctx, 'publish', { action: 'photo', data: b.data }, token), 'publish photo');
    },

    async publish(ctx: C): Promise<Response> {
      const b = pick<Json>(await bodyOf(k, ctx, MAX_BODY.publish), { changes: Array.isArray });
      const token = await k.token(ctx);
      if (!token) return k.signedOut(ctx);
      return passOn(k, ctx, await k.fn(ctx, 'publish', { action: 'publish', changes: b.changes }, token), 'publish');
    },

    async status(ctx: C): Promise<Response> {
      const url = new URL(k.request(ctx).url);
      const m = url.pathname.match(PUBLISH_JOB);
      if (!m || url.search) throw new BadInput('not a publish');
      const token = await k.token(ctx);
      if (!token) return k.signedOut(ctx);
      const build = await k.buildCommit(ctx);
      const r = await k.fn(ctx, 'publish-status', { action: 'status', id: m[1], ...(build ? { build } : {}) }, token);
      return passOn(k, ctx, r, 'publish-status');
    },

    async changes(ctx: C): Promise<Response> {
      const url = new URL(k.request(ctx).url);
      const before = url.searchParams.get('before') ?? '';
      if ([...url.searchParams.keys()].some((x) => x !== 'before')
          || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(before)
          || !Number.isFinite(Date.parse(before))) {
        throw new BadInput('give the time to list from');
      }
      const token = await k.token(ctx);
      if (!token) return k.signedOut(ctx);
      const r = await k.rpc(ctx, 'recent_changes', { p_before: before }, token);
      if (r.status === 401) return k.signedOut(ctx);
      if (r.status === 403) return k.fail(ctx, 403, 'code_needed', 'Please confirm the email code first.');
      if (r.status !== 200 || !Array.isArray(r.data.items)) throw k.unavailable(`recent_changes answered ${r.status}`);
      return k.reply(ctx, { items: r.data.items, more: r.data.more === true });
    },
  };
}

// ---- the commit this website was built from ---------------------------------------------------------------------------
// A deployment replaces the website's files and the gatekeeper together, so each running copy only ever serves one
// build: its commit is read once from the home page's <meta name="build-commit"> and kept.
let built: Promise<string | null> | null = null;

/** Forgets the kept commit (tests). */
export function resetBuildCommit() {
  built = null;
}

export function buildCommitOf(assets: { fetch(request: Request): Promise<Response> } | undefined, origin: string): Promise<string | null> {
  if (!assets) return Promise.resolve(null);
  built ??= (async () => {
    try {
      const res = await assets.fetch(new Request(`${origin}/`, { method: 'GET' }));
      if (!res.ok) return null;
      const m = (await res.text()).match(/<meta name="build-commit" content="([0-9a-f]{40})">/);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  })().then((sha) => {
    if (!sha) built = null; // not known: ask again next time
    return sha;
  });
  return built;
}

