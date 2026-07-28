import type Database from 'better-sqlite3';
import type { MetadataQualityFlag } from './metadataQuality';
import type { DescriptionQualityReason } from './metadataNormalizer';
import {
  planStoredMetadataCleanup,
  STORED_METADATA_CLEANUP_FIELDS,
  type SanitizedStoredMetadataValues,
  type StoredMetadataCleanupField,
} from './storedMetadataSanitizer';
import { createStoredMetadataBatchReader } from './storedMetadataBatchReader';

export interface MetadataCleanupProgress {
  processed: number;
  changed: number;
  unchanged: number;
  lastProcessedId: number;
  batches: number;
}

export interface MetadataCleanupResult extends MetadataCleanupProgress {
  completed: boolean;
  fieldChanges: Record<StoredMetadataCleanupField, number>;
  qualityFlags: Partial<Record<MetadataQualityFlag, number>>;
  junkDescriptions: number;
  normalizedDescriptions: number;
  uncertainDescriptions: number;
  samples: MetadataCleanupSample[];
  elapsedMs: number;
}

export interface MetadataCleanupSample {
  id: number;
  title: string;
  changedFields: StoredMetadataCleanupField[];
  descriptionAction: 'none' | 'normalize' | 'clear_junk' | 'preserve_uncertain';
  descriptionReason?: DescriptionQualityReason;
}

export interface CleanupStoredMetadataOptions {
  batchSize?: number;
  startAfterId?: number;
  maxBooks?: number;
  includeDeleted?: boolean;
  apply?: boolean;
  sampleLimit?: number;
  shouldStop?: () => boolean;
  onProgress?: (progress: MetadataCleanupProgress) => void;
}

function boundedInteger(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
  if (value == null || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.trunc(value)));
}

function createFieldCounters(): Record<StoredMetadataCleanupField, number> {
  return Object.fromEntries(STORED_METADATA_CLEANUP_FIELDS.map(field => [field, 0])) as Record<
    StoredMetadataCleanupField,
    number
  >;
}

/** Preview by default; writes require the explicit apply option. */
export function cleanupStoredMetadata(
  db: Database.Database,
  options: CleanupStoredMetadataOptions = {},
): MetadataCleanupResult {
  const startedAt = Date.now();
  const batchSize = boundedInteger(options.batchSize, 1_000, 1, 10_000);
  const startAfterId = boundedInteger(options.startAfterId, 0, 0, Number.MAX_SAFE_INTEGER);
  const maxBooks = options.maxBooks == null
    ? null
    : boundedInteger(options.maxBooks, 0, 0, Number.MAX_SAFE_INTEGER);
  const apply = options.apply === true;
  const sampleLimit = boundedInteger(options.sampleLimit, 20, 0, 100);
  const readBatch = createStoredMetadataBatchReader(db, options.includeDeleted === true);
  const fieldChanges = createFieldCounters();
  const qualityFlags: Partial<Record<MetadataQualityFlag, number>> = {};
  let processed = 0;
  let changed = 0;
  let unchanged = 0;
  let lastProcessedId = startAfterId;
  let batches = 0;
  let junkDescriptions = 0;
  let normalizedDescriptions = 0;
  let uncertainDescriptions = 0;
  const samples: MetadataCleanupSample[] = [];
  let completed = false;

  const updateMetadata = apply ? db.prepare(`
    UPDATE books SET
      description = @description,
      isbn = @isbn,
      isbn_key = @isbnKey,
      year = @year,
      pages = @pages,
      rating = @rating,
      cover_path = @cover_path,
      data_quality = @data_quality
    WHERE id = @id
  `) : null;
  const applyUpdates = updateMetadata
    ? db.transaction((updates: SanitizedStoredMetadataValues[]) => {
      for (const update of updates) updateMetadata.run(update);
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

    const updates: SanitizedStoredMetadataValues[] = [];
    for (const book of books) {
      const plan = planStoredMetadataCleanup(book, authorsByBook.get(book.id) ?? []);
      processed++;
      if (plan.description.quality === 'junk') junkDescriptions++;
      if (plan.descriptionAction === 'normalize') normalizedDescriptions++;
      if (plan.description.quality === 'uncertain') uncertainDescriptions++;
      for (const flag of plan.qualityFlags) qualityFlags[flag] = (qualityFlags[flag] ?? 0) + 1;

      if (plan.changedFields.length === 0) unchanged++;
      else {
        changed++;
        updates.push(plan.values);
        for (const field of plan.changedFields) fieldChanges[field]++;
        if (samples.length < sampleLimit) {
          samples.push({
            id: book.id,
            title: book.title,
            changedFields: plan.changedFields,
            descriptionAction: plan.descriptionAction,
            descriptionReason: plan.description.reason,
          });
        }
      }
    }

    applyUpdates?.(updates);
    lastProcessedId = books[books.length - 1].id;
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
    fieldChanges,
    qualityFlags,
    junkDescriptions,
    normalizedDescriptions,
    uncertainDescriptions,
    samples,
    elapsedMs: Date.now() - startedAt,
  };
}
