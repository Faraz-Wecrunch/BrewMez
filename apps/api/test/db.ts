import { Pool } from 'pg';
import { TEST_DATABASE_URL } from './db-url.js';

export const testPool = new Pool({ connectionString: TEST_DATABASE_URL, max: 2 });

export async function resetDb(): Promise<void> {
  const { rows } = await testPool.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'",
  );
  if (rows.length === 0) return;
  const tables = rows.map((row) => `"${row.tablename}"`).join(', ');
  await testPool.query(`truncate ${tables} restart identity cascade`);
}
