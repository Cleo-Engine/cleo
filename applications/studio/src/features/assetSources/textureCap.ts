import { downloadedFile } from './download'

// Capping the size of a downloaded model's textures before the importer sees them. A source like Sketchfab hands
// over its models with the textures they were uploaded with, often 4K or 8K a map, which a placed prop seldom needs
// and the GPU pays for in full. Each image larger than the cap is scaled down (its longer side to the cap, its
// shape kept) and encoded again in its own format, under its own name and path: the glTF names its images by path,
// and a later repair (repair.ts) finds a texture's file by its name, so neither may change.
//
// One image at a time: an 8K map decodes to a quarter of a gigabyte. An image's size is read from its header, so
// one already within the cap is not decoded at all.

/** Decoding and encoding an image, injectable for tests. */
export interface ImageCodec {
  /** `image` scaled to `width` × `height` and encoded as `type`. */
  resize(image: Blob, width: number, height: number, type: string): Promise<Blob>
}

/**
 * The browser's codec. Colours are taken as they are stored (no colour-space conversion, no premultiplied alpha),
 * so a normal map or a packed occlusion-roughness-metalness map keeps its values.
 */
export const browserCodec: ImageCodec = {
  async resize(image, width, height, type) {
    const bitmap = await createImageBitmap(image, {
      resizeWidth: width, resizeHeight: height, resizeQuality: 'high', colorSpaceConversion: 'none', premultiplyAlpha: 'none',
    })
    try {
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('No 2D canvas to scale the texture on')
      ctx.drawImage(bitmap, 0, 0)
      return await canvas.convertToBlob(type === 'image/jpeg' ? { type, quality: 0.92 } : { type })
    } finally {
      bitmap.close()
    }
  },
}

const IMAGE = /\.(png|jpe?g|webp)$/i

const mimeOf = (name: string): string => {
  const ext = name.split('.').pop()?.toLowerCase()
  return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
}

/** An image's pixel size from its header (PNG, JPEG, WebP), or null for anything it cannot read. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const u16be = (i: number) => (bytes[i] << 8) | bytes[i + 1]
  const u32be = (i: number) => ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3]
  const u16le = (i: number) => bytes[i] | (bytes[i + 1] << 8)
  const u24le = (i: number) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16)
  // PNG: the signature, then IHDR's width and height.
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return { width: u32be(16), height: u32be(20) }
  // JPEG: walk the segments to the first start-of-frame.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue }
      const marker = bytes[i + 1]
      if (marker === 0xff) { i++; continue }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
      const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (sof) return { width: u16be(i + 7), height: u16be(i + 5) }
      i += 2 + u16be(i + 2)
    }
    return null
  }
  // WebP: RIFF....WEBP, then a VP8 / VP8L / VP8X chunk.
  if (bytes.length >= 30 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16))
    if (chunk === 'VP8 ') return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff }
    if (chunk === 'VP8L') {
      const b = bytes.subarray(21, 25)
      return { width: 1 + (((b[1] & 0x3f) << 8) | b[0]), height: 1 + (((b[3] & 0x0f) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6)) }
    }
    if (chunk === 'VP8X') return { width: 1 + u24le(24), height: 1 + u24le(27) }
  }
  return null
}

/** The size an image of `width` × `height` becomes with its longer side capped at `maxSide`, shape kept. */
export function cappedSize(width: number, height: number, maxSide: number): { width: number; height: number } | null {
  const longer = Math.max(width, height)
  if (longer <= maxSide) return null
  const scale = maxSide / longer
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

const relativePathOf = (file: File): string =>
  (file as File & { relativePath?: string }).relativePath || file.webkitRelativePath || file.name

/**
 * `files` with every image larger than `maxSide` scaled down to it; everything else as it was. Resolves to the new
 * list, in the same order, and how many images were scaled.
 */
export async function capModelTextures(files: readonly File[], maxSide: number, codec: ImageCodec = browserCodec): Promise<{ files: File[]; changed: number }> {
  const out: File[] = []
  let changed = 0
  for (const file of files) {
    if (!IMAGE.test(file.name)) { out.push(file); continue }
    // The header is in the first few kilobytes, except for a JPEG with a large EXIF block: read more then.
    let size = imageSize(new Uint8Array(await file.slice(0, 65536).arrayBuffer()))
    if (!size && file.size > 65536) size = imageSize(new Uint8Array(await file.arrayBuffer()))
    const target = size && cappedSize(size.width, size.height, maxSide)
    if (!target) { out.push(file); continue }
    const type = mimeOf(file.name)
    const blob = await codec.resize(file, target.width, target.height, type)
    out.push(downloadedFile(blob.type ? blob : new Blob([blob], { type }), file.name, relativePathOf(file)))
    changed++
  }
  return { files: out, changed }
}
