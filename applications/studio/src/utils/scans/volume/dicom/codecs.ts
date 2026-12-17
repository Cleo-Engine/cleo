// Turning one DICOM frame's pixel data into samples, whatever it was stored as: as it is (native), run-length coded,
// lossless JPEG (both written in Cleo: rle.ts, jpegLossless.ts), baseline JPEG (the platform's own image decoder,
// 8-bit only), or JPEG-LS and JPEG 2000 (two WebAssembly decoders, started on first use: the import of a series that
// needs neither never loads them).

import { decodeRle } from './rle'
import { decodeJpegLossless } from './jpegLossless'
import type { PixelCoding } from './part10'
// The decoders' WebAssembly, by URL: like the IFC reader's, it is fetched only when a series needs it.
import jpegLsWasmUrl from '@cornerstonejs/codec-charls/decodewasm?url'
import jpeg2000WasmUrl from '@cornerstonejs/codec-openjpeg/decodewasm?url'

/** A frame's samples: one a pixel, as the bits stored them (rescaling comes after). */
export type FrameSamples = Uint8Array | Int8Array | Uint16Array | Int16Array

/** What a frame is: its size and how its samples are stored. */
export interface FrameShape {
  rows: number
  columns: number
  bitsAllocated: number
  bitsStored: number
  signed: boolean
}

type DecoderModule = Awaited<ReturnType<CleoWasmFactory>>

const started = new Map<'jpegLs' | 'jpeg2000', Promise<DecoderModule>>()

/** The WebAssembly decoder for `kind`, started once (a start that failed is tried again next time). */
function decoderModule(kind: 'jpegLs' | 'jpeg2000'): Promise<DecoderModule> {
  let module = started.get(kind)
  if (!module) {
    module = (async () => {
      const glue = kind === 'jpegLs'
        ? await import('@cornerstonejs/codec-charls/decodewasmjs')
        : await import('@cornerstonejs/codec-openjpeg/decodewasmjs')
      // A CommonJS package: its factory is the default export, or the module itself, by how it was bundled.
      const factory = ((glue as { default?: CleoWasmFactory }).default ?? glue) as unknown as CleoWasmFactory
      const url = kind === 'jpegLs' ? jpegLsWasmUrl : jpeg2000WasmUrl
      return factory({ locateFile: (path: string) => (path.endsWith('.wasm') ? url : path) })
    })()
    module.catch(() => started.delete(kind))
    started.set(kind, module)
  }
  return module
}

/** Decode `bytes` with a WebAssembly decoder of `module` (its JPEG-LS or JPEG 2000 class). */
export function decodeWithModule(module: DecoderModule, kind: 'jpegLs' | 'jpeg2000', bytes: Uint8Array, shape: FrameShape): FrameSamples {
  const Decoder = kind === 'jpegLs' ? module.JpegLSDecoder : module.J2KDecoder
  if (!Decoder) throw new Error('The image decoder did not start')
  const decoder = new Decoder()
  try {
    decoder.getEncodedBuffer(bytes.length).set(bytes)
    decoder.decode()
    const info = decoder.getFrameInfo()
    if (info.componentCount !== 1) throw new Error('Only monochrome compressed images are supported')
    if (info.width !== shape.columns || info.height !== shape.rows) throw new Error('A compressed image is not the size its file says')
    const out = decoder.getDecodedBuffer().slice()
    return samplesOf(out, info.bitsPerSample > 8 ? 16 : 8, shape.signed || !!info.isSigned)
  } finally {
    decoder.delete()
  }
}

/** Little-endian sample bytes as a typed array. */
function samplesOf(bytes: Uint8Array, bits: 8 | 16, signed: boolean): FrameSamples {
  if (bits === 8) return signed ? new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes
  const copy = bytes.byteOffset % 2 === 0 ? bytes : bytes.slice()
  return signed ? new Int16Array(copy.buffer, copy.byteOffset, copy.byteLength / 2) : new Uint16Array(copy.buffer, copy.byteOffset, copy.byteLength / 2)
}

/** A JPEG the platform decodes (8 bits a sample): its first channel. */
async function decodeWithPlatform(bytes: Uint8Array, shape: FrameShape): Promise<FrameSamples> {
  if (shape.bitsStored > 8) throw new Error('12-bit lossy JPEG DICOM is not supported')
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') throw new Error('This browser cannot decode JPEG images here')
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot decode JPEG images here')
  ctx.drawImage(bitmap, 0, 0)
  const rgba = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
  const out = new Uint8Array(bitmap.width * bitmap.height)
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4]
  return out
}

/** One frame's samples, from its pixel data (native) or its fragments (encapsulated). */
export async function decodeFrame(coding: PixelCoding, pixels: Uint8Array | null, fragments: Uint8Array[] | null, shape: FrameShape): Promise<FrameSamples> {
  const count = shape.rows * shape.columns
  if (coding === 'native') {
    if (!pixels) throw new Error('The DICOM file has no pixel data')
    const bytes = shape.bitsAllocated / 8 * count
    if (pixels.byteLength < bytes) throw new Error('The DICOM file\'s pixel data is cut short')
    const frame = pixels.subarray(0, bytes)
    if (shape.bitsAllocated === 8) return shape.signed ? new Int8Array(frame.slice().buffer) : frame.slice()
    if (shape.bitsAllocated === 16) return samplesOf(frame.slice(), 16, shape.signed)
    throw new Error(`${shape.bitsAllocated}-bit DICOM samples are not supported`)
  }
  const data = joinFragments(fragments)
  switch (coding) {
    case 'rle': {
      const out = decodeRle(data, count, shape.bitsAllocated)
      if (!shape.signed) return out
      return out instanceof Uint16Array ? new Int16Array(out.buffer) : new Int8Array(out.buffer)
    }
    case 'jpegLossless': {
      const frame = decodeJpegLossless(data)
      if (frame.width !== shape.columns || frame.height !== shape.rows) throw new Error('A compressed image is not the size its file says')
      return shape.signed ? new Int16Array(frame.samples.buffer) : frame.samples
    }
    case 'jpegBaseline': return decodeWithPlatform(data, shape)
    case 'jpegLs':
    case 'jpeg2000': return decodeWithModule(await decoderModule(coding), coding, data, shape)
  }
}

/** A frame's fragments as one stretch of bytes. */
function joinFragments(fragments: Uint8Array[] | null): Uint8Array {
  if (!fragments || fragments.length === 0) throw new Error('The DICOM file\'s compressed pixels are missing')
  if (fragments.length === 1) return fragments[0]
  let total = 0
  for (const f of fragments) total += f.byteLength
  const out = new Uint8Array(total)
  let at = 0
  for (const f of fragments) { out.set(f, at); at += f.byteLength }
  return out
}
