import { spawn } from 'child_process';
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { basename, dirname, join } from 'path';
import { getImporter } from '@/services/importers';

const MAX_7Z_ARGUMENT_CHARS = 24_000;

export interface ExportFileCandidate {
  bookId: number;
  sourceType: string;
  sourceConfig: unknown;
  filePath: string;
  targetPath: string;
}

export interface StagedExportFile {
  bookId: number;
  targetPath: string;
  staged: boolean;
  error?: string;
}

interface InpxArchiveGroup {
  archivePath: string;
  candidates: ExportFileCandidate[];
}

function resolveDirectFilePath(sourceType: string, config: any, filePath: string): string | null {
  if (sourceType === 'filesystem') {
    const match = filePath.match(/^fs:\/\/\d+\/(.+)$/);
    return join(config.root_path, match ? match[1] : filePath);
  }

  if (sourceType === 'catalog_db') {
    const match = filePath.match(/^catalog_db:\/\/\d+\/(.+)$/);
    return join(config.books_path, match ? match[1] : filePath);
  }

  if (!/^[a-z_]+:\/\//i.test(filePath) && existsSync(filePath)) return filePath;
  return null;
}

function resolveInpxArchive(config: any, filePath: string): string | null {
  const match = filePath.match(/^inpx:\/\/\d+\/(.+?)\/(.+)$/);
  if (!match || !config?.archives_path) return null;
  const [, folder] = match;
  const zipPath = join(config.archives_path, `${folder}.zip`);
  if (existsSync(zipPath)) return zipPath;
  const sevenZPath = join(config.archives_path, `${folder}.7z`);
  return existsSync(sevenZPath) ? sevenZPath : null;
}

function inpxEntryName(filePath: string): string | null {
  const match = filePath.match(/^inpx:\/\/\d+\/.+?\/(.+)$/);
  return match?.[1] || null;
}

function linkOrCopy(sourcePath: string, targetPath: string): boolean {
  mkdirSync(dirname(targetPath), { recursive: true });
  rmSync(targetPath, { force: true });
  try {
    linkSync(sourcePath, targetPath);
    return true;
  } catch {
    try {
      copyFileSync(sourcePath, targetPath);
      return true;
    } catch {
      return false;
    }
  }
}

function chunkEntryNames(entries: string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let currentLength = 0;

  for (const entry of entries) {
    if (current.length > 0 && currentLength + entry.length + 1 > MAX_7Z_ARGUMENT_CHARS) {
      chunks.push(current);
      current = [];
      currentLength = 0;
    }
    current.push(entry);
    currentLength += entry.length + 1;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function extractArchiveEntries(params: {
  sevenZa: string;
  archivePath: string;
  entryNames: string[];
  outputDir: string;
  shouldCancel: () => boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const { sevenZa, archivePath, entryNames, outputDir, shouldCancel } = params;
  if (shouldCancel()) return { ok: false, error: 'Export cancelled' };
  mkdirSync(outputDir, { recursive: true });

  return new Promise((resolve) => {
    const child = spawn(
      sevenZa,
      ['e', archivePath, ...entryNames, `-o${outputDir}`, '-y', '-bsp0'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let tail = '';
    let cancelled = false;
    const cancellationWatcher = setInterval(() => {
      if (!shouldCancel() || cancelled) return;
      cancelled = true;
      child.kill();
    }, 200);
    const capture = (chunk: Buffer) => { tail = (tail + chunk.toString('utf8')).slice(-2_000); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('error', (error) => {
      clearInterval(cancellationWatcher);
      resolve({ ok: false, error: error.message });
    });
    child.on('close', (code) => {
      clearInterval(cancellationWatcher);
      if (cancelled) return resolve({ ok: false, error: 'Export cancelled' });
      // 7z can return 1 for a missing requested file while still extracting
      // the remaining entries. Callers inspect every expected output file.
      resolve({ ok: code === 0 || code === 1, error: code === 0 || code === 1 ? undefined : tail });
    });
  });
}

async function stageInpxArchiveGroup(params: {
  group: InpxArchiveGroup;
  sevenZa: string;
  stagingRoot: string;
  sequence: number;
  shouldCancel: () => boolean;
}): Promise<StagedExportFile[]> {
  const { group, sevenZa, stagingRoot, sequence, shouldCancel } = params;
  const extractDir = join(stagingRoot, `.extract-${sequence}`);
  const byEntryName = new Map<string, ExportFileCandidate[]>();
  for (const candidate of group.candidates) {
    const entryName = inpxEntryName(candidate.filePath);
    if (!entryName) continue;
    const matches = byEntryName.get(entryName) || [];
    matches.push(candidate);
    byEntryName.set(entryName, matches);
  }

  const errors = new Map<number, string>();
  try {
    for (const entryNames of chunkEntryNames([...byEntryName.keys()])) {
      const extracted = await extractArchiveEntries({
        sevenZa,
        archivePath: group.archivePath,
        entryNames,
        outputDir: extractDir,
        shouldCancel,
      });
      if (!extracted.ok) {
        for (const entryName of entryNames) {
          for (const candidate of byEntryName.get(entryName) || []) {
            errors.set(candidate.bookId, extracted.error || 'Archive extraction failed');
          }
        }
      }
      if (shouldCancel()) break;
    }

    return group.candidates.map((candidate) => {
      const entryName = inpxEntryName(candidate.filePath);
      const extractedPath = entryName ? join(extractDir, basename(entryName)) : '';
      if (errors.has(candidate.bookId)) {
        return { bookId: candidate.bookId, targetPath: candidate.targetPath, staged: false, error: errors.get(candidate.bookId) };
      }
      if (!extractedPath || !existsSync(extractedPath)) {
        return { bookId: candidate.bookId, targetPath: candidate.targetPath, staged: false, error: 'File is absent from archive' };
      }
      mkdirSync(dirname(candidate.targetPath), { recursive: true });
      rmSync(candidate.targetPath, { force: true });
      try {
        renameSync(extractedPath, candidate.targetPath);
        return { bookId: candidate.bookId, targetPath: candidate.targetPath, staged: true };
      } catch {
        return {
          bookId: candidate.bookId,
          targetPath: candidate.targetPath,
          staged: linkOrCopy(extractedPath, candidate.targetPath),
          error: 'Unable to move extracted file',
        };
      }
    });
  } finally {
    rmSync(extractDir, { recursive: true, force: true });
  }
}

async function stageFallback(candidate: ExportFileCandidate): Promise<StagedExportFile> {
  try {
    const importer = getImporter(candidate.sourceType as any);
    const content = await importer.getFileContent(candidate.sourceConfig as any, candidate.filePath);
    mkdirSync(dirname(candidate.targetPath), { recursive: true });
    writeFileSync(candidate.targetPath, content);
    return { bookId: candidate.bookId, targetPath: candidate.targetPath, staged: true };
  } catch (error) {
    return {
      bookId: candidate.bookId,
      targetPath: candidate.targetPath,
      staged: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Stage a set of book files with a bounded number of archive processes.
 * INPX entries sharing one source archive are extracted together; direct files
 * use a hard link when possible. The caller owns cleanup of staged targets.
 */
export async function stageFilesForExport(params: {
  candidates: ExportFileCandidate[];
  sevenZa: string;
  stagingRoot: string;
  shouldCancel: () => boolean;
}): Promise<Map<number, StagedExportFile>> {
  const { candidates, sevenZa, stagingRoot, shouldCancel } = params;
  mkdirSync(stagingRoot, { recursive: true });
  const results = new Map<number, StagedExportFile>();
  const inpxGroups = new Map<string, InpxArchiveGroup>();
  const fallback: ExportFileCandidate[] = [];

  for (const candidate of candidates) {
    if (shouldCancel()) {
      results.set(candidate.bookId, { bookId: candidate.bookId, targetPath: candidate.targetPath, staged: false, error: 'Export cancelled' });
      continue;
    }
    const config = candidate.sourceConfig as any;
    const directPath = resolveDirectFilePath(candidate.sourceType, config, candidate.filePath);
    if (directPath) {
      results.set(candidate.bookId, {
        bookId: candidate.bookId,
        targetPath: candidate.targetPath,
        staged: linkOrCopy(directPath, candidate.targetPath),
        error: 'Direct file is unavailable',
      });
      continue;
    }
    if (candidate.sourceType === 'inpx') {
      const archivePath = resolveInpxArchive(config, candidate.filePath);
      if (!archivePath) {
        results.set(candidate.bookId, { bookId: candidate.bookId, targetPath: candidate.targetPath, staged: false, error: 'INPX archive is unavailable' });
        continue;
      }
      const group = inpxGroups.get(archivePath) || { archivePath, candidates: [] };
      group.candidates.push(candidate);
      inpxGroups.set(archivePath, group);
      continue;
    }
    fallback.push(candidate);
  }

  let sequence = 0;
  for (const group of inpxGroups.values()) {
    if (shouldCancel()) break;
    const staged = await stageInpxArchiveGroup({
      group,
      sevenZa,
      stagingRoot,
      sequence: sequence++,
      shouldCancel,
    });
    for (const result of staged) results.set(result.bookId, result);
  }

  for (const candidate of fallback) {
    if (shouldCancel()) break;
    results.set(candidate.bookId, await stageFallback(candidate));
  }

  return results;
}
