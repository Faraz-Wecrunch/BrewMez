import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(import.meta.dirname, '.tmp-web-'));
writeFileSync(join(dir, 'index.html'), '<!doctype html><title>built web</title>');
// Relative on purpose: WEB_DIST is resolved from the repo root and res.sendFile needs an absolute path.
process.env.WEB_DIST = join('apps/api/test', basename(dir));

const { app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');

afterAll(async () => {
  await pool.end();
  rmSync(dir, { recursive: true, force: true });
  delete process.env.WEB_DIST;
});

describe('built web app in the API container', () => {
  it('serves index.html for app routes', async () => {
    const res = await request(app).get('/menu').set('accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>built web</title>');
  });

  it('keeps unknown API routes as JSON 404s', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('does not answer a missing asset with the app shell', async () => {
    const res = await request(app).get('/assets/missing.js');
    expect(res.status).toBe(404);
  });
});
