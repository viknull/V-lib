import { getDb } from '@/libs/database';
import type { ImportJob } from '@/types/library';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { bookService } from '../bookService';
import { getImporter } from '../importers';
import type { ImportedBook, ScanOptions } from '../importers/types';
import { sourceService } from '../sourceService';
import { cleanupCatalogDbImport } from './catalogDbCleanup';
import { CategoryCache } from './categoryCache';
import { getCoverMd5Store } from './coverMd5Store';
import { DupLogger } from './dupLogger';
import { EnumCache } from './enumCache';
import { FastDedup } from './fastDedup';
import { processImportBatch } from './importBatchProcessor';
import { buildImportFtsIndex, type ImportFtsRow } from './importFtsIndexWriter';
import { dropImportIndexes, recreateImportIndexes } from './importIndexManager';
import { createStatements } from './importStatements';
import { LibraryRouter } from './libraryRouter';
import { SourceLinkWriter } from './sourceLinkWriter';

const BATCH_SIZE = 5000;
const PROGRESS_INTERVAL_MS = 1000;
const LOG_INTERVAL_MS = 10000;

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

function fmtElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export class ImportJobRunner {
  async run(
    sourceId: number,
    options?: ScanOptions & { jobId?: number },
  ): Promise<ImportJob> {
    const source = sourceService.findById(sourceId);
    if (!source) throw new Error(`Source not found: ${sourceId}`);

    const importer = getImporter(source.type);
    const db = getDb();

    const job = options?.jobId
      ? sourceService.getJob(options.jobId)!
      : sourceService.createJob(sourceId);
    const jobId = job.id;

    const checkCancel = db.prepare(
      `SELECT status FROM import_jobs WHERE id = ?`
    );
    const isCancelled = () => {
      const row = checkCancel.get(jobId) as { status: string } | undefined;
      return row?.status !== 'running';
    };

    sourceService.updateSyncStatus(sourceId, 'syncing');
    sourceService.updateJob(jobId, {
      status: 'running',
      startedAt: Math.floor(Date.now() / 1000),
    });

    const t0 = Date.now();
    const logStage = (msg: string) => console.log(`[Import ${sourceId}] ${fmtElapsed(Date.now() - t0)} — ${msg}`);
    const setStage = (msg: string) => sourceService.updateJob(jobId, { currentStage: msg || null });

    const prevCacheSize = (db.pragma('cache_size') as any[])[0]?.cache_size;
    const prevSynchronous = (db.pragma('synchronous') as any[])[0]?.synchronous;
    db.pragma('foreign_keys = OFF');
    db.pragma('cache_size = -200000');
    db.pragma('synchronous = OFF');
    db.pragma('temp_store = MEMORY');
    db.pragma('mmap_size = 1073741824');
    db.pragma('wal_autocheckpoint = 0');

    setStage('Подготовка...');
    logStage('preloading EnumCache...');
    const enumCache = new EnumCache(db);
    logStage('preloading FastDedup...');
    const dedup = new FastDedup(db);
    const coverMd5Store = getCoverMd5Store(source);
    if (coverMd5Store) {
      logStage('preloading cover MD5 cache...');
      dedup.preloadCoverMd5FromSource(db, source, coverMd5Store);
    }
    logStage('preparing statements...');
    const stmts = createStatements(db);
    const sourceLinkWriter = new SourceLinkWriter(stmts);
    const libraryRouter = new LibraryRouter(db);
    const categoryCache = new CategoryCache(db);

    dropImportIndexes(db, logStage);
    logStage('caches ready, connecting to source...');

    const dataDir = join(process.cwd(), 'data');
    mkdirSync(dataDir, { recursive: true });
    const logPath = join(dataDir, `duplicates-source${sourceId}-${Date.now()}.log`);
    const dupLogger = new DupLogger(logPath);

    let added = 0;
    let updated = 0;
    let duplicates = 0;
    let skippedLang = 0;
    let errors = 0;
    let processed = 0;
    let totalItems = 0;
    const errorLog: string[] = [];
    let lastProgressUpdate = Date.now();
    let lastLogTime = Date.now();
    let batchCount = 0;

    const ftsBuffer: ImportFtsRow[] = [];

    const scanOptions: ScanOptions = {
      ...options,
      onProgress: (_processed, total) => {
        if (total > 0 && totalItems === 0) {
          totalItems = total;
          sourceService.updateJob(jobId, { totalItems: total });
        }
      },
      onStage: (msg) => setStage(msg),
    };

    try {
      const batch: ImportedBook[] = [];

      logStage('scanning source...');
      for await (const book of importer.scan(sourceId, source.config, scanOptions)) {
        batch.push(book);
        processed++;

        if (batch.length < BATCH_SIZE) {
          const now = Date.now();
          if (now - lastProgressUpdate >= PROGRESS_INTERVAL_MS) {
            sourceService.updateJob(jobId, {
              processedItems: processed,
              totalItems: totalItems || undefined,
            });
            lastProgressUpdate = now;
          }
        }

        if (batch.length >= BATCH_SIZE) {
          batchCount++;
          const batchT0 = Date.now();
          const result = await processImportBatch({
            db,
            source,
            books: batch,
            stmts,
            enumCache,
            dedup,
            dupLogger,
            libraryRouter,
            categoryCache,
            coverMd5Store,
            sourceLinkWriter,
            ftsBuffer,
          });
          added += result.added;
          updated += result.updated;
          duplicates += result.duplicates;
          skippedLang += result.skippedLang;
          errors += result.errors;
          if (result.errorLog.length > 0) errorLog.push(...result.errorLog);
          batch.length = 0;

          const now = Date.now();
          if (now - lastProgressUpdate >= PROGRESS_INTERVAL_MS) {
            sourceService.updateJob(jobId, {
              processedItems: processed,
              totalItems: totalItems || undefined,
              added, updated, duplicates, errors,
            });
            lastProgressUpdate = now;
          }

          if (now - lastLogTime >= LOG_INTERVAL_MS) {
            const elapsed = now - t0;
            const speed = Math.round(processed / (elapsed / 1000));
            const pct = totalItems > 0 ? ` (${Math.round(processed / totalItems * 100)}%)` : '';
            const batchMs = now - batchT0;
            const langNote = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} non-ru` : '';
            logStage(
              `batch #${batchCount}: ${processed.toLocaleString()}${pct} processed, ` +
              `+${added.toLocaleString()} new, ${duplicates.toLocaleString()} dup${langNote}, ` +
              `${errors} err | ${speed} кн/с | batch ${batchMs}ms`
            );
            lastLogTime = now;
          }

          if (isCancelled()) {
            logStage('CANCELLED by user');
            break;
          }

          await yieldToEventLoop();
        }
      }

      const cancelled = isCancelled();

      if (batch.length > 0 && !cancelled) {
        batchCount++;
        const result = await processImportBatch({
          db,
          source,
          books: batch,
          stmts,
          enumCache,
          dedup,
          dupLogger,
          libraryRouter,
          categoryCache,
          coverMd5Store,
          sourceLinkWriter,
          ftsBuffer,
        });
        added += result.added;
        updated += result.updated;
        duplicates += result.duplicates;
        skippedLang += result.skippedLang;
        errors += result.errors;
        if (result.errorLog.length > 0) errorLog.push(...result.errorLog);
      }

      const langSummary = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} non-ru skipped` : '';
      logStage(
        `scan ${cancelled ? 'stopped' : 'complete'}: ${processed.toLocaleString()} processed in ${batchCount} batches, ` +
        `+${added.toLocaleString()} new, ${duplicates.toLocaleString()} dup${langSummary}, ${errors} err`
      );

      await buildImportFtsIndex({ db, ftsBuffer, setStage, logStage });

      setStage('Перестройка индексов...');
      logStage('rebuilding indexes...');
      recreateImportIndexes(db, logStage);

      db.pragma('wal_checkpoint(TRUNCATE)');
      db.pragma('foreign_keys = ON');
      db.pragma(`synchronous = ${prevSynchronous}`);
      db.pragma(`cache_size = ${prevCacheSize}`);
      db.pragma('ANALYZE');

      if (source.type === 'catalog_db' && !cancelled) {
        cleanupCatalogDbImport({
          db,
          sourceId,
          booksPath: (source.config as any).books_path as string,
          setStage,
          logStage,
        });
      }

      setStage('Завершение...');
      logStage('finalizing...');

      const dupCount = dupLogger.finish();
      const logNote = dupCount > 0 ? `\nЛог дубликатов: ${logPath}` : '';
      const cancelNote = cancelled ? '\nИмпорт остановлен пользователем' : '';

      const finalStatus = cancelled ? 'cancelled' : 'completed';

      sourceService.updateJob(jobId, {
        status: finalStatus,
        processedItems: processed,
        totalItems: cancelled ? totalItems || processed : processed,
        added, updated, duplicates, errors,
        errorLog: ((errorLog.length > 0 ? errorLog.join('\n') : '') + logNote + cancelNote) || null,
        completedAt: Math.floor(Date.now() / 1000),
      });

      sourceService.updateSyncStatus(sourceId, cancelled ? 'active' : 'active', added);
      const finalLang = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} non-ru` : '';
      logStage(`${cancelled ? 'CANCELLED' : 'DONE'} — ${added.toLocaleString()} added, ${duplicates.toLocaleString()} dup${finalLang}, ${errors} err, total ${fmtElapsed(Date.now() - t0)}`);

      if (added > 0) {
        logStage('recomputing library filter cache...');
        try { bookService.recomputeFilterCache(); } catch (e: any) {
          logStage(`filter cache recompute failed: ${e.message}`);
        }
      }

    } catch (e: any) {
      logStage(`FAILED — ${e.message}`);
      try { recreateImportIndexes(db, logStage); } catch {}
      try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
      db.pragma('foreign_keys = ON');
      db.pragma(`synchronous = ${prevSynchronous}`);
      db.pragma(`cache_size = ${prevCacheSize}`);
      dupLogger.finish();
      sourceService.updateJob(jobId, {
        status: 'failed',
        processedItems: processed,
        added, updated, duplicates, errors,
        errorLog: `Fatal: ${e.message}\n${errorLog.join('\n')}`,
        completedAt: Math.floor(Date.now() / 1000),
      });

      sourceService.updateSyncStatus(sourceId, 'error', undefined, e.message);
    }

    return sourceService.getJob(jobId)!;
  }
}
