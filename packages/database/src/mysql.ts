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

export type MysqlRow = Readonly<Record<string, unknown>>;

/**
 * Structural subset of a `mysql2/promise` connection or PlanetScale serverless connection.
 */
export interface MysqlConnectionLike {
  execute<TRows = readonly MysqlRow[]>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<readonly [TRows, unknown]>;
  query?<TRows = readonly MysqlRow[]>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<readonly [TRows, unknown]>;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release?(): void;
  end?(): Promise<void>;
}

/**
 * Structural subset of a `mysql2/promise` pool or PlanetScale client.
 */
export interface MysqlClientLike {
  execute<TRows = readonly MysqlRow[]>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<readonly [TRows, unknown]>;
  query?<TRows = readonly MysqlRow[]>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<readonly [TRows, unknown]>;
  getConnection?(): Promise<MysqlConnectionLike>;
  beginTransaction?(): Promise<void>;
  commit?(): Promise<void>;
  rollback?(): Promise<void>;
  end(): Promise<void>;
}

export type MysqlDriverFactory = (
  url: string,
  options: MysqlAdapterOptions,
) => MysqlClientLike | Promise<MysqlClientLike>;

export interface MysqlAdapterOptions {
  readonly name?: string;
  readonly url?: string | SecretValue<string>;
  readonly connectionLimit?: number;
  readonly connectTimeoutMs?: number;
  readonly client?: MysqlClientLike;
  readonly driverFactory?: MysqlDriverFactory;
}

export interface MysqlPluginOptions {
  readonly name?: string;
  readonly version?: string;
  readonly forgeVersion?: string;
  readonly adapterToken?: InjectionToken<
    DatabaseAdapter<MysqlClientLike, MysqlConnectionLike>
  >;
  readonly clientToken?: InjectionToken<MysqlClientLike>;
  readonly unitOfWorkToken?: InjectionToken<
    UnitOfWork<MysqlClientLike, MysqlConnectionLike>
  >;
  readonly healthCheckName?: string;
}

const MYSQL_ISOLATION_SQL: Readonly<Record<TransactionIsolationLevel, string>> = Object.freeze({
  read_uncommitted: 'SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED',
  read_committed: 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
  repeatable_read: 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',
  serializable: 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE',
});

function hasValidMysqlScheme(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase();
  return lower.startsWith('mysql://') || lower.startsWith('mysql2://');
}

function revealUrl(input: string | SecretValue<string> | undefined): string | undefined {
  if (input === undefined) return undefined;
  return isSecretValue(input) ? String(input.reveal()) : input;
}

export const mysqlConfigSchema: StandardSchemaLike<
  MysqlAdapterOptions,
  MysqlAdapterOptions
> = Object.freeze({
  '~standard': Object.freeze({
    version: 1 as const,
    vendor: 'forgejs',
    validate(value: unknown) {
      const issues: StandardSchemaIssueLike[] = [];
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { issues: [{ message: 'MySQL configuration must be an object' }] };
      }

      const cfg = value as Record<string, unknown>;
      const rawUrl = cfg['url'];
      const hasClient = typeof cfg['client'] === 'object' && cfg['client'] !== null;
      const hasFactory = typeof cfg['driverFactory'] === 'function';

      let unwrappedUrl: string | undefined;
      if (typeof rawUrl === 'string') {
        unwrappedUrl = rawUrl;
      } else if (isSecretValue(rawUrl)) {
        const revealed = rawUrl.reveal();
        if (typeof revealed === 'string') {
          unwrappedUrl = revealed;
        }
      }

      if (unwrappedUrl !== undefined && !hasValidMysqlScheme(unwrappedUrl)) {
        issues.push({
          path: ['url'],
          message: 'Expected a valid mysql:// or mysql2:// connection URL',
        });
      }

      if (!hasClient && !hasFactory && unwrappedUrl === undefined) {
        issues.push({
          path: ['url'],
          message: 'Provide a client, driverFactory, or mysql:// connection URL',
        });
      }

      if (cfg['connectionLimit'] !== undefined) {
        if (
          typeof cfg['connectionLimit'] !== 'number' ||
          !Number.isInteger(cfg['connectionLimit']) ||
          cfg['connectionLimit'] < 1 ||
          cfg['connectionLimit'] > 1000
        ) {
          issues.push({
            path: ['connectionLimit'],
            message: 'connectionLimit must be an integer between 1 and 1000',
          });
        }
      }

      if (issues.length > 0) {
        return { issues };
      }
      return { value: value as MysqlAdapterOptions };
    },
  }),
});

export function createMysqlAdapter(
  options: MysqlAdapterOptions,
): DatabaseAdapter<MysqlClientLike, MysqlConnectionLike> {
  const adapterName = options.name ?? 'mysql';
  const rawUrl = revealUrl(options.url);
  let state: DatabaseConnectionState = 'disconnected';
  let activeClient: MysqlClientLike | undefined;
  let connectInFlight: Promise<void> | undefined;

  return {
    name: adapterName,
    driver: 'mysql',

    get state(): DatabaseConnectionState {
      return state;
    },

    get client(): MysqlClientLike {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `MySQL adapter "${adapterName}" is not connected (state: ${state})`,
        );
      }
      return activeClient;
    },

    async connect(): Promise<void> {
      if (state === 'connected' && activeClient !== undefined) {
        return;
      }
      if (connectInFlight !== undefined) {
        return connectInFlight;
      }

      const task = (async (): Promise<void> => {
        state = 'connecting';
        try {
          if (options.client !== undefined) {
            activeClient = options.client;
          } else if (options.driverFactory !== undefined) {
            activeClient = await options.driverFactory(rawUrl ?? '', options);
          } else {
            throw new DatabaseConnectionError(
              `MySQL adapter "${adapterName}" requires either "client" or "driverFactory" (${rawUrl ? redactDatabaseUrl(rawUrl) : 'no url'})`,
            );
          }

          await activeClient.execute('SELECT 1');
          state = 'connected';
        } catch (err: unknown) {
          state = 'error';
          const normalized = normalizeDatabaseError(err);
          throw new DatabaseConnectionError(
            `Failed to connect MySQL adapter "${adapterName}" (${rawUrl ? redactDatabaseUrl(rawUrl) : 'injected-client'})`,
            {
              cause: normalized,
              ...(normalized.driverCode !== undefined ? { driverCode: normalized.driverCode } : {}),
            },
          );
        } finally {
          connectInFlight = undefined;
        }
      })();

      connectInFlight = task;
      return task;
    },

    async disconnect(): Promise<void> {
      if (state === 'disconnected' && activeClient === undefined) {
        return;
      }
      state = 'disconnecting';
      const clientToClose = activeClient;
      activeClient = undefined;
      try {
        if (clientToClose !== undefined) {
          await clientToClose.end();
        }
        state = 'disconnected';
      } catch (err: unknown) {
        state = 'error';
        throw normalizeDatabaseError(err);
      }
    },

    async ping(): Promise<DatabasePingResult> {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cannot ping MySQL adapter "${adapterName}" while in "${state}" state`,
        );
      }
      const start = performance.now();
      try {
        await activeClient.execute('SELECT 1');
        return {
          ok: true,
          latencyMs: Math.max(0, Math.round((performance.now() - start) * 100) / 100),
        };
      } catch (err: unknown) {
        throw normalizeDatabaseError(err);
      }
    },

    async transaction<TResult>(
      fn: (tx: MysqlConnectionLike) => Promise<TResult>,
      txOptions?: TransactionOptions,
    ): Promise<TResult> {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cannot begin transaction on MySQL adapter "${adapterName}" while "${state}"`,
        );
      }

      let conn: MysqlConnectionLike | undefined;
      let shouldRelease = false;

      try {
        if (typeof activeClient.getConnection === 'function') {
          conn = await activeClient.getConnection();
          shouldRelease = true;
        } else if (
          typeof activeClient.beginTransaction === 'function' &&
          typeof activeClient.commit === 'function' &&
          typeof activeClient.rollback === 'function'
        ) {
          conn = activeClient as unknown as MysqlConnectionLike;
        } else {
          throw new DatabaseError(
            `MySQL client on adapter "${adapterName}" does not support transactions`,
            { code: 'DB_TRANSACTIONS_UNSUPPORTED', statusCode: 500, expose: false },
          );
        }

        if (txOptions?.isolationLevel !== undefined) {
          await conn.execute(MYSQL_ISOLATION_SQL[txOptions.isolationLevel]);
        }
        if (txOptions?.readOnly === true) {
          await conn.execute('SET TRANSACTION READ ONLY');
        }

        await conn.beginTransaction();
        const result = await fn(conn);
        await conn.commit();
        return result;
      } catch (err: unknown) {
        if (conn !== undefined) {
          try {
            await conn.rollback();
          } catch {
            // Preserve original error
          }
        }
        if (err instanceof DatabaseError) throw err;
        throw normalizeDatabaseError(err);
      } finally {
        if (shouldRelease && conn?.release) {
          conn.release();
        }
      }
    },
  };
}

export function createMysqlPlugin(
  options: MysqlPluginOptions = {},
): ForgePlugin<MysqlAdapterOptions, MysqlAdapterOptions> {
  return createDatabasePlugin<
    MysqlClientLike,
    MysqlConnectionLike,
    MysqlAdapterOptions,
    MysqlAdapterOptions
  >({
    name: options.name ?? '@forge-fr/database:mysql',
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.forgeVersion !== undefined ? { forgeVersion: options.forgeVersion } : {}),
    ...(options.adapterToken !== undefined ? { adapterToken: options.adapterToken } : {}),
    ...(options.clientToken !== undefined ? { clientToken: options.clientToken } : {}),
    ...(options.unitOfWorkToken !== undefined
      ? { unitOfWorkToken: options.unitOfWorkToken }
      : {}),
    healthCheckName: options.healthCheckName ?? 'database:mysql',
    configSchema: mysqlConfigSchema,
    createAdapter: (config) => createMysqlAdapter(config),
  });
}
