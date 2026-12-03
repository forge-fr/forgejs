export interface NoteRow {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly created_at: string;
}

/**
 * Portable Drizzle / D1 table descriptor shared between migrations,
 * queries, and API validation.
 */
export const NOTES_TABLE = {
  tableName: 'notes',
  columns: {
    id: 'id',
    title: 'title',
    body: 'body',
    createdAt: 'created_at',
  },
} as const;
