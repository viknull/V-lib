// ─── Import performance: drop heavy indexes before bulk insert ──────────────
// Indexes needed during import (dedup is in-memory, but INSERT OR IGNORE on
// junction tables still needs UNIQUE constraints — those are auto-indexes, not
// listed here). We only drop the "read-optimized" indexes that slow down writes.

const IMPORT_DROP_INDEXES = [
  // books table — list/sort indexes not needed during import
  'idx_books_data_quality',
  'idx_books_list_by_date',
  'idx_books_list_by_title',
  'idx_books_list_by_year',
  'idx_books_active_updated',
  'idx_books_active_dateadded',
  'idx_books_active_title',
  'idx_books_active_author',
  'idx_books_active',
  // book_files — path index not needed during import
  'idx_bf_path',
];

// Matching CREATE statements to rebuild after import
const IMPORT_RECREATE_INDEXES = [
  `CREATE INDEX idx_books_data_quality ON books(data_quality)`,
  `CREATE INDEX idx_books_list_by_date ON books(date_added DESC, id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_list_by_title ON books(title, id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_list_by_year ON books(year DESC, id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_updated   ON books(updated_at) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_dateadded ON books(date_added) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_title     ON books(title) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_author    ON books(author, title) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active ON books(id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_bf_path ON book_files(file_path)`,
];

export function dropImportIndexes(db: any, log: (msg: string) => void): void {
  let dropped = 0;
  for (const name of IMPORT_DROP_INDEXES) {
    try { db.exec(`DROP INDEX IF EXISTS ${name}`); dropped++; } catch {}
  }
  log(`dropped ${dropped} non-essential indexes for fast import`);
}

export function recreateImportIndexes(db: any, log: (msg: string) => void): void {
  let created = 0;
  for (const sql of IMPORT_RECREATE_INDEXES) {
    try { db.exec(sql); created++; } catch {}
  }
  log(`recreated ${created} indexes`);
}
