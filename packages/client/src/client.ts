import {
  ForgeClientError,
  ForgeClientTimeoutError,
  parseForgeErrorResponse,
} from './errors.js';
import type {
  ExtractRoutes,
  FetchLike,
  ForgeClientOptions,
  HeadersProvider,
  RequestOverrideOptions,
  RetryOptions,
  RpcClient,
  RpcHttpMethod,
  TypedClientResponse,
} from './types.js';
import { buildRequestUrl, isForbiddenKey } from './url.js';

const PROXY_METHOD_MAP: Readonly<Record<string, RpcHttpMethod>> = {
  $get: 'GET',
  $post: 'POST',
  $put: 'PUT',
  $patch: 'PATCH',
  $delete: 'DELETE',
  $head: 'HEAD',
  $options: 'OPTIONS',
};

const DEFAULT_RETRY_METHODS: readonly RpcHttpMethod[] = [
  'GET',
  'HEAD',
  'OPTIONS',
  'PUT',
  'DELETE',
];

const DEFAULT_RETRY_STATUS_CODES: readonly number[] = [408, 429, 500, 502, 503, 504];

interface RuntimeCallInit extends RequestOverrideOptions {
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  readonly query?: Readonly<Record<string, unknown>> | undefined;
  readonly headers?: HeadersInit | Readonly<Record<string, string | undefined>> | undefined;
  readonly body?: unknown;
}

interface NormalizedRetryOptions {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly retryMethods: readonly RpcHttpMethod[];
  readonly retryStatusCodes: readonly number[];
}

function normalizeRetryOptions(
  input: number | RetryOptions | undefined,
): NormalizedRetryOptions {
  if (input === undefined) {
    return {
      maxRetries: 0,
      baseDelayMs: 150,
      maxDelayMs: 5_000,
      retryMethods: DEFAULT_RETRY_METHODS,
      retryStatusCodes: DEFAULT_RETRY_STATUS_CODES,
    };
  }
  if (typeof input === 'number') {
    return {
      maxRetries: Math.max(0, Math.floor(input)),
      baseDelayMs: 150,
      maxDelayMs: 5_000,
      retryMethods: DEFAULT_RETRY_METHODS,
      retryStatusCodes: DEFAULT_RETRY_STATUS_CODES,
    };
  }
  return {
    maxRetries: Math.max(0, Math.floor(input.maxRetries)),
    baseDelayMs: Math.max(0, input.baseDelayMs ?? 150),
    maxDelayMs: Math.max(0, input.maxDelayMs ?? 5_000),
    retryMethods: input.retryMethods ?? DEFAULT_RETRY_METHODS,
    retryStatusCodes: input.retryStatusCodes ?? DEFAULT_RETRY_STATUS_CODES,
  };
}

function applyHeaders(
  target: Headers,
  source: HeadersInit | Readonly<Record<string, string | undefined>> | undefined,
): void {
  if (!source) return;
  if (source instanceof Headers) {
    source.forEach((value, key) => {
      target.set(key, value);
    });
    return;
  }
  if (Array.isArray(source)) {
    for (const pair of source) {
      const key = pair[0];
      const value = pair[1];
      if (typeof key === 'string' && typeof value === 'string') {
        target.set(key, value);
      }
    }
    return;
  }
  for (const [key, value] of Object.entries(source)) {
    if (!isForbiddenKey(key) && value !== undefined) {
      target.set(key, String(value));
    }
  }
}

async function resolveHeaders(
  defaultProvider: HeadersProvider | undefined,
  perRequest: HeadersInit | Readonly<Record<string, string | undefined>> | undefined,
): Promise<Headers> {
  const headers = new Headers();
  if (defaultProvider !== undefined) {
    const resolved =
      typeof defaultProvider === 'function' ? await defaultProvider() : defaultProvider;
    applyHeaders(headers, resolved);
  }
  applyHeaders(headers, perRequest);
  return headers;
}

function encodeRequestBody(
  method: RpcHttpMethod,
  body: unknown,
  headers: Headers,
): BodyInit | undefined {
  if (body === undefined || method === 'GET' || method === 'HEAD') {
    return undefined;
  }

  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // Allow Fetch runtime to generate the multipart boundary header automatically
    headers.delete('content-type');
    return body;
  }

  if (body instanceof URLSearchParams) {
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8');
    }
    return body;
  }

  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    if (!headers.has('content-type') && body.type) {
      headers.set('content-type', body.type);
    }
    return body;
  }

  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/octet-stream');
    }
    return body as BodyInit;
  }

  if (typeof body === 'string') {
    if (!headers.has('content-type')) {
      headers.set('content-type', 'text/plain;charset=UTF-8');
    }
    return body;
  }

  if (!headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  return JSON.stringify(body);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createTypedResponse<TData>(
  raw: Response,
  method: RpcHttpMethod,
  url: string,
): TypedClientResponse<TData> {
  return {
    ok: raw.ok,
    status: raw.status,
    statusText: raw.statusText,
    headers: raw.headers,
    url: raw.url || url,
    raw,
    async json(): Promise<TData> {
      if (raw.status === 204 || raw.status === 205) {
        return undefined as TData;
      }
      return (await raw.json()) as TData;
    },
    text(): Promise<string> {
      return raw.text();
    },
    blob(): Promise<Blob> {
      return raw.blob();
    },
    arrayBuffer(): Promise<ArrayBuffer> {
      return raw.arrayBuffer();
    },
    async unwrap(): Promise<TData> {
      if (!raw.ok) {
        throw await parseForgeErrorResponse(raw, method, url);
      }
      if (raw.status === 204 || raw.status === 205) {
        return undefined as TData;
      }
      const contentType = raw.headers.get('content-type')?.toLowerCase() ?? '';
      if (contentType.includes('application/json') || contentType.includes('+json')) {
        return (await raw.json()) as TData;
      }
      const text = await raw.text();
      if (text.length === 0) {
        return undefined as TData;
      }
      try {
        return JSON.parse(text) as TData;
      } catch {
        return text as TData;
      }
    },
  };
}

function createAttemptSignal(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): {
  readonly signal: AbortSignal | undefined;
  readonly didTimeout: () => boolean;
  readonly cleanup: () => void;
} {
  if (timeoutMs === undefined || timeoutMs <= 0) {
    return {
      signal: externalSignal,
      didTimeout: () => false,
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

/**
 * Creates an End-to-End Type-Safe RPC Client for a ForgeJS `createTypedApp()`
 * or `defineContract()` definition.
 *
 * Works across browsers, Node.js, Bun, and Edge runtimes with zero dependencies.
 */
export function createClient<TSource>(
  baseUrl: string,
  options: ForgeClientOptions = {},
): RpcClient<ExtractRoutes<TSource>> {
  const fetchImpl: FetchLike =
    options.fetch ??
    ((input, init) => {
      if (typeof globalThis.fetch !== 'function') {
        throw new Error('Global fetch is unavailable. Pass a custom `fetch` option to createClient().');
      }
      return globalThis.fetch(input, init);
    });

  async function executeRequest(
    method: RpcHttpMethod,
    pathTemplate: string,
    callInit: RuntimeCallInit = {},
  ): Promise<TypedClientResponse<unknown>> {
    const url = buildRequestUrl(baseUrl, pathTemplate, {
      params: callInit.params,
      query: callInit.query,
    });

    const retryConfig = normalizeRetryOptions(callInit.retries ?? options.retries);
    const timeoutMs = callInit.timeoutMs ?? options.timeoutMs;
    const throwOnError = callInit.throwOnError ?? options.throwOnError ?? false;
    const canRetryMethod = retryConfig.retryMethods.includes(method);
    const maxAttempts = canRetryMethod ? retryConfig.maxRetries + 1 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const headers = await resolveHeaders(options.headers, callInit.headers);
      if (!headers.has('accept')) {
        headers.set('accept', 'application/json, text/plain;q=0.9, */*;q=0.8');
      }

      const encodedBody = encodeRequestBody(method, callInit.body, headers);

      if (options.onRequest) {
        await options.onRequest({
          method,
          path: pathTemplate,
          url,
          headers,
          attempt,
        });
      }

      const { signal, didTimeout, cleanup } = createAttemptSignal(callInit.signal, timeoutMs);
      const startTime = Date.now();

      try {
        const requestInit: RequestInit = {
          method,
          headers,
        };
        if (encodedBody !== undefined) {
          requestInit.body = encodedBody;
        }
        if (signal !== undefined) {
          requestInit.signal = signal;
        }
        const credentials = callInit.credentials ?? options.credentials;
        if (credentials !== undefined) {
          requestInit.credentials = credentials;
        }
        if (callInit.cache !== undefined) {
          requestInit.cache = callInit.cache;
        }
        if (callInit.mode !== undefined) {
          requestInit.mode = callInit.mode;
        }
        if (callInit.redirect !== undefined) {
          requestInit.redirect = callInit.redirect;
        }
        if (callInit.referrerPolicy !== undefined) {
          requestInit.referrerPolicy = callInit.referrerPolicy;
        }

        const request = new Request(url, requestInit);
        const rawResponse = await fetchImpl(request);
        const durationMs = Date.now() - startTime;

        if (options.onResponse) {
          await options.onResponse({
            method,
            path: pathTemplate,
            url,
            response: rawResponse,
            durationMs,
            attempt,
          });
        }

        const shouldRetryStatus =
          attempt < maxAttempts && retryConfig.retryStatusCodes.includes(rawResponse.status);

        if (shouldRetryStatus) {
          const delay = Math.min(
            retryConfig.maxDelayMs,
            retryConfig.baseDelayMs * Math.pow(2, attempt - 1),
          );
          await sleep(delay, callInit.signal);
          continue;
        }

        if (!rawResponse.ok) {
          const clientError = await parseForgeErrorResponse(rawResponse, method, url);
          if (options.onError) {
            await options.onError({
              method,
              path: pathTemplate,
              url,
              error: clientError,
              attempt,
            });
          }
          if (throwOnError) {
            throw clientError;
          }
        }

        return createTypedResponse(rawResponse, method, url);
      } catch (err) {
        if (err instanceof ForgeClientError) {
          throw err;
        }

        const normalizedError = didTimeout()
          ? new ForgeClientTimeoutError(method, url, timeoutMs ?? 0, err)
          : err instanceof Error
            ? err
            : new Error(String(err));

        if (options.onError) {
          await options.onError({
            method,
            path: pathTemplate,
            url,
            error: normalizedError,
            attempt,
          });
        }

        const isCallerAborted = Boolean(callInit.signal?.aborted) && !didTimeout();
        if (attempt < maxAttempts && !isCallerAborted) {
          const delay = Math.min(
            retryConfig.maxDelayMs,
            retryConfig.baseDelayMs * Math.pow(2, attempt - 1),
          );
          await sleep(delay, callInit.signal);
          continue;
        }

        throw normalizedError;
      } finally {
        cleanup();
      }
    }

    throw new Error(`Unexpected retry loop exit for ${method} ${url}`);
  }

  function buildUrl(
    pathTemplate: string,
    init?: {
      readonly params?: Readonly<Record<string, unknown>> | undefined;
      readonly query?: Readonly<Record<string, unknown>> | undefined;
    },
  ): string {
    return buildRequestUrl(baseUrl, pathTemplate, init);
  }

  function createPathProxy(segments: readonly string[]): unknown {
    const isRoot = segments.length === 0;

    return new Proxy(Object.create(null) as Record<string, unknown>, {
      get(_target, prop) {
        if (typeof prop === 'symbol') {
          return undefined;
        }
        // Prevent accidental Promise/thenable coercion when awaiting or returning a proxy
        if (prop === 'then' || prop === 'catch' || prop === 'finally' || prop === 'toJSON') {
          return undefined;
        }
        if (isForbiddenKey(prop)) {
          return undefined;
        }

        if (isRoot) {
          if (prop === 'request') {
            return (method: RpcHttpMethod, path: string, init?: RuntimeCallInit) =>
              executeRequest(method, path, init);
          }
          if (prop === 'url') {
            return (
              path: string,
              init?: {
                readonly params?: Readonly<Record<string, unknown>>;
                readonly query?: Readonly<Record<string, unknown>>;
              },
            ) => buildUrl(path, init);
          }
        }

        const pathTemplate = segments.length === 0 ? '/' : `/${segments.join('/')}`;

        if (prop === '$url') {
          return (init?: {
            readonly params?: Readonly<Record<string, unknown>>;
            readonly query?: Readonly<Record<string, unknown>>;
          }) => buildUrl(pathTemplate, init);
        }

        const rpcMethod = PROXY_METHOD_MAP[prop];
        if (rpcMethod !== undefined) {
          return (init?: RuntimeCallInit) => executeRequest(rpcMethod, pathTemplate, init);
        }

        return createPathProxy([...segments, prop]);
      },
    });
  }

  return createPathProxy([]) as RpcClient<ExtractRoutes<TSource>>;
}
