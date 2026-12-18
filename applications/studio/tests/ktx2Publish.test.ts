import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  encodeKtx2, planKtx2, blockAligned, isLutShaped, ktx2CacheKey, convertTexturesToKtx2, ktx2ContextOf,
  type BasisEncoderModule, type DecodedImage, type Ktx2Cache, type Ktx2Context,
} from '../src/features/publish/ktx2Textures'
import type { TextureRole } from '../src/utils/textureCompression'
import { DEFAULT_TEXTURE_SETTINGS, toTextureConfig } from '../src/utils/textureAssets'
import type { TextureBytes } from '../src/features/publish/losslessTextures'
import { readKtx2Index } from '../../../src/graphics/ktx2/ktx2Index'
import { basisTranscodeLevels, type BasisModule } from '../../../src/graphics/ktx2/transcoder'

/**
 * Publishing textures as KTX2: which textures, encoded with the vendored Basis encoder (publish/basis/) and read
 * back with the engine's transcoder (src/graphics/ktx2/basis/), so the two halves are checked against each other.
 */

const req = createRequire(__filename)
let encoder: BasisEncoderModule
let transcoder: BasisModule
beforeAll(async () => {
  const encDir = path.join(__dirname, '..', 'src', 'features', 'publish', 'basis')
  encoder = await (req(path.join(encDir, 'basis_encoder.js')) as (o: object) => Promise<BasisEncoderModule>)({
    wasmBinary: fs.readFileSync(path.join(encDir, 'basis_encoder.wasm')),
  })
  encoder.initializeBasis()
  const trDir = path.join(__dirname, '..', '..', '..', 'src', 'graphics', 'ktx2', 'basis')
  transcoder = await (req(path.join(trDir, 'basis_transcoder.js')) as (o: object) => Promise<BasisModule>)({
    wasmBinary: fs.readFileSync(path.join(trDir, 'basis_transcoder.wasm')),
  })
  transcoder.initializeBasis()
}, 60_000)

/** 64x32, red rising along x, green along y, alpha opaque except a transparent first column when asked. */
function gradient(alpha = false): DecodedImage {
  const width = 64, height = 32, rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    rgba[i] = Math.round(255 * x / (width - 1)); rgba[i + 1] = Math.round(255 * y / (height - 1))
    rgba[i + 2] = 64; rgba[i + 3] = alpha && x === 0 ? 0 : 255
  }
  return { rgba, width, height, sourceWidth: width, sourceHeight: height }
}

const texture = (id: string, settings = {}, mime = 'image/png'): TextureBytes =>
  ({ id, mime, bytes: new Uint8Array([1, 2, 3, id.length]), config: toTextureConfig({ ...DEFAULT_TEXTURE_SETTINGS, ...settings }) })

const ctx = ({ shown = [] as string[], roles = {} as Record<string, TextureRole> } = {}): Ktx2Context =>
  ({ shownAsImages: new Set(shown), roles: new Map(Object.entries(roles)) })

describe('planKtx2', () => {
  it('encodes colour small and data faithfully, as Auto decides', () => {
    expect(planKtx2(texture('albedo'), ctx())?.mode).toBe('etc1s')
    expect(planKtx2(texture('normal', { colorSpace: 'linear' }), ctx())?.mode).toBe('uastc')
    expect(planKtx2(texture('hero', { compression: 'uastc' }), ctx())?.mode).toBe('uastc')
  })

  it('takes a bound texture\'s role from its slots, whatever its colour space says', () => {
    expect(planKtx2(texture('n'), ctx({ roles: { n: 'normal' } }))?.mode).toBe('uastc')
    expect(planKtx2(texture('r'), ctx({ roles: { r: 'data' } }))?.mode).toBe('uastc')
    expect(planKtx2(texture('c', { colorSpace: 'linear' }), ctx({ roles: { c: 'color' } }))?.mode).toBe('etc1s')
  })

  it('keeps UI images, Off, pixel art, float, cubemap faces and undecodable files as they are', () => {
    expect(planKtx2(texture('hud'), ctx({ shown: ['hud'] }))).toBeNull()
    expect(planKtx2(texture('off', { compression: 'none' }), ctx())).toBeNull()
    expect(planKtx2(texture('pixels', { magFilter: 'nearest', mipMap: false }), ctx())).toBeNull()
    expect(planKtx2(texture('height', { precision: 'high' }), ctx())).toBeNull()
    expect(planKtx2({ ...texture('sky'), config: { ...texture('sky').config, target: 'cubemap' } }, ctx())).toBeNull()
    expect(planKtx2(texture('raw', {}, 'image/tiff'), ctx())).toBeNull()
    expect(planKtx2(texture('tiny'), ctx(), 8, 8)).toBeNull()
  })

  it('bakes the upload flip and the mip chain into the encoding', () => {
    // Studio's default Flip Y (positive) is what every image upload did; the KTX2 is uploaded as stored.
    expect(planKtx2(texture('a'), ctx())!.options).toMatchObject({ flipY: true, mipmaps: true, srgb: true })
    expect(planKtx2(texture('b', { flipY: false, mipMap: false, colorSpace: 'linear' }), ctx())!.options)
      .toMatchObject({ flipY: false, mipmaps: false, srgb: false })
  })
})

describe('ktx2ContextOf', () => {
  it('reads each texture\'s role off the slots naming it anywhere in the data, the strongest winning', () => {
    const data = {
      assets: [{ kind: 'material', data: { baseColorTexture: 'wall', normalMap: 'wallN', roughnessMap: 'wallR' } }],
      scenes: { main: { scene: { children: [
        { material: { baseColorTexture: 'both', emissiveMap: 'glow' } },
        { layers: [{ normalMap: 'both' }] },
        { ui: { textureId: 'hud' } },
      ] } } },
      splash: { style: { backgroundImage: 'splashBg' } },
      textureBytes: [{ id: 'x', bytes: new Uint8Array(4), normalMap: 'ignored' }],
    }
    const { roles, shownAsImages } = ktx2ContextOf(data)
    expect(Object.fromEntries(roles)).toEqual({ wall: 'color', wallN: 'normal', wallR: 'data', both: 'normal', glow: 'color' })
    expect([...shownAsImages].sort()).toEqual(['hud', 'splashBg'])
  })
})

describe('sizes', () => {
  it('rounds a side to whole blocks', () => {
    expect([blockAligned(846), blockAligned(726), blockAligned(1024), blockAligned(2), blockAligned(5)]).toEqual([848, 728, 1024, 4, 4])
  })
  it('knows a LUT strip', () => {
    expect(isLutShaped(256, 16)).toBe(true)
    expect(isLutShaped(1024, 32)).toBe(true)
    expect(isLutShaped(1024, 1024)).toBe(false)
  })
})

describe('encodeKtx2', () => {
  const decode = (ktx2: Uint8Array, level = 0) => basisTranscodeLevels(transcoder, ktx2, [level], 'RGBA32')[0]

  for (const mode of ['etc1s', 'uastc'] as const) {
    it(`writes a ${mode} KTX2 the engine reads, with its mips, close to the image`, () => {
      const image = gradient()
      const ktx2 = encodeKtx2(encoder, image.rgba, image.width, image.height, { mode, mipmaps: true, srgb: true, flipY: false })
      const index = readKtx2Index(ktx2)
      expect(index).toMatchObject({ width: 64, height: 32, levelCount: 7, mode, srgb: true, hasAlpha: false })
      const back = decode(ktx2)
      let err = 0
      for (let i = 0; i < back.data.length; i++) err += Math.abs(back.data[i] - image.rgba[i])
      expect(err / back.data.length).toBeLessThan(mode === 'uastc' ? 2 : 6)
    })
  }

  it('flips when asked, so the stored rows are the ones the upload used to flip into place', () => {
    const image = gradient()
    const flipped = decode(encodeKtx2(encoder, image.rgba, 64, 32, { mode: 'uastc', mipmaps: false, srgb: false, flipY: true }))
    // The first stored row is the image's last: green at its maximum.
    expect(flipped.data[1]).toBeGreaterThan(245)
    expect(readKtx2Index(encodeKtx2(encoder, image.rgba, 64, 32, { mode: 'uastc', mipmaps: false, srgb: false, flipY: true })).levelCount).toBe(1)
  })

  it('keeps alpha when the image has it', () => {
    const image = gradient(true)
    for (const mode of ['etc1s', 'uastc'] as const)
      expect(readKtx2Index(encodeKtx2(encoder, image.rgba, 64, 32, { mode, mipmaps: true, srgb: true, flipY: false })).hasAlpha).toBe(true)
  })

  it('refuses a size that is not whole blocks', () => {
    expect(() => encodeKtx2(encoder, new Uint8Array(6 * 6 * 4), 6, 6, { mode: 'etc1s', mipmaps: false, srgb: true, flipY: false }))
      .toThrow(/whole 4x4 blocks/)
  })
})

describe('convertTexturesToKtx2', () => {
  const memoryCache = (): Ktx2Cache & { map: Map<string, Uint8Array | null> } => {
    const map = new Map<string, Uint8Array | null>()
    return { map, get: async k => map.get(k), set: async (k, v) => { map.set(k, v) } }
  }

  it('replaces the chosen textures with KTX2, caches them, and leaves the rest', async () => {
    const textures = [texture('albedo'), texture('normal', { colorSpace: 'linear' }), texture('hud'), texture('lut')]
    const decoded = (_bytes: Uint8Array) => Promise.resolve(gradient())
    const decode = async (bytes: Uint8Array) => (bytes[3] === 3 ? { ...gradient(), sourceWidth: 256, sourceHeight: 16 } : decoded(bytes))
    const cache = memoryCache()
    let loads = 0
    const progress: string[] = []
    const out = await convertTexturesToKtx2(textures, ctx({ shown: ['hud'] }), cache, async () => { loads++; return encoder }, (d, t) => progress.push(`${d}/${t}`), decode)
    expect(out.encoded).toBe(2)
    expect(textures.map(t => t.mime)).toEqual(['image/ktx2', 'image/ktx2', 'image/png', 'image/png'])
    expect(readKtx2Index(textures[0].bytes).mode).toBe('etc1s')
    expect(readKtx2Index(textures[1].bytes).mode).toBe('uastc')
    expect(loads).toBe(1)
    expect(progress.at(-1)).toBe('3/3')
    // The LUT strip is remembered as not encodable; the two encodings are cached.
    expect([...cache.map.values()].filter(v => v === null)).toHaveLength(1)

    // Published again: the cache answers, the encoder is never loaded.
    const again = [texture('albedo'), texture('normal', { colorSpace: 'linear' })]
    const second = await convertTexturesToKtx2(again, ctx(), cache, async () => { throw new Error('not needed') }, undefined, decode)
    expect(second.encoded).toBe(2)
    expect(again[0].bytes).toEqual(textures[0].bytes)
  })

  it('changes the cache key with anything that changes the bytes', () => {
    const bytes = new Uint8Array([9, 9, 9])
    const base = { mode: 'etc1s', mipmaps: true, srgb: true, flipY: true } as const
    const keys = new Set([base, { ...base, mode: 'uastc' as const }, { ...base, mipmaps: false }, { ...base, srgb: false }, { ...base, flipY: false }]
      .map(o => ktx2CacheKey(bytes, o)))
    expect(keys.size).toBe(5)
    // Entries made before the decode kept colour under zero alpha are never reused.
    expect(ktx2CacheKey(bytes, base)).toMatch(/:d2$/)
  })
})
