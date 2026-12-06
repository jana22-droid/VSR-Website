// npm run auth:start — the local database with the server functions (second-factor, account) and the local
// sign-in secrets, ready for `npm run cloudflare` (the site and the gatekeeper on this computer).
//
// 1. makes supabase/functions/.env if needed (scripts/local-secrets.mjs; values never shown);
// 2. if the local database is already running without the server functions (for example after `npm run db:start`,
//    or after the computer restarted: Docker brings the database back but not the functions), or the functions'
//    settings just changed, it stops the local database first (your data is kept);
// 3. starts it with the server functions;
// 4. makes .dev.vars for the gatekeeper (it needs the running database's address and publishable key).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE = path.join(ROOT, 'tools/supabase/node_modules/.bin/supabase');
const EXCLUDE = 'realtime,storage-api,imgproxy,studio,postgres-meta,logflare,vector,supavisor';
const FN_ENV = path.join(ROOT, 'supabase/functions/.env');

const projectId = (fs.readFileSync(path.join(ROOT, 'supabase/config.toml'), 'utf8').match(/^project_id\s*=\s*"([^"]+)"/m) || [])[1];
if (!projectId) throw new Error('no project_id in supabase/config.toml');

/** Runs a command, showing its output except lines that could hold a key. */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const out = `${r.stdout || ''}${r.stderr || ''}`.split('\n').filter((l) => l && !/key|secret|sb_|eyJ|password/i.test(l));
  if (out.length) console.log(out.join('\n'));
  if (r.status !== 0) process.exit(r.status || 1);
}

function running(name) {
  try {
    return execFileSync('docker', ['ps', '--filter', `name=^${name}$`, '--format', '{{.Names}}'], { encoding: 'utf8' }).trim() === name;
  } catch {
    return false;
  }
}

const before = fs.existsSync(FN_ENV) ? fs.readFileSync(FN_ENV, 'utf8') : '';
run(process.execPath, [path.join(ROOT, 'scripts/local-secrets.mjs')]);
const changed = before !== fs.readFileSync(FN_ENV, 'utf8');

if (running(`supabase_db_${projectId}`) && (!running(`supabase_edge_runtime_${projectId}`) || changed)) {
  console.log(changed
    ? 'The server functions\' settings are new: restarting the local database once (your data is kept).'
    : 'The local database is running without the server functions: restarting it with them (your data is kept).');
  run(SUPABASE, ['stop']);
}
run(SUPABASE, ['start', '-x', EXCLUDE]);
if (!running(`supabase_edge_runtime_${projectId}`)) {
  console.error('The server functions did not start (docker ps shows no edge runtime). See docs/SIGN-IN.md, "If something goes wrong".');
  process.exit(1);
}
run(process.execPath, [path.join(ROOT, 'scripts/local-secrets.mjs')]);
console.log('Ready: the local database and its server functions are running. Next: npm run cloudflare');
