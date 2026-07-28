import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { cleanupStoredMetadata } from '../src/services/metadata/metadataCleanupBatch';
import { assertStoredMetadataSchema } from '../src/services/metadata/storedMetadataBatchReader';

/**
 * Preview is the default. Pass --apply only after inspecting the report:
 *   pnpm metadata:cleanup -- data/library.db
 *   pnpm metadata:cleanup -- data/library.db --apply --limit 100000
 *   pnpm metadata:cleanup -- data/library.db --apply --after-id 250000
 */
const { values, positionals } = parseArgs({
  args: process.argv.slice(2).filter(argument => argument !== '--'),
  allowPositionals: true,
  options: {
    apply: { type: 'boolean', default: false },
    'batch-size': { type: 'string', default: '1000' },
    'after-id': { type: 'string', default: '0' },
    limit: { type: 'string' },
    examples: { type: 'string', default: '20' },
    'include-deleted': { type: 'boolean', default: false },
  },
});

function parseInteger(value: string | undefined, name: string, minimum: number): number | undefined {
  if (value == null) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) {
    throw new Error(`${name} must be an integer >= ${minimum}, received: ${value}`);
  }
  return parsed;
}

function formatDuration(milliseconds: number): string {
  if (milliseconds < 1_000) return `${milliseconds} ms`;
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

const dbPath = path.resolve(positionals[0] ?? 'data/library.db');
const batchSize = parseInteger(values['batch-size'], '--batch-size', 1)!;
const startAfterId = parseInteger(values['after-id'], '--after-id', 0)!;
const maxBooks = parseInteger(values.limit, '--limit', 1);
const sampleLimit = parseInteger(values.examples, '--examples', 0)!;
const apply = values.apply;

if (!existsSync(dbPath)) throw new Error(`Database does not exist: ${dbPath}`);

const db = new Database(dbPath, { readonly: !apply, fileMustExist: true });
try {
  db.pragma('busy_timeout = 5000');
  assertStoredMetadataSchema(db);

  console.log(`DB: ${dbPath}`);
  console.log(`Mode: ${apply ? 'APPLY' : 'preview (no writes)'}`);
  console.log(`Batch size: ${batchSize}; after ID: ${startAfterId}${maxBooks ? `; limit: ${maxBooks}` : ''}`);
  console.log(`Deleted books: ${values['include-deleted'] ? 'included' : 'skipped'}`);

  let nextProgressAt = 25_000;
  const result = cleanupStoredMetadata(db, {
    apply,
    batchSize,
    startAfterId,
    maxBooks,
    sampleLimit,
    includeDeleted: values['include-deleted'],
    onProgress(progress) {
      if (progress.processed < nextProgressAt) return;
      console.log(
        `Processed ${progress.processed}; affected ${progress.changed}; last ID ${progress.lastProcessedId}`,
      );
      nextProgressAt = progress.processed + 25_000;
    },
  });

  console.log('\nResult:');
  console.log(`  Processed: ${result.processed}`);
  console.log(`  ${apply ? 'Updated' : 'Would update'}: ${result.changed}; unchanged: ${result.unchanged}`);
  console.log(`  Explicit junk descriptions: ${result.junkDescriptions}`);
  console.log(`  Descriptions to normalize: ${result.normalizedDescriptions}`);
  console.log(`  Preserved uncertain descriptions: ${result.uncertainDescriptions}`);
  console.log(`  Last processed ID: ${result.lastProcessedId}`);
  console.log(`  Duration: ${formatDuration(result.elapsedMs)}`);

  const fieldChanges = Object.entries(result.fieldChanges).filter(([, count]) => count > 0);
  if (fieldChanges.length > 0) {
    console.log('  Field changes:');
    for (const [field, count] of fieldChanges) console.log(`    ${field}: ${count}`);
  }

  const qualityFlags = Object.entries(result.qualityFlags).filter(([, count]) => Number(count) > 0);
  if (qualityFlags.length > 0) {
    console.log('  Remaining quality flags:');
    for (const [flag, count] of qualityFlags) console.log(`    ${flag}: ${count}`);
  }

  if (result.samples.length > 0) {
    console.log('  Examples:');
    for (const sample of result.samples) {
      const title = sample.title.length > 80 ? `${sample.title.slice(0, 77)}...` : sample.title;
      const descriptionAction = sample.descriptionAction === 'none'
        ? ''
        : `; description=${sample.descriptionAction}${sample.descriptionReason ? `/${sample.descriptionReason}` : ''}`;
      console.log(`    #${sample.id} [${sample.changedFields.join(', ')}] ${title}${descriptionAction}`);
    }
  }

  if (!result.completed) {
    const resumeOptions = [
      apply ? '--apply' : '',
      values['include-deleted'] ? '--include-deleted' : '',
      `--batch-size ${batchSize}`,
      `--after-id ${result.lastProcessedId}`,
    ].filter(Boolean).join(' ');
    console.log(`\nContinue with: pnpm metadata:cleanup -- "${dbPath}" ${resumeOptions}`);
  } else if (!apply && result.changed > 0) {
    console.log(`\nApply after review: pnpm metadata:cleanup -- "${dbPath}" --apply --batch-size ${batchSize}`);
  }
} finally {
  db.close();
}
