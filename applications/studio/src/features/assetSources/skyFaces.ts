// An HDRI sky's faces and its panorama as image files: what the ingest registers, and what a repair cuts again
// (useSourceRepair).

/** An RGBA8 face as a PNG file. */
export function facePng(pixels: Uint8ClampedArray, size: number, name: string): Promise<File> {
  return rgbaPng(pixels, size, size, name)
}

/** An RGBA8 image as a PNG file: an HDRI sky's face, or its 2:1 panorama. */
export async function rgbaPng(pixels: Uint8ClampedArray, width: number, height: number, name: string): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2D canvas to encode the sky with')
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not encode the sky')
  return new File([blob], name, { type: 'image/png' })
}
