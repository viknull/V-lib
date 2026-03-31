import { NextRequest, NextResponse } from 'next/server';
import { readFile, access } from 'fs/promises';
import { join } from 'path';
import { getDb } from '@/libs/database';
import type { InpxSourceConfig } from '@/types/library';
import { readCoverFromArchive } from '@/services/inpxCoverService';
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

    const bookId = parseInt(hash, 10);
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
    if (!inpxMeta) {
      console.log(`${TAG} [${hash}] no INPX metadata — ${ms()}`);
      return new NextResponse(null, { status: 404 });
    }

    const { folder, filename, config } = inpxMeta;
    const coversPath = config.covers_path ?? join(config.archives_path, 'covers');
    console.log(`${TAG} [${hash}] INPX lookup: coversPath="${coversPath}" folder="${folder}" filename="${filename}" — ${ms()}`);

    // 4. Read from archive — deduplicated: concurrent requests for same bookId
    //    share one promise instead of each opening the archive independently
    const stats = cacheStats();
    console.log(`${TAG} [${hash}] cache: ${stats.entries} entries / ${stats.totalMB} MB`);

    const jxlBuffer = await withDedup(hash, () =>
      readCoverFromArchive(coversPath, folder, filename)
    );

    if (!jxlBuffer) {
      console.log(`${TAG} [${hash}] cover not found in archive — ${ms()}`);
      return new NextResponse(null, { status: 404 });
    }

    // 5. Store in LRU cache for subsequent requests
    cacheSet(hash, jxlBuffer);

    console.log(`${TAG} [${hash}] archive read done (${jxlBuffer.length} bytes) — ${ms()}`);
    return serveJxl(request, jxlBuffer, hash, ms);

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
