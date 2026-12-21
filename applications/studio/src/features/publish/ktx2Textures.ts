// A published application's textures encoded as KTX2 (Basis Universal), which the player transcodes on load to the
// block format the GPU has (engine src/graphics/ktx2): a quarter to an eighth of the GPU memory of the images, and a
// smaller download for colour. Which textures, and how, is each texture's Compression setting
// (utils/textureCompression.ts), read off the config it ships with.
//
// What stays an image: a texture set to Off or decided so by Auto (pixel art, tiny, float), one a UI image node shows
// (the player shows it as an <img>), a colour-grading LUT strip (the grading pass reads its pixels), anything that is
// not one 2D image (a cubemap face), and anything the browser here cannot decode.
//
// Encoding bakes in what uploading used to do: the vertical flip (`config.flipY`, inverted for compatibility: false
// means flipped) and the mip chain. A side that is not a multiple of 4 is resized to one: block formats need whole
// blocks, and resizing (not padding) keeps every UV pointing where it did.
//
// Runs in the project worker (projectJobs.ts). Encoding is slow (seconds for a 2048 map), so results are cached by
// the image's content and the encoding settings: a project encodes each texture once.

import { pngKey, type TextureBytes } from './losslessTextures'
import { resolveCompression, slotRole, strongerRole, type ResolvedCompression, type TextureRole } from '../../utils/textureCompression'
import { uiTextureIdsOf } from './uiTextureIds'
import { pixelsOf } from './straightPixels'
import { fromTextureConfig } from '../../utils/textureAssets'

/** The parts of the Basis encoder module (`await BASIS()`) this file uses. */
export interface BasisEncoderModule {
  initializeBasis(): void
  BasisEncoder: new () => BasisEncoder
  basis_tex_format: Record<string, { value: number }>
}

interface BasisEncoder {
  setCreateKTX2File(on: boolean): void
  setKTX2UASTCSupercompression(on: boolean): void
  setKTX2AndBasisSRGBTransferFunc(srgb: boolean): void
  setSliceSourceImage(slice: number, rgba: Uint8Array, width: number, height: number, type: number): boolean
  setFormatMode(mode: number): void
  setMipGen(on: boolean): void
  setMipSRGB(srgb: boolean): void
  setPerceptual(on: boolean): void
  setYFlip(on: boolean): void
  setCheckForAlpha(on: boolean): void
  setQualityLevel(level: number): void
  setETC1SCompressionLevel(level: number): void
  setPackUASTCFlags(flags: number): void
  setRDOUASTC(on: boolean): void
  setDebug(on: boolean): void
  encode(out: Uint8Array): number
  delete(): void
}

/** How one texture is encoded. */
export interface Ktx2EncodeOptions {
  mode: Exclude<ResolvedCompression, 'none'>
  /** Build the mip chain (the texture samples with mipmaps). */
  mipmaps: boolean
  /** Colour (sRGB) rather than data: mips are filtered in linear light, and ETC1S weighs error perceptually. */
  srgb: boolean
  /** Flip vertically, as the image upload did (see the file comment). */
  flipY: boolean
}

/** Faster-than-default UASTC (cPackUASTCLevelFaster): measured 1.6 s for 1024², 6.5 s for 2048² in node. */
const UASTC_LEVEL_FASTER = 1
/** ETC1S effort, 0-6: the encoder's default. */
const ETC1S_EFFORT = 2
/** ETC1S quality, 1-255: the encoder's default. */
const ETC1S_QUALITY = 128

/**
 * Encode `rgba` (rows top-down, `width` x `height`, both multiples of 4) as a KTX2 file. Pure, given the module:
 * runs in a worker or in a test. Throws when the encoder refuses.
 */
export function encodeKtx2(basis: BasisEncoderModule, rgba: Uint8Array, width: number, height: number,
                           options: Ktx2EncodeOptions): Uint8Array {
  if (width % 4 || height % 4) throw new Error(`a KTX2 texture must be whole 4x4 blocks, not ${width}x${height}`)
  const encoder = new basis.BasisEncoder()
  try {
    encoder.setDebug(false)
    encoder.setCreateKTX2File(true)
    // 0: raw RGBA32 pixels.
    if (!encoder.setSliceSourceImage(0, rgba, width, height, 0)) throw new Error('the Basis encoder refused the image')
    encoder.setCheckForAlpha(true)
    encoder.setYFlip(options.flipY)
    encoder.setMipGen(options.mipmaps)
    encoder.setMipSRGB(options.srgb)
    encoder.setKTX2AndBasisSRGBTransferFunc(options.srgb)
    if (options.mode === 'uastc') {
      encoder.setFormatMode(basis.basis_tex_format.cUASTC_LDR_4x4.value)
      encoder.setPackUASTCFlags(UASTC_LEVEL_FASTER)
      // No rate-distortion optimisation: it saved about a tenth of the file and took six times as long (2048²:
      // 39 s against 6.5 s, measured in node on this release). Zstandard still applies.
      encoder.setRDOUASTC(false)
      encoder.setKTX2UASTCSupercompression(true)
      encoder.setPerceptual(false)
    } else {
      encoder.setFormatMode(basis.basis_tex_format.cETC1S.value)
      encoder.setQualityLevel(ETC1S_QUALITY)
      encoder.setETC1SCompressionLevel(ETC1S_EFFORT)
      encoder.setPerceptual(options.srgb)
    }
    // UASTC is 8 bits a texel before Zstandard, a mip chain a third more: twice the pixel count is ample.
    const out = new Uint8Array(Math.max(1 << 16, width * height * 2 + (1 << 16)))
    const length = encoder.encode(out)
    if (!length) throw new Error('the Basis encoder could not encode the image')
    return out.slice(0, length)
  } finally {
    encoder.delete()
  }
}

/** `n` rounded to the nearest multiple of 4, at least 4. */
export function blockAligned(n: number): number {
  return Math.max(4, Math.round(n / 4) * 4)
}

/** A colour-grading LUT strip (N tiles of N x N): its pixels are read on the CPU, so it stays an image. */
export function isLutShaped(width: number, height: number): boolean {
  return height >= 2 && height <= 64 && width === height * height
}

/** What publishing does with one texture, decided from its shipped config before anything is decoded. */
export interface Ktx2Plan {
  mode: Exclude<ResolvedCompression, 'none'>
  options: Ktx2EncodeOptions
}

/** What an application says about its textures that their own settings do not. */
export interface Ktx2Context {
  /** Textures a page shows as images (a UI image, the splash): they ship as images. */
  shownAsImages: ReadonlySet<string>
  /** Each texture's role, from the material slots it is bound to (normal, data or colour). */
  roles: ReadonlyMap<string, TextureRole>
}

/**
 * The {@link Ktx2Context} of an application's publish data: the textures shown as images, and each bound texture's role,
 * read off every slot that names it anywhere in the data (materials, terrain layers, decals), by the slot's name.
 */
export function ktx2ContextOf(data: any): Ktx2Context {
  const roles = new Map<string, TextureRole>()
  const seen = new Set<object>()
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || value instanceof ArrayBuffer || seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) { for (const v of value) walk(v); return }
    for (const [key, v] of Object.entries(value)) {
      if (typeof v === 'string') {
        const role = v ? slotRole(key) : null
        if (role) roles.set(v, strongerRole(roles.get(v), role))
      } else walk(v)
    }
  }
  for (const [key, value] of Object.entries(data ?? {})) if (key !== 'textureBytes') walk(value)
  return { shownAsImages: uiTextureIdsOf(data), roles }
}

/**
 * The encoding for `texture`, or null when it ships as its image. Size-dependent rules (tiny images, LUT strips) are
 * applied once the image is decoded: see {@link convertTexturesToKtx2}.
 */
export function planKtx2(texture: TextureBytes, context: Ktx2Context, width = 1024, height = 1024): Ktx2Plan | null {
  if (context.shownAsImages.has(texture.id)) return null
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(texture.mime || '')) return null
  const config = (texture.config ?? {}) as { target?: string; flipY?: boolean; mipMap?: boolean }
  if (config.target && config.target !== 'texture2D') return null
  const settings = fromTextureConfig(config)
  // Bound, its slots say; unbound, its colour space (a Data texture reads as data).
  const role = context.roles.get(texture.id) ?? (settings.colorSpace === 'linear' ? 'data' : 'color')
  const decision = resolveCompression(settings, role, width, height)
  if (decision.mode === 'none') return null
  return {
    mode: decision.mode,
    options: { mode: decision.mode, mipmaps: settings.mipMap, srgb: settings.colorSpace === 'srgb', flipY: settings.flipY },
  }
}

/** Where encoded textures are remembered between publishes, by content and settings. `null`: not encodable. */
export interface Ktx2Cache {
  get(key: string): Promise<Uint8Array | null | undefined>
  set(key: string, value: Uint8Array | null): Promise<void>
}

/**
 * How images are read before encoding, in the cache key: a change that alters the pixels encoded misses every entry
 * made before it. 2: colour kept under zero alpha (read through WebGL 2, not a premultiplying 2D canvas).
 */
const DECODE_VERSION = 2

/** A cache key: the image's content, and every option that changes the bytes. */
export function ktx2CacheKey(bytes: Uint8Array, options: Ktx2EncodeOptions): string {
  return `${pngKey(bytes)}:${options.mode}:${+options.mipmaps}${+options.srgb}${+options.flipY}:basis-2.50:d${DECODE_VERSION}`
}

/** An image decoded to RGBA8 rows, top-down, at a block-aligned size. */
export interface DecodedImage {
  rgba: Uint8Array
  width: number
  height: number
  /** Its size before alignment, for the size rules. */
  sourceWidth: number
  sourceHeight: number
}

/** Decode `bytes` and resize to whole blocks, in the browser (a worker): null where it cannot be decoded. */
export async function decodeForKtx2(bytes: Uint8Array, mime: string): Promise<DecodedImage | null> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return null
  const blob = new Blob([bytes as BlobPart], { type: mime })
  // Colours as stored: no colour-space conversion, no premultiplication (a normal or ORM map keeps its values).
  const plain = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' } as const
  const probe = await createImageBitmap(blob, plain)
  const sourceWidth = probe.width, sourceHeight = probe.height
  const width = blockAligned(sourceWidth), height = blockAligned(sourceHeight)
  let bitmap = probe
  if (width !== sourceWidth || height !== sourceHeight) {
    probe.close()
    bitmap = await createImageBitmap(blob, { ...plain, resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
  }
  try {
    const rgba = pixelsOf(bitmap, width, height)
    return rgba ? { rgba, width, height, sourceWidth, sourceHeight } : null
  } finally {
    bitmap.close()
  }
}

/** Load the vendored encoder (basis/): its Emscripten script evaluated here, its WebAssembly fetched. */
export async function loadBasisEncoder(jsUrl: string, wasmUrl: string): Promise<BasisEncoderModule> {
  const [js, wasm] = await Promise.all([
    fetch(jsUrl).then(r => { if (!r.ok) throw new Error(`${jsUrl}: ${r.status}`); return r.text() }),
    fetch(wasmUrl).then(r => { if (!r.ok) throw new Error(`${wasmUrl}: ${r.status}`); return r.arrayBuffer() }),
  ])
  // The script is not a module: it declares a global factory, BASIS. Evaluated in a function scope of its own.
  const factory = new Function(`${js}\n;return BASIS;`)() as (options: object) => Promise<BasisEncoderModule>
  const basis = await factory({ wasmBinary: wasm })
  basis.initializeBasis()
  return basis
}

/** What {@link convertTexturesToKtx2} did. */
export interface Ktx2Outcome {
  /** Textures now shipped as KTX2. */
  encoded: number
  /** Bytes the images took, and the KTX2 files that replaced them. */
  imageBytes: number
  ktx2Bytes: number
}

/**
 * Encode every texture `planKtx2` picks, in place: its bytes become the KTX2 file and its mime `image/ktx2`. A texture
 * that cannot be decoded or encoded stays as it was. `basis` is loaded only when some texture needs it.
 */
export async function convertTexturesToKtx2(
  textures: TextureBytes[], context: Ktx2Context, cache: Ktx2Cache | null,
  basis: () => Promise<BasisEncoderModule>, onProgress?: (done: number, total: number) => void,
  decode: typeof decodeForKtx2 = decodeForKtx2,
): Promise<Ktx2Outcome> {
  const outcome: Ktx2Outcome = { encoded: 0, imageBytes: 0, ktx2Bytes: 0 }
  const candidates = textures.filter(t => t.bytes?.length && planKtx2(t, context))
  let done = 0
  let module: Promise<BasisEncoderModule> | null = null
  for (const texture of candidates) {
    onProgress?.(done++, candidates.length)
    const coarse = planKtx2(texture, context)!
    const key = ktx2CacheKey(texture.bytes, coarse.options)
    let ktx2 = await cache?.get(key).catch(() => undefined)
    if (ktx2 === undefined) {
      ktx2 = null
      try {
        const image = await decode(texture.bytes, texture.mime)
        // The size rules, now that the size is known: a LUT strip stays an image, and so does a tiny one.
        const plan = image && !isLutShaped(image.sourceWidth, image.sourceHeight)
          ? planKtx2(texture, context, image.sourceWidth, image.sourceHeight) : null
        if (image && plan) ktx2 = encodeKtx2(await (module ??= basis()), image.rgba, image.width, image.height, plan.options)
      } catch {
        ktx2 = null
      }
      await cache?.set(key, ktx2).catch(() => undefined)
    }
    if (!ktx2) continue
    outcome.encoded++
    outcome.imageBytes += texture.bytes.byteLength
    outcome.ktx2Bytes += ktx2.byteLength
    texture.bytes = ktx2
    texture.mime = 'image/ktx2'
  }
  onProgress?.(candidates.length, candidates.length)
  return outcome
}
