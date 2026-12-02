import { TEST_DATABASE_URL } from './db-url.js';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.PUBLIC_BASE_URL ??= 'http://localhost:3000';
process.env.LOG_LEVEL = 'silent';
process.env.IP_HASH_SECRET ??= 'test-ip-hash-secret-0123456789abcdef';
process.env.TRUST_PROXY = 'false';
