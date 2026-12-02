import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument, checkOpenApiFile, formatOpenApiDocument } from './generate.js';

describe('OpenAPI contract', () => {
  it('matches the committed openapi.json', async () => {
    await expect(checkOpenApiFile()).resolves.toBeUndefined();
  });

  it('documents the health endpoint with its success and error responses', () => {
    const document = JSON.parse(
      formatOpenApiDocument(buildOpenApiDocument()),
    ) as { paths: Record<string, { get: { responses: Record<string, unknown> } }> };

    expect(Object.keys(document.paths['/healthz']!.get.responses)).toEqual(['200', '503']);
  });
});
