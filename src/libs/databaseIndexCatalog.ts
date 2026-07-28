/**
 * Canonical definitions for indexes used by the main book-list queries.
 *
 * Keep these definitions independent from the database singleton so they can
 * be reused by fresh-schema creation, runtime migrations, bulk-import recovery,
 * diagnostics, and smoke tests.
 */
export interface DatabaseIndexDefinition {
  name: string;
  table: string;
  createSql: string;
  /** Bulk imports may drop these and recreate them after the write phase. */
  rebuildAfterBulkImport?: boolean;
}

export const BOOK_LIST_INDEXES: readonly DatabaseIndexDefinition[] = [
  {
    name: 'idx_books_list_by_date',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_list_by_date
      ON books(date_added DESC, id DESC) WHERE deleted_at IS NULL`,
    rebuildAfterBulkImport: true,
  },
  {
    name: 'idx_books_list_by_year',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_list_by_year
      ON books(year DESC, id DESC) WHERE deleted_at IS NULL`,
    rebuildAfterBulkImport: true,
  },
  {
    name: 'idx_books_titlesort',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_titlesort
      ON books(title_sort ASC, id ASC) WHERE deleted_at IS NULL`,
    rebuildAfterBulkImport: true,
  },
  {
    name: 'idx_books_authorsort',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_authorsort
      ON books(author_sort ASC, title_sort ASC, id ASC) WHERE deleted_at IS NULL`,
    rebuildAfterBulkImport: true,
  },
  {
    name: 'idx_books_lib_year',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_lib_year
      ON books(library_id ASC, year DESC, id DESC) WHERE deleted_at IS NULL`,
  },
  {
    name: 'idx_books_lib_dateadded',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_lib_dateadded
      ON books(library_id ASC, date_added DESC, id DESC) WHERE deleted_at IS NULL`,
  },
  {
    name: 'idx_books_lib_titlesort',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_lib_titlesort
      ON books(library_id ASC, title_sort ASC, id ASC) WHERE deleted_at IS NULL`,
  },
  {
    name: 'idx_books_lib_authorsort',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_lib_authorsort
      ON books(library_id ASC, author_sort ASC, title_sort ASC, id ASC) WHERE deleted_at IS NULL`,
  },
  {
    name: 'idx_books_lib_rating',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_lib_rating
      ON books(library_id ASC, rating DESC, COALESCE(rating_count, 0) DESC, id DESC)
      WHERE deleted_at IS NULL`,
  },
  {
    name: 'idx_books_lib_active',
    table: 'books',
    createSql: `CREATE INDEX IF NOT EXISTS idx_books_lib_active
      ON books(library_id ASC) WHERE deleted_at IS NULL`,
  },
] as const;

export const BULK_IMPORT_INDEXES: readonly DatabaseIndexDefinition[] = [
  {
    name: 'idx_books_data_quality',
    table: 'books',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_books_data_quality ON books(data_quality)',
    rebuildAfterBulkImport: true,
  },
  ...BOOK_LIST_INDEXES.filter((index) => index.rebuildAfterBulkImport),
  {
    name: 'idx_bf_path',
    table: 'book_files',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_bf_path ON book_files(file_path)',
    rebuildAfterBulkImport: true,
  },
] as const;

/** Superseded by natural-sort, library-aware, or exact-direction indexes. */
export const OBSOLETE_BOOK_INDEX_NAMES = [
  'idx_books_list_by_title',
  'idx_books_active_updated',
  'idx_books_active_dateadded',
  'idx_books_active_title',
  'idx_books_active_author',
  'idx_books_active',
  'idx_books_lib_title',
  'idx_books_lib_author',
  'idx_books_lib_created',
] as const;

export function findBookListIndex(name: string): DatabaseIndexDefinition | undefined {
  return BOOK_LIST_INDEXES.find((index) => index.name === name);
}
