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
  TransactionOptions,
  UnitOfWork,
} from './types.js';

export type SqliteRow = Readonly<Record<string, unknown>>;

export interface SqliteResultSet<TRow extends SqliteRow = SqliteRow> {
  readonly rows: readonly TRow[];
  readonly rowsAffected?: number;
  readonly lastInsertRowid?: bigint | number | undefined;
}

export interface SqliteStatement {
  readonly sql: string;
  readonly args?: readonly unknown[];
}

export interface SqliteTransactionLike {
  execute<TRow extends SqliteRow = SqliteRow>(
    stmt: string | SqliteStatement,
  ): Promise<SqliteResultSet<TRow>> | SqliteResultSet<TRow>;
  commit(): Promise<void> | void;
  rollback(): Promise<void> | void;
  close?(): Promise<void> | void;
}

/**
 * Structural SQLite / LibSQL / Turso client interface compatible with
 * `@libsql/client`, `bun:sqlite` adapters, and `better-sqlite3` wrappers.
 */
export interface SqliteClientLike {
  execute<TRow extends SqliteRow = SqliteRow>(
    stmt: string | SqliteStatement,
  ): Promise<SqliteResultSet<TRow>> | SqliteResultSet<TRow>;
  batch?(
    stmts: readonly (string | SqliteStatement)[],
    mode?: 'write' | 'read' | 'deferred',
  ): Promise<readonly SqliteResultSet[]> | readonly SqliteResultSet[];
  transaction?(
    mode?: 'write' | 'read' | 'deferred',
  ): Promise<SqliteTransactionLike> | SqliteTransactionLike;
  close?(): Promise<void> | void;
}

export type SqliteDriverFactory = (
  url: string,
  options: { readonly authToken?: string; readonly adapterOptions: SqliteAdapterOptions },
) => SqliteClientLike | Promise<SqliteClientLike>;

export interface SqliteAdapterOptions {
  readonly name?: string;
  /** `:memory:`, `file:./local.db`, `libsql://...`, or `https://...` (Turso/LibSQL). */
  readonly url?: string | SecretValue<string>;
  /** Optional auth token for remote LibSQL / Turso databases. */
  readonly authToken?: string | SecretValue<string>;
  /** Pre-instantiated SQLite/LibSQL client (zero dynamic imports). */
  readonly client?: SqliteClientLike;
  /** Optional lazy factory invoked on `connect()`. */
  readonly driverFactory?: SqliteDriverFactory;
}

export interface SqlitePluginOptions {
  readonly name?: string;
  readonly version?: string;
  readonly forgeVersion?: string;
  readonly adapterToken?: InjectionToken<
    DatabaseAdapter<SqliteClientLike, SqliteTransactionLike>
  >;
  readonly clientToken?: InjectionToken<SqliteClientLike>;
  readonly unitOfWorkToken?: InjectionToken<
    UnitOfWork<SqliteClientLike, SqliteTransactionLike>
  >;
  readonly healthCheckName?: string;
}

function isValidSqliteUrl(rawUrl: string): boolean {
  if (rawUrl === ':memory:') {
    return true;
  }
  const lower = rawUrl.toLowerCase();
  return (
    lower.startsWith('file:') ||
    lower.startsWith('libsql://') ||
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('ws://') ||
    lower.startsWith('wss://')
  );
}

function revealStringOrSecret(
  input: string | SecretValue<string> | undefined,
): string | undefined {
  if (input === undefined) return undefined;
  return isSecretValue(input) ? String(input.reveal()) : input;
}

function describeSqliteTarget(rawUrl: string | undefined): string {
  if (!rawUrl || rawUrl === ':memory:' || rawUrl.toLowerCase().startsWith('file:')) {
    return rawUrl ?? 'sqlite';
  }
  return redactDatabaseUrl(rawUrl);
}

export const sqliteConfigSchema: StandardSchemaLike<
  SqliteAdapterOptions,
  SqliteAdapterOptions
> = Object.freeze({
  '~standard': Object.freeze({
    version: 1 as const,
    vendor: 'forgejs',
    validate(value: unknown) {
      const issues: StandardSchemaIssueLike[] = [];
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { issues: [{ message: 'SQLite/LibSQL configuration must be an object' }] };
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

      if (unwrappedUrl !== undefined && !isValidSqliteUrl(unwrappedUrl)) {
        issues.push({
          path: ['url'],
          message: 'Expected a valid :memory:, file:, libsql://, or https:// SQLite URL',
        });
      }

      if (!hasClient && !hasFactory && unwrappedUrl === undefined) {
        issues.push({
          path: ['url'],
          message: 'Provide a client, driverFactory, or SQLite/LibSQL url',
        });
      }

      if (cfg['name'] !== undefined) {
        if (typeof cfg['name'] !== 'string' || cfg['name'].trim().length === 0) {
          issues.push({
            path: ['name'],
            message: 'Adapter name must be a non-empty string',
          });
        }
      }

      if (issues.length > 0) {
        return { issues };
      }
      return { value: value as SqliteAdapterOptions };
    },
  }),
});

export function createSqliteAdapter(
  options: SqliteAdapterOptions,
): DatabaseAdapter<SqliteClientLike, SqliteTransactionLike> {
  const adapterName = options.name ?? 'sqlite';
  const revealedUrl = revealStringOrSecret(options.url);
  const driverName =
    revealedUrl &&
    (revealedUrl.toLowerCase().startsWith('libsql://') ||
      revealedUrl.toLowerCase().startsWith('https://'))
      ? 'libsql'
      : 'sqlite';

  let state: DatabaseConnectionState = 'disconnected';
  let activeClient: SqliteClientLike | undefined;
  let connectInFlight: Promise<void> | undefined;

  return {
    name: adapterName,
    driver: driverName,

    get state(): DatabaseConnectionState {
      return state;
    },

    get client(): SqliteClientLike {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `SQLite/LibSQL adapter "${adapterName}" is not connected (state: ${state})`,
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
            const url = revealStringOrSecret(options.url) ?? ':memory:';
            const authToken = revealStringOrSecret(options.authToken);
            activeClient = await options.driverFactory(url, {
              ...(authToken !== undefined ? { authToken } : {}),
              adapterOptions: options,
            });
          } else {
            throw new DatabaseConnectionError(
              `SQLite/LibSQL adapter "${adapterName}" requires either "client" or "driverFactory" to connect to ${describeSqliteTarget(revealedUrl)}`,
            );
          }

          await activeClient.execute('SELECT 1');
          state = 'connected';
        } catch (err: unknown) {
          state = 'error';
          const normalized = normalizeDatabaseError(err);
          throw new DatabaseConnectionError(
            `Failed to connect SQLite/LibSQL adapter "${adapterName}" (${describeSqliteTarget(revealedUrl)})`,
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
        if (clientToClose?.close) {
          await clientToClose.close();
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
          `Cannot ping SQLite/LibSQL adapter "${adapterName}" while in "${state}" state`,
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
      fn: (tx: SqliteTransactionLike) => Promise<TResult>,
      txOptions?: TransactionOptions,
    ): Promise<TResult> {
      if (activeClient === undefined || state !== 'connected') {
        throw new DatabaseConnectionError(
          `Cannot begin transaction on SQLite/LibSQL adapter "${adapterName}" while "${state}"`,
        );
      }

      const mode: 'read' | 'write' = txOptions?.readOnly === true ? 'read' : 'write';

      if (typeof activeClient.transaction === 'function') {
        let tx: SqliteTransactionLike | undefined;
        try {
          tx = await activeClient.transaction(mode);
          const result = await fn(tx);
          await tx.commit();
          return result;
        } catch (err: unknown) {
          if (tx !== undefined) {
            try {
              await tx.rollback();
            } catch {
              // Preserve original error
            }
          }
          if (err instanceof DatabaseError) throw err;
          throw normalizeDatabaseError(err);
        } finally {
          if (tx?.close) {
            try {
              await tx.close();
            } catch {
              // Best-effort transaction cleanup
            }
          }
        }
      }

      // Fallback to SQL BEGIN / COMMIT / ROLLBACK for clients without native transaction()
      const clientRef = activeClient;
      let finished = false;
      const fallbackTx: SqliteTransactionLike = {
        execute: (stmt) => clientRef.execute(stmt),
        async commit() {
          if (!finished) {
            finished = true;
            await clientRef.execute('COMMIT');
          }
        },
        async rollback() {
          if (!finished) {
            finished = true;
            await clientRef.execute('ROLLBACK');
          }
        },
      };

      try {
        await clientRef.execute(mode === 'read' ? 'BEGIN DEFERRED' : 'BEGIN IMMEDIATE');
        const result = await fn(fallbackTx);
        await fallbackTx.commit();
        return result;
      } catch (err: unknown) {
        try {
          await fallbackTx.rollback();
        } catch {
          // Preserve original error
        }
        if (err instanceof DatabaseError) throw err;
        throw normalizeDatabaseError(err);
      }
    },
  };
}

export function createSqlitePlugin(
  options: SqlitePluginOptions = {},
): ForgePlugin<SqliteAdapterOptions, SqliteAdapterOptions> {
  return createDatabasePlugin<
    SqliteClientLike,
    SqliteTransactionLike,
    SqliteAdapterOptions,
    SqliteAdapterOptions
  >({
    name: options.name ?? '@forge-fr/database:sqlite',
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.forgeVersion !== undefined ? { forgeVersion: options.forgeVersion } : {}),
    ...(options.adapterToken !== undefined ? { adapterToken: options.adapterToken } : {}),
    ...(options.clientToken !== undefined ? { clientToken: options.clientToken } : {}),
    ...(options.unitOfWorkToken !== undefined
      ? { unitOfWorkToken: options.unitOfWorkToken }
      : {}),
    healthCheckName: options.healthCheckName ?? 'database:sqlite',
    configSchema: sqliteConfigSchema,
    createAdapter: (config) => createSqliteAdapter(config),
  });
}
