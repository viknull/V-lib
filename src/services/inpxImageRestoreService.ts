import { access } from 'fs/promises';
import { join } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const TAG = '[inpxImageRestore]';

// ─── MIME detection ───────────────────────────────────────────────────────────

function detectMimeType(data: Buffer): string {
  if (data.length < 4) return 'image/jpeg';
  const b = data;
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp';
  // JXL: bare codestream FF 0A, or container 00 00 00 0C 4A 58 4C 20
  if (b[0] === 0xff && b[1] === 0x0a) return 'image/jxl';
  if (b.length >= 8 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x00 && b[3] === 0x0c &&
      b[4] === 0x4a && b[5] === 0x58 && b[6] === 0x4c && b[7] === 0x20) return 'image/jxl';
  return 'image/jpeg';
}

// ─── ZIP reading ──────────────────────────────────────────────────────────────

async function pathExists(p: string): Promise<boolean> {
  try { await access(p); return true; } catch { return false; }
}

/**
 * Reads all entries from a ZIP archive whose names start with `prefix`.
 * Returns a map: entryName (relative to prefix) → raw bytes.
 * entryName has the prefix stripped, e.g. "79797/cover" → "cover".
 */
async function readZipEntriesWithPrefix(
  zipPath: string,
  prefix: string,  // e.g. "79797/"
): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>();
  try {
    const { ZipReader } = await import('@zip.js/zip.js');
    const { open } = await import('fs/promises');

    // Use FileHandle for streaming without loading whole zip into memory
    const fh = await open(zipPath, 'r');
    const stat = await fh.stat();

    const zipLib = await import('@zip.js/zip.js');
    class FileHandleReader extends zipLib.Reader<string> {
      private readonly _fh = fh;
      constructor() { super(''); this.size = stat.size; }
      async readUint8Array(index: number, length: number): Promise<Uint8Array> {
        const buf = new Uint8Array(length);
        await this._fh.read(buf, 0, length, index);
        return buf;
      }
    }

    const reader = new ZipReader(new FileHandleReader());
    const entries = await reader.getEntries();

    for (const entry of entries) {
      if (entry.directory) continue;
      if (!entry.filename.startsWith(prefix)) continue;
      const name = entry.filename.slice(prefix.length); // strip prefix
      if (!name || name.includes('/')) continue;         // only direct children

      if (!('getData' in entry)) continue;
      const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
      const data = await (entry as any).getData(new Uint8ArrayWriter());
      result.set(name, Buffer.from(data));
    }

    await reader.close().catch(() => {});
    await fh.close().catch(() => {});
  } catch (err) {
    console.warn(`${TAG} failed to read ZIP ${zipPath}:`, err);
  }
  return result;
}

/**
 * Reads a single named entry from a ZIP archive.
 */
async function readZipEntry(zipPath: string, entryName: string): Promise<Buffer | null> {
  try {
    const { ZipReader } = await import('@zip.js/zip.js');
    const { open } = await import('fs/promises');
    const fh = await open(zipPath, 'r');
    const stat = await fh.stat();

    const zipLib = await import('@zip.js/zip.js');
    class FileHandleReader extends zipLib.Reader<string> {
      private readonly _fh = fh;
      constructor() { super(''); this.size = stat.size; }
      async readUint8Array(index: number, length: number): Promise<Uint8Array> {
        const buf = new Uint8Array(length);
        await this._fh.read(buf, 0, length, index);
        return buf;
      }
    }

    const reader = new ZipReader(new FileHandleReader());
    const entries = await reader.getEntries();

    for (const entry of entries) {
      if (entry.directory || entry.filename !== entryName) continue;
      if (!('getData' in entry)) continue;
      const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
      const data = await (entry as any).getData(new Uint8ArrayWriter());
      await reader.close().catch(() => {});
      await fh.close().catch(() => {});
      return Buffer.from(data);
    }

    await reader.close().catch(() => {});
    await fh.close().catch(() => {});
  } catch (err) {
    console.warn(`${TAG} failed to read entry "${entryName}" from ZIP ${zipPath}:`, err);
  }
  return null;
}

/**
 * Reads a single entry from a 7z archive via 7zip-bin CLI.
 */
async function read7zEntry(archivePath: string, entryName: string): Promise<Buffer | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { path7za } = require('7zip-bin') as { path7za: string };
    const { stdout } = await execFileAsync(path7za, ['e', archivePath, entryName, '-so'], {
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'buffer',
    });
    return stdout as unknown as Buffer;
  } catch {
    return null;
  }
}

// ─── Image map builders ───────────────────────────────────────────────────────

/**
 * Collects all illustrations for a book from the images archive.
 * Returns map: imageStem → Buffer (stem = filename without extension, as stored in zip).
 *
 * Archive: {imagesPath}/{folder}.zip (or .7z)
 * Entries: {bookId}/{imageName}  (imageName has no extension)
 */
async function loadIllustrations(
  imagesPath: string,
  folder: string,
  bookId: string,
): Promise<Map<string, Buffer>> {
  const prefix = `${bookId}/`;

  const zipPath = join(imagesPath, `${folder}.zip`);
  if (await pathExists(zipPath)) {
    console.log(`${TAG} loading illustrations from ZIP: ${zipPath} prefix="${prefix}"`);
    const map = await readZipEntriesWithPrefix(zipPath, prefix);
    console.log(`${TAG} illustrations found: ${map.size}`);
    return map;
  }

  const sevenZPath = join(imagesPath, `${folder}.7z`);
  if (await pathExists(sevenZPath)) {
    // 7z: list entries and extract each matching one
    // Since 7zip-bin doesn't natively support prefix listing, we skip 7z for images
    // (the C++ reference also primarily uses ZIP for image archives)
    console.log(`${TAG} 7z images archive not supported, skipping: ${sevenZPath}`);
  }

  return new Map();
}

/**
 * Loads the book cover from the covers archive.
 * The cover entry name is just bookId (no extension, JXL format).
 * Key used in the image map: "cover" (matches <binary id="cover.*"> in FB2).
 */
async function loadCover(
  coversPath: string,
  folder: string,
  bookId: string,
): Promise<Buffer | null> {
  const zipPath = join(coversPath, `${folder}.zip`);
  if (await pathExists(zipPath)) {
    console.log(`${TAG} loading cover from ZIP: ${zipPath} entry="${bookId}"`);
    const buf = await readZipEntry(zipPath, bookId);
    if (buf) console.log(`${TAG} cover loaded: ${buf.length} bytes`);
    return buf;
  }

  const sevenZPath = join(coversPath, `${folder}.7z`);
  if (await pathExists(sevenZPath)) {
    console.log(`${TAG} loading cover from 7z: ${sevenZPath} entry="${bookId}"`);
    return read7zEntry(sevenZPath, bookId);
  }

  return null;
}

// ─── FB2 XML patcher ──────────────────────────────────────────────────────────

/**
 * Returns true if the string contains only whitespace (empty binary body).
 */
function isEmptyBody(s: string): boolean {
  return /^\s*$/.test(s);
}

/**
 * Extracts `id` attribute value from a <binary> opening tag's attribute string.
 * e.g. ' id="cover.jpg" content-type="image/jpeg"' → "cover.jpg"
 */
function extractId(attrs: string): string | null {
  const m = attrs.match(/\bid\s*=\s*"([^"]+)"/i);
  return m ? m[1] : null;
}

/**
 * Returns the stem (name without extension) of a filename.
 * "cover.jpg" → "cover", "image1" → "image1"
 */
function stem(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * Updates or inserts content-type attribute in a <binary> attributes string.
 */
function setContentType(attrs: string, mime: string): string {
  if (/content-type\s*=/i.test(attrs)) {
    return attrs.replace(/content-type\s*=\s*"[^"]*"/i, `content-type="${mime}"`);
  }
  return `${attrs} content-type="${mime}"`;
}

/**
 * Patches FB2 XML: embeds images into <binary> elements.
 *
 * Two strategies, applied together:
 *
 * 1. Fill existing empty <binary id="..."></binary> tags (body is whitespace-only).
 *    Updates content-type attribute from detected MIME.
 *
 * 2. Append missing <binary> blocks before </FictionBook> for images that are
 *    referenced by <image l:href="#..."/> but have no <binary> tag in the file
 *    (the common case for INPX-stripped FB2 where binary sections are removed).
 *
 * Matching: strip extension from id/href to get stem, look up stem in imageMap.
 * The cover image is stored in imageMap under key "cover".
 */
function patchFb2Binaries(fb2Text: string, imageMap: Map<string, Buffer>): string {
  if (imageMap.size === 0) return fb2Text;

  // Track which images are still unhandled (copy so we can mutate)
  const remaining = new Map(imageMap);

  // ── Step 1: fill existing empty <binary> tags ────────────────────────────
  const BINARY_RE = /(<binary([^>]*)>)([\s\S]*?)(<\/binary>)/g;
  let result = fb2Text.replace(BINARY_RE, (full, _openTag, attrs, body, closeTag) => {
    const id = extractId(attrs);
    if (!id) return full;
    const key = stem(id);

    if (!isEmptyBody(body)) {
      // Already filled — mark as handled so we don't duplicate
      remaining.delete(key);
      return full;
    }

    const imgBuf = remaining.get(key);
    if (!imgBuf) {
      console.log(`${TAG} no image for id="${id}" (stem="${key}")`);
      return full;
    }

    remaining.delete(key);
    const mime = detectMimeType(imgBuf);
    const updatedAttrs = setContentType(attrs, mime);
    const b64 = imgBuf.toString('base64');
    console.log(`${TAG} filled binary id="${id}" mime=${mime} size=${imgBuf.length}`);
    return `<binary${updatedAttrs}>${b64}${closeTag}`;
  });

  // ── Step 2: append <binary> blocks for images missing from FB2 ───────────
  if (remaining.size > 0) {
    // Collect all href references in the document: href="#name.ext" → stem "name"
    // Maps stem → full id (with extension) so the inserted binary id matches the reference.
    const IMAGE_HREF_RE = /href="#([^"]+)"/g;
    const refById = new Map<string, string>(); // stem → full ref id
    for (const m of fb2Text.matchAll(IMAGE_HREF_RE)) {
      const refId = m[1];
      refById.set(stem(refId), refId);
    }

    const toAppend: string[] = [];
    for (const [key, imgBuf] of remaining) {
      // Only insert images actually referenced in the FB2 (avoid polluting with unused entries)
      if (!refById.has(key)) {
        console.log(`${TAG} image stem="${key}" not referenced in FB2, skipping`);
        continue;
      }
      const refId = refById.get(key)!;
      const mime = detectMimeType(imgBuf);
      const b64 = imgBuf.toString('base64');
      console.log(`${TAG} appending binary id="${refId}" mime=${mime} size=${imgBuf.length}`);
      toAppend.push(`<binary id="${refId}" content-type="${mime}">${b64}</binary>`);
    }

    if (toAppend.length > 0) {
      const insertPoint = result.lastIndexOf('</FictionBook>');
      const block = '\n' + toAppend.join('\n') + '\n';
      if (insertPoint >= 0) {
        result = result.slice(0, insertPoint) + block + result.slice(insertPoint);
      } else {
        result += block;
      }
    }
  }

  // Return original string reference if nothing changed (avoid alloc)
  if (result === fb2Text) return fb2Text;
  return result;
}

// ─── Public API ───────────────────────────────────────────────────────────────

export interface RestoreFb2ImagesOptions {
  /** Base path for book archives (contains covers/ and images/ subdirs by default) */
  archivesPath: string;
  /** Archive folder name, e.g. "d.fb2-009373-367300" */
  folder: string;
  /** Book identifier within the folder, e.g. "79797" (filename without extension) */
  bookId: string;
  /** Path to cover archives directory. Defaults to {archivesPath}/covers */
  coversPath?: string;
  /** Path to image archives directory. Defaults to {archivesPath}/images */
  imagesPath?: string;
  /**
   * Embed cover from the covers archive into the FB2.
   * Default: false — skip cover for faster inline reading; set true on download.
   */
  includeCover?: boolean;
}

/**
 * Restores images stripped from an FB2 file back into the FB2 binary tags.
 *
 * Images are sourced from two archive directories:
 *   - covers/  — one cover image per book (entry: {bookId}, JXL format)
 *   - images/  — illustrations (entries: {bookId}/{imageName}, no extension)
 *
 * If neither archive exists, the original FB2 is returned unchanged.
 *
 * @param fb2Content  Raw bytes of the FB2 file (images stripped)
 * @param options     Source configuration
 * @returns FB2 bytes with images embedded as base64 in <binary> tags
 */
export async function restoreFb2Images(
  fb2Content: Buffer,
  options: RestoreFb2ImagesOptions,
): Promise<Buffer> {
  const t0 = Date.now();
  const { archivesPath, folder, bookId, includeCover = false } = options;
  const coversPath = options.coversPath ?? join(archivesPath, 'covers');
  const imagesPath = options.imagesPath ?? join(archivesPath, 'images');

  // Quick existence check before any heavy work
  const [imagesZipExists, coversZipExists] = await Promise.all([
    pathExists(join(imagesPath, `${folder}.zip`)),
    includeCover
      ? pathExists(join(coversPath, `${folder}.zip`)).then(z => z || pathExists(join(coversPath, `${folder}.7z`)))
      : Promise.resolve(false),
  ]);

  if (!imagesZipExists && !coversZipExists) {
    console.log(`${TAG} no image archives for folder="${folder}", returning FB2 as-is`);
    return fb2Content;
  }

  // Load in parallel; cover only when requested
  const [illustrations, cover] = await Promise.all([
    imagesZipExists
      ? loadIllustrations(imagesPath, folder, bookId)
      : Promise.resolve(new Map<string, Buffer>()),
    coversZipExists
      ? loadCover(coversPath, folder, bookId)
      : Promise.resolve(null),
  ]);

  // Build unified image map: stem → Buffer
  const imageMap = new Map<string, Buffer>(illustrations);
  if (cover) {
    imageMap.set('cover', cover);
  }

  if (imageMap.size === 0) {
    console.log(`${TAG} image archives exist but no matching entries found for bookId="${bookId}"`);
    return fb2Content;
  }

  const tLoaded = Date.now();
  console.log(`${TAG} images loaded in ${tLoaded - t0}ms: ${imageMap.size} images (${illustrations.size} illustrations + ${cover ? 1 : 0} cover)`);

  const fb2Text = fb2Content.toString('utf8');
  const patched = patchFb2Binaries(fb2Text, imageMap);

  if (patched === fb2Text) {
    console.log(`${TAG} no image references found in FB2 (${Date.now() - t0}ms total)`);
    return fb2Content;
  }

  const result = Buffer.from(patched, 'utf8');
  console.log(`${TAG} done in ${Date.now() - t0}ms: ${fb2Content.length} → ${result.length} bytes`);
  return result;
}
