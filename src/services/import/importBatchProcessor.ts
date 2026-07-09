import type { Source } from '@/types/library';
import type { ImportedBook } from '../importers/types';
import { EnumCache } from './enumCache';
import { FastDedup } from './fastDedup';
import { LibraryRouter } from './libraryRouter';
import { DupLogger } from './dupLogger';
import type { CoverMd5Store } from './coverMd5Store';
import { SourceLinkWriter } from './sourceLinkWriter';
import { bulkInsertJunction, createStatements } from './importStatements';
import { normalizeImportedGenres } from './genreNormalizer';
import { BookImportWriter, type JunctionBuffers } from './bookImportWriter';
import { CategoryCache } from './categoryCache';
import {
  coverFilenameFromBook,
  isRussianBook,
  normalizeImportedBookMetadata,
} from './bookImportUtils';

export interface ImportBatchResult {
  added: number;
  updated: number;
  duplicates: number;
  skippedLang: number;
  errors: number;
  errorLog: string[];
}

export interface ImportBatchProcessorParams {
  db: any;
  source: Source;
  books: ImportedBook[];
  stmts: ReturnType<typeof createStatements>;
  enumCache: EnumCache;
  dedup: FastDedup;
  dupLogger: DupLogger;
  libraryRouter: LibraryRouter;
  categoryCache: CategoryCache;
  coverMd5Store: CoverMd5Store | null;
  sourceLinkWriter: SourceLinkWriter;
  ftsBuffer: { id: number; title: string; author: string; series: string }[];
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

export async function processImportBatch(params: ImportBatchProcessorParams): Promise<ImportBatchResult> {
  const {
    db,
    source,
    books,
    stmts,
    enumCache,
    dedup,
    dupLogger,
    libraryRouter,
    categoryCache,
    coverMd5Store,
    sourceLinkWriter,
    ftsBuffer,
  } = params;

  let added = 0;
  let updated = 0;
  let duplicates = 0;
  let skippedLang = 0;
  let errors = 0;
  const errorLog: string[] = [];

  const nowSec = Math.floor(Date.now() / 1000);

  let tDedup = 0, tNorm = 0, tInsertBook = 0, tInsertFile = 0;
  let tSourceLink = 0, tEnumLookup = 0, tDupMerge = 0;
  let tJunction = 0, tTransaction = 0;
  let totalAuthorLinks = 0, totalGenreLinks = 0, totalTagLinks = 0;
  const bookWriter = new BookImportWriter(db, source, stmts, enumCache, libraryRouter, categoryCache);

  const SUB_BATCH = 5000;
  for (let si = 0; si < books.length; si += SUB_BATCH) {
    const subBooks = books.slice(si, si + SUB_BATCH);

    const authorBuf: number[] = [];
    const genreBuf: number[] = [];
    const tagBuf: number[] = [];
    const buffers: JunctionBuffers = { authorBuf, genreBuf, tagBuf };

    const txT0 = performance.now();
    db.transaction(() => {
      for (const book of subBooks) {
        try {
          normalizeImportedBookMetadata(book);

          if (!isRussianBook(book)) {
            skippedLang++;
            continue;
          }

          const coverFilename = coverFilenameFromBook(book);
          if (coverMd5Store && coverFilename) {
            const coverMd5 = coverMd5Store.getOrCompute(coverFilename);
            if (coverMd5) {
              book.sourceMetadata = {
                ...(book.sourceMetadata || {}),
                coverFilename,
                coverMd5,
              };
            }
          }

          let _t = performance.now();
          const match = dedup.check(book, source.id);
          tDedup += performance.now() - _t;

          if (match) {
            duplicates++;
            dupLogger.log(book, match);
            const matchId = match.bookId;

            _t = performance.now();
            bookWriter.attachDuplicateFile(book, matchId);
            tInsertFile += performance.now() - _t;

            _t = performance.now();
            try {
              sourceLinkWriter.insert(matchId, source, book);
            } catch { /* source link already exists */ }
            tSourceLink += performance.now() - _t;

            _t = performance.now();
            bookWriter.mergeDuplicateMetadata(book, match);
            tDupMerge += performance.now() - _t;

            dedup.register(book, source.id, matchId);
            updated++;
            continue;
          }

          const genreToFb2Code = new Map<string, string>();
          if (book.genreFb2Codes && book.genres) {
            for (let i = 0; i < book.genres.length && i < book.genreFb2Codes.length; i++) {
              genreToFb2Code.set(book.genres[i], book.genreFb2Codes[i]);
            }
          }

          _t = performance.now();
          const norm = normalizeImportedGenres(source.type, book);
          tNorm += performance.now() - _t;

          _t = performance.now();
          const inserted = bookWriter.insertBook(book, norm, nowSec);
          tInsertBook += performance.now() - _t;

          added++;

          _t = performance.now();
          bookWriter.bufferJunctions(inserted.bookId, book, norm, genreToFb2Code, buffers);
          tEnumLookup += performance.now() - _t;

          _t = performance.now();
          bookWriter.insertPrimaryFile(inserted.bookId, book);
          tInsertFile += performance.now() - _t;

          bookWriter.appendFts(inserted.bookId, book, inserted.primaryAuthor, ftsBuffer);

          _t = performance.now();
          sourceLinkWriter.insert(inserted.bookId, source, book);
          tSourceLink += performance.now() - _t;

          dedup.register(book, source.id, inserted.bookId);
        } catch (e: any) {
          errors++;
          if (errorLog.length < 100) {
            errorLog.push(`Error importing "${book.title}": ${e.message}`);
          }
        }
      }

      const jT0 = performance.now();
      totalAuthorLinks += authorBuf.length / 3;
      totalGenreLinks += genreBuf.length / 2;
      totalTagLinks += tagBuf.length / 2;
      bulkInsertJunction(db, 'book_authors', '(book_id, author_id, position)', authorBuf, 3);
      bulkInsertJunction(db, 'book_genres', '(book_id, genre_id)', genreBuf, 2);
      bulkInsertJunction(db, 'book_tags', '(book_id, tag_id)', tagBuf, 2);
      tJunction += performance.now() - jT0;
    })();
    tTransaction += performance.now() - txT0;

    if (si + SUB_BATCH < books.length) {
      await yieldToEventLoop();
    }
  }

  const total = tDedup + tNorm + tInsertBook + tInsertFile + tSourceLink + tEnumLookup + tDupMerge + tJunction;
  const pct = (v: number) => total > 0 ? Math.round(v / total * 100) : 0;
  console.log(
    `  [Profile] ${books.length} books, ${added} new, ${duplicates} dup | TX ${Math.round(tTransaction)}ms\n` +
    `    dedup:${Math.round(tDedup)}ms(${pct(tDedup)}%) norm:${Math.round(tNorm)}ms(${pct(tNorm)}%) ` +
    `insertBook:${Math.round(tInsertBook)}ms(${pct(tInsertBook)}%) insertFile:${Math.round(tInsertFile)}ms(${pct(tInsertFile)}%)\n` +
    `    sourceLink:${Math.round(tSourceLink)}ms(${pct(tSourceLink)}%) enum:${Math.round(tEnumLookup)}ms(${pct(tEnumLookup)}%) ` +
    `dupMerge:${Math.round(tDupMerge)}ms(${pct(tDupMerge)}%) junction:${Math.round(tJunction)}ms(${pct(tJunction)}%)\n` +
    `    authorLinks:${totalAuthorLinks} genreLinks:${totalGenreLinks} tagLinks:${totalTagLinks}`
  );

  return { added, updated, duplicates, skippedLang, errors, errorLog };
}
