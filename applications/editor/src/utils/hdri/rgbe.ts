// A Radiance RGBE (.hdr) reader, for the HDRI skies an asset source downloads (features/assetSources). Pure and
// DOM-free, so it runs in the import worker and in tests.
//
// What it reads: the header (`#?RADIANCE` or `#?RGBE`, FORMAT=32-bit_rle_rgbe), the standard resolution line
// `-Y <height> +X <width>` (rows top to bottom, pixels left to right), and both scanline encodings: the "new" run
// length encoding (each scanline `2 2 hi lo`, then each of the four channels in runs) and flat, uncompressed
// pixels. It keeps the four RGBE bytes per pixel rather than floats: an 8k panorama is 134 MB that way, against
// 400 MB as float RGB. `rgbeScale` (cleo/core/math) turns an exponent byte into the mantissas' multiplier.

export interface RgbeImage {
  readonly width: number
  readonly height: number
  /** width × height pixels, four bytes each (R, G, B mantissas and the shared exponent), row 0 at the top. */
  readonly rgbe: Uint8Array
}

/** Thrown for a file this reader cannot read, with what is wrong with it. */
export class HdrFormatError extends Error {
  constructor(message: string) { super(message); this.name = 'HdrFormatError' }
}

/** Read a Radiance .hdr file. */
export function decodeRadianceHdr(bytes: Uint8Array): RgbeImage {
  let pos = 0
  const readLine = (): string | null => {
    if (pos >= bytes.length) return null
    let end = pos
    while (end < bytes.length && bytes[end] !== 0x0a) end++
    let line = ''
    for (let i = pos; i < end; i++) line += String.fromCharCode(bytes[i])
    pos = Math.min(bytes.length, end + 1)
    return line.endsWith('\r') ? line.slice(0, -1) : line
  }

  const magic = readLine()
  if (magic === null || !(magic.startsWith('#?RADIANCE') || magic.startsWith('#?RGBE')))
    throw new HdrFormatError('not a Radiance .hdr file (it does not start with #?RADIANCE)')

  // The header runs to the first empty line.
  for (;;) {
    const line = readLine()
    if (line === null) throw new HdrFormatError('the header never ends')
    if (line === '') break
    const format = /^FORMAT=(.*)$/.exec(line)
    if (format && format[1].trim() !== '32-bit_rle_rgbe')
      throw new HdrFormatError(`unsupported pixel format ${format[1].trim()} (only 32-bit_rle_rgbe)`)
  }

  const resolution = readLine()
  const size = resolution && /^-Y\s+(\d+)\s+\+X\s+(\d+)\s*$/.exec(resolution)
  if (!size) throw new HdrFormatError(`unsupported orientation "${resolution ?? ''}" (only -Y <height> +X <width>)`)
  const height = Number(size[1])
  const width = Number(size[2])
  if (!(width > 0 && height > 0)) throw new HdrFormatError(`bad size ${width} × ${height}`)

  const out = new Uint8Array(width * height * 4)
  const line = new Uint8Array(width * 4)
  for (let y = 0; y < height; y++) {
    const row = out.subarray(y * width * 4, (y + 1) * width * 4)
    const rle = width >= 8 && width <= 0x7fff && pos + 4 <= bytes.length
      && bytes[pos] === 2 && bytes[pos + 1] === 2 && (bytes[pos + 2] & 0x80) === 0
    if (!rle) {
      // Flat: the scanline's pixels as they are (a file of this kind is flat throughout).
      const need = width * 4
      if (pos + need > bytes.length) throw new HdrFormatError(`the file ends in row ${y + 1} of ${height}`)
      row.set(bytes.subarray(pos, pos + need))
      pos += need
      continue
    }
    if (((bytes[pos + 2] << 8) | bytes[pos + 3]) !== width) throw new HdrFormatError(`row ${y + 1}'s length does not match the width`)
    pos += 4
    // Four channel planes, each in runs: a count above 128 repeats the next byte (count - 128) times, any other
    // count is that many literal bytes.
    for (let c = 0; c < 4; c++) {
      let x = 0
      const plane = c * width
      while (x < width) {
        if (pos >= bytes.length) throw new HdrFormatError(`the file ends in row ${y + 1} of ${height}`)
        let count = bytes[pos++]
        if (count > 128) {
          count -= 128
          if (x + count > width || pos >= bytes.length) throw new HdrFormatError(`a bad run in row ${y + 1}`)
          line.fill(bytes[pos++], plane + x, plane + x + count)
        } else {
          if (count === 0 || x + count > width || pos + count > bytes.length) throw new HdrFormatError(`a bad run in row ${y + 1}`)
          line.set(bytes.subarray(pos, pos + count), plane + x)
          pos += count
        }
        x += count
      }
    }
    // Planes to interleaved pixels.
    for (let x = 0; x < width; x++) {
      row[x * 4] = line[x]
      row[x * 4 + 1] = line[width + x]
      row[x * 4 + 2] = line[2 * width + x]
      row[x * 4 + 3] = line[3 * width + x]
    }
  }
  return { width, height, rgbe: out }
}

/** Write a Radiance .hdr (flat or run-length encoded), from linear RGB floats, row 0 at the top. For tests. */
export function encodeRadianceHdr(width: number, height: number, rgb: Float32Array, rle = true): Uint8Array {
  const toRgbe = (r: number, g: number, b: number): [number, number, number, number] => {
    const m = Math.max(r, g, b)
    if (m < 1e-32) return [0, 0, 0, 0]
    const e = Math.ceil(Math.log2(m) + 1e-9)
    const f = 256 / Math.pow(2, e)
    return [Math.min(255, Math.floor(r * f)), Math.min(255, Math.floor(g * f)), Math.min(255, Math.floor(b * f)), e + 128]
  }
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`
  const chunks: number[] = Array.from(header, ch => ch.charCodeAt(0))
  for (let y = 0; y < height; y++) {
    const pixels: [number, number, number, number][] = []
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      pixels.push(toRgbe(rgb[i], rgb[i + 1], rgb[i + 2]))
    }
    if (!rle) { for (const p of pixels) chunks.push(...p); continue }
    chunks.push(2, 2, width >> 8, width & 0xff)
    for (let c = 0; c < 4; c++) {
      // One literal run per up-to-128 bytes, except a run of equal bytes, which is written as a repeat.
      let x = 0
      while (x < width) {
        let run = 1
        while (x + run < width && run < 127 && pixels[x + run][c] === pixels[x][c]) run++
        if (run > 2) { chunks.push(128 + run, pixels[x][c]); x += run; continue }
        const n = Math.min(128, width - x)
        chunks.push(n)
        for (let k = 0; k < n; k++) chunks.push(pixels[x + k][c])
        x += n
      }
    }
  }
  return Uint8Array.from(chunks)
}
