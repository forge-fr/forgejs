import type { ForgePlugin, InjectionToken } from '@forge-fr/core';
import { DatabaseConnectionError, DatabaseError, normalizeDatabaseError } from './errors.js';
import { createDatabasePlugin } from './plugin.js';
import type {
  DatabaseAdapter,
  DatabaseConnectionState,
  DatabasePingResult,
  TransactionOptions,
  UnitOfWork,
} from './types.js';

export interface D1MetaLike {
  readonly duration?: number;
  readonly changes?: number;
  readonly last_row_id?: number;
  readonly rows_read?: number;
  readonly rows_written?: number;
}

export interface D1ResultLike<TRow = Record<string, unknown>> {
  readonly results?: readonly TRow[];
  readonly success: boolean;
  readonly error?: string;
  readonly meta?: D1MetaLike;
}

export interface D1ExecResultLike {
  readonly count: number;
  readonly duration: number;
}

export interface D1PreparedStatementLike {
  bind(...values: readonly unknown[]): D1PreparedStatementLike;
  first<TRow = Record<string, unknown>>(colName?: string): Promise<TRow | null>;
  run<TRow = Record<string, unknown>>(): Promise<D1ResultLike<TRow>>;
  all<TRow = Record<string, unknown>>(): Promise<D1ResultLike<TRow>>;
  raw<TValue = unknown[]>(): Promise<readonly TValue[]>;
}

/**
 * Structural subset of Cloudflare Workers `D1Database` binding (`env.DB`).
 */
export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<TRow = Record<string, unknown>>(
    statements: readonly D1PreparedStatementLike[],
  ): Promise<readonly D1ResultLike<TRow>[]>;
  exec?(query: string): Promise<D1ExecResultLike>;
}

export interface D1BatchStatement {
  readonly sql: string;
  readonly params?: readonly unknown[];
}

export interface D1ClientHelper {
  readonly binding: D1DatabaseLike;
  query<TRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<readonly TRow[]>;
  first<TRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<TRow | null>;
  execute(sql: string, params?: readonly unknown[]): Promise<D1ResultLike>;
  batch<TRow = Record<string, unknown>>(
    statements: readonly D1BatchStatement[],
  ): Promise<readonly D1ResultLike<TRow>[]>;
}

/**
 * Cloudflare D1 atomic batch transaction client.
 * D1 runs statements atomically via `binding.batch([...])` — queue statements via `queue()`
 * and they will execute together in a single atomic transaction when the callback completes.
 */
export interface D1TransactionBatchClient {
  readonly binding: D1DatabaseLike;
  queue(sql: string, params?: readonly unknown[]): void;
  readonly queuedCount: number;
  query<TRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<readonly TRow[]>;
  first<TRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<TRow | null>;
}

export interface D1AdapterOptions {
  readonly name?: string;
  /** Cloudflare Workers `D1Database` binding (e.g. `env.DB`). */
  readonly binding: D1DatabaseLike;
}

export interface D1PluginOptions {
  readonly name?: string;
  readonly version?: string;
  readonly forgeVersion?: string;
  readonly adapterToken?: InjectionToken<
    DatabaseAdapter<D1ClientHelper, D1TransactionBatchClient>
  >;
  readonly clientToken?: InjectionToken<D1ClientHelper>;
  readonly unitOfWorkToken?: InjectionToken<
    UnitOfWork<D1ClientHelper, D1TransactionBatchClient>
  >;
  readonly healthCheckName?: string;
}

function bindStatement(
  binding: D1DatabaseLike,
  sql: string,
  params?: readonly unknown[],
): D1PreparedStatementLike {
  const prepared = binding.prepare(sql);
  return params && params.length > 0 ? prepared.bind(...params) : prepared;
}

function assertD1Success<TRow>(result: D1ResultLike<TRow>): D1ResultLike<TRow> {
  if (!result.success) {
    throw normalizeDatabaseError(new Error(result.error ?? 'Cloudflare D1 query failed'));
  }
  return result;
}

function createD1Helper(binding: D1DatabaseLike): D1ClientHelper {
  return {
    binding,

    async query<TRow = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<readonly TRow[]> {
      try {
        const res = assertD1Success(await bindStatement(binding, sql, params).all<TRow>());
        return res.results ?? [];
      } catch (err: unknown) {
        throw normalizeDatabaseError(err);
      }
    },

    async first<TRow = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<TRow | null> {
      try {
        return await bindStatement(binding, sql, params).first<TRow>();
      } catch (err: unknown) {
        throw normalizeDatabaseError(err);
      }
    },

    async execute(sql: string, params?: readonly unknown[]): Promise<D1ResultLike> {
      try {
        return assertD1Success(await bindStatement(binding, sql, params).run());
      } catch (err: unknown) {
        throw normalizeDatabaseError(err);
      }
    },

    async batch<TRow = Record<string, unknown>>(
      statements: readonly D1BatchStatement[],
    ): Promise<readonly D1ResultLike<TRow>[]> {
      if (statements.length === 0) {
        return [];
      }
      try {
        const prepared = statements.map((s) => bindStatement(binding, s.sql, s.params));
        const results = await binding.batch<TRow>(prepared);
        for (const result of results) {
          assertD1Success(result);
        }
        return results;
      } catch (err: unknown) {
        throw normalizeDatabaseError(err);
      }
    },
  };
}

/**
 * Creates a zero-dependency Edge-native Cloudflare D1 database adapter compatible
 * with `createDatabasePlugin()` and `createUnitOfWork()`.
 */
export function createD1Adapter(
  options: D1AdapterOptions,
): DatabaseAdapter<D1ClientHelper, D1TransactionBatchClient> {
  const adapterName = options.name ?? 'd1';
  const helper = createD1Helper(options.binding);
  let state: DatabaseConnectionState = 'disconnected';

  return {
    name: adapterName,
    driver: 'd1',

    get state(): DatabaseConnectionState {
      return state;
    },

    get client(): D1ClientHelper {
      if (state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cloudflare D1 adapter "${adapterName}" is not connected (state: ${state})`,
        );
      }
      return helper;
    },

    async connect(): Promise<void> {
      if (state === 'connected') return;
      state = 'connecting';
      try {
        await options.binding.prepare('SELECT 1').first();
        state = 'connected';
      } catch (err: unknown) {
        state = 'error';
        throw new DatabaseConnectionError(
          `Failed to verify Cloudflare D1 binding "${adapterName}"`,
          { cause: normalizeDatabaseError(err) },
        );
      }
    },

    async disconnect(): Promise<void> {
      state = 'disconnected';
    },

    async ping(): Promise<DatabasePingResult> {
      if (state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cannot ping Cloudflare D1 adapter "${adapterName}" while in "${state}" state`,
        );
      }
      const start = performance.now();
      try {
        await options.binding.prepare('SELECT 1').first();
        return {
          ok: true,
          latencyMs: Math.max(0, Math.round((performance.now() - start) * 100) / 100),
        };
      } catch (err: unknown) {
        throw normalizeDatabaseError(err);
      }
    },

    async transaction<TResult>(
      fn: (tx: D1TransactionBatchClient) => Promise<TResult>,
      _options?: TransactionOptions,
    ): Promise<TResult> {
      if (state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cannot run D1 batch transaction on "${adapterName}" while "${state}"`,
        );
      }

      const queued: D1BatchStatement[] = [];
      const txClient: D1TransactionBatchClient = {
        binding: options.binding,
        queue(sql: string, params?: readonly unknown[]): void {
          queued.push(params !== undefined ? { sql, params } : { sql });
        },
        get queuedCount(): number {
          return queued.length;
        },
        query: (sql, params) => helper.query(sql, params),
        first: (sql, params) => helper.first(sql, params),
      };

      try {
        const result = await fn(txClient);
        if (queued.length > 0) {
          await helper.batch(queued);
        }
        return result;
      } catch (err: unknown) {
        if (err instanceof DatabaseError) throw err;
        throw normalizeDatabaseError(err);
      }
    },
  };
}

export function createD1Plugin(
  options: D1PluginOptions = {},
): ForgePlugin<D1AdapterOptions, D1AdapterOptions> {
  return createDatabasePlugin<
    D1ClientHelper,
    D1TransactionBatchClient,
    D1AdapterOptions,
    D1AdapterOptions
  >({
    name: options.name ?? '@forge-fr/database:d1',
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.forgeVersion !== undefined ? { forgeVersion: options.forgeVersion } : {}),
    ...(options.adapterToken !== undefined ? { adapterToken: options.adapterToken } : {}),
    ...(options.clientToken !== undefined ? { clientToken: options.clientToken } : {}),
    ...(options.unitOfWorkToken !== undefined
      ? { unitOfWorkToken: options.unitOfWorkToken }
      : {}),
    healthCheckName: options.healthCheckName ?? 'database:d1',
    createAdapter: (config) => createD1Adapter(config),
  });
}
