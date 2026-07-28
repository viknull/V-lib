#!/usr/bin/env tsx

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';

import {
  CURRENT_DB_VERSION,
  registerDbFunctions,
  runMigrations,
} from '../src/libs/migrations';

function main(): void {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-inpx-migration-'));
  const dbPath = join(root, 'legacy-v17.db');
  const db = new Database(dbPath);

  try {
    // Minimal faithful subset of the v17 schema touched by migration v18.
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE sources (
        id INTEGER PRIMARY KEY,
        type TEXT NOT NULL
      );
      CREATE TABLE books (
        id INTEGER PRIMARY KEY,
        library_id INTEGER NOT NULL DEFAULT 1,
        rating REAL,
        rating_count INTEGER,
        primary_source_id INTEGER REFERENCES sources(id),
        deleted_at TEXT
      );
      CREATE TABLE inpx_inp_cache (
        source_id INTEGER NOT NULL,
        inp_filename TEXT NOT NULL,
        PRIMARY KEY(source_id, inp_filename)
      );
      CREATE TABLE enum_authors (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL
      );
      INSERT INTO sources (id, type) VALUES (1, 'inpx'), (2, 'filesystem');
      INSERT INTO books (id, rating, primary_source_id) VALUES
        (1, 4.75, 1),
        (2, 0, 1),
        (3, 3.5, 2);
      PRAGMA user_version = 17;
    `);

    registerDbFunctions(db);
    runMigrations(db);

    assert.equal(db.pragma('user_version', { simple: true }), CURRENT_DB_VERSION);
    const columns = new Set(
      (db.prepare(`PRAGMA table_info(books)`).all() as Array<{ name: string }>).map((row) => row.name),
    );
    for (const name of ['rating_source_id', 'rating_is_manual', 'rating_origin', 'rating_source_key']) {
      assert(columns.has(name), `migration did not add books.${name}`);
    }

    assert.deepEqual(
      db.prepare(`
        SELECT rating, rating_source_id AS sourceId,
          rating_is_manual AS manual, rating_origin AS origin,
          rating_source_key AS sourceKey
        FROM books WHERE id = 1
      `).get(),
      { rating: 4.75, sourceId: 1, manual: 0, origin: 'inpx-legacy', sourceKey: null },
      'legacy INPX rating was incorrectly protected as a manual value',
    );
    assert.deepEqual(
      db.prepare(`SELECT rating, rating_origin AS origin FROM books WHERE id = 2`).get(),
      { rating: null, origin: null },
      'zero rating was not normalized to NULL',
    );
    assert.deepEqual(
      db.prepare(`
        SELECT rating_source_id AS sourceId, rating_origin AS origin
        FROM books WHERE id = 3
      `).get(),
      { sourceId: 2, origin: 'import' },
      'non-INPX imported rating lost its source provenance',
    );

    for (const table of [
      'book_source_inpx_records',
      'inpx_sidecar_shards',
      'book_external_ratings',
      'book_reviews',
      'inpx_compilations',
      'inpx_author_profiles',
      'inpx_author_assets',
    ]) {
      assert(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table),
        `migration did not create ${table}`);
    }
    assert(
      (db.prepare(`PRAGMA table_info(inpx_compilation_items)`).all() as Array<{ name: string }>)
        .some((column) => column.name === 'part'),
      'migration did not preserve compilation part separately from position',
    );
    assert(
      (db.prepare(`PRAGMA table_info(book_reviews)`).all() as Array<{ name: string }>)
        .some((column) => column.name === 'rating'),
      'migration did not add optional review rating',
    );

    console.log('[inpx-migration-smoke] ok: rating provenance, sidecar schema and review rating');
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main();
