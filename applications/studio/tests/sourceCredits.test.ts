import { describe, it, expect } from 'vitest'
import {
  collectPublishedAssetIds, creditEntry, creditsText, licenseChecks, shippedIdsFromGraph, sourceCredits,
} from '../src/features/assetSources/credits'
import { licenseOf } from '../src/addons/sketchfab/catalog'
import { checkPublishSettings, type PublishCheckInput } from '../src/features/publish/publishChecks'
import { parseProjectSettings } from '../src/features/options/projectSettings'
import type { AssetProvenance } from '../src/features/assetSources/types'
import type { ModelAsset } from '../src/utils/models'
import type { MaterialAsset } from '../src/utils/materials'
import type { TextureAsset } from '../src/utils/textureAssets'

// The credits of a project's downloaded assets: which of them an application ships (from its built data, or before a
// build from the asset graph), the CREDITS.txt a publish writes, and the Publish window's license warnings.

const sketchfab = (over: Partial<AssetProvenance> & { slug?: string } = {}): AssetProvenance => ({
  sourceId: 'sketchfab', sourceName: 'Sketchfab', kind: 'model', assetId: 'f49ef941f78b47d4b401a4191d0d7fdc',
  name: 'Wooden Chair', variant: '2k', pageUrl: 'https://sketchfab.com/3d-models/wooden-chair-f49ef941f78b47d4b401a4191d0d7fdc',
  license: licenseOf({ slug: over.slug ?? 'by' }), authors: [{ name: 'Mehdi Shahsavan (ahmagh2e)', url: 'https://sketchfab.com/ahmagh2e' }],
  downloadedAt: 1, sourceCredit: 'Models provided by Sketchfab', changes: 'Textures reduced to at most 2K by Cleo Studio', ...over,
})
const polyHaven: AssetProvenance = {
  sourceId: 'poly-haven', sourceName: 'Poly Haven', kind: 'model', assetId: 'wooden_stool_02', name: 'Wooden Stool 02',
  variant: '1k', pageUrl: 'https://polyhaven.com/a/wooden_stool_02',
  license: { id: 'CC0-1.0', name: 'CC0 1.0 Universal', url: 'https://polyhaven.com/license', attributionRequired: false, commercialUse: true },
  authors: [{ name: 'Kuutti Siitonen' }], downloadedAt: 1,
}

const model = (id: string, provenance?: AssetProvenance) => ({ id, name: id, nodeJson: {}, materialIds: [], thumbnail: '', provenance }) as unknown as ModelAsset
const material = (id: string, provenance?: AssetProvenance) => ({ id, name: id, material: {}, thumbnail: '', provenance }) as unknown as MaterialAsset
const texture = (id: string, provenance?: AssetProvenance) => ({ id, name: id, provenance }) as unknown as TextureAsset

const chair = sketchfab()
const vase = sketchfab({ assetId: '0'.repeat(32), name: 'Vase', slug: 'by-nc', changes: undefined })
const libs = {
  models: [model('chair-model', chair), model('vase-model', vase), model('stool-model', polyHaven), model('mine')],
  materials: [material('chair-mat', chair), material('vase-mat', vase)],
  textures: [texture('chair_baseColor.png', chair), texture('vase_baseColor.png', vase)],
}

describe('what an application ships', () => {
  it("reads the built application's scenes, templates and textures", () => {
    const data = {
      scenes: {
        s1: { scene: { children: [{ variables: { __modelId: { value: 'chair-model' } } }, { variables: { __materialIds: { value: '["vase-mat","x"]' } } }] } },
      },
      templates: [{ id: 't', node: { foliage: { rules: [{ modelId: 'mine' }] } } }],
      textureBytes: [{ id: 'chair_baseColor.png', bytes: new Uint8Array(1) }],
    }
    const ids = collectPublishedAssetIds(data, libs)
    expect([...ids.models]).toEqual(['chair-model'])
    expect([...ids.materials]).toEqual(['vase-mat'])
    expect([...ids.textures]).toEqual(['chair_baseColor.png'])
  })

  it('reads the asset graph before a build', () => {
    const deps: Record<string, string[]> = { 'scene:a': ['model:chair-model', 'material:chair-mat', 'texture:t1'], 'template:p': ['model:vase-model'] }
    const ids = shippedIdsFromGraph(['scene:a', 'template:p'], k => deps[k] ?? [])
    expect([...ids.models].sort()).toEqual(['chair-model', 'vase-model'])
    expect([...ids.textures]).toEqual(['t1'])
  })

  it('makes one credit per download, shipping when any of its assets ships', () => {
    const credits = sourceCredits(libs, { models: new Set(), materials: new Set(['chair-mat']), textures: new Set() })
    expect(credits.map(c => [c.provenance.name, c.ships])).toEqual([['Wooden Stool 02', false], ['Vase', false], ['Wooden Chair', true]])
    // Asked without what ships: everything does.
    expect(sourceCredits(libs).every(c => c.ships)).toBe(true)
  })
})

describe('CREDITS.txt', () => {
  it('names title, author, source and license, and what was changed', () => {
    expect(creditEntry(chair)).toBe([
      '"Wooden Chair" by Mehdi Shahsavan (ahmagh2e) <https://sketchfab.com/ahmagh2e>',
      '  https://sketchfab.com/3d-models/wooden-chair-f49ef941f78b47d4b401a4191d0d7fdc',
      '  Creative Commons Attribution 4.0 (CC-BY-4.0): https://creativecommons.org/licenses/by/4.0/',
      '  Textures reduced to at most 2K by Cleo Studio.',
    ].join('\n'))
    expect(creditEntry(polyHaven)).toContain('CC0 1.0 Universal (CC0-1.0): https://polyhaven.com/license')
  })

  it('lists what ships, under each source, and is empty when nothing does', () => {
    const credits = sourceCredits(libs, { models: new Set(['chair-model', 'stool-model']), materials: new Set(), textures: new Set() })
    const text = creditsText(credits, { name: 'Dusk' })
    expect(text.startsWith('Credits: Dusk\n')).toBe(true)
    expect(text).toContain('\nModels provided by Sketchfab\n')
    expect(text).toContain('\nFrom Poly Haven\n')
    expect(text).toContain('"Wooden Chair"')
    expect(text).not.toContain('"Vase"')
    expect(creditsText(sourceCredits(libs, { models: new Set(), materials: new Set(), textures: new Set() }), { name: 'Dusk' })).toBe('')
  })
})

describe('the Publish window on downloaded assets', () => {
  it('warns about licenses that limit the application, for what it ships only', () => {
    const shipping = sourceCredits(libs)
    const checks = licenseChecks(shipping)
    expect(checks.filter(c => c.severity === 'warning').map(c => c.message)).toEqual([
      '"Vase" is not for commercial use: the application may not be sold or earn money while it ships it.',
    ])
    expect(checks.at(-1)).toEqual({ severity: 'info', message: 'CREDITS.txt, beside the application, names the 3 downloaded assets it ships (2 of them must be credited). Keep it with the application.' })
    const nd = licenseChecks([{ key: 'k', provenance: sketchfab({ slug: 'by-nd' }), ships: true }])
    expect(nd[0].message).toMatch(/may not be shared changed/)
    expect(licenseChecks(sourceCredits(libs, { models: new Set(), materials: new Set(), textures: new Set() }))).toEqual([])
  })

  it('are among the checks the window shows', () => {
    const s = parseProjectSettings({})
    const input: PublishCheckInput = {
      target: 'web', scenes: [{ id: 'a', name: 'A' }], hasOpenScene: true, mainSceneId: 'a',
      settings: { ...s, publish: { ...s.publish, title: 'Dusk' } }, projectName: 'Dusk', scripts: [], templates: [],
      editorBackend: 'webgpu', icon: { state: 'none' }, sourceCredits: sourceCredits(libs),
    }
    const checks = checkPublishSettings(input)
    expect(checks[0]).toMatchObject({ severity: 'warning' })
    expect(checks.some(c => c.message.startsWith('CREDITS.txt'))).toBe(true)
  })
})
