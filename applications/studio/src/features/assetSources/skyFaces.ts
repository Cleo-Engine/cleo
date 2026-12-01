// An HDRI sky's faces as image files: what the ingest registers, and what a repair cuts again (useSourceRepair).

/** An RGBA8 face as a PNG file. */
export async function facePng(pixels: Uint8ClampedArray, size: number, name: string): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2D canvas to encode the sky faces with')
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), size, size), 0, 0)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not encode a sky face')
  return new File([blob], name, { type: 'image/png' })
}
