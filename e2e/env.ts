export const E2E_API_PORT = 3100;
export const E2E_WEB_PORT = 5273;
export const E2E_API_URL = `http://localhost:${E2E_API_PORT}`;
export const E2E_WEB_URL = `http://localhost:${E2E_WEB_PORT}`;
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/brewmez_e2e';
export const E2E_OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@pulse.local';
export const E2E_OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'pilot-e2e-password';
