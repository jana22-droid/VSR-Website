// Checks the local database from the outside, through its Data API, the way a visitor (or an attacker) holding the
// publishable key would reach it. The key is public by design (build context C1); it is read from `supabase status`
// at run time and never printed. The database tests (supabase/tests) check every rule from the inside; this checks
// what is exposed at all (C6, DB-1, DB-6).
//
// Run: npm run test:db  (needs the local database: npm run db:start)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE = process.env.SUPABASE_BIN || path.join(ROOT, 'tools/supabase/node_modules/.bin/supabase');

function localStatus() {
  const out = execFileSync(SUPABASE, ['status', '-o', 'env'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const vars = {};
  for (const line of out.split('\n')) {
    const m = line.match(/^([A-Z_]+)="(.*)"$/);
    if (m) vars[m[1]] = m[2];
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(vars.API_URL || '')) throw new Error('the local database is not running (npm run db:start)');
  if (!/^sb_publishable_/.test(vars.PUBLISHABLE_KEY || '')) throw new Error('supabase status gave no publishable key');
  return { api: vars.API_URL, key: vars.PUBLISHABLE_KEY };
}

const { api, key } = localStatus();
const visitor = { apikey: key };
let failed = 0;
let passed = 0;

async function call(method, url, headers = {}, body) {
  const res = await fetch(api + url, {
    method,
    headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json };
}

function check(ok, what, detail) {
  if (ok) { passed++; console.log(`ok - ${what}`); }
  else { failed++; console.log(`not ok - ${what}${detail ? ` (${detail})` : ''}`); }
}

const tables = ['profiles', 'presence', 'application_forms', 'applications', 'availability_blocks', 'appointments', 'publish_jobs'];
for (const t of tables) {
  const r = await call('GET', `/rest/v1/${t}?select=*`, visitor);
  check(r.status === 401 && r.json?.code === '42501', `visitor cannot read ${t}`, `HTTP ${r.status} ${r.json?.code}`);
}

const ins = await call('POST', '/rest/v1/applications', visitor,
  { kind: 'phd', applicant_name: 'Spam', answers_enc: '\\x00', answers_iv: '\\x000000000000000000000000', key_version: 1 });
check(ins.status === 401 && ins.json?.code === '42501', 'visitor cannot write an application directly', `HTTP ${ins.status}`);

const upd = await call('PATCH', '/rest/v1/presence?user_id=not.is.null', visitor, { status: 'in' });
check(upd.status === 401 && upd.json?.code === '42501', 'visitor cannot switch a status', `HTTP ${upd.status}`);

for (const t of ['verified_sessions', 'audit_log', 'settings', 'second_factor_codes']) {
  const r = await call('GET', `/rest/v1/${t}?select=*`, { ...visitor, 'accept-profile': 'private' });
  check(r.status === 406 && r.json?.code === 'PGRST106', `the private schema is not exposed (${t})`, `HTTP ${r.status} ${r.json?.code}`);
}

const rpcPrivate = await call('POST', '/rest/v1/rpc/session_ok', { ...visitor, 'content-profile': 'private' }, {});
check(rpcPrivate.status === 406 && rpcPrivate.json?.code === 'PGRST106', 'private helpers cannot be called from outside',
  `HTTP ${rpcPrivate.status} ${rpcPrivate.json?.code}`);

const audit = await call('POST', '/rest/v1/rpc/audit', visitor, { p_action: 'forged' });
check(audit.status === 404 || audit.status === 401, 'the audit function is not reachable from outside', `HTTP ${audit.status}`);

const badges = await call('POST', '/rest/v1/rpc/badges', visitor, {});
check(badges.status === 401 && badges.json?.code === '42501', 'visitor cannot ask for red-dot counts', `HTTP ${badges.status}`);

const sw = await call('POST', '/rest/v1/rpc/set_presence', visitor, { p_status: 'in' });
check(sw.status === 401 && sw.json?.code === '42501', 'visitor cannot use the status switch', `HTTP ${sw.status} ${sw.json?.code}`);

const pres = await call('POST', '/rest/v1/rpc/public_presence', visitor, {});
const keysOk = Array.isArray(pres.json) && pres.json.every((row) =>
  Object.keys(row).sort().join(',') === 'is_master,member_path,since,status');
check(pres.status === 200 && keysOk, 'public status dots: only member file, Master flag, status and since',
  `HTTP ${pres.status}`);

const form = await call('POST', '/rest/v1/rpc/open_form', visitor, { p_kind: 'phd' });
check(form.status === 200 && Array.isArray(form.json), 'open forms can be asked for', `HTTP ${form.status}`);

const gql = await call('POST', '/graphql/v1', visitor, { query: '{ __schema { queryType { name } } }' });
check(!(gql.status === 200 && gql.json?.data), 'GraphQL gives no data (switched off, DB-6)', `HTTP ${gql.status}`);

// The API's self-description lists only what a visitor may use: the two public functions, no table.
const spec = await call('GET', '/rest/v1/', visitor);
const listed = Object.keys(spec.json?.paths || {}).filter((p) => p !== '/').sort().join(',');
check(spec.status === 200 && listed === '/rpc/open_form,/rpc/public_presence'
  && Object.keys(spec.json?.definitions || {}).length === 0,
  'the API description shows only the two public functions', `HTTP ${spec.status}: ${listed}`);

// Without the key: the local gateway passes the request on as a visitor (the hosted one refuses it). The key is
// public (C1), so it is not a protection either way; what matters is that no key never means more than a visitor.
const noKey = await call('GET', '/rest/v1/profiles?select=*');
check(noKey.status === 401 && noKey.json?.code === '42501', 'without the key: no more than a visitor (profiles)',
  `HTTP ${noKey.status} ${noKey.json?.code}`);
const noKeyBadges = await call('POST', '/rest/v1/rpc/badges', {}, {});
check(noKeyBadges.status === 401 && noKeyBadges.json?.code === '42501', 'without the key: no more than a visitor (red dots)',
  `HTTP ${noKeyBadges.status} ${noKeyBadges.json?.code}`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
