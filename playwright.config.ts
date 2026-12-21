// End-to-end tests drive the demo in Chromium against a fresh documents
// folder, through the same dev server `npm run dev` starts. The hosted
// project drives a production build through `vite preview`, the server the
// hosted image runs, so the two can never drift apart.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const PORT = 5199
const HOSTED = 5198
// Workers inherit the main process's environment, so one folder is shared.
process.env.GALLEY_E2E_DIR ??= mkdtempSync(join(tmpdir(), 'galley-e2e-'))
process.env.GALLEY_E2E_PAPERS ??= mkdtempSync(join(tmpdir(), 'galley-e2e-papers-'))
process.env.GALLEY_E2E_ACCOUNTS ??= mkdtempSync(join(tmpdir(), 'galley-e2e-accounts-'))
// The engine's start runs for real; the stand-in stops before the first model call.
// Settings → Accounts signs in stand-in CLIs that keep their sign-ins in a home
// of the run's own, never the CLIs or accounts of the machine running the tests.
const env = {
  GALLEY_DIR: process.env.GALLEY_E2E_DIR,
  GALLEY_PAPERS: process.env.GALLEY_E2E_PAPERS,
  GALLEY_CLI: 'tests/e2e/support/engine.mjs',
  GALLEY_ACCOUNT_BIN: resolve('tests/fixtures/accounts/bin'),
  GALLEY_ACCOUNT_HOME: process.env.GALLEY_E2E_ACCOUNTS,
}

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 20_000,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1100, height: 800 },
  },
  projects: [
    { name: 'dev', testIgnore: /hosted\.spec\.ts/, use: { baseURL: `http://127.0.0.1:${PORT}` } },
    { name: 'hosted', testMatch: /hosted\.spec\.ts/, use: { baseURL: `http://127.0.0.1:${HOSTED}` } },
  ],
  webServer: [
    {
      command: `npx vite --host 127.0.0.1 --port ${PORT} --strictPort`,
      url: `http://127.0.0.1:${PORT}`,
      env,
      reuseExistingServer: false,
      stdout: 'ignore',
    },
    {
      command: `npx vite build && npx vite preview --host 127.0.0.1 --port ${HOSTED} --strictPort`,
      url: `http://127.0.0.1:${HOSTED}`,
      env,
      reuseExistingServer: false,
      stdout: 'ignore',
      timeout: 120_000,
    },
  ],
})
