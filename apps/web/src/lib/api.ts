export interface ApiErrorBody {
  code: string;
  message: string;
  fields?: Record<string, string[]>;
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestData<T>(
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (body !== undefined) headers['content-type'] = 'application/json';
  // Section 11.4: every write needs this header, and the browser adds the Origin.
  if (method !== 'GET') headers['x-requested-by'] = 'web';

  const response = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: ApiErrorBody }
    | null;

  if (!response.ok) {
    const error = payload?.error;
    throw new ApiError(
      error?.code ?? 'internal_error',
      error?.message ?? response.statusText,
      response.status,
      error?.fields,
    );
  }
  return payload!.data as T;
}

export const api = {
  get: <T>(path: string) => requestData<T>('GET', path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    requestData<T>('POST', path, body, headers),
  patch: <T>(path: string, body: unknown) => requestData<T>('PATCH', path, body),
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong';
}

export function fieldErrors(error: unknown): Record<string, string[]> {
  return error instanceof ApiError ? (error.fields ?? {}) : {};
}
