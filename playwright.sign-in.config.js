// Sign-in tests (build context D16): the site with signing in switched on, its gatekeeper and the local Supabase, in a
// real browser on a computer and a phone, dark and light. They change the local test accounts, so they only run
// against copies on this computer (tests/sign-in/local.js checks).
//
// Run (docs/SIGN-IN.md, "Tests"):
//   npm run auth:start
//   SIGN_IN=on TURNSTILE_SITE_KEY=1x00000000000000000000AA npm run build
//   npx wrangler dev            (in a second window; leave it running)
//   npm run test:sign-in
import { defineConfig, devices } from '@playwright/test';

const BASE = process.env.SIGN_IN_BASE || 'http://127.0.0.1:8787/';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/$/.test(BASE)) throw new Error('SIGN_IN_BASE must be a copy on this computer, ending with /');

export default defineConfig({
  testDir: 'tests/sign-in',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  // one test at a time: the tests share the local test accounts and their sign-in records
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-sign-in' }]] : 'list',
  outputDir: 'test-results-sign-in',
  use: {
    baseURL: BASE,
    serviceWorkers: 'block',
    trace: 'off',
  },
  projects: [
    { name: 'computer-dark', use: { viewport: { width: 1440, height: 900 }, theme: 'dark' } },
    { name: 'computer-light', use: { viewport: { width: 1440, height: 900 }, theme: 'light' } },
    { name: 'phone-dark', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 }, theme: 'dark' } },
    { name: 'phone-light', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 }, theme: 'light' } },
  ],
});
