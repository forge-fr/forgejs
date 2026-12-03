import { ForgeError, isSecretValue, type ForgeErrorOptions, type SecretValue } from '@forge-fr/core';

export interface DatabaseErrorOptions extends Omit<ForgeErrorOptions, 'code' | 'statusCode'> {
  readonly code?: string;
  readonly statusCode?: number;
  readonly sqlState?: string;
  readonly driverCode?: string;
  readonly constraint?: string;
  readonly table?: string;
  readonly column?: string;
  readonly retryable?: boolean;
}

export class DatabaseError extends ForgeError {
  public readonly sqlState?: string;
  public readonly driverCode?: string;
  public readonly constraint?: string;
  public readonly table?: string;
  public readonly column?: string;
  public readonly retryable: boolean;

  public constructor(message: string, options: DatabaseErrorOptions = {}) {
    super(message, {
      code: options.code ?? 'DB_ERROR',
      statusCode: options.statusCode ?? 500,
      expose: options.expose ?? false,
      ...(options.details !== undefined ? { details: options.details } : {}),
      ...(options.cause !== undefined ? { cause: options.cause } : {}),
    });
    if (options.sqlState !== undefined) this.sqlState = options.sqlState;
    if (options.driverCode !== undefined) this.driverCode = options.driverCode;
    if (options.constraint !== undefined) this.constraint = options.constraint;
    if (options.table !== undefined) this.table = options.table;
    if (options.column !== undefined) this.column = options.column;
    this.retryable = options.retryable ?? false;
  }
}

export class DatabaseConnectionError extends DatabaseError {
  public constructor(message = 'Database connection error', options: DatabaseErrorOptions = {}) {
    super(message, {
      ...options,
      code: 'DB_CONNECTION_ERROR',
      statusCode: 503,
      expose: false,
      retryable: options.retryable ?? true,
    });
  }
}

export class DatabaseUniqueViolationError extends DatabaseError {
  public constructor(message = 'Database unique constraint violated', options: DatabaseErrorOptions = {}) {
    super(message, {
      ...options,
      code: 'DB_UNIQUE_VIOLATION',
      statusCode: 409,
      expose: false,
    });
  }
}

export class DatabaseForeignKeyViolationError extends DatabaseError {
  public constructor(
    message = 'Database foreign key constraint violated',
    options: DatabaseErrorOptions = {},
  ) {
    super(message, {
      ...options,
      code: 'DB_FOREIGN_KEY_VIOLATION',
      statusCode: 409,
      expose: false,
    });
  }
}

export class DatabaseNotNullViolationError extends DatabaseError {
  public constructor(
    message = 'Database not-null constraint violated',
    options: DatabaseErrorOptions = {},
  ) {
    super(message, {
      ...options,
      code: 'DB_NOT_NULL_VIOLATION',
      statusCode: 400,
      expose: false,
    });
  }
}

export class DatabaseCheckViolationError extends DatabaseError {
  public constructor(
    message = 'Database check constraint violated',
    options: DatabaseErrorOptions = {},
  ) {
    super(message, {
      ...options,
      code: 'DB_CHECK_VIOLATION',
      statusCode: 400,
      expose: false,
    });
  }
}

export class DatabaseSerializationError extends DatabaseError {
  public constructor(
    message = 'Database transaction serialization failure',
    options: DatabaseErrorOptions = {},
  ) {
    super(message, {
      ...options,
      code: 'DB_SERIALIZATION_FAILURE',
      statusCode: 409,
      expose: false,
      retryable: true,
    });
  }
}

export class DatabaseTimeoutError extends DatabaseError {
  public constructor(message = 'Database operation timed out', options: DatabaseErrorOptions = {}) {
    super(message, {
      ...options,
      code: 'DB_TIMEOUT',
      statusCode: 504,
      expose: false,
      retryable: options.retryable ?? true,
    });
  }
}

interface DriverErrorLike {
  readonly code?: unknown;
  readonly extendedCode?: unknown;
  readonly errno?: unknown;
  readonly sqlState?: unknown;
  readonly sqlstate?: unknown;
  readonly constraint_name?: unknown;
  readonly constraint?: unknown;
  readonly table_name?: unknown;
  readonly table?: unknown;
  readonly column_name?: unknown;
  readonly column?: unknown;
  readonly message?: unknown;
  readonly name?: unknown;
}

const CONNECTION_CODES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '08P01',
  '57P01',
  '57P02',
  '57P03',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'EPIPE',
  'CONNECTION_CLOSED',
  'CONNECTION_ENDED',
  'CONNECTION_DESTROYED',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'ER_CON_COUNT_ERROR',
  'ER_ACCESS_DENIED_ERROR',
  'SQLITE_CANTOPEN',
  'SQLITE_IOERR',
  'SQLITE_PROTOCOL',
]);

const TIMEOUT_CODES = new Set([
  '57014',
  '55P03',
  'CONNECT_TIMEOUT',
  'ETIMEDOUT',
  'STATEMENT_TIMEOUT',
  'PROTOCOL_SEQUENCE_TIMEOUT',
  'ER_QUERY_INTERRUPTED',
  'SQLITE_INTERRUPT',
]);

const UNIQUE_CODES = new Set([
  '23505',
  'ER_DUP_ENTRY',
  'SQLITE_CONSTRAINT_UNIQUE',
  'SQLITE_CONSTRAINT_PRIMARYKEY',
]);

const FOREIGN_KEY_CODES = new Set([
  '23503',
  'ER_NO_REFERENCED_ROW',
  'ER_ROW_IS_REFERENCED',
  'ER_ROW_IS_REFERENCED_2',
  'ER_NO_REFERENCED_ROW_2',
  'SQLITE_CONSTRAINT_FOREIGNKEY',
]);

const NOT_NULL_CODES = new Set([
  '23502',
  'ER_BAD_NULL_ERROR',
  'ER_NO_DEFAULT_FOR_FIELD',
  'SQLITE_CONSTRAINT_NOTNULL',
]);

const CHECK_CODES = new Set([
  '23514',
  'ER_CHECK_CONSTRAINT_VIOLATED',
  'SQLITE_CONSTRAINT_CHECK',
]);

const SERIALIZATION_CODES = new Set([
  '40001',
  '40P01',
  'ER_LOCK_DEADLOCK',
  'ER_LOCK_WAIT_TIMEOUT',
  'SQLITE_BUSY',
  'SQLITE_LOCKED',
]);

function readStringField(obj: DriverErrorLike, ...keys: (keyof DriverErrorLike)[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.length > 0) {
      return val;
    }
  }
  return undefined;
}

function readNumericErrno(obj: DriverErrorLike): number | undefined {
  return typeof obj.errno === 'number' && Number.isInteger(obj.errno) ? obj.errno : undefined;
}

export function normalizeDatabaseError(error: unknown): DatabaseError {
  if (error instanceof DatabaseError) {
    return error;
  }

  const errObj: DriverErrorLike =
    typeof error === 'object' && error !== null ? (error as DriverErrorLike) : {};

  const extendedCode = readStringField(errObj, 'extendedCode');
  const rawCode = readStringField(errObj, 'code', 'sqlState', 'sqlstate');
  const effectiveCode = extendedCode ?? rawCode;
  const errno = readNumericErrno(errObj);
  const constraint = readStringField(errObj, 'constraint_name', 'constraint');
  const table = readStringField(errObj, 'table_name', 'table');
  const column = readStringField(errObj, 'column_name', 'column');
  const rawMessage =
    readStringField(errObj, 'message') ??
    (error instanceof Error ? error.message : 'Database operation failed');
  const errName = readStringField(errObj, 'name');

  const sqlStateCandidate =
    readStringField(errObj, 'sqlState', 'sqlstate') ??
    (rawCode !== undefined && rawCode.length === 5 ? rawCode : undefined);

  const baseOptions: DatabaseErrorOptions = {
    cause: error,
    ...(sqlStateCandidate !== undefined && sqlStateCandidate.length === 5
      ? { sqlState: sqlStateCandidate }
      : {}),
    ...(effectiveCode !== undefined
      ? { driverCode: effectiveCode }
      : errno !== undefined
        ? { driverCode: String(errno) }
        : {}),
    ...(constraint !== undefined ? { constraint } : {}),
    ...(table !== undefined ? { table } : {}),
    ...(column !== undefined ? { column } : {}),
  };

  if (
    (effectiveCode !== undefined && UNIQUE_CODES.has(effectiveCode)) ||
    (rawCode !== undefined && UNIQUE_CODES.has(rawCode)) ||
    errno === 1062 ||
    /UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(rawMessage)
  ) {
    return new DatabaseUniqueViolationError('Unique constraint violation', baseOptions);
  }
  if (
    (effectiveCode !== undefined && FOREIGN_KEY_CODES.has(effectiveCode)) ||
    (rawCode !== undefined && FOREIGN_KEY_CODES.has(rawCode)) ||
    errno === 1216 ||
    errno === 1217 ||
    errno === 1451 ||
    errno === 1452 ||
    /FOREIGN KEY constraint failed/i.test(rawMessage)
  ) {
    return new DatabaseForeignKeyViolationError('Foreign key constraint violation', baseOptions);
  }
  if (
    (effectiveCode !== undefined && NOT_NULL_CODES.has(effectiveCode)) ||
    (rawCode !== undefined && NOT_NULL_CODES.has(rawCode)) ||
    errno === 1048 ||
    errno === 1364 ||
    /NOT NULL constraint failed/i.test(rawMessage)
  ) {
    return new DatabaseNotNullViolationError('Not-null constraint violation', baseOptions);
  }
  if (
    (effectiveCode !== undefined && CHECK_CODES.has(effectiveCode)) ||
    (rawCode !== undefined && CHECK_CODES.has(rawCode)) ||
    errno === 3819 ||
    /CHECK constraint failed/i.test(rawMessage)
  ) {
    return new DatabaseCheckViolationError('Check constraint violation', baseOptions);
  }
  if (
    (effectiveCode !== undefined && SERIALIZATION_CODES.has(effectiveCode)) ||
    (rawCode !== undefined && SERIALIZATION_CODES.has(rawCode)) ||
    errno === 1213 ||
    errno === 1205 ||
    /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(rawMessage)
  ) {
    return new DatabaseSerializationError('Transaction serialization or deadlock failure', baseOptions);
  }
  if (
    (effectiveCode !== undefined && TIMEOUT_CODES.has(effectiveCode)) ||
    (rawCode !== undefined && TIMEOUT_CODES.has(rawCode)) ||
    errName === 'TimeoutError'
  ) {
    return new DatabaseTimeoutError('Database operation timed out', baseOptions);
  }
  if (
    (effectiveCode !== undefined &&
      (CONNECTION_CODES.has(effectiveCode) || effectiveCode.startsWith('08'))) ||
    (rawCode !== undefined && (CONNECTION_CODES.has(rawCode) || rawCode.startsWith('08'))) ||
    errno === 1040 ||
    errno === 1045
  ) {
    return new DatabaseConnectionError('Database connection error', baseOptions);
  }

  return new DatabaseError(rawMessage, baseOptions);
}

export function redactDatabaseUrl(input: string | SecretValue<string>): string {
  const raw = isSecretValue(input) ? String(input.reveal()) : input;
  if (typeof raw !== 'string' || raw.length === 0) {
    return '[REDACTED_DATABASE_URL]';
  }

  const schemeSep = raw.indexOf('://');
  if (schemeSep <= 0) {
    return '[REDACTED_DATABASE_URL]';
  }

  const scheme = raw.slice(0, schemeSep);
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*$/.test(scheme)) {
    return '[REDACTED_DATABASE_URL]';
  }

  const rest = raw.slice(schemeSep + 3);
  let authorityEnd = rest.length;
  for (const sep of ['/', '?', '#']) {
    const idx = rest.indexOf(sep);
    if (idx !== -1 && idx < authorityEnd) {
      authorityEnd = idx;
    }
  }

  const authority = rest.slice(0, authorityEnd);
  const suffix = rest.slice(authorityEnd);
  if (authority.length === 0) {
    return '[REDACTED_DATABASE_URL]';
  }

  const atIdx = authority.lastIndexOf('@');
  if (atIdx === -1) {
    return `${scheme}://${authority}${suffix}`;
  }

  const userInfo = authority.slice(0, atIdx);
  const hostPort = authority.slice(atIdx + 1);
  if (hostPort.length === 0) {
    return '[REDACTED_DATABASE_URL]';
  }

  const colonIdx = userInfo.indexOf(':');
  if (colonIdx === -1) {
    return `${scheme}://${userInfo}@${hostPort}${suffix}`;
  }

  const username = userInfo.slice(0, colonIdx);
  return `${scheme}://${username}:[REDACTED]@${hostPort}${suffix}`;
}
