# @forge-fr/database

> Multi-engine database adapters for PostgreSQL, SQLite/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP, with UnitOfWork, cross-engine error mapping, and SQL migrations.

- **Version**: v1.1.0
- **Layer**: Adapter Layer
- **Category**: database
- **Tarball**: 17.9 kB (28 files)
- **Internal deps**: @forge-fr/core
- **Runtime deps**: postgres ^3.4.0 || ^4.0.0
- **Peer deps**: none
- **HTML URL**: https://github.com/forge-fr/forgejs/api/database
- **Markdown URL**: https://github.com/forge-fr/forgejs/api/database.md

## Installation

```bash
# Add once to .npmrc: @forge-fr:registry=https://npm.pkg.github.com
npm install @forge-fr/database
```

## Plugin Metadata

- **Factory**: `createPostgresPlugin / createSqlitePlugin / createD1Plugin / createMysqlPlugin / createNeonHttpPlugin`
- **Tokens**: `DefaultDatabaseTokens`
- **Health probe**: `database`
- **Capabilities**: `di:register`, `health:register`

## Runtime & Error Semantics

- **Runtime**: Multi-engine adapters for PostgreSQL (postgres-js), SQLite/LibSQL/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon Serverless HTTP. Import @forge-fr/database/edge on Workers/Deno to exclude Node TCP drivers.
- **Errors**: Normalizes PostgreSQL SQLSTATE (23505, 23503, 23502, 23514, 40001), SQLite/D1 (SQLITE_CONSTRAINT_*, SQLITE_BUSY), and MySQL/PlanetScale (ER_DUP_ENTRY, 1452, 1213) into typed DatabaseError subclasses.

## Usage Example

```ts
import { createKernel, secret } from '@forge-fr/core';
import { createPostgresPlugin, DefaultDatabaseTokens } from '@forge-fr/database';
// Edge Workers / Deno: import { createD1Adapter, createNeonHttpAdapter } from '@forge-fr/database/edge';

const kernel = createKernel({
  plugins: [[createPostgresPlugin(), { url: secret(process.env.DATABASE_URL ?? '') }]],
});
await kernel.start();
const adapter = kernel.container.resolve(DefaultDatabaseTokens.adapter);
```

## Public Exports

### Database Core, UnitOfWork & Migrations

- **Values**: `createDatabasePlugin`, `DefaultDatabaseTokens`, `createDatabaseToken`, `runInTransaction`, `createUnitOfWork`, `defineRepository`, `createMigrationCoordinator`
- **Types**: `CreateUnitOfWorkOptions`, `DatabaseAdapter`, `DatabaseConnectionState`, `DatabasePingResult`, `DatabasePluginOptions`, `DatabaseTokens`, `Migration`, `MigrationCoordinator`, `MigrationCoordinatorOptions`, `MigrationHooks`, `MigrationRecord`, `MigrationRunResult`, `MigrationStateStore`, `RepositoryFactory`, `TransactionContext`, `TransactionHook`, `TransactionIsolationLevel`, `TransactionOptions`, `UnitOfWork`, `UnitOfWorkRunOptions`

### PostgreSQL, SQLite/Turso, Cloudflare D1, MySQL & Neon HTTP Drivers

- **Values**: `createPostgresAdapter`, `createPostgresPlugin`, `postgresConfigSchema`, `createSqliteAdapter`, `createSqlitePlugin`, `sqliteConfigSchema`, `createD1Adapter`, `createD1Plugin`, `createMysqlAdapter`, `createMysqlPlugin`, `mysqlConfigSchema`, `createNeonHttpAdapter`, `createNeonHttpPlugin`, `neonConfigSchema`
- **Types**: `PostgresAdapterOptions`, `PostgresClientLike`, `PostgresDriverFactory`, `PostgresPluginOptions`, `PostgresSslMode`, `SqliteAdapterOptions`, `SqliteClientLike`, `SqliteDriverFactory`, `SqlitePluginOptions`, `SqliteResultSet`, `SqliteRow`, `SqliteStatement`, `SqliteTransactionLike`, `D1AdapterOptions`, `D1BatchStatement`, `D1ClientHelper`, `D1DatabaseLike`, `D1ExecResultLike`, `D1MetaLike`, `D1PluginOptions`, `D1PreparedStatementLike`, `D1ResultLike`, `D1TransactionBatchClient`, `MysqlAdapterOptions`, `MysqlClientLike`, `MysqlConnectionLike`, `MysqlDriverFactory`, `MysqlPluginOptions`, `MysqlRow`, `NeonBatchStatement`, `NeonHttpAdapterOptions`, `NeonHttpClient`, `NeonHttpPluginOptions`, `NeonQueryResult`, `NeonRow`, `NeonTransactionBatchClient`

### Database Errors & URL Redaction

- **Values**: `DatabaseError`, `DatabaseConnectionError`, `DatabaseUniqueViolationError`, `DatabaseForeignKeyViolationError`, `DatabaseNotNullViolationError`, `DatabaseCheckViolationError`, `DatabaseSerializationError`, `DatabaseTimeoutError`, `normalizeDatabaseError`, `redactDatabaseUrl`, `MigrationChecksumError`, `MigrationRollbackError`
- **Types**: `DatabaseErrorOptions`
