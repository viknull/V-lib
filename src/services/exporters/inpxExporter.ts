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
import Database from 'better-sqlite3';
import {
  createReadStream,
  createWriteStream,
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  renameSync,
} from 'fs';
import { basename, dirname, join, extname, resolve } from 'path';
import { createRequire } from 'module';
import { Readable, Writable } from 'stream';
import { INPX_STRUCTURE_INFO } from '@/services/inpx/constants';
import { pathToFileURL } from 'url';
import { getDataDir } from '@/utils/fileUtils';
import { getDb } from '@/libs/database';
import { InpxExportRepository, type InpxExportSnapshot } from '@/services/exporters/inpx/repository';
import { formatAnnotationXmlEntry, formatInpLine, groupName } from '@/services/exporters/inpx/formatters';
import { checkFileAccessible } from '@/services/exporters/inpx/fileAccess';
import { stageFilesForExport } from '@/services/exporters/inpx/fileStager';
import type {
  ExportOptions,
  ExportResult,
  InpxCoverEntry,
  InpxExportBookRow,
  ExportProgressEvent,
  InpxFileEntry,
} from '@/services/exporters/inpx/types';

export type { ExportOptions, ExportResult } from '@/services/exporters/inpx/types';

// ─── JXL conversion ───────────────────────────────────────────────────────────

type JxlEncoder = (data: ImageData, options?: { quality?: number }) => Promise<ArrayBuffer>;
type JxlEncoderModule = {
  default: JxlEncoder;
  init: (module: WebAssembly.Module) => Promise<unknown>;
};

let wasmJxlEncoder: Promise<JxlEncoder> | null = null;
let warnedAboutWasmJxl = false;
let warnedAboutCoverEncodingFailure = false;

async function getWasmJxlEncoder(): Promise<JxlEncoder> {
  if (!wasmJxlEncoder) {
    wasmJxlEncoder = (async () => {
      // @jsquash/jxl tries fetch(file://...) in Node by default. Supplying the
      // compiled module is portable in Node. Keep the encoder import dynamic:
      // Turbopack cannot bundle this package's emscripten/WASM loader.
      const resolveFromProject = createRequire(join(process.cwd(), 'package.json'));
      const encoderPath = resolveFromProject.resolve('@jsquash/jxl/encode.js');
      const wasmPath = resolveFromProject.resolve('@jsquash/jxl/codec/enc/jxl_enc.wasm');
      const { default: encode, init } = await import(pathToFileURL(encoderPath).href) as JxlEncoderModule;
      await init(new WebAssembly.Module(readFileSync(wasmPath)));
      return encode;
    })();
  }
  return wasmJxlEncoder;
}

async function toJxl(coverPath: string): Promise<Buffer | null> {
  if (!existsSync(coverPath)) return null;
  try {
    const sharp = (await import('sharp')).default;
    const resize = { width: 800, withoutEnlargement: true };
    if (sharp.format.jxl?.output.buffer) {
      return await sharp(coverPath)
        .resize(resize)
        .toFormat('jxl' as any, { quality: 85, effort: 7 })
        .toBuffer();
    }

    if (!warnedAboutWasmJxl) {
      warnedAboutWasmJxl = true;
      console.warn('[inpx-export] sharp has no JPEG XL encoder; using @jsquash/jxl fallback');
    }
    const raw = await sharp(coverPath)
      .resize(resize)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const encode = await getWasmJxlEncoder();
    const imageData = {
      data: new Uint8ClampedArray(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength),
      width: raw.info.width,
      height: raw.info.height,
    } as ImageData;
    return Buffer.from(await encode(imageData, { quality: 85 }));
  } catch (error) {
    if (!warnedAboutCoverEncodingFailure) {
      warnedAboutCoverEncodingFailure = true;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[inpx-export] cover JXL conversion failed: ${message}`);
    }
    return null;
  }
}

// ─── ZIP helpers (covers + .inpx) ────────────────────────────────────────────

async function addEntryToZip(
  writer: import('@zip.js/zip.js').ZipWriter<unknown>,
  name: string,
  data: Uint8Array,
): Promise<void> {
  const { Uint8ArrayReader } = await import('@zip.js/zip.js');
  await writer.add(name, new Uint8ArrayReader(data));
}

async function addFileToZip(
  writer: import('@zip.js/zip.js').ZipWriter<unknown>,
  name: string,
  filePath: string,
): Promise<void> {
  const readable = Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>;
  await writer.add(name, readable);
}

async function openZipFileWriter(zipPath: string): Promise<import('@zip.js/zip.js').ZipWriter<unknown>> {
  const { ZipWriter } = await import('@zip.js/zip.js');
  // BlobWriter buffers the complete archive in RAM. A Node stream makes ZIP
  // generation bounded by zip.js chunks even for multi-gigabyte exports.
  const writable = Writable.toWeb(createWriteStream(zipPath)) as WritableStream<Uint8Array>;
  return new ZipWriter(writable, { level: 6, dataDescriptor: true });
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
  shouldCancel: () => boolean,
): Promise<void> {
  const absoluteArchivePath = resolve(archivePath);
  rmSync(absoluteArchivePath, { force: true });
  if (shouldCancel()) throw new Error('Export cancelled');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(sevenZa, archiveArgs(absoluteArchivePath), { cwd: srcDir, windowsHide: true });
    let progressTail = '';
    let lastPercent = -1;
    let lastEmit = 0;
    let cancelled = false;
    const cancellationWatcher = setInterval(() => {
      if (!shouldCancel() || cancelled) return;
      cancelled = true;
      child.kill();
    }, 200);

    const handleChunk = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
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
    child.on('error', (error) => {
      clearInterval(cancellationWatcher);
      reject(error);
    });
    child.on('close', (code) => {
      clearInterval(cancellationWatcher);
      if (cancelled) {
        rmSync(absoluteArchivePath, { force: true });
        reject(new Error('Export cancelled'));
        return;
      }
      if (code === 0) {
        if (lastPercent < 100) onPercent(100);
        resolve();
      } else {
        reject(new Error(`7z failed with code ${code}: ${progressTail.slice(-2000)}`));
      }
    });
  });
}

function resolveOutputDir(outputDir: string): string {
  const trimmed = outputDir.trim();
  const projectRelative = /^[\\/](?![\\/])data[\\/]/i.test(trimmed)
    ? trimmed.slice(1)
    : trimmed;
  const resolved = resolve(projectRelative);
  if (resolved === resolve(resolved, '..')) {
    throw new Error('outputDir must not be a filesystem root');
  }
  return resolved;
}

function resolveExportCoverPath(dataDir: string, row: InpxExportBookRow): string | null {
  if (row.cover_path && existsSync(row.cover_path)) return row.cover_path;
  const generatedPath = join(dataDir, 'covers', `${row.id}.jpg`);
  return existsSync(generatedPath) ? generatedPath : null;
}

function createStagingOutputDir(outputDir: string): string {
  const parentDir = dirname(outputDir);
  const stagingDir = join(parentDir, `.${basename(outputDir)}.inpx-export-${process.pid}-${Date.now()}`);
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });
  return stagingDir;
}

function publishExport(stagingDir: string, outputDir: string): void {
  const backupDir = join(dirname(outputDir), `.${basename(outputDir)}.inpx-previous-${process.pid}`);
  rmSync(backupDir, { recursive: true, force: true });
  const hadPrevious = existsSync(outputDir);
  try {
    if (hadPrevious) renameSync(outputDir, backupDir);
    renameSync(stagingDir, outputDir);
    rmSync(backupDir, { recursive: true, force: true });
  } catch (error) {
    if (hadPrevious && !existsSync(outputDir) && existsSync(backupDir)) {
      try { renameSync(backupDir, outputDir); } catch {}
    }
    throw error;
  }
}



// ─── Main exporter ────────────────────────────────────────────────────────────

export class InpxExporter {
  async export(options: ExportOptions): Promise<ExportResult> {
    const t0 = Date.now();
    const {
      outputDir: rawOutputDir,
      libraryId,
      snapshotMode = 'watermark',
      batchSize: requestedBatchSize = 1000,
      sourceLib = 'book-lib',
      includeFiles = true,
      includeCovers = true,
      includeAnnotations = true,
    } = options;
    if (!Number.isSafeInteger(requestedBatchSize) || requestedBatchSize < 1 || requestedBatchSize > 5_000) {
      throw new Error('batchSize must be an integer from 1 to 5000');
    }
    if (snapshotMode !== 'watermark' && snapshotMode !== 'database') {
      throw new Error('snapshotMode must be either watermark or database');
    }
    const batchSize = requestedBatchSize;
    const finalOutputDir = resolveOutputDir(rawOutputDir);
    const outputDir = createStagingOutputDir(finalOutputDir);
    let published = false;
    const startedAt = new Date().toISOString();
    const progress = options.onProgress ?? (() => {});
    const shouldCancel = options.shouldCancel ?? (() => false);
    const emitProgress = (done: number, total: number, stage: string, event?: ExportProgressEvent) => {
      progress(done, total, stage, event);
    };

    // ── Prepare isolated output dirs ─────────────────────────────────────────
    // The completed tree is atomically moved into place only after every
    // archive is finished, so cancellation cannot mix old and new exports.
    if (includeCovers)      mkdirSync(join(outputDir, 'covers'), { recursive: true });
    if (includeAnnotations) mkdirSync(join(outputDir, 'etc'), { recursive: true });

    // ── Work dir inside staging output ───────────────────────────────────────
    const workDir   = join(outputDir, '.work');
    const inpDir    = join(workDir, 'inp');
    const etcDir    = join(workDir, 'etc');
    const filesDir  = join(workDir, 'files');
    const stagedDir = join(workDir, 'staged');
    const coversDir = join(workDir, 'covers');
    mkdirSync(inpDir, { recursive: true });
    if (includeAnnotations) mkdirSync(etcDir, { recursive: true });
    if (includeCovers) mkdirSync(coversDir, { recursive: true });
    if (includeFiles) {
      mkdirSync(filesDir, { recursive: true });
      mkdirSync(stagedDir, { recursive: true });
    }

    let sevenZa = '';
    let snapshotDb: Database.Database | null = null;
    let repository: InpxExportRepository;
    let snapshot: InpxExportSnapshot = { totalBooks: 0, maxBookId: 0 };
    let totalBooks = 0;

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
    const bookArchiveNames: string[] = [];
    const coverArchiveNames: string[] = [];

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
    let annotationCount = 0;
    let annotationPath: string | null = null;
    let annotationBuffer = '';
    let fileEntries: InpxFileEntry[] = [];

    // Коллектор всех .inp имён для сборки .inpx в конце
    const inpFileNames: string[] = [];

    const flushAnnotationBuffer = () => {
      if (!annotationPath || annotationBuffer.length === 0) return;
      appendFileSync(annotationPath, annotationBuffer, 'utf8');
      annotationBuffer = '';
    };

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
        const count = fileEntries.length;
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
          }, shouldCancel);
          totalFiles += count;
          bookArchiveNames.push(basename(archivePath));
        }
        rmSync(groupFilesDir, { recursive: true, force: true });
      }

      // 3. ZIP обложек
      if (includeCovers && coverEntries.length > 0) {
        const coversZipPath = join(outputDir, 'covers', `${gName}.zip`);
        const zipWriter = await openZipFileWriter(coversZipPath);
        let closed = false;
        try {
          for (let i = 0; i < coverEntries.length; i++) {
            if (shouldCancel()) throw new Error('Export cancelled');
            const ce = coverEntries[i];
            await addFileToZip(zipWriter, ce.libId, ce.path);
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
          await zipWriter.close();
          closed = true;
          // Manifest paths are archive identifiers, not OS paths.
          coverArchiveNames.push(`covers/${gName}.zip`);
        } catch (error) {
          if (!closed) {
            try { await zipWriter.close(); } catch { /* ignore incomplete ZIP */ }
          }
          rmSync(coversZipPath, { force: true });
          throw error;
        } finally {
          rmSync(join(coversDir, gName), { recursive: true, force: true });
        }
      }

      // 4. XML аннотаций
      if (includeAnnotations && annotationCount > 0 && annotationPath) {
        flushAnnotationBuffer();
        appendFileSync(annotationPath, '</annotations>\n', 'utf8');
        totalAnn += annotationCount;
        emitProgress(scanned, totalBooks, `Запись аннотаций ${gName}: ${annotationCount}`, {
          phase: 'write-annotations',
          group: gName,
          groupDone: annotationCount,
          groupTotal: annotationCount,
        });
      }

      // Сброс буферов
      inpLines      = [];
      coverEntries  = [];
      annotationCount = 0;
      annotationPath = null;
      annotationBuffer = '';
      fileEntries   = [];
      groupIndex++;
    }

    // ── Iterate books ─────────────────────────────────────────────────────────
    try {
      if (shouldCancel()) throw new Error('Export cancelled');
      if (snapshotMode === 'database') {
        const snapshotPath = join(workDir, 'catalog-snapshot.db');
        const sourceDb = getDb();
        let lastPercent = -1;
        emitProgress(0, 0, 'Создание согласованного снимка БД: 0%', {
          phase: 'snapshot',
          percent: 0,
        });
        await sourceDb.backup(snapshotPath, {
          progress: ({ totalPages, remainingPages }: { totalPages: number; remainingPages: number }) => {
            if (shouldCancel()) throw new Error('Export cancelled');
            const percent = totalPages > 0
              ? Math.min(100, Math.round((totalPages - remainingPages) / totalPages * 100))
              : 0;
            if (percent !== lastPercent && (percent === 100 || percent - lastPercent >= 5)) {
              lastPercent = percent;
              emitProgress(0, 0, `Создание согласованного снимка БД: ${percent}%`, {
                phase: 'snapshot',
                percent,
              });
            }
            return 100;
          },
        });
        if (shouldCancel()) throw new Error('Export cancelled');
        snapshotDb = new Database(snapshotPath, { readonly: true, fileMustExist: true });
        repository = new InpxExportRepository(snapshotDb);
      } else {
        repository = new InpxExportRepository();
      }

      // The watermark is fast and prevents new books from entering later
      // pages. Database mode above also freezes metadata and relationships.
      snapshot = repository.createSnapshot(libraryId);
      totalBooks = snapshot.totalBooks;
      sevenZa = await get7za();
      emitBookProgress('Экспорт книг...', { phase: 'scan' }, true);

      let lastId = 0;
      while (true) {
        // This page is independent of the output group size. It lets the
        // stager extract many files from one INPX archive in one 7z process.
        const rows = repository.listBooksBatch(
          libraryId,
          lastId,
          snapshot.maxBookId,
          Math.max(256, Math.min(batchSize, 2_000)),
        );
        if (rows.length === 0) break;

        const prepared: Array<{
          row: InpxExportBookRow;
          config: any;
          libId: string;
          ext: string;
          stagedPath: string;
        }> = [];

        for (const row of rows) {
          if (shouldCancel()) throw new Error('Export cancelled');
          lastId = row.id;
          scanned++;

          if (!row.file_path || !row.source_id || !row.source_type) {
            skippedFiles++;
            emitBookProgress();
            continue;
          }

          let config: any;
          try {
            config = sourceConfigCache.get(row.source_id);
            if (config == null) {
              config = JSON.parse(row.source_config ?? '{}');
              sourceConfigCache.set(row.source_id, config);
            }
          } catch {
            skippedFiles++;
            emitBookProgress();
            continue;
          }

          const libId = String(row.id);
          const ext = (row.format ?? extname(row.file_path).slice(1) ?? 'bin')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '') || 'bin';
          prepared.push({
            row,
            config,
            libId,
            ext,
            stagedPath: join(stagedDir, `${libId}.${ext}`),
          });
        }

        const stagedByBook = includeFiles
          ? await stageFilesForExport({
              candidates: prepared.map((item) => ({
                bookId: item.row.id,
                sourceType: item.row.source_type!,
                sourceConfig: item.config,
                filePath: item.row.file_path!,
                targetPath: item.stagedPath,
              })),
              sevenZa,
              stagingRoot: stagedDir,
              shouldCancel,
            })
          : null;

        for (const item of prepared) {
          if (shouldCancel()) throw new Error('Export cancelled');
          const { row, config, libId, ext, stagedPath } = item;
          const currentGroupName = groupName(groupIndex, batchSize);

          if (includeFiles) {
            emitBookProgress(`Подготовка файла ${libId}.${ext}`, {
              phase: 'stage-file',
              group: currentGroupName,
              currentFile: `${libId}.${ext}`,
            });
            const staged = stagedByBook?.get(row.id);
            if (!staged?.staged) {
              skippedFiles++;
              emitBookProgress();
              continue;
            }
            const groupFilesDir = join(filesDir, currentGroupName);
            const groupFilePath = join(groupFilesDir, `${libId}.${ext}`);
            try {
              mkdirSync(groupFilesDir, { recursive: true });
              rmSync(groupFilePath, { force: true });
              renameSync(stagedPath, groupFilePath);
              fileEntries.push({ src: groupFilePath, name: `${libId}.${ext}`, temp: true });
            } catch {
              skippedFiles++;
              emitBookProgress();
              continue;
            }
          } else if (!checkFileAccessible(row.source_type!, config, row.file_path!)) {
            // Metadata-only mode performs a cheap archive/path availability
            // check. Exact entry verification is available when files are staged.
            skippedFiles++;
            emitBookProgress();
            continue;
          }

          const insideNo = inpLines.length;
          inpLines.push(formatInpLine(row, libId, insideNo, exportDate, sourceLib));

          const coverPath = includeCovers ? resolveExportCoverPath(dataDir, row) : null;
          if (coverPath) {
            const jxl = await toJxl(coverPath);
            if (jxl) {
              const coverGroupDir = join(coversDir, currentGroupName);
              const coverTempPath = join(coverGroupDir, `${libId}.jxl`);
              mkdirSync(coverGroupDir, { recursive: true });
              writeFileSync(coverTempPath, jxl);
              coverEntries.push({ libId, path: coverTempPath });
            }
          }

          if (includeAnnotations && row.description) {
            if (!annotationPath) {
              annotationPath = join(etcDir, `${currentGroupName}.7z`); // имя .7z, контент XML
              writeFileSync(annotationPath, '<?xml version="1.0" encoding="UTF-8"?>\n<annotations>\n', 'utf8');
            }
            annotationBuffer += formatAnnotationXmlEntry({
              libId,
              format: (row.format ?? 'fb2').toLowerCase(),
              description: row.description,
            }) + '\n';
            annotationCount++;
            if (Buffer.byteLength(annotationBuffer, 'utf8') >= 64 * 1024) {
              flushAnnotationBuffer();
            }
          }

          exported++;
          emitBookProgress();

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
      const inpxPath = join(outputDir, 'export.inpx');
      const inpxWriter = await openZipFileWriter(inpxPath);
      let inpxClosed = false;
      try {
        // collection.info и version.info
        const enc = new TextEncoder();
        await addEntryToZip(inpxWriter, 'collection.info', enc.encode(`${sourceLib} export ${exportDate}`));
        await addEntryToZip(inpxWriter, 'version.info', enc.encode('2.0'));
        await addEntryToZip(inpxWriter, 'structure.info', enc.encode(INPX_STRUCTURE_INFO));

        for (const name of inpFileNames) {
          if (shouldCancel()) throw new Error('Export cancelled');
          await addFileToZip(inpxWriter, name, join(inpDir, name));
        }
        await inpxWriter.close();
        inpxClosed = true;
      } catch (error) {
        if (!inpxClosed) {
          try { await inpxWriter.close(); } catch { /* ignore incomplete ZIP */ }
        }
        rmSync(inpxPath, { force: true });
        throw error;
      }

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
          }, shouldCancel);
        }
      }

      if (shouldCancel()) throw new Error('Export cancelled');
      // Keep an auditable, machine-readable boundary for the export. The
      // watermark is deliberately recorded instead of holding a long SQLite
      // read transaction, which would otherwise grow WAL during a 1M-book run.
      writeFileSync(join(outputDir, 'export.manifest.json'), JSON.stringify({
        schemaVersion: 1,
        startedAt,
        completedAt: new Date().toISOString(),
        snapshot: {
          mode: snapshotMode,
          libraryId: libraryId ?? null,
          maxBookId: snapshot.maxBookId,
          totalBooks,
        },
        options: {
          sourceLib,
          batchSize,
          includeFiles,
          includeCovers,
          includeAnnotations,
        },
        result: {
          totalBooks: exported,
          totalFiles,
          totalCovers,
          totalAnnotations: totalAnn,
          skippedFiles,
          groupCount: groupIndex,
          durationMs: Date.now() - t0,
        },
        artifacts: {
          index: 'export.inpx',
          bookArchives: bookArchiveNames,
          coverArchives: coverArchiveNames,
          annotations: includeAnnotations && totalAnn > 0 ? 'etc/annotations.7z' : null,
        },
      }, null, 2) + '\n', 'utf8');
      // Windows keeps the copied database locked until its read-only handle is
      // closed, so release it before removing the staging work directory.
      try { snapshotDb?.close(); } catch { /* ignore */ }
      snapshotDb = null;
      rmSync(workDir, { recursive: true, force: true });
      emitProgress(scanned, totalBooks, 'Публикация результата...', { phase: 'cleanup' });
      publishExport(outputDir, finalOutputDir);
      published = true;

    } finally {
      emitProgress(scanned, totalBooks, 'Очистка временных файлов...', { phase: 'cleanup' });
      try { snapshotDb?.close(); } catch { /* ignore */ }
      try { rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
      if (!published) {
        try { rmSync(outputDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }

    return {
      totalBooks: exported,
      totalFiles,
      totalCovers,
      totalAnnotations: totalAnn,
      skippedFiles,
      outputDir: finalOutputDir,
      durationMs: Date.now() - t0,
    };
  }
}
