#!/usr/bin/env tsx

/**
 * Replays an existing INPX source against an SQLite online-backup copy.
 * The production database is opened read-only and is never migrated/modified.
 *
 * Usage:
 *   pnpm audit:inpx-replay -- [source.db] [audit.db] [sourceId]
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';

interface CountRow { count: number }

function scalar(db: Database.Database, sql: string, ...params: unknown[]): number {
  return (db.prepare(sql).get(...params) as CountRow).count;
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2).filter((value) => value !== '--');
  const reuse = rawArgs.includes('--reuse');
  const args = rawArgs.filter((value) => value !== '--reuse');
  const sourceDatabase = resolve(args[0] ?? 'data/library.db');
  const auditDatabase = resolve(args[1] ?? `data/inpx-replay-audit-${Date.now()}.db`);
  const requestedSourceId = Number.parseInt(args[2] ?? '', 10);
  if (!existsSync(sourceDatabase)) throw new Error(`Source DB not found: ${sourceDatabase}`);
  if (existsSync(auditDatabase) && !reuse) {
    throw new Error(`Audit DB already exists: ${auditDatabase} (pass --reuse to continue it)`);
  }
  if (sourceDatabase.toLocaleLowerCase('en-US') === auditDatabase.toLocaleLowerCase('en-US')) {
    throw new Error('Audit DB must differ from source DB');
  }

  if (!reuse) {
    console.log(`[inpx-replay-audit] online backup: ${sourceDatabase} -> ${auditDatabase}`);
    const sourceDb = new Database(sourceDatabase, { readonly: true, fileMustExist: true });
    try {
      let lastPercent = -1;
      await sourceDb.backup(auditDatabase, {
        progress({ totalPages, remainingPages }) {
          const percent = Math.floor(((totalPages - remainingPages) / totalPages) * 10) * 10;
          if (percent !== lastPercent) {
            lastPercent = percent;
            console.log(`[inpx-replay-audit] backup ${percent}%`);
          }
          return 200;
        },
      });
    } finally {
      sourceDb.close();
    }
  } else {
    console.log(`[inpx-replay-audit] reusing audit DB: ${auditDatabase}`);
  }

  // These must be set before importing the application DB singleton.
  process.env.DATABASE_PATH = auditDatabase;
  process.env.DATA_DIR = dirname(auditDatabase);

  const { getDb, closeDb } = await import('../src/libs/database');
  const { sourceService } = await import('../src/services/sourceService');
  const { ImportJobRunner } = await import('../src/services/import/importJobRunner');
  const { acquireCatalogWriteLease } = await import('../src/services/import/catalogWriteLock');

  const db = getDb();
  try {
    const source = Number.isSafeInteger(requestedSourceId) && requestedSourceId > 0
      ? sourceService.findById(requestedSourceId)
      : sourceService.findFirstByType('inpx');
    assert(source?.type === 'inpx', 'INPX source not found in audit DB');

    db.prepare(`DELETE FROM background_locks WHERE resource = 'catalog-write'`).run();
    const before = {
      schema: db.pragma('user_version', { simple: true }),
      books: scalar(db, `SELECT COUNT(*) AS count FROM books WHERE deleted_at IS NULL`),
      exactRecords: scalar(db, `SELECT COUNT(*) AS count FROM book_source_inpx_records WHERE source_id = ?`, source.id),
      ratings: scalar(db, `SELECT COUNT(*) AS count FROM books WHERE rating IS NOT NULL`),
    };
    console.log('[inpx-replay-audit] before', before);

    const job = sourceService.createJob(source.id);
    const lease = acquireCatalogWriteLease(db, job.id);
    assert(lease.acquired, 'failed to acquire audit catalog write lease');
    const completed = await new ImportJobRunner().run(source.id, {
      jobId: job.id,
      incremental: true,
    });
    assert.equal(completed.status, 'completed', completed.errorLog ?? 'INPX replay failed');

    const after = {
      job: {
        processed: completed.processedItems,
        added: completed.added,
        duplicates: completed.duplicates,
        errors: completed.errors,
      },
      books: scalar(db, `SELECT COUNT(*) AS count FROM books WHERE deleted_at IS NULL`),
      exactRecords: scalar(db, `SELECT COUNT(*) AS count FROM book_source_inpx_records WHERE source_id = ?`, source.id),
      exactRatedRecords: scalar(db, `
        SELECT COUNT(*) AS count FROM book_source_inpx_records
        WHERE source_id = ? AND rate IS NOT NULL
      `, source.id),
      aggregateRatings: scalar(db, `SELECT COUNT(*) AS count FROM book_external_ratings WHERE source_id = ?`, source.id),
      linkedAggregateRatings: scalar(db, `
        SELECT COUNT(*) AS count FROM book_external_ratings
        WHERE source_id = ? AND book_id IS NOT NULL
      `, source.id),
      reviews: scalar(db, `SELECT COUNT(*) AS count FROM book_reviews WHERE source_id = ?`, source.id),
      compilations: scalar(db, `SELECT COUNT(*) AS count FROM inpx_compilations WHERE source_id = ?`, source.id),
      linkedCompilations: scalar(db, `
        SELECT COUNT(*) AS count FROM inpx_compilations
        WHERE source_id = ? AND output_book_id IS NOT NULL
      `, source.id),
      compilationItems: scalar(db, `
        SELECT COUNT(*) AS count
        FROM inpx_compilation_items item
        JOIN inpx_compilations compilation ON compilation.id = item.compilation_id
        WHERE compilation.source_id = ?
      `, source.id),
      linkedCompilationItems: scalar(db, `
        SELECT COUNT(*) AS count
        FROM inpx_compilation_items item
        JOIN inpx_compilations compilation ON compilation.id = item.compilation_id
        WHERE compilation.source_id = ? AND item.book_id IS NOT NULL
      `, source.id),
      authorProfiles: scalar(db, `SELECT COUNT(*) AS count FROM inpx_author_profiles WHERE source_id = ?`, source.id),
      linkedAuthorProfiles: scalar(db, `
        SELECT COUNT(*) AS count FROM inpx_author_profiles
        WHERE source_id = ? AND author_id IS NOT NULL
      `, source.id),
      authorAssets: scalar(db, `SELECT COUNT(*) AS count FROM inpx_author_assets WHERE source_id = ?`, source.id),
      linkedAuthorAssets: scalar(db, `
        SELECT COUNT(*) AS count FROM inpx_author_assets
        WHERE source_id = ? AND author_id IS NOT NULL
      `, source.id),
      sidecarShards: scalar(db, `SELECT COUNT(*) AS count FROM inpx_sidecar_shards WHERE source_id = ?`, source.id),
    };
    console.log('[inpx-replay-audit] after', JSON.stringify(after, null, 2));

    assert(after.exactRecords > 0, 'replay produced no exact INPX records');
    assert(after.aggregateRatings > 0, 'aggregate ratings sidecar produced no records');
    assert(after.linkedAggregateRatings > 0, 'aggregate ratings did not resolve to imported books');
    assert(after.compilations > 0, 'compilations sidecar produced no records');
    assert(after.authorProfiles > 0, 'author sidecars produced no profiles');
    console.log(`[inpx-replay-audit] PASSED; audit copy retained at ${auditDatabase}`);
  } finally {
    closeDb();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
