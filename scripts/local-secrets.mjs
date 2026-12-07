// Makes the secrets for the local test copy of the sign-in (the gatekeeper on this computer and the local database's
// server functions), if they are not there yet:
//   supabase/functions/.env      read by the local server functions when the local database starts
//   .dev.vars                    read by `npx wrangler dev` (the gatekeeper); needs the local database running
// Both files are in .gitignore. The values are fresh random ones made on this computer, used only here, and never
// printed. Online secrets are never made by this script: the owner types those in person (docs/SIGN-IN.md).
//
// `npm run auth:start` (scripts/auth-start.mjs) runs this before and after starting the local database with the
// server functions, so both files are ready and the server functions read theirs when they start.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE = path.join(ROOT, 'tools/supabase/node_modules/.bin/supabase');
const DEV_VARS = path.join(ROOT, '.dev.vars');
const FN_ENV = path.join(ROOT, 'supabase/functions/.env');

const random = (n) => crypto.randomBytes(n).toString('base64url');
/** A made-up GitHub App key for the pretend GitHub, on one line (the server functions read "\n" as a line break). */
const testAppKey = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  .privateKey.trim().replace(/\n/g, '\\n');

function read(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

function write(file, vars, note) {
  const text = [`# ${note}`, '# Local test values only (made by scripts/local-secrets.mjs). Never commit this file.',
    ...Object.entries(vars).map(([k, v]) => `${k}=${v}`), ''].join('\n');
  fs.writeFileSync(file, text, { mode: 0o600 });
}

function localStatus() {
  let out = '';
  try {
    out = execFileSync(SUPABASE, ['status', '-o', 'env'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null; // not running
  }
  const vars = {};
  for (const line of out.split('\n')) {
    const m = line.match(/^([A-Z_]+)="(.*)"$/);
    if (m) vars[m[1]] = m[2];
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(vars.API_URL || '')) return null;
  if (!/^sb_publishable_/.test(vars.PUBLISHABLE_KEY || '')) throw new Error('supabase status gave no publishable key');
  return vars;
}

const dev = read(DEV_VARS);
const fn = read(FN_ENV);
// the gatekeeper and the server functions must share the same gateway secret; the server functions' copy wins, so a
// running local database never needs a restart just because .dev.vars was deleted
const strong = (v) => typeof v === 'string' && v.length >= 32;
const gateway = strong(fn.GATEWAY_SECRET) ? fn.GATEWAY_SECRET : strong(dev.GATEWAY_SECRET) ? dev.GATEWAY_SECRET : random(32);

const fnVars = {
  GATEWAY_SECRET: gateway,
  CODE_PEPPER: strong(fn.CODE_PEPPER) ? fn.CODE_PEPPER : random(32),
  MAIL_DRIVER: 'mailpit',
  MAILPIT_URL: 'http://inbucket:8025',
  LAB_NAME: 'VSR Lab',
  LAB_PI_NAME: 'Dr. Siva',
  // publishing (Stage 6) goes to a pretend GitHub on this computer (tests/support/fake-github.mjs, started by the
  // browser tests on port 54399), never to the real one: a made-up App with its own test key, made here once
  GITHUB_APP_ID: '12345',
  GITHUB_APP_INSTALLATION_ID: '67890',
  GITHUB_REPOSITORY: 'lab/site',
  GITHUB_API: 'http://host.docker.internal:54399',
  GITHUB_APP_PRIVATE_KEY: /BEGIN RSA PRIVATE KEY/.test(fn.GITHUB_APP_PRIVATE_KEY || '') ? fn.GITHUB_APP_PRIVATE_KEY : testAppKey(),
};
const changedFn = Object.entries(fnVars).some(([k, v]) => fn[k] !== v);
if (changedFn) write(FN_ENV, fnVars, 'Settings of the local server functions (read when the local database starts).');

const status = localStatus();
if (status) {
  write(DEV_VARS, {
    SESSION_KEY: dev.SESSION_KEY && Buffer.from(dev.SESSION_KEY, 'base64').length === 32 ? dev.SESSION_KEY : crypto.randomBytes(32).toString('base64'),
    GATEWAY_SECRET: gateway,
    SUPABASE_URL: status.API_URL,
    SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
  }, 'Settings of the gatekeeper on this computer (npx wrangler dev).');
  console.log(`Local sign-in settings are ready: ${path.relative(ROOT, FN_ENV)} and ${path.relative(ROOT, DEV_VARS)} (values not shown).`);
  if (changedFn) console.log('The server functions\' settings are new: run npm run auth:start (it restarts the local database once).');
} else {
  console.log(`${path.relative(ROOT, FN_ENV)} is ready (values not shown). Start the local database, then run this again for ${path.relative(ROOT, DEV_VARS)}.`);
}
