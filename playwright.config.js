// End-to-end tests: the built site (_site/) in a real browser, on a computer and a phone, dark and light.
// Run: npm run build && npm run test:e2e
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT) || 4173;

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
    baseURL: `http://127.0.0.1:${PORT}/VSR-Website/`,
    serviceWorkers: 'block',
    trace: 'off',
  },
  projects: [
    { name: 'computer-dark', use: { viewport: { width: 1440, height: 900 }, theme: 'dark' } },
    { name: 'computer-light', use: { viewport: { width: 1440, height: 900 }, theme: 'light' } },
    { name: 'phone-dark', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 }, theme: 'dark' } },
    { name: 'phone-light', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 }, theme: 'light' } },
  ],
  webServer: {
    command: `node scripts/serve.mjs`,
    env: { PORT: String(PORT) },
    url: `http://127.0.0.1:${PORT}/VSR-Website/`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
