import { getDb } from '@/libs/database';
import type {
  Source, SourceType, SourceConfig, SourceStatus,
  FilesystemSourceConfig, InpxSourceConfig, MysqlSourceConfig, CatalogDbSourceConfig,
  ImportJob,
} from '@/types/library';
import { existsSync } from 'fs';

// ─── Row mapping ────────────────────────────────────────────────────────────

function mapSource(row: any): Source {
  if (!row) return undefined as any;
  return {
    id: row.id,
    type: row.type as SourceType,
    name: row.name,
    config: JSON.parse(row.config || '{}') as SourceConfig,
    status: row.status as SourceStatus,
    totalBooks: row.total_books,
    lastSyncAt: row.last_sync_at,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

function mapJob(row: any): ImportJob {
  if (!row) return undefined as any;
  return {
    id: row.id,
    sourceId: row.source_id,
    status: row.status,
    totalItems: row.total_items,
    processedItems: row.processed_items,
    added: row.added,
    updated: row.updated,
    duplicates: row.duplicates,
    errors: row.errors,
    errorLog: row.error_log,
    currentStage: row.current_stage || undefined,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}

// ─── Validation ─────────────────────────────────────────────────────────────

function validateConfig(type: SourceType, config: SourceConfig): string[] {
  const errors: string[] = [];

  switch (type) {
    case 'filesystem': {
      const c = config as FilesystemSourceConfig;
      if (!c.root_path) errors.push('root_path is required');
      else if (!existsSync(c.root_path)) errors.push(`root_path not found: ${c.root_path}`);
      break;
    }
    case 'inpx': {
      const c = config as InpxSourceConfig;
      if (!c.inpx_file) errors.push('inpx_file is required');
      else if (!existsSync(c.inpx_file)) errors.push(`inpx_file not found: ${c.inpx_file}`);
      if (!c.archives_path) errors.push('archives_path is required');
      else if (!existsSync(c.archives_path)) errors.push(`archives_path not found: ${c.archives_path}`);
      break;
    }
    case 'flib':
    case 'libgen': {
      const c = config as MysqlSourceConfig;
      if (!c.host) errors.push('host is required');
      if (!c.database) errors.push('database is required');
      if (!c.user) errors.push('user is required');
      if (!c.books_path) errors.push('books_path is required');
      break;
    }
    case 'catalog_db': {
      const c = config as CatalogDbSourceConfig;
      if (!c.db_path) errors.push('db_path is required');
      else if (!existsSync(c.db_path)) errors.push(`db_path not found: ${c.db_path}`);
      if (!c.books_path) errors.push('books_path is required');
      break;
    }
    case 'upload':
      break;
    default:
      errors.push(`Unknown source type: ${type}`);
  }

  return errors;
}

// ─── Service ────────────────────────────────────────────────────────────────

export const sourceService = {

  findAll(type?: SourceType): Source[] {
    const db = getDb();
    if (type) {
      return db.prepare(`SELECT * FROM sources WHERE type = ? ORDER BY name`).all(type).map(mapSource);
    }
    return db.prepare(`SELECT * FROM sources ORDER BY type, name`).all().map(mapSource);
  },

  findById(id: number): Source | undefined {
    const db = getDb();
    return mapSource(db.prepare(`SELECT * FROM sources WHERE id = ?`).get(id));
  },

  findFirstByType(type: SourceType): Source | undefined {
    const db = getDb();
    return mapSource(db.prepare(`SELECT * FROM sources WHERE type = ? LIMIT 1`).get(type));
  },

  getFirstFilesystemCoversPath(): string | undefined {
    const source = this.findFirstByType('filesystem');
    return (source?.config as FilesystemSourceConfig | undefined)?.covers_path;
  },

  create(type: SourceType, name: string, config: SourceConfig): { source?: Source; errors?: string[] } {
    const errors = validateConfig(type, config);
    if (errors.length > 0) return { errors };

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO sources (type, name, config, status, created_at)
      VALUES (?, ?, ?, 'active', unixepoch())
    `).run(type, name, JSON.stringify(config));

    return { source: this.findById(result.lastInsertRowid as number) };
  },

  update(id: number, updates: { name?: string; config?: SourceConfig; status?: SourceStatus }): Source | null {
    const db = getDb();
    const existing = this.findById(id);
    if (!existing) return null;

    if (updates.config) {
      const errors = validateConfig(existing.type, updates.config);
      if (errors.length > 0) throw new Error(`Invalid config: ${errors.join(', ')}`);
    }

    const fields: string[] = [];
    const values: any[] = [];

    if (updates.name) { fields.push('name = ?'); values.push(updates.name); }
    if (updates.config) { fields.push('config = ?'); values.push(JSON.stringify(updates.config)); }
    if (updates.status) { fields.push('status = ?'); values.push(updates.status); }

    if (fields.length === 0) return existing;

    values.push(id);
    db.prepare(`UPDATE sources SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.findById(id)!;
  },

  delete(id: number): boolean {
    const db = getDb();
    return db.prepare(`DELETE FROM sources WHERE id = ?`).run(id).changes > 0;
  },

  updateSyncStatus(id: number, status: SourceStatus, totalBooks?: number, error?: string): void {
    const db = getDb();
    const fields = ['status = ?', 'last_sync_at = unixepoch()'];
    const values: any[] = [status];

    if (totalBooks != null) { fields.push('total_books = ?'); values.push(totalBooks); }
    if (error != null) { fields.push('last_error = ?'); values.push(error); }
    else if (status === 'active') { fields.push('last_error = NULL'); }

    values.push(id);
    db.prepare(`UPDATE sources SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  },

  // ─── Import jobs ────────────────────────────────────────────────────────

  createJob(sourceId: number): ImportJob {
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO import_jobs (source_id, status, created_at)
      VALUES (?, 'pending', unixepoch())
    `).run(sourceId);
    return this.getJob(result.lastInsertRowid as number)!;
  },

  getJob(jobId: number): ImportJob | undefined {
    const db = getDb();
    return mapJob(db.prepare(`SELECT * FROM import_jobs WHERE id = ?`).get(jobId));
  },

  getJobsBySource(sourceId: number, limit = 10): ImportJob[] {
    const db = getDb();
    return db.prepare(`
      SELECT * FROM import_jobs WHERE source_id = ? ORDER BY created_at DESC LIMIT ?
    `).all(sourceId, limit).map(mapJob);
  },

  updateJob(jobId: number, updates: Partial<Omit<ImportJob, 'id' | 'sourceId' | 'createdAt'>>): void {
    const db = getDb();
    const fields: string[] = [];
    const values: any[] = [];

    if (updates.status != null) { fields.push('status = ?'); values.push(updates.status); }
    if (updates.totalItems != null) { fields.push('total_items = ?'); values.push(updates.totalItems); }
    if (updates.processedItems != null) { fields.push('processed_items = ?'); values.push(updates.processedItems); }
    if (updates.added != null) { fields.push('added = ?'); values.push(updates.added); }
    if (updates.updated != null) { fields.push('updated = ?'); values.push(updates.updated); }
    if (updates.duplicates != null) { fields.push('duplicates = ?'); values.push(updates.duplicates); }
    if (updates.errors != null) { fields.push('errors = ?'); values.push(updates.errors); }
    if ('errorLog' in updates) { fields.push('error_log = ?'); values.push(updates.errorLog ?? null); }
    if ('currentStage' in updates) { fields.push('current_stage = ?'); values.push(updates.currentStage ?? null); }
    if (updates.startedAt != null) { fields.push('started_at = ?'); values.push(updates.startedAt); }
    if (updates.completedAt != null) { fields.push('completed_at = ?'); values.push(updates.completedAt); }

    if (fields.length === 0) return;
    values.push(jobId);
    db.prepare(`UPDATE import_jobs SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  },

  // ─── INPX cache ─────────────────────────────────────────────────────────

  _inpxCacheFKFixed: false,

  /** Ensure inpx_inp_cache FK points to sources, not inpx_sources */
  _ensureInpxCacheFK(): void {
    if (this._inpxCacheFKFixed) return;
    const db = getDb();
    const fks = db.prepare(`PRAGMA foreign_key_list(inpx_inp_cache)`).all() as any[];
    if (!fks.some((fk: any) => fk.table === 'inpx_sources')) {
      this._inpxCacheFKFixed = true;
      return;
    }

    const foreignKeys = db.pragma('foreign_keys', { simple: true }) as number;
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE inpx_inp_cache_v2 (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            source_id        INTEGER NOT NULL,
            inp_filename     TEXT NOT NULL,
            content_hash     TEXT NOT NULL,
            book_count       INTEGER DEFAULT 0,
            last_imported_at TEXT,
            UNIQUE(source_id, inp_filename),
            FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
          )
        `);
        db.exec(`
          INSERT OR IGNORE INTO inpx_inp_cache_v2 (id, source_id, inp_filename, content_hash, book_count, last_imported_at)
          SELECT id, source_id, inp_filename, content_hash, book_count, last_imported_at
          FROM inpx_inp_cache
        `);
        db.exec(`DROP TABLE inpx_inp_cache`);
        db.exec(`ALTER TABLE inpx_inp_cache_v2 RENAME TO inpx_inp_cache`);
        db.exec(`CREATE INDEX IF NOT EXISTS idx_inpx_inp_cache_source_id ON inpx_inp_cache(source_id)`);
      })();
      this._inpxCacheFKFixed = true;
    } finally {
      if (foreignKeys) db.pragma('foreign_keys = ON');
    }
  },

  getInpxCache(sourceId: number): { inpFilename: string; contentHash: string }[] {
    const db = getDb();
    return db.prepare(`
      SELECT inp_filename as inpFilename, content_hash as contentHash FROM inpx_inp_cache WHERE source_id = ?
    `).all(sourceId) as any[];
  },

  upsertInpxCache(sourceId: number, inpFilename: string, contentHash: string, bookCount: number): void {
    this._ensureInpxCacheFK();
    const db = getDb();
    db.prepare(`
      INSERT INTO inpx_inp_cache (source_id, inp_filename, content_hash, book_count, last_imported_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(source_id, inp_filename)
      DO UPDATE SET content_hash = excluded.content_hash, book_count = excluded.book_count, last_imported_at = excluded.last_imported_at
    `).run(sourceId, inpFilename, contentHash, bookCount);
  },
};
