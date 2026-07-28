#!/usr/bin/env tsx
/**
 * INPX Export script
 *
 * Usage:
 *   npx tsx scripts/export-inpx.ts [options]
 *
 * Options:
 *   --output <dir>        Куда писать результат (default: ./export)
 *   --library <id>        Фильтр по library_id
 *   --batch-size <n>      Книг на один архив (default: 1000)
 *   --source-lib <name>   Поле sourceLib в INP (default: book-lib)
 *   --snapshot-mode <m>   watermark (быстро) или database (точный snapshot БД)
 *   --no-files            Не копировать файлы книг
 *   --no-covers           Не конвертировать обложки в JXL
 *   --no-annotations      Не генерировать аннотации
 */

import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { InpxExporter } from '@/services/exporters/inpxExporter';

const { values } = parseArgs({
  strict: false,
  options: {
    output:        { type: 'string',  default: './export' },
    library:       { type: 'string' },
    'batch-size':  { type: 'string',  default: '1000' },
    'source-lib':  { type: 'string',  default: 'book-lib' },
    'snapshot-mode': { type: 'string', default: 'watermark' },
    'no-files':    { type: 'boolean', default: false },
    'no-covers':   { type: 'boolean', default: false },
    'no-annotations': { type: 'boolean', default: false },
  },
});

const outputDir  = resolve(values.output as string);
const batchSize  = Math.max(1, Number(values['batch-size']) || 1000);
const libraryId  = values.library ? Number(values.library) : undefined;
const sourceLib  = values['source-lib'] as string;
const requestedSnapshotMode = values['snapshot-mode'] as string;
if (requestedSnapshotMode !== 'watermark' && requestedSnapshotMode !== 'database') {
  throw new Error('--snapshot-mode must be either watermark or database');
}
const snapshotMode = requestedSnapshotMode;

function formatDurationShort(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) {
    const rem = sec % 60;
    return rem > 0 ? `${min}m ${rem}s` : `${min}m`;
  }
  const hours = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
}

function progressStageKey(stage: string): string {
  return stage.replace(/:\s*(?:\d{1,3}%|\d+\s*\/\s*\d+).*$/u, '');
}

console.log('INPX Export');
console.log(`  output:      ${outputDir}`);
console.log(`  library:     ${libraryId ?? 'все'}`);
console.log(`  batch-size:  ${batchSize}`);
console.log(`  source-lib:  ${sourceLib}`);
console.log(`  snapshot:    ${snapshotMode}`);
console.log(`  files:       ${!values['no-files']}`);
console.log(`  covers:      ${!values['no-covers']}`);
console.log(`  annotations: ${!values['no-annotations']}`);
console.log('');

void (async () => {
  const exporter = new InpxExporter();

  let lastStage = '';
  const startedAt = Date.now();
  const result = await exporter.export({
    outputDir,
    libraryId,
    snapshotMode,
    batchSize,
    sourceLib,
    includeFiles:       !values['no-files'],
    includeCovers:      !values['no-covers'],
    includeAnnotations: !values['no-annotations'],
    onProgress(done, total, stage) {
      const stageKey = progressStageKey(stage);
      if (stageKey !== lastStage) {
        if (lastStage) process.stdout.write('\n');
        lastStage = stageKey;
      }
      const pct = total > 0 ? Math.round(done / total * 100) : 0;
      const elapsedSec = Math.max(0, (Date.now() - startedAt) / 1000);
      const speed = elapsedSec > 0 && done > 0 ? done / elapsedSec : 0;
      const eta = total > 0 && done < total && speed > 0
        ? ` | ETA ${formatDurationShort((total - done) / speed)}`
        : '';
      const rate = speed > 0 ? ` | ${Math.round(speed).toLocaleString()} кн/с` : '';
      process.stdout.write(`\r[${stage}] ${done.toLocaleString()} / ${total.toLocaleString()} (${pct}%)${rate}${eta}`);
    },
  });

  process.stdout.write('\n\n');
  console.log('Готово:');
  console.log(`  Книг:        ${result.totalBooks.toLocaleString()}`);
  console.log(`  Файлов:      ${result.totalFiles.toLocaleString()}`);
  console.log(`  Обложек:     ${result.totalCovers.toLocaleString()}`);
  console.log(`  Аннотаций:   ${result.totalAnnotations.toLocaleString()}`);
  if (result.skippedFiles > 0) {
    console.log(`  Пропущено:   ${result.skippedFiles.toLocaleString()} (файл недоступен)`);
  }
  const sec = Math.round(result.durationMs / 1000);
  const time = sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  console.log(`  Время:       ${time}`);
  console.log(`  Результат:   ${result.outputDir}`);
})();
