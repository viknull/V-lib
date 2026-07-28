import type { Source } from '@/types/library';
import type { ImportedBook } from '../importers/types';
import {
  cleanBookAuthors,
  normalizeIsbn,
  normalizeLanguageCode,
  normalizePageCount,
  normalizePublicationYear,
} from '../metadata/metadataNormalizer';

export interface SourceLinkStatements {
  insertSourceFilesystem: any;
  upsertSourceFilesystemGroup: any;
  upsertFileIdentity: any;
  upsertFileMetadata: any;
  insertSourceInpx: any;
  insertSourceInpxRecord: any;
  insertSourceFlib: any;
  insertSourceLibgen: any;
  insertSourceCatalog: any;
}

export interface SourceLinkOptions {
  /** How this source record was attached to an existing book card. */
  matchMethod?: string | null;
  matchScore?: number | null;
}

export class SourceLinkWriter {
  constructor(private readonly stmts: SourceLinkStatements) {}

  insert(bookId: number, source: Source, book: ImportedBook, options: SourceLinkOptions = {}): void {
    const meta = book.sourceMetadata || {};
    const physical = meta.physicalFileIdentity as { storageKey?: unknown; relativePathKey?: unknown } | undefined;
    if (typeof physical?.storageKey === 'string' && typeof physical.relativePathKey === 'string') {
      this.stmts.upsertFileIdentity.run(
        source.id,
        book.filePath,
        physical.storageKey,
        physical.relativePathKey,
        bookId,
      );
    }
    const observation = meta.metadataObservation as Record<string, unknown> | undefined;
    if (observation) {
      const observedAuthors = cleanObservationAuthors(observation.observedAuthors);
      const observedYear = normalizePublicationYear(observation.observedYear);
      const observedIsbn = normalizeIsbn(asString(observation.isbn));
      const observedLanguage = normalizeLanguageCode(asString(observation.language));
      const observedPages = normalizePageCount(observation.pages);
      this.stmts.upsertFileMetadata.run(
        source.id,
        book.filePath,
        bookId,
        observation.extractor || 'filename',
        observation.observedTitle || null,
        observation.resolvedTitle || book.title || null,
        observedAuthors.length > 0 ? JSON.stringify(observedAuthors) : null,
        observedYear ?? null,
        asString(observation.technicalDate) ?? null,
        observedIsbn ?? null,
        observedLanguage ?? null,
        observation.publisher || null,
        observation.description || null,
        observation.series || null,
        observedPages ?? null,
        JSON.stringify(observation.fieldProvenance || {}),
      );
    }
    switch (source.type) {
      case 'filesystem':
        this.stmts.insertSourceFilesystem.run(
          bookId, source.id, meta.coverFilename || null,
        );
        if (typeof meta.filesystemWorkKey === 'string' && meta.filesystemWorkKey) {
          this.stmts.upsertSourceFilesystemGroup.run(
            source.id,
            meta.filesystemWorkKey,
            bookId,
            book.filePath,
          );
        }
        break;
      case 'inpx':
        if (meta.libId) {
          this.stmts.insertSourceInpx.run(
            bookId, source.id, meta.libId, meta.folder || null,
            meta.filename || null, meta.insideNo || null, meta.rate || null,
            meta.recordHash || null,
          );
          this.stmts.insertSourceInpxRecord.run(
            bookId, source.id, String(meta.libId), meta.folder || '',
            meta.filename || String(meta.libId), meta.extension || book.format || 'fb2',
            meta.insideNo ?? null, meta.rate ?? null, meta.recordHash || null,
          );
        }
        break;
      case 'flib':
        if (meta.flibId) {
          this.stmts.insertSourceFlib.run(
            bookId, source.id, meta.flibId,
            meta.avgRate || null, meta.rateCount || null,
            meta.hasAnnotation ? 1 : 0,
          );
        }
        break;
      case 'libgen':
        if (meta.libgenId) {
          this.stmts.insertSourceLibgen.run(
            bookId, source.id, meta.libgenId, meta.libgenMd5 || null,
            meta.topicId || null, meta.dpi || null,
            meta.color ? 1 : 0, meta.searchable ? 1 : 0,
          );
        }
        break;
      case 'catalog_db':
        if (meta.catalogId) {
          this.stmts.insertSourceCatalog.run(
            bookId, source.id, meta.catalogId,
            options.matchScore ?? meta.matchScore ?? null,
            options.matchMethod ?? meta.matchMethod ?? 'catalog_row',
            meta.coverFilename || null,
          );
        }
        break;
    }
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Source observations are diagnostic data, but must not preserve fake authors
 * such as an extractor's literal `[]`, numeric counters or broken encoding. */
function cleanObservationAuthors(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return cleanBookAuthors(value.filter((item): item is string => typeof item === 'string'));
}
