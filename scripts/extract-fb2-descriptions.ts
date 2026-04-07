/**
 * Extract FB2 descriptions from INPX archives.
 *
 * For each book archive referenced in the INPX file, opens the corresponding
 * ZIP or 7z archive, extracts <annotation> from each FB2, and writes a 7z
 * archive under ./description/<archiveName>.7z containing JSON files named
 * <bookFileName>.json with the extracted metadata.
 *
 * Usage:
 *   npx tsx scripts/extract-fb2-descriptions.ts <inpx_file> <archives_path> [output_dir]
 *
 * Env vars:
 *   CONCURRENCY      — parallel folders          (default: 3)
 *   FILE_CONCURRENCY — parallel files per folder (default: 64)
 *   PACK_CONCURRENCY — parallel 7za pack calls   (default: 1)
 */

import { readFile, mkdir, writeFile, rm } from 'fs/promises';
import { existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { tmpdir } from 'os';
import { randomBytes } from 'crypto';
import { BlobReader, ZipReader, Uint8ArrayWriter, TextWriter } from '@zip.js/zip.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);

// ─── CLI args ─────────────────────────────────────────────────────────────────

const [,, inpxFile, archivesPath, outputDirArg] = process.argv;

if (!inpxFile || !archivesPath) {
  console.error('Usage: npx tsx scripts/extract-fb2-descriptions.ts <inpx_file> <archives_path> [output_dir]');
  process.exit(1);
}
if (!existsSync(inpxFile))    { console.error(`INPX file not found: ${inpxFile}`);      process.exit(1); }
if (!existsSync(archivesPath)){ console.error(`Archives path not found: ${archivesPath}`); process.exit(1); }

const outputDir        = outputDirArg ?? join(process.cwd(), 'description');
const FOLDER_CONCURRENCY = parseInt(process.env.CONCURRENCY      ?? '3',  10);
const FILE_CONCURRENCY   = parseInt(process.env.FILE_CONCURRENCY ?? '16', 10);
const PACK_CONCURRENCY   = parseInt(process.env.PACK_CONCURRENCY ?? '1',  10);

// ─── 7zip-bin path (cached — import resolved once) ───────────────────────────

let _7zaPath: string | undefined;
async function get7zaPath(): Promise<string> {
  if (!_7zaPath) _7zaPath = (await import('7zip-bin')).path7za;
  return _7zaPath;
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface BookEntry {
  fileName: string;
  extension: string;
  title: string;
  authors: string[];
  series: string;
  seriesNumber: number;
  language: string;
  year: number | null;
  genres: string[];
  keywords: string[];
  libId: string;
  isDeleted: boolean;
}

interface DescriptionJson {
  libId: string;
  fileName: string;
  title: string;
  authors: string[];
  series: string;
  seriesNumber: number;
  language: string;
  year: number | null;
  genres: string[];
  keywords: string[];
  description: string | null;
}

// ─── INPX parsing — single pass ───────────────────────────────────────────────

const FIELD_SEP  = '\x04';
const AUTHOR_SEP = ':';
const NAME_SEP   = ',';

function parseInpxLine(line: string): BookEntry | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  const f = trimmed.split(FIELD_SEP);
  if (f.length < 8) return null;

  const authors = (f[0] || '').split(AUTHOR_SEP).filter(Boolean)
    .map(a => a.split(NAME_SEP).filter(Boolean).join(' ').trim())
    .filter(Boolean);

  const genres       = (f[1] || '').split(':').filter(Boolean);
  const title        = f[2] || '';
  const series       = f[3] || '';
  const seriesNumber = parseInt(f[4] || '0', 10) || 0;
  const fileName     = f[5] || '';
  const libId        = f[7] || '';
  const isDeleted    = (f[8] || '') === '1';
  const extension    = (f[9] || 'fb2').toLowerCase();
  const language     = (f[11] || '').toLowerCase();
  const keywords     = (f[13] || '').split(',').map(k => k.trim()).filter(Boolean);
  const year         = f[14] ? parseInt(f[14], 10) || null : null;

  if (!title || !libId || !fileName) return null;

  return { fileName, extension, title, authors, series, seriesNumber,
           language, year, genres, keywords, libId, isDeleted };
}

/**
 * Load INPX in a single pass.
 * Returns folder → entries map and total book count.
 * Replaces the previous two-pass approach (countInpxEntries + extractInpxFolders).
 */
async function loadInpx(
  inpxPath: string,
): Promise<{ folders: Map<string, BookEntry[]>; totalBooks: number }> {
  const data    = await readFile(inpxPath);
  const blob    = new Blob([new Uint8Array(data)]);
  const reader  = new ZipReader(new BlobReader(blob));
  const result  = new Map<string, BookEntry[]>();
  let totalBooks = 0;

  try {
    const zipEntries = await reader.getEntries();

    for (const entry of zipEntries) {
      if (entry.directory) continue;
      if (!entry.filename.toLowerCase().endsWith('.inp')) continue;
      if (!('getData' in entry)) continue;

      const content = await (entry as any).getData(new TextWriter('utf-8'));
      const folder  = entry.filename.replace(/\.inp$/i, '');
      const entries: BookEntry[] = [];

      for (const line of content.split('\n')) {
        const rec = parseInpxLine(line);
        if (rec && !rec.isDeleted && rec.extension === 'fb2') entries.push(rec);
      }

      if (entries.length > 0) {
        result.set(folder, entries);
        totalBooks += entries.length;
      }
    }
  } finally {
    await reader.close();
  }

  return { folders: result, totalBooks };
}

// ─── FB2 annotation extraction ────────────────────────────────────────────────

const ANNO_OPEN  = Buffer.from('<annotation');   // search bytes — no string alloc
const ANNO_CLOSE = Buffer.from('</annotation>');
const ANNO_LIMIT = 512 * 1024;                   // give up past 512 KB

function extractAnnotation(fb2: Buffer): string | null {
  // Native C memmem search — zero string allocation if tag is absent (common case)
  const openPos = fb2.indexOf(ANNO_OPEN);
  if (openPos === -1 || openPos > ANNO_LIMIT) return null;

  const closePos = fb2.indexOf(ANNO_CLOSE, openPos);
  if (closePos === -1 || closePos > ANNO_LIMIT) return null;

  // Convert only the narrow range [0 … end-of-closing-tag] to string
  const text  = fb2.toString('utf8', 0, closePos + ANNO_CLOSE.length);
  const match = text.match(/<annotation[^>]*>([\s\S]*?)<\/annotation>/i);
  if (!match) return null;

  const plain = match[1]
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g,  '<').replace(/&gt;/g,   '>')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/\s+/g, ' ')
    .trim();

  return plain || null;
}

// ─── Archive helpers ──────────────────────────────────────────────────────────

async function openZip(zipPath: string): Promise<{
  get(filename: string): Promise<Buffer | null>;
  close(): Promise<void>;
}> {
  const data    = await readFile(zipPath);
  const blob    = new Blob([new Uint8Array(data)]);
  const reader  = new ZipReader(new BlobReader(blob));
  const entries = await reader.getEntries();
  const map     = new Map(entries.filter(e => !e.directory).map(e => [e.filename, e]));

  return {
    async get(filename: string): Promise<Buffer | null> {
      const entry = map.get(filename);
      if (!entry || !('getData' in entry)) return null;
      const bytes = await (entry as any).getData(new Uint8ArrayWriter());
      return Buffer.from(bytes);
    },
    close: () => reader.close(),
  };
}

async function readFrom7z(archivePath: string, filename: string): Promise<Buffer | null> {
  try {
    const p7z = await get7zaPath();
    const { stdout } = await execFileAsync(p7z, ['e', archivePath, filename, '-so'], {
      encoding: 'buffer',
      maxBuffer: 64 * 1024 * 1024,
    }) as { stdout: Buffer; stderr: Buffer };
    return stdout.length > 0 ? stdout : null;
  } catch { return null; }
}

async function packTo7z(sourceDir: string, outputArchive: string): Promise<void> {
  const p7z = await get7zaPath();
  await execFileAsync(p7z, [
    'a', '-mx=9', '-m0=PPMd', '-ms=1f',
    outputArchive,
    join(sourceDir, '*'),
  ], { encoding: 'buffer' });
}

// ─── Concurrency helpers ──────────────────────────────────────────────────────

class Semaphore {
  private slots: number;
  private readonly queue: (() => void)[] = [];
  constructor(max: number) { this.slots = max; }
  acquire(): Promise<void> {
    if (this.slots > 0) { this.slots--; return Promise.resolve(); }
    return new Promise(r => this.queue.push(r));
  }
  release(): void {
    const next = this.queue.shift();
    if (next) next(); else this.slots++;
  }
}

/**
 * Worker-pool: runs fn over items with exactly `workers` concurrent runners.
 * Creates only `workers` Promise objects (not items.length), minimising GC pressure.
 * Replaces the Promise.all(items.map(...)) + external Semaphore pattern.
 */
async function runPool<T>(
  items: T[],
  workers: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.slice(); // shallow copy — consumed by workers
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length) }, async () => {
      while (queue.length > 0) await fn(queue.shift()!);
    }),
  );
}

// ─── Progress ─────────────────────────────────────────────────────────────────

function fmtDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${s < 10 ? '0' : ''}${s}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// Faster than toLocaleString() — no locale lookup, simple thousands separator
function fmtNum(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

const PARTIAL = ' ▏▎▍▌▋▊▉█';
function makeBar(pct: number, width = 40): string {
  const total  = width * 8;
  const filled = Math.min(Math.round(pct * total), total);
  const full   = Math.floor(filled / 8);
  const frac   = filled % 8;
  return '█'.repeat(full) + (frac > 0 ? PARTIAL[frac] : '') + '░'.repeat(width - full - (frac > 0 ? 1 : 0));
}

class Progress {
  doneFolders = 0;
  doneBooks   = 0;
  withDesc    = 0;
  skipped     = 0;

  private realBooks = 0;
  private realStart: number | null = null;

  private readonly active = new Map<string, string>();
  private prevLines = 0;

  constructor(
    private readonly totalFolders: number,
    private readonly totalBooks: number,
    private readonly t0: number,
  ) {}

  private buildStatus(): string {
    const elapsed = Math.round((Date.now() - this.t0) / 1000);
    const pct     = this.totalBooks > 0 ? this.doneBooks / this.totalBooks : 0;
    const pctStr  = (pct * 100).toFixed(2).padStart(6);
    const bar     = makeBar(pct);

    let etaStr = 'ETA --';
    if (this.realStart !== null && this.realBooks > 0) {
      const rate   = this.realBooks / ((Date.now() - this.realStart) / 1000);
      const etaSec = Math.round((this.totalBooks - this.doneBooks) / rate);
      etaStr = `ETA ~${fmtDuration(Math.max(0, etaSec))}`;
    }

    const activeLines = [...this.active.entries()].map(([f, s]) => `  ⟳ ${f}  ${s}`).join('\n');

    return (
      `${'─'.repeat(70)}\n` +
      `  [${bar}] ${pctStr}%\n` +
      `  ${this.doneFolders}/${this.totalFolders} folders | ` +
      `${fmtNum(this.doneBooks)}/${fmtNum(this.totalBooks)} books | ` +
      `${fmtDuration(elapsed)} elapsed | ${etaStr}\n` +
      (activeLines ? activeLines + '\n' : '') +
      `${'─'.repeat(70)}\n`
    );
  }

  /**
   * Atomic redraw: build erase + new content in one string, write in a single
   * stdout.write() call so the terminal never sees an intermediate blank state.
   * Cursor is hidden for the duration (\x1b[?25l / \x1b[?25h) so it doesn't
   * visibly jump. \x1b[NF jumps up N lines in one escape; \x1b[0J clears
   * everything below — faster and simpler than N×line-clear.
   */
  private redraw(logLine?: string): void {
    const status   = this.buildStatus();
    const newLines = (status.match(/\n/g) ?? []).length;

    let out = '\x1b[?25l'; // hide cursor — no visible jump during transition

    if (this.prevLines > 0) {
      out += `\x1b[${this.prevLines}F`; // move cursor up N lines to start of status
      out += '\x1b[0J';                  // clear from cursor to end of screen (one op)
    }

    if (logLine !== undefined) out += logLine + '\n';

    out += status;
    out += '\x1b[?25h'; // restore cursor

    this.prevLines = newLines;
    process.stdout.write(out); // single write — terminal receives everything atomically
  }

  log(msg: string): void { this.redraw(msg); }

  setStage(folder: string, stage: string): void { this.active.set(folder, stage); }
  clearFolder(folder: string): void             { this.active.delete(folder); }

  addDone(folders: number, books: number, desc: number, wasProcessed: boolean): void {
    this.doneFolders += folders;
    this.doneBooks   += books;
    this.withDesc    += desc;
    if (wasProcessed && books > 0) {
      if (this.realStart === null) this.realStart = Date.now() - 1000;
      this.realBooks += books;
    }
    this.printOverall();
  }

  addSkipped(): void { this.skipped++; }

  printOverall(): void { this.redraw(); }
}

// ─── Process one folder ───────────────────────────────────────────────────────

async function processFolder(
  folder: string,
  entries: BookEntry[],
  progress: Progress,
  packSem: Semaphore,
): Promise<void> {
  const outputArchive = join(outputDir, `${folder}.7z`);

  if (existsSync(outputArchive)) {
    progress.log(`[SKIP] ${folder} (${entries.length} books, archive exists)`);
    progress.addDone(1, entries.length, 0, false);
    return;
  }

  const zipPath    = join(archivesPath, `${folder}.zip`);
  const sevenZPath = join(archivesPath, `${folder}.7z`);
  const srcPath    = existsSync(zipPath) ? zipPath : existsSync(sevenZPath) ? sevenZPath : null;

  if (!srcPath) {
    progress.log(`[MISS] ${folder} — archive not found`);
    progress.addSkipped();
    return;
  }

  const t1      = Date.now();
  const jsonDir = join(tmpdir(), `desc_${randomBytes(6).toString('hex')}`);
  const isZip   = srcPath.endsWith('.zip');

  try {
    await mkdir(jsonDir, { recursive: true });

    progress.log(`[PROC] ${folder} — ${entries.length} books`);

    const zip = isZip ? await openZip(srcPath) : null;
    let folderDesc = 0;
    let doneCount  = 0;
    const total    = entries.length;
    progress.setStage(folder, `0/${total}`);

    try {
      await runPool(entries, FILE_CONCURRENCY, async entry => {
        const filename    = `${entry.fileName}.fb2`;
        const fb2         = zip ? await zip.get(filename) : await readFrom7z(srcPath, filename);
        const description = fb2 ? extractAnnotation(fb2) : null;

        const json: DescriptionJson = {
          libId: entry.libId, fileName: entry.fileName,
          title: entry.title, authors: entry.authors,
          series: entry.series, seriesNumber: entry.seriesNumber,
          language: entry.language, year: entry.year,
          genres: entry.genres, keywords: entry.keywords,
          description,
        };
        await writeFile(join(jsonDir, `${entry.fileName}.json`), JSON.stringify(json), 'utf8');
        if (description) folderDesc++;
        progress.setStage(folder, `${++doneCount}/${total}`);
      });
    } finally {
      await zip?.close();
    }

    // Pack — limited concurrency to avoid saturating CPU with simultaneous PPMd
    progress.setStage(folder, 'waiting to pack...');
    await packSem.acquire();
    try {
      progress.setStage(folder, 'packing...');
      await packTo7z(jsonDir, outputArchive);
    } finally {
      packSem.release();
    }

    const took = fmtDuration(Math.round((Date.now() - t1) / 1000));
    progress.clearFolder(folder);
    progress.log(`[DONE] ${folder} — ${total} books, ${folderDesc} desc (${took})`);
    progress.addDone(1, total, folderDesc, true);

  } catch (err) {
    progress.clearFolder(folder);
    progress.log(`[ERR]  ${folder} — ${err}`);
    progress.addSkipped();
  } finally {
    await rm(jsonDir, { recursive: true, force: true });
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  await mkdir(outputDir, { recursive: true });
  console.log(`Output dir   : ${outputDir}`);
  console.log(`INPX file    : ${inpxFile}`);
  console.log(`Archives path: ${archivesPath}`);
  console.log(`Concurrency  : ${FOLDER_CONCURRENCY} folders × ${FILE_CONCURRENCY} files, ${PACK_CONCURRENCY} pack`);
  console.log();

  // Single INPX pass: count + collect entries simultaneously
  process.stdout.write('Loading INPX...\r');
  const { folders, totalBooks } = await loadInpx(inpxFile);
  const totalFolders = folders.size;
  console.log(`INPX: ${totalFolders} folders, ${fmtNum(totalBooks)} FB2 books\n`);

  const t0        = Date.now();
  const progress  = new Progress(totalFolders, totalBooks, t0);
  const folderSem = new Semaphore(FOLDER_CONCURRENCY);
  const packSem   = new Semaphore(PACK_CONCURRENCY);
  const pending: Promise<void>[] = [];

  const ticker = setInterval(() => progress.printOverall(), 250);

  for (const [folder, entries] of folders) {
    await folderSem.acquire();

    const p = processFolder(folder, entries, progress, packSem)
      .finally(() => folderSem.release());

    pending.push(p);
  }

  await Promise.all(pending);
  clearInterval(ticker);

  const elapsed = Math.round((Date.now() - t0) / 1000);
  progress.printOverall();
  console.log('═'.repeat(70));
  console.log(`Done in ${fmtDuration(elapsed)}`);
  console.log(`  Folders done       : ${progress.doneFolders}`);
  console.log(`  Folders skipped    : ${progress.skipped}`);
  console.log(`  Books processed    : ${fmtNum(progress.doneBooks)}`);
  console.log(`  With description   : ${fmtNum(progress.withDesc)}`);
  console.log(`  Without description: ${fmtNum(progress.doneBooks - progress.withDesc)}`);
  console.log(`  Output dir         : ${outputDir}`);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
