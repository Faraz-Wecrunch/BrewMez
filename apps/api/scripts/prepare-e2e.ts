import { Client } from 'pg';
import { migrate } from '../src/db/migrate.js';
import { pool } from '../src/db/pool.js';
import { seedPulse } from './seed-pulse.js';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error('Set DATABASE_URL');

const database = new URL(DATABASE_URL).pathname.slice(1);
if (!/^[a-z0-9_]+_e2e$/.test(database)) {
  throw new Error(`Refusing to reset "${database}": name must match [a-z0-9_]+_e2e`);
}

/** Run before the e2e API starts: a fresh database, migrations, seed, no first-sign-in screen. */
const adminUrl = new URL(DATABASE_URL);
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

await migrate(DATABASE_URL);
const result = await seedPulse();
console.log(`Seeded e2e database ${database} with ${result.items} items`);
await pool.query('update users set must_change_password = false');
await pool.end();
