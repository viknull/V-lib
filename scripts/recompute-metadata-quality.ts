import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { recomputeMetadataQuality } from '../src/services/metadata/metadataQualityBatch';
import { assertStoredMetadataSchema } from '../src/services/metadata/storedMetadataBatchReader';

/**
 * Examples:
 *   pnpm metadata:quality:recompute -- data/library.db --dry-run
 *   pnpm metadata:quality:recompute -- data/library.db --limit 100000
 *   pnpm metadata:quality:recompute -- data/library.db --after-id 250000
 */
const { values, positionals } = parseArgs({
  args: process.argv.slice(2).filter(argument => argument !== '--'),
  allowPositionals: true,
  options: {
    'batch-size': { type: 'string', default: '1000' },
    'after-id': { type: 'string', default: '0' },
    limit: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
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
const dryRun = values['dry-run'];

if (!existsSync(dbPath)) throw new Error(`Database does not exist: ${dbPath}`);

const db = new Database(dbPath, { readonly: dryRun, fileMustExist: true });
try {
  db.pragma('busy_timeout = 5000');

  assertStoredMetadataSchema(db);

  console.log(`DB: ${dbPath}`);
  console.log(`Mode: ${dryRun ? 'dry-run (no writes)' : 'recompute'}`);
  console.log(`Batch size: ${batchSize}; after ID: ${startAfterId}${maxBooks ? `; limit: ${maxBooks}` : ''}`);
  console.log(`Deleted books: ${values['include-deleted'] ? 'included' : 'skipped'}`);

  let nextProgressAt = 25_000;
  const result = recomputeMetadataQuality(db, {
    batchSize,
    startAfterId,
    maxBooks,
    dryRun,
    includeDeleted: values['include-deleted'],
    onProgress(progress) {
      if (progress.processed < nextProgressAt) return;
      console.log(
        `Processed ${progress.processed}; changed ${progress.changed}; last ID ${progress.lastProcessedId}`,
      );
      nextProgressAt = progress.processed + 25_000;
    },
  });

  const average = result.processed > 0 ? result.scoreTotal / result.processed : 0;
  console.log('\nResult:');
  console.log(`  Processed: ${result.processed}`);
  console.log(`  ${dryRun ? 'Would change' : 'Changed'}: ${result.changed}; unchanged: ${result.unchanged}`);
  console.log(`  Quality: avg ${average.toFixed(1)}, min ${result.minScore ?? '-'}, max ${result.maxScore ?? '-'}`);
  console.log(`  Last processed ID: ${result.lastProcessedId}`);
  console.log(`  Duration: ${formatDuration(result.elapsedMs)}`);

  const detectedFlags = Object.entries(result.flags).filter(([, count]) => count > 0);
  if (detectedFlags.length > 0) {
    console.log('  Quality flags:');
    for (const [flag, count] of detectedFlags) console.log(`    ${flag}: ${count}`);
  }

  if (!result.completed) {
    const resumeOptions = [
      dryRun ? '--dry-run' : '',
      values['include-deleted'] ? '--include-deleted' : '',
      `--batch-size ${batchSize}`,
      `--after-id ${result.lastProcessedId}`,
    ].filter(Boolean).join(' ');
    console.log(`\nContinue with: pnpm metadata:quality:recompute -- "${dbPath}" ${resumeOptions}`);
  }
} finally {
  db.close();
}
