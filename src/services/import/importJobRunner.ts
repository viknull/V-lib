import { getDb } from '@/libs/database';
import { checkpointDatabase, optimizeDatabase } from '@/libs/databaseMaintenance';
import type { ImportJob } from '@/types/library';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { bookService } from '../bookService';
import { getImporter } from '../importers';
import type {
  ImportScanPlan,
  ImportedBook,
  InpxEntryCheckpoint,
  ScanOptions,
} from '../importers/types';
import { sourceService } from '../sourceService';
import { cleanupCatalogDbImport } from './catalogDbCleanup';
import { CategoryCache } from './categoryCache';
import { DupLogger } from './dupLogger';
import { EnumCache } from './enumCache';
import { FastDedup } from './fastDedup';
import { processImportBatch } from './importBatchProcessor';
import { flushImportFtsIndex, type ImportFtsRow } from './importFtsIndexWriter';
import { dropImportIndexes, recreateImportIndexes } from './importIndexManager';
import { createStatements } from './importStatements';
import { LibraryRouter } from './libraryRouter';
import { SourceLinkWriter } from './sourceLinkWriter';
import { importInpxSidecars } from '../inpx/sidecarImportService';
import { getDataDir } from '@/utils/fileUtils';
import {
  hasCatalogWriteLease,
  heartbeatCatalogWriteLease,
  releaseCatalogWriteLease,
} from './catalogWriteLock';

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

    const db = getDb();

    const job = options?.jobId
      ? sourceService.getJob(options.jobId)!
      : sourceService.createJob(sourceId);
    const jobId = job.id;

    if (!hasCatalogWriteLease(db, jobId)) {
      throw new Error(`Import job ${jobId} does not hold the catalog write lease`);
    }

    // Cancellation may win the race between worker startup and this method.
    // Claiming the job conditionally prevents a cancelled pending job from
    // being resurrected as running.
    const claimed = db.prepare(`
      UPDATE import_jobs
      SET status = 'running', started_at = unixepoch()
      WHERE id = ? AND status = 'pending'
    `).run(jobId).changes > 0;
    if (!claimed) {
      const current = sourceService.getJob(jobId);
      if (current?.status === 'cancelling') {
        sourceService.updateJob(jobId, {
          status: 'cancelled',
          completedAt: Math.floor(Date.now() / 1000),
          currentStage: 'Остановлено',
        });
      }
      releaseCatalogWriteLease(db, jobId);
      return sourceService.getJob(jobId) ?? job;
    }

    const importer = getImporter(source.type);

    const checkCancel = db.prepare(
      `SELECT status FROM import_jobs WHERE id = ?`
    );
    const isCancelled = () => {
      const row = checkCancel.get(jobId) as { status: string } | undefined;
      return row?.status !== 'running';
    };

    const t0 = Date.now();
    const logStage = (msg: string) => console.log(`[Import ${sourceId}] ${fmtElapsed(Date.now() - t0)} — ${msg}`);
    const touchLease = () => heartbeatCatalogWriteLease(db, jobId);
    const setStage = (msg: string) => {
      sourceService.updateJob(jobId, { currentStage: msg || null });
      touchLease();
    };
    const hasScopedOptions = Boolean(
      options?.limit || options?.languages?.length || options?.formats?.length,
    );
    const runOptionalSidecars = async () => {
      if (source.type !== 'inpx' || hasScopedOptions) return null;
      const sidecars = await importInpxSidecars(db, source, {
        onStage: setStage,
        log: logStage,
        shouldCancel: isCancelled,
      });
      if (sidecars.changedShards > 0) {
        logStage(
          `sidecars: ${sidecars.changedShards} shards, ${sidecars.ratings} ratings, `
          + `${sidecars.reviews} reviews, ${sidecars.compilations} compilations, `
          + `${sidecars.authorProfiles} author profiles, ${sidecars.authorAssets} author assets`,
        );
      }
      return sidecars;
    };

    const finalizeLegacyInpxRatings = (): number => {
      if (
        source.type !== 'inpx'
        || !scanPlan
        || (scanPlan as ImportScanPlan & { cacheEnabled?: boolean }).cacheEnabled !== true
      ) return 0;

      // A cache-enabled successful pass proves every current .inp entry is on
      // the new pipeline. Any remaining legacy value therefore belongs to a
      // removed record or to a current record whose LIBRATE is empty/zero.
      // Scoped imports deliberately have cacheEnabled=false and cannot clear
      // ratings for entries they did not visit.
      const cleared = db.prepare(`
        UPDATE books
        SET rating = NULL,
            rating_count = NULL,
            rating_source_id = NULL,
            rating_origin = NULL,
            rating_source_key = NULL,
            updated_at = unixepoch()
        WHERE rating_origin = 'inpx-legacy'
          AND rating_is_manual = 0
          AND rating_source_id = ?
      `).run(sourceId).changes;
      if (cleared > 0) logStage(`cleared ${cleared.toLocaleString()} obsolete legacy INPX ratings`);
      return cleared;
    };

    const prevCacheSize = db.pragma('cache_size', { simple: true }) as number;
    const prevSynchronous = db.pragma('synchronous', { simple: true }) as number;
    const prevForeignKeys = db.pragma('foreign_keys', { simple: true }) as number;
    const prevTempStore = db.pragma('temp_store', { simple: true }) as number;
    const prevMmapSize = db.pragma('mmap_size', { simple: true }) as number;
    const prevWalAutocheckpoint = db.pragma('wal_autocheckpoint', { simple: true }) as number;
    let indexesDropped = false;
    let dupLogger: DupLogger | undefined;
    let dedup: FastDedup | undefined;
    let scanPlan: ImportScanPlan | undefined;
    let bulkMode = true;

    // This outer guard deliberately covers preparation as well as scanning.
    // Previously an exception in cache preload could leave PRAGMAs or indexes
    // modified without ever reaching the inner import error handler.
    try {
      setStage('Проверка источника...');
      const validation = await importer.validate(source.config);
      if (!validation.valid) {
        throw new Error(validation.errors.join('; ') || 'Источник не прошёл проверку');
      }
      for (const warning of validation.warnings) logStage(`source warning: ${warning}`);

      if (importer.prepareScan) {
        scanPlan = await importer.prepareScan(sourceId, source.config, {
          ...options,
          onStage: (message) => setStage(message),
          onProgress: undefined,
          onCheckpoint: undefined,
        });
        bulkMode = scanPlan.mode === 'bulk';
        if (scanPlan.totalItems) {
          sourceService.updateJob(jobId, { totalItems: scanPlan.totalItems });
        }
        if (scanPlan.summary) {
          setStage(scanPlan.summary);
          logStage(scanPlan.summary);
        }

        if (scanPlan.preflightCheckpoints?.length) {
          db.transaction(() => {
            for (const checkpoint of scanPlan!.preflightCheckpoints!) {
              if (checkpoint.type === 'inpx-entry') {
                sourceService.upsertInpxCache(sourceId, {
                  ...checkpoint,
                  lastJobId: jobId,
                });
              }
            }
          })();
          logStage(
            `saved ${scanPlan.preflightCheckpoints.length.toLocaleString()} preflight checkpoints`,
          );
        }

        if (scanPlan.isEmpty) {
          const sidecars = await runOptionalSidecars();
          finalizeLegacyInpxRatings();
          const totalBooks = sourceService.countLinkedBooks(sourceId);
          const sidecarNote = sidecars?.warnings.length
            ? sidecars.warnings.join('\n')
            : null;
          const changed = (sidecars?.changedShards ?? 0) > 0;
          sourceService.updateJob(jobId, {
            status: 'completed',
            totalItems: 0,
            processedItems: 0,
          added: 0,
          removed: 0,
          updated: 0,
            duplicates: 0,
            errors: 0,
            errorLog: sidecarNote,
            currentStage: changed ? 'Дополнительные данные обновлены' : 'Изменений нет',
            completedAt: Math.floor(Date.now() / 1000),
          });
          sourceService.updateSyncStatus(sourceId, 'active', totalBooks);
          logStage(`DONE — no source changes, ${totalBooks.toLocaleString()} linked books`);
          return sourceService.getJob(jobId)!;
        }
      }

      db.pragma('cache_size = -200000');
      db.pragma('temp_store = MEMORY');
      db.pragma('mmap_size = 1073741824');
      if (bulkMode) {
        db.pragma('foreign_keys = OFF');
        db.pragma('synchronous = OFF');
        db.pragma('wal_autocheckpoint = 0');
      }

      setStage('Подготовка импорта…');
      logStage('preloading EnumCache...');
      const enumCache = new EnumCache(db);
      logStage('preloading FastDedup...');
      // INPX has strong persistent source identities. Rebuilding normalized
      // temporary tables for the whole million-row catalog before a forced
      // pipeline replay costs minutes while providing no benefit for the
      // overwhelmingly exact source matches. Indexed lookup also handles new
      // aliases through the author/title sort index retained below.
      const indexedDedup = !bulkMode || source.type === 'inpx';
      dedup = new FastDedup(db, { strategy: indexedDedup ? 'indexed' : 'auto' });
      logStage('preparing statements...');
      const stmts = createStatements(db);
      const sourceLinkWriter = new SourceLinkWriter(stmts);
      const libraryRouter = new LibraryRouter(db);
      const categoryCache = new CategoryCache(db);

      if (bulkMode) {
        dropImportIndexes(
          db,
          logStage,
          indexedDedup ? new Set(['idx_books_authorsort']) : new Set(),
        );
        indexesDropped = true;
      } else {
        logStage('delta mode: keeping catalog indexes online');
      }
      logStage('caches ready, connecting to source...');

      const dataDir = getDataDir();
      mkdirSync(dataDir, { recursive: true });
      const logPath = join(dataDir, `duplicates-source${sourceId}-${Date.now()}.log`);
      dupLogger = new DupLogger(logPath);

      let added = 0;
      let removed = 0;
      let updated = 0;
      let duplicates = 0;
      let skippedLang = 0;
      let errors = 0;
      let processed = 0;
      let totalItems = scanPlan?.totalItems ?? 0;
      let reportedProgress: number | null = null;
      const currentProgress = () =>
        reportedProgress === null ? processed : Math.max(processed, reportedProgress);
      const errorLog: string[] = [];
      let lastProgressUpdate = Date.now();
      let lastLogTime = Date.now();
      let batchCount = 0;
      let checkpointBlockedByErrors = false;
      let checkpointWarningLogged = false;
      const affectedLibraryIds = new Set<number>();
      const ftsBuffer: ImportFtsRow[] = [];
      const batch: ImportedBook[] = [];
      const pendingInpxCheckpoints: InpxEntryCheckpoint[] = [];

      const updateProgress = (force = false) => {
        const now = Date.now();
        if (!force && now - lastProgressUpdate < PROGRESS_INTERVAL_MS) return;
        const progress = currentProgress();
        sourceService.updateJob(jobId, {
          processedItems: progress,
          totalItems: totalItems || undefined,
          added, updated, duplicates, errors,
        });
        touchLease();
        lastProgressUpdate = now;
      };

      const flushBatch = async () => {
        if (batch.length === 0 && pendingInpxCheckpoints.length === 0) return;
        const books = batch.splice(0, batch.length);
        const batchT0 = Date.now();
        if (books.length > 0) {
          batchCount++;
          const result = await processImportBatch({
            db,
            source,
            books,
            stmts,
            enumCache,
            dedup: dedup!,
            dupLogger: dupLogger!,
            libraryRouter,
            categoryCache,
            sourceLinkWriter,
            ftsBuffer,
            languages: options?.languages,
          });
          added += result.added;
          updated += result.updated;
          duplicates += result.duplicates;
          skippedLang += result.skippedLang;
          errors += result.errors;
          if (result.errors > 0) checkpointBlockedByErrors = true;
          for (const libraryId of result.affectedLibraryIds) affectedLibraryIds.add(libraryId);
          if (result.errorLog.length > 0) errorLog.push(...result.errorLog);
          await flushImportFtsIndex({ db, ftsBuffer });
        }

        if (pendingInpxCheckpoints.length > 0) {
          const checkpoints = pendingInpxCheckpoints.splice(0, pendingInpxCheckpoints.length);
          if (!checkpointBlockedByErrors) {
            db.transaction(() => {
              for (const checkpoint of checkpoints) {
                sourceService.upsertInpxCache(sourceId, {
                  ...checkpoint,
                  lastJobId: jobId,
                });
              }
            })();
          } else if (!checkpointWarningLogged) {
            errorLog.push(
              `INPX checkpoints not advanced after database write errors; `
              + `${checkpoints.length} completed entries will be retried`,
            );
            checkpointWarningLogged = true;
          }
          touchLease();
        }
        updateProgress();

        const now = Date.now();
        if (books.length > 0 && now - lastLogTime >= LOG_INTERVAL_MS) {
          const elapsed = now - t0;
          const speed = Math.round(processed / Math.max(elapsed / 1000, 0.001));
          const progress = currentProgress();
          const pct = totalItems > 0 ? ` (${Math.min(100, Math.round(progress / totalItems * 100))}%)` : '';
          const langNote = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} outside language filter` : '';
          logStage(
            `batch #${batchCount}: ${progress.toLocaleString()} checked${pct}, `
            + `+${added.toLocaleString()} new, ${duplicates.toLocaleString()} dup${langNote}, `
            + `${errors} err | ${speed} кн/с | batch ${now - batchT0}ms`,
          );
          lastLogTime = now;
        }
      };

      const scanOptions: ScanOptions = {
        ...options,
        onProgress: (sourceProcessed, total) => {
          reportedProgress = sourceProcessed;
          if (total > 0 && total !== totalItems) {
            totalItems = total;
            sourceService.updateJob(jobId, { totalItems: total });
          }
          // updateProgress also heartbeats the write lease, but is throttled to
          // one write per interval. A per-book heartbeat previously generated
          // hundreds of thousands of redundant SQLite UPDATEs during INPX.
          updateProgress();
        },
        onStage: (msg) => setStage(msg),
        onCheckpoint: async (checkpoint) => {
          if (isCancelled()) return;
          if (checkpoint.type === 'inpx-entry') {
            pendingInpxCheckpoints.push(checkpoint);
          }
          touchLease();
        },
      };

      try {
        logStage('scanning source...');
        setStage('Импорт файлов: извлечение метаданных…');
        for await (const book of importer.scan(sourceId, source.config, scanOptions, scanPlan)) {
          batch.push(book);
          processed++;
          updateProgress();

          if (batch.length >= BATCH_SIZE) {
            await flushBatch();
            if (isCancelled()) {
              logStage('CANCELLED by user');
              break;
            }
            await yieldToEventLoop();
          }
        }

        const cancelled = isCancelled();
        if (!cancelled) await flushBatch();

      const langSummary = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} outside language filter` : '';
      logStage(
        `scan ${cancelled ? 'stopped' : 'complete'}: ${processed.toLocaleString()} processed in ${batchCount} batches, ` +
        `+${added.toLocaleString()} new, ${duplicates.toLocaleString()} dup${langSummary}, ${errors} err`
      );

      // Every completed import batch flushes FTS immediately. Retain this
      // final call for safety if a future path appends rows outside the batch
      // processor.
      await flushImportFtsIndex({ db, ftsBuffer });

      if (indexesDropped) {
        setStage('Перестройка индексов...');
        logStage('rebuilding indexes...');
        recreateImportIndexes(db, logStage);
        indexesDropped = false;

        // Index recreation invalidates planner stats. SQLite 3.46+ performs a
        // bounded ANALYZE for missing/stale entries without a full index scan.
        optimizeDatabase(db, { allTables: true });
      }
      // PASSIVE never waits for readers. WAL file retention is bounded by
      // journal_size_limit; explicit TRUNCATE is reserved for offline upkeep.
      checkpointDatabase(db, 'PASSIVE');

      if (source.type === 'catalog_db' && !cancelled) {
        const cleanup = cleanupCatalogDbImport({
          db,
          sourceId,
          booksPath: (source.config as any).books_path as string,
          setStage,
          logStage,
        });
        removed = cleanup.removedBooks;
      }

      if (!cancelled) {
        const sidecars = await runOptionalSidecars();
        if (sidecars?.warnings.length) errorLog.push(...sidecars.warnings);
        if (errors === 0) finalizeLegacyInpxRatings();
      }

      setStage('Завершение...');
      logStage('finalizing...');

      const dupCount = dupLogger?.finish() ?? 0;
      const logNote = dupCount > 0 ? `\nЛог дубликатов: ${logPath}` : '';
      const cancelNote = cancelled ? '\nИмпорт остановлен пользователем' : '';

      const finalStatus = cancelled ? 'cancelled' : 'completed';
      const finalProcessed = currentProgress();
      // A completed scoped import may deliberately stop after its limit even
      // though the scan initially reported the full source population. Its
      // terminal total must describe the finished work, while a cancellation
      // keeps the original denominator to show how far it got.
      const finalTotal = cancelled ? totalItems || finalProcessed : finalProcessed;

      sourceService.updateJob(jobId, {
        status: finalStatus,
        processedItems: finalProcessed,
        totalItems: finalTotal,
        added, removed, updated, duplicates, errors,
        errorLog: ((errorLog.length > 0 ? errorLog.join('\n') : '') + logNote + cancelNote) || null,
        completedAt: Math.floor(Date.now() / 1000),
      });

      const linkedBooks = sourceService.countLinkedBooks(sourceId);
      sourceService.updateSyncStatus(sourceId, 'active', linkedBooks);
      const finalLang = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} outside language filter` : '';
      const netAdded = Math.max(0, added - removed);
      const cleanupNote = removed > 0 ? `, -${removed.toLocaleString()} cleanup` : '';
      logStage(`${cancelled ? 'CANCELLED' : 'DONE'} — +${netAdded.toLocaleString()} net (${added.toLocaleString()} created${cleanupNote}), ${duplicates.toLocaleString()} dup${finalLang}, ${errors} err, total ${fmtElapsed(Date.now() - t0)}`);

      if (affectedLibraryIds.size > 0) {
        logStage(`recomputing filter cache for ${affectedLibraryIds.size} affected libraries...`);
        try { bookService.recomputeFilterCache(affectedLibraryIds); } catch (e: any) {
          logStage(`filter cache recompute failed: ${e.message}`);
        }
      }

    } catch (e: any) {
      logStage(`FAILED — ${e.message}`);
      if (indexesDropped) {
        try {
          recreateImportIndexes(db, logStage);
          indexesDropped = false;
        } catch {}
      }
      dupLogger?.finish();
      sourceService.updateJob(jobId, {
        status: 'failed',
        processedItems: processed,
        added, removed, updated, duplicates, errors,
        errorLog: `Fatal: ${e.message}\n${errorLog.join('\n')}`,
        completedAt: Math.floor(Date.now() / 1000),
      });

      sourceService.updateSyncStatus(sourceId, 'error', undefined, e.message);
    }

      return sourceService.getJob(jobId)!;
    } catch (error: any) {
      const message = error instanceof Error ? error.message : String(error);
      logStage(`FAILED during import setup — ${message}`);
      const current = sourceService.getJob(jobId);
      const cancelled = current?.status === 'cancelling';
      sourceService.updateJob(jobId, {
        status: cancelled ? 'cancelled' : 'failed',
        errorLog: cancelled ? 'Импорт остановлен пользователем' : `Fatal setup error: ${message}`,
        completedAt: Math.floor(Date.now() / 1000),
        currentStage: cancelled ? 'Остановлено' : 'Ошибка подготовки',
      });
      sourceService.updateSyncStatus(sourceId, cancelled ? 'active' : 'error', undefined, cancelled ? undefined : message);
      return sourceService.getJob(jobId)!;
    } finally {
      if (indexesDropped) {
        try {
          recreateImportIndexes(db, logStage);
        } catch (error) {
          console.error(`[Import ${sourceId}] failed to restore indexes:`, error);
        }
      }

      try { dedup?.dispose(); } catch (error) {
        console.error(`[Import ${sourceId}] failed to release dedup lookup:`, error);
      }
      try { checkpointDatabase(db, 'PASSIVE'); } catch {}
      try { db.pragma(`foreign_keys = ${prevForeignKeys}`); } catch {}
      try { db.pragma(`synchronous = ${prevSynchronous}`); } catch {}
      try { db.pragma(`cache_size = ${prevCacheSize}`); } catch {}
      try { db.pragma(`temp_store = ${prevTempStore}`); } catch {}
      try { db.pragma(`mmap_size = ${prevMmapSize}`); } catch {}
      try { db.pragma(`wal_autocheckpoint = ${prevWalAutocheckpoint}`); } catch {}
      try { releaseCatalogWriteLease(db, jobId); } catch {}
    }
  }
}
