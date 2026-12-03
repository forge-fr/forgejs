import {
  isSecretValue,
  type ForgePlugin,
  type InjectionToken,
  type SecretValue,
  type StandardSchemaIssueLike,
  type StandardSchemaLike,
} from '@forge-fr/core';
import {
  DatabaseConnectionError,
  DatabaseError,
  DatabaseTimeoutError,
  normalizeDatabaseError,
  redactDatabaseUrl,
} from './errors.js';
import { createDatabasePlugin } from './plugin.js';
import type {
  DatabaseAdapter,
  DatabaseConnectionState,
  DatabasePingResult,
  TransactionIsolationLevel,
  TransactionOptions,
  UnitOfWork,
} from './types.js';

export type NeonRow = Readonly<Record<string, unknown>>;

export interface NeonQueryResult<TRow extends NeonRow = NeonRow> {
  readonly rows: readonly TRow[];
  readonly rowCount: number;
  readonly command?: string;
}

export interface NeonBatchStatement {
  readonly query: string;
  readonly params?: readonly unknown[];
}

export interface NeonHttpClient {
  query<TRow extends NeonRow = NeonRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<NeonQueryResult<TRow>>;
  batch<TRow extends NeonRow = NeonRow>(
    statements: readonly NeonBatchStatement[],
    options?: TransactionOptions,
  ): Promise<readonly NeonQueryResult<TRow>[]>;
}

/**
 * Atomic HTTP batch transaction client for Neon Serverless PostgreSQL.
 * Statements queued with `queue()` execute in a single atomic PostgreSQL transaction
 * over Neon's `/sql` batch protocol when the callback resolves.
 */
export interface NeonTransactionBatchClient {
  queue(sql: string, params?: readonly unknown[]): void;
  readonly queuedCount: number;
  query<TRow extends NeonRow = NeonRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<NeonQueryResult<TRow>>;
}

export interface NeonHttpAdapterOptions {
  readonly name?: string;
  /** PostgreSQL connection string (`postgres://` or `postgresql://`). */
  readonly url: string | SecretValue<string>;
  /** Optional override for the Neon HTTP SQL endpoint (default: `https://<host>/sql`). */
  readonly endpoint?: string;
  /** Opt-in for plain `http://` endpoints in local development/tests only. Default: `false`. */
  readonly allowInsecureHttp?: boolean;
  /** Per-request HTTP timeout in milliseconds. Default: `15000`. */
  readonly timeoutMs?: number;
  /** Custom `fetch` implementation for testing or custom transports. */
  readonly fetch?: typeof fetch;
}

export interface NeonHttpPluginOptions {
  readonly name?: string;
  readonly version?: string;
  readonly forgeVersion?: string;
  readonly adapterToken?: InjectionToken<
    DatabaseAdapter<NeonHttpClient, NeonTransactionBatchClient>
  >;
  readonly clientToken?: InjectionToken<NeonHttpClient>;
  readonly unitOfWorkToken?: InjectionToken<
    UnitOfWork<NeonHttpClient, NeonTransactionBatchClient>
  >;
  readonly healthCheckName?: string;
}

const NEON_ISOLATION_HEADER: Readonly<Record<TransactionIsolationLevel, string>> = Object.freeze({
  read_uncommitted: 'ReadUncommitted',
  read_committed: 'ReadCommitted',
  repeatable_read: 'RepeatableRead',
  serializable: 'Serializable',
});

function revealConnectionString(input: string | SecretValue<string>): string {
  return isSecretValue(input) ? String(input.reveal()) : input;
}

function hasValidPostgresUrl(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase();
  return lower.startsWith('postgres://') || lower.startsWith('postgresql://');
}

function resolveNeonEndpoint(
  connectionString: string,
  customEndpoint: string | undefined,
  allowInsecureHttp: boolean,
): string {
  if (customEndpoint !== undefined) {
    const parsed = new URL(customEndpoint);
    if (parsed.protocol !== 'https:' && !(allowInsecureHttp && parsed.protocol === 'http:')) {
      throw new DatabaseConnectionError(
        'Neon HTTP endpoint must use https:// (set allowInsecureHttp: true only for local testing)',
      );
    }
    return parsed.toString();
  }

  const parsedPg = new URL(connectionString);
  if (!parsedPg.hostname) {
    throw new DatabaseConnectionError('Invalid Neon PostgreSQL connection URL: missing hostname');
  }
  return `https://${parsedPg.hostname}/sql`;
}

export const neonConfigSchema: StandardSchemaLike<
  NeonHttpAdapterOptions,
  NeonHttpAdapterOptions
> = Object.freeze({
  '~standard': Object.freeze({
    version: 1 as const,
    vendor: 'forgejs',
    validate(value: unknown) {
      const issues: StandardSchemaIssueLike[] = [];
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { issues: [{ message: 'Neon HTTP configuration must be an object' }] };
      }
      const cfg = value as Record<string, unknown>;
      const rawUrl = cfg['url'];
      let unwrapped: string | undefined;
      if (typeof rawUrl === 'string') {
        unwrapped = rawUrl;
      } else if (isSecretValue(rawUrl)) {
        const revealed = rawUrl.reveal();
        if (typeof revealed === 'string') unwrapped = revealed;
      }
      if (!unwrapped || !hasValidPostgresUrl(unwrapped)) {
        issues.push({
          path: ['url'],
          message: 'Expected a valid postgres:// or postgresql:// Neon connection URL',
        });
      }
      if (cfg['timeoutMs'] !== undefined) {
        if (
          typeof cfg['timeoutMs'] !== 'number' ||
          !Number.isFinite(cfg['timeoutMs']) ||
          cfg['timeoutMs'] <= 0
        ) {
          issues.push({
            path: ['timeoutMs'],
            message: 'timeoutMs must be a positive number',
          });
        }
      }
      if (issues.length > 0) {
        return { issues };
      }
      return { value: value as NeonHttpAdapterOptions };
    },
  }),
});

interface NeonErrorBody {
  readonly message?: string;
  readonly code?: string;
  readonly constraint?: string;
  readonly table?: string;
  readonly column?: string;
}

interface NeonSqlResponseBody<TRow extends NeonRow = NeonRow> {
  readonly rows?: readonly TRow[];
  readonly rowCount?: number;
  readonly command?: string;
}

interface NeonBatchResponseBody<TRow extends NeonRow = NeonRow> {
  readonly results?: readonly NeonSqlResponseBody<TRow>[];
}

/**
 * Creates a zero-dependency Edge-native Neon Serverless PostgreSQL HTTP adapter
 * using only Web Standard `fetch` and `AbortController`.
 */
export function createNeonHttpAdapter(
  options: NeonHttpAdapterOptions,
): DatabaseAdapter<NeonHttpClient, NeonTransactionBatchClient> {
  const adapterName = options.name ?? 'neon-http';
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const allowInsecureHttp = options.allowInsecureHttp ?? false;

  let state: DatabaseConnectionState = 'disconnected';
  let activeClient: NeonHttpClient | undefined;

  async function executeHttp<TBody>(
    endpoint: string,
    connectionString: string,
    payload: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<TBody> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'neon-connection-string': connectionString,
          'neon-raw-text-output': 'false',
          'neon-array-mode': 'false',
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        let errJson: NeonErrorBody = {};
        try {
          errJson = (await response.json()) as NeonErrorBody;
        } catch {
          // Non-JSON error body
        }
        if (response.status === 503 || response.status === 502) {
          throw new DatabaseConnectionError(
            errJson.message ?? `Neon HTTP endpoint returned ${response.status}`,
            { ...(errJson.code !== undefined ? { driverCode: errJson.code } : {}) },
          );
        }
        if (response.status === 504 || response.status === 408) {
          throw new DatabaseTimeoutError(
            errJson.message ?? `Neon HTTP endpoint timed out (${response.status})`,
          );
        }
        throw normalizeDatabaseError({
          code: errJson.code,
          constraint: errJson.constraint,
          table: errJson.table,
          column: errJson.column,
          message: errJson.message ?? `Neon HTTP query failed with status ${response.status}`,
        });
      }

      return (await response.json()) as TBody;
    } catch (err: unknown) {
      if (timedOut) {
        throw new DatabaseTimeoutError(`Neon HTTP request timed out after ${timeoutMs}ms`, {
          cause: err,
        });
      }
      if (err instanceof DatabaseError) throw err;
      throw normalizeDatabaseError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  function buildClient(endpoint: string, connectionString: string): NeonHttpClient {
    return {
      async query<TRow extends NeonRow = NeonRow>(
        sql: string,
        params: readonly unknown[] = [],
      ): Promise<NeonQueryResult<TRow>> {
        const body = await executeHttp<NeonSqlResponseBody<TRow>>(endpoint, connectionString, {
          query: sql,
          params,
        });
        const rows = body.rows ?? [];
        return {
          rows,
          rowCount: body.rowCount ?? rows.length,
          ...(body.command !== undefined ? { command: body.command } : {}),
        };
      },

      async batch<TRow extends NeonRow = NeonRow>(
        statements: readonly NeonBatchStatement[],
        txOptions?: TransactionOptions,
      ): Promise<readonly NeonQueryResult<TRow>[]> {
        if (statements.length === 0) {
          return [];
        }
        const headers: Record<string, string> = {};
        if (txOptions?.isolationLevel !== undefined) {
          headers['neon-batch-isolation-level'] = NEON_ISOLATION_HEADER[txOptions.isolationLevel];
        }
        if (txOptions?.readOnly === true) {
          headers['neon-batch-read-only'] = 'true';
        }
        if (txOptions?.deferrable === true) {
          headers['neon-batch-deferrable'] = 'true';
        }

        const body = await executeHttp<NeonBatchResponseBody<TRow>>(
          endpoint,
          connectionString,
          {
            queries: statements.map((stmt) => ({
              query: stmt.query,
              params: stmt.params ?? [],
            })),
          },
          headers,
        );

        return (body.results ?? []).map((entry) => {
          const rows = entry.rows ?? [];
          return {
            rows,
            rowCount: entry.rowCount ?? rows.length,
            ...(entry.command !== undefined ? { command: entry.command } : {}),
          };
        });
      },
    };
  }

  return {
    name: adapterName,
    driver: 'neon-http',

    get state(): DatabaseConnectionState {
      return state;
    },

    get client(): NeonHttpClient {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `Neon HTTP adapter "${adapterName}" is not connected (state: ${state})`,
        );
      }
      return activeClient;
    },

    async connect(): Promise<void> {
      if (state === 'connected' && activeClient !== undefined) return;
      state = 'connecting';
      const connectionString = revealConnectionString(options.url);
      try {
        const endpoint = resolveNeonEndpoint(
          connectionString,
          options.endpoint,
          allowInsecureHttp,
        );
        const client = buildClient(endpoint, connectionString);
        await client.query('SELECT 1');
        activeClient = client;
        state = 'connected';
      } catch (err: unknown) {
        state = 'error';
        const normalized = normalizeDatabaseError(err);
        throw new DatabaseConnectionError(
          `Failed to connect Neon HTTP adapter "${adapterName}" (${redactDatabaseUrl(connectionString)})`,
          {
            cause: normalized,
            ...(normalized.driverCode !== undefined ? { driverCode: normalized.driverCode } : {}),
          },
        );
      }
    },

    async disconnect(): Promise<void> {
      activeClient = undefined;
      state = 'disconnected';
    },

    async ping(): Promise<DatabasePingResult> {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cannot ping Neon HTTP adapter "${adapterName}" while in "${state}" state`,
        );
      }
      const start = performance.now();
      await activeClient.query('SELECT 1');
      return {
        ok: true,
        latencyMs: Math.max(0, Math.round((performance.now() - start) * 100) / 100),
      };
    },

    async transaction<TResult>(
      fn: (tx: NeonTransactionBatchClient) => Promise<TResult>,
      txOptions?: TransactionOptions,
    ): Promise<TResult> {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cannot run Neon HTTP transaction on "${adapterName}" while "${state}"`,
        );
      }

      const clientRef = activeClient;
      const queued: NeonBatchStatement[] = [];
      const txClient: NeonTransactionBatchClient = {
        queue(sql: string, params?: readonly unknown[]): void {
          queued.push(params !== undefined ? { query: sql, params } : { query: sql });
        },
        get queuedCount(): number {
          return queued.length;
        },
        query: (sql, params) => clientRef.query(sql, params),
      };

      try {
        const result = await fn(txClient);
        if (queued.length > 0) {
          await clientRef.batch(queued, txOptions);
        }
        return result;
      } catch (err: unknown) {
        if (err instanceof DatabaseError) throw err;
        throw normalizeDatabaseError(err);
      }
    },
  };
}

export function createNeonHttpPlugin(
  options: NeonHttpPluginOptions = {},
): ForgePlugin<NeonHttpAdapterOptions, NeonHttpAdapterOptions> {
  return createDatabasePlugin<
    NeonHttpClient,
    NeonTransactionBatchClient,
    NeonHttpAdapterOptions,
    NeonHttpAdapterOptions
  >({
    name: options.name ?? '@forge-fr/database:neon-http',
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.forgeVersion !== undefined ? { forgeVersion: options.forgeVersion } : {}),
    ...(options.adapterToken !== undefined ? { adapterToken: options.adapterToken } : {}),
    ...(options.clientToken !== undefined ? { clientToken: options.clientToken } : {}),
    ...(options.unitOfWorkToken !== undefined
      ? { unitOfWorkToken: options.unitOfWorkToken }
      : {}),
    healthCheckName: options.healthCheckName ?? 'database:neon-http',
    configSchema: neonConfigSchema,
    createAdapter: (config) => createNeonHttpAdapter(config),
  });
}
