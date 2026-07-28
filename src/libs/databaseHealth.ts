import type Database from 'better-sqlite3';
import { BOOK_LIST_INDEXES, OBSOLETE_BOOK_INDEX_NAMES } from './databaseIndexCatalog';
import { CURRENT_DB_VERSION } from './migrations';

type Db = InstanceType<typeof Database> | any;

export type DatabaseHealthSeverity = 'error' | 'warning';

export interface DatabaseHealthIssue {
  severity: DatabaseHealthSeverity;
  code: string;
  message: string;
}

export interface DatabaseHealthReport {
  userVersion: number;
  expectedVersion: number;
  totalBooks: number;
  activeBooks: number;
  ftsBooks: number | null;
  pageCount: number;
  pageSize: number;
  freePages: number;
  issues: DatabaseHealthIssue[];
}

export interface DatabaseHealthOptions {
  /** quick_check and foreign_key_check scan substantially more data. */
  checkIntegrity?: boolean;
}

const REQUIRED_TABLES = [
  'books',
  'book_files',
  'book_authors',
  'book_genres',
  'book_series',
  'book_tags',
  'books_fts',
  'libraries',
  'library_filter_cache',
  'import_jobs',
  'admin_jobs',
  'background_locks',
] as const;

const EXACT_INDEX_COLUMNS: Record<string, Array<{ name: string | null; desc: 0 | 1 }>> = {
  idx_books_list_by_date: [
    { name: 'date_added', desc: 1 },
    { name: 'id', desc: 1 },
  ],
  idx_books_list_by_year: [
    { name: 'year', desc: 1 },
    { name: 'id', desc: 1 },
  ],
  idx_books_lib_year: [
    { name: 'library_id', desc: 0 },
    { name: 'year', desc: 1 },
    { name: 'id', desc: 1 },
  ],
  idx_books_lib_dateadded: [
    { name: 'library_id', desc: 0 },
    { name: 'date_added', desc: 1 },
    { name: 'id', desc: 1 },
  ],
  idx_books_lib_rating: [
    { name: 'library_id', desc: 0 },
    { name: 'rating', desc: 1 },
    // SQLite exposes indexed expressions as a NULL name in index_xinfo.
    { name: null, desc: 1 },
    { name: 'id', desc: 1 },
  ],
};

function tableExists(db: Db, name: string): boolean {
  return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) != null;
}

function indexExists(db: Db, name: string): boolean {
  return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?`).get(name) != null;
}

function addIssue(
  issues: DatabaseHealthIssue[],
  severity: DatabaseHealthSeverity,
  code: string,
  message: string,
): void {
  issues.push({ severity, code, message });
}

function verifyExactIndexShape(db: Db, name: string, issues: DatabaseHealthIssue[]): void {
  const expected = EXACT_INDEX_COLUMNS[name];
  if (!expected) return;
  const actual = (db.prepare(`PRAGMA index_xinfo('${name}')`).all() as Array<{
    name: string | null;
    desc: 0 | 1;
    key: 0 | 1;
  }>).filter((column) => column.key === 1);

  const matches = actual.length === expected.length && actual.every((column, index) => (
    column.name === expected[index].name && column.desc === expected[index].desc
  ));
  if (!matches) {
    const shape = actual.map((column) => `${column.name} ${column.desc ? 'DESC' : 'ASC'}`).join(', ');
    addIssue(issues, 'error', 'index-shape', `${name} has unexpected columns: ${shape || '(none)'}`);
  }
}

function verifyPlannerStatistics(db: Db, activeBooks: number, issues: DatabaseHealthIssue[]): void {
  if (activeBooks === 0) return;
  if (!tableExists(db, 'sqlite_stat1')) {
    addIssue(issues, 'error', 'missing-statistics', 'sqlite_stat1 is missing; run ANALYZE');
    return;
  }

  const findStat = db.prepare(`SELECT stat FROM sqlite_stat1 WHERE idx = ?`);
  for (const index of BOOK_LIST_INDEXES) {
    const row = findStat.get(index.name) as { stat: string } | undefined;
    const estimatedRows = row ? Number.parseInt(row.stat.split(' ')[0], 10) : 0;
    if (!Number.isFinite(estimatedRows) || estimatedRows <= 0) {
      addIssue(
        issues,
        'error',
        'stale-statistics',
        `${index.name} has no usable sqlite_stat1 cardinality; run ANALYZE after rebuilding indexes`,
      );
    }
  }
}

export function inspectDatabaseHealth(
  db: Db,
  options: DatabaseHealthOptions = {},
): DatabaseHealthReport {
  const issues: DatabaseHealthIssue[] = [];
  const userVersion = db.pragma('user_version', { simple: true }) as number;
  const pageCount = db.pragma('page_count', { simple: true }) as number;
  const pageSize = db.pragma('page_size', { simple: true }) as number;
  const freePages = db.pragma('freelist_count', { simple: true }) as number;

  if (userVersion !== CURRENT_DB_VERSION) {
    addIssue(
      issues,
      'error',
      'schema-version',
      `schema is v${userVersion}, application expects v${CURRENT_DB_VERSION}`,
    );
  }

  for (const table of REQUIRED_TABLES) {
    if (!tableExists(db, table)) {
      addIssue(issues, 'error', 'missing-table', `required table is missing: ${table}`);
    }
  }

  let totalBooks = 0;
  let activeBooks = 0;
  if (tableExists(db, 'books')) {
    const counts = db.prepare(`
      SELECT COUNT(*) AS total, COALESCE(SUM(deleted_at IS NULL), 0) AS active
      FROM books
    `).get() as { total: number; active: number };
    totalBooks = counts.total;
    activeBooks = counts.active;
  }

  for (const index of BOOK_LIST_INDEXES) {
    if (!indexExists(db, index.name)) {
      addIssue(issues, 'error', 'missing-index', `required index is missing: ${index.name}`);
      continue;
    }
    verifyExactIndexShape(db, index.name, issues);
  }

  for (const name of OBSOLETE_BOOK_INDEX_NAMES) {
    if (indexExists(db, name)) {
      addIssue(issues, 'warning', 'obsolete-index', `obsolete write-amplifying index is present: ${name}`);
    }
  }

  verifyPlannerStatistics(db, activeBooks, issues);

  let ftsBooks: number | null = null;
  if (tableExists(db, 'books_fts')) {
    try {
      ftsBooks = (db.prepare(`SELECT COUNT(*) AS count FROM books_fts`).get() as { count: number }).count;
      if (ftsBooks !== activeBooks) {
        addIssue(
          issues,
          'error',
          'fts-count',
          `FTS contains ${ftsBooks} rows, active books contain ${activeBooks}`,
        );
      }
    } catch (error) {
      addIssue(
        issues,
        'error',
        'fts-read',
        `FTS cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (pageCount > 0 && freePages / pageCount >= 0.1) {
    addIssue(
      issues,
      'warning',
      'free-pages',
      `${((freePages / pageCount) * 100).toFixed(1)}% of database pages are free; consider an offline VACUUM`,
    );
  }

  if (options.checkIntegrity) {
    const quickCheck = db.pragma('quick_check(10)') as Array<Record<string, string>>;
    const quickCheckValues = quickCheck.flatMap((row) => Object.values(row));
    if (quickCheckValues.length !== 1 || quickCheckValues[0] !== 'ok') {
      addIssue(issues, 'error', 'quick-check', `quick_check failed: ${quickCheckValues.join('; ')}`);
    }
    const foreignKeyErrors = db.pragma('foreign_key_check') as unknown[];
    if (foreignKeyErrors.length > 0) {
      addIssue(issues, 'error', 'foreign-keys', `foreign_key_check found ${foreignKeyErrors.length} errors`);
    }
  }

  return {
    userVersion,
    expectedVersion: CURRENT_DB_VERSION,
    totalBooks,
    activeBooks,
    ftsBooks,
    pageCount,
    pageSize,
    freePages,
    issues,
  };
}
