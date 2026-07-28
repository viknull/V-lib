import { naturalSortKey, normalizeYo } from '@/libs/database';
import {
  evaluateStoredMetadataQuality,
  type StoredMetadataQualityRow,
} from '@/services/metadata/metadataQuality';
import type { Source } from '@/types/library';
import type { ImportedBook } from '../importers/types';
import { isUsefulDescription } from '../importers/metadataNormalize';
import { titleQuality } from '../extractors/filenameParser';
import type { DupMatch } from './fastDedup';
import { normText } from './fastDedup';
import type { createStatements } from './importStatements';
import { EnumCache } from './enumCache';
import { CategoryCache } from './categoryCache';
import { LibraryRouter } from './libraryRouter';
import { normalizeImportedGenres, type NormalizedGenres } from './genreNormalizer';
import {
  calcDataQuality,
  FORMAT_PRIMARY_PRIORITY,
  sanitizeYear,
  shouldMergeDuplicateMetadata,
  shouldMoveMergedBookLibrary,
} from './bookImportUtils';
import { canonicalIsbnKey } from '../metadata/metadataNormalizer';
import {
  ensurePeriodicalDetection,
  isAutomaticPeriodical,
  periodicalSeriesIndex,
  periodicalSeriesName,
} from '@/services/periodicals/periodicalDetector';
import { PeriodicalIssueStore } from '@/services/periodicals/periodicalIssueStore';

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

interface DuplicateMergeState extends StoredMetadataQualityRow {
  rating_count: number | null;
  rating_source_id: number | null;
  rating_is_manual: number;
  rating_origin: string | null;
  rating_source_key: string | null;
  data_quality: number;
  library_id: number | null;
}

export interface DuplicateMergeResult {
  libraryIds: number[];
  metadataChanged: boolean;
  fastPath: boolean;
}

export class BookImportWriter {
  private readonly periodicalIssueStore: PeriodicalIssueStore;

  constructor(
    private readonly db: any,
    private readonly source: Source,
    private readonly stmts: ImportStatements,
    private readonly enumCache: EnumCache,
    private readonly libraryRouter: LibraryRouter,
    private readonly categoryCache: CategoryCache,
  ) {
    this.periodicalIssueStore = new PeriodicalIssueStore(db);
  }

  recordPeriodicalIssue(bookId: number, book: ImportedBook): void {
    const detection = ensurePeriodicalDetection(book);
    this.periodicalIssueStore.record(bookId, detection);
    if (isAutomaticPeriodical(detection)) this.linkPeriodicalSeries(bookId, detection);
  }

  attachDuplicateFile(book: ImportedBook, matchId: number): void {
    try {
      const newFmtPriority = FORMAT_PRIMARY_PRIORITY[book.format.toUpperCase()] ?? 99;
      const existingPrimary = this.stmts.findPrimaryFileFormat.get(matchId) as {
        format: string;
      } | undefined;
      const existingPriority = existingPrimary
        ? (FORMAT_PRIMARY_PRIORITY[existingPrimary.format.toUpperCase()] ?? 99)
        : 99;
      const shouldBePrimary = newFmtPriority < existingPriority;
      if (shouldBePrimary) {
        this.stmts.clearPrimaryFiles.run(matchId);
      }
      const inserted = this.stmts.insertFile.run(
        matchId, this.source.id, book.format.toLowerCase(),
        book.filePath, book.fileSize || null, book.md5 || null,
        book.sourceMetadata?.fileMtime || null,
        shouldBePrimary ? 1 : 0,
      );
      if ((shouldBePrimary && inserted.changes > 0) || (!shouldBePrimary && existingPrimary)) {
        return;
      }
      this.assignBestPrimaryFile(matchId);
    } catch {
      try { this.assignBestPrimaryFile(matchId); } catch {}
    }
  }

  mergeDuplicateMetadata(book: ImportedBook, match: DupMatch): DuplicateMergeResult {
    const matchId = match.bookId;
    const titlesMatch = book.title && match.title
      && normText(book.title) === normText(match.title);

    if (shouldMergeDuplicateMetadata(match.reason, !!titlesMatch)) {
      if (this.source.type === 'inpx' && match.reason === 'inpx_lib_id') {
        return this.mergeExactInpxDuplicate(book, match);
      }

      const currentLibraryId = this.getBookLibraryId(matchId);
      const languageId = book.language ? this.enumCache.languageId(book.language) : null;
      const publisherId = book.publisher ? this.enumCache.publisherId(book.publisher) : null;
      const quality = calcDataQuality(book, languageId, publisherId, !!book.series);

      const primaryAuthor = book.authors?.[0] || '';
      const shouldUpgradeTitle = book.title && this.shouldUpgradeTitle(book.title, match.title);
      this.clearBadExistingDescriptionForMerge(
        matchId,
        book.description,
        match.title,
        book.authors,
      );

      if (shouldUpgradeTitle) {
        this.stmts.mergeBookUpgrade.run({
          title: book.title,
          title_sort: naturalSortKey(book.title),
          // Title and authors are independent candidates. A better title must
          // not replace an already curated author list.
          author: null,
          author_sort: null,
          year: sanitizeYear(book.year),
          description: book.description || null,
          cover_path: book.coverPath || null,
          isbn: book.isbn || null,
          isbn_key: canonicalIsbnKey(book.isbn) || null,
          rating: book.rating ?? null,
          rating_count: book.ratingCount ?? null,
          rating_source_id: book.rating != null ? this.source.id : null,
          rating_origin: book.rating != null ? this.source.type : null,
          rating_source_key: this.ratingSourceKey(book),
          pages: book.pages || null,
          publisher_id: publisherId,
          language_id: languageId,
          data_quality: quality,
          id: matchId,
        });
      } else {
        this.stmts.mergeBook.run({
          description: book.description || null,
          cover_path: book.coverPath || null,
          isbn: book.isbn || null,
          isbn_key: canonicalIsbnKey(book.isbn) || null,
          rating: book.rating ?? null,
          rating_count: book.ratingCount ?? null,
          rating_source_id: book.rating != null ? this.source.id : null,
          rating_origin: book.rating != null ? this.source.type : null,
          rating_source_key: this.ratingSourceKey(book),
          pages: book.pages || null,
          year: sanitizeYear(book.year),
          publisher_id: publisherId,
          language_id: languageId,
          data_quality: quality,
          id: matchId,
        });
      }
      this.mergeAuthors(matchId, primaryAuthor, book.authors || []);

      if (book.series) {
        this.stmts.insertSeriesLink.run(
          matchId, this.enumCache.seriesId(book.series), book.seriesIndex ?? null, 1
        );
      }

      const mergeNorm = normalizeImportedGenres(this.source.type, book);
      this.mergeTrustedCatalogRelations(matchId, mergeNorm);
      const targetLibraryId = this.mergeLibraryAndCategory(
        matchId,
        book,
        mergeNorm,
        currentLibraryId,
      );
      this.recalculateStoredBookDataQuality(matchId);
      this.refreshFtsIdentity(matchId);
      return {
        libraryIds: [...new Set([currentLibraryId, targetLibraryId])],
        metadataChanged: true,
        fastPath: false,
      };
    } else {
      return {
        libraryIds: [],
        metadataChanged: false,
        fastPath: false,
      };
    }
  }

  private mergeExactInpxDuplicate(book: ImportedBook, match: DupMatch): DuplicateMergeResult {
    const matchId = match.bookId;
    const state = this.stmts.selectStoredMetadataQuality.get(matchId) as
      DuplicateMergeState | undefined;
    if (!state) {
      const fallbackLibraryId = this.libraryRouter.getDefaultLibraryId();
      return { libraryIds: [fallbackLibraryId], metadataChanged: false, fastPath: true };
    }

    const currentLibraryId = state.library_id || this.libraryRouter.getDefaultLibraryId();
    const languageId = book.language ? this.enumCache.languageId(book.language) : null;
    const publisherId = book.publisher ? this.enumCache.publisherId(book.publisher) : null;
    const incomingYear = sanitizeYear(book.year);
    const incomingQuality = calcDataQuality(book, languageId, publisherId, !!book.series);
    const shouldUpgradeTitle = Boolean(
      book.title && this.shouldUpgradeTitle(book.title, state.title),
    );
    const shouldReplaceBadDescription = Boolean(
      book.description
      && state.description
      && !isUsefulDescription(state.description, state.title, book.authors),
    );
    const ratingSync = this.stmts.syncExactInpxRating.run({
      id: matchId,
      source_id: this.source.id,
      rating: book.rating ?? null,
      rating_source_key: this.ratingSourceKey(book),
    });
    const scalarCouldImprove = Boolean(
      shouldUpgradeTitle
      || (book.description && (!state.description || shouldReplaceBadDescription))
      || (book.coverPath && !state.cover_path)
      || (book.isbn && !state.isbn)
      || (book.pages && !state.pages)
      || (incomingYear != null && state.year == null)
      || (publisherId != null && state.publisher_id == null)
      || (languageId != null && state.language_id == null)
      || incomingQuality > (state.data_quality ?? 0)
    );

    let metadataChanged = ratingSync.changes > 0;
    let identityChanged = false;
    if (shouldReplaceBadDescription) {
      this.stmts.clearBookDescription.run(matchId);
    }
    if (scalarCouldImprove) {
      const params = {
        description: book.description || null,
        cover_path: book.coverPath || null,
        isbn: book.isbn || null,
        isbn_key: canonicalIsbnKey(book.isbn) || null,
        rating: null,
        rating_count: null,
        rating_source_id: null,
        rating_origin: null,
        rating_source_key: null,
        pages: book.pages || null,
        year: incomingYear,
        publisher_id: publisherId,
        language_id: languageId,
        data_quality: incomingQuality,
        id: matchId,
      };
      if (shouldUpgradeTitle) {
        this.stmts.mergeBookUpgrade.run({
          ...params,
          title: book.title,
          title_sort: naturalSortKey(book.title),
          author: null,
          author_sort: null,
        });
        identityChanged = true;
      } else {
        this.stmts.mergeBook.run(params);
      }
      metadataChanged = true;
    }

    const existingAuthors = this.stmts.selectBookAuthors.all(matchId) as {
      name: string;
      position: number;
    }[];
    const authorsChanged = this.mergeAuthors(
      matchId,
      book.authors?.[0] || '',
      book.authors || [],
      existingAuthors,
    );
    metadataChanged ||= authorsChanged;
    identityChanged ||= authorsChanged;

    if (book.series) {
      const seriesKey = normText(book.series);
      const existingSeries = this.stmts.selectBookSeriesNames.all(matchId) as { name: string }[];
      if (!existingSeries.some((row) => normText(row.name) === seriesKey)) {
        const inserted = this.stmts.insertSeriesLink.run(
          matchId,
          this.enumCache.seriesId(book.series),
          book.seriesIndex ?? null,
          1,
        );
        if (inserted.changes > 0) {
          metadataChanged = true;
          identityChanged = true;
        }
      }
    }

    const mergeNorm = normalizeImportedGenres(this.source.type, book);
    const targetLibraryId = this.mergeLibraryAndCategory(
      matchId,
      book,
      mergeNorm,
      currentLibraryId,
    );
    if (metadataChanged && !scalarCouldImprove) {
      this.stmts.touchBookUpdatedAt.run(matchId);
    }
    if (metadataChanged) this.recalculateStoredBookDataQuality(matchId);
    if (identityChanged) this.refreshFtsIdentity(matchId);

    const libraryChanged = targetLibraryId !== currentLibraryId;
    return {
      libraryIds: metadataChanged || libraryChanged
        ? [...new Set([currentLibraryId, targetLibraryId])]
        : [],
      metadataChanged,
      fastPath: true,
    };
  }

  insertBook(book: ImportedBook, norm: NormalizedGenres, nowSec: number): InsertedBookInfo {
    const languageId = book.language ? this.enumCache.languageId(book.language) : null;
    const publisherId = book.publisher ? this.enumCache.publisherId(book.publisher) : null;
    const primaryAuthor = book.authors[0] || null;
    const periodicalDetection = ensurePeriodicalDetection(book);
    const quality = calcDataQuality(book, languageId, publisherId, !!book.series);
    const libraryId = this.libraryRouter.resolve(
      norm.genreGroups, norm.genres, norm.tags, norm.genreToGroup,
      { title: book.title, series: book.series, filePath: book.filePath, periodicalDetection },
    );

    const result = this.stmts.insertBook.run(
      book.title,
      primaryAuthor,
      naturalSortKey(book.title),
      naturalSortKey(primaryAuthor),
      sanitizeYear(book.year),
      book.description || null,
      book.isbn || null,
      canonicalIsbnKey(book.isbn) || null,
      languageId,
      publisherId,
      book.pages || null,
      book.rating ?? null,
      book.ratingCount ?? null,
      book.rating != null ? this.source.id : null,
      0,
      book.rating != null ? this.source.type : null,
      this.ratingSourceKey(book),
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
    if (isAutomaticPeriodical(periodicalDetection)) {
      const categoryId = this.categoryCache.resolveExistingSlug(periodicalDetection.topic, libraryId);
      if (categoryId) this.stmts.insertCategoryLink.run(bookId, categoryId);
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
      book.sourceMetadata?.fileMtime || null,
      1,
    );
  }

  appendFts(
    bookId: number,
    book: ImportedBook,
    ftsBuffer: { id: number; title: string; author: string; series: string }[],
  ): void {
    ftsBuffer.push({
      id: bookId,
      title: normalizeYo(book.title),
      author: normalizeYo(book.authors.join(' ')),
      series: normalizeYo(book.series || ''),
    });
  }

  private shouldUpgradeTitle(incomingTitle: string, existingTitle: string): boolean {
    return titleQuality(incomingTitle) > titleQuality(existingTitle) + 5;
  }

  private mergeAuthors(
    bookId: number,
    incomingPrimary: string,
    authors: string[],
    knownExisting?: { name: string; position: number }[],
  ): boolean {
    if (authors.length === 0) return false;

    const existing = knownExisting ?? this.stmts.selectBookAuthors.all(bookId) as {
      name: string;
      position: number;
    }[];
    const existingKeys = new Set(existing.map(row => normText(row.name)).filter(Boolean));
    let nextPosition = existing.reduce((max, row) => Math.max(max, row.position), -1) + 1;
    let changed = false;

    for (const author of authors) {
      const key = normText(author);
      if (!key || existingKeys.has(key)) continue;
      const inserted = this.stmts.insertAuthorLink.run(
        bookId,
        this.enumCache.authorId(author),
        nextPosition++,
      );
      changed ||= inserted.changes > 0;
      existingKeys.add(key);
    }

    const displayAuthor = existing[0]?.name || incomingPrimary || authors[0];
    if (displayAuthor) {
      const filled = this.stmts.fillBlankBookAuthor.run(
        displayAuthor,
        naturalSortKey(displayAuthor),
        bookId,
      );
      changed ||= filled.changes > 0;
    }
    return changed;
  }

  private refreshFtsIdentity(bookId: number): void {
    const identity = this.stmts.selectBookFtsIdentity.get(bookId) as {
      title: string;
      author_text: string;
      series_text: string;
    } | undefined;
    if (!identity) return;
    this.stmts.upsertBookFtsIdentity.run(
      bookId,
      normalizeYo(identity.title),
      normalizeYo(identity.author_text),
      normalizeYo(identity.series_text),
    );
  }

  private linkPeriodicalSeries(bookId: number, detection: NonNullable<ReturnType<typeof ensurePeriodicalDetection>>): void {
    const seriesId = this.enumCache.seriesId(periodicalSeriesName(detection));
    const existing = this.stmts.selectBookSeriesLink.get(bookId, seriesId) as { position: number } | undefined;
    if (!existing) this.stmts.shiftBookSeriesPositions.run(bookId);
    this.stmts.upsertPeriodicalSeriesLink.run(bookId, seriesId, periodicalSeriesIndex(detection));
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

  private mergeLibraryAndCategory(
    bookId: number,
    book: ImportedBook,
    mergeNorm: NormalizedGenres,
    currentLibraryId: number,
  ): number {
    const periodicalDetection = ensurePeriodicalDetection(book);
    const incomingLibraryId = this.libraryRouter.resolve(
      mergeNorm.genreGroups,
      mergeNorm.genres,
      mergeNorm.tags,
      mergeNorm.genreToGroup,
      { title: book.title, series: book.series, filePath: book.filePath, periodicalDetection },
    );
    const targetLibraryId = shouldMoveMergedBookLibrary({
      sourceType: this.source.type,
      currentLibraryId,
      incomingLibraryId,
      normalizedGenres: mergeNorm,
      router: this.libraryRouter,
    }) ? incomingLibraryId : currentLibraryId;

    if (targetLibraryId !== currentLibraryId) {
      this.assignBookLibrary(bookId, targetLibraryId);
    }

    const dupFolderPath = book.sourceMetadata?.folderPath as string | undefined;
    if (dupFolderPath && targetLibraryId) {
      const categoryId = this.categoryCache.resolve(dupFolderPath, targetLibraryId);
      if (categoryId) {
        this.stmts.insertCategoryLink.run(bookId, categoryId);
      }
    }
    if (isAutomaticPeriodical(periodicalDetection)) {
      const categoryId = this.categoryCache.resolveExistingSlug(periodicalDetection.topic, targetLibraryId);
      if (categoryId) this.stmts.insertCategoryLink.run(bookId, categoryId);
    }
    return targetLibraryId;
  }

  private getBookLibraryId(bookId: number): number {
    const row = this.stmts.selectBookLibrary.get(bookId) as {
      library_id: number | null;
    } | undefined;
    return row?.library_id || this.libraryRouter.getDefaultLibraryId();
  }

  private ratingSourceKey(book: ImportedBook): string | null {
    if (this.source.type !== 'inpx' || book.sourceMetadata?.libId == null) return null;
    return JSON.stringify([
      String(book.sourceMetadata.folder ?? ''),
      String(book.sourceMetadata.libId),
    ]);
  }

  private assignBookLibrary(bookId: number, libraryId: number): void {
    this.stmts.updateBookLibrary.run(libraryId, bookId);
    this.stmts.insertMembership.run(bookId, libraryId);
  }

  private assignBestPrimaryFile(bookId: number): void {
    if (this.stmts.findPrimaryFileFormat.get(bookId)) return;
    const files = this.stmts.selectBookFiles.all(bookId) as Array<{
      id: number;
      format: string;
    }>;
    if (files.length === 0) return;
    files.sort((left, right) =>
      (FORMAT_PRIMARY_PRIORITY[left.format.toUpperCase()] ?? 99) -
      (FORMAT_PRIMARY_PRIORITY[right.format.toUpperCase()] ?? 99) ||
      left.id - right.id
    );
    this.stmts.setPrimaryFile.run(files[0].id, bookId);
  }

  private clearBadExistingDescriptionForMerge(
    bookId: number,
    incoming: string | undefined,
    title?: string,
    authors: string[] = [],
  ): void {
    if (!incoming) return;
    const row = this.stmts.selectBookDescription.get(bookId) as {
      description: string | null;
    } | undefined;
    if (row?.description && !isUsefulDescription(row.description, title, authors)) {
      this.stmts.clearBookDescription.run(bookId);
    }
  }

  private recalculateStoredBookDataQuality(bookId: number): void {
    const row = this.stmts.selectStoredMetadataQuality.get(bookId) as
      StoredMetadataQualityRow | undefined;
    if (!row) return;
    const authors = (this.stmts.selectBookAuthors.all(bookId) as Array<{ name: string }>)
      .map((item) => item.name);
    const quality = evaluateStoredMetadataQuality(row, authors).score;
    this.stmts.updateStoredMetadataQuality.run(quality, bookId);
  }
}
