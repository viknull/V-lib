/**
 * INPX Export — создаёт полный INPX-совместимый экспорт из базы данных.
 *
 * Выходная структура:
 *   <outputDir>/
 *   ├── export.inpx                 ZIP с .inp файлами (индекс)
 *   ├── v-000000-001000.7z          архивы книг (PPMd, mx=9, per-file blocks)
 *   ├── covers/
 *   │   └── v-000000-001000.zip     JXL обложки, entry name = books.id (без расширения)
 *   └── etc/
 *       └── annotations.7z          XML аннотации; внутри v-000000-001000.7z (XML-контент)
 */

import { spawn } from 'child_process';
import {
  copyFileSync, existsSync, linkSync, mkdirSync, writeFileSync,
  readFileSync, rmSync, readdirSync,
} from 'fs';
import { dirname, join, extname, resolve } from 'path';
import { getDataDir } from '@/utils/fileUtils';
import { getImporter } from '@/services/importers';
import { InpxExportRepository } from '@/services/exporters/inpx/repository';
import { buildAnnotationsXml, formatInpLine, groupName } from '@/services/exporters/inpx/formatters';
import { checkFileAccessible } from '@/services/exporters/inpx/fileAccess';
import type {
  ExportOptions,
  ExportResult,
  InpxAnnotationEntry,
  InpxCoverEntry,
  InpxExportBookRow,
  ExportProgressEvent,
  InpxFileEntry,
} from '@/services/exporters/inpx/types';

export type { ExportOptions, ExportResult } from '@/services/exporters/inpx/types';

// ─── JXL conversion ───────────────────────────────────────────────────────────

async function toJxl(coverPath: string): Promise<Buffer | null> {
  if (!existsSync(coverPath)) return null;
  try {
    const sharp = (await import('sharp')).default;
    return await sharp(coverPath)
      .resize({ width: 800, withoutEnlargement: true })
      .toFormat('jxl' as any, { quality: 85, effort: 7 })
      .toBuffer();
  } catch {
    return null;
  }
}

// ─── ZIP helpers (covers + .inpx) ────────────────────────────────────────────

async function addEntryToZip(
  writer: import('@zip.js/zip.js').ZipWriter<Blob>,
  name: string,
  data: Uint8Array,
): Promise<void> {
  const { Uint8ArrayReader } = await import('@zip.js/zip.js');
  await writer.add(name, new Uint8ArrayReader(data));
}

async function finalizeZip(writer: import('@zip.js/zip.js').ZipWriter<Blob>): Promise<Buffer> {
  const blob = await writer.close();
  return Buffer.from(await blob.arrayBuffer());
}

// ─── 7z helpers ───────────────────────────────────────────────────────────────

async function get7za(): Promise<string> {
  const { path7za } = await import('7zip-bin');
  return path7za;
}

function archiveArgs(archivePath: string): string[] {
  return [
    'a', '-t7z',
    '-bsp1',      // force progress output when 7z is running with piped stdout
    '-m0=PPMd',   // метод PPMd
    '-mx=9',      // максимальный уровень
    '-mmt=4',     // limit 7z worker threads
    '-ms=1f',     // solid block = 1 file (per-file blocks)
    archivePath,
    '*',
  ];
}

async function run7z(
  sevenZa: string,
  archivePath: string,
  srcDir: string,
  onPercent: (percent: number) => void,
): Promise<void> {
  const absoluteArchivePath = resolve(archivePath);
  rmSync(absoluteArchivePath, { force: true });
  await new Promise<void>((resolve, reject) => {
    const child = spawn(sevenZa, archiveArgs(absoluteArchivePath), { cwd: srcDir, windowsHide: true });
    let output = '';
    let progressTail = '';
    let lastPercent = -1;
    let lastEmit = 0;

    const handleChunk = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      output += text;
      progressTail = (progressTail + text).slice(-4096);
      const matches = [...progressTail.matchAll(/(\d{1,3})\s*%/g)];
      if (matches.length === 0) return;
      const next = Math.min(100, Number(matches[matches.length - 1][1]));
      const now = Date.now();
      if (next !== lastPercent && (now - lastEmit >= 500 || next === 100)) {
        lastPercent = next;
        lastEmit = now;
        onPercent(next);
      }
    };

    child.stdout.on('data', handleChunk);
    child.stderr.on('data', handleChunk);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        if (lastPercent < 100) onPercent(100);
        resolve();
      } else {
        reject(new Error(`7z failed with code ${code}: ${output.slice(-2000)}`));
      }
    });
  });
}

function resolveOutputDir(outputDir: string): string {
  const trimmed = outputDir.trim();
  const projectRelative = /^[\\/](?![\\/])data[\\/]/i.test(trimmed)
    ? trimmed.slice(1)
    : trimmed;
  return resolve(projectRelative);
}

function resolveDirectFilePath(sourceType: string, config: any, filePath: string): string | null {
  if (sourceType === 'filesystem') {
    const match = filePath.match(/^fs:\/\/\d+\/(.+)$/);
    const rel = match ? match[1] : filePath;
    return join(config.root_path, rel);
  }

  if (sourceType === 'catalog_db') {
    const match = filePath.match(/^catalog_db:\/\/\d+\/(.+)$/);
    const rel = match ? match[1] : filePath;
    return join(config.books_path, rel);
  }

  if (!/^[a-z_]+:\/\//i.test(filePath) && existsSync(filePath)) {
    return filePath;
  }

  return null;
}

async function stageFileForExport(params: {
  row: InpxExportBookRow;
  config: any;
  targetPath: string;
}): Promise<boolean> {
  const { row, config, targetPath } = params;
  if (!row.file_path || !row.source_type) return false;
  mkdirSync(dirname(targetPath), { recursive: true });

  const directPath = resolveDirectFilePath(row.source_type, config, row.file_path);
  if (directPath && existsSync(directPath)) {
    rmSync(targetPath, { force: true });
    try {
      linkSync(directPath, targetPath);
      return true;
    } catch {
      try {
        copyFileSync(directPath, targetPath);
        return true;
      } catch {
        return false;
      }
    }
  }

  try {
    const importer = getImporter(row.source_type as any);
    const fileContent = await importer.getFileContent(config, row.file_path);
    writeFileSync(targetPath, fileContent);
    return true;
  } catch {
    return false;
  }
}

// ─── Main exporter ────────────────────────────────────────────────────────────

export class InpxExporter {
  async export(options: ExportOptions): Promise<ExportResult> {
    const t0 = Date.now();
    const {
      outputDir: rawOutputDir,
      libraryId,
      batchSize = 1000,
      sourceLib = 'book-lib',
      includeFiles = true,
      includeCovers = true,
      includeAnnotations = true,
    } = options;
    const outputDir = resolveOutputDir(rawOutputDir);
    const progress = options.onProgress ?? (() => {});
    const shouldCancel = options.shouldCancel ?? (() => false);
    const emitProgress = (done: number, total: number, stage: string, event?: ExportProgressEvent) => {
      progress(done, total, stage, event);
    };

    // ── Prepare output dirs ──────────────────────────────────────────────────
    mkdirSync(outputDir, { recursive: true });
    if (includeCovers)      mkdirSync(join(outputDir, 'covers'), { recursive: true });
    if (includeAnnotations) mkdirSync(join(outputDir, 'etc'), { recursive: true });

    const sevenZa = await get7za();
    const repository = new InpxExportRepository();
    const totalBooks = repository.countBooks(libraryId);

    // ── Work dir inside outputDir: keeps restart cleanup local to the export destination.
    const workDir   = join(outputDir, '.work');
    rmSync(workDir, { recursive: true, force: true });
    const inpDir    = join(workDir, 'inp');
    const etcDir    = join(workDir, 'etc');
    const filesDir  = join(workDir, 'files');
    mkdirSync(inpDir, { recursive: true });
    if (includeAnnotations) mkdirSync(etcDir, { recursive: true });
    if (includeFiles)       mkdirSync(filesDir, { recursive: true });

    const exportDate = new Date().toISOString().slice(0, 10);
    const dataDir    = getDataDir();

    let scanned       = 0;  // всего просмотрено в БД
    let exported      = 0;  // попало в INPX (файл доступен)
    let totalFiles    = 0;
    let totalCovers   = 0;
    let totalAnn      = 0;
    let skippedFiles  = 0;  // пропущено (файл недоступен или нет записи)
    let groupIndex    = 0;
    let lastBookProgressAt = 0;

    // Кэш конфигов источников — не парсить JSON для каждой книги
    const sourceConfigCache = new Map<number, any>();

    const emitBookProgress = (stage = 'Экспорт книг...', event: ExportProgressEvent = { phase: 'scan' }, force = false) => {
      const now = Date.now();
      if (!force && now - lastBookProgressAt < 1000) return;
      lastBookProgressAt = now;
      emitProgress(scanned, totalBooks, stage, event);
    };

    // ── Buffers for current group ─────────────────────────────────────────────
    let inpLines: string[]             = [];
    let coverEntries: InpxCoverEntry[] = [];
    let annEntries: InpxAnnotationEntry[] = [];
    let fileEntries: InpxFileEntry[] = [];

    // ── ZIP writer factory (для .inpx) ───────────────────────────────────────
    const { ZipWriter, BlobWriter } = await import('@zip.js/zip.js');

    // Коллектор всех .inp имён для сборки .inpx в конце
      const inpFileNames: string[] = [];

    async function flushGroup(): Promise<void> {
      if (inpLines.length === 0) return;
      if (shouldCancel()) throw new Error('Export cancelled');

      const gName    = groupName(groupIndex, batchSize);
      const inpPath  = join(inpDir, `${gName}.inp`);
      inpFileNames.push(`${gName}.inp`);

      // 1. Записать .inp файл
      writeFileSync(inpPath, inpLines.join(''), 'utf-8');

      // 2. Архив книг
      if (includeFiles && fileEntries.length > 0) {
        const archivePath = join(outputDir, `${gName}.7z`);
        const groupFilesDir = join(filesDir, gName);
        const count = readdirSync(groupFilesDir).length;
        if (count > 0) {
          emitProgress(scanned, totalBooks, `Упаковка файлов ${gName}: 0%`, {
            phase: 'pack-files',
            group: gName,
            percent: 0,
          });
          await run7z(sevenZa, archivePath, groupFilesDir, (percent) => {
            emitProgress(scanned, totalBooks, `Упаковка файлов ${gName}: ${percent}%`, {
              phase: 'pack-files',
              group: gName,
              percent,
            });
          });
          totalFiles += count;
        }
        rmSync(groupFilesDir, { recursive: true, force: true });
      }

      // 3. ZIP обложек
      if (includeCovers && coverEntries.length > 0) {
        const coversZipPath = join(outputDir, 'covers', `${gName}.zip`);
        const zipWriter = new ZipWriter(new BlobWriter('application/zip'), { level: 6 });
        for (let i = 0; i < coverEntries.length; i++) {
          const ce = coverEntries[i];
          await addEntryToZip(zipWriter, ce.libId, ce.jxl);
          totalCovers++;
          if (i === 0 || i + 1 === coverEntries.length || (i + 1) % 25 === 0) {
            emitProgress(scanned, totalBooks, `Упаковка обложек ${gName}: ${i + 1}/${coverEntries.length}`, {
              phase: 'pack-covers',
              group: gName,
              groupDone: i + 1,
              groupTotal: coverEntries.length,
            });
          }
        }
        const buf = await finalizeZip(zipWriter);
        writeFileSync(coversZipPath, buf);
      }

      // 4. XML аннотаций
      if (includeAnnotations && annEntries.length > 0) {
        const xml     = buildAnnotationsXml(annEntries);
        const xmlPath = join(etcDir, `${gName}.7z`); // имя .7z, контент XML
        writeFileSync(xmlPath, xml, 'utf-8');
        totalAnn += annEntries.length;
        emitProgress(scanned, totalBooks, `Запись аннотаций ${gName}: ${annEntries.length}`, {
          phase: 'write-annotations',
          group: gName,
          groupDone: annEntries.length,
          groupTotal: annEntries.length,
        });
      }

      // Сброс буферов
      inpLines      = [];
      coverEntries  = [];
      annEntries    = [];
      fileEntries   = [];
      groupIndex++;
    }

    // ── Iterate books ─────────────────────────────────────────────────────────
    try {
      emitBookProgress('Экспорт книг...', { phase: 'scan' }, true);

      let lastId = 0;
      while (true) {
        const rows = repository.listBooksBatch(libraryId, lastId, batchSize);
        if (rows.length === 0) break;

        for (const row of rows) {
          if (shouldCancel()) throw new Error('Export cancelled');
          lastId = row.id;
          scanned++;

          // ── Обязательная проверка/получение файла ────────────────────────────
          // Книга попадает в INPX только если файл доступен.
          if (!row.file_path || !row.source_id || !row.source_type) {
            skippedFiles++;
            emitBookProgress();
            continue;
          }

          let config = sourceConfigCache.get(row.source_id);
          if (!config) {
            config = JSON.parse(row.source_config ?? '{}');
            sourceConfigCache.set(row.source_id, config);
          }

          const libId    = String(row.id);
          const insideNo = inpLines.length;
          const ext = (row.format ?? extname(row.file_path).slice(1) ?? 'bin').toLowerCase();
          const currentGroupName = groupName(groupIndex, batchSize);

          if (includeFiles) {
            emitBookProgress(`Подготовка файла ${libId}.${ext}`, {
              phase: 'stage-file',
              group: currentGroupName,
              currentFile: `${libId}.${ext}`,
            });
            const groupFilesDir = join(filesDir, currentGroupName);
            const stagedFile = join(groupFilesDir, `${libId}.${ext}`);
            const staged = await stageFileForExport({ row, config, targetPath: stagedFile });
            if (!staged) {
              skippedFiles++;
              emitBookProgress();
              continue;
            }
            fileEntries.push({ src: stagedFile, name: `${libId}.${ext}`, temp: true });
          } else {
            // Быстрая проверка — только убеждаемся что архив существует
            if (!checkFileAccessible(row.source_type, config, row.file_path)) {
              skippedFiles++;
              emitBookProgress();
              continue;
            }
          }

          // ── Файл доступен — включаем книгу в экспорт ─────────────────────────
          inpLines.push(formatInpLine(row, libId, insideNo, exportDate, sourceLib));

          // Обложка
          if (includeCovers && row.cover_path) {
            const coverPath = join(dataDir, 'covers', `${row.id}.jpg`);
            const jxl = await toJxl(coverPath);
            if (jxl) coverEntries.push({ libId, jxl });
          }

          // Аннотация
          if (includeAnnotations && row.description) {
            annEntries.push({
              libId,
              format: (row.format ?? 'fb2').toLowerCase(),
              description: row.description,
            });
          }

          exported++;
          emitBookProgress();

          // Flush group when full
          if (inpLines.length >= batchSize) {
            await flushGroup();
          }
        }
      }

      // Flush remaining
      emitBookProgress('Экспорт книг...', { phase: 'scan' }, true);
      await flushGroup();

      // ── Собрать export.inpx ──────────────────────────────────────────────
      emitProgress(scanned, totalBooks, 'Сборка export.inpx...', { phase: 'pack-inpx' });
      if (shouldCancel()) throw new Error('Export cancelled');
      const inpxWriter = new ZipWriter(new BlobWriter('application/zip'), { level: 6 });
      const { Uint8ArrayReader: UAR } = await import('@zip.js/zip.js');

      // collection.info и version.info
      const enc = new TextEncoder();
      await inpxWriter.add('collection.info', new UAR(enc.encode(`${sourceLib} export ${exportDate}`)));
      await inpxWriter.add('version.info',    new UAR(enc.encode('2.0')));

      for (const name of inpFileNames) {
        const content = readFileSync(join(inpDir, name));
        await inpxWriter.add(name, new UAR(content));
      }
      const inpxBuf = await finalizeZip(inpxWriter);
      writeFileSync(join(outputDir, 'export.inpx'), inpxBuf);

      // ── Собрать annotations.7z ───────────────────────────────────────────
      if (includeAnnotations) {
        emitProgress(scanned, totalBooks, 'Сборка annotations.7z...', { phase: 'pack-annotations' });
        if (shouldCancel()) throw new Error('Export cancelled');
        if (readdirSync(etcDir).length > 0) {
          const annArchive = join(outputDir, 'etc', 'annotations.7z');
          await run7z(sevenZa, annArchive, etcDir, (percent) => {
            emitProgress(scanned, totalBooks, `Сборка annotations.7z: ${percent}%`, {
              phase: 'pack-annotations',
              percent,
            });
          });
        }
      }

    } finally {
      emitProgress(scanned, totalBooks, 'Очистка временных файлов...', { phase: 'cleanup' });
      try { rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }

    return {
      totalBooks: exported,
      totalFiles,
      totalCovers,
      totalAnnotations: totalAnn,
      skippedFiles,
      outputDir,
      durationMs: Date.now() - t0,
    };
  }
}
