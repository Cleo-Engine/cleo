// RGBA pixels (tightly packed, top row first, as the engine's still capture hands them back) as compressed image
// bytes: the project cover's JPEG, a high-fidelity screenshot's PNG.

/** Encode `rgba` (`width` x `height`) as `mime` (PNG ignores `quality`). */
export async function encodeRgba(rgba: Uint8Array, width: number, height: number, mime: string, quality?: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2D canvas to encode the capture with')
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
  const blob = await canvas.convertToBlob(quality === undefined ? { type: mime } : { type: mime, quality })
  return new Uint8Array(await blob.arrayBuffer())
}
