// Unit tests for the gatekeeper (worker/src/index.ts). Run: npm run test:worker
// Node runs TypeScript files directly (it ignores the types), so these tests need no build step.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { SECURITY_HEADERS } from '../src/index.ts';

const files = {
  async fetch(request: Request): Promise<Response> {
    return new Response(`file ${new URL(request.url).pathname}`, { status: 200 });
  },
};
const ask = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://vsr.example${path}`, init), { ASSETS: files });

test('every /api/ address answers "not found" as JSON, for any method', async () => {
  for (const [path, method] of [['/api/', 'GET'], ['/api/anything', 'GET'], ['/api/a/b?c=d', 'POST'], ['/api', 'GET'], ['/api/x', 'DELETE']]) {
    const res = await ask(path, { method });
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8');
    assert.deepEqual(Object.keys(await res.json()).sort(), ['error', 'message']);
  }
});

test('answers from /api/ are never stored and carry every security header', async () => {
  const res = await ask('/api/x');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(name), value, name);
  assert.match(res.headers.get('Content-Security-Policy') ?? '', /default-src 'none'/);
});

test('other addresses are handed to the website files untouched', async () => {
  for (const path of ['/', '/people/', '/apis/', '/api-docs', '/js/app.js']) {
    const res = await ask(path);
    assert.equal(await res.text(), `file ${path.split('?')[0]}`);
  }
});

test('the gatekeeper sends the same security headers as the website files (apart from the page policy)', async () => {
  const { securityHeaders } = await import('../../scripts/lib/headers.mjs');
  const files = securityHeaders('x');
  delete files['Content-Security-Policy-Report-Only'];
  const own = { ...SECURITY_HEADERS };
  delete own['Content-Security-Policy'];
  assert.deepEqual(own, files);
});
