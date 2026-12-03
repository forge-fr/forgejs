export {
  DatabaseCheckViolationError,
  DatabaseConnectionError,
  DatabaseError,
  DatabaseForeignKeyViolationError,
  DatabaseNotNullViolationError,
  DatabaseSerializationError,
  DatabaseTimeoutError,
  DatabaseUniqueViolationError,
  normalizeDatabaseError,
  redactDatabaseUrl,
  type DatabaseErrorOptions,
} from './errors.js';

export {
  DefaultDatabaseTokens,
  createDatabaseToken,
  runInTransaction,
  type DatabaseAdapter,
  type DatabaseConnectionState,
  type DatabasePingResult,
  type DatabaseTokens,
  type TransactionIsolationLevel,
  type TransactionOptions,
} from './types.js';

export {
  MigrationChecksumError,
  MigrationRollbackError,
  createMigrationCoordinator,
  type Migration,
  type MigrationCoordinator,
  type MigrationCoordinatorOptions,
  type MigrationHooks,
  type MigrationRecord,
  type MigrationRunResult,
  type MigrationStateStore,
} from './migrations.js';

export { createDatabasePlugin, type DatabasePluginOptions } from './plugin.js';

export {
  createPostgresAdapter,
  createPostgresPlugin,
  postgresConfigSchema,
  type PostgresAdapterOptions,
  type PostgresClientLike,
  type PostgresDriverFactory,
  type PostgresPluginOptions,
  type PostgresSslMode,
} from './postgres.js';

export {
  createSqliteAdapter,
  createSqlitePlugin,
  sqliteConfigSchema,
  type SqliteAdapterOptions,
  type SqliteClientLike,
  type SqliteDriverFactory,
  type SqlitePluginOptions,
  type SqliteResultSet,
  type SqliteRow,
  type SqliteStatement,
  type SqliteTransactionLike,
} from './sqlite.js';

export {
  createD1Adapter,
  createD1Plugin,
  type D1AdapterOptions,
  type D1BatchStatement,
  type D1ClientHelper,
  type D1DatabaseLike,
  type D1ExecResultLike,
  type D1MetaLike,
  type D1PluginOptions,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type D1TransactionBatchClient,
} from './d1.js';

export {
  createMysqlAdapter,
  createMysqlPlugin,
  mysqlConfigSchema,
  type MysqlAdapterOptions,
  type MysqlClientLike,
  type MysqlConnectionLike,
  type MysqlDriverFactory,
  type MysqlPluginOptions,
  type MysqlRow,
} from './mysql.js';

export {
  createNeonHttpAdapter,
  createNeonHttpPlugin,
  neonConfigSchema,
  type NeonBatchStatement,
  type NeonHttpAdapterOptions,
  type NeonHttpClient,
  type NeonHttpPluginOptions,
  type NeonQueryResult,
  type NeonRow,
  type NeonTransactionBatchClient,
} from './neon.js';

export {
  createUnitOfWork,
  defineRepository,
  type CreateUnitOfWorkOptions,
  type RepositoryFactory,
  type TransactionContext,
  type TransactionHook,
  type UnitOfWork,
  type UnitOfWorkRunOptions,
} from './unit-of-work.js';
