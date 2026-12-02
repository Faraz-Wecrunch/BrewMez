import './extend-zod.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import type { z } from 'zod';
import {
  authSessionResponseSchema,
  changePasswordRequestSchema,
  errorResponseSchema,
  healthResponseSchema,
  loginRequestSchema,
  okResponseSchema,
} from './schemas.js';

/** Committed contract, consumed by the web app and checked in CI. */
const CONTRACT_DIR = join(import.meta.dirname, '../../openapi');
const CONTRACT_PATH = join(CONTRACT_DIR, 'openapi.json');

const sessionExample = {
  data: {
    user: {
      id: '7f1c9e2a-4b3d-4c5e-8f6a-1b2c3d4e5f60',
      email: 'owner@pulse.pk',
      name: 'Pulse Owner',
      role: 'owner',
      mustChangePassword: false,
    },
    brand: { id: '3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d', name: 'Pulse Coffee' },
    branches: [{ id: '5e4f3a2b-1c0d-4e8f-9a7b-6c5d4e3f2a1b', name: 'Pulse Gulberg' }],
  },
};

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();
  const health = registry.register('HealthResponse', healthResponseSchema);
  const error = registry.register('ErrorResponse', errorResponseSchema);
  const loginRequest = registry.register('LoginRequest', loginRequestSchema);
  const changePasswordRequest = registry.register('ChangePasswordRequest', changePasswordRequestSchema);
  const sessionResponse = registry.register('AuthSessionResponse', authSessionResponseSchema);
  const okResponse = registry.register('OkResponse', okResponseSchema);

  registry.registerComponent('securitySchemes', 'staffSession', {
    type: 'apiKey',
    in: 'cookie',
    name: 'ss',
    description: 'Staff session cookie, set by POST /api/s/auth/login.',
  });

  const errorResponse = (
    description: string,
    code: z.infer<typeof errorResponseSchema>['error']['code'],
    message: string,
  ) => ({
    description,
    content: {
      'application/json': { schema: error, example: { error: { code, message } } },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/healthz',
    tags: ['system'],
    summary: 'Health check',
    description: 'Returns ok when the API can reach PostgreSQL.',
    responses: {
      200: {
        description: 'API and database are reachable.',
        content: {
          'application/json': {
            schema: health,
            example: { data: { status: 'ok' } },
          },
        },
      },
      503: {
        description: 'Database unavailable.',
        content: {
          'application/json': {
            schema: error,
            example: { error: { code: 'internal_error', message: 'Database unavailable' } },
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/s/auth/login',
    tags: ['staff auth'],
    summary: 'Staff login',
    description:
      'Checks email and password, then sets the httpOnly ss session cookie. Five failed ' +
      'attempts lock the account for 15 minutes; 20 attempts per 15 minutes per IP are allowed.',
    request: {
      body: { content: { 'application/json': { schema: loginRequest } } },
    },
    responses: {
      200: {
        description: 'Signed in.',
        content: { 'application/json': { schema: sessionResponse, example: sessionExample } },
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      401: errorResponse('Wrong email or password, or the account is locked.', 'unauthorized', 'Invalid email or password'),
      403: errorResponse('Missing CSRF header or a foreign origin.', 'forbidden', 'Request rejected'),
      429: errorResponse('Too many login attempts from this IP.', 'rate_limited', 'Too many login attempts, try again later'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/s/auth/logout',
    tags: ['staff auth'],
    summary: 'Staff logout',
    description: 'Revokes the current session and clears the ss cookie.',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Signed out.',
        content: { 'application/json': { schema: okResponse, example: { data: { ok: true } } } },
      },
      401: errorResponse('No valid staff session.', 'unauthorized', 'Sign in required'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/s/auth/me',
    tags: ['staff auth'],
    summary: 'Current staff session',
    description: 'Returns the user, role, brand and the branches this user can work in.',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Current staff session.',
        content: { 'application/json': { schema: sessionResponse, example: sessionExample } },
      },
      401: errorResponse('No valid staff session.', 'unauthorized', 'Sign in required'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/s/auth/change-password',
    tags: ['staff auth'],
    summary: 'Change own password',
    description:
      'Requires the current password and a new password of at least 10 characters. Clears ' +
      'must_change_password and revokes every other session of the user.',
    security: [{ staffSession: [] }],
    request: {
      body: { content: { 'application/json': { schema: changePasswordRequest } } },
    },
    responses: {
      200: {
        description: 'Password changed.',
        content: { 'application/json': { schema: okResponse, example: { data: { ok: true } } } },
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      401: errorResponse('No valid session, or the current password is wrong.', 'unauthorized', 'Sign in required'),
    },
  });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'BrewMez API',
      version: '1.0.0',
      description: 'R1 API. Every error uses the ErrorResponse envelope.',
    },
  });
}

export function formatOpenApiDocument(document: unknown): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export async function generateOpenApiFile(): Promise<string> {
  await mkdir(CONTRACT_DIR, { recursive: true });
  await writeFile(CONTRACT_PATH, formatOpenApiDocument(buildOpenApiDocument()), 'utf8');
  return CONTRACT_PATH;
}

export async function checkOpenApiFile(): Promise<void> {
  const expected = formatOpenApiDocument(buildOpenApiDocument());
  const actual = await readFile(CONTRACT_PATH, 'utf8');
  if (actual !== expected) {
    throw new Error('openapi.json is out of date. Run npm run openapi:generate.');
  }
}

const isCli = process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isCli) {
  if (process.argv.includes('--check')) {
    await checkOpenApiFile();
    console.log('openapi.json is in sync');
  } else {
    console.log(`wrote ${await generateOpenApiFile()}`);
  }
}
