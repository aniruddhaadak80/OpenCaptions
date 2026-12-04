import { defineConfig } from '@playwright/test'

/**
 * Loads the built unpacked extension (npm run build:extension first) into Chromium.
 * Extensions need a persistent context, so each spec launches its own; see e2e/fixtures.ts.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  outputDir: '../../test-results/extension',
})
