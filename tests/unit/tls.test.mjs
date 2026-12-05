// Unit tests for the TLS version probe (scripts/lib/tls.mjs) that the header check uses on real Cloudflare
// addresses. Two servers on this computer stand in for Cloudflare: one still accepts TLS 1.0 and 1.1 (as workers.dev
// does), one refuses them (as the lab's domain must). The test certificate is made with openssl for this run only,
// in a temporary folder, and deleted at the end. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { tlsVersion } from '../../scripts/lib/tls.mjs';

let dir = null;
try {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsr-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
} catch {
  dir = null;
}
const skip = dir ? false : 'openssl is not installed here';

async function server(options) {
  const key = fs.readFileSync(path.join(dir, 'key.pem'));
  const cert = fs.readFileSync(path.join(dir, 'cert.pem'));
  const s = tls.createServer({ key, cert, ...options }, (socket) => socket.end());
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  return s;
}

test('a server that still accepts TLS 1.0 and 1.1 (as workers.dev does) is reported as accepting them', { skip }, async () => {
  const s = await server({ minVersion: 'TLSv1', ciphers: 'DEFAULT@SECLEVEL=0' });
  try {
    for (const v of ['TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3']) assert.equal((await tlsVersion('127.0.0.1', s.address().port, v)).result, 'accepted', v);
  } finally {
    s.close();
  }
});

test('a server set to TLS 1.2 at least (the lab\'s domain) is reported as refusing 1.0 and 1.1, and offering 1.2 and 1.3', { skip }, async () => {
  const s = await server({ minVersion: 'TLSv1.2' });
  try {
    for (const v of ['TLSv1', 'TLSv1.1']) assert.equal((await tlsVersion('127.0.0.1', s.address().port, v)).result, 'refused', v);
    for (const v of ['TLSv1.2', 'TLSv1.3']) assert.equal((await tlsVersion('127.0.0.1', s.address().port, v)).result, 'accepted', v);
  } finally {
    s.close();
  }
});

test('no answer is never taken for a refusal: a silent server and a closed port are "unknown"', async () => {
  const silent = net.createServer(() => {});
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  const closed = net.createServer();
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const closedPort = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  try {
    assert.equal((await tlsVersion('127.0.0.1', silent.address().port, 'TLSv1', 1500)).result, 'unknown');
    assert.equal((await tlsVersion('127.0.0.1', closedPort, 'TLSv1', 1500)).result, 'unknown');
  } finally {
    silent.close();
  }
});

test.after(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});
