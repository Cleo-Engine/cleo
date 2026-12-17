// NIfTI-1 and NIfTI-2 (.nii, gzipped or not): one header, then the voxels. The orientation comes from the header's
// sform when it has one, else its qform, else its voxel sizes alone; NIfTI's frame is right-anterior-superior, turned
// here into the patient frame the volume payload keeps (left-posterior-superior).

import { ELEMENT_BYTES, flipXY, fromRows, readElements, rescale, type ElementType } from './bytes'

/** A NIfTI file read. */
export interface NiftiImage {
  dims: [number, number, number]
  /** Millimetres. */
  spacing: [number, number, number]
  /** Voxel index to the patient frame (LPS, millimetres), column-major 4x4. */
  toPatient: number[]
  /** The values with the header's scale applied, x fastest. */
  values: ArrayLike<number> & { length: number }
  /** The stored element type, and whether its values are all whole numbers by type. */
  type: ElementType
  integer: boolean
  /** The header's intent code (1002: a label grid). */
  intent: number
  /** Volumes past the first (a time series) were left out. */
  extraVolumes: number
  description: string
}

const TYPES: Readonly<Record<number, ElementType>> = {
  2: 'u8', 4: 'i16', 8: 'i32', 16: 'f32', 64: 'f64', 256: 'i8', 512: 'u16', 768: 'u32', 1024: 'i64', 1280: 'u64',
}

/** Whether `bytes` (gunzipped) are a NIfTI header. */
export function isNifti(bytes: Uint8Array): boolean {
  if (bytes.length < 348) return false
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const size = v.getInt32(0, true), sizeBE = v.getInt32(0, false)
  return size === 348 || sizeBE === 348 || size === 540 || sizeBE === 540
}

/** Read a NIfTI file's bytes (already gunzipped). */
export function readNifti(bytes: Uint8Array): NiftiImage {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let little = true
  let size = v.getInt32(0, true)
  if (size !== 348 && size !== 540) { little = false; size = v.getInt32(0, false) }
  if (size !== 348 && size !== 540) throw new Error('Not a NIfTI file')
  const two = size === 540
  const magic = String.fromCharCode(...bytes.subarray(two ? 4 : 344, (two ? 4 : 344) + 3))
  if (magic === 'ni1' || magic === 'ni2') throw new Error('This NIfTI keeps its voxels in a separate .img file; save it as a single .nii file')
  const i16 = (o: number) => v.getInt16(o, little), i32 = (o: number) => v.getInt32(o, little)
  const f32 = (o: number) => v.getFloat32(o, little), f64 = (o: number) => v.getFloat64(o, little)
  const i64 = (o: number) => Number(v.getBigInt64(o, little))

  const dim: number[] = [], pixdim: number[] = []
  for (let k = 0; k < 8; k++) {
    dim.push(two ? i64(16 + k * 8) : i16(40 + k * 2))
    pixdim.push(two ? f64(104 + k * 8) : f32(76 + k * 4))
  }
  const datatype = two ? i16(12) : i16(70)
  const type = TYPES[datatype]
  if (!type) throw new Error(datatype === 128 || datatype === 2304 ? 'Colour NIfTI images are not volume scans Cleo reads' : `NIfTI data type ${datatype} is not supported`)
  const voxOffset = two ? i64(168) : f32(108)
  const slope = two ? f64(176) : f32(112), intercept = two ? f64(184) : f32(116)
  const units = (two ? i32(500) : bytes[123]) & 0x07
  const intent = two ? i32(504) : i16(68)
  const qformCode = two ? i32(344) : i16(252), sformCode = two ? i32(348) : i16(254)
  const description = String.fromCharCode(...bytes.subarray(two ? 240 : 148, (two ? 240 : 148) + 80)).replace(/\0.*$/s, '').trim()

  const ndim = Math.max(1, Math.min(7, dim[0]))
  const nx = Math.max(1, dim[1]), ny = ndim >= 2 ? Math.max(1, dim[2]) : 1, nz = ndim >= 3 ? Math.max(1, dim[3]) : 1
  let extraVolumes = 0
  for (let k = 4; k <= ndim; k++) extraVolumes = Math.max(extraVolumes, 1) * Math.max(1, dim[k])
  extraVolumes = Math.max(0, extraVolumes - 1)
  // Millimetres a unit: metres, millimetres (the default when unset), micrometres.
  const unit = units === 1 ? 1000 : units === 3 ? 0.001 : 1

  // The orientation, in NIfTI's right-anterior-superior millimetres.
  let ras: number[]
  if (sformCode > 0) {
    const row = (o: number) => two ? [f64(o), f64(o + 8), f64(o + 16), f64(o + 24)] : [f32(o), f32(o + 4), f32(o + 8), f32(o + 12)]
    ras = fromRows(row(two ? 400 : 280), row(two ? 432 : 296), row(two ? 464 : 312))
  } else if (qformCode > 0) {
    const b = two ? f64(352) : f32(256), c = two ? f64(360) : f32(260), d = two ? f64(368) : f32(264)
    const a = Math.sqrt(Math.max(0, 1 - (b * b + c * c + d * d)))
    const qfac = pixdim[0] < 0 ? -1 : 1
    const R = [
      [a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c)],
      [2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b)],
      [2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - b * b - c * c],
    ]
    const s = [pixdim[1], pixdim[2], pixdim[3] * qfac]
    const o = [two ? f64(376) : f32(268), two ? f64(384) : f32(272), two ? f64(392) : f32(276)]
    ras = fromRows([R[0][0] * s[0], R[0][1] * s[1], R[0][2] * s[2], o[0]], [R[1][0] * s[0], R[1][1] * s[1], R[1][2] * s[2], o[1]],
      [R[2][0] * s[0], R[2][1] * s[1], R[2][2] * s[2], o[2]])
  } else {
    // No orientation at all: the voxel sizes along the axes, as the oldest files have it.
    ras = fromRows([Math.abs(pixdim[1]) || 1, 0, 0, 0], [0, Math.abs(pixdim[2]) || 1, 0, 0], [0, 0, Math.abs(pixdim[3]) || 1, 0])
  }
  const toPatient = flipXY(ras).map((x, i) => (i % 4 === 3 ? x : x * unit))
  toPatient[15] = 1
  const spacing: [number, number, number] = [0, 1, 2].map(c => Math.hypot(toPatient[c * 4], toPatient[c * 4 + 1], toPatient[c * 4 + 2]) || 1) as [number, number, number]

  const count = nx * ny * nz
  const offset = Math.max(two ? 544 : 352, Math.round(voxOffset))
  if (offset + count * ELEMENT_BYTES[type] > bytes.byteLength) throw new Error('The NIfTI file is cut short')
  const raw = readElements(bytes, offset, count, type, little)
  const integer = type !== 'f32' && type !== 'f64'
  const scaled = rescale(raw, slope, intercept)
  return {
    dims: [nx, ny, nz], spacing, toPatient, values: scaled, type,
    integer: integer && scaled === raw, intent, extraVolumes, description,
  }
}
