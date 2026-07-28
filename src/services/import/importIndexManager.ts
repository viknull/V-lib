import { BULK_IMPORT_INDEXES } from '@/libs/databaseIndexCatalog';

// ─── Import performance: drop heavy indexes before bulk insert ──────────────
// Indexes needed during import (dedup is in-memory, but INSERT OR IGNORE on
// junction tables still needs UNIQUE constraints — those are auto-indexes, not
// listed here). We only drop the "read-optimized" indexes that slow down writes.

export function dropImportIndexes(
  db: any,
  log: (msg: string) => void,
  preserve: ReadonlySet<string> = new Set(),
): void {
  let dropped = 0;
  for (const index of BULK_IMPORT_INDEXES) {
    if (preserve.has(index.name)) continue;
    db.exec(`DROP INDEX IF EXISTS ${index.name}`);
    dropped++;
  }
  const preserved = preserve.size > 0 ? `, preserved ${preserve.size} lookup indexes` : '';
  log(`dropped ${dropped} non-essential indexes for fast import${preserved}`);
}

export function recreateImportIndexes(db: any, log: (msg: string) => void): void {
  let created = 0;
  for (const index of BULK_IMPORT_INDEXES) {
    db.exec(index.createSql);
    created++;
  }
  log(`recreated ${created} indexes`);
}
