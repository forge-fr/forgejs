import { ForgeClientParamError } from './errors.js';

export type QueryPrimitive = string | number | boolean | null | undefined;
export type QueryValue = QueryPrimitive | readonly QueryPrimitive[];
export type QueryRecord = Record<string, QueryValue>;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

/**
 * Strips any trailing slashes from `baseUrl` while preserving origin and base path prefixes
 * (e.g. `https://api.example.com/v1/` -> `https://api.example.com/v1`).
 */
export function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (trimmed.length === 0) {
    return '';
  }
  return trimmed.replace(/\/+$/, '');
}

/**
 * Normalizes a route path so it always starts with `/` and has no duplicate slashes.
 */
export function normalizeRoutePath(path: string): string {
  const trimmed = path.trim();
  if (trimmed.length === 0 || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const collapsed = withLeading.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

/**
 * Joins a group prefix and route path into a canonical route path.
 */
export function joinRoutePaths(prefix: string, routePath: string): string {
  const normPrefix = normalizeRoutePath(prefix);
  const normRoute = normalizeRoutePath(routePath);
  if (normPrefix === '/') {
    return normRoute;
  }
  if (normRoute === '/') {
    return normPrefix;
  }
  return `${normPrefix}${normRoute}`;
}

function validateParamString(
  raw: string,
  paramName: string,
  pathTemplate: string,
  allowSlashes: boolean,
): string {
  if (raw.includes('\0')) {
    throw new ForgeClientParamError(
      paramName,
      pathTemplate,
      `Path parameter "${paramName}" contains a forbidden NUL byte.`,
    );
  }
  if (raw.includes('\\')) {
    throw new ForgeClientParamError(
      paramName,
      pathTemplate,
      `Path parameter "${paramName}" contains a forbidden backslash character.`,
    );
  }

  if (!allowSlashes) {
    if (raw === '.' || raw === '..') {
      throw new ForgeClientParamError(
        paramName,
        pathTemplate,
        `Path parameter "${paramName}" cannot be a traversal segment ("${raw}").`,
      );
    }
    if (raw.includes('/')) {
      throw new ForgeClientParamError(
        paramName,
        pathTemplate,
        `Path parameter "${paramName}" cannot contain "/" in a single-segment parameter.`,
      );
    }
    return encodeURIComponent(raw);
  }

  // Wildcard param: split on `/`, reject traversal segments, encode each non-empty segment
  const parts = raw.split('/');
  const encodedParts: string[] = [];
  for (const part of parts) {
    if (part === '' && encodedParts.length === 0) {
      continue;
    }
    if (part === '.' || part === '..') {
      throw new ForgeClientParamError(
        paramName,
        pathTemplate,
        `Wildcard parameter "${paramName}" contains a forbidden traversal segment ("${part}").`,
      );
    }
    encodedParts.push(encodeURIComponent(part));
  }
  return encodedParts.join('/');
}

function readParamValue(
  params: Readonly<Record<string, unknown>> | undefined,
  paramName: string,
  pathTemplate: string,
): string {
  if (isForbiddenKey(paramName)) {
    throw new ForgeClientParamError(
      paramName,
      pathTemplate,
      `Path parameter "${paramName}" is a forbidden property name.`,
    );
  }
  if (!params || !Object.prototype.hasOwnProperty.call(params, paramName)) {
    throw new ForgeClientParamError(
      paramName,
      pathTemplate,
      `Missing required path parameter "${paramName}" for route "${pathTemplate}".`,
    );
  }
  const value = params[paramName];
  if (value === undefined || value === null) {
    throw new ForgeClientParamError(
      paramName,
      pathTemplate,
      `Missing required path parameter "${paramName}" for route "${pathTemplate}".`,
    );
  }
  const str = String(value);
  if (str.length === 0) {
    throw new ForgeClientParamError(
      paramName,
      pathTemplate,
      `Path parameter "${paramName}" cannot be empty for route "${pathTemplate}".`,
    );
  }
  return str;
}

/**
 * Safely interpolates `:param`, `:param{regex}`, `*wildcard`, and `*` segments in `pathTemplate`.
 * Rejects path traversal (`..`, `.`), NUL bytes, backslashes, and unescaped slashes in `:param`.
 */
export function interpolatePath(
  pathTemplate: string,
  params?: Readonly<Record<string, unknown>>,
): string {
  const normalized = normalizeRoutePath(pathTemplate);
  if (normalized === '/') {
    return '/';
  }

  const segments = normalized.slice(1).split('/');
  const resolved: string[] = [];

  for (const segment of segments) {
    if (segment.startsWith(':')) {
      const braceIdx = segment.indexOf('{');
      const paramName = (braceIdx === -1 ? segment.slice(1) : segment.slice(1, braceIdx)).trim();
      if (paramName.length === 0) {
        throw new ForgeClientParamError(
          segment,
          pathTemplate,
          `Invalid parameter segment "${segment}" in route "${pathTemplate}".`,
        );
      }
      const raw = readParamValue(params, paramName, pathTemplate);
      resolved.push(validateParamString(raw, paramName, pathTemplate, false));
      continue;
    }

    if (segment.startsWith('*')) {
      const paramName = segment.length > 1 ? segment.slice(1).trim() : '*';
      const raw = readParamValue(params, paramName, pathTemplate);
      resolved.push(validateParamString(raw, paramName, pathTemplate, true));
      continue;
    }

    resolved.push(segment);
  }

  return `/${resolved.join('/')}`;
}

/**
 * Serializes a query object to a `URLSearchParams` string, ignoring `undefined`/`null` values
 * and blocking prototype-pollution keys.
 */
export function serializeQueryParams(query?: Readonly<Record<string, unknown>>): string {
  if (!query) {
    return '';
  }
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (isForbiddenKey(key) || value === undefined || value === null) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null) {
          search.append(key, String(item));
        }
      }
    } else {
      search.append(key, String(value));
    }
  }
  return search.toString();
}

/**
 * Builds the complete request URL from `baseUrl`, `pathTemplate`, `params`, and `query`.
 */
export function buildRequestUrl(
  baseUrl: string,
  pathTemplate: string,
  options?: {
    readonly params?: Readonly<Record<string, unknown>> | undefined;
    readonly query?: Readonly<Record<string, unknown>> | undefined;
  },
): string {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const interpolatedPath = interpolatePath(pathTemplate, options?.params);
  const queryString = serializeQueryParams(options?.query);

  let fullPath: string;
  if (cleanBase.length === 0) {
    fullPath = interpolatedPath;
  } else if (interpolatedPath === '/') {
    // Keep trailing `/` only when baseUrl has no path segment (e.g. `https://api.example.com/`)
    const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(cleanBase);
    if (hasScheme) {
      const parsed = new URL(cleanBase);
      fullPath = parsed.pathname === '/' ? `${cleanBase}/` : cleanBase;
    } else {
      fullPath = `${cleanBase}/`;
    }
  } else {
    fullPath = `${cleanBase}${interpolatedPath}`;
  }

  return queryString.length > 0 ? `${fullPath}?${queryString}` : fullPath;
}
