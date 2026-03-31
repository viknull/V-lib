/**
 * Seed import sources into the database.
 *
 * Reads current sources from the DB and re-creates them if missing,
 * or inserts all predefined sources into a fresh DB.
 *
 * Run: npx tsx scripts/seed-sources.ts
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const dbPath = join(rootDir, 'data', 'library.db');

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ─── Source definitions (extracted from existing DB) ─────────────────────────

interface SourceDef {
  type: string;
  name: string;
  config: Record<string, unknown>;
}

const SOURCES: SourceDef[] = [
  {
    type: 'filesystem',
    name: 'cat',
    config: {
      root_path: 'c:\\src\\v\\book-lib\\data\\Сергей Лукьяненко-Собрание сочинений\\',
      covers_path: 'c:\\src\\v\\book-lib\\data\\covers\\',
    },
  },
  {
    type: 'inpx',
    name: 'inpx',
    config: {
      inpx_file: 'c:\\src\\v\\book-lib\\ext\\fb2.flibusta.lib.rus.ec.7z.inpx',
      archives_path: 'c:\\src\\v\\book-lib\\ext\\',
    },
  },
  {
    type: 'catalog_db',
    name: 'bd',
    config: {
      db_path: 'c:\\src\\v\\book-lib\\ext\\catalog.db',
      books_path: 'c:\\src\\v\\book-lib\\ext\\',
    },
  },
  {
    type: 'flib',
    name: 'flib',
    config: {
      user: 'root',
      password: 'masterkey',
      host: '192.168.1.73',
      database: 'flib',
      books_path: 'c:\\src\\v\\book-lib\\ext\\',
    },
  },
  {
    type: 'libgen',
    name: 'libgen',
    config: {
      user: 'root',
      password: 'masterkey',
      host: '192.168.1.73',
      database: 'libgen',
      books_path: 'c:\\src\\v\\book-lib\\ext\\',
    },
  },
];

// ─── Seed ────────────────────────────────────────────────────────────────────

console.log('Seeding import sources...\n');

const insert = db.prepare(`
  INSERT INTO sources (type, name, config, status, created_at)
  VALUES (?, ?, ?, 'active', unixepoch())
`);

const findByName = db.prepare(`SELECT id FROM sources WHERE name = ? AND type = ?`);

db.transaction(() => {
  for (const src of SOURCES) {
    const existing = findByName.get(src.name, src.type) as { id: number } | undefined;
    if (existing) {
      console.log(`  [skip] ${src.type}/${src.name} (id=${existing.id}) already exists`);
      continue;
    }
    const result = insert.run(src.type, src.name, JSON.stringify(src.config));
    console.log(`  [add]  ${src.type}/${src.name} (id=${result.lastInsertRowid})`);
  }
})();

const count = (db.prepare(`SELECT COUNT(*) as c FROM sources`).get() as { c: number }).c;
console.log(`\nTotal sources: ${count}`);

db.close();
