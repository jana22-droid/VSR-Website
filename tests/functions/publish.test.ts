// Unit tests for the website's publish functions (supabase/functions/_shared/publish.ts, github.ts, jpeg.ts) with a
// fake GitHub (tests/support/fake-github.mjs), a fake database and a fake mailbox (build context D5, D16).
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import sharp from 'sharp';
import { appJwt, missingGitHubSettings, pkcs1ToPkcs8, resetGitHubToken } from '../../supabase/functions/_shared/github.ts';
import { BadPhoto, cleanJpeg } from '../../supabase/functions/_shared/jpeg.ts';
import { commitMessage, editable, publish, publishStatus, summaryOf, type PublishEnv } from '../../supabase/functions/_shared/publish.ts';
import { toB64url } from '../../supabase/functions/_shared/core.ts';
import { type Jwk } from '../../supabase/functions/_shared/jwt.ts';
import { type Mail } from '../../supabase/functions/_shared/mail.ts';
import { IMAGE_FILE, pairMemberFiles, slugOf } from '../../supabase/functions/_shared/parse.mjs';
import { IMAGE_EXT } from '../../scripts/lib/images.mjs';
import { fakeGitHub } from '../support/fake-github.mjs';

const enc = new TextEncoder();
const MASTER = 'a0000000-0000-4000-8000-000000000001';
const SUB = 'a0000000-0000-4000-8000-000000000002';
const PHD = 'a0000000-0000-4000-8000-000000000003';
const SESSION = 'c0000000-0000-4000-8000-000000000001';
const JOB = 'f0000000-0000-4000-8000-000000000009';
const GATEWAY = 'g'.repeat(40);
const API = 'http://127.0.0.1:9999';

// the App's key, as GitHub gives it (PKCS #1, "BEGIN RSA PRIVATE KEY")
const rsa = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
// Supabase's signing key (ES256) and the members' access tokens
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const pub = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'key-1', alg: 'ES256', use: 'sig' } as Jwk;
async function token(user: string) {
  const now = Math.floor(Date.now() / 1000);
  const h = toB64url(enc.encode(JSON.stringify({ alg: 'ES256', kid: 'key-1', typ: 'JWT' })));
  const p = toB64url(enc.encode(JSON.stringify({ sub: user, session_id: SESSION, email: `${user.slice(-1)}@example.com`,
    aud: 'authenticated', role: 'authenticated', iat: now, exp: now + 900 })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${toB64url(sig)}`;
}

const ENV: PublishEnv = {
  GATEWAY_SECRET: GATEWAY, CODE_PEPPER: 'p'.repeat(40), SUPABASE_URL: 'http://db.test', SECRET_KEY: 'sb_secret_test',
  PUBLISHABLE_KEY: 'sb_publishable_test', JWKS: { keys: [pub] }, LAB_NAME: 'VSR Lab', LAB_PI_NAME: 'Dr. Siva',
  GITHUB_APP_ID: '12345', GITHUB_APP_INSTALLATION_ID: '67890', GITHUB_APP_PRIVATE_KEY: rsa.privateKey,
  GITHUB_REPOSITORY: 'lab/site', GITHUB_BRANCH: 'main', GITHUB_API: API,
};

const ANU = 'members/2026/Anu Raj.txt';
const BEN = 'members/2025/Ben Joy.txt';
const ANU_TEXT = '# Anu\'s profile\nName: Anu Raj\nRole: PhD Scholar\nID: P26001\nJoined: August 2026\nAbout: Works on light.\nAward: First prize\n';
const BEN_TEXT = 'Name: Ben Joy\r\nRole: BS-MS Major Project Student\r\nJoined: August 2025\r\nFrom: Kerala\r\n';
const PI_TEXT = 'Name: Dr. A Person\nShort: Dr. A\nBio: Leads the lab.\nInterest: Light\nInterest: Heat\n';

const cardOf = (name: string, path: string) => `${slugOf(name)}-${crypto.createHash('sha1').update(path).digest('hex').slice(0, 5)}`;

interface Login { role: 'master' | 'submaster' | 'phd'; member: string | null; name: string }
const LOGINS: Record<string, Login> = {
  [MASTER]: { role: 'master', member: null, name: 'Dr. A' },
  [SUB]: { role: 'submaster', member: BEN, name: 'Ben Joy' },
  [PHD]: { role: 'phd', member: ANU, name: 'Anu Raj' },
};

/** A fake GitHub, a fake database (its publish functions) and a mailbox, behind one fetch. */
function world(extraFiles: Record<string, string | Buffer> = {}, opts: { limit?: boolean; verified?: boolean } = {}) {
  const gh = fakeGitHub({ repo: 'lab/site', publicKey: rsa.publicKey, files: {
    [ANU]: ANU_TEXT, 'members/2026/Anu Raj.jpg': Buffer.from('old anu photo'), [BEN]: BEN_TEXT, 'content/pi.txt': PI_TEXT,
    'content/pi.jpg': Buffer.from('old pi photo'), 'members/README.md': '# Members\n', ...extraFiles,
  } });
  const db = { jobs: [] as Record<string, unknown>[], calls: [] as { name: string; args: Record<string, unknown> }[], photos: 0 };
  const mails: Mail[] = [];
  const logs: string[] = [];
  const answers: Record<string, (a: Record<string, unknown>) => unknown> = {
    srv_publisher: (a) => {
      const l = LOGINS[a.p_user as string];
      if (!l || opts.verified === false) return { ok: false, reason: 'not_verified' };
      return { ok: true, role: l.role, member: l.member, name: l.name, linked: l.role === 'phd' ? [] : [ANU, BEN] };
    },
    srv_publish_start: (a) => {
      if (opts.limit) return { ok: false, reason: 'limit', wait: 1200 };
      db.jobs.push({ id: JOB, user: a.p_user, summary: a.p_summary, paths: a.p_paths, status: 'committing' });
      return { ok: true, id: JOB };
    },
    srv_publish_done: (a) => {
      const j = db.jobs.find((x) => x.id === a.p_job)!;
      Object.assign(j, { status: a.p_ok ? 'building' : 'failed', commit: a.p_commit, error: a.p_error });
      return { ok: true };
    },
    srv_photo_upload: () => (++db.photos > 3 ? { ok: false, reason: 'limit', wait: 60 } : { ok: true }),
    srv_publish_job: (a) => {
      const j = db.jobs.find((x) => x.id === a.p_job);
      if (!j || (j.user !== a.p_user && LOGINS[a.p_user as string].role === 'phd')) return { ok: false, reason: 'not_found' };
      return { ok: true, job: { id: j.id, status: j.status, summary: j.summary, commit: j.commit ?? null } };
    },
    srv_publish_live: (a) => { db.jobs.find((x) => x.id === a.p_job)!.status = 'live'; return { ok: true }; },
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(API)) return gh.fetch(url.replace(API, 'http://fake-github'), init);
    const m = url.match(/^http:\/\/db\.test\/rest\/v1\/rpc\/(\w+)$/);
    if (m) {
      const args = JSON.parse(String(init?.body));
      db.calls.push({ name: m[1], args });
      if (new Headers(init?.headers).get('apikey') !== 'sb_secret_test') return new Response('{}', { status: 401 });
      return new Response(JSON.stringify(answers[m[1]](args)), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  const deps = { fetch: fetchFn, send: async (m: Mail) => { mails.push(m); }, log: (l: string) => { logs.push(l); } };
  resetGitHubToken();
  return { gh, db, mails, logs, deps, publish: publish(ENV, deps), status: publishStatus(ENV, deps) };
}

async function call(handler: (r: Request) => Promise<Response>, user: string, body: Record<string, unknown>) {
  const res = await handler(new Request('http://fn.test/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vsr-gateway': GATEWAY, authorization: `Bearer ${await token(user)}` },
    body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

const change = (target: unknown, field: string, was: unknown, value: unknown) => ({ target, field, was, value });

// ---- the App's sign-in -------------------------------------------------------------------------------------------

test('the App key from GitHub (PKCS #1) signs tokens GitHub accepts, also when its line breaks were lost', async () => {
  const der = Buffer.from(rsa.privateKey.replace(/-----[^-]+-----|\s/g, ''), 'base64');
  const wrapped = pkcs1ToPkcs8(new Uint8Array(der));
  const viaNode = crypto.createPrivateKey({ key: Buffer.from(wrapped), format: 'der', type: 'pkcs8' });
  assert.equal(viaNode.export({ type: 'pkcs1', format: 'pem' }), rsa.privateKey, 'the wrapped key is the same key');
  for (const pem of [rsa.privateKey, rsa.privateKey.replace(/\n/g, ''), rsa.privateKey.replace(/\n/g, '\\n'), rsa.privateKey.replace(/\n/g, ' ')]) {
    const jwt = await appJwt('12345', pem, Date.now());
    const [h, p, s] = jwt.split('.');
    assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), rsa.publicKey, Buffer.from(s, 'base64url')));
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    assert.equal(claims.iss, '12345');
    assert.equal(claims.exp - claims.iat, 600);
  }
  assert.deepEqual(missingGitHubSettings({ appId: '12345', installationId: '67890', privateKey: rsa.privateKey, repo: 'lab/site', branch: 'main', api: 'https://api.github.com' }), []);
  const bad = missingGitHubSettings({ appId: 'x', installationId: '', privateKey: 'nope', repo: 'lab', branch: '../x', api: 'https://evil.example' });
  assert.equal(bad.length, 6);
  // only the real GitHub, or a fake one on this computer
  assert.deepEqual(missingGitHubSettings({ appId: '1', installationId: '2', privateKey: rsa.privateKey, repo: 'a/b', branch: 'main', api: 'http://api.github.com' }), ['GITHUB_API']);
});

test('a kept App token that GitHub no longer takes is swapped for a new one, once', async () => {
  const w = world();
  const tokens = () => w.gh.calls.filter((c) => c === 'POST /app/installations/67890/access_tokens').length;
  assert.equal((await call(w.publish, PHD, { action: 'read', target: { member: 'me' } })).status, 200);
  assert.equal((await call(w.publish, PHD, { action: 'read', target: { member: 'me' } })).status, 200);
  assert.equal(tokens(), 1, 'the token is kept between requests');
  w.gh.revokeTokens(); // GitHub takes the token back (for example, the App's key was changed)
  const r = await call(w.publish, PHD, { action: 'read', target: { member: 'me' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(tokens(), 2, 'one new token');
});

test('nothing happens until GitHub is set up: "Publishing is not set up yet."', async () => {
  const w = world();
  const handler = publish({ ...ENV, GITHUB_APP_PRIVATE_KEY: '' }, w.deps);
  const r = await call(handler, PHD, { action: 'read', target: { member: 'me' } });
  assert.equal(r.status, 503);
  assert.equal(r.body.message, 'Publishing is not set up yet.');
  assert.equal(w.gh.calls.length, 0);
  // the log says which setting to type again, never a value
  assert.ok(w.logs.some((l) => / not set up: GITHUB_APP_PRIVATE_KEY \(the \.pem file's text\)$/.test(l)), w.logs.join('\n'));
  assert.ok(!w.logs.some((l) => l.includes('BEGIN') || l.includes(ENV.GITHUB_APP_ID as string)));
});

test('only the gatekeeper is let in, and only a login that passed the email check', async () => {
  const w = world();
  const res = await w.publish(new Request('http://fn.test/publish', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"read"}' }));
  assert.equal(res.status, 401);
  const w2 = world({}, { verified: false });
  const r = await call(w2.publish, PHD, { action: 'read', target: { member: 'me' } });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'code_needed');
  assert.equal(w2.gh.calls.length, 0, 'GitHub is not even asked');
});

// ---- reading for the editor ------------------------------------------------------------------------------------------

test('the editor gets the profile as it is on GitHub now, and only the fields this person may change', async () => {
  const w = world();
  const own = await call(w.publish, PHD, { action: 'read', target: { member: 'me' } });
  assert.equal(own.status, 200);
  assert.equal(own.body.name, 'Anu Raj');
  assert.deepEqual(own.body.values, { from: '', about: 'Works on light.', email: '', website: '', award: ['First prize'], alias: [], showid: '', focus: '' });
  assert.equal(own.body.photo, w.gh.filesAt().get('members/2026/Anu Raj.jpg').sha);
  // the Submaster on someone else's profile: details, Now and Thesis, but not Anu's own "Show ID" choice
  const other = await call(w.publish, SUB, { action: 'read', target: { member: cardOf('Anu Raj', ANU) } });
  assert.deepEqual((other.body.fields as { key: string }[]).map((f) => f.key), ['from', 'about', 'email', 'website', 'award', 'alias', 'focus', 'now', 'thesis']);
  // a PhD on someone else's profile, or on the PI page: no
  for (const target of [{ member: cardOf('Ben Joy', BEN) }, { pi: true }]) {
    const r = await call(w.publish, PHD, { action: 'read', target });
    assert.equal(r.status, 403);
  }
  const pi = await call(w.publish, MASTER, { action: 'read', target: { pi: true } });
  assert.deepEqual((pi.body.values as Record<string, unknown>).interest, ['Light', 'Heat']);
  // the Master has no member file of their own
  assert.equal((await call(w.publish, MASTER, { action: 'read', target: { member: 'me' } })).body.error, 'no_profile');
});

test('who may change what (C3): own details for everyone, any member for the Master and Submaster, the PI page for the Master', () => {
  const caller = (role: 'master' | 'submaster' | 'phd') => ({ user: 'u', email: 'e', role, member: role === 'master' ? null : 'x', name: 'n', linked: [] });
  assert.deepEqual(editable(caller('phd'), { kind: 'member', own: true, linked: true }), ['from', 'about', 'email', 'website', 'award', 'alias', 'showid', 'focus']);
  assert.deepEqual(editable(caller('phd'), { kind: 'member', own: false, linked: false }), []);
  assert.deepEqual(editable(caller('phd'), { kind: 'pi', own: false, linked: false }), []);
  assert.deepEqual(editable(caller('submaster'), { kind: 'pi', own: false, linked: false }), []);
  assert.ok(editable(caller('submaster'), { kind: 'member', own: false, linked: false }).includes('showid'), 'a member without a login cannot choose themselves');
  assert.ok(!editable(caller('master'), { kind: 'member', own: false, linked: true }).includes('showid'), 'with a login, it is their own choice');
  assert.equal(editable(caller('master'), { kind: 'pi', own: false, linked: false }).length, 15);
  for (const role of ['master', 'submaster', 'phd'] as const) {
    for (const f of ['name', 'role', 'id', 'joined', 'left']) {
      assert.ok(!editable(caller(role), { kind: 'member', own: true, linked: true }).includes(f), `${role} cannot change ${f} here (Stage 7)`);
    }
  }
});

// ---- publishing --------------------------------------------------------------------------------------------------------

test('a PhD changes their own profile: one commit, field by field, by the App, with them as co-author (PUB-2, PUB-5)', async () => {
  const w = world();
  const before = w.gh.commitCount();
  const r = await call(w.publish, PHD, { action: 'publish', changes: [
    change({ member: 'me' }, 'about', 'Works on light.', 'Works on light and\n\nheat.'),
    change({ member: 'me' }, 'award', ['First prize'], ['First prize', 'Best poster']),
    change({ member: 'me' }, 'from', '', 'Kerala'),
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'building');
  assert.equal(r.body.commit, w.gh.head());
  assert.equal(w.gh.commitCount(), before + 1, 'exactly one commit');
  assert.equal(w.gh.read(ANU), '# Anu\'s profile\nName: Anu Raj\nRole: PhD Scholar\nID: P26001\nJoined: August 2026\nAbout: Works on light and\n\nheat.\nAward: First prize\nAward: Best poster\nFrom: Kerala\n');
  assert.equal(w.gh.read(BEN), BEN_TEXT, 'nothing else changed');
  const message = w.gh.commit().message;
  assert.equal(message, 'Website: Anu Raj updated Anu Raj (About, Awards, From)\n\n- Anu Raj: About, Awards, From\n\nCo-authored-by: Anu Raj <website-login@vsr-lab.invalid>\n');
  assert.deepEqual(w.db.jobs[0], { id: JOB, user: PHD, summary: 'Anu Raj updated Anu Raj (About, Awards, From)', paths: [ANU], status: 'building', commit: w.gh.head(), error: null });
  assert.equal(w.mails.length, 0);
  // the App's token was asked for this repository and its files only (the fake GitHub refuses anything else)
  assert.ok(w.gh.calls.includes('POST /app/installations/67890/access_tokens'));
});

test('a PhD cannot change someone else, the PI page, or fields that are not theirs to change', async () => {
  const w = world();
  const cases: [unknown, string, number][] = [
    [change({ member: cardOf('Ben Joy', BEN) }, 'about', '', 'x'), 'not_allowed', 403],
    [change({ pi: true }, 'bio', 'Leads the lab.', 'x'), 'not_allowed', 403],
    [change({ member: 'me' }, 'now', '', 'Professor'), 'not_allowed', 403],
    [change({ member: 'me' }, 'role', 'PhD Scholar', 'Master'), 'bad_input', 400],
    [change({ member: 'me' }, 'left', '', 'June 2030'), 'bad_input', 400],
    [{ target: { path: ANU }, field: 'about', was: '', value: 'x' }, 'bad_input', 400],
    [change({ member: '../../etc/passwd' }, 'about', '', 'x'), 'bad_input', 400],
  ];
  for (const [c, error, status] of cases) {
    const r = await call(w.publish, PHD, { action: 'publish', changes: [c] });
    assert.equal(r.status, status, JSON.stringify(c));
    assert.equal(r.body.error, error);
  }
  assert.equal(w.gh.commitCount(), 1, 'no commit');
  assert.equal(w.db.jobs.length, 0, 'no job');
});

test('values are checked: email, web address, lengths, control characters, lists', async () => {
  const w = world();
  const bad: [string, unknown, unknown][] = [
    ['email', '', 'not an email'], ['website', '', 'javascript:alert(1)'], ['website', '', 'ftp://x.org'],
    ['from', '', 'x'.repeat(101)], ['about', 'Works on light.', 'a\u0007b'], ['award', ['First prize'], 'not a list'],
    ['award', ['First prize'], Array(21).fill('a')], ['showid', '', 'maybe'], ['focus', '', 'url(x)'],
    ['about', 'Works on light.', 'ok\n\nName: Someone Else'],
  ];
  for (const [field, was, value] of bad) {
    const r = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, field, was, value)] });
    assert.equal(r.status, 400, `${field}: ${JSON.stringify(value)}`);
  }
  assert.equal(w.gh.commitCount(), 1);
  // good ones, tidied: spaces, the choice's case
  const ok = await call(w.publish, PHD, { action: 'publish', changes: [
    change({ member: 'me' }, 'email', '', '  anu@iisertvm.ac.in '), change({ member: 'me' }, 'website', '', 'https://example.org/anu'),
    change({ member: 'me' }, 'showid', '', 'No'), change({ member: 'me' }, 'focus', '', '50% 30%'),
  ] });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.match(w.gh.read(ANU)!, /\nEmail: anu@iisertvm\.ac\.in\nWebsite: https:\/\/example\.org\/anu\nShow ID: no\nFocus: 50% 30%\n$/);
});

test('an edit made on GitHub in the meantime is never overwritten (PUB-6)', async () => {
  const w = world();
  // someone changes Anu's About on GitHub after Anu opened the editor
  w.gh.edit({ [ANU]: ANU_TEXT.replace('Works on light.', 'Works on light (edited on GitHub).') });
  const r = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'about', 'Works on light.', 'Mine.')] });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'changed');
  assert.deepEqual(r.body.conflicts, [{ profile: 'Anu Raj', field: 'About' }]);
  assert.match(w.gh.read(ANU)!, /edited on GitHub/);
  assert.equal(w.db.jobs.length, 0);
  // a different field changed on GitHub: both changes stay
  w.gh.edit({ [ANU]: w.gh.read(ANU)!.replace('Award: First prize', 'Award: First prize (2026)') });
  const ok = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'from', '', 'Kerala')] });
  assert.equal(ok.status, 200);
  assert.match(w.gh.read(ANU)!, /Award: First prize \(2026\)\nFrom: Kerala\n$/);
});

test('if main moves while publishing, it starts again on the newest files; after 3 retries it gives up (PUB-2)', async () => {
  const w = world();
  let moves = 1;
  w.gh.hooks.beforeMove = async () => { if (moves-- > 0) { w.gh.hooks.beforeMove = null; w.gh.edit({ 'content/news.txt': 'Title: New\n' }); } };
  const r = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'from', '', 'Kerala')] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(w.gh.read('content/news.txt'), 'Title: New\n', 'the other commit is kept');
  assert.match(w.gh.read(ANU)!, /From: Kerala/);
  assert.ok(w.logs.some((l) => /main moved, starting again \(1\)/.test(l)));
  // main keeps moving: 4 tries, then "busy", the job failed and the person told by email (C11)
  const w2 = world();
  let n = 0;
  w2.gh.hooks.beforeMove = async () => { w2.gh.edit({ 'content/news.txt': `Title: ${n++}\n` }); };
  const r2 = await call(w2.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'from', '', 'Kerala')] });
  assert.equal(r2.status, 503);
  assert.equal(r2.body.error, 'busy');
  assert.equal(n, 4);
  assert.equal(w2.db.jobs[0].status, 'failed');
  assert.equal(w2.mails.length, 1);
  assert.match(w2.mails[0].subject, /was not published/);
  assert.doesNotMatch(w2.gh.read(ANU)!, /Kerala/);
});

test('a branch rule that stops the App, GitHub being down, and the hourly limit: nothing changes, and it says why', async () => {
  const w = world();
  w.gh.hooks.refuseMoves = true;
  const r = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'from', '', 'Kerala')] });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'refused');
  assert.equal(w.db.jobs[0].status, 'failed');
  assert.equal(w.mails.length, 1);
  const w2 = world();
  w2.gh.hooks.failNext = (method: string, path: string) => method === 'POST' && path.endsWith('/git/trees');
  const r2 = await call(w2.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'from', '', 'Kerala')] });
  assert.equal(r2.status, 502);
  assert.equal(r2.body.error, 'github');
  assert.equal(w2.db.jobs[0].status, 'failed');
  const w3 = world({}, { limit: true });
  const r3 = await call(w3.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'from', '', 'Kerala')] });
  assert.equal(r3.status, 429);
  assert.equal(r3.body.wait, 1200);
  assert.equal(w3.gh.commitCount(), 1);
});

test('asking for what the file already says publishes nothing', async () => {
  const w = world();
  const r = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'about', 'Works on light.', ' Works on  light. ')] });
  assert.deepEqual(r.body, { status: 'unchanged' });
  assert.equal(w.db.jobs.length, 0);
  assert.equal(w.gh.commitCount(), 1);
});

test('a publish sent again (its answer was lost on the way) is not a clash: what GitHub already says is left alone', async () => {
  const w = world();
  const ask = { action: 'publish', changes: [change({ member: 'me' }, 'about', 'Works on light.', 'Mine.'), change({ member: 'me' }, 'from', '', 'Kerala')] };
  const first = await call(w.publish, PHD, ask);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const commits = w.gh.commitCount();
  const again = await call(w.publish, PHD, ask);
  assert.deepEqual(again.body, { status: 'unchanged' }, 'not "someone changed this on GitHub"');
  assert.equal(w.gh.commitCount(), commits, 'no second commit');
  assert.equal(w.db.jobs.length, 1);
  // one part already there and one new: only the new part goes
  const more = await call(w.publish, PHD, { action: 'publish', changes: [
    change({ member: 'me' }, 'about', 'Works on light.', 'Mine.'),
    change({ member: 'me' }, 'award', ['First prize'], ['First prize', 'Best poster']),
  ] });
  assert.equal(more.status, 200, JSON.stringify(more.body));
  assert.match(w.gh.commit().message, /^Website: Anu Raj updated Anu Raj \(Awards\)\n/);
  // a different text on GitHub is still a clash
  w.gh.edit({ [ANU]: w.gh.read(ANU)!.replace('About: Mine.', 'About: Edited on GitHub.') });
  const clash = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'about', 'Mine.', 'Mine, again.')] });
  assert.equal(clash.status, 409);
});

test('the Submaster changes another member and the Master the PI page; both appear in the commit title', async () => {
  const w = world();
  const r = await call(w.publish, SUB, { action: 'publish', changes: [
    change({ member: cardOf('Anu Raj', ANU) }, 'thesis', '', 'Light in molecules'),
    change({ member: 'me' }, 'about', '', 'Project on heat.'),
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(w.gh.read(ANU)!, /Thesis: Light in molecules\n$/);
  assert.equal(w.gh.read(BEN), 'Name: Ben Joy\r\nRole: BS-MS Major Project Student\r\nJoined: August 2025\r\nFrom: Kerala\r\nAbout: Project on heat.\r\n', 'Windows line endings kept');
  assert.equal(w.db.jobs[0].summary, 'Ben Joy updated Anu Raj (Thesis) and 1 more');
  // the Submaster cannot change Anu's own "Show ID" choice (Anu has a login)
  const r2 = await call(w.publish, SUB, { action: 'publish', changes: [change({ member: cardOf('Anu Raj', ANU) }, 'showid', '', 'no')] });
  assert.equal(r2.status, 403);
  const pi = await call(w.publish, MASTER, { action: 'publish', changes: [
    change({ pi: true }, 'interest', ['Light', 'Heat'], ['Heat', 'Light', 'Sound']), change({ pi: true }, 'bio', 'Leads the lab.', 'Leads the VSR lab.'),
  ] });
  assert.equal(pi.status, 200);
  assert.equal(w.gh.read('content/pi.txt'), 'Name: Dr. A Person\nShort: Dr. A\nBio: Leads the VSR lab.\nInterest: Heat\nInterest: Light\nInterest: Sound\n');
  assert.match(w.gh.commit().message, /^Website: Dr\. A updated the PI page \(Research interests, Bio\)/);
});

test('a member card that no longer matches (renamed on GitHub) is refused, never guessed', async () => {
  const w = world();
  const card = cardOf('Anu Raj', ANU);
  w.gh.edit({ [ANU]: ANU_TEXT.replace('Name: Anu Raj', 'Name: Anu R. Menon') });
  const r = await call(w.publish, SUB, { action: 'publish', changes: [change({ member: card }, 'from', '', 'Kerala')] });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'changed');
  // the card of a file that is not a member file at all
  const readme = await call(w.publish, SUB, { action: 'read', target: { member: cardOf('members', 'members/README.md') } });
  assert.equal(readme.status, 409);
});

// ---- photos ------------------------------------------------------------------------------------------------------------

async function photoWithHiddenData(width = 300, height = 400) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 60 } } })
    .jpeg({ quality: 80 })
    .withExif({ IFD0: { Copyright: 'secret place', Artist: 'camera owner' } })
    .toBuffer();
}

test('a photo is checked again and cleaned on the server: hidden data cut out, size and pixels limited (PUB-4)', async () => {
  const withExif = await photoWithHiddenData();
  assert.ok(withExif.includes(Buffer.from('secret place')));
  const clean = cleanJpeg(new Uint8Array(withExif));
  assert.equal(clean.width, 300);
  assert.equal(clean.height, 400);
  const out = Buffer.from(clean.bytes);
  assert.ok(!out.includes(Buffer.from('secret place')) && !out.includes(Buffer.from('Exif')), 'EXIF is gone');
  const meta = await sharp(out).metadata();
  assert.equal(meta.width, 300, 'still a picture that opens');
  assert.equal(meta.exif, undefined);
  // anything after the picture's end is cut off too
  const tail = cleanJpeg(new Uint8Array(Buffer.concat([withExif, Buffer.from('PK hidden zip')])));
  assert.ok(!Buffer.from(tail.bytes).includes(Buffer.from('PK hidden')));
  const progressive = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123456' } }).jpeg({ progressive: true }).toBuffer();
  assert.equal(cleanJpeg(new Uint8Array(progressive)).width, 64);
  const big = await sharp({ create: { width: 2001, height: 10, channels: 3, background: '#000' } }).jpeg().toBuffer();
  assert.throws(() => cleanJpeg(new Uint8Array(big)), BadPhoto);
  assert.throws(() => cleanJpeg(new Uint8Array(Buffer.from('<svg onload=alert(1)>'.padEnd(200)))), BadPhoto);
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).png().toBuffer();
  assert.throws(() => cleanJpeg(new Uint8Array(png)), BadPhoto);
  assert.throws(() => cleanJpeg(new Uint8Array(withExif.subarray(0, withExif.length - 40))), BadPhoto);
  assert.throws(() => cleanJpeg(new Uint8Array(1_572_865).fill(0xff)), /1\.5 MB/);
});

test('a new photo replaces the old one (whatever it was called) in the same commit as the text changes', async () => {
  const w = world({ 'members/2025/benjoy-photo.png': Buffer.from('ben fuzzy photo') });
  const up = await call(w.publish, SUB, { action: 'photo', data: (await photoWithHiddenData()).toString('base64') });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const photo = up.body.photo as { sha: string; sig: string };
  const stored = w.gh.filesAt();
  assert.ok(!stored.has('members/2025/Ben Joy.jpg'), 'stored at GitHub, but in no commit yet');
  const read = await call(w.publish, SUB, { action: 'read', target: { member: 'me' } });
  assert.equal(read.body.photo, stored.get('members/2025/benjoy-photo.png').sha, 'the photo the build pairs with Ben');
  const r = await call(w.publish, SUB, { action: 'publish', changes: [
    { target: { member: 'me' }, was: read.body.photo, photo }, change({ member: 'me' }, 'focus', '', 'top'),
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const files = w.gh.filesAt();
  assert.ok(!files.has('members/2025/benjoy-photo.png'), 'the old photo is gone');
  assert.equal(files.get('members/2025/Ben Joy.jpg').sha, photo.sha);
  assert.ok(!w.gh.bytes('members/2025/Ben Joy.jpg').includes(Buffer.from('secret place')));
  assert.deepEqual(w.db.jobs[0].paths, ['members/2025/Ben Joy.jpg', BEN, 'members/2025/benjoy-photo.png'].sort());
  assert.match(w.gh.commit().message, /\(Photo, Photo focus\)|\(Photo focus, Photo\)/);
  // the same photo sent again (its answer was lost on the way): nothing to do, and not a clash
  const resent = await call(w.publish, SUB, { action: 'publish', changes: [{ target: { member: 'me' }, was: read.body.photo, photo }] });
  assert.deepEqual(resent.body, { status: 'unchanged' });
  // removing a photo; the website then shows the initials again
  const anu = await call(w.publish, PHD, { action: 'read', target: { member: 'me' } });
  const rm = await call(w.publish, PHD, { action: 'publish', changes: [{ target: { member: 'me' }, was: anu.body.photo, photo: null }] });
  assert.equal(rm.status, 200);
  assert.ok(!w.gh.filesAt().has('members/2026/Anu Raj.jpg'));
  const rmAgain = await call(w.publish, PHD, { action: 'publish', changes: [{ target: { member: 'me' }, was: anu.body.photo, photo: null }] });
  assert.deepEqual(rmAgain.body, { status: 'unchanged' });
});

test('photos: only signed ones, never someone else\'s signature, the "was" checked, the PI page keeps a photo, and a limit', async () => {
  const w = world();
  const up = await call(w.publish, PHD, { action: 'photo', data: (await photoWithHiddenData(50, 50)).toString('base64') });
  const photo = up.body.photo as { sha: string; sig: string };
  const anuPhoto = w.gh.filesAt().get('members/2026/Anu Raj.jpg').sha;
  // a signature made for Anu does not work for Ben
  const other = await call(w.publish, SUB, { action: 'publish', changes: [{ target: { member: 'me' }, was: null, photo }] });
  assert.equal(other.status, 400);
  const forged = await call(w.publish, PHD, { action: 'publish', changes: [{ target: { member: 'me' }, was: anuPhoto, photo: { sha: photo.sha, sig: '0'.repeat(64) } }] });
  assert.equal(forged.status, 400);
  const stale = await call(w.publish, PHD, { action: 'publish', changes: [{ target: { member: 'me' }, was: null, photo }] });
  assert.equal(stale.status, 409);
  const piUp = await call(w.publish, MASTER, { action: 'photo', data: (await photoWithHiddenData(60, 60)).toString('base64') });
  const piPhoto = w.gh.filesAt().get('content/pi.jpg').sha;
  const noPi = await call(w.publish, MASTER, { action: 'publish', changes: [{ target: { pi: true }, was: piPhoto, photo: null }] });
  assert.equal(noPi.status, 400);
  const newPi = await call(w.publish, MASTER, { action: 'publish', changes: [{ target: { pi: true }, was: piPhoto, photo: piUp.body.photo }] });
  assert.equal(newPi.status, 200);
  assert.equal(w.gh.filesAt().get('content/pi.jpg').sha, (piUp.body.photo as { sha: string }).sha);
  const notJpeg = await call(w.publish, PHD, { action: 'photo', data: Buffer.from('hello').toString('base64') });
  assert.equal(notJpeg.status, 400);
  assert.equal(notJpeg.body.error, 'bad_photo');
  // the fake database allows 3 photos an hour in this test
  const limited = await call(w.publish, PHD, { action: 'photo', data: (await photoWithHiddenData(20, 20)).toString('base64') });
  assert.equal(limited.status, 429);
});

test('a file that names its photo in a "Photo:" line keeps it: such a photo is changed on GitHub', async () => {
  const w = world({ 'members/2024/Cy Doe.txt': 'Name: Cy Doe\nRole: PhD Scholar\nPhoto: ../shared/cy.jpg\n' });
  const cy = cardOf('Cy Doe', 'members/2024/Cy Doe.txt');
  const up = await call(w.publish, MASTER, { action: 'photo', data: (await photoWithHiddenData()).toString('base64') });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const r = await call(w.publish, MASTER, { action: 'publish', changes: [{ target: { member: cy }, was: null, photo: up.body.photo }] });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'photo_line');
  // taking away a photo the website does not show is nothing to do
  const none = await call(w.publish, MASTER, { action: 'publish', changes: [{ target: { member: cy }, was: null, photo: null }] });
  assert.deepEqual(none.body, { status: 'unchanged' });
});

// ---- status ------------------------------------------------------------------------------------------------------------

test('publish-status: "live" once the website that answers carries the commit (PUB-3); others\' jobs stay private', async () => {
  const w = world();
  const r = await call(w.publish, PHD, { action: 'publish', changes: [change({ member: 'me' }, 'from', '', 'Kerala')] });
  const commit = r.body.commit as string;
  const older = w.gh.commit().parents[0];
  let s = await call(w.status, PHD, { action: 'status', id: JOB, build: older });
  assert.equal((s.body.job as { status: string }).status, 'building', 'the website still shows the version before');
  const later = w.gh.edit({ 'content/news.txt': 'Title: Later\n' });
  s = await call(w.status, PHD, { action: 'status', id: JOB, build: later });
  assert.equal((s.body.job as { status: string }).status, 'live', 'a later version carries it too');
  assert.equal(w.db.jobs[0].status, 'live');
  // the Submaster sees everyone's; another PhD would not (the database decides: srv_publish_job)
  assert.equal((await call(w.status, SUB, { action: 'status', id: JOB })).status, 200);
  assert.equal((await call(w.status, PHD, { action: 'status', id: 'f0000000-0000-4000-8000-000000000000' })).status, 404);
  assert.equal(commit.length, 40);
});

// ---- shared pieces -----------------------------------------------------------------------------------------------------

test('the commit title and message: short, plain, with the person as co-author', () => {
  assert.equal(summaryOf('Dr. Siva', [{ name: 'Sharan B', labels: ['About'] }]), 'Dr. Siva updated Sharan B (About)');
  const long = summaryOf('X', [{ name: 'N'.repeat(300), labels: ['About'] }]);
  assert.ok(long.length <= 200);
  const m = commitMessage('Evil\nCo-authored-by: x', [{ name: 'A\u0000B', labels: ['About'] }]);
  assert.equal(m.split('\n').filter((l) => l.startsWith('Co-authored-by:')).length, 1, 'a name cannot add lines');
});

test('photos pair with member files the same way in the build and in the publish function', () => {
  assert.equal(String(IMAGE_FILE), String(IMAGE_EXT));
  const texts: Record<string, string> = { 'Kota Janardhana Sai.txt': 'Name: Kota Janardhana Sai\n', 'Anu Raj.txt': 'Name: Anu Raj\n', 'Z.txt': 'Name: Zed\n' };
  const pairs = pairMemberFiles(['janardhan.jpg', 'Anu Raj.txt', 'Anu Raj.png', 'Kota Janardhana Sai.txt', '_TEMPLATE.txt', 'README.md', 'loose.jpg', 'Z.txt'], (n: string) => texts[n]);
  assert.deepEqual(pairs, [['Anu Raj.txt', 'Anu Raj.png'], ['Kota Janardhana Sai.txt', 'janardhan.jpg'], ['Z.txt', 'loose.jpg']]);
  // the build really uses it
  assert.match(fs.readFileSync('scripts/build.mjs', 'utf8'), /pairMemberFiles\(/);
});
