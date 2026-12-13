// Image bytes <-> RGBA pixels, for the wrinkle maps made here (engine animation/face/wrinkleBake.ts works on pixels):
// a normal map read raw (no colour management, so its vectors come through unchanged) and the results written as
// PNG files.

export interface Pixels {
  pixels: Uint8Array;
  width: number;
  height: number;
}

/** An image's pixels (RGBA8, rows top-down), scaled to fit `maxSize` on its longer side. */
export async function decodeImagePixels(bytes: Uint8Array, mime: string, maxSize = 2048): Promise<Pixels> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime || 'image/png' }), {
    colorSpaceConversion: 'none', premultiplyAlpha: 'none',
  });
  try {
    const k = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * k)), height = Math.max(1, Math.round(bitmap.height * k));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0, width, height);
    return { pixels: new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer), width, height };
  } finally {
    bitmap.close();
  }
}

/**
 * RGBA8 pixels as a PNG file's bytes, written here rather than through a canvas: a canvas keeps its pixels
 * premultiplied, which would wipe the colour of every pixel whose alpha is 0 -- and a region mask's alpha is a region
 * of its own, not opacity.
 */
export async function encodePng({ pixels, width, height }: Pixels): Promise<Uint8Array> {
  // Each row: filter 1 (each byte less the one 4 before it), which packs smooth maps far better than none.
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1), at = y * stride;
    raw[row] = 1;
    for (let i = 0; i < stride; i++) raw[row + 1 + i] = (pixels[at + i] - (i >= 4 ? pixels[at + i - 4] : 0)) & 255;
  }
  const zlib = new Uint8Array(await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height);
  header[8] = 8; header[9] = 6; header[10] = 0; header[11] = 0; header[12] = 0;   // 8 bits, RGBA, deflate, filtered, not interlaced
  const chunks = [chunk('IHDR', header), chunk('IDAT', zlib), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(8 + chunks.reduce((n, c) => n + c.length, 0));
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let o = 8;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Whether a file name is an image the Creator can read. */
export const isImageName = (name: string) => /\.(png|jpe?g|webp|bmp|tga|tiff?)$/i.test(name);

/** An image file's type from its name. */
export function imageMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', tga: 'image/x-tga', tif: 'image/tiff', tiff: 'image/tiff' } as Record<string, string>)[ext] ?? 'image/png';
}
