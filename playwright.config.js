// End-to-end tests: the built site (_site/) in a real browser, on a computer and a phone, dark and light.
// Run: npm run build && npm run test:e2e
// Against another copy of the site, for example the Cloudflare one on this computer (`npx wrangler dev`) or the
// test site: E2E_BASE=http://127.0.0.1:8787/ npm run test:e2e (the address must end with /).
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT) || 4173;
const LOCAL = `http://127.0.0.1:${PORT}/VSR-Website/`; // the GitHub Pages layout: the site lives in /VSR-Website/
const BASE = process.env.E2E_BASE || LOCAL;
if (!BASE.endsWith('/')) throw new Error('E2E_BASE must end with /');

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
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
  // the little local server, unless the tests run against another copy (E2E_BASE)
  webServer: process.env.E2E_BASE ? undefined : {
    command: `node scripts/serve.mjs`,
    env: { PORT: String(PORT) },
    url: LOCAL,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
