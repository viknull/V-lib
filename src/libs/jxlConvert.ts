import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const TAG = '[jxlConvert]';
const DEBUG = process.env.DEBUG_JXL_CONVERT === '1';
const configuredConcurrency = Number.parseInt(process.env.JXL_CONVERT_CONCURRENCY ?? '2', 10);
const MAX_CONCURRENT = Number.isFinite(configuredConcurrency)
  ? Math.min(8, Math.max(1, configuredConcurrency))
  : 2;

type JxlDecoder = (data: ArrayBuffer) => Promise<ImageData>;
type JxlDecoderModule = {
  default: JxlDecoder;
  init: (module: WebAssembly.Module) => Promise<unknown>;
};

export interface JxlVariantOptions {
  width?: number;
  quality?: number;
  format?: 'jpeg' | 'webp';
}

let decoderPromise: Promise<JxlDecoder> | null = null;
let activeTransforms = 0;
const transformQueue: Array<() => void> = [];

function debug(message: string): void {
  if (DEBUG) console.log(`${TAG} ${message}`);
}

async function loadDecoder(): Promise<JxlDecoder> {
  debug('initialising wasm decoder (@jsquash/jxl)');

  // @jsquash's default Node path attempts fetch(file://.../jxl_dec.wasm),
  // which fails under Node and Next's patched fetch. Compile it explicitly.
  const resolveFromProject = createRequire(join(process.cwd(), 'package.json'));
  const decoderPath = resolveFromProject.resolve('@jsquash/jxl/decode.js');
  const wasmPath = resolveFromProject.resolve('@jsquash/jxl/codec/dec/jxl_dec.wasm');
  const [{ default: decode, init }, wasm] = await Promise.all([
    import(
      /* webpackIgnore: true */
      /* turbopackIgnore: true */
      pathToFileURL(decoderPath).href
    ) as Promise<JxlDecoderModule>,
    readFile(wasmPath),
  ]);

  await init(new WebAssembly.Module(wasm));
  debug('wasm decoder ready');
  return decode;
}

function getDecoder(): Promise<JxlDecoder> {
  if (!decoderPromise) {
    decoderPromise = loadDecoder().catch((error) => {
      decoderPromise = null;
      throw error;
    });
  }
  return decoderPromise;
}

async function acquireTransformSlot(): Promise<() => void> {
  if (activeTransforms >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => transformQueue.push(resolve));
  }
  activeTransforms++;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeTransforms--;
    transformQueue.shift()?.();
  };
}

/** Decode JXL and produce a bounded JPEG/WebP variant. */
export async function jxlToImageVariant(
  jxlBuffer: Buffer,
  options: JxlVariantOptions = {},
): Promise<Buffer | null> {
  const release = await acquireTransformSlot();
  try {
    const { width, quality = 85, format = 'jpeg' } = options;
    const decode = await getDecoder();
    const imageData = await decode(jxlBuffer.buffer.slice(
      jxlBuffer.byteOffset,
      jxlBuffer.byteOffset + jxlBuffer.byteLength,
    ) as ArrayBuffer);
    const pixels = Buffer.from(
      imageData.data.buffer,
      imageData.data.byteOffset,
      imageData.data.byteLength,
    );

    let pipeline = sharp(pixels, {
      raw: {
        width: imageData.width,
        height: imageData.height,
        channels: 4,
      },
    });
    if (width) {
      pipeline = pipeline.resize({ width, withoutEnlargement: true, fit: 'inside' });
    }

    const result = format === 'webp'
      ? await pipeline.webp({ quality, effort: 4 }).toBuffer()
      : await pipeline.jpeg({ quality, mozjpeg: true }).toBuffer();
    debug(`${jxlBuffer.length}b JXL -> ${result.length}b ${format} width=${width ?? 'original'}`);
    return result;
  } catch (error) {
    // Avoid passing Error objects to Next dev: malformed Turbopack source maps
    // can turn one useful error into a long source-map warning cascade.
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error(`${TAG} conversion failed: ${message}`);
    return null;
  } finally {
    release();
  }
}

/** Backward-compatible original-size JPEG conversion. */
export function jxlToJpeg(jxlBuffer: Buffer, quality = 85): Promise<Buffer | null> {
  return jxlToImageVariant(jxlBuffer, { format: 'jpeg', quality });
}

export function jxlTransformStats(): { active: number; queued: number; limit: number } {
  return { active: activeTransforms, queued: transformQueue.length, limit: MAX_CONCURRENT };
}
