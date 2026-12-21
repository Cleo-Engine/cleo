// Small byte helpers the volume readers share: gzip and deflate through the platform's own decompressor, typed arrays
// read at any alignment and either byte order, and a matrix or two.

/** Whether `bytes` start as a gzip stream does. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

/** `bytes` decompressed by the platform ('gzip', 'deflate' or 'deflate-raw'). */
export async function inflate(bytes: Uint8Array, format: 'gzip' | 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream(format))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** A file's bytes, gunzipped when they are gzipped. */
export async function readMaybeGzipped(file: Blob): Promise<Uint8Array> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return isGzip(bytes) ? inflate(bytes, 'gzip') : bytes
}

/** The element types the volume formats store. */
export type ElementType = 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'i32' | 'f32' | 'f64' | 'u64' | 'i64'

export const ELEMENT_BYTES: Readonly<Record<ElementType, number>> = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32: 4, f64: 8, u64: 8, i64: 8 }

/**
 * `count` elements of `type` at `offset` of `bytes`, in `littleEndian` order, as a typed array of their own (copied,
 * so any alignment reads). Wide types (32-bit integers, doubles, 64-bit) come back as Float32Array: a scan is never
 * that precise, and four bytes a voxel is the most it can afford.
 */
export function readElements(bytes: Uint8Array, offset: number, count: number, type: ElementType, littleEndian: boolean): Int8Array | Uint8Array | Int16Array | Uint16Array | Float32Array {
  const size = ELEMENT_BYTES[type]
  if (offset < 0 || offset + count * size > bytes.byteLength) throw new Error(`The image data is cut short (${bytes.byteLength - offset} bytes for ${count} voxels of ${size})`)
  if (type === 'u8') return bytes.slice(offset, offset + count)
  if (type === 'i8') return new Int8Array(bytes.slice(offset, offset + count).buffer)
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, count * size)
  const nativeLittle = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
  if ((type === 'u16' || type === 'i16') && littleEndian === nativeLittle) {
    const copy = bytes.slice(offset, offset + count * 2).buffer
    return type === 'u16' ? new Uint16Array(copy) : new Int16Array(copy)
  }
  if (type === 'u16') { const out = new Uint16Array(count); for (let i = 0; i < count; i++) out[i] = view.getUint16(i * 2, littleEndian); return out }
  if (type === 'i16') { const out = new Int16Array(count); for (let i = 0; i < count; i++) out[i] = view.getInt16(i * 2, littleEndian); return out }
  const out = new Float32Array(count)
  switch (type) {
    case 'u32': for (let i = 0; i < count; i++) out[i] = view.getUint32(i * 4, littleEndian); break
    case 'i32': for (let i = 0; i < count; i++) out[i] = view.getInt32(i * 4, littleEndian); break
    case 'f32': for (let i = 0; i < count; i++) out[i] = view.getFloat32(i * 4, littleEndian); break
    case 'f64': for (let i = 0; i < count; i++) out[i] = view.getFloat64(i * 8, littleEndian); break
    case 'u64': for (let i = 0; i < count; i++) out[i] = Number(view.getBigUint64(i * 8, littleEndian)); break
    case 'i64': for (let i = 0; i < count; i++) out[i] = Number(view.getBigInt64(i * 8, littleEndian)); break
  }
  return out
}

/** `values` times `slope` plus `intercept`, as floats (or as they are when that changes nothing). */
export function rescale(values: ArrayLike<number> & { length: number }, slope: number, intercept: number): ArrayLike<number> & { length: number } {
  if ((slope === 1 || !Number.isFinite(slope) || slope === 0) && (intercept === 0 || !Number.isFinite(intercept))) return values
  const s = Number.isFinite(slope) && slope !== 0 ? slope : 1, b = Number.isFinite(intercept) ? intercept : 0
  // Whole numbers that still fit 16 bits stay 16-bit (a CT's stored values and its intercept), half the memory of floats.
  if (Number.isInteger(s) && Number.isInteger(b) && (values instanceof Int16Array || values instanceof Uint16Array || values instanceof Uint8Array || values instanceof Int8Array)) {
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < values.length; i++) { const v = values[i] * s + b; if (v < lo) lo = v; if (v > hi) hi = v }
    if (lo >= -32768 && hi <= 32767) {
      const out = new Int16Array(values.length)
      for (let i = 0; i < values.length; i++) out[i] = values[i] * s + b
      return out
    }
  }
  const out = new Float32Array(values.length)
  for (let i = 0; i < values.length; i++) out[i] = values[i] * s + b
  return out
}

/** A column-major 4x4 from its rows. */
export function fromRows(r0: number[], r1: number[], r2: number[]): number[] {
  return [r0[0], r1[0], r2[0], 0, r0[1], r1[1], r2[1], 0, r0[2], r1[2], r2[2], 0, r0[3], r1[3], r2[3], 1]
}

/** An affine (column-major) with its first two rows negated: right-anterior (RAS) to left-posterior (LPS), or back. */
export function flipXY(m: number[]): number[] {
  const out = [...m]
  for (let c = 0; c < 4; c++) { out[c * 4] = -out[c * 4]; out[c * 4 + 1] = -out[c * 4 + 1] }
  return out
}

/** The length of an affine's column `c`: the voxel spacing along that axis. */
export function columnLength(m: readonly number[], c: number): number {
  return Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2])
}

/** A file's name without its folders and its extension (`.nii.gz` and `.seg.nrrd` count as one). */
export function stemOf(name: string): string {
  const base = name.replace(/^.*[\\/]/, '')
  return base.replace(/\.(nii\.gz|nii|seg\.nrrd|nrrd|nhdr|dcm|gz)$/i, '') || base
}

/** The folder a file sits in (its relative path's, when a folder was dropped), '' for none. */
export function folderOf(file: File): string {
  const rel = (file as File & { relativePath?: string; webkitRelativePath?: string }).relativePath
    || (file as File & { webkitRelativePath?: string }).webkitRelativePath || ''
  const at = rel.lastIndexOf('/')
  return at > 0 ? rel.slice(0, at) : ''
}
