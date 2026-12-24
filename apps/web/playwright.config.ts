import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// The journeys run against the real builds of every edition. The suite starts its own servers on
// ports of its own, with an empty library in a temporary folder, so it never opens your documents.
const API = 8299;
const WEB = 3299;
const LITE = 3399;
const PLUGIN = 3499;
const local = (port: number) => `http://127.0.0.1:${port}`;
const python = process.env.READER_PYTHON || path.resolve(__dirname, '../api/.venv/bin/python');
const reuseExistingServer = !process.env.CI;
// Kept in the environment, so that the workers of a run share one folder.
const library = (process.env.READER_E2E_DATA ||= mkdtempSync(path.join(tmpdir(), 'slimx-reader-e2e-')));

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  workers: 4,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    // Set READER_CHROMIUM to use an installed Chromium instead of Playwright's own download.
    launchOptions: { executablePath: process.env.READER_CHROMIUM },
  },
  projects: [
    { name: 'standalone', testIgnore: 'plugin.spec.ts', use: { baseURL: local(WEB) } },
    { name: 'browser', testIgnore: 'plugin.spec.ts', use: { baseURL: local(LITE) } },
    { name: 'plugin', testMatch: 'plugin.spec.ts', use: { baseURL: local(PLUGIN) } },
  ],
  webServer: [
    {
      command: `${python} -m uvicorn app.main:app --host 127.0.0.1 --port ${API}`,
      cwd: path.resolve(__dirname, '../api'),
      url: `${local(API)}/api/documents`,
      reuseExistingServer,
      env: {
        READER_DATA_DIR: library,
        READER_CORS_ORIGINS: JSON.stringify([local(WEB)]),
        READER_ENABLE_RAG: 'false',
        READER_ALLOW_CLOUD_PROVIDERS: 'false',
      },
    },
    {
      command: `npm run build && npm exec -- next start -H 127.0.0.1 -p ${WEB}`,
      url: local(WEB),
      reuseExistingServer,
      timeout: 300_000,
      env: { NEXT_PUBLIC_API_BASE_URL: local(API), NEXT_TELEMETRY_DISABLED: '1' },
    },
    {
      command: `npm run build && npm exec -- vite preview --host 127.0.0.1 --port ${LITE} --strictPort`,
      cwd: path.resolve(__dirname, '../web-lite'),
      url: local(LITE),
      reuseExistingServer,
      timeout: 300_000,
    },
    {
      command: `npm run build && node ../web/e2e/support/pluginHost.mjs ${PLUGIN}`,
      cwd: path.resolve(__dirname, '../plugin'),
      url: local(PLUGIN),
      reuseExistingServer,
      timeout: 300_000,
    },
  ],
});
