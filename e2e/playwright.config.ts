import { defineConfig, devices } from '@playwright/test';
import { API_PORT, WEB_PORT, WEB_URL } from './settings';

/**
 * Starts its own API (on a fresh `traffic_e2e` database) and a production build
 * of the web app, on ports that do not clash with `npm run dev`.
 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: WEB_URL, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: [
    {
      command: 'npx tsx e2e/start-api.ts',
      cwd: '..',
      url: `http://localhost:${API_PORT}/api/v1/health`,
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      command: `npm run build -w @trf/web && npm run start -w @trf/web -- --port ${WEB_PORT}`,
      url: WEB_URL,
      cwd: '..',
      timeout: 240_000,
      reuseExistingServer: false,
      env: {
        API_URL: `http://localhost:${API_PORT}`,
        NEXT_DIST_DIR: '.next-e2e',
      },
    },
  ],
});
