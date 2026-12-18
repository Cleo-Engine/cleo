import { describe, it, expect } from 'vitest'
import { DEFAULT_TEXTURE_SETTINGS } from '../src/utils/textureAssets'
import { estimateCompression, formatBytes, resolveCompression, textureRole, MIN_COMPRESSED_SIZE } from '../src/utils/textureCompression'

const auto = DEFAULT_TEXTURE_SETTINGS

describe('textureRole', () => {
  const materials = [
    { textures: { baseColorTexture: 'albedo', roughnessMap: 'rough' } },
    { textures: new Map([['normalMap', 'nrm'], ['baseColorTexture', 'rough']]) },
  ]
  it('reads the slots a texture is bound to, a normal slot winning', () => {
    expect(textureRole('albedo', materials)).toBe('color')
    expect(textureRole('rough', materials)).toBe('data')
    expect(textureRole('nrm', materials)).toBe('normal')
  })
  it('falls back to the authored colour space when unbound', () => {
    expect(textureRole('loose', materials)).toBe('color')
    expect(textureRole('loose', materials, 'linear')).toBe('data')
  })
})

describe('resolveCompression', () => {
  it('chooses Small for colour and Quality for normal and data maps', () => {
    expect(resolveCompression(auto, 'color', 1024, 1024).mode).toBe('etc1s')
    expect(resolveCompression(auto, 'normal', 1024, 1024).mode).toBe('uastc')
    expect(resolveCompression(auto, 'data', 1024, 1024).mode).toBe('uastc')
  })
  it('keeps pixel art, tiny images and float data as images', () => {
    expect(resolveCompression({ ...auto, magFilter: 'nearest', mipMap: false }, 'color', 256, 256).mode).toBe('none')
    expect(resolveCompression(auto, 'color', MIN_COMPRESSED_SIZE - 1, 512).mode).toBe('none')
    expect(resolveCompression({ ...auto, precision: 'high', compression: 'uastc' }, 'data', 512, 512).mode).toBe('none')
  })
  it('lets an explicit choice stand', () => {
    expect(resolveCompression({ ...auto, compression: 'uastc' }, 'color', 1024, 1024)).toEqual({ mode: 'uastc', reason: 'chosen' })
    expect(resolveCompression({ ...auto, compression: 'none' }, 'normal', 1024, 1024).mode).toBe('none')
    expect(resolveCompression({ ...auto, compression: 'etc1s', magFilter: 'nearest', mipMap: false }, 'color', 8, 8).mode).toBe('etc1s')
  })
})

describe('estimateCompression', () => {
  it('measures RGBA8 with mips against the block formats', () => {
    const e = estimateCompression('uastc', 2048, 2048, false)
    expect(e.gpuUncompressed / 2 ** 20).toBeCloseTo(21.33, 1)
    expect(e.gpu[0] / 2 ** 20).toBeCloseTo(5.33, 1)
    expect(e.gpu[1]).toBe(e.gpu[0])
    const small = estimateCompression('etc1s', 2048, 2048, false)
    expect(small.gpu[0] / 2 ** 20).toBeCloseTo(2.67, 1)
    expect(small.download![1]).toBeLessThan(e.download![0])
    expect(estimateCompression('etc1s', 2048, 2048, true).gpu[0]).toBe(e.gpu[0])
  })
  it('costs an image its full memory', () => {
    const e = estimateCompression('none', 64, 64, false)
    expect(e.gpu).toEqual([e.gpuUncompressed, e.gpuUncompressed])
    expect(e.download).toBeNull()
  })
})

describe('formatBytes', () => {
  it('reads like a size', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(22020096)).toBe('21 MB')
  })
})
