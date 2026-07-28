/**
 * Build persistent filesystem work identities for an existing catalogue.
 *
 * The default is a read-only preview. `--apply` only writes unambiguous keys:
 * a source-relative folder/stem that currently belongs to exactly one active
 * book. Keys spanning several cards are reported for later reconciliation;
 * this script never merges or changes a card's metadata.
 *
 * Usage:
 *   pnpm filesystem:work-keys:backfill data/library.db
 *   pnpm filesystem:work-keys:backfill data/library.db --apply
 */

import Database from 'better-sqlite3';
import {
  filesystemWorkKeyFromVirtualPath,
} from '../src/services/import/filesystemWorkKey';

interface FileRow {
  source_id: number;
  book_id: number;
  file_path: string;
}

interface WorkCandidate {
  sourceId: number;
  workKey: string;
  bookIds: Set<number>;
  representativePath: string;
}

function assertScript(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[filesystem-work-keys] ${message}`);
}

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dbPath = args.find((argument) => !argument.startsWith('--')) || 'data/library.db';
const db = new Database(dbPath, { readonly: !apply, fileMustExist: true });

try {
  const hasGroupsTable = Boolean(db.prepare(`
    SELECT 1 FROM sqlite_master
    WHERE type = 'table' AND name = 'book_source_filesystem_groups'
  `).get());
  assertScript(!apply || hasGroupsTable,
    'schema v23 is required for --apply; run the database migrations first');

  const candidates = new Map<string, WorkCandidate>();
  let filesystemFiles = 0;
  let skippedNonFilesystem = 0;
  for (const row of db.prepare(`
    SELECT bf.source_id, bf.book_id, bf.file_path
    FROM book_files bf
    JOIN books b ON b.id = bf.book_id
    WHERE b.deleted_at IS NULL
  `).iterate() as Iterable<FileRow>) {
    const workKey = filesystemWorkKeyFromVirtualPath(row.file_path, row.source_id);
    if (!workKey) {
      skippedNonFilesystem++;
      continue;
    }
    filesystemFiles++;
    const mapKey = `${row.source_id}\0${workKey}`;
    const existing = candidates.get(mapKey);
    if (existing) {
      existing.bookIds.add(row.book_id);
    } else {
      candidates.set(mapKey, {
        sourceId: row.source_id,
        workKey,
        bookIds: new Set([row.book_id]),
        representativePath: row.file_path,
      });
    }
  }

  const existingGroups = new Map<string, number>();
  if (hasGroupsTable) {
    for (const row of db.prepare(`
      SELECT source_id, work_key, book_id FROM book_source_filesystem_groups
    `).iterate() as Iterable<{ source_id: number; work_key: string; book_id: number }>) {
      existingGroups.set(`${row.source_id}\0${row.work_key}`, row.book_id);
    }
  }

  const ambiguous = [...candidates.values()].filter((candidate) => candidate.bookIds.size > 1);
  const eligible = [...candidates.values()].filter((candidate) => candidate.bookIds.size === 1);
  let existing = 0;
  let staleExisting = 0;
  const inserts: WorkCandidate[] = [];
  for (const candidate of eligible) {
    const mapKey = `${candidate.sourceId}\0${candidate.workKey}`;
    const currentBookId = existingGroups.get(mapKey);
    const candidateBookId = [...candidate.bookIds][0];
    if (currentBookId == null) inserts.push(candidate);
    else if (currentBookId === candidateBookId) existing++;
    else staleExisting++;
  }

  if (apply && inserts.length > 0) {
    const insert = db.prepare(`
      INSERT INTO book_source_filesystem_groups (
        source_id, work_key, book_id, representative_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, unixepoch(), unixepoch())
      ON CONFLICT(source_id, work_key) DO NOTHING
    `);
    db.transaction(() => {
      for (const candidate of inserts) {
        insert.run(
          candidate.sourceId,
          candidate.workKey,
          [...candidate.bookIds][0],
          candidate.representativePath,
        );
      }
    })();
  }

  console.log(`[filesystem-work-keys] DB: ${dbPath}`);
  console.log(`[filesystem-work-keys] mode: ${apply ? 'apply' : 'preview'}`);
  console.log(`[filesystem-work-keys] virtual filesystem files: ${filesystemFiles}; work candidates: ${candidates.size}; skipped non-filesystem paths: ${skippedNonFilesystem}`);
  console.log(`[filesystem-work-keys] unambiguous: ${eligible.length}; existing: ${existing}; ${apply ? 'inserted' : 'would insert'}: ${inserts.length}`);
  console.log(`[filesystem-work-keys] ambiguous cross-card keys: ${ambiguous.length}; stale stored mappings: ${staleExisting}`);

  if (ambiguous.length > 0 || staleExisting > 0) {
    console.log('[filesystem-work-keys] review samples:');
    for (const candidate of ambiguous.slice(0, 20)) {
      console.log(`  ambiguous source=${candidate.sourceId} key=${candidate.workKey} books=${[...candidate.bookIds].join(',')}`);
    }
    if (staleExisting > 0) {
      console.log('  Existing mappings pointing to a different book were intentionally left untouched.');
    }
  }
} finally {
  db.close();
}
