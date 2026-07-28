import type Database from 'better-sqlite3';
import {
  evaluateStoredMetadataQuality,
  type MetadataQualityFlag,
} from './metadataQuality';
import { createStoredMetadataBatchReader } from './storedMetadataBatchReader';

export interface MetadataQualityBatchProgress {
  processed: number;
  changed: number;
  unchanged: number;
  lastProcessedId: number;
  batches: number;
}

export interface MetadataQualityBatchResult extends MetadataQualityBatchProgress {
  completed: boolean;
  scoreTotal: number;
  minScore: number | null;
  maxScore: number | null;
  flags: Record<MetadataQualityFlag, number>;
  elapsedMs: number;
}

export interface RecomputeMetadataQualityOptions {
  batchSize?: number;
  startAfterId?: number;
  maxBooks?: number;
  includeDeleted?: boolean;
  dryRun?: boolean;
  shouldStop?: () => boolean;
  onProgress?: (progress: MetadataQualityBatchProgress) => void;
}

const QUALITY_FLAGS: MetadataQualityFlag[] = [
  'missing_title',
  'invalid_title',
  'missing_authors',
  'invalid_description',
  'invalid_year',
  'invalid_isbn',
  'invalid_cover',
  'invalid_pages',
  'invalid_language',
  'invalid_rating',
];

function createFlagCounters(): Record<MetadataQualityFlag, number> {
  return Object.fromEntries(QUALITY_FLAGS.map(flag => [flag, 0])) as Record<MetadataQualityFlag, number>;
}

function normalizeBatchSize(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) return 1_000;
  return Math.min(10_000, Math.max(1, Math.trunc(value)));
}

function normalizeMaxBooks(value: number | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.max(0, Math.trunc(value));
}

/**
 * Recalculates derived metadata quality using bounded-memory keyset batches.
 * Each batch uses two reads regardless of its size and one short transaction
 * containing only changed rows.
 */
export function recomputeMetadataQuality(
  db: Database.Database,
  options: RecomputeMetadataQualityOptions = {},
): MetadataQualityBatchResult {
  const startedAt = Date.now();
  const batchSize = normalizeBatchSize(options.batchSize);
  const includeDeleted = options.includeDeleted === true;
  const dryRun = options.dryRun === true;
  const maxBooks = normalizeMaxBooks(options.maxBooks);
  const flags = createFlagCounters();
  let lastProcessedId = Math.max(0, Math.trunc(options.startAfterId ?? 0));
  let processed = 0;
  let changed = 0;
  let unchanged = 0;
  let batches = 0;
  let scoreTotal = 0;
  let minScore: number | null = null;
  let maxScore: number | null = null;
  let completed = false;

  const readBatch = createStoredMetadataBatchReader(db, includeDeleted);
  const updateQuality = dryRun
    ? null
    : db.prepare('UPDATE books SET data_quality = ? WHERE id = ?');
  const applyUpdates = updateQuality
    ? db.transaction((updates: Array<{ id: number; score: number }>) => {
      for (const update of updates) updateQuality.run(update.score, update.id);
    })
    : null;

  while (!options.shouldStop?.()) {
    const remaining = maxBooks == null ? batchSize : Math.min(batchSize, maxBooks - processed);
    if (remaining <= 0) break;

    const { books, authorsByBook } = readBatch(lastProcessedId, remaining);
    if (books.length === 0) {
      completed = true;
      break;
    }

    const upperBookId = books[books.length - 1].id;
    const updates: Array<{ id: number; score: number }> = [];
    for (const book of books) {
      const quality = evaluateStoredMetadataQuality(book, authorsByBook.get(book.id) ?? []);
      processed++;
      scoreTotal += quality.score;
      minScore = minScore == null ? quality.score : Math.min(minScore, quality.score);
      maxScore = maxScore == null ? quality.score : Math.max(maxScore, quality.score);
      for (const flag of quality.flags) flags[flag]++;

      if (book.data_quality === quality.score) unchanged++;
      else {
        changed++;
        updates.push({ id: book.id, score: quality.score });
      }
    }

    applyUpdates?.(updates);
    lastProcessedId = upperBookId;
    batches++;
    options.onProgress?.({ processed, changed, unchanged, lastProcessedId, batches });
  }

  return {
    processed,
    changed,
    unchanged,
    lastProcessedId,
    batches,
    completed,
    scoreTotal,
    minScore,
    maxScore,
    flags,
    elapsedMs: Date.now() - startedAt,
  };
}
