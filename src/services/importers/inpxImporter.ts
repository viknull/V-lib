import type { SourceConfig, InpxSourceConfig } from '@/types/library';
import type {
  BookImporter,
  ImportedBook,
  ValidationResult,
  ScanOptions,
  FileContentOptions,
  FileContentStream,
  ImportScanPlan,
  InpxEntryCheckpoint,
} from './types';
import {
  open7zEntryStream,
  openZipEntryStream,
  openZipEntryWithPrefixStream,
  readStreamToBuffer,
  resolvePathInRoot,
} from './fileStreaming';
import { iterateInpxEntries, readInpxCatalog } from '@/services/inpx/extractor';
import type { InpxFieldLayout, InpxManifestEntry } from '@/services/inpx/types';
import {
  createInpxFieldLayout,
  createLegacyInpxFieldLayout,
  parseInpxLine,
} from '@/services/inpx/parser';
import { mapGenres, getGenreGroup } from '@/services/inpx/genreMap';
import { sourceService } from '@/services/sourceService';
import { existsSync } from 'fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import { join, extname, basename } from 'path';
import { tmpdir } from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { restoreFb2Images } from '@/services/inpxImageRestoreService';
import type { InpxInpCache } from '@/types/library';
import { createHash } from 'node:crypto';
import { discoverInpxSidecars } from '@/services/inpx/sidecarDiscovery';

const execFileAsync = promisify(execFile);
const MAX_BUFFERED_BOOK_BYTES = 256 * 1024 * 1024;
const MAX_BUFFERED_COVER_BYTES = 32 * 1024 * 1024;
export const INPX_PIPELINE_VERSION = 2;
const DEFAULT_DELTA_MAX_ESTIMATED_BOOKS = 150_000;

type InpxEntryReason = 'new' | 'changed' | 'verify-legacy' | 'pipeline' | 'full';

interface PlannedInpxEntry {
  manifest: InpxManifestEntry;
  cache: InpxInpCache | null;
  reason: InpxEntryReason;
  estimatedBooks: number;
}

export interface InpxScanPlan extends ImportScanPlan {
  sourceType: 'inpx';
  entries: PlannedInpxEntry[];
  unchangedEntries: number;
  missingEntries: string[];
  cacheEnabled: boolean;
  estimatedBooks: number;
  verifiedLegacyEntries: number;
  changedLegacyEntries: number;
  archiveSize: number;
  archiveMtimeMs: number;
  fieldLayout?: InpxFieldLayout;
  structureHash: string;
}

function isInpxScanPlan(plan: ImportScanPlan | undefined): plan is InpxScanPlan {
  return plan?.sourceType === 'inpx' && Array.isArray((plan as InpxScanPlan).entries);
}

function normalizedEntryKey(value: string): string {
  return value.replace(/\.(inp|zip|7z|xml)$/i, '').toLocaleLowerCase('en-US');
}

function deltaBookThreshold(): number {
  const parsed = Number.parseInt(process.env.INPX_DELTA_MAX_BOOKS ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_DELTA_MAX_ESTIMATED_BOOKS;
}

function estimateBytesPerBook(cacheRows: InpxInpCache[]): number {
  let bytes = 0;
  let books = 0;
  for (const row of cacheRows) {
    if (!row.uncompressedSize || row.uncompressedSize <= 0 || !row.bookCount || row.bookCount <= 0) {
      continue;
    }
    bytes += row.uncompressedSize;
    books += row.bookCount;
  }
  if (bytes <= 0 || books <= 0) return 180;
  // Ignore corrupt cache outliers while retaining a source-specific estimate.
  return Math.min(2048, Math.max(64, bytes / books));
}

function estimateEntryBooks(
  manifest: InpxManifestEntry,
  cache: InpxInpCache | null,
  bytesPerBook: number,
): number {
  if (cache?.bookCount && cache.bookCount > 0) return cache.bookCount;
  return Math.max(1, Math.ceil(manifest.uncompressedSize / bytesPerBook));
}

function parseInpxVirtualFilePath(filePath: string): { folder: string; fileName: string } {
  const match = filePath.match(/^inpx:\/\/\d+\/(.+?)\/(.+)$/);
  if (!match) throw new Error(`Invalid INPX file path: ${filePath}`);
  return { folder: match[1], fileName: match[2] };
}

/** Parse annotation XML file, returns map of filename → annotation text */
function parseAnnotationsXml(xml: string): Map<string, string> {
  const result = new Map<string, string>();
  const fileRegex = /<file\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/file>/g;
  let match;
  while ((match = fileRegex.exec(xml)) !== null) {
    const filename = match[1];
    const content = match[2];
    const paragraphs: string[] = [];
    const pRegex = /<p>([\s\S]*?)<\/p>/g;
    let pMatch;
    while ((pMatch = pRegex.exec(content)) !== null) {
      const text = pMatch[1].trim();
      if (text) paragraphs.push(text);
    }
    if (paragraphs.length > 0) {
      result.set(filename, paragraphs.join('\n'));
    }
  }
  return result;
}

interface InpxAnnotationProvider {
  get(folder: string): Promise<Map<string, string> | undefined>;
  dispose(): Promise<void>;
}

const EMPTY_ANNOTATION_PROVIDER: InpxAnnotationProvider = {
  async get() { return undefined; },
  async dispose() {},
};

class ExtractedAnnotationProvider implements InpxAnnotationProvider {
  private activeKey: string | null = null;
  private activeAnnotations: Map<string, string> | undefined;

  constructor(
    private readonly tmpDir: string,
    private readonly filesByFolder: ReadonlyMap<string, string>,
  ) {}

  async get(folder: string): Promise<Map<string, string> | undefined> {
    const key = normalizedEntryKey(folder);
    if (this.activeKey === key) return this.activeAnnotations;

    this.activeKey = key;
    this.activeAnnotations = undefined;
    const file = this.filesByFolder.get(key);
    if (!file) return undefined;

    try {
      const xml = await readFile(file, 'utf-8');
      this.activeAnnotations = parseAnnotationsXml(xml);
      return this.activeAnnotations;
    } catch {
      return undefined;
    }
  }

  async dispose(): Promise<void> {
    this.activeAnnotations = undefined;
    await rm(this.tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Extract selected annotation XML files once, but parse only the current INPX
 * folder. This bounds heap use by one XML/map instead of retaining the entire
 * (often multi-gigabyte when decompressed) annotation collection.
 */
async function prepareAnnotations(
  annotationsPath: string | undefined,
  folders: ReadonlySet<string>,
  log: (msg: string) => void,
): Promise<InpxAnnotationProvider> {
  if (folders.size === 0 || !annotationsPath || !existsSync(annotationsPath)) return EMPTY_ANNOTATION_PROVIDER;

  log(`preparing annotations for ${folders.size} changed archive folders...`);
  const { path7za } = await import('7zip-bin');
  const tmpDir = join(tmpdir(), `book-lib-ann-${Date.now()}`);
  await mkdir(tmpDir, { recursive: true });

  try {
    let selectedPaths: string[] | null = null;
    try {
      const { stdout } = await execFileAsync(path7za, ['l', '-slt', annotationsPath], {
        maxBuffer: 64 * 1024 * 1024,
      });
      const wanted = new Set([...folders].map(normalizedEntryKey));
      selectedPaths = [...stdout.matchAll(/^Path = (.+)$/gm)]
        .map((match) => match[1].trim())
        .filter((entryPath) => wanted.has(normalizedEntryKey(basename(entryPath))));
    } catch (error) {
      log(`WARNING: failed to list annotations, falling back to full extraction: ${error}`);
    }

    if (selectedPaths && selectedPaths.length === 0) {
      await rm(tmpDir, { recursive: true, force: true });
      return EMPTY_ANNOTATION_PROVIDER;
    }

    // A 7-Zip listfile avoids the Windows command-line limit and, crucially,
    // extracts a solid archive in one pass instead of reopening it per 100
    // annotation entries.
    const listFileName = 'selected-annotations.lst';
    const listFilePath = join(tmpDir, listFileName);
    const selectionArgs: string[] = [];
    if (selectedPaths) {
      await writeFile(listFilePath, selectedPaths.join('\n'), 'utf-8');
      selectionArgs.push(`@${listFilePath}`, '-scsUTF-8');
    }
    await execFileAsync(path7za, [
      'e', annotationsPath, ...selectionArgs, `-o${tmpDir}`, '-y',
    ], { maxBuffer: 64 * 1024 * 1024 });

    const files = (await readdir(tmpDir)).filter((file) => file !== listFileName);
    const filesByFolder = new Map(
      files.map((file) => [normalizedEntryKey(file), join(tmpDir, file)] as const),
    );
    log(`annotation files prepared: ${filesByFolder.size} changed archive folders`);
    return new ExtractedAnnotationProvider(tmpDir, filesByFolder);
  } catch (err) {
    log(`WARNING: failed to load annotations: ${err}`);
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    return EMPTY_ANNOTATION_PROVIDER;
  }
}

export class InpxImporter implements BookImporter {
  readonly type = 'inpx';

  async validate(config: SourceConfig): Promise<ValidationResult> {
    const c = config as InpxSourceConfig;
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!c.inpx_file) {
      errors.push('inpx_file is required');
    } else if (!existsSync(c.inpx_file)) {
      errors.push(`inpx_file not found: ${c.inpx_file}`);
    }

    if (!c.archives_path) {
      errors.push('archives_path is required');
    } else if (!existsSync(c.archives_path)) {
      errors.push(`archives_path not found: ${c.archives_path}`);
    }

    if (c.covers_archive && !existsSync(c.covers_archive)) {
      warnings.push(`covers_archive not found: ${c.covers_archive}`);
    }

    if (c.covers_path && !existsSync(c.covers_path)) {
      warnings.push(`covers_path not found: ${c.covers_path}`);
    }

    return { valid: errors.length === 0, errors, warnings };
  }

  async prepareScan(sourceId: number, config: SourceConfig, options?: ScanOptions): Promise<InpxScanPlan> {
    const c = config as InpxSourceConfig;
    options?.onStage?.('Проверка состава INPX...');

    const beforeStat = await stat(c.inpx_file);
    const { manifest, meta } = await readInpxCatalog(c.inpx_file);
    const fieldLayout = createInpxFieldLayout(meta.structureInfo);
    const structureHash = (fieldLayout ?? createLegacyInpxFieldLayout()).fingerprint;
    const hasScopedOptions = Boolean(
      options?.limit || options?.languages?.length || options?.formats?.length,
    );
    // A scoped/partial run must never advance the canonical entry cache: a
    // later unfiltered update still needs to see every omitted record.
    const cacheEnabled = !hasScopedOptions;
    const incremental = options?.incremental === true && cacheEnabled;
    const cachedRows = cacheEnabled ? sourceService.getInpxCache(sourceId) : [];
    const cache = new Map(cachedRows.map((row) => [normalizedEntryKey(row.inpFilename), row]));
    const manifestKeys = new Set<string>();
    let entries: PlannedInpxEntry[] = [];
    let unchangedEntries = 0;

    for (const item of manifest) {
      const key = normalizedEntryKey(item.filename);
      manifestKeys.add(key);
      const cached = cache.get(key) ?? null;

      if (!incremental) {
        entries.push({ manifest: item, cache: cached, reason: 'full', estimatedBooks: 0 });
        continue;
      }
      if (!cached) {
        entries.push({ manifest: item, cache: null, reason: 'new', estimatedBooks: 0 });
        continue;
      }
      if (cached.entryCrc32 == null || cached.uncompressedSize == null) {
        entries.push({ manifest: item, cache: cached, reason: 'verify-legacy', estimatedBooks: 0 });
        continue;
      }
      if (
        cached.pipelineVersion !== INPX_PIPELINE_VERSION
        || cached.structureHash !== structureHash
      ) {
        entries.push({ manifest: item, cache: cached, reason: 'pipeline', estimatedBooks: 0 });
        continue;
      }
      if (
        cached.entryCrc32 === item.crc32
        && cached.uncompressedSize === item.uncompressedSize
      ) {
        unchangedEntries++;
        continue;
      }
      entries.push({ manifest: item, cache: cached, reason: 'changed', estimatedBooks: 0 });
    }

    // Resolve legacy SHA-only cache rows before the runner selects delta or
    // bulk mode. Deferring this until scan() can turn a seemingly small delta
    // into a full-catalog rewrite while all read indexes remain online.
    const legacyEntries = entries.filter((entry) => entry.reason === 'verify-legacy');
    const preflightCheckpoints: InpxEntryCheckpoint[] = [];
    let verifiedLegacyEntries = 0;
    let changedLegacyEntries = 0;
    if (legacyEntries.length > 0) {
      options?.onStage?.('Однократная проверка старого кэша INPX...');
      const legacyByPath = new Map(legacyEntries.map((entry) => [entry.manifest.entryPath, entry]));
      const seenPaths = new Set<string>();
      for await (const entry of iterateInpxEntries(c.inpx_file, new Set(legacyByPath.keys()))) {
        const planned = legacyByPath.get(entry.entryPath!);
        if (!planned) continue;
        seenPaths.add(entry.entryPath!);
        if (planned.cache?.contentHash === entry.contentHash) {
          verifiedLegacyEntries++;
          preflightCheckpoints.push(this.createCheckpoint(
            entry,
            planned.cache.bookCount,
            0,
            structureHash,
            planned.cache.inpFilename,
          ));
        } else {
          planned.reason = 'changed';
          changedLegacyEntries++;
        }
      }
      if (seenPaths.size !== legacyEntries.length) {
        throw new Error(
          `Failed to verify ${legacyEntries.length - seenPaths.size} legacy INPX cache entries`,
        );
      }
      entries = entries.filter((entry) => entry.reason !== 'verify-legacy');
    }

    const afterStat = await stat(c.inpx_file);
    if (beforeStat.size !== afterStat.size || beforeStat.mtimeMs !== afterStat.mtimeMs) {
      throw new Error('INPX file is still changing; wait for copying to finish and retry');
    }

    // INPX feeds are append-oriented. Absence from a newer container is only
    // reported here; destructive reconciliation belongs to a separate full
    // sync mode and must not run during ordinary updates.
    const missingEntries = cachedRows
      .filter((row) => !manifestKeys.has(normalizedEntryKey(row.inpFilename)))
      .map((row) => row.inpFilename);
    const bytesPerBook = estimateBytesPerBook(cachedRows);
    for (const entry of entries) {
      entry.estimatedBooks = estimateEntryBooks(entry.manifest, entry.cache, bytesPerBook);
    }
    const counts = entries.reduce<Record<InpxEntryReason, number>>((result, entry) => {
      result[entry.reason]++;
      return result;
    }, { new: 0, changed: 0, 'verify-legacy': 0, pipeline: 0, full: 0 });
    const estimatedBooks = entries.reduce((total, entry) => total + entry.estimatedBooks, 0);
    const mode = incremental && estimatedBooks <= deltaBookThreshold() ? 'delta' : 'bulk';
    const missingNote = missingEntries.length > 0
      ? `, ${missingEntries.length} отсутствуют в новом контейнере (не удаляются)`
      : '';
    const summary = incremental
      ? `INPX: ${counts.new} новых, ${counts.changed} изменённых, `
        + `${verifiedLegacyEntries} legacy fingerprint подтверждены, ${unchangedEntries} без изменений`
        + missingNote
      : `INPX: полная обработка ${entries.length} файлов .inp`;

    return {
      sourceType: 'inpx',
      mode,
      isEmpty: entries.length === 0,
      totalItems: estimatedBooks || undefined,
      summary,
      preflightCheckpoints,
      entries,
      unchangedEntries,
      missingEntries,
      cacheEnabled,
      estimatedBooks,
      verifiedLegacyEntries,
      changedLegacyEntries,
      archiveSize: afterStat.size,
      archiveMtimeMs: afterStat.mtimeMs,
      fieldLayout: fieldLayout ?? undefined,
      structureHash,
    };
  }

  async *scan(
    sourceId: number,
    config: SourceConfig,
    options?: ScanOptions,
    preparedPlan?: ImportScanPlan,
  ): AsyncGenerator<ImportedBook> {
    const c = config as InpxSourceConfig;

    const t0 = Date.now();
    const log = (msg: string) => {
      const s = Math.floor((Date.now() - t0) / 1000);
      const ts = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
      console.log(`[INPX] ${ts} — ${msg}`);
    };

    const plan = isInpxScanPlan(preparedPlan)
      ? preparedPlan
      : await this.prepareScan(sourceId, config, options);
    if (plan.isEmpty) {
      log(plan.summary ?? 'no changed inp files');
      return;
    }

    const currentStat = await stat(c.inpx_file);
    if (currentStat.size !== plan.archiveSize || currentStat.mtimeMs !== plan.archiveMtimeMs) {
      throw new Error('INPX file changed after preflight; restart the update');
    }

    log(plan.summary ?? `${plan.entries.length} inp files to process`);
    const entriesToProcess = plan.entries;

    if (entriesToProcess.length === 0) {
      log(`done — ${plan.verifiedLegacyEntries} legacy fingerprints verified, no books reloaded`);
      return;
    }

    const processingStat = await stat(c.inpx_file);
    if (processingStat.size !== plan.archiveSize || processingStat.mtimeMs !== plan.archiveMtimeMs) {
      throw new Error('INPX file changed during cache verification; restart the update');
    }

    const selectedPaths = new Set(entriesToProcess.map((entry) => entry.manifest.entryPath));
    const folders = new Set(entriesToProcess.map((entry) => entry.manifest.filename));
    const annotations = await prepareAnnotations(
      discoverInpxSidecars(c).annotations,
      folders,
      log,
    );
    const plannedByPath = new Map(entriesToProcess.map((entry) => [entry.manifest.entryPath, entry]));
    const recordHashLookup = entriesToProcess.some((entry) => entry.reason === 'changed')
      ? sourceService.createInpxRecordHashLookup(sourceId)
      : null;

    options?.onStage?.('Импорт новых и изменённых книг...');

    let processed = 0;
    let inpCount = 0;
    let progressUnits = 0;
    let completedProgressUnits = 0;
    const totalProgressUnits = Math.max(1, plan.estimatedBooks);
    let lastLogTime = Date.now();
    let limitReached = false;
    options?.onProgress?.(0, totalProgressUnits);

    try {
      for await (const entry of iterateInpxEntries(c.inpx_file, selectedPaths)) {
        const planned = plannedByPath.get(entry.entryPath!);
        if (!planned) continue;

        const { filename: folder, content, contentHash } = entry;
        const folderAnnotations = await annotations.get(folder);
        inpCount++;
        const lines = content.split('\n').filter((line) => line.trim().length > 0);
        let scannedEntryLines = 0;

      let inpBookCount = 0;
      let parseErrors = 0;
      for (const line of lines) {
        scannedEntryLines++;
        if (scannedEntryLines % 128 === 0) {
          progressUnits = Math.min(
            totalProgressUnits,
            Math.round(
              completedProgressUnits
                + planned.estimatedBooks * scannedEntryLines / Math.max(1, lines.length),
            ),
          );
          options?.onProgress?.(progressUnits, totalProgressUnits);
        }
        if (options?.limit && processed >= options.limit) {
          limitReached = true;
          break;
        }

        try {
          const record = parseInpxLine(line, folder, plan.fieldLayout);
          if (!record || !record.title) {
            if (!line.trimStart().startsWith('#')) parseErrors++;
            continue;
          }

          // Skip deleted records
          if (record.isDeleted) continue;

          inpBookCount++;
          const recordHash = createHash('sha256').update(line.trim()).digest('hex');
          if (
            planned.reason === 'changed'
            && recordHashLookup?.(folder, record.libId) === recordHash
          ) {
            continue;
          }

          // Format filter
          const format = record.extension.toLowerCase();
          if (options?.formats && !options.formats.includes(format.toUpperCase())) continue;

          // Language filter
          if (options?.languages && record.language && !options.languages.includes(record.language.toLowerCase())) continue;

          const authorNames = record.authors
            .map(a => [a.lastName, a.firstName, a.middleName].filter(Boolean).join(' '))
            .filter(Boolean);

          const genres = mapGenres(record.genres);
          const virtualPath = `inpx://${sourceId}/${folder}/${record.fileName}.${record.extension}`;

          const fileKey = `${record.fileName}.${record.extension}`;
          const description = folderAnnotations?.get(fileKey);

          const book: ImportedBook = {
            title: record.title,
            authors: authorNames,
            year: record.year || undefined,
            description,
            language: record.language || undefined,
            series: record.series || undefined,
            seriesIndex: record.seriesNumber || undefined,
            genres,
            genreFb2Codes: record.genres,
            genreGroups: record.genres.map(g => getGenreGroup(g)).filter(Boolean) as string[],
            keywords: record.keywords || [],
            format: record.extension.toLowerCase(),
            filePath: virtualPath,
            fileSize: record.size || undefined,
            rating: record.rate ?? undefined,
            sourceMetadata: {
              libId: record.libId,
              folder,
              filename: record.fileName,
              extension: record.extension,
              insideNo: record.insideNo,
              rate: record.rate,
              recordHash,
            },
          };

          processed++;

          yield book;
        } catch {
          parseErrors++;
        }
      }

      completedProgressUnits += limitReached
        ? planned.estimatedBooks * scannedEntryLines / Math.max(1, lines.length)
        : planned.estimatedBooks;
      progressUnits = Math.min(totalProgressUnits, completedProgressUnits);
      options?.onProgress?.(progressUnits, totalProgressUnits);

      // The runner awaits this callback only after committing every yielded
      // book from the entry. This ordering prevents a cancelled/crashed import
      // from hiding records behind an advanced cache fingerprint.
      if (!limitReached && plan.cacheEnabled && options?.onCheckpoint) {
        await options.onCheckpoint(this.createCheckpoint(
          { ...entry, contentHash },
          inpBookCount,
          parseErrors,
          plan.structureHash,
          planned.cache?.inpFilename ?? folder,
        ));
      }

      // Periodic log (every 10s) with %, speed, ETA
      const now = Date.now();
      if (now - lastLogTime >= 10000) {
        const elapsed = (now - t0) / 1000;
        const speed = elapsed > 0 ? processed / elapsed : 0;
        const pct = Math.min(100, Math.round(progressUnits / totalProgressUnits * 100));
        const etaSec = progressUnits > 0
          ? Math.max(0, Math.round(elapsed * (totalProgressUnits - progressUnits) / progressUnits))
          : 0;
        const etaStr = etaSec > 60 ? `${Math.floor(etaSec / 60)}m ${etaSec % 60}s` : `${etaSec}s`;
        log(
          `inp #${inpCount}/${entriesToProcess.length} | ${processed.toLocaleString()} books | ${pct}% | ` +
          `${Math.round(speed).toLocaleString()} кн/с | ETA ~${etaStr}`
        );
        lastLogTime = now;
      }

        if (limitReached) break;
      }
    } finally {
      await annotations.dispose();
    }
    log(
      `done — ${inpCount} inp files processed, ${plan.verifiedLegacyEntries} legacy fingerprints verified, `
      + `${processed.toLocaleString()} books yielded`,
    );
  }

  private createCheckpoint(
    entry: {
      filename: string;
      entryPath?: string;
      contentHash: string;
      crc32?: number;
      compressedSize?: number;
      uncompressedSize?: number;
    },
    bookCount: number,
    errorCount: number,
    structureHash: string,
    inpFilename = entry.filename,
  ): InpxEntryCheckpoint {
    return {
      type: 'inpx-entry',
      inpFilename,
      entryPath: entry.entryPath ?? `${entry.filename}.inp`,
      contentHash: entry.contentHash,
      bookCount,
      entryCrc32: entry.crc32 ?? 0,
      compressedSize: entry.compressedSize ?? 0,
      uncompressedSize: entry.uncompressedSize ?? 0,
      pipelineVersion: INPX_PIPELINE_VERSION,
      structureHash,
      errorCount,
    };
  }

  async getFileContent(config: SourceConfig, filePath: string, options?: FileContentOptions): Promise<Buffer> {
    const c = config as InpxSourceConfig;
    const { folder, fileName } = parseInpxVirtualFilePath(filePath);

    // Try ZIP archive first
    const zipPath = resolvePathInRoot(c.archives_path, `${folder}.zip`);

    let zipError: unknown;
    if (existsSync(zipPath)) {
      try {
        const { stream } = await openZipEntryStream(zipPath, fileName);
        const data = await readStreamToBuffer(stream, MAX_BUFFERED_BOOK_BYTES);
        return this.maybeRestoreImages(data, c, folder, fileName, options);
      } catch (error) {
        zipError = error;
      }
    }

    // Try 7z archive
    const sevenZPath = resolvePathInRoot(c.archives_path, `${folder}.7z`);

    if (existsSync(sevenZPath)) {
      try {
        const { stream } = await open7zEntryStream(sevenZPath, fileName);
        const data = await readStreamToBuffer(stream, MAX_BUFFERED_BOOK_BYTES);
        return this.maybeRestoreImages(data, c, folder, fileName, options);
      } catch (err) {
        throw new Error(`Failed to extract "${fileName}" from 7z archive: ${err}`);
      }
    }

    if (zipError) throw zipError;
    throw new Error(`File not found in archive: ${filePath}`);
  }

  async getFileStream(config: SourceConfig, filePath: string): Promise<FileContentStream | null> {
    const c = config as InpxSourceConfig;
    const { folder, fileName } = parseInpxVirtualFilePath(filePath);

    // Image restoration changes the XML body, so the current FB2 pipeline must
    // retain its buffered implementation. Other formats can flow directly.
    if (extname(fileName).toLowerCase() === '.fb2') return null;

    const zipPath = resolvePathInRoot(c.archives_path, `${folder}.zip`);
    if (existsSync(zipPath)) return openZipEntryStream(zipPath, fileName);

    const sevenZPath = resolvePathInRoot(c.archives_path, `${folder}.7z`);
    if (existsSync(sevenZPath)) return open7zEntryStream(sevenZPath, fileName);

    throw new Error(`File not found in archive: ${filePath}`);
  }

  /**
   * For FB2 files: restores images from covers/ and images/ archives.
   * For other formats: returns the buffer unchanged.
   */
  private async maybeRestoreImages(
    content: Buffer,
    c: InpxSourceConfig,
    folder: string,
    fileName: string,
    options?: FileContentOptions,
  ): Promise<Buffer> {
    const ext = extname(fileName).slice(1).toLowerCase();
    if (ext !== 'fb2') return content;

    const bookId = basename(fileName, extname(fileName));
    return restoreFb2Images(content, {
      archivesPath: c.archives_path,
      folder,
      bookId,
      coversPath: c.covers_path,
      imagesPath: c.images_path,
      includeCover: options?.includeCover ?? false,
    });
  }

  async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
    const c = config as InpxSourceConfig;

    if (!c.covers_archive) return null;

    // Try to find cover in covers archive
    // Typical naming: {libId}.jpg or {md5}.jpg
    const libId = book.sourceMetadata?.libId;
    if (!libId) return null;

    if (existsSync(c.covers_archive)) {
      try {
        const { stream } = await openZipEntryWithPrefixStream(c.covers_archive, libId);
        return await readStreamToBuffer(stream, MAX_BUFFERED_COVER_BYTES);
      } catch { /* cover extraction failed */ }
    }

    return null;
  }
}
