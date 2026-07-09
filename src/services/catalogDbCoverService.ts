import { access } from 'fs/promises';
import { join } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const TAG = '[catalogDbCover]';

// ─── Archive index cache ──────────────────────────────────────────────────────
//
// Keeps one open ZipReader + FileHandle per archive path.
// Central directory is read once; subsequent entry lookups are O(1) Map access.
// fs.FileHandle.read() with explicit position is safe for concurrent calls.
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
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

// Lazily-created FileHandleReader — extends zip.js Reader<string> so that
// entry.getData() can call readUint8Array() at arbitrary offsets without
// loading the entire archive into memory.
let FileHandleReaderClass: (new (path: string) => any) | null = null;

async function getFileHandleReaderClass(): Promise<new (path: string) => any> {
  if (FileHandleReaderClass) return FileHandleReaderClass;

  const zipLib = await import('@zip.js/zip.js');
  const { open } = await import('fs/promises');

  class FileHandleReader extends zipLib.Reader<string> {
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

/**
 * Returns a cached ZipEntry for the given archive + entry name.
 * Opens and indexes the archive at most once per path;
 * concurrent callers for the same archive share a single open operation.
 */
async function getOrOpenZipEntry(zipPath: string, entryName: string): Promise<any | null> {
  const cached = archiveCache.get(zipPath);
  if (cached) {
    cached.lastUsed = Date.now();
    return cached.entries.get(entryName) ?? null;
  }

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
 * Reads a cover image from CatalogDB covers archive or directory.
 *
 * Priority:
 * 1. ZIP archive: {coversPath}/covers.zip → entry "{catalogId}.{ext}", then "{coverFilename}"
 * 2. 7z archive:  {coversPath}/covers.7z  → entry "{catalogId}.jpg", then "{coverFilename}"
 * 3. Direct file: {coversPath}/{coverFilename}
 * 4. Direct file: {coversPath}/{catalogId}.{ext}
 *
 * First call per archive reads central directory (random access, no full load);
 * subsequent calls resolve the entry from the cached index in O(1).
 *
 * @param coversPath    - Directory configured as covers_path in source config
 * @param catalogId     - Book ID in the external catalog.db
 * @param coverFilename - Cover filename stored in book_source_catalog.cover_filename
 * @returns Raw image buffer (JPEG/PNG/…), or null if not found
 */
export async function readCover(
  coversPath: string,
  catalogId: number,
  coverFilename?: string,
): Promise<Buffer | null> {
  // 1. ZIP archive (cached index — fast after first open)
  const zipPath = join(coversPath, 'covers.zip');
  const zipKnown = archiveCache.has(zipPath) || archiveInflight.has(zipPath);
  if (zipKnown || await pathExists(zipPath)) {
    if (!zipKnown) console.log(`${TAG} trying ZIP: ${zipPath} → catalogId=${catalogId}`);
    const result = await readFromZip(zipPath, catalogId, coverFilename);
    if (result) {
      console.log(`${TAG} found in ZIP: catalogId=${catalogId} (${result.length} bytes)`);
      return result;
    }
    console.log(`${TAG} catalogId=${catalogId} not found in ZIP index`);
  }

  // 2. 7z archive (CLI fallback)
  const sevenZPath = join(coversPath, 'covers.7z');
  if (await pathExists(sevenZPath)) {
    console.log(`${TAG} trying 7z: ${sevenZPath}`);
    // Try catalogId first, then cover_filename
    const entryNames = [`${catalogId}.jpg`];
    if (coverFilename) entryNames.push(coverFilename);
    for (const entryName of entryNames) {
      const result = await readFrom7z(sevenZPath, entryName);
      if (result) {
        console.log(`${TAG} found in 7z: ${entryName} (${result.length} bytes)`);
        return result;
      }
    }
  }

  // 3. Direct file by cover_filename
  if (coverFilename) {
    const fullPath = join(coversPath, coverFilename);
    if (await pathExists(fullPath)) {
      console.log(`${TAG} found by coverFilename: ${coverFilename}`);
      const { readFile } = await import('fs/promises');
      return readFile(fullPath);
    }
  }

  // 4. Direct file by catalog ID
  const { readFile } = await import('fs/promises');
  for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
    const directPath = join(coversPath, `${catalogId}.${ext}`);
    if (await pathExists(directPath)) {
      console.log(`${TAG} found direct: ${catalogId}.${ext}`);
      return readFile(directPath);
    }
  }

  console.log(`${TAG} not found: catalogId=${catalogId}, coverFilename=${coverFilename ?? 'none'}`);
  return null;
}

// ─── Internal readers ─────────────────────────────────────────────────────────

async function readFromZip(zipPath: string, catalogId: number, coverFilename?: string): Promise<Buffer | null> {
  const { Uint8ArrayWriter } = await import('@zip.js/zip.js');

  // Try catalogId-based names first, then coverFilename if provided
  const namesToTry = [`${catalogId}.jpg`, `${catalogId}.jpeg`, `${catalogId}.png`, `${catalogId}.webp`];
  if (coverFilename && !namesToTry.includes(coverFilename)) namesToTry.push(coverFilename);

  for (const name of namesToTry) {
    const entry = await getOrOpenZipEntry(zipPath, name);
    if (entry) {
      try {
        const writer = new Uint8ArrayWriter();
        const data = await entry.getData(writer);
        return Buffer.from(data);
      } catch (err) {
        console.warn(`${TAG} ZIP read error for entry ${name}:`, err);
      }
    }
  }
  return null;
}

async function readFrom7z(archivePath: string, entryName: string): Promise<Buffer | null> {
  try {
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
