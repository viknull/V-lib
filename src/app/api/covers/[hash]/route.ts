import { NextRequest, NextResponse } from 'next/server';
import { readFile, access } from 'fs/promises';
import { join } from 'path';
import { existsSync as fsExistsSync } from 'fs';
import type { InpxSourceConfig, CatalogDbSourceConfig } from '@/types/library';
import { readCoverFromArchive } from '@/services/inpxCoverService';
import { readCover } from '@/services/catalogDbCoverService';
import { jxlToJpeg } from '@/libs/jxlConvert';
import { cacheSet, withDedup } from '@/libs/coverCache';
import { coverSourceService } from '@/services/coverSourceService';

const TAG = '[covers]';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ hash: string }> }
) {
  const t0 = performance.now();
  const ms = () => `${(performance.now() - t0).toFixed(0)}ms`;

  try {
    const { hash } = await params;
    const { searchParams } = new URL(request.url);
    const src = searchParams.get('src'); // 'disk' | 'inpx' | 'catalog' | null (auto)
    const sid = searchParams.get('sid'); // catalog sourceId when src=catalog

    // ── Variant-specific requests ──────────────────────────────────────────────

    if (src === 'disk') {
      const coverFileName = hash.endsWith('.jpg') ? hash : `${hash}.jpg`;
      const coverPath = join(process.cwd(), 'data', 'covers', coverFileName);
      try {
        const content = await readFile(coverPath);
        return serveBuffer(content, hash, ms, true);
      } catch {
        return new NextResponse(null, { status: 404 });
      }
    }

    const bookId = parseInt(hash, 10);
    if (isNaN(bookId)) return new NextResponse(null, { status: 404 });

    if (src === 'inpx') {
      const sources = coverSourceService.getBookSources(bookId);
      const inpxSrc = sources.find(s => s.source_type === 'inpx');
      if (!inpxSrc?.inpx_folder || !inpxSrc?.inpx_filename) return new NextResponse(null, { status: 404 });
      const config = JSON.parse(inpxSrc.config) as InpxSourceConfig;
      if (!config.archives_path) return new NextResponse(null, { status: 404 });
      const coversPath = config.covers_path ?? join(config.archives_path, 'covers');
      const jxlBuffer = await readCoverFromArchive(coversPath, inpxSrc.inpx_folder, inpxSrc.inpx_filename);
      if (!jxlBuffer) return new NextResponse(null, { status: 404 });
      return serveJxl(request, jxlBuffer, hash, ms);
    }

    if (src === 'catalog') {
      if (!sid) return new NextResponse(null, { status: 404 });
      const sourceId = parseInt(sid, 10);
      if (isNaN(sourceId)) return new NextResponse(null, { status: 404 });
      const sources = coverSourceService.getBookSources(bookId);
      const catSrc = sources.find(s => s.source_type === 'catalog_db' && s.source_id === sourceId);
      if (!catSrc?.cat_catalog_id) return new NextResponse(null, { status: 404 });
      const config = JSON.parse(catSrc.config) as CatalogDbSourceConfig;
      const coversPath = config.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
      const coverBuffer = await withDedup(`${hash}-s${sourceId}`, () =>
        readCover(coversPath, catSrc.cat_catalog_id!, catSrc.cat_cover_filename ?? undefined)
      );
      if (!coverBuffer) {
        if (catSrc.cat_cover_found !== 0) coverSourceService.updateCatalogCoverFound(bookId, sourceId, false);
        return new NextResponse(null, { status: 404 });
      }
      if (catSrc.cat_cover_found !== 1) coverSourceService.updateCatalogCoverFound(bookId, sourceId, true);
      return serveBuffer(coverBuffer, hash, ms, false);
    }

    // ── Default auto-resolution: iterate all book sources ──────────────────────

    const result = await findCoverFromSources(request, bookId, hash, ms);
    if (result) return result;

    console.log(`${TAG} [${hash}] no cover found in any source — ${ms()}`);
    return new NextResponse(null, { status: 404 });

  } catch (error) {
    console.error(`${TAG} cover image error:`, error);
    return NextResponse.json({ error: 'Failed to load cover' }, { status: 500 });
  }
}

// ─── Cover resolution from all book sources ───────────────────────────────────

/**
 * Перебрать все источники книги и найти первую доступную обложку.
 * Порядок: primary_source_id первым, затем filesystem → inpx → catalog_db → flib → libgen.
 */
async function findCoverFromSources(
  request: NextRequest,
  bookId: number,
  hash: string,
  ms: () => string,
): Promise<NextResponse | null> {
  // Сначала проверяем books.cover_path (прямой путь, установленный при импорте)
  const coverPath = coverSourceService.getBookCoverPath(bookId);
  if (coverPath) {
    const resolvedPath = coverPath.startsWith('/') || /^[A-Za-z]:/.test(coverPath)
      ? coverPath
      : join(process.cwd(), coverPath);
    try {
      await access(resolvedPath);
      const content = await readFile(resolvedPath);
      console.log(`${TAG} [${hash}] cover_path → ${resolvedPath} — ${ms()}`);
      return serveBuffer(content, hash, ms, true);
    } catch { /* not accessible, fall through */ }
  }

  const sources = coverSourceService.getBookSources(bookId);
  if (!sources.length) {
    console.log(`${TAG} [${hash}] no sources for book — ${ms()}`);
    return null;
  }

  for (const src of sources) {
    const config = JSON.parse(src.config);

    switch (src.source_type) {
      case 'filesystem': {
        if (!src.fs_cover_filename || !config.covers_path) break;
        const coverPath = join(config.covers_path, src.fs_cover_filename);
        if (fsExistsSync(coverPath)) {
          try {
            const content = await readFile(coverPath);
            console.log(`${TAG} [${hash}] filesystem: source=${src.source_id} → ${coverPath} — ${ms()}`);
            return serveBuffer(content, hash, ms, true);
          } catch { /* unreadable */ }
        }
        break;
      }

      case 'inpx': {
        const { inpx_folder: folder, inpx_filename: filename } = src;
        if (!folder || !filename) break;
        const inpxConfig = config as InpxSourceConfig;
        if (!inpxConfig.archives_path) break;
        const coversPath = inpxConfig.covers_path ?? join(inpxConfig.archives_path, 'covers');
        console.log(`${TAG} [${hash}] inpx: source=${src.source_id} folder="${folder}" file="${filename}" — ${ms()}`);
        const jxlBuffer = await withDedup(hash, () => readCoverFromArchive(coversPath, folder, filename));
        if (jxlBuffer) {
          cacheSet(hash, jxlBuffer);
          console.log(`${TAG} [${hash}] inpx: loaded ${jxlBuffer.length}b — ${ms()}`);
          return serveJxl(request, jxlBuffer, hash, ms);
        }
        break;
      }

      case 'catalog_db': {
        const { cat_catalog_id: catalogId, cat_cover_found: coverFound, cat_cover_filename: coverFilename } = src;
        if (!catalogId) break;
        if (coverFound === 0) break; // подтверждённо отсутствует
        const catConfig = config as CatalogDbSourceConfig;
        const coversPath = catConfig.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
        console.log(`${TAG} [${hash}] catalog_db: source=${src.source_id} catalogId=${catalogId} — ${ms()}`);
        const coverBuffer = await withDedup(hash, () => readCover(coversPath, catalogId, coverFilename ?? undefined));
        if (coverBuffer) {
          if (coverFound !== 1) coverSourceService.updateCatalogCoverFound(bookId, src.source_id, true);
          cacheSet(hash, coverBuffer);
          console.log(`${TAG} [${hash}] catalog_db: loaded ${coverBuffer.length}b — ${ms()}`);
          return serveBuffer(coverBuffer, hash, ms, false);
        }
        if (coverFound !== 0) coverSourceService.updateCatalogCoverFound(bookId, src.source_id, false);
        break;
      }

      case 'flib': {
        if (!src.flib_id || !config.covers_path) break;
        for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
          const coverPath = join(config.covers_path, `${src.flib_id}.${ext}`);
          if (fsExistsSync(coverPath)) {
            try {
              const content = await readFile(coverPath);
              console.log(`${TAG} [${hash}] flib: source=${src.source_id} flib_id=${src.flib_id} — ${ms()}`);
              return serveBuffer(content, hash, ms, true);
            } catch { /* unreadable */ }
          }
        }
        break;
      }

      case 'libgen': {
        if (!src.libgen_md5 || !config.covers_path) break;
        for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
          const coverPath = join(config.covers_path, `${src.libgen_md5}.${ext}`);
          if (fsExistsSync(coverPath)) {
            try {
              const content = await readFile(coverPath);
              console.log(`${TAG} [${hash}] libgen: source=${src.source_id} md5=${src.libgen_md5} — ${ms()}`);
              return serveBuffer(content, hash, ms, true);
            } catch { /* unreadable */ }
          }
        }
        break;
      }
    }
  }

  return null;
}

// ─── Image serving ────────────────────────────────────────────────────────────

/**
 * Serve raw image buffer. Detects MIME from magic bytes.
 * immutable=true → 1-year cache (filesystem covers); false → 1-day + stale revalidate.
 */
function serveBuffer(data: Buffer, hash: string, ms: () => string, immutable: boolean): NextResponse {
  const mimeType = detectMimeType(data);
  const cacheControl = immutable
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=86400, stale-while-revalidate=604800';
  console.log(`${TAG} [${hash}] serving ${mimeType} ${data.length}b — ${ms()}`);
  return new NextResponse(new Uint8Array(data), {
    headers: { 'Content-Type': mimeType, 'Cache-Control': cacheControl },
  });
}

/**
 * Serve JXL buffer: raw JXL if browser supports it, otherwise convert to JPEG.
 */
async function serveJxl(
  request: NextRequest,
  jxlBuffer: Buffer,
  hash: string,
  ms: () => string,
): Promise<NextResponse> {
  const acceptsJxl = request.headers.get('Accept')?.includes('image/jxl') ?? false;

  if (acceptsJxl) {
    console.log(`${TAG} [${hash}] serving raw JXL ${jxlBuffer.length}b — ${ms()}`);
    return new NextResponse(new Uint8Array(jxlBuffer), {
      headers: {
        'Content-Type': 'image/jxl',
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'Vary': 'Accept',
      },
    });
  }

  const jpegBuffer = await jxlToJpeg(jxlBuffer);
  if (!jpegBuffer) {
    console.warn(`${TAG} [${hash}] JXL→JPEG failed, serving raw JXL ${jxlBuffer.length}b — ${ms()}`);
    return new NextResponse(new Uint8Array(jxlBuffer), {
      headers: {
        'Content-Type': 'image/jxl',
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'Vary': 'Accept',
      },
    });
  }

  console.log(`${TAG} [${hash}] serving JPEG ${jpegBuffer.length}b (JXL was ${jxlBuffer.length}b) — ${ms()}`);
  return new NextResponse(new Uint8Array(jpegBuffer), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
      'Vary': 'Accept',
    },
  });
}

function detectMimeType(data: Buffer): string {
  if (data.length < 4) return 'image/jpeg';
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg';
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png';
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'image/gif';
  if (data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46) return 'image/webp';
  return 'image/jpeg';
}
