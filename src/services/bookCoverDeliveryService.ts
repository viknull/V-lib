import { isAbsolute, join } from 'node:path';
import sharp from 'sharp';
import type { CatalogDbSourceConfig, InpxSourceConfig } from '@/types/library';
import { cacheGet, cacheSet, withDedup } from '@/libs/coverCache';
import {
  readCoverDerivative,
  writeCoverDerivative,
  type CoverDerivativeFormat,
} from '@/libs/coverDerivativeCache';
import { jxlToImageVariant } from '@/libs/jxlConvert';
import { readCover } from '@/services/catalogDbCoverService';
import {
  coverSourceService,
  type BookCoverIdentity,
  type BookCoverSourceRow,
} from '@/services/coverSourceService';
import { readCoverFromArchive } from '@/services/inpxCoverService';
import { runtimeChildPath, runtimeReadFile } from '@/libs/runtimeFileAccess';

const TAG = '[covers]';
const DEBUG = process.env.DEBUG_COVERS === '1';
const SOURCE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

export const COVER_VARIANTS = {
  original: { width: undefined, quality: 85 },
  card: { width: 160, quality: 76 },
  'card-2x': { width: 320, quality: 80 },
  detail: { width: 800, quality: 82 },
} as const;

export type CoverVariant = keyof typeof COVER_VARIANTS;

export interface BookCoverRequest {
  hash: string;
  src: string | null;
  sid: string | null;
  acceptsJxl: boolean;
  acceptsWebp?: boolean;
  variant?: CoverVariant;
  version?: string | null;
}

export interface BookCoverPayload {
  data: Buffer;
  mimeType: string;
  cacheControl: string;
  varyAccept?: boolean;
  serverTiming?: string;
  cacheStatus?: 'memory' | 'disk' | 'generated' | 'source';
}

interface SourceCover {
  data: Buffer;
  kind: 'jxl' | 'image';
  sourceKey: string;
}

class CoverTiming {
  private readonly startedAt = performance.now();
  private readonly phases = new Map<string, number>();

  add(name: string, startedAt: number): void {
    this.phases.set(name, (this.phases.get(name) ?? 0) + performance.now() - startedAt);
  }

  header(): string {
    this.phases.set('total', performance.now() - this.startedAt);
    return Array.from(this.phases, ([name, duration]) => `${name};dur=${duration.toFixed(1)}`).join(', ');
  }
}

function debug(message: string): void {
  if (DEBUG) console.log(`${TAG} ${message}`);
}

export function parseCoverVariant(value: string | null | undefined): CoverVariant {
  return value && Object.prototype.hasOwnProperty.call(COVER_VARIANTS, value)
    ? value as CoverVariant
    : 'original';
}

export async function resolveBookCover(request: BookCoverRequest): Promise<BookCoverPayload | null> {
  const timing = new CoverTiming();
  const payload = await resolveBookCoverInternal({
    ...request,
    variant: request.variant ?? 'original',
    acceptsWebp: request.acceptsWebp ?? false,
  }, timing);
  if (payload) payload.serverTiming = timing.header();
  return payload;
}

async function resolveBookCoverInternal(
  request: Required<Pick<BookCoverRequest, 'hash' | 'acceptsJxl' | 'acceptsWebp' | 'variant'>>
    & Pick<BookCoverRequest, 'src' | 'sid' | 'version'>,
  timing: CoverTiming,
): Promise<BookCoverPayload | null> {
  if (request.src === 'disk') return resolveDiskCover(request, timing);

  const bookId = Number.parseInt(request.hash, 10);
  if (!Number.isFinite(bookId)) return null;

  const dbStartedAt = performance.now();
  const identity = coverSourceService.getBookCoverIdentity(bookId);
  timing.add('db', dbStartedAt);
  if (!identity) return null;

  const versioned = request.version === String(identity.updated_at);
  const outputFormat = chooseDerivativeFormat(request.variant, request.acceptsWebp);
  const derivativeKey = createDerivativeKey(bookId, identity, request, outputFormat);

  // Derived variants are checked before source discovery and network archive I/O.
  // Original JXL is excluded because capable clients should receive the raw source.
  if (request.variant !== 'original' || !request.acceptsJxl) {
    const cached = await readCachedDerivative(derivativeKey, outputFormat, timing);
    if (cached) return derivativePayload(cached.data, outputFormat, versioned, cached.status);
  }

  const source = await resolveRequestedSource(bookId, identity, request.src, request.sid, timing);
  if (!source) {
    debug(`[${bookId}] no cover found`);
    return null;
  }

  return createPayloadFromSource(source, derivativeKey, outputFormat, request, versioned, timing);
}

async function resolveDiskCover(
  request: Required<Pick<BookCoverRequest, 'hash' | 'acceptsJxl' | 'acceptsWebp' | 'variant'>>
    & Pick<BookCoverRequest, 'src' | 'sid' | 'version'>,
  timing: CoverTiming,
): Promise<BookCoverPayload | null> {
  const filename = request.hash.endsWith('.jpg') ? request.hash : `${request.hash}.jpg`;
  const sourceKey = `raw:disk:${filename}`;
  const source = await readCachedSource(sourceKey, async () => {
    try {
      const coversRoot = join(process.cwd(), 'data', 'covers');
      return await runtimeReadFile(runtimeChildPath(coversRoot, filename));
    } catch {
      return null;
    }
  }, timing);
  if (!source) return null;

  const format = chooseDerivativeFormat(request.variant, request.acceptsWebp);
  const derivativeKey = `cover:disk:${filename}:${request.variant}:${format}`;
  if (request.variant !== 'original') {
    const cached = await readCachedDerivative(derivativeKey, format, timing);
    if (cached) return derivativePayload(cached.data, format, true, cached.status);
  }
  return createPayloadFromSource(
    { data: source, kind: detectImageKind(source), sourceKey },
    derivativeKey,
    format,
    request,
    true,
    timing,
  );
}

function createDerivativeKey(
  bookId: number,
  identity: BookCoverIdentity,
  request: Pick<BookCoverRequest, 'src' | 'sid' | 'variant'>,
  format: CoverDerivativeFormat,
): string {
  const scope = request.src ? `${request.src}:${request.sid ?? ''}` : 'auto';
  return `cover:${bookId}:u${identity.updated_at}:p${identity.primary_source_id ?? 0}:${scope}:${request.variant}:${format}`;
}

async function readCachedDerivative(
  key: string,
  format: CoverDerivativeFormat,
  timing: CoverTiming,
): Promise<{ data: Buffer; status: 'memory' | 'disk' } | null> {
  const memory = cacheGet(key);
  if (memory) return { data: memory, status: 'memory' };

  const startedAt = performance.now();
  const disk = await readCoverDerivative(key, format);
  timing.add('cache', startedAt);
  if (!disk) return null;
  cacheSet(key, disk);
  return { data: disk, status: 'disk' };
}

async function resolveRequestedSource(
  bookId: number,
  identity: BookCoverIdentity,
  requestedSource: string | null,
  requestedSourceId: string | null,
  timing: CoverTiming,
): Promise<SourceCover | null> {
  if (!requestedSource && identity.cover_path) {
    const resolvedPath = isAbsolute(identity.cover_path)
      ? identity.cover_path
      : runtimeChildPath(process.cwd(), identity.cover_path);
    const key = `raw:path:${resolvedPath}`;
    const data = await readCachedSource(key, async () => {
      try { return await runtimeReadFile(resolvedPath); } catch { return null; }
    }, timing);
    if (data) return { data, kind: detectImageKind(data), sourceKey: key };
  }

  const dbStartedAt = performance.now();
  const sources = coverSourceService.getBookSources(bookId);
  timing.add('db', dbStartedAt);

  const sourceId = requestedSourceId ? Number.parseInt(requestedSourceId, 10) : null;
  const requestedType = requestedSource === 'catalog' ? 'catalog_db' : requestedSource;
  const candidates = requestedType
    ? sources.filter((source) => source.source_type === requestedType
      && (requestedType !== 'catalog_db' || sourceId === source.source_id))
    : sources;

  for (const source of candidates) {
    const resolved = await readSourceCover(bookId, source, timing);
    if (resolved) return resolved;
  }
  return null;
}

async function readSourceCover(
  bookId: number,
  source: BookCoverSourceRow,
  timing: CoverTiming,
): Promise<SourceCover | null> {
  let config: Record<string, any>;
  try {
    config = JSON.parse(source.config) as Record<string, any>;
  } catch {
    return null;
  }

  switch (source.source_type) {
    case 'filesystem': {
      if (!source.fs_cover_filename || !config.covers_path) return null;
      const path = runtimeChildPath(config.covers_path, source.fs_cover_filename);
      const key = `raw:filesystem:${source.source_id}:${source.fs_cover_filename}`;
      const data = await readCachedSource(key, async () => {
        try { return await runtimeReadFile(path); } catch { return null; }
      }, timing);
      return data ? { data, kind: detectImageKind(data), sourceKey: key } : null;
    }

    case 'inpx': {
      const folder = source.inpx_folder;
      const filename = source.inpx_filename;
      const inpxConfig = config as unknown as InpxSourceConfig;
      if (!folder || !filename || !inpxConfig.archives_path) return null;
      const coversPath = inpxConfig.covers_path ?? join(inpxConfig.archives_path, 'covers');
      const key = `raw:inpx:${source.source_id}:${folder}:${filename}`;
      const data = await readCachedSource(key, () => readCoverFromArchive(coversPath, folder, filename), timing, 'archive');
      return data ? { data, kind: 'jxl', sourceKey: key } : null;
    }

    case 'catalog_db': {
      if (!source.cat_catalog_id || source.cat_cover_found === 0) return null;
      const catalogConfig = config as unknown as CatalogDbSourceConfig;
      const coversPath = catalogConfig.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
      const key = `raw:catalog:${source.source_id}:${source.cat_catalog_id}:${source.cat_cover_filename ?? ''}`;
      const data = await readCachedSource(key, () => readCover(
        coversPath,
        source.cat_catalog_id!,
        source.cat_cover_filename ?? undefined,
      ), timing, 'archive');
      if (!data) {
        if (source.cat_cover_found !== 0) {
          coverSourceService.updateCatalogCoverFound(bookId, source.source_id, source.cat_catalog_id!, false);
        }
        return null;
      }
      if (source.cat_cover_found !== 1) {
        coverSourceService.updateCatalogCoverFound(bookId, source.source_id, source.cat_catalog_id!, true);
      }
      return { data, kind: detectImageKind(data), sourceKey: key };
    }

    case 'flib':
      return source.flib_id && config.covers_path
        ? readNamedSource(config.covers_path, String(source.flib_id), `flib:${source.source_id}`, timing)
        : null;

    case 'libgen':
      return source.libgen_md5 && config.covers_path
        ? readNamedSource(config.covers_path, source.libgen_md5, `libgen:${source.source_id}`, timing)
        : null;

    default:
      return null;
  }
}

async function readNamedSource(
  coversPath: string,
  name: string,
  prefix: string,
  timing: CoverTiming,
): Promise<SourceCover | null> {
  for (const extension of SOURCE_EXTENSIONS) {
    const key = `raw:${prefix}:${name}.${extension}`;
    const data = await readCachedSource(key, async () => {
      try { return await runtimeReadFile(runtimeChildPath(coversPath, `${name}.${extension}`)); } catch { return null; }
    }, timing);
    if (data) return { data, kind: detectImageKind(data), sourceKey: key };
  }
  return null;
}

async function readCachedSource(
  key: string,
  loader: () => Promise<Buffer | null>,
  timing: CoverTiming,
  phase = 'source',
): Promise<Buffer | null> {
  const cached = cacheGet(key);
  if (cached) return cached;

  const startedAt = performance.now();
  const data = await withDedup(key, loader);
  timing.add(phase, startedAt);
  if (data) cacheSet(key, data);
  return data;
}

async function createPayloadFromSource(
  source: SourceCover,
  derivativeKey: string,
  format: CoverDerivativeFormat,
  request: Required<Pick<BookCoverRequest, 'acceptsJxl' | 'variant'>>,
  versioned: boolean,
  timing: CoverTiming,
): Promise<BookCoverPayload> {
  if (request.variant === 'original' && source.kind === 'image') {
    return {
      data: source.data,
      mimeType: detectMimeType(source.data),
      cacheControl: cacheControl(versioned),
      cacheStatus: 'source',
    };
  }

  if (request.variant === 'original' && source.kind === 'jxl' && request.acceptsJxl) {
    return {
      data: source.data,
      mimeType: 'image/jxl',
      cacheControl: cacheControl(versioned),
      varyAccept: true,
      cacheStatus: 'source',
    };
  }

  const generated = await withDedup(derivativeKey, async () => {
    const disk = await readCoverDerivative(derivativeKey, format);
    if (disk) return disk;

    const variant = COVER_VARIANTS[request.variant];
    const transformStartedAt = performance.now();
    const value = source.kind === 'jxl'
      ? await jxlToImageVariant(source.data, {
          width: variant.width,
          quality: variant.quality,
          format,
        })
      : await transformImage(source.data, variant.width, variant.quality, format);
    timing.add('transform', transformStartedAt);
    if (value) await writeCoverDerivative(derivativeKey, format, value);
    return value;
  });

  if (!generated) {
    return {
      data: source.data,
      mimeType: source.kind === 'jxl' ? 'image/jxl' : detectMimeType(source.data),
      cacheControl: cacheControl(versioned),
      varyAccept: source.kind === 'jxl',
      cacheStatus: 'source',
    };
  }

  cacheSet(derivativeKey, generated);
  return derivativePayload(generated, format, versioned, 'generated');
}

async function transformImage(
  source: Buffer,
  width: number | undefined,
  quality: number,
  format: CoverDerivativeFormat,
): Promise<Buffer | null> {
  try {
    let pipeline = sharp(source).rotate();
    if (width) pipeline = pipeline.resize({ width, withoutEnlargement: true, fit: 'inside' });
    return format === 'webp'
      ? await pipeline.webp({ quality, effort: 4 }).toBuffer()
      : await pipeline.jpeg({ quality, mozjpeg: true }).toBuffer();
  } catch (error) {
    console.warn(`${TAG} image transform failed:`, (error as Error).message);
    return null;
  }
}

function chooseDerivativeFormat(variant: CoverVariant, acceptsWebp: boolean): CoverDerivativeFormat {
  return variant !== 'original' && acceptsWebp ? 'webp' : 'jpeg';
}

function derivativePayload(
  data: Buffer,
  format: CoverDerivativeFormat,
  versioned: boolean,
  status: BookCoverPayload['cacheStatus'],
): BookCoverPayload {
  return {
    data,
    mimeType: format === 'webp' ? 'image/webp' : 'image/jpeg',
    cacheControl: cacheControl(versioned),
    varyAccept: true,
    cacheStatus: status,
  };
}

function cacheControl(versioned: boolean): string {
  return versioned
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=86400, stale-while-revalidate=604800';
}

function detectImageKind(data: Buffer): SourceCover['kind'] {
  return isJxl(data) ? 'jxl' : 'image';
}

function isJxl(data: Buffer): boolean {
  return (data.length >= 2 && data[0] === 0xff && data[1] === 0x0a)
    || (data.length >= 12
      && data.subarray(0, 12).equals(Buffer.from([0, 0, 0, 12, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a])));
}

function detectMimeType(data: Buffer): string {
  if (isJxl(data)) return 'image/jxl';
  if (data.length < 4) return 'image/jpeg';
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg';
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png';
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'image/gif';
  if (data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46) return 'image/webp';
  return 'image/jpeg';
}
