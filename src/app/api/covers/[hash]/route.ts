import { NextRequest, NextResponse } from 'next/server';
import { readFile, access } from 'fs/promises';
import { join } from 'path';
import { getDb } from '@/libs/database';
import type { InpxSourceConfig, CatalogDbSourceConfig } from '@/types/library';
import { readCoverFromArchive } from '@/services/inpxCoverService';
import { readCover } from '@/services/catalogDbCoverService';
import { jxlToJpeg } from '@/libs/jxlConvert';
import { cacheGet, cacheSet, cacheStats, withDedup } from '@/libs/coverCache';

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
      const coverPath = join(process.cwd(), 'data', 'covers', `${hash}.jpg`);
      try {
        const content = await readFile(coverPath);
        return new NextResponse(new Uint8Array(content), {
          headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' },
        });
      } catch {
        return new NextResponse(null, { status: 404 });
      }
    }

    const bookId = parseInt(hash, 10);

    if (src === 'inpx') {
      if (isNaN(bookId)) return new NextResponse(null, { status: 404 });
      const inpxMeta = getInpxMeta(bookId);
      if (!inpxMeta) return new NextResponse(null, { status: 404 });
      const { folder, filename, config } = inpxMeta;
      const coversPath = config.covers_path ?? join(config.archives_path, 'covers');
      const jxlBuffer = await readCoverFromArchive(coversPath, folder, filename);
      if (!jxlBuffer) return new NextResponse(null, { status: 404 });
      return serveJxl(request, jxlBuffer, hash, ms);
    }

    if (src === 'catalog') {
      if (isNaN(bookId) || !sid) return new NextResponse(null, { status: 404 });
      const sourceId = parseInt(sid, 10);
      if (isNaN(sourceId)) return new NextResponse(null, { status: 404 });
      const sources = getCatalogDbSources(bookId);
      const meta = sources.find(s => s.sourceId === sourceId);
      if (!meta) return new NextResponse(null, { status: 404 });
      const { catalogId, coverPath, coverFound, config } = meta;
      const coversPath = config.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
      const coverBuffer = await withDedup(`${hash}-s${sourceId}`, () =>
        readCover(coversPath, catalogId, coverPath)
      );
      if (!coverBuffer) {
        if (coverFound !== 0) updateCoverFound(bookId, sourceId, false);
        return new NextResponse(null, { status: 404 });
      }
      if (coverFound !== 1) updateCoverFound(bookId, sourceId, true);
      return serveImage(request, coverBuffer, hash, ms);
    }

    // ── Default auto-resolution (existing behaviour) ───────────────────────────

    // 1. Try cover cached on disk (existing behaviour — no DB query needed)
    const coverPath = join(process.cwd(), 'data', 'covers', `${hash}.jpg`);
    try {
      await access(coverPath);
      const content = await readFile(coverPath);
      return new NextResponse(new Uint8Array(content), {
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    } catch {
      // not on disk — try INPX archive below
    }

    if (isNaN(bookId)) {
      console.log(`${TAG} [${hash}] not a numeric id, no INPX fallback — ${ms()}`);
      return new NextResponse(null, { status: 404 });
    }

    // 2. Memory cache hit (JXL buffer)
    const cached = cacheGet(hash);
    if (cached) {
      console.log(`${TAG} [${hash}] cache hit (${cached.length} bytes) — ${ms()}`);
      return serveJxl(request, cached, hash, ms);
    }

    // 3. Look up INPX metadata
    const inpxMeta = getInpxMeta(bookId);
    if (inpxMeta) {
      const { folder, filename, config } = inpxMeta;
      const coversPath = config.covers_path ?? join(config.archives_path, 'covers');
      console.log(`${TAG} [${hash}] INPX lookup: coversPath="${coversPath}" folder="${folder}" filename="${filename}" — ${ms()}`);

      // 4. Read from archive — deduplicated: concurrent requests for same bookId
      const stats = cacheStats();
      console.log(`${TAG} [${hash}] cache: ${stats.entries} entries / ${stats.totalMB} MB`);

      const jxlBuffer = await withDedup(hash, () =>
        readCoverFromArchive(coversPath, folder, filename)
      );

      if (!jxlBuffer) {
        console.log(`${TAG} [${hash}] cover not found in INPX archive — ${ms()}`);
      } else {
        cacheSet(hash, jxlBuffer);
        console.log(`${TAG} [${hash}] INPX archive read done (${jxlBuffer.length} bytes) — ${ms()}`);
        return serveJxl(request, jxlBuffer, hash, ms);
      }
    }

    // 5. Try CatalogDB sources (all, sorted: confirmed-found first, unchecked next)
    const catalogDbSources = getCatalogDbSources(bookId);
    for (const meta of catalogDbSources) {
      const { catalogId, coverPath, sourceId, coverFound, config } = meta;
      const coversPath = config.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
      console.log(`${TAG} [${hash}] CatalogDB source=${sourceId} catalogId=${catalogId} coverFound=${coverFound ?? 'null'} — ${ms()}`);

      const coverBuffer = await withDedup(hash, () =>
        readCover(coversPath, catalogId, coverPath)
      );

      if (coverBuffer) {
        if (coverFound !== 1) updateCoverFound(bookId, sourceId, true);
        cacheSet(hash, coverBuffer);
        console.log(`${TAG} [${hash}] CatalogDB cover loaded (${coverBuffer.length} bytes) — ${ms()}`);
        return serveImage(request, coverBuffer, hash, ms);
      }

      // Cover not found — update mark so we skip this source next time
      updateCoverFound(bookId, sourceId, false);
      console.log(`${TAG} [${hash}] cover not found in CatalogDB source=${sourceId} — ${ms()}`);
    }

    // 6. No source found
    console.log(`${TAG} [${hash}] no cover metadata from any source — ${ms()}`);
    return new NextResponse(null, { status: 404 });

  } catch (error) {
    console.error(`${TAG} cover image error — ${ms()}:`, error);
    return NextResponse.json({ error: 'Failed to load cover' }, { status: 500 });
  }
}

/**
 * Serve JXL buffer: raw JXL if browser supports it, otherwise convert to JPEG.
 * Falls back to raw JXL if conversion fails.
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

/**
 * Serve image buffer (JPEG/PNG from CatalogDB).
 * Detects MIME type and sets appropriate headers.
 */
async function serveImage(
  request: NextRequest,
  imageBuffer: Buffer,
  hash: string,
  ms: () => string,
): Promise<NextResponse> {
  // Detect MIME type from magic bytes
  const mimeType = detectMimeType(imageBuffer);
  console.log(`${TAG} [${hash}] serving ${mimeType} ${imageBuffer.length}b — ${ms()}`);
  return new NextResponse(new Uint8Array(imageBuffer), {
    headers: {
      'Content-Type': mimeType,
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    },
  });
}

function detectMimeType(data: Buffer): string {
  if (data.length < 4) return 'image/jpeg';
  const b = data;
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp';
  return 'image/jpeg';
}

// ─── DB lookup ────────────────────────────────────────────────────────────────

interface InpxMeta {
  folder: string;
  filename: string;
  config: InpxSourceConfig;
}

function getInpxMeta(bookId: number): InpxMeta | null {
  try {
    const db = getDb();
    const row = db.prepare(
      `SELECT bsi.folder, bsi.filename, s.config
       FROM book_source_inpx bsi
       JOIN sources s ON s.id = bsi.source_id
       WHERE bsi.book_id = ?
       LIMIT 1`
    ).get(bookId) as { folder: string; filename: string; config: string } | undefined;

    if (!row) {
      console.log(`${TAG} getInpxMeta(${bookId}): no row in book_source_inpx`);
      return null;
    }
    const config = JSON.parse(row.config) as InpxSourceConfig;
    if (!config.archives_path) {
      console.log(`${TAG} getInpxMeta(${bookId}): source config has no archives_path`);
      return null;
    }
    return { folder: row.folder, filename: row.filename, config };
  } catch (err) {
    console.error(`${TAG} getInpxMeta(${bookId}) error:`, err);
    return null;
  }
}

interface CatalogDbMeta {
  catalogId: number;
  sourceId: number;
  coverPath?: string;
  coverFound: number | null; // NULL = unchecked, 0 = not found, 1 = found
  config: CatalogDbSourceConfig;
}

/**
 * Returns all CatalogDB sources for the given book, sorted so that:
 *   - cover_found = 1 (confirmed present) comes first  → fast path
 *   - cover_found = NULL (unchecked) comes next         → check and record
 *   - cover_found = 0 (confirmed absent) is excluded    → skip
 */
function getCatalogDbSources(bookId: number): CatalogDbMeta[] {
  try {
    const db = getDb();
    const rows = db.prepare(
      `SELECT bsc.catalog_id, bsc.source_id, bsc.cover_found, b.cover_path, s.config
       FROM book_source_catalog bsc
       JOIN books b ON b.id = bsc.book_id
       JOIN sources s ON s.id = bsc.source_id
       WHERE bsc.book_id = ? AND bsc.cover_found IS NOT 0
       ORDER BY bsc.cover_found DESC`
      // DESC: 1 (found) before NULL (unchecked); SQLite sorts NULLs last with DESC
    ).all(bookId) as {
      catalog_id: number;
      source_id: number;
      cover_found: number | null;
      cover_path: string | null;
      config: string;
    }[];

    if (!rows.length) {
      console.log(`${TAG} getCatalogDbSources(${bookId}): no eligible rows`);
      return [];
    }

    return rows.map(row => ({
      catalogId: row.catalog_id,
      sourceId: row.source_id,
      coverFound: row.cover_found,
      coverPath: row.cover_path || undefined,
      config: JSON.parse(row.config) as CatalogDbSourceConfig,
    }));
  } catch (err) {
    console.error(`${TAG} getCatalogDbSources(${bookId}) error:`, err);
    return [];
  }
}

/**
 * Persist cover existence result into book_source_catalog.
 * Called after each cover lookup attempt so subsequent requests skip re-checks.
 */
function updateCoverFound(bookId: number, sourceId: number, found: boolean): void {
  try {
    getDb().prepare(
      `UPDATE book_source_catalog SET cover_found = ? WHERE book_id = ? AND source_id = ?`
    ).run(found ? 1 : 0, bookId, sourceId);
  } catch (err) {
    console.error(`${TAG} updateCoverFound(${bookId}, ${sourceId}, ${found}) error:`, err);
  }
}
