// Browser tests: the Builder in Chromium, against its own dev server (`vite`).
import { defineConfig } from '@playwright/test';

const port = Number(process.env.BUILDER_TEST_PORT ?? 5173);

export default defineConfig({
  testDir: 'e2e',
  // Playwright empties its output folder on every run: its own, so the Node tests' results
  // (test-results/corpus.json, components.json), which the evidence cites, are kept.
  outputDir: 'test-results/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 1400, height: 900 } },
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' }, testIgnore: /parity/ }],
});
