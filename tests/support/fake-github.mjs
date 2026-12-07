// A small stand-in for GitHub (build context D16), for the tests of the website's publish function: the parts of
// GitHub's API that supabase/functions/_shared/github.ts uses, with real Git object ids for files, a branch that only
// moves forward, and the App sign-in (a JSON Web Token signed with the App's key, swapped for an installation token).
// It keeps everything in memory. The unit tests call it as a fetch function; the browser tests serve it over HTTP
// (serveFakeGitHub) so that the local Edge Functions reach it. It never talks to the real GitHub.
import crypto from 'node:crypto';
import http from 'node:http';

const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const b64urlDecode = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * files: { 'members/2026/Anu Raj.txt': 'Name: Anu Raj\n', 'members/2026/Anu Raj.jpg': Buffer } (the first commit)
 * publicKey: the App's public key (PEM), to check the App's tokens
 */
export function fakeGitHub({ repo = 'lab/site', branch = 'main', appId = '12345', installationId = '67890', publicKey, files = {} } = {}) {
  const blobs = new Map(); // sha -> Buffer
  const trees = new Map(); // sha -> Map(path -> { mode, sha })
  const commits = new Map(); // sha -> { tree, parents, message }
  const tokens = new Set();
  const refs = new Map();
  const calls = []; // "METHOD /path" of every request, for the tests to look at
  const hooks = { beforeMove: null, refuseMoves: false, failNext: null };
  let clock = 0;

  const putBlob = (buf) => { const sha = sha1(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])); blobs.set(sha, buf); return sha; };
  const putTree = (map) => {
    const sorted = [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const sha = sha1(`tree ${JSON.stringify(sorted)}`);
    trees.set(sha, new Map(sorted));
    return sha;
  };
  const putCommit = (tree, parents, message) => {
    const sha = sha1(`commit ${tree} ${parents.join(',')} ${message} ${clock++}`);
    commits.set(sha, { tree, parents, message });
    return sha;
  };
  const ancestors = (sha) => {
    const seen = new Set();
    const todo = [sha];
    while (todo.length) {
      const s = todo.pop();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      todo.push(...(commits.get(s)?.parents || []));
    }
    return seen;
  };
  const asBuffer = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'utf8'));

  /** A commit straight on the branch, as someone editing on GitHub would make it. */
  function edit(changes, message = 'Edit on GitHub') {
    const head = refs.get(branch);
    const map = new Map(head ? trees.get(commits.get(head).tree) : []);
    for (const [path, v] of Object.entries(changes)) {
      if (v === null) map.delete(path);
      else map.set(path, { mode: '100644', sha: putBlob(asBuffer(v)) });
    }
    const sha = putCommit(putTree(map), head ? [head] : [], message);
    refs.set(branch, sha);
    return sha;
  }
  edit(files, 'First commit');

  const filesAt = (commit = refs.get(branch)) => trees.get(commits.get(commit).tree);
  /** A file's text (or null) on the branch now. */
  const read = (path, commit) => {
    const e = filesAt(commit).get(path);
    return e ? blobs.get(e.sha).toString('utf8') : null;
  };
  const bytes = (path, commit) => {
    const e = filesAt(commit).get(path);
    return e ? blobs.get(e.sha) : null;
  };

  function checkAppToken(auth) {
    const m = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(auth || '');
    if (!m || !publicKey) return false;
    const ok = crypto.verify('RSA-SHA256', Buffer.from(`${m[1]}.${m[2]}`), publicKey, b64urlDecode(m[3]));
    if (!ok) return false;
    const header = JSON.parse(b64urlDecode(m[1]).toString());
    const claims = JSON.parse(b64urlDecode(m[2]).toString());
    const now = Math.floor(Date.now() / 1000);
    return header.alg === 'RS256' && String(claims.iss) === appId && claims.iat <= now && claims.exp > now && claims.exp - claims.iat <= 600;
  }

  async function handle(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    calls.push(`${request.method} ${path}`);
    if (hooks.failNext && hooks.failNext(request.method, path)) {
      hooks.failNext = null;
      return json({ message: 'Server Error' }, 500);
    }
    const auth = request.headers.get('authorization');
    if (request.method === 'POST' && path === `/app/installations/${installationId}/access_tokens`) {
      if (!checkAppToken(auth)) return json({ message: 'A JSON web token could not be decoded' }, 401);
      const body = await request.json();
      const name = repo.split('/')[1];
      if (JSON.stringify(body.repositories) !== JSON.stringify([name]) || JSON.stringify(body.permissions) !== '{"contents":"write"}') {
        return json({ message: 'wrong repositories or permissions' }, 422);
      }
      const token = `ghs_${crypto.randomBytes(16).toString('hex')}`;
      tokens.add(token);
      return json({ token, expires_at: new Date(Date.now() + 3600_000).toISOString() }, 201);
    }
    const base = `/repos/${repo}`;
    if (!path.startsWith(`${base}/`)) return json({ message: 'Not Found' }, 404);
    if (!tokens.has((auth || '').replace(/^Bearer /, ''))) return json({ message: 'Bad credentials' }, 401);
    if (request.headers.get('x-github-api-version') !== '2022-11-28') return json({ message: 'no API version' }, 400);
    const rest = path.slice(base.length);
    let m;
    if (request.method === 'GET' && rest === `/git/ref/heads/${branch}`) {
      return json({ ref: `refs/heads/${branch}`, object: { sha: refs.get(branch), type: 'commit' } });
    }
    if (request.method === 'GET' && (m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(rest))) {
      const c = commits.get(m[1]);
      return c ? json({ sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })), message: c.message }) : json({ message: 'Not Found' }, 404);
    }
    if (request.method === 'GET' && (m = /^\/git\/trees\/([0-9a-f]{40})$/.exec(rest))) {
      const t = trees.get(m[1]);
      if (!t || url.searchParams.get('recursive') !== '1') return json({ message: 'Not Found' }, 404);
      const dirs = new Set();
      for (const p of t.keys()) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/')); }
      const entries = [...[...dirs].map((d) => ({ path: d, mode: '040000', type: 'tree', sha: sha1(`dir ${d}`) })),
        ...[...t].map(([p, e]) => ({ path: p, mode: e.mode, type: 'blob', sha: e.sha, size: blobs.get(e.sha).length }))]
        .sort((a, b) => (a.path < b.path ? -1 : 1));
      return json({ sha: m[1], tree: entries, truncated: false });
    }
    if (request.method === 'GET' && (m = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest))) {
      const b = blobs.get(m[1]);
      // GitHub breaks the base64 text into lines of 60 characters
      return b ? json({ sha: m[1], size: b.length, encoding: 'base64', content: (b.toString('base64').match(/.{1,60}/g) || []).join('\n') + '\n' })
        : json({ message: 'Not Found' }, 404);
    }
    if (request.method === 'POST' && rest === '/git/blobs') {
      const body = await request.json();
      if (body.encoding !== 'base64') return json({ message: 'encoding' }, 422);
      return json({ sha: putBlob(Buffer.from(body.content, 'base64')) }, 201);
    }
    if (request.method === 'POST' && rest === '/git/trees') {
      const body = await request.json();
      const baseTree = trees.get(body.base_tree);
      if (!baseTree) return json({ message: 'base_tree not found' }, 422);
      const map = new Map(baseTree);
      for (const e of body.tree) {
        if (e.type !== 'blob' || !['100644', '100755'].includes(e.mode) || typeof e.path !== 'string' || e.path.startsWith('/') || e.path.includes('..')) {
          return json({ message: 'bad tree entry' }, 422);
        }
        if (e.sha === null) {
          if (!map.has(e.path)) return json({ message: `path not found: ${e.path}` }, 422);
          map.delete(e.path);
        } else if (typeof e.sha === 'string') {
          if (!blobs.has(e.sha)) return json({ message: 'blob not found' }, 422);
          map.set(e.path, { mode: e.mode, sha: e.sha });
        } else if (typeof e.content === 'string') {
          map.set(e.path, { mode: e.mode, sha: putBlob(Buffer.from(e.content, 'utf8')) });
        } else return json({ message: 'bad tree entry' }, 422);
      }
      return json({ sha: putTree(map) }, 201);
    }
    if (request.method === 'POST' && rest === '/git/commits') {
      const body = await request.json();
      if (!trees.has(body.tree) || !Array.isArray(body.parents) || body.parents.some((p) => !commits.has(p))) return json({ message: 'bad commit' }, 422);
      if (body.author || body.committer) return json({ message: 'the tests expect GitHub to sign as the App' }, 422);
      return json({ sha: putCommit(body.tree, body.parents, body.message) }, 201);
    }
    if (request.method === 'PATCH' && rest === `/git/refs/heads/${branch}`) {
      const body = await request.json();
      if (hooks.beforeMove) await hooks.beforeMove();
      if (hooks.refuseMoves) return json({ message: 'Repository rule violations found' }, 422);
      if (!commits.has(body.sha)) return json({ message: 'Object does not exist' }, 422);
      if (body.force !== false) return json({ message: 'the website must never force a move' }, 422);
      if (!ancestors(body.sha).has(refs.get(branch))) return json({ message: 'Update is not a fast forward' }, 422);
      refs.set(branch, body.sha);
      return json({ ref: `refs/heads/${branch}`, object: { sha: body.sha, type: 'commit' } });
    }
    if (request.method === 'GET' && (m = /^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(rest))) {
      if (!commits.has(m[1]) || !commits.has(m[2])) return json({ message: 'Not Found' }, 404);
      const status = m[1] === m[2] ? 'identical' : ancestors(m[2]).has(m[1]) ? 'ahead' : ancestors(m[1]).has(m[2]) ? 'behind' : 'diverged';
      return json({ status });
    }
    return json({ message: 'Not Found' }, 404);
  }

  const fetchFn = (input, init) => handle(input instanceof Request ? input : new Request(String(input), init));
  return {
    handle, fetch: fetchFn, edit, read, bytes, filesAt, calls, hooks,
    /** Takes back every installation token handed out so far (as GitHub does when an App's key changes). */
    revokeTokens: () => tokens.clear(),
    head: () => refs.get(branch),
    commit: (sha = refs.get(branch)) => commits.get(sha),
    commitCount: () => ancestors(refs.get(branch)).size,
  };
}

/** Serves a fake GitHub over HTTP (for the local Edge Functions); resolves to { url, close }. */
export function serveFakeGitHub(fake, { port = 0, host = '0.0.0.0' } = {}) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const request = new Request(`http://fake-github${req.url}`, {
      method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    });
    const answer = await fake.handle(request);
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve({
    port: server.address().port,
    // at the end of the tests: also drop connections the server functions keep open, so closing never waits on them
    close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }),
  })));
}
