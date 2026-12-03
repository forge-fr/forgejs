import { describe, expect, it, vi } from 'vitest';
import { createKernel, secret } from '@forge-fr/core';
import {
  DatabaseCheckViolationError,
  DatabaseConnectionError,
  DatabaseForeignKeyViolationError,
  DatabaseNotNullViolationError,
  DatabaseSerializationError,
  DatabaseTimeoutError,
  DatabaseUniqueViolationError,
  createD1Adapter,
  createD1Plugin,
  createDatabaseToken,
  createMysqlAdapter,
  createMysqlPlugin,
  createNeonHttpAdapter,
  createNeonHttpPlugin,
  createSqliteAdapter,
  createSqlitePlugin,
  createUnitOfWork,
  mysqlConfigSchema,
  neonConfigSchema,
  normalizeDatabaseError,
  sqliteConfigSchema,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type MysqlClientLike,
  type MysqlConnectionLike,
  type SqliteClientLike,
  type SqliteTransactionLike,
} from '@forge-fr/database';
import * as DatabaseEdge from '@forge-fr/database/edge';

describe('Cross-engine normalizeDatabaseError()', () => {
  it('normalizes SQLite / LibSQL / D1 constraint and lock error codes', () => {
    expect(normalizeDatabaseError({ code: 'SQLITE_CONSTRAINT_UNIQUE', message: 'UNIQUE failed' }))
      .toBeInstanceOf(DatabaseUniqueViolationError);
    expect(normalizeDatabaseError({ code: 'SQLITE_CONSTRAINT_PRIMARYKEY', message: 'PK failed' }))
      .toBeInstanceOf(DatabaseUniqueViolationError);
    expect(normalizeDatabaseError({ code: 'SQLITE_CONSTRAINT_FOREIGNKEY', message: 'FK failed' }))
      .toBeInstanceOf(DatabaseForeignKeyViolationError);
    expect(normalizeDatabaseError({ code: 'SQLITE_CONSTRAINT_NOTNULL', message: 'NOT NULL failed' }))
      .toBeInstanceOf(DatabaseNotNullViolationError);
    expect(normalizeDatabaseError({ code: 'SQLITE_CONSTRAINT_CHECK', message: 'CHECK failed' }))
      .toBeInstanceOf(DatabaseCheckViolationError);
    expect(normalizeDatabaseError({ code: 'SQLITE_BUSY', message: 'database is locked' }))
      .toBeInstanceOf(DatabaseSerializationError);
    expect(normalizeDatabaseError({ code: 'SQLITE_CANTOPEN', message: 'unable to open db' }))
      .toBeInstanceOf(DatabaseConnectionError);
  });

  it('normalizes SQLite/D1 message-only constraint errors (when code is generic SQLITE_CONSTRAINT)', () => {
    expect(
      normalizeDatabaseError(new Error('D1_ERROR: UNIQUE constraint failed: users.email')),
    ).toBeInstanceOf(DatabaseUniqueViolationError);
    expect(
      normalizeDatabaseError(new Error('FOREIGN KEY constraint failed')),
    ).toBeInstanceOf(DatabaseForeignKeyViolationError);
    expect(
      normalizeDatabaseError(new Error('NOT NULL constraint failed: users.name')),
    ).toBeInstanceOf(DatabaseNotNullViolationError);
    expect(
      normalizeDatabaseError(new Error('CHECK constraint failed: age_positive')),
    ).toBeInstanceOf(DatabaseCheckViolationError);
  });

  it('normalizes MySQL / MariaDB / PlanetScale codes and errnos', () => {
    expect(normalizeDatabaseError({ code: 'ER_DUP_ENTRY', errno: 1062, message: 'Duplicate' }))
      .toBeInstanceOf(DatabaseUniqueViolationError);
    expect(normalizeDatabaseError({ errno: 1452, message: 'Cannot add child row' }))
      .toBeInstanceOf(DatabaseForeignKeyViolationError);
    expect(normalizeDatabaseError({ errno: 1048, message: 'Column cannot be null' }))
      .toBeInstanceOf(DatabaseNotNullViolationError);
    expect(normalizeDatabaseError({ errno: 3819, message: 'Check constraint violated' }))
      .toBeInstanceOf(DatabaseCheckViolationError);
    expect(normalizeDatabaseError({ code: 'ER_LOCK_DEADLOCK', errno: 1213, message: 'Deadlock' }))
      .toBeInstanceOf(DatabaseSerializationError);
    expect(normalizeDatabaseError({ errno: 1045, message: 'Access denied' }))
      .toBeInstanceOf(DatabaseConnectionError);
  });

  it('normalizes TimeoutError and Neon HTTP SQLSTATE codes', () => {
    const abortTimeout = new Error('operation timed out');
    abortTimeout.name = 'TimeoutError';
    expect(normalizeDatabaseError(abortTimeout)).toBeInstanceOf(DatabaseTimeoutError);
    expect(normalizeDatabaseError({ sqlstate: '23505', message: 'duplicate key' }))
      .toBeInstanceOf(DatabaseUniqueViolationError);
  });
});

describe('SQLite / LibSQL / Turso adapter & plugin', () => {
  function createFakeSqliteClient(opts: { withNativeTx?: boolean } = {}) {
    const executed: string[] = [];
    let closed = false;
    let committed = false;
    let rolledBack = false;

    const client: SqliteClientLike = {
      async execute(stmt) {
        const sql = typeof stmt === 'string' ? stmt : stmt.sql;
        executed.push(sql);
        if (sql.includes('FAIL_UNIQUE')) {
          throw { code: 'SQLITE_CONSTRAINT_UNIQUE', message: 'UNIQUE constraint failed: users.email' };
        }
        return { rows: [{ ok: 1 }], rowsAffected: 1 };
      },
      ...(opts.withNativeTx !== false
        ? {
            async transaction(): Promise<SqliteTransactionLike> {
              return {
                async execute(stmt) {
                  const sql = typeof stmt === 'string' ? stmt : stmt.sql;
                  executed.push(`TX:${sql}`);
                  if (sql.includes('FAIL_UNIQUE')) {
                    throw { code: 'SQLITE_CONSTRAINT_UNIQUE', message: 'UNIQUE constraint failed' };
                  }
                  return { rows: [], rowsAffected: 1 };
                },
                async commit() {
                  committed = true;
                },
                async rollback() {
                  rolledBack = true;
                },
                async close() {
                  // no-op
                },
              };
            },
          }
        : {}),
      async close() {
        closed = true;
      },
    };

    return {
      client,
      executed,
      get closed() {
        return closed;
      },
      get committed() {
        return committed;
      },
      get rolledBack() {
        return rolledBack;
      },
    };
  }

  it('validates sqliteConfigSchema and connects with LibSQL driverFactory', async () => {
    const valid = await sqliteConfigSchema['~standard'].validate({
      url: secret('libsql://my-db.turso.io'),
      authToken: secret('tok_secret'),
    });
    expect('value' in valid).toBe(true);

    const invalid = await sqliteConfigSchema['~standard'].validate({ url: 'invalid://host' });
    expect('issues' in invalid).toBe(true);

    const fake = createFakeSqliteClient();
    const factory = vi.fn().mockResolvedValue(fake.client);
    const adapter = createSqliteAdapter({
      name: 'turso',
      url: secret('libsql://my-db.turso.io'),
      authToken: secret('tok_123'),
      driverFactory: factory,
    });

    expect(adapter.driver).toBe('libsql');
    await adapter.connect();
    expect(adapter.state).toBe('connected');
    expect(factory).toHaveBeenCalledWith(
      'libsql://my-db.turso.io',
      expect.objectContaining({ authToken: 'tok_123' }),
    );

    const ping = await adapter.ping();
    expect(ping.ok).toBe(true);

    // Native transaction commit & rollback
    await adapter.transaction!(async (tx) => {
      await tx.execute({ sql: 'INSERT INTO users (email) VALUES (?)', args: ['a@b.com'] });
    });
    expect(fake.committed).toBe(true);

    await expect(
      adapter.transaction!(async (tx) => {
        await tx.execute('FAIL_UNIQUE');
      }),
    ).rejects.toBeInstanceOf(DatabaseUniqueViolationError);
    expect(fake.rolledBack).toBe(true);

    await adapter.disconnect();
    expect(fake.closed).toBe(true);
    expect(adapter.state).toBe('disconnected');
  });

  it('falls back to BEGIN IMMEDIATE / COMMIT / ROLLBACK when client lacks transaction()', async () => {
    const fake = createFakeSqliteClient({ withNativeTx: false });
    const adapter = createSqliteAdapter({ client: fake.client });
    await adapter.connect();

    const uow = createUnitOfWork({ adapter });
    const events: string[] = [];

    await uow.run(async (ctx) => {
      await ctx.tx.execute('INSERT INTO notes VALUES (1)');
      ctx.afterCommit(() => {
        events.push('committed');
      });
    });

    expect(fake.executed).toContain('BEGIN IMMEDIATE');
    expect(fake.executed).toContain('COMMIT');
    expect(events).toEqual(['committed']);

    await expect(
      uow.run(async (ctx) => {
        ctx.afterRollback(() => {
          events.push('rolled-back');
        });
        await ctx.tx.execute('FAIL_UNIQUE');
      }),
    ).rejects.toBeInstanceOf(DatabaseUniqueViolationError);

    expect(fake.executed).toContain('ROLLBACK');
    expect(events).toEqual(['committed', 'rolled-back']);
    await adapter.disconnect();
  });

  it('registers SQLite adapter cleanly through createSqlitePlugin()', async () => {
    const fake = createFakeSqliteClient();
    const tokens = createDatabaseToken<SqliteClientLike, SqliteTransactionLike>('sqlite-test');
    const kernel = createKernel({
      plugins: [
        [
          createSqlitePlugin({
            adapterToken: tokens.adapter,
            clientToken: tokens.client,
            unitOfWorkToken: tokens.unitOfWork,
          }),
          { url: ':memory:', client: fake.client },
        ],
      ],
    });

    await kernel.start();
    const health = await kernel.health.runAll();
    expect(health.status).toBe('ok');
    expect(kernel.container.resolve(tokens.adapter).state).toBe('connected');
    await kernel.dispose();
    expect(fake.closed).toBe(true);
  });
});

describe('Cloudflare D1 Edge-native adapter & plugin', () => {
  function createFakeD1Binding() {
    const batchCalls: { sql: string; params: readonly unknown[] }[][] = [];
    const preparedLog: { sql: string; params: readonly unknown[] }[] = [];

    function makeStmt(sql: string, params: readonly unknown[] = []): D1PreparedStatementLike {
      const stmt: D1PreparedStatementLike & { __sql: string; __params: readonly unknown[] } = {
        __sql: sql,
        __params: params,
        bind(...values: readonly unknown[]) {
          return makeStmt(sql, values);
        },
        async first<TRow = Record<string, unknown>>() {
          preparedLog.push({ sql, params });
          if (sql === 'SELECT 1') return { one: 1 } as unknown as TRow;
          return { id: 'u1', email: 'edge@forge.dev' } as unknown as TRow;
        },
        async run<TRow = Record<string, unknown>>(): Promise<D1ResultLike<TRow>> {
          preparedLog.push({ sql, params });
          if (sql.includes('FAIL_FK')) {
            return { success: false, error: 'D1_ERROR: FOREIGN KEY constraint failed' };
          }
          return { success: true, results: [], meta: { changes: 1 } };
        },
        async all<TRow = Record<string, unknown>>(): Promise<D1ResultLike<TRow>> {
          preparedLog.push({ sql, params });
          return {
            success: true,
            results: [{ id: 'u1' } as unknown as TRow],
          };
        },
        async raw<TValue = unknown[]>(): Promise<readonly TValue[]> {
          return [];
        },
      };
      return stmt;
    }

    const binding: D1DatabaseLike = {
      prepare(query: string) {
        return makeStmt(query);
      },
      async batch<TRow = Record<string, unknown>>(statements) {
        const unpacked = statements.map((s) => {
          const inner = s as unknown as { __sql: string; __params: readonly unknown[] };
          return { sql: inner.__sql, params: inner.__params };
        });
        batchCalls.push(unpacked);
        if (unpacked.some((u) => u.sql.includes('FAIL_UNIQUE'))) {
          return [{ success: false, error: 'UNIQUE constraint failed: items.sku' }];
        }
        return unpacked.map(() => ({ success: true, results: [] as TRow[] }));
      },
    };

    return { binding, batchCalls, preparedLog };
  }

  it('executes queries, atomic batch transactions, and skips batch when callback throws', async () => {
    const fake = createFakeD1Binding();
    const adapter = createD1Adapter({ binding: fake.binding });

    await adapter.connect();
    expect(adapter.driver).toBe('d1');
    expect((await adapter.ping()).ok).toBe(true);

    const rows = await adapter.client.query<{ id: string }>('SELECT id FROM users WHERE id = ?', ['u1']);
    expect(rows).toEqual([{ id: 'u1' }]);

    await expect(adapter.client.execute('INSERT FAIL_FK')).rejects.toBeInstanceOf(
      DatabaseForeignKeyViolationError,
    );

    // Atomic batch transaction
    const count = await adapter.transaction!(async (tx) => {
      tx.queue('INSERT INTO orders (id) VALUES (?)', ['ord_1']);
      tx.queue('UPDATE inventory SET qty = qty - 1 WHERE sku = ?', ['sku_1']);
      return tx.queuedCount;
    });
    expect(count).toBe(2);
    expect(fake.batchCalls).toHaveLength(1);
    expect(fake.batchCalls[0]).toHaveLength(2);

    // Throwing before returning prevents batch execution
    await expect(
      adapter.transaction!(async (tx) => {
        tx.queue('DELETE FROM orders WHERE id = ?', ['ord_1']);
        throw new Error('business rule failed');
      }),
    ).rejects.toThrow('business rule failed');
    expect(fake.batchCalls).toHaveLength(1);

    // D1 batch constraint error normalizes cleanly
    await expect(
      adapter.transaction!(async (tx) => {
        tx.queue('INSERT FAIL_UNIQUE');
      }),
    ).rejects.toBeInstanceOf(DatabaseUniqueViolationError);

    await adapter.disconnect();
  });

  it('wires D1 into ApplicationKernel via createD1Plugin()', async () => {
    const fake = createFakeD1Binding();
    const kernel = createKernel({
      plugins: [[createD1Plugin(), { binding: fake.binding }]],
    });
    await kernel.start();
    const health = await kernel.health.runAll();
    expect(health.status).toBe('ok');
    await kernel.dispose();
  });
});

describe('MySQL / PlanetScale adapter & plugin', () => {
  it('manages pool connections, isolation levels, rollback, release, and schema validation', async () => {
    const valid = await mysqlConfigSchema['~standard'].validate({
      url: secret('mysql://user:pass@localhost:3306/app'),
      connectionLimit: 10,
    });
    expect('value' in valid).toBe(true);

    const invalid = await mysqlConfigSchema['~standard'].validate({ url: 'postgres://wrong' });
    expect('issues' in invalid).toBe(true);

    const sqlLog: string[] = [];
    let released = 0;
    let committed = 0;
    let rolledBack = 0;
    let ended = false;

    const conn: MysqlConnectionLike = {
      async execute<TRows = readonly Readonly<Record<string, unknown>>[]>(sql: string) {
        sqlLog.push(sql);
        if (sql.includes('DEADLOCK')) {
          throw { code: 'ER_LOCK_DEADLOCK', errno: 1213, message: 'Deadlock found' };
        }
        return [[] as unknown as TRows, []] as const;
      },
      async beginTransaction() {
        sqlLog.push('BEGIN');
      },
      async commit() {
        committed += 1;
        sqlLog.push('COMMIT');
      },
      async rollback() {
        rolledBack += 1;
        sqlLog.push('ROLLBACK');
      },
      release() {
        released += 1;
      },
    };

    const pool: MysqlClientLike = {
      async execute<TRows = readonly Readonly<Record<string, unknown>>[]>(sql: string) {
        sqlLog.push(sql);
        return [[{ ok: 1 }] as unknown as TRows, []] as const;
      },
      async getConnection() {
        return conn;
      },
      async end() {
        ended = true;
      },
    };

    const adapter = createMysqlAdapter({ client: pool });
    await adapter.connect();
    expect(adapter.driver).toBe('mysql');

    await adapter.transaction!(
      async (tx) => {
        await tx.execute('INSERT INTO ledger VALUES (1)');
      },
      { isolationLevel: 'serializable', readOnly: true },
    );

    expect(sqlLog).toContain('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    expect(sqlLog).toContain('SET TRANSACTION READ ONLY');
    expect(committed).toBe(1);
    expect(released).toBe(1);

    await expect(
      adapter.transaction!(async (tx) => {
        await tx.execute('DEADLOCK');
      }),
    ).rejects.toBeInstanceOf(DatabaseSerializationError);
    expect(rolledBack).toBe(1);
    expect(released).toBe(2);

    const kernel = createKernel({
      plugins: [[createMysqlPlugin(), { client: pool }]],
    });
    await kernel.start();
    expect((await kernel.health.runAll()).status).toBe('ok');
    await kernel.dispose();
    expect(ended).toBe(true);
  });
});

describe('Neon Serverless HTTP adapter & plugin', () => {
  it('executes single queries, atomic batches with isolation headers, and normalizes SQLSTATE errors', async () => {
    const valid = await neonConfigSchema['~standard'].validate({
      url: secret('postgresql://user:secret@ep-cool.us-east-2.aws.neon.tech/neondb'),
    });
    expect('value' in valid).toBe(true);

    const requests: { url: string; headers: Headers; body: unknown }[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      requests.push({ url, headers, body });

      if (typeof body.query === 'string' && body.query.includes('DUP_KEY')) {
        return new Response(
          JSON.stringify({ code: '23505', constraint: 'users_email_key', message: 'duplicate key' }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }

      if (Array.isArray(body.queries)) {
        return new Response(
          JSON.stringify({
            results: body.queries.map(() => ({ rows: [], rowCount: 1, command: 'INSERT' })),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({ rows: [{ id: 1, ok: true }], rowCount: 1, command: 'SELECT' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const adapter = createNeonHttpAdapter({
      url: secret('postgresql://user:topsecret@ep-cool.us-east-2.aws.neon.tech/neondb'),
      fetch: mockFetch,
    });

    await adapter.connect();
    expect(adapter.driver).toBe('neon-http');
    expect(requests[0]?.url).toBe('https://ep-cool.us-east-2.aws.neon.tech/sql');

    const res = await adapter.client.query<{ id: number }>('SELECT id FROM users');
    expect(res.rows).toEqual([{ id: 1, ok: true }]);

    await expect(adapter.client.query('INSERT DUP_KEY')).rejects.toBeInstanceOf(
      DatabaseUniqueViolationError,
    );

    await adapter.transaction!(
      async (tx) => {
        tx.queue('INSERT INTO accounts (id) VALUES ($1)', ['a1']);
        tx.queue('INSERT INTO audit (id) VALUES ($1)', ['a1']);
      },
      { isolationLevel: 'serializable', readOnly: false },
    );

    const batchReq = requests.at(-1)!;
    expect(batchReq.headers.get('neon-batch-isolation-level')).toBe('Serializable');
    expect((batchReq.body as { queries: unknown[] }).queries).toHaveLength(2);

    await adapter.disconnect();
  });

  it('rejects insecure http:// custom endpoints unless allowInsecureHttp is true and enforces timeout', async () => {
    const insecureAdapter = createNeonHttpAdapter({
      url: 'postgresql://user:pass@localhost/db',
      endpoint: 'http://localhost:5432/sql',
      fetch: vi.fn(),
    });
    await expect(insecureAdapter.connect()).rejects.toBeInstanceOf(DatabaseConnectionError);

    const slowFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    const timeoutAdapter = createNeonHttpAdapter({
      url: 'postgresql://user:pass@ep-slow.neon.tech/db',
      timeoutMs: 25,
      fetch: slowFetch,
    });

    await expect(timeoutAdapter.connect()).rejects.toBeInstanceOf(DatabaseConnectionError);

    // Verify plugin integration
    const okFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ rows: [{ one: 1 }], rowCount: 1 }), { status: 200 });
    const kernel = createKernel({
      plugins: [
        [
          createNeonHttpPlugin(),
          {
            url: secret('postgresql://user:pass@ep-ok.neon.tech/db'),
            fetch: okFetch,
          },
        ],
      ],
    });
    await kernel.start();
    expect((await kernel.health.runAll()).status).toBe('ok');
    await kernel.dispose();
  });
});

describe('@forge-fr/database/edge subpath export', () => {
  it('exposes all Edge-safe database drivers and excludes Node TCP postgres adapter', () => {
    expect(typeof DatabaseEdge.createSqliteAdapter).toBe('function');
    expect(typeof DatabaseEdge.createD1Adapter).toBe('function');
    expect(typeof DatabaseEdge.createMysqlAdapter).toBe('function');
    expect(typeof DatabaseEdge.createNeonHttpAdapter).toBe('function');
    expect(typeof DatabaseEdge.createUnitOfWork).toBe('function');
    expect('createPostgresAdapter' in DatabaseEdge).toBe(false);
  });
});
