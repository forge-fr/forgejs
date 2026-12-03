import type { ForgeClientError } from './errors.js';

export type RpcHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export type LowercaseRpcMethod = '$get' | '$post' | '$put' | '$patch' | '$delete' | '$head' | '$options';

/**
 * Structural Standard Schema v1 interface (compatible with Zod v4, Valibot v1, ArkType, etc.)
 * without adding any runtime dependency to `@forge-fr/client`.
 */
export interface StandardSchemaLike<TInput = unknown, TOutput = TInput> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) =>
      | { readonly value: TOutput; readonly issues?: undefined }
      | { readonly issues: readonly { readonly message: string; readonly path?: readonly unknown[] }[] }
      | Promise<
          | { readonly value: TOutput; readonly issues?: undefined }
          | {
              readonly issues: readonly {
                readonly message: string;
                readonly path?: readonly unknown[];
              }[];
            }
        >;
    readonly types?: {
      readonly input: TInput;
      readonly output: TOutput;
    };
  };
}

export type InferSchemaInput<TSchema> = TSchema extends StandardSchemaLike<infer TInput, infer TOutput>
  ? unknown extends TInput
    ? TOutput
    : TInput
  : never;

export type InferSchemaOutput<TSchema> = TSchema extends StandardSchemaLike<unknown, infer TOutput>
  ? TOutput
  : never;

/**
 * Extracts typed path parameters from a ForgeJS route template.
 * Supports `:param`, `:param{regex}`, `*wildcard`, and `*`.
 */
export type ExtractPathParams<TPath extends string> =
  TPath extends `${string}/:${infer TRest}`
    ? ExtractParamName<TRest> extends [infer TName extends string, infer TTail extends string]
      ? Prettify<{ [K in TName]: string } & ExtractPathParams<`/${TTail}`>>
      : never
    : TPath extends `:${infer TRest}`
      ? ExtractParamName<TRest> extends [infer TName extends string, infer TTail extends string]
        ? Prettify<{ [K in TName]: string } & ExtractPathParams<`/${TTail}`>>
        : never
      : TPath extends `${string}/*${infer TWildcard}`
        ? TWildcard extends ''
          ? { '*': string }
          : TWildcard extends `${infer TName}/${string}`
            ? { [K in TName]: string }
            : { [K in TWildcard]: string }
        : Record<never, never>;

type ExtractParamName<TSegment extends string> = TSegment extends `${infer THead}/${infer TTail}`
  ? [StripParamConstraint<THead>, TTail]
  : [StripParamConstraint<TSegment>, ''];

type StripParamConstraint<TParam extends string> = TParam extends `${infer TName}{${string}}`
  ? TName
  : TParam;

export type Prettify<T> = { [K in keyof T]: T[K] } & {};

export type RouteSpec<
  TParams = unknown,
  TQuery = unknown,
  THeaders = unknown,
  TBody = unknown,
  TResponse = unknown,
> = {
  readonly params: TParams;
  readonly query: TQuery;
  readonly headers: THeaders;
  readonly body: TBody;
  readonly response: TResponse;
};

export type MethodRouteMap = {
  readonly [M in RpcHttpMethod]?: RouteSpec | undefined;
};

export type RouteMap = Record<string, MethodRouteMap>;

export type MergeRoute<
  TRoutes extends RouteMap,
  TPath extends string,
  TMethod extends RpcHttpMethod,
  TSpec extends RouteSpec,
> = {
  [K in keyof TRoutes | TPath]: K extends TPath
    ? K extends keyof TRoutes
      ? Prettify<Omit<TRoutes[K], TMethod> & { readonly [M in TMethod]: TSpec }>
      : { readonly [M in TMethod]: TSpec }
    : K extends keyof TRoutes
      ? TRoutes[K]
      : never;
};

export type MergeRouteMaps<TLeft extends RouteMap, TRight extends RouteMap> = {
  [K in keyof TLeft | keyof TRight]: K extends keyof TLeft
    ? K extends keyof TRight
      ? Prettify<Omit<TLeft[K], keyof TRight[K]> & TRight[K]>
      : TLeft[K]
    : K extends keyof TRight
      ? TRight[K]
      : never;
};

/**
 * Normalizes a route path literal at the type level (adds leading `/`, strips trailing `/`).
 */
export type NormalizePathLiteral<TPath extends string> = TPath extends '' | '/'
  ? '/'
  : TPath extends `/${infer TRest}`
    ? StripTrailingSlash<`/${TRest}`>
    : StripTrailingSlash<`/${TPath}`>;

type StripTrailingSlash<TPath extends string> = TPath extends '/'
  ? '/'
  : TPath extends `${infer TBase}/`
    ? StripTrailingSlash<TBase>
    : TPath;

export type JoinPathLiterals<TPrefix extends string, TPath extends string> =
  NormalizePathLiteral<TPrefix> extends '/'
    ? NormalizePathLiteral<TPath>
    : NormalizePathLiteral<TPath> extends '/'
      ? NormalizePathLiteral<TPrefix>
      : `${NormalizePathLiteral<TPrefix>}${NormalizePathLiteral<TPath>}`;

/**
 * Unwraps a ForgeJS handler result (`TypedResponse<T>`, `Promise<TypedResponse<T>>`,
 * plain JSON return value, or `Response`).
 */
export type UnwrapHandlerResponse<TResult> = UnwrapResolvedResponse<Awaited<TResult>>;

type UnwrapResolvedResponse<T> = T extends Response
  ? '~forgeBody' extends keyof T
    ? Exclude<T['~forgeBody'], undefined>
    : unknown
  : T extends void | undefined
    ? void
    : T;

type ExtractValidatedMeta<THandler> = '~forgeRoute' extends keyof THandler
  ? Exclude<THandler['~forgeRoute'], undefined>
  : never;

type SchemaFieldInput<TSchemas, TKey extends string> = TKey extends keyof TSchemas
  ? TSchemas[TKey] extends StandardSchemaLike
    ? InferSchemaInput<TSchemas[TKey]>
    : never
  : never;

type SchemaFieldOutput<TSchemas, TKey extends string> = TKey extends keyof TSchemas
  ? TSchemas[TKey] extends StandardSchemaLike
    ? InferSchemaOutput<TSchemas[TKey]>
    : never
  : never;

type NonEmptyRecordOrNever<T> = keyof T extends never ? never : T;

/**
 * Infers a `RouteSpec` from a route path and either a `validatedHandler()` /
 * `validatedOpenApiHandler()` handler or a standard ForgeJS HTTP route handler.
 */
export type InferRouteSpec<TPath extends string, THandler> = [
  ExtractValidatedMeta<THandler>,
] extends [never]
  ? RouteSpec<
      NonEmptyRecordOrNever<ExtractPathParams<TPath>>,
      never,
      never,
      never,
      THandler extends (...args: never[]) => infer TResult
        ? UnwrapHandlerResponse<TResult>
        : unknown
    >
  : ExtractValidatedMeta<THandler> extends {
        readonly schemas: infer TSchemas;
        readonly result: infer TResult;
      }
    ? RouteSpec<
        [SchemaFieldInput<TSchemas, 'params'>] extends [never]
          ? NonEmptyRecordOrNever<ExtractPathParams<TPath>>
          : SchemaFieldInput<TSchemas, 'params'>,
        SchemaFieldInput<TSchemas, 'query'>,
        SchemaFieldInput<TSchemas, 'headers'>,
        SchemaFieldInput<TSchemas, 'body'>,
        [SchemaFieldOutput<TSchemas, 'response'>] extends [never]
          ? UnwrapHandlerResponse<TResult>
          : SchemaFieldOutput<TSchemas, 'response'>
      >
    : never;

/**
 * Marker interface satisfied by `createTypedApp()` and `defineContract()`.
 */
export interface RouteMapCarrier<TRoutes extends RouteMap = RouteMap> {
  readonly '~forgeRoutes'?: TRoutes;
}

export type ExtractRoutes<TSource> = TSource extends RouteMapCarrier<infer TRoutes>
  ? TRoutes
  : TSource extends RouteMap
    ? TSource
    : never;

type HasRequiredKeys<T> = [T] extends [never]
  ? false
  : {
        [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? never : K;
      }[keyof T] extends never
    ? false
    : true;

type IsBodyRequired<TBody> = [TBody] extends [never]
  ? false
  : undefined extends TBody
    ? false
    : true;

export type ClientBodyInit =
  | Record<string, unknown>
  | readonly unknown[]
  | string
  | number
  | boolean
  | null
  | FormData
  | URLSearchParams
  | Blob
  | ArrayBuffer
  | Uint8Array;

export interface RequestOverrideOptions {
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly retries?: number | RetryOptions | undefined;
  readonly throwOnError?: boolean | undefined;
  readonly credentials?: RequestCredentials | undefined;
  readonly cache?: RequestCache | undefined;
  readonly mode?: RequestMode | undefined;
  readonly redirect?: RequestRedirect | undefined;
  readonly referrerPolicy?: ReferrerPolicy | undefined;
}

type ParamsField<TParams> = [TParams] extends [never]
  ? { readonly params?: Readonly<Record<string, string | number>> | undefined }
  : HasRequiredKeys<TParams> extends true
    ? { readonly params: TParams }
    : { readonly params?: TParams | undefined };

type QueryField<TQuery> = [TQuery] extends [never]
  ? { readonly query?: Readonly<Record<string, unknown>> | undefined }
  : HasRequiredKeys<TQuery> extends true
    ? { readonly query: TQuery }
    : { readonly query?: TQuery | undefined };

type HeadersField<THeaders> = [THeaders] extends [never]
  ? { readonly headers?: HeadersInit | Readonly<Record<string, string | undefined>> | undefined }
  : HasRequiredKeys<THeaders> extends true
    ? { readonly headers: THeaders & Readonly<Record<string, string | undefined>> }
    : { readonly headers?: (THeaders & Readonly<Record<string, string | undefined>>) | undefined };

type BodyField<TBody> = [TBody] extends [never]
  ? { readonly body?: ClientBodyInit | undefined }
  : IsBodyRequired<TBody> extends true
    ? { readonly body: TBody }
    : { readonly body?: TBody | undefined };

export type RouteRequestInit<TSpec extends RouteSpec> = Prettify<
  ParamsField<TSpec['params']> &
    QueryField<TSpec['query']> &
    HeadersField<TSpec['headers']> &
    BodyField<TSpec['body']> &
    RequestOverrideOptions
>;

export type RouteUrlInit<TSpec extends RouteSpec> = Prettify<
  ParamsField<TSpec['params']> & QueryField<TSpec['query']>
>;

export interface TypedClientResponse<TData = unknown> {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly url: string;
  readonly raw: Response;
  json(): Promise<TData>;
  text(): Promise<string>;
  blob(): Promise<Blob>;
  arrayBuffer(): Promise<ArrayBuffer>;
  /**
   * Resolves to the typed JSON payload (or `undefined` on `204 No Content`),
   * or throws a structured `ForgeClientError` on non-2xx responses.
   */
  unwrap(): Promise<TData>;
}

export type EndpointFn<TSpec extends RouteSpec> =
  HasRequiredKeys<RouteRequestInit<TSpec>> extends true
    ? (init: RouteRequestInit<TSpec>) => Promise<TypedClientResponse<TSpec['response']>>
    : (init?: RouteRequestInit<TSpec>) => Promise<TypedClientResponse<TSpec['response']>>;

export type UrlBuilderFn<TSpec extends RouteSpec> =
  HasRequiredKeys<RouteUrlInit<TSpec>> extends true
    ? (init: RouteUrlInit<TSpec>) => string
    : (init?: RouteUrlInit<TSpec>) => string;

type MethodToProxyKey<M extends RpcHttpMethod> = M extends 'GET'
  ? '$get'
  : M extends 'POST'
    ? '$post'
    : M extends 'PUT'
      ? '$put'
      : M extends 'PATCH'
        ? '$patch'
        : M extends 'DELETE'
          ? '$delete'
          : M extends 'HEAD'
            ? '$head'
            : '$options';

type FirstAvailableSpec<TMethodMap extends MethodRouteMap> =
  TMethodMap[keyof TMethodMap & RpcHttpMethod] extends infer TSpec
    ? TSpec extends RouteSpec
      ? TSpec
      : never
    : never;

type PathNodeEndpoints<TMethodMap extends MethodRouteMap> = {
  readonly [M in keyof TMethodMap & RpcHttpMethod as MethodToProxyKey<M>]: TMethodMap[M] extends RouteSpec
    ? EndpointFn<TMethodMap[M]>
    : never;
} & {
  readonly $url: [FirstAvailableSpec<TMethodMap>] extends [never]
    ? (init?: { readonly params?: Readonly<Record<string, string | number>>; readonly query?: Readonly<Record<string, unknown>> }) => string
    : UrlBuilderFn<FirstAvailableSpec<TMethodMap>>;
};

type NormalizeSegmentKey<TSegment extends string> = TSegment extends `:${infer TRest}`
  ? `:${StripParamConstraint<TRest>}`
  : TSegment;

type SplitPathSegments<TPath extends string> = NormalizePathLiteral<TPath> extends '/'
  ? []
  : NormalizePathLiteral<TPath> extends `/${infer TRest}`
    ? SplitNonEmpty<TRest>
    : [];

type SplitNonEmpty<TPath extends string> = TPath extends `${infer THead}/${infer TTail}`
  ? [NormalizeSegmentKey<THead>, ...SplitNonEmpty<TTail>]
  : TPath extends ''
    ? []
    : [NormalizeSegmentKey<TPath>];

type PathSegmentsToTree<TSegments extends readonly string[], TLeaf> = TSegments extends readonly [
  infer THead extends string,
  ...infer TTail extends readonly string[],
]
  ? { readonly [K in THead]: PathSegmentsToTree<TTail, TLeaf> }
  : TLeaf;

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (
  k: infer I,
) => void
  ? I
  : never;

type ProxyTree<TRoutes extends RouteMap> = [keyof TRoutes] extends [never]
  ? Record<never, never>
  : UnionToIntersection<
      {
        [P in keyof TRoutes & string]: PathSegmentsToTree<
          SplitPathSegments<P>,
          PathNodeEndpoints<TRoutes[P]>
        >;
      }[keyof TRoutes & string]
    >;

type PathsForMethod<TRoutes extends RouteMap, TMethod extends RpcHttpMethod> = {
  [P in keyof TRoutes & string]: TMethod extends keyof TRoutes[P] ? P : never;
}[keyof TRoutes & string];

type LookupRouteSpec<
  TRoutes extends RouteMap,
  TMethod extends RpcHttpMethod,
  TPath extends string,
> = TPath extends keyof TRoutes
  ? TMethod extends keyof TRoutes[TPath]
    ? TRoutes[TPath][TMethod] extends RouteSpec
      ? TRoutes[TPath][TMethod]
      : never
    : never
  : never;

export interface FlatClientHelpers<TRoutes extends RouteMap> {
  /**
   * Executes a type-safe HTTP request using a flat `(method, pathTemplate, init)` signature.
   */
  request<
    TMethod extends RpcHttpMethod,
    TPath extends PathsForMethod<TRoutes, TMethod>,
  >(
    method: TMethod,
    path: TPath,
    ...args: HasRequiredKeys<RouteRequestInit<LookupRouteSpec<TRoutes, TMethod, TPath>>> extends true
      ? [init: RouteRequestInit<LookupRouteSpec<TRoutes, TMethod, TPath>>]
      : [init?: RouteRequestInit<LookupRouteSpec<TRoutes, TMethod, TPath>>]
  ): Promise<TypedClientResponse<LookupRouteSpec<TRoutes, TMethod, TPath>['response']>>;

  /**
   * Builds a type-safe URL string for a route template without issuing a network request.
   */
  url<TPath extends keyof TRoutes & string>(
    path: TPath,
    init?: {
      readonly params?: Readonly<Record<string, string | number>> | undefined;
      readonly query?: Readonly<Record<string, unknown>> | undefined;
    },
  ): string;
}

export type RpcClient<TRoutes extends RouteMap> = ProxyTree<TRoutes> & FlatClientHelpers<TRoutes>;

export type HeaderRecord = Readonly<Record<string, string | undefined>>;

export type HeadersProvider =
  | HeadersInit
  | HeaderRecord
  | (() => HeadersInit | HeaderRecord | Promise<HeadersInit | HeaderRecord>);

export interface RetryOptions {
  /** Maximum number of retry attempts after the initial attempt (default: `0`). */
  readonly maxRetries: number;
  /** Initial backoff delay in milliseconds (default: `150`). */
  readonly baseDelayMs?: number | undefined;
  /** Maximum backoff delay in milliseconds (default: `5000`). */
  readonly maxDelayMs?: number | undefined;
  /** HTTP methods eligible for retry (default: `['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']`). */
  readonly retryMethods?: readonly RpcHttpMethod[] | undefined;
  /** HTTP status codes eligible for retry (default: `[408, 429, 500, 502, 503, 504]`). */
  readonly retryStatusCodes?: readonly number[] | undefined;
}

export interface RequestInterceptorContext {
  readonly method: RpcHttpMethod;
  readonly path: string;
  readonly url: string;
  readonly headers: Headers;
  readonly attempt: number;
}

export interface ResponseInterceptorContext {
  readonly method: RpcHttpMethod;
  readonly path: string;
  readonly url: string;
  readonly response: Response;
  readonly durationMs: number;
  readonly attempt: number;
}

export interface ErrorInterceptorContext {
  readonly method: RpcHttpMethod;
  readonly path: string;
  readonly url: string;
  readonly error: ForgeClientError | Error;
  readonly attempt: number;
}

export type FetchLike = (input: Request | string | URL, init?: RequestInit) => Promise<Response> | Response;

export interface ForgeClientOptions {
  /** Custom `fetch` implementation (e.g. `app.fetch` for zero-socket in-memory testing). */
  readonly fetch?: FetchLike | undefined;
  /** Static headers or a sync/async headers factory invoked on every request. */
  readonly headers?: HeadersProvider | undefined;
  /** Default request timeout in milliseconds. */
  readonly timeoutMs?: number | undefined;
  /** Automatic retry configuration for transient errors on idempotent methods. */
  readonly retries?: number | RetryOptions | undefined;
  /** When `true`, non-2xx responses immediately throw `ForgeClientError`. */
  readonly throwOnError?: boolean | undefined;
  /** Default Fetch API credentials mode (e.g. `'include'` for cookie auth). */
  readonly credentials?: RequestCredentials | undefined;
  /** Lifecycle hook executed before each fetch attempt (may mutate `headers`). */
  readonly onRequest?: ((ctx: RequestInterceptorContext) => Promise<void> | void) | undefined;
  /** Lifecycle hook executed after each fetch response. */
  readonly onResponse?: ((ctx: ResponseInterceptorContext) => Promise<void> | void) | undefined;
  /** Lifecycle hook executed when a fetch error or HTTP error occurs. */
  readonly onError?: ((ctx: ErrorInterceptorContext) => Promise<void> | void) | undefined;
}

/**
 * Extracts the typed request options object for any RPC client endpoint function.
 */
export type InferRequest<TEndpoint extends (...args: never[]) => unknown> =
  Parameters<TEndpoint> extends [infer TInit, ...unknown[]] ? NonNullable<TInit> : never;

/**
 * Extracts the typed JSON response payload type for any RPC client endpoint function.
 */
export type InferResponse<TEndpoint extends (...args: never[]) => unknown> =
  Awaited<ReturnType<TEndpoint>> extends TypedClientResponse<infer TData> ? TData : never;
