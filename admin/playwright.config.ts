import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/stack.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://${process.env.E2E_HOST ?? '127.0.0.1'}:3100`,
    // Uses the installed Chrome, so no browser has to be downloaded.
    channel: 'chrome',
    viewport: { width: 1360, height: 850 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
