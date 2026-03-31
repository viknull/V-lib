import sharp from 'sharp';

const TAG = '[jxlConvert]';

let jxlDecodeInitialized = false;
let jxlDecode: ((data: ArrayBuffer) => Promise<ImageData>) | null = null;

async function getDecoder(): Promise<(data: ArrayBuffer) => Promise<ImageData>> {
  if (jxlDecode) return jxlDecode;

  console.log(`${TAG} initialising wasm JXL decoder (@jsquash/jxl)...`);
  const mod = await import('@jsquash/jxl');
  if (!jxlDecodeInitialized) {
    if ('initialise' in mod && typeof (mod as any).initialise === 'function') {
      await (mod as any).initialise();
    }
    jxlDecodeInitialized = true;
    console.log(`${TAG} wasm decoder ready`);
  }
  jxlDecode = mod.decode as unknown as (data: ArrayBuffer) => Promise<ImageData>;
  return jxlDecode;
}

/**
 * Converts a JXL buffer to JPEG using wasm decoder + sharp.
 * Returns null if conversion fails.
 */
export async function jxlToJpeg(jxlBuffer: Buffer, quality = 85): Promise<Buffer | null> {
  try {
    console.log(`${TAG} decoding JXL (${jxlBuffer.length} bytes)...`);
    const decode = await getDecoder();
    const imageData = await decode(jxlBuffer.buffer.slice(
      jxlBuffer.byteOffset,
      jxlBuffer.byteOffset + jxlBuffer.byteLength,
    ) as ArrayBuffer);

    console.log(`${TAG} decoded: ${imageData.width}×${imageData.height}, encoding to JPEG q=${quality}...`);
    const jpeg = await sharp(Buffer.from(imageData.data.buffer), {
      raw: {
        width: imageData.width,
        height: imageData.height,
        channels: 4,
      },
    })
      .jpeg({ quality })
      .toBuffer();

    console.log(`${TAG} JPEG ready: ${jpeg.length} bytes`);
    return jpeg;
  } catch (err) {
    console.error(`${TAG} JXL→JPEG conversion failed:`, err);
    return null;
  }
}
