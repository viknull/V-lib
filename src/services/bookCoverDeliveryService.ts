import { readFile, access } from 'fs/promises';
import { existsSync as fsExistsSync } from 'fs';
import { join } from 'path';
import type { CatalogDbSourceConfig, InpxSourceConfig } from '@/types/library';
import { cacheSet, withDedup } from '@/libs/coverCache';
import { jxlToJpeg } from '@/libs/jxlConvert';
import { readCover } from '@/services/catalogDbCoverService';
import { coverSourceService } from '@/services/coverSourceService';
import { readCoverFromArchive } from '@/services/inpxCoverService';

const TAG = '[covers]';
const SOURCE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];

export interface BookCoverRequest {
  hash: string;
  src: string | null;
  sid: string | null;
  acceptsJxl: boolean;
}

export interface BookCoverPayload {
  data: Buffer;
  mimeType: string;
  cacheControl: string;
  varyAccept?: boolean;
}

export async function resolveBookCover(request: BookCoverRequest): Promise<BookCoverPayload | null> {
  const t0 = performance.now();
  const ms = () => `${(performance.now() - t0).toFixed(0)}ms`;
  const { hash, src, sid, acceptsJxl } = request;

  if (src === 'disk') {
    const coverFileName = hash.endsWith('.jpg') ? hash : `${hash}.jpg`;
    const coverPath = join(process.cwd(), 'data', 'covers', coverFileName);
    try {
      const content = await readFile(coverPath);
      return createImagePayload(content, hash, ms, true);
    } catch {
      return null;
    }
  }

  const bookId = parseInt(hash, 10);
  if (isNaN(bookId)) return null;

  if (src === 'inpx') {
    const sources = coverSourceService.getBookSources(bookId);
    const inpxSrc = sources.find(source => source.source_type === 'inpx');
    if (!inpxSrc?.inpx_folder || !inpxSrc?.inpx_filename) return null;

    const config = JSON.parse(inpxSrc.config) as InpxSourceConfig;
    if (!config.archives_path) return null;

    const coversPath = config.covers_path ?? join(config.archives_path, 'covers');
    const jxlBuffer = await readCoverFromArchive(coversPath, inpxSrc.inpx_folder, inpxSrc.inpx_filename);
    if (!jxlBuffer) return null;

    return createJxlPayload(acceptsJxl, jxlBuffer, hash, ms);
  }

  if (src === 'catalog') {
    if (!sid) return null;
    const sourceId = parseInt(sid, 10);
    if (isNaN(sourceId)) return null;

    const sources = coverSourceService.getBookSources(bookId);
    const catSrc = sources.find(source => source.source_type === 'catalog_db' && source.source_id === sourceId);
    if (!catSrc?.cat_catalog_id) return null;

    const config = JSON.parse(catSrc.config) as CatalogDbSourceConfig;
    const coversPath = config.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
    const coverBuffer = await withDedup(`${hash}-s${sourceId}`, () =>
      readCover(coversPath, catSrc.cat_catalog_id!, catSrc.cat_cover_filename ?? undefined)
    );
    if (!coverBuffer) {
      if (catSrc.cat_cover_found !== 0) coverSourceService.updateCatalogCoverFound(bookId, sourceId, false);
      return null;
    }

    if (catSrc.cat_cover_found !== 1) coverSourceService.updateCatalogCoverFound(bookId, sourceId, true);
    return createImagePayload(coverBuffer, hash, ms, false);
  }

  const payload = await resolveCoverFromSources(acceptsJxl, bookId, hash, ms);
  if (payload) return payload;

  console.log(`${TAG} [${hash}] no cover found in any source - ${ms()}`);
  return null;
}

/**
 * Перебрать все источники книги и найти первую доступную обложку.
 * Порядок: primary_source_id первым, затем filesystem -> inpx -> catalog_db -> flib -> libgen.
 */
async function resolveCoverFromSources(
  acceptsJxl: boolean,
  bookId: number,
  hash: string,
  ms: () => string,
): Promise<BookCoverPayload | null> {
  // Сначала проверяем books.cover_path (прямой путь, установленный при импорте)
  const coverPath = coverSourceService.getBookCoverPath(bookId);
  if (coverPath) {
    const resolvedPath = coverPath.startsWith('/') || /^[A-Za-z]:/.test(coverPath)
      ? coverPath
      : join(process.cwd(), coverPath);
    try {
      await access(resolvedPath);
      const content = await readFile(resolvedPath);
      console.log(`${TAG} [${hash}] cover_path -> ${resolvedPath} - ${ms()}`);
      return createImagePayload(content, hash, ms, true);
    } catch { /* not accessible, fall through */ }
  }

  const sources = coverSourceService.getBookSources(bookId);
  if (!sources.length) {
    console.log(`${TAG} [${hash}] no sources for book - ${ms()}`);
    return null;
  }

  for (const source of sources) {
    const config = JSON.parse(source.config);

    switch (source.source_type) {
      case 'filesystem': {
        if (!source.fs_cover_filename || !config.covers_path) break;
        const candidatePath = join(config.covers_path, source.fs_cover_filename);
        if (fsExistsSync(candidatePath)) {
          try {
            const content = await readFile(candidatePath);
            console.log(`${TAG} [${hash}] filesystem: source=${source.source_id} -> ${candidatePath} - ${ms()}`);
            return createImagePayload(content, hash, ms, true);
          } catch { /* unreadable */ }
        }
        break;
      }

      case 'inpx': {
        const { inpx_folder: folder, inpx_filename: filename } = source;
        if (!folder || !filename) break;
        const inpxConfig = config as InpxSourceConfig;
        if (!inpxConfig.archives_path) break;
        const coversPath = inpxConfig.covers_path ?? join(inpxConfig.archives_path, 'covers');
        console.log(`${TAG} [${hash}] inpx: source=${source.source_id} folder="${folder}" file="${filename}" - ${ms()}`);
        const jxlBuffer = await withDedup(hash, () => readCoverFromArchive(coversPath, folder, filename));
        if (jxlBuffer) {
          cacheSet(hash, jxlBuffer);
          console.log(`${TAG} [${hash}] inpx: loaded ${jxlBuffer.length}b - ${ms()}`);
          return createJxlPayload(acceptsJxl, jxlBuffer, hash, ms);
        }
        break;
      }

      case 'catalog_db': {
        const { cat_catalog_id: catalogId, cat_cover_found: coverFound, cat_cover_filename: coverFilename } = source;
        if (!catalogId) break;
        if (coverFound === 0) break;
        const catConfig = config as CatalogDbSourceConfig;
        const coversPath = catConfig.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
        console.log(`${TAG} [${hash}] catalog_db: source=${source.source_id} catalogId=${catalogId} - ${ms()}`);
        const coverBuffer = await withDedup(hash, () => readCover(coversPath, catalogId, coverFilename ?? undefined));
        if (coverBuffer) {
          if (coverFound !== 1) coverSourceService.updateCatalogCoverFound(bookId, source.source_id, true);
          cacheSet(hash, coverBuffer);
          console.log(`${TAG} [${hash}] catalog_db: loaded ${coverBuffer.length}b - ${ms()}`);
          return createImagePayload(coverBuffer, hash, ms, false);
        }
        if (coverFound !== 0) coverSourceService.updateCatalogCoverFound(bookId, source.source_id, false);
        break;
      }

      case 'flib': {
        if (!source.flib_id || !config.covers_path) break;
        const payload = await resolveNamedSourceCover(
          config.covers_path,
          String(source.flib_id),
          hash,
          `flib: source=${source.source_id} flib_id=${source.flib_id}`,
          ms,
        );
        if (payload) return payload;
        break;
      }

      case 'libgen': {
        if (!source.libgen_md5 || !config.covers_path) break;
        const payload = await resolveNamedSourceCover(
          config.covers_path,
          source.libgen_md5,
          hash,
          `libgen: source=${source.source_id} md5=${source.libgen_md5}`,
          ms,
        );
        if (payload) return payload;
        break;
      }
    }
  }

  return null;
}

async function resolveNamedSourceCover(
  coversPath: string,
  name: string,
  hash: string,
  logContext: string,
  ms: () => string,
): Promise<BookCoverPayload | null> {
  for (const ext of SOURCE_EXTENSIONS) {
    const coverPath = join(coversPath, `${name}.${ext}`);
    if (fsExistsSync(coverPath)) {
      try {
        const content = await readFile(coverPath);
        console.log(`${TAG} [${hash}] ${logContext} - ${ms()}`);
        return createImagePayload(content, hash, ms, true);
      } catch { /* unreadable */ }
    }
  }

  return null;
}

function createImagePayload(
  data: Buffer,
  hash: string,
  ms: () => string,
  immutable: boolean,
): BookCoverPayload {
  const mimeType = detectMimeType(data);
  const cacheControl = immutable
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=86400, stale-while-revalidate=604800';
  console.log(`${TAG} [${hash}] serving ${mimeType} ${data.length}b - ${ms()}`);
  return { data, mimeType, cacheControl };
}

async function createJxlPayload(
  acceptsJxl: boolean,
  jxlBuffer: Buffer,
  hash: string,
  ms: () => string,
): Promise<BookCoverPayload> {
  const cacheControl = 'public, max-age=86400, stale-while-revalidate=604800';

  if (acceptsJxl) {
    console.log(`${TAG} [${hash}] serving raw JXL ${jxlBuffer.length}b - ${ms()}`);
    return {
      data: jxlBuffer,
      mimeType: 'image/jxl',
      cacheControl,
      varyAccept: true,
    };
  }

  const jpegBuffer = await jxlToJpeg(jxlBuffer);
  if (!jpegBuffer) {
    console.warn(`${TAG} [${hash}] JXL->JPEG failed, serving raw JXL ${jxlBuffer.length}b - ${ms()}`);
    return {
      data: jxlBuffer,
      mimeType: 'image/jxl',
      cacheControl,
      varyAccept: true,
    };
  }

  console.log(`${TAG} [${hash}] serving JPEG ${jpegBuffer.length}b (JXL was ${jxlBuffer.length}b) - ${ms()}`);
  return {
    data: jpegBuffer,
    mimeType: 'image/jpeg',
    cacheControl,
    varyAccept: true,
  };
}

function detectMimeType(data: Buffer): string {
  if (data.length < 4) return 'image/jpeg';
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg';
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png';
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'image/gif';
  if (data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46) return 'image/webp';
  return 'image/jpeg';
}
