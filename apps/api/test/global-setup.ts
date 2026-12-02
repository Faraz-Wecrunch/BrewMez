import { Client } from 'pg';
import { migrate } from '../src/db/migrate.js';
import { TEST_DATABASE_URL } from './db-url.js';

/** Recreates the test database from scratch, then applies every migration. */
export default async function setup(): Promise<void> {
  const url = new URL(TEST_DATABASE_URL);
  const database = url.pathname.slice(1);

  if (!/^[a-z0-9_]+$/.test(database) || !database.endsWith('_test')) {
    throw new Error(`Refusing to reset database "${database}": name must match [a-z0-9_]+_test`);
  }

  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = '/postgres';

  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(
      'select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()',
      [database],
    );
    await admin.query(`drop database if exists "${database}"`);
    await admin.query(`create database "${database}"`);
  } finally {
    await admin.end();
  }

  await migrate(TEST_DATABASE_URL);
}
