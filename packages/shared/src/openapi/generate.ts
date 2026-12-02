import './extend-zod.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { errorResponseSchema, healthResponseSchema } from './schemas.js';

/** Committed contract, consumed by the web app and checked in CI. */
const CONTRACT_DIR = join(import.meta.dirname, '../../openapi');
const CONTRACT_PATH = join(CONTRACT_DIR, 'openapi.json');

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();
  const health = registry.register('HealthResponse', healthResponseSchema);
  const error = registry.register('ErrorResponse', errorResponseSchema);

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
