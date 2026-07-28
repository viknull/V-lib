import { access } from 'fs/promises';
import { join } from 'path';
import {
  open7zEntryStream,
  openZipEntryStream,
  readStreamToBuffer,
  readZipEntriesWithPrefix,
} from '@/services/importers/fileStreaming';

const TAG = '[inpxImageRestore]';
const MAX_IMAGE_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_IMAGES_BYTES = 128 * 1024 * 1024;
const DEBUG = process.env.DEBUG_INPX_IMAGE_RESTORE === '1';

function debug(message: string): void {
  if (DEBUG) console.log(message);
}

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
async function readBookImageEntries(zipPath: string, prefix: string): Promise<Map<string, Buffer>> {
  try {
    const entries = await readZipEntriesWithPrefix(zipPath, prefix, {
      directChildrenOnly: true,
      maxEntryBytes: MAX_IMAGE_ENTRY_BYTES,
      maxTotalBytes: MAX_IMAGES_BYTES,
    });
    return new Map([...entries].map(([name, data]) => [name.slice(prefix.length), data]));
  } catch (err) {
    console.warn(`${TAG} failed to read ZIP ${zipPath}:`, err);
  }
  return new Map();
}

/**
 * Reads a single named entry from a ZIP archive.
 */
async function readZipEntry(zipPath: string, entryName: string): Promise<Buffer | null> {
  try {
    const { stream } = await openZipEntryStream(zipPath, entryName);
    return await readStreamToBuffer(stream, MAX_IMAGE_ENTRY_BYTES);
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
    const { stream } = await open7zEntryStream(archivePath, entryName);
    return await readStreamToBuffer(stream, MAX_IMAGE_ENTRY_BYTES);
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
    debug(`${TAG} loading illustrations from ZIP: ${zipPath} prefix="${prefix}"`);
    const map = await readBookImageEntries(zipPath, prefix);
    debug(`${TAG} illustrations found: ${map.size}`);
    return map;
  }

  const sevenZPath = join(imagesPath, `${folder}.7z`);
  if (await pathExists(sevenZPath)) {
    // 7z: list entries and extract each matching one
    // Since 7zip-bin doesn't natively support prefix listing, we skip 7z for images
    // (the C++ reference also primarily uses ZIP for image archives)
    debug(`${TAG} 7z images archive not supported, skipping: ${sevenZPath}`);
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
    debug(`${TAG} loading cover from ZIP: ${zipPath} entry="${bookId}"`);
    const buf = await readZipEntry(zipPath, bookId);
    if (buf) debug(`${TAG} cover loaded: ${buf.length} bytes`);
    return buf;
  }

  const sevenZPath = join(coversPath, `${folder}.7z`);
  if (await pathExists(sevenZPath)) {
    debug(`${TAG} loading cover from 7z: ${sevenZPath} entry="${bookId}"`);
    return read7zEntry(sevenZPath, bookId);
  }

  return null;
}

// ─── FB2 XML patcher ──────────────────────────────────────────────────────────

/**
 * Extracts `id` attribute value from a <binary> opening tag's attribute string.
 * e.g. ' id="cover.jpg" content-type="image/jpeg"' → "cover.jpg"
 */
function extractId(attrs: string): string | null {
  const m = attrs.match(/\bid\s*=\s*(["'])(.*?)\1/i);
  return m ? m[2] : null;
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
    return attrs.replace(/content-type\s*=\s*(["']).*?\1/i, `content-type="${mime}"`);
  }
  return `${attrs} content-type="${mime}"`;
}

interface Fb2Encoding {
  label: string;
  asciiCompatible: boolean;
}

interface BytePatch {
  start: number;
  end: number;
  segments: readonly Buffer[];
  insertedLength: number;
}

const BINARY_OPEN = Buffer.from('<binary', 'ascii');
const BINARY_CLOSE = Buffer.from('</binary>', 'ascii');
const FICTION_BOOK_CLOSE = Buffer.from('</FictionBook>', 'ascii');
const TAG_END = Buffer.from('>', 'ascii');
const DOUBLE_QUOTE = Buffer.from('"', 'ascii');
const SINGLE_QUOTE = Buffer.from("'", 'ascii');

function detectFb2Encoding(content: Buffer): Fb2Encoding {
  if (content.length >= 2 && content[0] === 0xff && content[1] === 0xfe) {
    return { label: 'utf-16le', asciiCompatible: false };
  }
  if (content.length >= 2 && content[0] === 0xfe && content[1] === 0xff) {
    return { label: 'utf-16be', asciiCompatible: false };
  }

  const header = content.subarray(0, Math.min(content.length, 1024)).toString('latin1');
  const declared = header.match(/<\?xml[\s\S]*?\bencoding\s*=\s*["']([^"']+)["'][\s\S]*?\?>/i)?.[1]
    ?.trim();
  const label = declared || 'utf-8';
  const normalized = label.toLowerCase().replace(/[\s_-]+/g, '');
  const asciiCompatible = !normalized.startsWith('utf16')
    && !normalized.startsWith('utf32')
    && !normalized.startsWith('ucs2')
    && !normalized.startsWith('ucs4');

  return { label, asciiCompatible };
}

function decodeXmlFragment(data: Buffer, encoding: string): string {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(data);
  } catch {
    // Attribute identifiers are normally ASCII. Latin-1 is a byte-preserving
    // fallback for unknown legacy labels and cannot corrupt the source buffer.
    return data.toString('latin1');
  }
}

function isXmlWhitespace(data: Buffer, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    const byte = data[i];
    if (byte !== 0x09 && byte !== 0x0a && byte !== 0x0d && byte !== 0x20) return false;
  }
  return true;
}

function collectImageReferences(
  content: Buffer,
  encoding: string,
): Map<string, Buffer> {
  const references = new Map<string, Buffer>();

  for (const quote of [DOUBLE_QUOTE, SINGLE_QUOTE]) {
    const prefix = Buffer.concat([Buffer.from('href=', 'ascii'), quote, Buffer.from('#', 'ascii')]);
    let cursor = 0;
    while (cursor < content.length) {
      const prefixStart = content.indexOf(prefix, cursor);
      if (prefixStart < 0) break;
      const idStart = prefixStart + prefix.length;
      const idEnd = content.indexOf(quote, idStart);
      if (idEnd < 0) break;

      const idBytes = content.subarray(idStart, idEnd);
      const id = decodeXmlFragment(idBytes, encoding);
      references.set(stem(id), idBytes);
      cursor = idEnd + quote.length;
    }
  }

  return references;
}

function base64Buffer(data: Buffer): Buffer {
  return Buffer.from(data.toString('base64'), 'ascii');
}

function applyBytePatches(content: Buffer, patches: BytePatch[]): Buffer {
  if (patches.length === 0) return content;
  patches.sort((a, b) => a.start - b.start);

  let resultLength = content.length;
  let previousEnd = 0;
  for (const patch of patches) {
    if (patch.start < previousEnd || patch.end < patch.start) {
      throw new Error('Overlapping FB2 binary patches');
    }
    resultLength += patch.insertedLength - (patch.end - patch.start);
    previousEnd = patch.end;
  }

  const chunks: Buffer[] = [];
  let cursor = 0;
  for (const patch of patches) {
    if (patch.start > cursor) chunks.push(content.subarray(cursor, patch.start));
    chunks.push(...patch.segments);
    cursor = patch.end;
  }
  if (cursor < content.length) chunks.push(content.subarray(cursor));

  return Buffer.concat(chunks, resultLength);
}

/**
 * Fast path for UTF-8 and legacy single-byte encodings (including Windows-1251).
 * It scans only ASCII XML syntax and copies all untouched source bytes verbatim,
 * so the book text never passes through a lossy decode/encode cycle.
 */
function patchAsciiCompatibleFb2(
  content: Buffer,
  imageMap: ReadonlyMap<string, Buffer>,
  encoding: string,
): Buffer {
  const remaining = new Map(imageMap);
  const patches: BytePatch[] = [];
  let cursor = 0;

  while (cursor < content.length) {
    const binaryStart = content.indexOf(BINARY_OPEN, cursor);
    if (binaryStart < 0) break;
    const openingEnd = content.indexOf(TAG_END, binaryStart + BINARY_OPEN.length);
    if (openingEnd < 0) break;
    const closingStart = content.indexOf(BINARY_CLOSE, openingEnd + 1);
    if (closingStart < 0) break;
    const closingEnd = closingStart + BINARY_CLOSE.length;

    const attrsBytes = content.subarray(binaryStart + BINARY_OPEN.length, openingEnd);
    const attrs = decodeXmlFragment(attrsBytes, encoding);
    const id = extractId(attrs);
    if (id) {
      const key = stem(id);
      if (!isXmlWhitespace(content, openingEnd + 1, closingStart)) {
        remaining.delete(key);
      } else {
        const image = remaining.get(key);
        if (image) {
          remaining.delete(key);
          const mime = detectMimeType(image);
          const updatedAttrs = setContentType(attrsBytes.toString('latin1'), mime);
          const opening = Buffer.from(`<binary${updatedAttrs}>`, 'latin1');
          const encoded = base64Buffer(image);
          patches.push({
            start: binaryStart,
            end: closingEnd,
            segments: [opening, encoded, content.subarray(closingStart, closingEnd)],
            insertedLength: opening.length + encoded.length + BINARY_CLOSE.length,
          });
          debug(`${TAG} filled binary id="${id}" mime=${mime} size=${image.length}`);
        }
      }
    }

    cursor = closingEnd;
  }

  if (remaining.size > 0) {
    const references = collectImageReferences(content, encoding);
    const segments: Buffer[] = [];
    let insertedLength = 0;
    const append = (segment: Buffer): void => {
      segments.push(segment);
      insertedLength += segment.length;
    };

    for (const [key, image] of remaining) {
      const reference = references.get(key);
      if (!reference) {
        debug(`${TAG} image stem="${key}" not referenced in FB2, skipping`);
        continue;
      }

      const mime = detectMimeType(image);
      append(Buffer.from('\n<binary id="', 'ascii'));
      append(reference);
      append(Buffer.from(`" content-type="${mime}">`, 'ascii'));
      append(base64Buffer(image));
      append(BINARY_CLOSE);
      debug(`${TAG} appending binary id="${decodeXmlFragment(reference, encoding)}" mime=${mime} size=${image.length}`);
    }

    if (segments.length > 0) {
      append(Buffer.from('\n', 'ascii'));
      const closeStart = content.lastIndexOf(FICTION_BOOK_CLOSE);
      const insertAt = closeStart >= 0 ? closeStart : content.length;
      patches.push({ start: insertAt, end: insertAt, segments, insertedLength });
    }
  }

  return applyBytePatches(content, patches);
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
function patchFb2BinariesText(fb2Text: string, imageMap: ReadonlyMap<string, Buffer>): string {
  if (imageMap.size === 0) return fb2Text;

  // Track which images are still unhandled (copy so we can mutate)
  const remaining = new Map(imageMap);

  // ── Step 1: fill existing empty <binary> tags ────────────────────────────
  const BINARY_RE = /(<binary([^>]*)>)([\s\S]*?)(<\/binary>)/g;
  let result = fb2Text.replace(BINARY_RE, (full, _openTag, attrs, body, closeTag) => {
    const id = extractId(attrs);
    if (!id) return full;
    const key = stem(id);

    if (!/^\s*$/.test(body)) {
      // Already filled — mark as handled so we don't duplicate
      remaining.delete(key);
      return full;
    }

    const imgBuf = remaining.get(key);
    if (!imgBuf) {
      debug(`${TAG} no image for id="${id}" (stem="${key}")`);
      return full;
    }

    remaining.delete(key);
    const mime = detectMimeType(imgBuf);
    const updatedAttrs = setContentType(attrs, mime);
    const b64 = imgBuf.toString('base64');
    debug(`${TAG} filled binary id="${id}" mime=${mime} size=${imgBuf.length}`);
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
        debug(`${TAG} image stem="${key}" not referenced in FB2, skipping`);
        continue;
      }
      const refId = refById.get(key)!;
      const mime = detectMimeType(imgBuf);
      const b64 = imgBuf.toString('base64');
      debug(`${TAG} appending binary id="${refId}" mime=${mime} size=${imgBuf.length}`);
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

function rewriteXmlEncodingAsUtf8(text: string): string {
  return text.replace(
    /(<\?xml[\s\S]*?\bencoding\s*=\s*)(["'])[^"']+\2/i,
    '$1"utf-8"',
  );
}

/**
 * Embeds restored images while preserving the FB2 source encoding whenever it
 * is ASCII-compatible. UTF-16 is a rare fallback: it is decoded strictly and
 * intentionally normalized to UTF-8 with a matching XML declaration.
 */
export function embedFb2Images(
  fb2Content: Buffer,
  imageMap: ReadonlyMap<string, Buffer>,
): Buffer {
  if (imageMap.size === 0) return fb2Content;
  const encoding = detectFb2Encoding(fb2Content);

  if (encoding.asciiCompatible) {
    return patchAsciiCompatibleFb2(fb2Content, imageMap, encoding.label);
  }

  try {
    const decoded = new TextDecoder(encoding.label, { fatal: true }).decode(fb2Content);
    const patched = patchFb2BinariesText(decoded, imageMap);
    if (patched === decoded) return fb2Content;
    return Buffer.from(rewriteXmlEncodingAsUtf8(patched), 'utf8');
  } catch (error) {
    console.warn(`${TAG} cannot safely decode ${encoding.label}; returning FB2 unchanged:`, error);
    return fb2Content;
  }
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
    debug(`${TAG} no image archives for folder="${folder}", returning FB2 as-is`);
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
    debug(`${TAG} image archives exist but no matching entries found for bookId="${bookId}"`);
    return fb2Content;
  }

  const tLoaded = Date.now();
  debug(`${TAG} images loaded in ${tLoaded - t0}ms: ${imageMap.size} images (${illustrations.size} illustrations + ${cover ? 1 : 0} cover)`);

  const result = embedFb2Images(fb2Content, imageMap);

  if (result === fb2Content) {
    debug(`${TAG} no image references found in FB2 (${Date.now() - t0}ms total)`);
    return fb2Content;
  }

  debug(`${TAG} done in ${Date.now() - t0}ms: ${fb2Content.length} → ${result.length} bytes`);
  return result;
}
