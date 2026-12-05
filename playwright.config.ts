import { defineConfig, devices } from '@playwright/test';
import {
  E2E_API_PORT,
  E2E_API_URL,
  E2E_DATABASE_URL,
  E2E_OWNER_EMAIL,
  E2E_OWNER_PASSWORD,
  E2E_WEB_PORT,
} from './e2e/env';

// The seed and the flows must agree on the owner credentials.
process.env.E2E_OWNER_EMAIL = E2E_OWNER_EMAIL;
process.env.E2E_OWNER_PASSWORD = E2E_OWNER_PASSWORD;

/**
 * Spec 12.1: three Playwright flows. They run on their own database and ports, started here,
 * so a dev server already on 3000/5173 is never touched.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: `http://localhost:${E2E_WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'pilot', use: { ...devices['Pixel 5'] } }],
  webServer: [
    {
      // The database is rebuilt here, before the API's first health check reaches PostgreSQL.
      command: 'npm run prepare-e2e -w @brewmez/api && npm run start -w @brewmez/api',
      url: `${E2E_API_URL}/healthz`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'development',
        PORT: String(E2E_API_PORT),
        DATABASE_URL: E2E_DATABASE_URL,
        OWNER_EMAIL: E2E_OWNER_EMAIL,
        OWNER_PASSWORD: E2E_OWNER_PASSWORD,
        PUBLIC_BASE_URL: E2E_API_URL,
        IP_HASH_SECRET: 'e2e-ip-hash-secret-value',
        LOG_LEVEL: 'warn',
        TRUST_PROXY: 'false',
      },
    },
    {
      command: 'npm run dev -w @brewmez/web',
      url: `http://localhost:${E2E_WEB_PORT}`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: { VITE_API_TARGET: E2E_API_URL, VITE_PORT: String(E2E_WEB_PORT) },
    },
  ],
});
