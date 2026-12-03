export interface ForgeErrorEnvelopeBody {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
  readonly requestId?: string;
}

export interface ForgeErrorEnvelope {
  readonly error: ForgeErrorEnvelopeBody;
}

export interface ForgeClientErrorInit {
  readonly status: number;
  readonly statusText: string;
  readonly method: string;
  readonly url: string;
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
  readonly requestId?: string;
  readonly response?: Response;
  readonly body?: unknown;
  readonly cause?: unknown;
}

/**
 * Structured HTTP error thrown by `.unwrap()` or when `throwOnError: true`.
 * Automatically parses canonical ForgeJS error envelopes
 * (`{ error: { code, message, details, requestId } }`).
 */
export class ForgeClientError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly method: string;
  readonly url: string;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;
  readonly response?: Response;
  readonly body?: unknown;

  constructor(init: ForgeClientErrorInit) {
    super(init.message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = 'ForgeClientError';
    this.status = init.status;
    this.statusText = init.statusText;
    this.method = init.method;
    this.url = init.url;
    this.code = init.code;
    if (init.details !== undefined) {
      this.details = init.details;
    }
    if (init.requestId !== undefined) {
      this.requestId = init.requestId;
    }
    if (init.response !== undefined) {
      this.response = init.response;
    }
    if (init.body !== undefined) {
      this.body = init.body;
    }
  }
}

/**
 * Error thrown when a client request exceeds its configured `timeoutMs`.
 */
export class ForgeClientTimeoutError extends Error {
  readonly method: string;
  readonly url: string;
  readonly timeoutMs: number;

  constructor(method: string, url: string, timeoutMs: number, cause?: unknown) {
    super(
      `Request ${method} ${url} timed out after ${timeoutMs}ms`,
      cause !== undefined ? { cause } : undefined,
    );
    this.name = 'ForgeClientTimeoutError';
    this.method = method;
    this.url = url;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Error thrown when a path parameter is missing, invalid, or unsafe
 * (e.g. path traversal segments, slashes in single-segment params, or NUL bytes).
 */
export class ForgeClientParamError extends Error {
  readonly paramName: string;
  readonly pathTemplate: string;

  constructor(paramName: string, pathTemplate: string, message: string) {
    super(message);
    this.name = 'ForgeClientParamError';
    this.paramName = paramName;
    this.pathTemplate = pathTemplate;
  }
}

export function isForgeErrorEnvelope(value: unknown): value is ForgeErrorEnvelope {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false;
  }
  const inner = (value as { error: unknown }).error;
  if (typeof inner !== 'object' || inner === null) {
    return false;
  }
  const candidate = inner as Record<string, unknown>;
  return typeof candidate['code'] === 'string' && typeof candidate['message'] === 'string';
}

export async function parseForgeErrorResponse(
  response: Response,
  method: string,
  url: string,
): Promise<ForgeClientError> {
  const cloned = response.clone();
  const contentType = cloned.headers.get('content-type')?.toLowerCase() ?? '';
  let parsedBody: unknown;

  try {
    if (contentType.includes('application/json') || contentType.includes('+json')) {
      parsedBody = await cloned.json();
    } else {
      const text = await cloned.text();
      if (text.length > 0) {
        try {
          parsedBody = JSON.parse(text);
        } catch {
          parsedBody = text;
        }
      }
    }
  } catch {
    parsedBody = undefined;
  }

  const headerRequestId = response.headers.get('x-request-id') ?? undefined;

  if (isForgeErrorEnvelope(parsedBody)) {
    const env = parsedBody.error;
    const init: ForgeClientErrorInit = {
      status: response.status,
      statusText: response.statusText,
      method,
      url,
      code: env.code,
      message: env.message,
      response,
      body: parsedBody,
      ...(env.details !== undefined ? { details: env.details } : {}),
      ...(env.requestId !== undefined
        ? { requestId: env.requestId }
        : headerRequestId !== undefined
          ? { requestId: headerRequestId }
          : {}),
    };
    return new ForgeClientError(init);
  }

  const fallbackMessage =
    typeof parsedBody === 'string' && parsedBody.trim().length > 0
      ? parsedBody.trim()
      : `HTTP ${response.status} ${response.statusText || 'Error'} for ${method} ${url}`;

  return new ForgeClientError({
    status: response.status,
    statusText: response.statusText,
    method,
    url,
    code: `HTTP_${response.status}`,
    message: fallbackMessage,
    response,
    ...(parsedBody !== undefined ? { body: parsedBody } : {}),
    ...(headerRequestId !== undefined ? { requestId: headerRequestId } : {}),
  });
}
