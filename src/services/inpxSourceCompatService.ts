import { getDb } from '@/libs/database';
import { invalidateFiltersCache } from './bookService';
import { sourceService } from './sourceService';
import type { InpxSourceConfig, Source } from '@/types/library';

export interface LegacyInpxSource {
  id: number;
  libraryId: number;
  name: string;
  inpxFile: string;
  archivesPath: string;
  fileHash: string | null;
  totalBooks: number;
  collectionInfo: string | null;
  versionInfo: string | null;
  lastImportedAt: string | null;
  createdAt: string;
}

function isInpxSource(source: Source | undefined): source is Source & { config: InpxSourceConfig } {
  return source?.type === 'inpx';
}

function legacyLibraryId(source: Source & { config: InpxSourceConfig }): number | null {
  return typeof source.config.library_id === 'number' ? source.config.library_id : null;
}

function formatUnixTime(value: number | null): string | null {
  return value ? new Date(value * 1000).toISOString() : null;
}

function mapSource(source: Source & { config: InpxSourceConfig }): LegacyInpxSource {
  return {
    id: source.id,
    libraryId: source.config.library_id ?? 0,
    name: source.name,
    inpxFile: source.config.inpx_file,
    archivesPath: source.config.archives_path,
    fileHash: null,
    totalBooks: source.totalBooks,
    collectionInfo: null,
    versionInfo: null,
    lastImportedAt: formatUnixTime(source.lastSyncAt),
    createdAt: formatUnixTime(source.createdAt) ?? new Date(0).toISOString(),
  };
}

function assertTableExists(db: any, table: string): boolean {
  return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table);
}

export const inpxSourceCompatService = {
  findCanonicalById(sourceId: number, libraryId?: number): (Source & { config: InpxSourceConfig }) | undefined {
    const source = sourceService.findById(sourceId);
    if (!isInpxSource(source)) return undefined;
    if (libraryId != null && legacyLibraryId(source) !== libraryId) return undefined;
    return source;
  },

  getSourceById(sourceId: number, libraryId?: number): LegacyInpxSource | undefined {
    const source = this.findCanonicalById(sourceId, libraryId);
    return source ? mapSource(source) : undefined;
  },

  getSourcesByLibrary(libraryId: number): LegacyInpxSource[] {
    return this.findCanonicalByLibrary(libraryId).map(mapSource);
  },

  findCanonicalByLibrary(libraryId: number): (Source & { config: InpxSourceConfig })[] {
    return sourceService
      .findAll('inpx')
      .filter(isInpxSource)
      .filter((source) => legacyLibraryId(source) === libraryId);
  },

  createSource(libraryId: number, name: string, inpxFile: string, archivesPath: string): LegacyInpxSource {
    const result = sourceService.create('inpx', name, {
      inpx_file: inpxFile,
      archives_path: archivesPath,
      library_id: libraryId,
    });

    if (result.errors?.length) {
      throw new Error(result.errors.join('; '));
    }
    if (!result.source || !isInpxSource(result.source)) {
      throw new Error('Failed to create INPX source');
    }

    return mapSource(result.source);
  },

  deleteSource(sourceId: number): { removed: number } {
    const db = getDb();
    const source = this.findCanonicalById(sourceId);
    if (!source) return { removed: 0 };

    const count = db.prepare(
      `SELECT COUNT(DISTINCT book_id) as c FROM book_files WHERE source_id = ?`
    ).get(sourceId) as { c: number };

    const exclusiveBooks = `
      SELECT bf.book_id
      FROM book_files bf
      WHERE bf.source_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM book_files other
          WHERE other.book_id = bf.book_id AND other.source_id != ?
        )
    `;

    db.transaction(() => {
      if (assertTableExists(db, 'books_fts')) {
        db.prepare(`DELETE FROM books_fts WHERE rowid IN (${exclusiveBooks})`)
          .run(sourceId, sourceId);
      }
      db.prepare(`DELETE FROM books WHERE id IN (${exclusiveBooks})`)
        .run(sourceId, sourceId);
      db.prepare(`DELETE FROM sources WHERE id = ?`).run(sourceId);
    })();

    invalidateFiltersCache();
    return { removed: count.c };
  },
};
