// A published application's PNG textures re-encoded as LOSSLESS WebP when that is smaller and decodes to exactly the
// same pixels: about a quarter off the PNGs, the largest share of most applications. What WebP cannot carry stays PNG:
//
//   - an image with any transparency: a canvas premultiplies alpha, so its colours under partial alpha would not
//     survive the round trip (a libwebp encoder with `exact` could; the browser's canvas cannot). A PNG saved with
//     an alpha channel that is opaque everywhere -- what every canvas writes -- converts: that is told by its
//     pixels, not its header;
//   - more than 8 bits per channel (a 16-bit height map): WebP is 8-bit;
//   - a PNG with a gamma or colour profile (gAMA, iCCP, cHRM): the browser corrects for those when an application
//     decodes the PNG, and the WebP would lose them -- the same bytes, different pixels on screen;
//   - a browser whose canvas cannot encode WebP (it answers PNG), or one that encoded lossily.
//
// Every candidate is decoded back and compared pixel for pixel before it is used. Encoding at the canvas's top
// quality is slow (seconds for a large texture), so results are cached by content: a project publishes them once.
//
// Runs in projectWorker.ts (OffscreenCanvas and createImageBitmap are worker globals); without them, nothing changes.

/** One texture of an application's data, as buildMultiSceneGameData hands it to the packer. */
export interface TextureBytes { id: string; bytes: Uint8Array; mime: string; config?: unknown }

/** Where converted textures are remembered between publishes, by the PNG's content key. `null`: not convertible. */
export interface WebpCache {
  get(key: string): Promise<Uint8Array | null | undefined>;
  set(key: string, value: Uint8Array | null): Promise<void>;
}

/** A WebP must save at least this share of the PNG, or the PNG ships. */
const MIN_SAVING = 0.03;

/** A PNG's content key: its length and two independent 32-bit hashes of its bytes. */
export function pngKey(bytes: Uint8Array): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    const v = bytes[i];
    a = Math.imul(a ^ v, 0x01000193);
    b = Math.imul((b ^ v) + 0x7f4a7c15, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return `${bytes.length.toString(16)}-${(a >>> 0).toString(16)}-${(b >>> 0).toString(16)}`;
}

/**
 * Whether a PNG may become a lossless WebP, from its header and chunks alone: 8 bits per channel, and no gamma or
 * colour profile. Whether it is opaque is its pixels' to say (losslessWebpOf). Null when it is not a PNG at all.
 */
export function pngConvertible(bytes: Uint8Array): boolean | null {
  if (bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4E || bytes[3] !== 0x47) return null;
  if (bytes[24] !== 8) return false;
  let at = 8;
  while (at + 8 <= bytes.length) {
    const len = ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (type === 'gAMA' || type === 'iCCP' || type === 'cHRM') return false;
    if (type === 'IDAT' || type === 'IEND') return true;
    at += 12 + len;
  }
  return true;
}

/** The pixels of an encoded image, as the canvas sees them (no colour conversion, alpha not premultiplied). */
async function pixelsOf(bytes: Uint8Array, mime: string): Promise<{ data: Uint8ClampedArray; width: number; height: number } | null> {
  const g = globalThis as any;
  try {
    const bitmap: ImageBitmap = await g.createImageBitmap(new Blob([bytes as BlobPart], { type: mime }),
      { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const canvas = new g.OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    return { data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
  } catch {
    return null;
  }
}

/** The lossless WebP of a PNG that is opaque everywhere, verified pixel for pixel, or null when it cannot be one or is no smaller. */
export async function losslessWebpOf(png: Uint8Array): Promise<Uint8Array | null> {
  const g = globalThis as any;
  if (typeof g.OffscreenCanvas !== 'function' || typeof g.createImageBitmap !== 'function') return null;
  if (pngConvertible(png) !== true) return null;
  const source = await pixelsOf(png, 'image/png');
  if (!source) return null;
  for (let i = 3; i < source.data.length; i += 4) if (source.data[i] !== 255) return null;
  let webp: Uint8Array;
  try {
    const canvas = new g.OffscreenCanvas(source.width, source.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new g.ImageData(source.data, source.width, source.height), 0, 0);
    // Quality 1 is the canvas encoder's lossless mode; anything less is lossy. Checked below either way.
    const blob: Blob = await canvas.convertToBlob({ type: 'image/webp', quality: 1 });
    if (blob.type !== 'image/webp') return null;
    webp = new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
  if (webp.byteLength > png.byteLength * (1 - MIN_SAVING)) return null;
  const back = await pixelsOf(webp, 'image/webp');
  if (!back || back.width !== source.width || back.height !== source.height) return null;
  for (let i = 0; i < source.data.length; i++) if (back.data[i] !== source.data[i]) return null;
  return webp;
}

/**
 * Replace each convertible PNG in `textures` by its lossless WebP, in place (bytes and mime). Returns how many
 * bytes it saved. `cache` remembers results (and the PNGs that cannot convert) across publishes.
 */
export async function convertTexturesToWebp(textures: TextureBytes[], cache?: WebpCache,
                                            onProgress?: (done: number, total: number) => void): Promise<number> {
  const pngs = textures.filter(t => t?.bytes && (t.mime === 'image/png' || pngConvertible(asBytes(t.bytes)) !== null));
  let saved = 0, done = 0;
  for (const t of pngs) {
    const png = asBytes(t.bytes);
    if (pngConvertible(png) !== true) { onProgress?.(++done, pngs.length); continue; }
    const key = pngKey(png);
    let webp = await cache?.get(key).catch(() => undefined);
    if (webp === undefined) {
      webp = await losslessWebpOf(png);
      await cache?.set(key, webp).catch(() => {});
    }
    if (webp) {
      saved += png.byteLength - webp.byteLength;
      t.bytes = webp;
      t.mime = 'image/webp';
    }
    onProgress?.(++done, pngs.length);
  }
  return saved;
}

const asBytes = (input: any): Uint8Array => (input instanceof Uint8Array ? input : new Uint8Array(input));
