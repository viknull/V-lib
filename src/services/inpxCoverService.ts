import { access } from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import { join } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const TAG = '[inpxCoverService]';

// ─── Archive index cache ──────────────────────────────────────────────────────
//
// Keeps one open ZipReader + FileHandle per archive path.
// Central directory is read once; subsequent requests for different entries
// in the same archive call entry.getData() directly without re-scanning.
//
// fs.FileHandle.read(buf, 0, len, position) with explicit position is safe
// for concurrent calls — each read is independent at the OS level.
//
// Archives idle longer than IDLE_CLOSE_MS are closed and evicted.

const IDLE_CLOSE_MS = 60_000;

interface ArchiveCacheEntry {
  entries: Map<string, any>; // filename → ZipEntry (zip.js object)
  zipReader: any;            // ZipReader instance (kept open)
  closeArchive: () => Promise<void>;
  lastUsed: number;
}

const archiveCache = new Map<string, ArchiveCacheEntry>();
const archiveInflight = new Map<string, Promise<ArchiveCacheEntry | null>>();

// Periodic cleanup: close archives idle for more than IDLE_CLOSE_MS
const cleanupTimer = setInterval(async () => {
  const now = Date.now();
  for (const [path, arc] of archiveCache) {
    if (now - arc.lastUsed > IDLE_CLOSE_MS) {
      archiveCache.delete(path);
      console.log(`${TAG} [archiveIndex] closing idle archive: ${path}`);
      await arc.closeArchive().catch(() => {});
    }
  }
}, 30_000);
// Don't keep the process alive just for cleanup
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

/**
 * Returns a cached ZipEntry for the given archive + entry name.
 * Opens the archive (reads central directory) at most once per path;
 * concurrent callers for the same archive share a single open operation.
 */
async function getOrOpenZipEntry(zipPath: string, entryName: string): Promise<any | null> {
  // Fast path: archive already open and indexed
  const cached = archiveCache.get(zipPath);
  if (cached) {
    cached.lastUsed = Date.now();
    const entry = cached.entries.get(entryName);
    if (!entry) console.log(`${TAG} [archiveIndex] entry "${entryName}" not in cached index`);
    return entry ?? null;
  }

  // Dedup: only one openZipArchive() per path at a time
  let pending = archiveInflight.get(zipPath);
  if (!pending) {
    console.log(`${TAG} [archiveIndex] opening archive: ${zipPath}`);
    pending = (async () => {
      try {
        const arc = await openZipArchive(zipPath);
        if (arc) archiveCache.set(zipPath, arc);
        return arc;
      } finally {
        archiveInflight.delete(zipPath);
      }
    })();
    archiveInflight.set(zipPath, pending);
  } else {
    console.log(`${TAG} [archiveIndex] waiting for in-flight open: ${zipPath}`);
  }

  const arc = await pending;
  if (!arc) return null;

  arc.lastUsed = Date.now();
  return arc.entries.get(entryName) ?? null;
}

// Lazily-created FileHandleReader class (defined after zip.js is imported so
// it can extend Reader<string>, which initialises internal zip.js properties
// that entry.getData() depends on — duck-typed objects miss these).
let FileHandleReaderClass: (new (path: string) => any) | null = null;

async function getFileHandleReaderClass(): Promise<new (path: string) => any> {
  if (FileHandleReaderClass) return FileHandleReaderClass;

  const zipLib = await import('@zip.js/zip.js');
  const { open } = await import('fs/promises');

  // Class is defined inside the async function so it can extend the
  // dynamically-imported Reader<string>.
  class FileHandleReader extends zipLib.Reader<string> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private fh: any = null;
    private readonly _path: string;

    constructor(path: string) {
      super(path);
      this._path = path;
    }

    async init(): Promise<void> {
      this.fh = await open(this._path, 'r');
      this.size = (await this.fh.stat()).size;
    }

    async readUint8Array(index: number, length: number): Promise<Uint8Array> {
      const buf = new Uint8Array(length);
      await this.fh.read(buf, 0, length, index);
      return buf;
    }

    async closeHandle(): Promise<void> {
      if (this.fh) {
        await this.fh.close().catch(() => {});
        this.fh = null;
      }
    }
  }

  FileHandleReaderClass = FileHandleReader;
  return FileHandleReaderClass;
}

async function openZipArchive(zipPath: string): Promise<ArchiveCacheEntry | null> {
  const { ZipReader } = await import('@zip.js/zip.js');
  const ReaderClass = await getFileHandleReaderClass();
  const fileReader = new ReaderClass(zipPath);
  const zipReader = new ZipReader(fileReader);

  try {
    const rawEntries = await zipReader.getEntries();
    const entries = new Map<string, any>();
    for (const entry of rawEntries) {
      if (!entry.directory) entries.set(entry.filename, entry);
    }

    console.log(`${TAG} [archiveIndex] indexed: ${zipPath} (${entries.size} entries)`);

    return {
      entries,
      zipReader,
      closeArchive: async () => {
        await zipReader.close().catch(() => {});
        await fileReader.closeHandle();
      },
      lastUsed: Date.now(),
    };
  } catch (err) {
    console.warn(`${TAG} failed to open/index ${zipPath}:`, err);
    await zipReader.close().catch(() => {});
    await fileReader.closeHandle?.();
    return null;
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Reads a cover image (JXL, no extension) from a per-folder cover archive.
 *
 * Archive layout:
 *   {coversPath}/{folder}.zip  (or .7z)
 *     └── {filename}           ← JXL file without extension
 *
 * First call per archive: reads ZIP central directory, caches open reader.
 * Subsequent calls: resolves entry from cached index, reads only entry data.
 *
 * @returns Raw JXL buffer, or null if not found
 */
export async function readCoverFromArchive(
  coversPath: string,
  folder: string,
  filename: string,
): Promise<Buffer | null> {
  const zipPath = join(coversPath, `${folder}.zip`);
  const sevenZPath = join(coversPath, `${folder}.7z`);

  // ZIP: skip pathExists() when archive is already open/inflight — saves one
  // network RTT per request for cached archives.
  const zipKnown = archiveCache.has(zipPath) || archiveInflight.has(zipPath);
  if (zipKnown || await pathExists(zipPath)) {
    if (!zipKnown) console.log(`${TAG} trying ZIP: ${zipPath} → entry "${filename}"`);
    const result = await readFromZip(zipPath, filename);
    if (result) {
      console.log(`${TAG} found in ZIP (${result.length} bytes)`);
      return result;
    }
    console.log(`${TAG} entry "${filename}" not found in ZIP`);
  } else {
    console.log(`${TAG} ZIP not found: ${zipPath}`);
  }

  if (await pathExists(sevenZPath)) {
    console.log(`${TAG} trying 7z: ${sevenZPath} → entry "${filename}"`);
    const result = await readFrom7z(sevenZPath, filename);
    if (result) {
      console.log(`${TAG} found in 7z (${result.length} bytes)`);
      return result;
    }
    console.log(`${TAG} entry "${filename}" not found in 7z`);
  } else {
    console.log(`${TAG} 7z not found: ${sevenZPath}`);
  }

  console.log(`${TAG} cover not found: folder="${folder}" filename="${filename}"`);
  return null;
}

// ─── Internal readers ─────────────────────────────────────────────────────────

async function readFromZip(zipPath: string, entryName: string): Promise<Buffer | null> {
  try {
    const entry = await getOrOpenZipEntry(zipPath, entryName);
    if (!entry) return null;

    const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
    const writer = new Uint8ArrayWriter();
    const data = await entry.getData(writer);
    return Buffer.from(data);
  } catch (err) {
    console.warn(`${TAG} ZIP read error for ${zipPath}/${entryName}:`, err);
    return null;
  }
}

async function readFrom7z(archivePath: string, entryName: string): Promise<Buffer | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { path7za } = require('7zip-bin') as { path7za: string };
    const { stdout } = await execFileAsync(path7za, ['e', archivePath, entryName, '-so'], {
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'buffer',
    });
    return stdout as unknown as Buffer;
  } catch (err) {
    console.warn(`${TAG} 7z read error for ${archivePath}/${entryName}:`, err);
    return null;
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function pathExists(p: string): Promise<boolean> {
  try { await access(p); return true; } catch { return false; }
}
