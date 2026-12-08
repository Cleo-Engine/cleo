import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { pickResolution, planDownload, resolutionsOf, variantsFor } from '../src/features/polyHaven/plan'
import type { PhFiles } from '../src/features/polyHaven/api'

// Which of a Poly Haven asset's files a download fetches (features/polyHaven/plan.ts), over /files trees trimmed
// from the live API (tests/fixtures/polyhaven): a model (wooden_stool_02), a texture (brown_planks_03) and an HDRI
// (kloofendal_48d_partly_cloudy_puresky).

const fixture = (name: string): PhFiles => JSON.parse(readFileSync(join(__dirname, 'fixtures/polyhaven', name), 'utf8'))
const model = fixture('model-files.json')
const texture = fixture('texture-files.json')
const hdri = fixture('hdri-files.json')

describe('a model download', () => {
  it('is the glTF at that resolution and everything it includes, under one folder', () => {
    const plan = planDownload('model', 'wooden_stool_02', model, '1k')!
    expect(plan.variant).toBe('1k')
    expect(plan.files.map(f => f.path)).toEqual([
      'wooden_stool_02/wooden_stool_02_1k.gltf',
      'wooden_stool_02/textures/wooden_stool_02_diff_1k.jpg',
      'wooden_stool_02/textures/wooden_stool_02_nor_gl_1k.jpg',
      'wooden_stool_02/textures/wooden_stool_02_arm_1k.jpg',
      'wooden_stool_02/wooden_stool_02.bin',
    ])
    expect(plan.files.map(f => f.name)).toContain('wooden_stool_02.bin')
    // The .bin of the 1k glTF lives in Poly Haven's 8k folder: the include's URL is used as given.
    expect(plan.files.find(f => f.name.endsWith('.bin'))!.url).toContain('/gltf/8k/')
    expect(plan.totalBytes).toBe(plan.files.reduce((n, f) => n + f.size, 0))
  })

  it('offers the resolutions its glTF comes in, with their sizes', () => {
    expect(resolutionsOf('model', model)).toEqual(['1k', '2k'])
    const variants = variantsFor('model', 'wooden_stool_02', model)
    expect(variants.map(v => v.id)).toEqual(['1k', '2k'])
    expect(variants[1].bytes!).toBeGreaterThan(variants[0].bytes!)
  })

  // Shaped as Lantern_01's and Chandelier_03's /files (2026-12-07): the glTF ships JPEG textures, its glass's alpha
  // gone, and the opacity maps are top-level keys -- `<part>_opacity`, or `opacity` already among the includes.
  const ph = (url: string, size = 10) => ({ url, size, md5: '' })
  const glassModel = (include: Record<string, ReturnType<typeof ph>>, extra: Record<string, unknown>): PhFiles => ({
    gltf: { '1k': { gltf: { ...ph('https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/Lamp/Lamp_1k.gltf'), include } } },
    ...extra,
  } as unknown as PhFiles)

  it('also fetches the opacity maps the glTF lost, as PNG, beside its textures', () => {
    const files = glassModel(
      { 'textures/Lamp_brass_diff_1k.jpg': ph('https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/Lamp/Lamp_brass_diff_1k.jpg') },
      {
        brass_opacity: { '1k': { jpg: ph('https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/Lamp/Lamp_brass_opacity_1k.jpg'),
                                 png: ph('https://dl.polyhaven.org/file/ph-assets/Models/png/1k/Lamp/Lamp_brass_opacity_1k.png') } },
        brass_diff: { '1k': { jpg: ph('https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/Lamp/Lamp_brass_diff_1k.jpg') } },
      })
    const plan = planDownload('model', 'Lamp', files, '1k')!
    expect(plan.files.map(f => f.path)).toEqual([
      'Lamp/Lamp_1k.gltf',
      'Lamp/textures/Lamp_brass_diff_1k.jpg',
      'Lamp/textures/Lamp_brass_opacity_1k.png',
    ])
  })

  it('does not fetch an opacity map the glTF already includes', () => {
    const files = glassModel(
      { 'textures/Lamp_opacity_1k.jpg': ph('https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/Lamp/Lamp_opacity_1k.jpg') },
      { opacity: { '1k': { png: ph('https://dl.polyhaven.org/file/ph-assets/Models/png/1k/Lamp/Lamp_opacity_1k.png') } } })
    expect(planDownload('model', 'Lamp', files, '1k')!.files.map(f => f.name)).toEqual(['Lamp_1k.gltf', 'Lamp_opacity_1k.jpg'])
  })

  it('falls back to the nearest smaller resolution, then to the smallest there is', () => {
    expect(planDownload('model', 'wooden_stool_02', model, '8k')!.variant).toBe('2k')
    expect(pickResolution(['2k', '4k'], '1k')).toBe('2k')
    expect(pickResolution([], '1k')).toBeUndefined()
  })
})

describe('a material download', () => {
  it('is one image per map: diffuse, the OpenGL normal map, the packed ARM map and the height map', () => {
    const plan = planDownload('material', 'brown_planks_03', texture, '2k')!
    const bySlot = Object.fromEntries(plan.files.map(f => [f.slot, f.name]))
    expect(bySlot).toEqual({
      baseColor: 'brown_planks_03_diff_2k.jpg',
      normal: 'brown_planks_03_nor_gl_2k.jpg',
      orm: 'brown_planks_03_arm_2k.jpg',
      displacement: 'brown_planks_03_disp_2k.jpg',
    })
    // The packed map stands in for the separate ones.
    expect(plan.files.some(f => f.slot === 'roughness' || f.slot === 'occlusion')).toBe(false)
  })

  it('takes the separate maps when there is no packed one', () => {
    const { arm: _arm, ...unpacked } = texture as Record<string, unknown>
    const slots = planDownload('material', 'brown_planks_03', unpacked as PhFiles, '1k')!.files.map(f => f.slot)
    expect(slots).toEqual(['baseColor', 'normal', 'roughness', 'occlusion', 'displacement'])
  })

  it('has nothing to download without a colour map', () => {
    const { Diffuse: _d, ...bare } = texture as Record<string, unknown>
    expect(planDownload('material', 'x', bare as PhFiles, '1k')).toBeNull()
  })
})

describe('an HDRI download', () => {
  it('is its .hdr panorama', () => {
    const plan = planDownload('hdri', 'sky', hdri, '2k')!
    expect(plan.files).toHaveLength(1)
    expect(plan.files[0].name).toBe('kloofendal_48d_partly_cloudy_puresky_2k.hdr')
  })

  it('never offers more than 8k: a 16k panorama is too big to cut into a sky', () => {
    expect(resolutionsOf('hdri', hdri)).toEqual(['1k', '2k', '4k', '8k'])
    expect(planDownload('hdri', 'sky', hdri, '16k')!.variant).toBe('8k')
  })
})
