// Shared set-up for the end-to-end tests: the colour theme of each project, and a record of every console error,
// page error and failed request, so each test can require "zero errors".
import { test as base, expect } from '@playwright/test';

export const ROUTES = ['', 'research/', 'funding/', 'people/', 'pi/', 'alumni/', 'publications/', 'collaborators/', 'gallery/', 'news/', 'contact/'];
export const KEY = { '': 'home', 'research/': 'research', 'funding/': 'funding', 'people/': 'people', 'pi/': 'pi', 'alumni/': 'alumni', 'publications/': 'publications', 'collaborators/': 'collaborators', 'gallery/': 'gallery', 'news/': 'news', 'contact/': 'contact' };

export const test = base.extend({
  theme: ['dark', { option: true }],
  errors: async ({ page }, use) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
    page.on('requestfailed', (r) => { if (!/net::ERR_ABORTED/.test(r.failure()?.errorText || '')) errors.push(`request failed: ${r.url()} ${r.failure()?.errorText}`); });
    page.on('response', (r) => { if (r.status() >= 400 && !r.request().isNavigationRequest()) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
    await use(errors);
  },
  page: async ({ page, theme }, use) => {
    await page.addInitScript((t) => { try { localStorage.setItem('vsr-theme', t); } catch { /* storage blocked */ } }, theme);
    await use(page);
  },
});
export { expect };

// the page that is showing (each route is a <section data-page> inside one document)
export const shown = (page) => page.locator('[data-page]:not([hidden])');

// whether this project is a touch phone
export const isPhone = (testInfo) => !!testInfo.project.use.isMobile;
