import type {
  ExtractPathParams,
  InferRouteSpec,
  InferSchemaInput,
  InferSchemaOutput,
  JoinPathLiterals,
  MergeRoute,
  MergeRouteMaps,
  NormalizePathLiteral,
  Prettify,
  RouteMap,
  RouteMapCarrier,
  RouteSpec,
  RpcHttpMethod,
  StandardSchemaLike,
} from './types.js';
import { joinRoutePaths, normalizeRoutePath } from './url.js';

type ExtractAppHandler<TApp> = TApp extends {
  get(path: string, handler: infer THandler, ...rest: never[]): unknown;
}
  ? THandler
  : (ctx: unknown) => unknown;

type ExtractAppContext<TApp> = ExtractAppHandler<TApp> extends (ctx: infer TCtx) => unknown
  ? TCtx
  : unknown;

type ExtractRouteOptions<TApp> = TApp extends {
  get(path: string, handler: never, options?: infer TOptions): unknown;
}
  ? TOptions
  : unknown;

type ExtractGroupOptions<TApp> = TApp extends {
  group(prefix: string, register: never, options?: infer TOptions): unknown;
}
  ? TOptions
  : unknown;

export interface HttpAppStructuralTarget {
  readonly fetch: (request: Request) => Promise<Response> | Response;
  get(path: string, handler: never, options?: never): unknown;
  post(path: string, handler: never, options?: never): unknown;
  put(path: string, handler: never, options?: never): unknown;
  patch(path: string, handler: never, options?: never): unknown;
  delete(path: string, handler: never, options?: never): unknown;
  head(path: string, handler: never, options?: never): unknown;
  options(path: string, handler: never, options?: never): unknown;
  group(prefix: string, register: never, options?: never): unknown;
}

interface RuntimeRegistrar {
  readonly fetch?: (request: Request) => Promise<Response> | Response;
  get(path: string, handler: unknown, options?: unknown): unknown;
  post(path: string, handler: unknown, options?: unknown): unknown;
  put(path: string, handler: unknown, options?: unknown): unknown;
  patch(path: string, handler: unknown, options?: unknown): unknown;
  delete(path: string, handler: unknown, options?: unknown): unknown;
  head(path: string, handler: unknown, options?: unknown): unknown;
  options(path: string, handler: unknown, options?: unknown): unknown;
  group(prefix: string, register: (group: RuntimeRegistrar) => void, options?: unknown): unknown;
}

type TypedRouteHandler<TCtx> = (ctx: TCtx) => unknown;

export interface TypedApp<
  TApp extends HttpAppStructuralTarget,
  TRoutes extends RouteMap = Record<never, never>,
  TPrefix extends string = '/',
> extends RouteMapCarrier<TRoutes> {
  /** Underlying ForgeJS HTTP application instance. */
  readonly app: TApp;
  /** Bound Web Fetch handler forwarded from the underlying HTTP application. */
  readonly fetch: TApp['fetch'];

  get<const TPath extends string, THandler extends TypedRouteHandler<ExtractAppContext<TApp>>>(
    path: TPath,
    handler: THandler,
    options?: ExtractRouteOptions<TApp>,
  ): TypedApp<
    TApp,
    MergeRoute<
      TRoutes,
      JoinPathLiterals<TPrefix, TPath>,
      'GET',
      InferRouteSpec<JoinPathLiterals<TPrefix, TPath>, THandler>
    >,
    TPrefix
  >;

  post<const TPath extends string, THandler extends TypedRouteHandler<ExtractAppContext<TApp>>>(
    path: TPath,
    handler: THandler,
    options?: ExtractRouteOptions<TApp>,
  ): TypedApp<
    TApp,
    MergeRoute<
      TRoutes,
      JoinPathLiterals<TPrefix, TPath>,
      'POST',
      InferRouteSpec<JoinPathLiterals<TPrefix, TPath>, THandler>
    >,
    TPrefix
  >;

  put<const TPath extends string, THandler extends TypedRouteHandler<ExtractAppContext<TApp>>>(
    path: TPath,
    handler: THandler,
    options?: ExtractRouteOptions<TApp>,
  ): TypedApp<
    TApp,
    MergeRoute<
      TRoutes,
      JoinPathLiterals<TPrefix, TPath>,
      'PUT',
      InferRouteSpec<JoinPathLiterals<TPrefix, TPath>, THandler>
    >,
    TPrefix
  >;

  patch<const TPath extends string, THandler extends TypedRouteHandler<ExtractAppContext<TApp>>>(
    path: TPath,
    handler: THandler,
    options?: ExtractRouteOptions<TApp>,
  ): TypedApp<
    TApp,
    MergeRoute<
      TRoutes,
      JoinPathLiterals<TPrefix, TPath>,
      'PATCH',
      InferRouteSpec<JoinPathLiterals<TPrefix, TPath>, THandler>
    >,
    TPrefix
  >;

  delete<const TPath extends string, THandler extends TypedRouteHandler<ExtractAppContext<TApp>>>(
    path: TPath,
    handler: THandler,
    options?: ExtractRouteOptions<TApp>,
  ): TypedApp<
    TApp,
    MergeRoute<
      TRoutes,
      JoinPathLiterals<TPrefix, TPath>,
      'DELETE',
      InferRouteSpec<JoinPathLiterals<TPrefix, TPath>, THandler>
    >,
    TPrefix
  >;

  head<const TPath extends string, THandler extends TypedRouteHandler<ExtractAppContext<TApp>>>(
    path: TPath,
    handler: THandler,
    options?: ExtractRouteOptions<TApp>,
  ): TypedApp<
    TApp,
    MergeRoute<
      TRoutes,
      JoinPathLiterals<TPrefix, TPath>,
      'HEAD',
      InferRouteSpec<JoinPathLiterals<TPrefix, TPath>, THandler>
    >,
    TPrefix
  >;

  options<const TPath extends string, THandler extends TypedRouteHandler<ExtractAppContext<TApp>>>(
    path: TPath,
    handler: THandler,
    options?: ExtractRouteOptions<TApp>,
  ): TypedApp<
    TApp,
    MergeRoute<
      TRoutes,
      JoinPathLiterals<TPrefix, TPath>,
      'OPTIONS',
      InferRouteSpec<JoinPathLiterals<TPrefix, TPath>, THandler>
    >,
    TPrefix
  >;

  group<const TGroupPrefix extends string, TGroupRoutes extends RouteMap>(
    prefix: TGroupPrefix,
    register: (
      group: TypedApp<TApp, Record<never, never>, JoinPathLiterals<TPrefix, TGroupPrefix>>,
    ) => TypedApp<TApp, TGroupRoutes, JoinPathLiterals<TPrefix, TGroupPrefix>>,
    options?: ExtractGroupOptions<TApp>,
  ): TypedApp<TApp, MergeRouteMaps<TRoutes, TGroupRoutes>, TPrefix>;
}

function buildTypedAppWrapper<
  TApp extends HttpAppStructuralTarget,
  TRoutes extends RouteMap,
  TPrefix extends string,
>(rootApp: TApp, registrar: RuntimeRegistrar): TypedApp<TApp, TRoutes, TPrefix> {
  const wrapper = {
    app: rootApp,
    fetch: rootApp.fetch,

    get(path: string, handler: unknown, options?: unknown) {
      registrar.get(path, handler, options);
      return wrapper;
    },
    post(path: string, handler: unknown, options?: unknown) {
      registrar.post(path, handler, options);
      return wrapper;
    },
    put(path: string, handler: unknown, options?: unknown) {
      registrar.put(path, handler, options);
      return wrapper;
    },
    patch(path: string, handler: unknown, options?: unknown) {
      registrar.patch(path, handler, options);
      return wrapper;
    },
    delete(path: string, handler: unknown, options?: unknown) {
      registrar.delete(path, handler, options);
      return wrapper;
    },
    head(path: string, handler: unknown, options?: unknown) {
      registrar.head(path, handler, options);
      return wrapper;
    },
    options(path: string, handler: unknown, options?: unknown) {
      registrar.options(path, handler, options);
      return wrapper;
    },
    group(
      prefix: string,
      register: (group: TypedApp<TApp, Record<never, never>, string>) => unknown,
      options?: unknown,
    ) {
      registrar.group(
        prefix,
        (rawGroup) => {
          const scoped = buildTypedAppWrapper<TApp, Record<never, never>, string>(rootApp, rawGroup);
          register(scoped);
        },
        options,
      );
      return wrapper;
    },
  };

  return wrapper as unknown as TypedApp<TApp, TRoutes, TPrefix>;
}

/**
 * Wraps any ForgeJS `ForgeHttpApp` in a zero-overhead chained typed route builder.
 * Export `export type AppType = typeof api` to give `@forge-fr/client` full
 * end-to-end type inference over all registered routes and groups.
 */
export function createTypedApp<TApp extends HttpAppStructuralTarget>(
  app: TApp,
): TypedApp<TApp, Record<never, never>, '/'> {
  return buildTypedAppWrapper<TApp, Record<never, never>, '/'>(
    app,
    app as unknown as RuntimeRegistrar,
  );
}

/* -------------------------------------------------------------------------- */
/* Declarative Schema-First Contract API                                      */
/* -------------------------------------------------------------------------- */

export interface ContractRouteDefinition<
  TMethod extends RpcHttpMethod = RpcHttpMethod,
  TPath extends string = string,
  TParams extends StandardSchemaLike | undefined = StandardSchemaLike | undefined,
  TQuery extends StandardSchemaLike | undefined = StandardSchemaLike | undefined,
  THeaders extends StandardSchemaLike | undefined = StandardSchemaLike | undefined,
  TBody extends StandardSchemaLike | undefined = StandardSchemaLike | undefined,
  TResponse extends StandardSchemaLike | undefined = StandardSchemaLike | undefined,
> {
  readonly method: TMethod;
  readonly path: TPath;
  readonly params?: TParams;
  readonly query?: TQuery;
  readonly headers?: THeaders;
  readonly body?: TBody;
  readonly response?: TResponse;
  readonly summary?: string;
}

type ContractEntryToSpec<TRoute extends ContractRouteDefinition> = RouteSpec<
  TRoute['params'] extends StandardSchemaLike
    ? InferSchemaInput<TRoute['params']>
    : keyof ExtractPathParams<TRoute['path']> extends never
      ? never
      : ExtractPathParams<TRoute['path']>,
  TRoute['query'] extends StandardSchemaLike ? InferSchemaInput<TRoute['query']> : never,
  TRoute['headers'] extends StandardSchemaLike ? InferSchemaInput<TRoute['headers']> : never,
  TRoute['body'] extends StandardSchemaLike ? InferSchemaInput<TRoute['body']> : never,
  TRoute['response'] extends StandardSchemaLike ? InferSchemaOutput<TRoute['response']> : unknown
>;

export type ContractToRouteMap<TEntries extends Record<string, ContractRouteDefinition>> = {
  [P in NormalizePathLiteral<TEntries[keyof TEntries]['path']>]: {
    [K in keyof TEntries as NormalizePathLiteral<TEntries[K]['path']> extends P
      ? TEntries[K]['method']
      : never]: ContractEntryToSpec<TEntries[K]>;
  };
};

export interface RouteContract<
  TEntries extends Record<string, ContractRouteDefinition> = Record<string, ContractRouteDefinition>,
> extends RouteMapCarrier<ContractToRouteMap<TEntries>> {
  readonly routes: TEntries;
  readonly prefix: string;
}

/**
 * Defines a single schema-first route specification for use in `defineContract()`.
 */
export function defineRoute<
  const TMethod extends RpcHttpMethod,
  const TPath extends string,
  TParams extends StandardSchemaLike | undefined = undefined,
  TQuery extends StandardSchemaLike | undefined = undefined,
  THeaders extends StandardSchemaLike | undefined = undefined,
  TBody extends StandardSchemaLike | undefined = undefined,
  TResponse extends StandardSchemaLike | undefined = undefined,
>(
  definition: ContractRouteDefinition<TMethod, TPath, TParams, TQuery, THeaders, TBody, TResponse>,
): ContractRouteDefinition<TMethod, TPath, TParams, TQuery, THeaders, TBody, TResponse> {
  return definition;
}

type PrefixContractEntries<
  TPrefix extends string,
  TEntries extends Record<string, ContractRouteDefinition>,
> = {
  [K in keyof TEntries]: ContractRouteDefinition<
    TEntries[K]['method'],
    JoinPathLiterals<TPrefix, TEntries[K]['path']>,
    TEntries[K]['params'],
    TEntries[K]['query'],
    TEntries[K]['headers'],
    TEntries[K]['body'],
    TEntries[K]['response']
  >;
};

/**
 * Defines a shared, zero-dependency API contract that can be consumed by both
 * the backend (`mountContract()`) and the frontend (`createClient<typeof contract>()`).
 */
export function defineContract<
  const TEntries extends Record<string, ContractRouteDefinition>,
  const TPrefix extends string = '/',
>(
  routes: TEntries,
  options?: { readonly prefix?: TPrefix },
): RouteContract<PrefixContractEntries<TPrefix, TEntries>> {
  const prefix = normalizeRoutePath(options?.prefix ?? '/');
  const prefixedEntries: Record<string, ContractRouteDefinition> = {};

  for (const [key, def] of Object.entries(routes)) {
    prefixedEntries[key] = {
      ...def,
      path: joinRoutePaths(prefix, def.path),
    };
  }

  return {
    prefix,
    routes: prefixedEntries as PrefixContractEntries<TPrefix, TEntries>,
  };
}

type ContractValidatedInput<TRoute extends ContractRouteDefinition> = Prettify<
  (TRoute['params'] extends StandardSchemaLike
    ? { readonly params: InferSchemaOutput<TRoute['params']> }
    : keyof ExtractPathParams<TRoute['path']> extends never
      ? Record<never, never>
      : { readonly params: ExtractPathParams<TRoute['path']> }) &
    (TRoute['query'] extends StandardSchemaLike
      ? { readonly query: InferSchemaOutput<TRoute['query']> }
      : Record<never, never>) &
    (TRoute['headers'] extends StandardSchemaLike
      ? { readonly headers: InferSchemaOutput<TRoute['headers']> }
      : Record<never, never>) &
    (TRoute['body'] extends StandardSchemaLike
      ? { readonly body: InferSchemaOutput<TRoute['body']> }
      : Record<never, never>)
>;

type ContractHandlerReturn<TRoute extends ContractRouteDefinition> =
  TRoute['response'] extends StandardSchemaLike
    ? InferSchemaOutput<TRoute['response']> | Response
    : unknown;

export type ContractHandlers<
  TApp extends HttpAppStructuralTarget,
  TEntries extends Record<string, ContractRouteDefinition>,
> = {
  readonly [K in keyof TEntries]: (
    ctx: ExtractAppContext<TApp>,
    input: ContractValidatedInput<TEntries[K]>,
  ) =>
    | Promise<ContractHandlerReturn<TEntries[K]>>
    | ContractHandlerReturn<TEntries[K]>;
};

interface RuntimeContextLike {
  readonly params?: Record<string, string>;
  readonly query?: URLSearchParams | Readonly<Record<string, string | readonly string[]>>;
  readonly headers?: Headers;
  readonly request?: Request;
  readonly requestId?: string;
  readJson?(): Promise<unknown>;
  json?(data: unknown, init?: { status?: number }): Response;
}

async function runStandardSchema(
  schema: StandardSchemaLike,
  value: unknown,
  source: string,
): Promise<{ ok: true; value: unknown } | { ok: false; issues: readonly unknown[] }> {
  const result = await schema['~standard'].validate(value);
  if (result.issues && result.issues.length > 0) {
    return {
      ok: false,
      issues: result.issues.map((issue) => ({
        source,
        message: issue.message,
        path: issue.path ?? [],
      })),
    };
  }
  return { ok: true, value: 'value' in result ? result.value : value };
}

function queryToPlainObject(
  query?: URLSearchParams | Readonly<Record<string, string | readonly string[]>>,
): Record<string, string | readonly string[]> {
  const out: Record<string, string | readonly string[]> = {};
  if (!query) return out;
  if (query instanceof URLSearchParams) {
    for (const [key, value] of query.entries()) {
      const existing = out[key];
      if (existing === undefined) {
        out[key] = value;
      } else if (typeof existing === 'string') {
        out[key] = [existing, value];
      } else {
        out[key] = [...existing, value];
      }
    }
    return out;
  }
  for (const [key, value] of Object.entries(query)) {
    out[key] = value;
  }
  return out;
}

function headersToPlainObject(headers?: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function buildValidationErrorResponse(issues: readonly unknown[], requestId?: string): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: issues,
        ...(requestId !== undefined ? { requestId } : {}),
      },
    }),
    {
      status: 422,
      headers: {
        'content-type': 'application/json; charset=utf-8',
      },
    },
  );
}

/**
 * Mounts all routes of a `RouteContract` onto a ForgeJS `ForgeHttpApp`, automatically
 * validating `params`, `query`, `headers`, and `body` via Standard Schema v1 before invoking
 * each type-checked handler.
 */
export function mountContract<
  TApp extends HttpAppStructuralTarget,
  TEntries extends Record<string, ContractRouteDefinition>,
>(
  app: TApp,
  contract: RouteContract<TEntries>,
  handlers: ContractHandlers<TApp, TEntries>,
): TypedApp<TApp, ContractToRouteMap<TEntries>, '/'> {
  const registrar = app as unknown as RuntimeRegistrar;

  for (const [name, route] of Object.entries(contract.routes)) {
    const handler = (handlers as Record<string, (ctx: unknown, input: unknown) => unknown>)[name];
    if (typeof handler !== 'function') {
      throw new Error(`Missing handler "${name}" while mounting contract route ${route.method} ${route.path}`);
    }

    const wrapped = async (rawCtx: unknown): Promise<unknown> => {
      const ctx = rawCtx as RuntimeContextLike;
      const input: Record<string, unknown> = {};

      if (route.params) {
        const res = await runStandardSchema(route.params, ctx.params ?? {}, 'params');
        if (!res.ok) return buildValidationErrorResponse(res.issues, ctx.requestId);
        input['params'] = res.value;
      } else if (ctx.params && Object.keys(ctx.params).length > 0) {
        input['params'] = ctx.params;
      }

      if (route.query) {
        const res = await runStandardSchema(route.query, queryToPlainObject(ctx.query), 'query');
        if (!res.ok) return buildValidationErrorResponse(res.issues, ctx.requestId);
        input['query'] = res.value;
      }

      if (route.headers) {
        const res = await runStandardSchema(
          route.headers,
          headersToPlainObject(ctx.headers),
          'headers',
        );
        if (!res.ok) return buildValidationErrorResponse(res.issues, ctx.requestId);
        input['headers'] = res.value;
      }

      if (route.body) {
        const rawBody =
          typeof ctx.readJson === 'function'
            ? await ctx.readJson()
            : ctx.request
              ? await ctx.request.json()
              : undefined;
        const res = await runStandardSchema(route.body, rawBody, 'body');
        if (!res.ok) return buildValidationErrorResponse(res.issues, ctx.requestId);
        input['body'] = res.value;
      }

      const result = await handler(rawCtx, input);

      if (route.response && !(result instanceof Response)) {
        const res = await runStandardSchema(route.response, result, 'response');
        if (!res.ok) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'RESPONSE_VALIDATION_ERROR',
                message: 'Response validation failed',
                details: res.issues,
                ...(ctx.requestId !== undefined ? { requestId: ctx.requestId } : {}),
              },
            }),
            {
              status: 500,
              headers: { 'content-type': 'application/json; charset=utf-8' },
            },
          );
        }
        return typeof ctx.json === 'function' ? ctx.json(res.value) : res.value;
      }

      return result;
    };

    const methodKey = route.method.toLowerCase() as Lowercase<RpcHttpMethod>;
    registrar[methodKey](route.path, wrapped);
  }

  return buildTypedAppWrapper<TApp, ContractToRouteMap<TEntries>, '/'>(app, registrar);
}
