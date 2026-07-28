import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { CatalogDbImporter } from '../src/services/importers/catalogDbImporter';
import type { CatalogDbSourceConfig } from '../src/types/library';

async function collectBooks(
  importer: CatalogDbImporter,
  sourceId: number,
  config: CatalogDbSourceConfig,
  options: { formats?: string[]; languages?: string[] } = {},
) {
  const progress: Array<[number, number]> = [];
  const plan = await importer.prepareScan(sourceId, config, {
    ...options,
    onProgress: (processed, total) => progress.push([processed, total]),
  });
  const books = [];
  for await (const book of importer.scan(sourceId, config, {
    ...options,
    onProgress: (processed, total) => progress.push([processed, total]),
  }, plan)) {
    books.push(book);
  }
  return { books, plan, progress };
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-catalog-smoke-'));
  const booksPath = join(root, 'books');
  const catalogPath = join(root, 'catalog.db');
  mkdirSync(join(booksPath, 'nested'), { recursive: true });
  writeFileSync(join(booksPath, 'valid.pdf'), 'pdf');
  writeFileSync(join(booksPath, 'legacy.djv'), 'djv');
  writeFileSync(join(booksPath, 'nested', 'valid.epub'), 'epub');
  writeFileSync(join(booksPath, 'unsupported.gif'), 'gif');

  const external = new Database(catalogPath);
  try {
    external.exec(`
      CREATE TABLE books (
        id INTEGER PRIMARY KEY,
        duplicate_of INTEGER,
        file_ext TEXT,
        file_name TEXT,
        language TEXT,
        lang_detected TEXT,
        title TEXT,
        meta_title TEXT,
        file_meta_title TEXT,
        file_meta_authors TEXT,
        year TEXT,
        meta_description TEXT,
        description TEXT,
        isbn TEXT,
        meta_isbn TEXT,
        publisher TEXT,
        meta_publisher TEXT,
        file_publisher TEXT,
        series TEXT,
        series_vol TEXT,
        pages INTEGER,
        rating REAL,
        md5 TEXT,
        file_md5 TEXT,
        cover TEXT,
        cover_url TEXT,
        topic TEXT
      );
      CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT);
      CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT);
      CREATE TABLE book_authors (book_id INTEGER, author_id INTEGER);
      CREATE TABLE book_tags (book_id INTEGER, tag_id INTEGER);
    `);
    const insert = external.prepare(`
      INSERT INTO books (id, duplicate_of, file_ext, file_name, language, title)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insert.run(1, null, 'PDF', 'valid.pdf', 'en', 'Valid PDF');
    insert.run(2, null, 'djv', 'legacy.djv', 'ru', 'Legacy DjVu');
    insert.run(3, null, 'gif', 'unsupported.gif', 'en', 'Not a book');
    insert.run(4, null, 'epub', 'missing.epub', 'en', 'Missing file');
    insert.run(5, 1, 'pdf', 'valid.pdf', 'en', 'Duplicate catalog row');
    insert.run(6, null, 'epub', 'nested/valid.epub', 'de', 'Valid EPUB');
  } finally {
    external.close();
  }

  try {
    const importer = new CatalogDbImporter();
    const config: CatalogDbSourceConfig = { db_path: catalogPath, books_path: booksPath };
    const valid = await importer.validate(config);
    assert.equal(valid.valid, true, valid.errors.join('; '));
    const missingRoot = await importer.validate({ ...config, books_path: join(root, 'missing-root') });
    assert.equal(missingRoot.valid, false, 'catalog validation accepted a missing books_path');

    const all = await collectBooks(importer, 7, config);
    assert.equal(all.plan.totalItems, 3, 'preflight counted missing or unsupported catalog entries');
    assert.equal(all.books.length, 3, 'scan did not match catalog preflight');
    assert.deepEqual(all.books.map((book) => book.format).sort(), ['djvu', 'epub', 'pdf']);
    assert(all.books.every((book) => (book.fileSize || 0) > 0), 'catalog scan did not persist file sizes');
    assert(all.books.every((book) => typeof book.sourceMetadata?.fileMtime === 'number'),
      'catalog scan did not persist file modification times');
    assert.deepEqual(all.progress.at(-1), [3, 3], 'catalog scan did not report an exact total');

    const pdfOnly = await collectBooks(importer, 7, config, { formats: ['PDF'] });
    assert.equal(pdfOnly.plan.totalItems, 1, 'format-filtered preflight total is incorrect');
    assert.equal(pdfOnly.books.length, 1, 'format-filtered scan returned an unexpected book count');
    assert.equal(pdfOnly.books[0].format, 'pdf', 'format-filtered scan returned the wrong format');

    const ruOnly = await collectBooks(importer, 7, config, { languages: ['ru'] });
    assert.equal(ruOnly.plan.totalItems, 1, 'language-filtered preflight total is incorrect');
    assert.equal(ruOnly.books[0].format, 'djvu', 'language-filtered scan lost the DJV alias');

    await assert.rejects(
      importer.getFileContent(config, 'catalog_db://7/../outside.pdf'),
      /escapes the configured source root/,
      'catalog file reader accepted a path traversal',
    );
    console.log('[catalog-import-smoke] ok');
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
