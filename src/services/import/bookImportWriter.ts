import { naturalSortKey, normalizeYo } from '@/libs/database';
import type { Source } from '@/types/library';
import type { ImportedBook } from '../importers/types';
import { titleQuality } from '../extractors/filenameParser';
import type { DupMatch } from './fastDedup';
import { normText } from './fastDedup';
import type { createStatements } from './importStatements';
import { EnumCache } from './enumCache';
import { CategoryCache } from './categoryCache';
import { LibraryRouter } from './libraryRouter';
import { normalizeImportedGenres, type NormalizedGenres } from './genreNormalizer';
import {
  assignBestPrimaryFile,
  calcDataQuality,
  clearBadExistingDescriptionForMerge,
  ensureSingleBookLibrary,
  FORMAT_PRIMARY_PRIORITY,
  replaceBookLibrary,
  sanitizeYear,
  shouldMergeDuplicateMetadata,
  shouldMoveMergedBookLibrary,
} from './bookImportUtils';

type ImportStatements = ReturnType<typeof createStatements>;

export interface JunctionBuffers {
  authorBuf: number[];
  genreBuf: number[];
  tagBuf: number[];
}

export interface InsertedBookInfo {
  bookId: number;
  primaryAuthor: string | null;
  libraryId: number;
}

export class BookImportWriter {
  constructor(
    private readonly db: any,
    private readonly source: Source,
    private readonly stmts: ImportStatements,
    private readonly enumCache: EnumCache,
    private readonly libraryRouter: LibraryRouter,
    private readonly categoryCache: CategoryCache,
  ) {}

  attachDuplicateFile(book: ImportedBook, matchId: number): void {
    try {
      const newFmtPriority = FORMAT_PRIMARY_PRIORITY[book.format.toUpperCase()] ?? 99;
      const existingPrimary = this.db.prepare(
        `SELECT format FROM book_files WHERE book_id = ? AND is_primary = 1 LIMIT 1`
      ).get(matchId) as { format: string } | undefined;
      const existingPriority = existingPrimary
        ? (FORMAT_PRIMARY_PRIORITY[existingPrimary.format.toUpperCase()] ?? 99)
        : 99;
      const shouldBePrimary = newFmtPriority < existingPriority;
      if (shouldBePrimary) {
        this.db.prepare(`UPDATE book_files SET is_primary = 0 WHERE book_id = ?`).run(matchId);
      }
      this.stmts.insertFile.run(
        matchId, this.source.id, book.format.toLowerCase(),
        book.filePath, book.fileSize || null, book.md5 || null,
        shouldBePrimary ? 1 : 0,
      );
      assignBestPrimaryFile(this.db, matchId);
    } catch {
      try { assignBestPrimaryFile(this.db, matchId); } catch {}
    }
  }

  mergeDuplicateMetadata(book: ImportedBook, match: DupMatch): void {
    const matchId = match.bookId;
    const titlesMatch = book.title && match.title
      && normText(book.title) === normText(match.title);

    if (shouldMergeDuplicateMetadata(match.reason, !!titlesMatch)) {
      const languageId = book.language ? this.enumCache.languageId(book.language) : null;
      const publisherId = book.publisher ? this.enumCache.publisherId(book.publisher) : null;
      const quality = calcDataQuality(book, languageId, publisherId, !!book.series);

      const primaryAuthor = book.authors?.[0] || '';
      const shouldUpgradeTitle = book.title && this.shouldUpgradeTitle(book.title, match.title);
      clearBadExistingDescriptionForMerge(this.db, matchId, book.description, match.title, book.authors);

      if (shouldUpgradeTitle) {
        this.stmts.mergeBookUpgrade.run({
          title: book.title,
          title_sort: naturalSortKey(book.title),
          author: primaryAuthor || null,
          author_sort: primaryAuthor ? naturalSortKey(primaryAuthor) : null,
          year: sanitizeYear(book.year),
          description: book.description || null,
          cover_path: book.coverPath || null,
          isbn: book.isbn || null,
          rating: book.rating || null,
          rating_count: book.ratingCount || null,
          pages: book.pages || null,
          publisher_id: publisherId,
          language_id: languageId,
          data_quality: quality,
          id: matchId,
        });
        this.replaceAuthors(matchId, book.authors || []);
      } else {
        this.stmts.mergeBook.run({
          description: book.description || null,
          cover_path: book.coverPath || null,
          isbn: book.isbn || null,
          rating: book.rating || null,
          rating_count: book.ratingCount || null,
          pages: book.pages || null,
          year: sanitizeYear(book.year),
          publisher_id: publisherId,
          language_id: languageId,
          data_quality: quality,
          id: matchId,
        });
        this.fillMissingAuthors(matchId, primaryAuthor, book.authors || [], match.title);
      }

      if (book.series) {
        this.stmts.insertSeriesLink.run(
          matchId, this.enumCache.seriesId(book.series), book.seriesIndex ?? null, 1
        );
      }

      const mergeNorm = normalizeImportedGenres(this.source.type, book);
      this.mergeTrustedCatalogRelations(matchId, mergeNorm);
      this.mergeLibraryAndCategory(matchId, book, mergeNorm);
    } else {
      const currentLib = this.db.prepare('SELECT library_id FROM books WHERE id = ?')
        .get(matchId) as { library_id: number | null } | undefined;
      ensureSingleBookLibrary(
        this.db,
        matchId,
        currentLib?.library_id || this.libraryRouter.getDefaultLibraryId(),
      );
    }
  }

  insertBook(book: ImportedBook, norm: NormalizedGenres, nowSec: number): InsertedBookInfo {
    const languageId = book.language ? this.enumCache.languageId(book.language) : null;
    const publisherId = book.publisher ? this.enumCache.publisherId(book.publisher) : null;
    const primaryAuthor = book.authors[0] || null;
    const quality = calcDataQuality(book, languageId, publisherId, !!book.series);
    const libraryId = this.libraryRouter.resolve(
      norm.genreGroups, norm.genres, norm.tags, norm.genreToGroup,
      { title: book.title, series: book.series, filePath: book.filePath },
    );

    const result = this.stmts.insertBook.run(
      book.title,
      primaryAuthor,
      naturalSortKey(book.title),
      naturalSortKey(primaryAuthor),
      sanitizeYear(book.year),
      book.description || null,
      book.isbn || null,
      languageId,
      publisherId,
      book.pages || null,
      book.rating || null,
      book.ratingCount || null,
      null,
      book.coverPath || null,
      quality,
      this.source.id,
      nowSec,
      book.subjects ? JSON.stringify(book.subjects) : null,
      libraryId,
    );

    const bookId = result.lastInsertRowid as number;
    this.stmts.insertMembership.run(bookId, libraryId);
    if (book.series) {
      this.stmts.insertSeriesLink.run(
        bookId, this.enumCache.seriesId(book.series), book.seriesIndex ?? null, 1
      );
    }

    const folderPath = book.sourceMetadata?.folderPath as string | undefined;
    if (folderPath) {
      const categoryId = this.categoryCache.resolve(folderPath, libraryId);
      if (categoryId) {
        this.stmts.insertCategoryLink.run(bookId, categoryId);
      }
    }

    return { bookId, primaryAuthor, libraryId };
  }

  bufferJunctions(
    bookId: number,
    book: ImportedBook,
    norm: NormalizedGenres,
    genreToFb2Code: Map<string, string>,
    buffers: JunctionBuffers,
  ): void {
    for (let i = 0; i < book.authors.length; i++) {
      if (!book.authors[i]) continue;
      buffers.authorBuf.push(bookId, this.enumCache.authorId(book.authors[i]), i);
    }
    if (norm.genres.length > 0) {
      for (const genre of norm.genres) {
        if (!genre) continue;
        buffers.genreBuf.push(bookId, this.enumCache.genreId(
          genre,
          norm.genreToGroup.get(genre),
          genreToFb2Code.get(genre),
        ));
      }
    }
    if (norm.tags.length > 0) {
      for (const tag of norm.tags) {
        if (!tag) continue;
        buffers.tagBuf.push(bookId, this.enumCache.tagId(tag));
      }
    }
  }

  insertPrimaryFile(bookId: number, book: ImportedBook): void {
    this.stmts.insertFile.run(
      bookId, this.source.id, book.format.toLowerCase(),
      book.filePath, book.fileSize || null, book.md5 || null,
      1,
    );
  }

  appendFts(
    bookId: number,
    book: ImportedBook,
    primaryAuthor: string | null,
    ftsBuffer: { id: number; title: string; author: string; series: string }[],
  ): void {
    ftsBuffer.push({
      id: bookId,
      title: normalizeYo(book.title),
      author: normalizeYo(primaryAuthor || ''),
      series: normalizeYo(book.series || ''),
    });
  }

  private shouldUpgradeTitle(incomingTitle: string, existingTitle: string): boolean {
    return titleQuality(incomingTitle) > titleQuality(existingTitle) + 5;
  }

  private replaceAuthors(bookId: number, authors: string[]): void {
    if (authors.length === 0) return;
    this.db.prepare('DELETE FROM book_authors WHERE book_id = ?').run(bookId);
    for (let ai = 0; ai < authors.length; ai++) {
      const authorId = this.enumCache.authorId(authors[ai]);
      this.stmts.insertAuthorLink.run(bookId, authorId, ai + 1);
    }
  }

  private fillMissingAuthors(bookId: number, primaryAuthor: string, authors: string[], matchTitle: string): void {
    if ((!matchTitle || !this.db.prepare('SELECT 1 FROM book_authors WHERE book_id = ? LIMIT 1').get(bookId))
        && authors.length > 0) {
      for (let ai = 0; ai < authors.length; ai++) {
        const authorId = this.enumCache.authorId(authors[ai]);
        try { this.stmts.insertAuthorLink.run(bookId, authorId, ai + 1); } catch { /* already exists */ }
      }
      this.db.prepare('UPDATE books SET author = ?, author_sort = ? WHERE id = ? AND (author IS NULL OR author = \'\')').run(
        primaryAuthor || null,
        primaryAuthor ? naturalSortKey(primaryAuthor) : null,
        bookId
      );
    }
  }

  private mergeTrustedCatalogRelations(bookId: number, mergeNorm: NormalizedGenres): void {
    if (this.source.type !== 'catalog_db') return;
    for (const genre of mergeNorm.genres) {
      if (!genre) continue;
      this.stmts.insertGenreLink.run(bookId, this.enumCache.genreId(
        genre,
        mergeNorm.genreToGroup.get(genre),
        undefined,
      ));
    }
    for (const tag of mergeNorm.tags) {
      if (!tag) continue;
      this.stmts.insertTagLink.run(bookId, this.enumCache.tagId(tag));
    }
  }

  private mergeLibraryAndCategory(bookId: number, book: ImportedBook, mergeNorm: NormalizedGenres): void {
    const currentLib = this.db.prepare('SELECT library_id FROM books WHERE id = ?')
      .get(bookId) as { library_id: number | null } | undefined;
    const incomingLibraryId = this.libraryRouter.resolve(
      mergeNorm.genreGroups,
      mergeNorm.genres,
      mergeNorm.tags,
      mergeNorm.genreToGroup,
      { title: book.title, series: book.series, filePath: book.filePath },
    );
    const targetLibraryId = shouldMoveMergedBookLibrary({
      sourceType: this.source.type,
      currentLibraryId: currentLib?.library_id,
      incomingLibraryId,
      normalizedGenres: mergeNorm,
      router: this.libraryRouter,
    }) ? incomingLibraryId : (currentLib?.library_id || this.libraryRouter.getDefaultLibraryId());

    replaceBookLibrary(this.db, bookId, targetLibraryId);

    const dupFolderPath = book.sourceMetadata?.folderPath as string | undefined;
    if (dupFolderPath && targetLibraryId) {
      const categoryId = this.categoryCache.resolve(dupFolderPath, targetLibraryId);
      if (categoryId) {
        this.stmts.insertCategoryLink.run(bookId, categoryId);
      }
    }
  }
}
