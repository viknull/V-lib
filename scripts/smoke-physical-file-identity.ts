import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CURRENT_DB_VERSION,
  registerDbFunctions,
  runMigrations,
} from '../src/libs/migrations';
import { makePhysicalFileIdentity } from '../src/services/import/physicalFileIdentity';

function assertSmoke(condition: unknown, message: string): asserts condition {
  assert.ok(condition, `[physical-file-identity-smoke] ${message}`);
}

function smokeUpgradePath(root: string): void {
  const db = new Database(join(root, 'legacy.db'));
  try {
    db.exec(`
      CREATE TABLE sources (id INTEGER PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL);
      CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
      CREATE TABLE book_files (
        id INTEGER PRIMARY KEY,
        book_id INTEGER NOT NULL,
        source_id INTEGER NOT NULL,
        file_path TEXT NOT NULL
      );
      CREATE TABLE book_source_catalog (
        book_id INTEGER NOT NULL,
        source_id INTEGER NOT NULL,
        catalog_id INTEGER NOT NULL,
        match_score REAL,
        match_method TEXT,
        cover_found INTEGER,
        cover_filename TEXT,
        PRIMARY KEY (book_id, source_id)
      );
    `);
    db.prepare(`INSERT INTO sources (id, type, name, config) VALUES (?, ?, ?, ?)`)
      .run(1, 'filesystem', 'files', JSON.stringify({ root_path: 'D:\\shared' }));
    db.prepare(`INSERT INTO sources (id, type, name, config) VALUES (?, ?, ?, ?)`)
      .run(2, 'catalog_db', 'catalog', JSON.stringify({ books_path: 'D:\\shared' }));
    db.prepare(`INSERT INTO books (id, title) VALUES (?, ?)`)
      .run(1, 'Legacy physical file');
    db.prepare(`INSERT INTO book_files (id, book_id, source_id, file_path) VALUES (?, ?, ?, ?)`)
      .run(1, 1, 1, 'fs://1/Folder/Book.PDF');
    db.prepare(`INSERT INTO book_source_catalog (book_id, source_id, catalog_id) VALUES (?, ?, ?)`)
      .run(1, 2, 10);
    db.pragma('user_version = 27');
    registerDbFunctions(db);
    runMigrations(db);

    assert.equal(db.pragma('user_version', { simple: true }), CURRENT_DB_VERSION);
    const catalogPk = (db.prepare(`PRAGMA table_info(book_source_catalog)`).all() as Array<{ name: string; pk: number }>)
      .filter(column => column.pk > 0)
      .sort((left, right) => left.pk - right.pk)
      .map(column => column.name);
    assert.deepEqual(catalogPk, ['source_id', 'catalog_id'], 'catalog provenance primary key was not upgraded');
    db.prepare(`INSERT INTO book_source_catalog (book_id, source_id, catalog_id) VALUES (?, ?, ?)`)
      .run(1, 2, 11);
    const catalogRows = (db.prepare(`SELECT COUNT(*) AS count FROM book_source_catalog WHERE book_id = ?`).get(1) as { count: number }).count;
    assert.equal(catalogRows, 2, 'migration lost a second catalog record for one book');

    const identity = db.prepare(`
      SELECT storage_key, relative_path_key, book_id
      FROM book_file_identities WHERE source_id = ? AND file_path = ?
    `).get(1, 'fs://1/Folder/Book.PDF') as {
      storage_key: string; relative_path_key: string; book_id: number;
    };
    assert.deepEqual(identity, {
      storage_key: 'local:d:/shared', relative_path_key: 'folder/book.pdf', book_id: 1,
    }, 'migration did not backfill the canonical physical file key');
  } finally {
    db.close();
  }
}

async function smokeImportPath(root: string): Promise<void> {
  const dataDir = join(root, 'data');
  process.env.DATA_DIR = dataDir;
  process.env.DATABASE_PATH = join(dataDir, 'library.db');
  await import('./create-db');

  const { getDb, closeDb } = await import('../src/libs/database');
  const { FastDedup } = await import('../src/services/import/fastDedup');
  const { createStatements } = await import('../src/services/import/importStatements');
  const db = getDb();
  try {
    const fsSource = db.prepare(`INSERT INTO sources (type, name, config) VALUES (?, ?, ?)`)
      .run('filesystem', 'shared files', JSON.stringify({ root_path: 'D:\\shared' })).lastInsertRowid as number;
    const catalogSource = db.prepare(`INSERT INTO sources (type, name, config) VALUES (?, ?, ?)`)
      .run('catalog_db', 'shared catalog', JSON.stringify({ books_path: 'd:\\shared\\' })).lastInsertRowid as number;
    const bookId = db.prepare(`
      INSERT INTO books (title, author, date_added, library_id, title_sort, author_sort)
      VALUES (?, ?, unixepoch(), 1, ?, ?)
    `).run('Canonical book', 'Author', 'canonical book', 'author').lastInsertRowid as number;

    const fsIdentity = makePhysicalFileIdentity('filesystem', { root_path: 'D:\\shared' }, 'Folder/Book.PDF');
    const catalogIdentity = makePhysicalFileIdentity('catalog_db', { books_path: 'd:\\shared\\' }, 'folder/book.pdf');
    assert.deepEqual(catalogIdentity, fsIdentity, 'same local root did not produce one identity across source types');
    assertSmoke(fsIdentity, 'filesystem source did not produce an identity');

    const dedup = new FastDedup(db);
    try {
      dedup.register({
        title: 'Canonical book', authors: ['Author'], format: 'pdf',
        filePath: `fs://${fsSource}/Folder/Book.PDF`,
        sourceMetadata: { physicalFileIdentity: fsIdentity },
      }, fsSource, bookId);
      const match = dedup.check({
        title: 'Catalog title that is wrong', authors: [], format: 'pdf',
        filePath: `catalog_db://${catalogSource}/folder/book.pdf`,
        sourceMetadata: { physicalFileIdentity: catalogIdentity },
      }, catalogSource);
      assert.equal(match?.bookId, bookId, 'cross-source physical identity did not find the existing card');
      assert.equal(match?.reason, 'physical_file_identity', 'physical identity reported the wrong dedup reason');
      dedup.register({
        title: 'Catalog title that is wrong', authors: [], format: 'pdf',
        filePath: `catalog_db://${catalogSource}/folder/book.pdf`,
        sourceMetadata: { physicalFileIdentity: catalogIdentity },
      }, catalogSource, bookId);
    } finally {
      dedup.dispose();
    }

    const identityRows = (db.prepare(`
      SELECT COUNT(*) AS count FROM book_file_identities
      WHERE storage_key = ? AND relative_path_key = ? AND book_id = ?
    `).get(fsIdentity.storageKey, fsIdentity.relativePathKey, bookId) as { count: number }).count;
    assert.equal(identityRows, 2, 'source occurrences for one physical file were not both retained');

    const statements = createStatements(db);
    statements.insertSourceCatalog.run(bookId, catalogSource, 501, null, 'physical_file_identity', null);
    statements.insertSourceCatalog.run(bookId, catalogSource, 502, null, 'physical_file_identity', null);
    const sourceRows = (db.prepare(`
      SELECT COUNT(*) AS count FROM book_source_catalog WHERE book_id = ? AND source_id = ?
    `).get(bookId, catalogSource) as { count: number }).count;
    assert.equal(sourceRows, 2, 'two catalog rows could not be linked to one canonical card');

    const duplicateBookId = db.prepare(`
      INSERT INTO books (title, author, date_added, library_id, title_sort, author_sort)
      VALUES (?, ?, unixepoch(), 1, ?, ?)
    `).run('Wrong catalog title', null, 'wrong catalog title', '').lastInsertRowid as number;
    db.prepare(`
      INSERT INTO book_file_identities (
        source_id, file_path, storage_key, relative_path_key, book_id
      ) VALUES (?, ?, ?, ?, ?)
    `).run(
      catalogSource, `catalog_db://${catalogSource}/FOLDER/BOOK.PDF`,
      fsIdentity.storageKey, fsIdentity.relativePathKey, duplicateBookId,
    );
    const { duplicateReviewService } = await import('../src/services/duplicateReviewService');
    duplicateReviewService.refreshQueue();
    const physicalCandidate = duplicateReviewService.listCandidates({ status: 'open', limit: 20 }).candidates
      .find(candidate => candidate.bookIds.includes(bookId) && candidate.bookIds.includes(duplicateBookId));
    assertSmoke(physicalCandidate, 'physical duplicate was not added to the review queue');
    assert.equal(physicalCandidate.status, 'review', 'conflicting metadata bypassed the physical-file review gate');
    assert(physicalCandidate.evidence.identities.some(identity => identity.type === 'physical_file'),
      'review queue omitted physical-file evidence');
  } finally {
    closeDb();
  }
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-physical-identity-'));
  try {
    smokeUpgradePath(root);
    await smokeImportPath(root);
    console.log('[physical-file-identity-smoke] ok');
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
