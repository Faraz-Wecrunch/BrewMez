#!/usr/bin/env node
/**
 * Section 11.9: proves a backup restores. Dumps DATABASE_URL, restores into a scratch database,
 * compares row counts of the key tables, then drops the scratch database.
 *
 * Env: DATABASE_URL (default postgres://postgres:postgres@localhost:5432/brewmez),
 *      PG_BIN (directory with pg_dump/pg_restore, when they are not on PATH).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/brewmez';
const TARGET_TABLES = [
  'brands',
  'branches',
  'users',
  'items',
  'item_sizes',
  'orders',
  'order_items',
  'table_sessions',
  'payments',
  'audit_log',
];

const url = new URL(DATABASE_URL);
const source = url.pathname.slice(1);
const scratch = `${source}_restore_check`;
if (!/^[a-z0-9_]+$/.test(source)) {
  throw new Error(`Refusing to work with database name "${source}"`);
}

const bin = process.env.PG_BIN;
const tool = (name) => {
  const file = `${name}${process.platform === 'win32' ? '.exe' : ''}`;
  if (!bin) return file;
  const path = join(bin, file);
  if (!existsSync(path)) throw new Error(`${path} not found`);
  return path;
};

const adminUrl = new URL(DATABASE_URL);
adminUrl.pathname = '/postgres';
const env = {
  ...process.env,
  PGPASSWORD: decodeURIComponent(url.password),
  PGSSLMODE: url.searchParams.get('sslmode') ?? process.env.PGSSLMODE ?? 'prefer',
};

function run(name, args, options = {}) {
  const result = spawnSync(tool(name), args, { env, encoding: 'utf8', ...options });
  if (result.error) throw new Error(`${name}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`${name} failed (${result.status}): ${result.stderr?.trim() ?? ''}`);
  }
  return result.stdout ?? '';
}

const dir = mkdtempSync(join(tmpdir(), 'brewmez-restore-'));
const dumpFile = join(dir, 'backup.dump');

const scratchUrl = new URL(DATABASE_URL);
scratchUrl.pathname = `/${scratch}`;
const scratchConnection = scratchUrl.toString();

try {
  console.log(`Dumping ${source} ...`);
  run('pg_dump', [`--dbname=${DATABASE_URL}`, '--format=custom', `--file=${dumpFile}`]);

  console.log(`Recreating ${scratch} ...`);
  run('psql', [
    `--dbname=${adminUrl.toString()}`,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `drop database if exists "${scratch}"`,
    '-c',
    `create database "${scratch}"`,
  ]);

  console.log('Restoring ...');
  run('pg_restore', [`--dbname=${scratchConnection}`, '--no-owner', '--no-acl', dumpFile]);

  const count = (databaseUrl, table) =>
    Number(
      run('psql', [`--dbname=${databaseUrl}`, '-tAc', `select count(*) from "${table}"`]).trim(),
    );

  let failed = false;
  console.log('\nTable                 source   restored');
  for (const table of TARGET_TABLES) {
    const before = count(DATABASE_URL, table);
    const after = count(scratchConnection, table);
    const ok = before === after;
    if (!ok) failed = true;
    console.log(
      `${table.padEnd(20)} ${String(before).padStart(7)} ${String(after).padStart(10)}${ok ? '' : '  MISMATCH'}`,
    );
  }

  console.log(failed ? '\nFAIL: restored row counts differ' : '\nPASS: backup restored');
  process.exitCode = failed ? 1 : 0;
} finally {
  run('psql', [
    `--dbname=${adminUrl.toString()}`,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `drop database if exists "${scratch}"`,
  ]);
  rmSync(dir, { recursive: true, force: true });
}
