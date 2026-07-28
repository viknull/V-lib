#!/usr/bin/env tsx

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INPX_STRUCTURE_INFO } from '@/services/inpx/constants';
import { createInpxFieldLayout, parseInpxLine } from '@/services/inpx/parser';
import { iterateInpxEntries, readInpxCatalog } from '@/services/inpx/extractor';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-inpx-export-roundtrip-'));
  const dataDir = join(root, 'data');
  const dbPath = join(dataDir, 'library.db');
  const booksDir = join(root, 'books');
  const outputDir = join(root, 'export');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(booksDir, { recursive: true });
  process.env.DATA_DIR = dataDir;
  process.env.DATABASE_PATH = dbPath;
  let closeDatabase = () => {};

  try {
    await import('./create-db');
    const { getDb, closeDb, naturalSortKey } = await import('../src/libs/database');
    closeDatabase = closeDb;
    const { InpxExporter } = await import('../src/services/exporters/inpxExporter');
    const db = getDb();
    const bookPath = join(booksDir, 'roundtrip.fb2');
    writeFileSync(bookPath, '<FictionBook/>');
    const sourceId = Number(db.prepare(`
      INSERT INTO sources (type, name, config, status, created_at)
      VALUES ('filesystem', 'roundtrip', ?, 'active', unixepoch())
    `).run(JSON.stringify({ root_path: booksDir })).lastInsertRowid);
    const languageId = Number(db.prepare(`INSERT INTO enum_languages (code) VALUES ('ru')`).run().lastInsertRowid);
    const bookId = Number(db.prepare(`
      INSERT INTO books (
        title, author, title_sort, author_sort, year, rating, rating_count,
        rating_source_id, rating_origin, rating_source_key,
        language_id, library_id, primary_source_id, date_added, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 2026, 4.75, 8, ?, 'filesystem', NULL, ?, 7, ?, unixepoch(), unixepoch(), unixepoch())
    `).run(
      'Круговой экспорт INPX',
      'Иванов Иван',
      naturalSortKey('Круговой экспорт INPX'),
      naturalSortKey('Иванов Иван'),
      sourceId,
      languageId,
      sourceId,
    ).lastInsertRowid);
    db.prepare(`
      INSERT INTO book_files (book_id, source_id, format, file_path, file_size, is_primary, created_at)
      VALUES (?, ?, 'fb2', ?, ?, 1, unixepoch())
    `).run(bookId, sourceId, `fs://${sourceId}/roundtrip.fb2`, 14);
    const authorId = Number(db.prepare(`INSERT INTO enum_authors (name) VALUES (?)`).run('Иванов Иван').lastInsertRowid);
    db.prepare(`INSERT INTO book_authors (book_id, author_id, position) VALUES (?, ?, 0)`).run(bookId, authorId);

    const result = await new InpxExporter().export({
      outputDir,
      includeFiles: false,
      includeCovers: false,
      includeAnnotations: false,
      sourceLib: 'roundtrip-smoke',
      batchSize: 10,
    });
    assert.equal(result.totalBooks, 1);
    const inpxPath = join(outputDir, 'export.inpx');
    const catalog = await readInpxCatalog(inpxPath);
    assert.equal(catalog.meta.structureInfo, INPX_STRUCTURE_INFO);
    assert.equal(catalog.manifest.length, 1);
    const layout = createInpxFieldLayout(catalog.meta.structureInfo);
    assert(layout);

    let parsed = null;
    for await (const entry of iterateInpxEntries(inpxPath, new Set([catalog.manifest[0].entryPath]))) {
      parsed = parseInpxLine(entry.content.split(/\r?\n/).find(Boolean) ?? '', entry.filename, layout);
    }
    assert(parsed);
    assert.equal(parsed.title, 'Круговой экспорт INPX');
    assert.equal(parsed.rate, 4.75);
    assert.equal(parsed.language, 'ru');
    assert.equal(parsed.sourceLib, 'roundtrip-smoke');
    console.log('INPX exporter round-trip smoke passed: repository rating + structure.info + parser');
  } finally {
    closeDatabase();
    rmSync(root, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
