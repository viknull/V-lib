import type { Source } from '@/types/library';
import type { ImportedBook } from '../importers/types';

export interface SourceLinkStatements {
  insertSourceFilesystem: any;
  insertSourceInpx: any;
  insertSourceFlib: any;
  insertSourceLibgen: any;
  insertSourceCatalog: any;
}

export class SourceLinkWriter {
  constructor(private readonly stmts: SourceLinkStatements) {}

  insert(bookId: number, source: Source, book: ImportedBook): void {
    const meta = book.sourceMetadata || {};
    switch (source.type) {
      case 'filesystem':
        this.stmts.insertSourceFilesystem.run(
          bookId, source.id, meta.coverFilename || null,
        );
        break;
      case 'inpx':
        if (meta.libId) {
          this.stmts.insertSourceInpx.run(
            bookId, source.id, meta.libId, meta.folder || null,
            meta.filename || null, meta.insideNo || null, meta.rate || null,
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
            meta.matchScore || null, meta.matchMethod || null,
            meta.coverFilename || null,
          );
        }
        break;
    }
  }
}
