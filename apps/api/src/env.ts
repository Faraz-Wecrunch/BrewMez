import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';

/** Loads the repo-root .env for every entry point (API, migrations, tests). */
export function loadRootEnv(): void {
  loadEnv({ path: resolve(import.meta.dirname, '../../../.env') });
}
