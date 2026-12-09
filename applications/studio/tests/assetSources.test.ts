import { describe, it, expect, vi } from 'vitest'
import { CUBE_FACES } from 'cleo/core/math'
import { findSourceAssets, provenanceIndex, provenanceKey } from '../src/features/assetSources/provenance'
import { parseSourcePayload, draggedSourceKind, sourceKindMime, SOURCE_ASSET_MIME, isSourceDrag } from '../src/features/assetSources/dragPayload'
import { DownloadError, downloadedFile, fetchWithProgress, inParallel } from '../src/features/assetSources/download'
import { defaultIngestFolder, folderSegment } from '../src/features/assetSources/ingestFolders'
import { materialFromMaps, reliefDepth } from '../src/features/assetSources/materialFromMaps'
import { registerAssetSource, assetSourceById, assetSources } from '../src/features/assetSources/registry'
import { withTextureHint, hintTexture } from '../src/features/assetSources/textureHints'
import type { AssetProvenance, AssetSource } from '../src/features/assetSources/types'
import { carryMaterialAssetFields, type MaterialAsset } from '../src/utils/materials'
import { MODEL_ASSET_PRESERVED_KEYS, carryModelAssetFields } from '../src/utils/modelClips'
import { carryTextureAssetFields, type TextureAsset } from '../src/utils/textureAssets'
import type { ModelAsset } from '../src/utils/models'
import { EMPTY_VFS, buildFileManagerData, findMissingFromExplorer, reconcileVfs } from '../src/utils/vfs'
import { normalizeFolder, placeAssetsIn, placementFor } from '../src/utils/vfsPlacements'
import { groupImportFiles } from '../src/utils/importGrouping'
import { fileForTexture, fileNameOfTextureId, missingFor, missingSourceTextures } from '../src/features/assetSources/repair'

// The asset-source machinery that is not the browser: where a download's assets keep where they came from, how a
// second drop finds them, the drag payload, the download, and where in the explorer the assets land.

const prov = (over: Partial<AssetProvenance> = {}): AssetProvenance => ({
  sourceId: 'poly-haven', sourceName: 'Poly Haven', kind: 'model', assetId: 'wooden_stool_02', name: 'Wooden Stool 02',
  variant: '1k', pageUrl: 'https://polyhaven.com/a/wooden_stool_02',
  license: { id: 'CC0-1.0', name: 'CC0 1.0 Universal', url: 'https://polyhaven.com/license', attributionRequired: false, commercialUse: true },
  authors: [{ name: 'Kuutti Siitonen' }], downloadedAt: 1, ...over,
})
const model = (id: string, provenance?: AssetProvenance) => ({ id, name: id, nodeJson: {}, materialIds: [], thumbnail: '', provenance }) as ModelAsset
const material = (id: string, provenance?: AssetProvenance) => ({ id, name: id, material: {}, thumbnail: '', provenance }) as MaterialAsset
const texture = (id: string, provenance?: AssetProvenance) => ({ id, name: id, version: 1, source: { kind: 'runtime' }, settings: {}, textureIds: [id], imageIds: [], provenance }) as unknown as TextureAsset

describe('provenance', () => {
  it('survives a rebuild of a model, material or texture record', () => {
    expect(MODEL_ASSET_PRESERVED_KEYS).toContain('provenance')
    const p = prov()
    expect(carryModelAssetFields(model('m'), model('m', p)).provenance).toBe(p)
    expect(carryMaterialAssetFields(material('a'), material('a', p)).provenance).toBe(p)
    expect(carryTextureAssetFields(texture('t'), texture('t', p)).provenance).toBe(p)
    // A record that states its own provenance keeps it.
    const other = prov({ assetId: 'x' })
    expect(carryMaterialAssetFields(material('a', other), material('a', p)).provenance).toBe(other)
    // And one with nothing to carry is returned as it is.
    const bare = material('a')
    expect(carryMaterialAssetFields(bare, null)).toBe(bare)
  })

  it('finds every model of a download, with its materials, and only that variant', () => {
    const libs = {
      models: [model('a', prov()), model('b', prov()), model('c', prov({ variant: '2k' })), model('d')],
      materials: [material('ma', prov()), material('mb', prov({ variant: '2k' }))],
      textures: [],
    }
    const found = findSourceAssets(libs, { sourceId: 'poly-haven', kind: 'model', assetId: 'wooden_stool_02', variant: '1k' })
    expect(found).toMatchObject({ kind: 'model' })
    if (found?.kind !== 'model') return
    expect(found.models.map(m => m.id)).toEqual(['a', 'b'])
    expect(found.materials.map(m => m.id)).toEqual(['ma'])
    expect(findSourceAssets(libs, { sourceId: 'poly-haven', kind: 'model', assetId: 'wooden_stool_02', variant: '4k' })).toBeNull()
    expect(findSourceAssets(libs, { sourceId: 'other', kind: 'model', assetId: 'wooden_stool_02' })).toBeNull()
  })

  it('counts an HDRI sky as there only with all six faces', () => {
    const sky = (part: string) => texture(`sky ${part}`, prov({ kind: 'hdri', assetId: 'sky', variant: '2k', part }))
    const five = CUBE_FACES.slice(0, 5).map(sky)
    const ref = { sourceId: 'poly-haven', kind: 'hdri' as const, assetId: 'sky' }
    expect(findSourceAssets({ models: [], materials: [], textures: five }, ref)).toBeNull()
    const all = [...five, sky(CUBE_FACES[5])]
    const found = findSourceAssets({ models: [], materials: [], textures: all }, ref)
    expect(found).toEqual({ kind: 'hdri', faceTextureIds: CUBE_FACES.map(f => `sky ${f}`), name: 'Wooden Stool 02' })
    const index = provenanceIndex({ models: [], materials: [], textures: all })
    expect(index.get(provenanceKey(ref))).toEqual(new Set(['2k']))
    expect(provenanceIndex({ models: [], materials: [], textures: five }).size).toBe(0)
  })

  it('is stamped on a texture record minted after the download registered it', () => {
    const p = prov({ kind: 'material', part: 'normal' })
    hintTexture('planks_nor_gl_2k.jpg', p)
    expect(withTextureHint(texture('planks_nor_gl_2k.jpg')).provenance).toBe(p)
    expect(withTextureHint(texture('elsewhere.jpg')).provenance).toBeUndefined()
  })
})

describe('the drag payload', () => {
  it('reads back what was put on the drag, and refuses anything malformed', () => {
    const p = { sourceId: 'poly-haven', kind: 'hdri', itemId: 'sky', variant: '2k', name: 'Sky' }
    expect(parseSourcePayload(JSON.stringify(p))).toEqual(p)
    expect(parseSourcePayload('')).toBeNull()
    expect(parseSourcePayload('{')).toBeNull()
    expect(parseSourcePayload(JSON.stringify({ ...p, kind: 'texture' }))).toBeNull()
    expect(parseSourcePayload(JSON.stringify({ ...p, itemId: '' }))).toBeNull()
  })

  it('says its kind in its types, which is all a dragover can read', () => {
    const types = [SOURCE_ASSET_MIME, sourceKindMime('material')]
    expect(isSourceDrag(types)).toBe(true)
    expect(draggedSourceKind(types)).toBe('material')
    expect(draggedSourceKind(['Files'])).toBeNull()
  })
})

describe('the download', () => {
  const body = (chunks: Uint8Array[]) => new ReadableStream<Uint8Array>({
    start(c) { for (const ch of chunks) c.enqueue(ch); c.close() },
  })

  it('streams with progress and checks the size the source gave', async () => {
    const seen: number[] = []
    const fetchFn = vi.fn(async () => new Response(body([new Uint8Array(3), new Uint8Array(5)]), { status: 200, headers: { 'content-type': 'image/jpeg' } }))
    const blob = await fetchWithProgress('https://dl.example/a.jpg', { expectedBytes: 8, onBytes: n => seen.push(n), fetchFn })
    expect(blob.size).toBe(8)
    expect(seen).toEqual([3, 8])
    await expect(fetchWithProgress('https://dl.example/a.jpg', { expectedBytes: 9, fetchFn })).rejects.toThrow(DownloadError)
  })

  it('says which file failed', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 404 }))
    await expect(fetchWithProgress('https://dl.example/x/wood_diff_1k.jpg', { fetchFn })).rejects.toThrow(/wood_diff_1k\.jpg.*404/)
  })

  it('runs a few at a time and stops at the first failure', async () => {
    let running = 0, peak = 0
    const task = (fail = false) => async () => {
      running++; peak = Math.max(peak, running)
      await new Promise(r => setTimeout(r, 5))
      running--
      if (fail) throw new Error('boom')
      return 1
    }
    expect(await inParallel([task(), task(), task(), task(), task()], 2)).toEqual([1, 1, 1, 1, 1])
    expect(peak).toBe(2)
    await expect(inParallel([task(), task(true), task()], 1)).rejects.toThrow('boom')
  })

  it('makes files the model importer bundles into one model', () => {
    const files = [
      downloadedFile(new Blob(['{}']), 'stool_1k.gltf', 'stool/stool_1k.gltf'),
      downloadedFile(new Blob(['x']), 'stool.bin', 'stool/stool.bin'),
      downloadedFile(new Blob(['x']), 'stool_diff_1k.jpg', 'stool/textures/stool_diff_1k.jpg'),
    ]
    expect(files[2].type).toBe('image/jpeg')
    const bundles = groupImportFiles(files)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].files).toHaveLength(3)
  })
})

describe('where a download lands', () => {
  it('in /<Source>/<Kind>/<Name> by default', () => {
    expect(defaultIngestFolder('Poly Haven', 'model', 'Wooden Stool 02')).toBe('/Poly Haven/Models/Wooden Stool 02')
    expect(defaultIngestFolder('Poly Haven', 'hdri', 'a/b')).toBe('/Poly Haven/HDRIs/a-b')
    expect(folderSegment('  ')).toBe('Untitled')
    expect(normalizeFolder('a//b/')).toBe('/a/b')
  })

  it('in the folder asked for, for a new asset only, with its image under Source', () => {
    placeAssetsIn('/Poly Haven/Materials/Planks', 'texture', ['planks_diff.jpg'])
    placeAssetsIn('/Poly Haven/Materials/Planks', 'material', ['mat-1'])
    expect(placementFor('image', 'planks_diff.jpg')).toBe('/Poly Haven/Materials/Planks')
    const libs: any = {
      materials: [{ id: 'mat-1', name: 'Planks' }], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [],
      animations: [], rigs: [], tilesets: [], aiBrains: [], animControllers: [], boneMasks: [], poseAssets: [], particleSystems: [],
      sequences: [], surfaces: [], musicAssets: [], dialogueAssets: [], scenes: [], audioSources: [], soundSamples: [],
      images: [{ id: 'planks_diff.jpg', name: 'planks_diff.jpg' }], textures: [{ id: 'planks_diff.jpg', name: 'planks_diff' }],
      textureIds: ['planks_diff.jpg'],
    }
    const { next } = reconcileVfs(EMPTY_VFS, libs, { landingFolder: '/', placeFolder: placementFor })
    const pathOf = (id: string, kind: string) => next.entries.find(e => e.assetId === id && e.kind === kind)?.path
    expect(pathOf('mat-1', 'material')).toBe('/Poly Haven/Materials/Planks/Planks.mat')
    expect(pathOf('planks_diff.jpg', 'image')).toBe('/Poly Haven/Materials/Planks/Source/planks_diff.jpg')
    expect(next.folders).toEqual(expect.arrayContaining(['/Poly Haven', '/Poly Haven/Materials', '/Poly Haven/Materials/Planks']))
    // Moved by the user, it stays moved: the placement only seats a NEW asset.
    const moved = { ...next, entries: next.entries.map(e => (e.assetId === 'mat-1' ? { ...e, path: '/Planks.mat' } : e)) }
    const again = reconcileVfs(moved, libs, { landingFolder: '/', placeFolder: placementFor })
    expect(again.next.entries.find(e => e.assetId === 'mat-1')?.path).toBe('/Planks.mat')
  })
})

describe('the explorer audit after a download', () => {
  it('does not count an image a texture is made from, which the tree leaves out on purpose', () => {
    const libs: any = {
      materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], rigs: [],
      tilesets: [], aiBrains: [], animControllers: [], boneMasks: [], poseAssets: [], particleSystems: [], sequences: [], surfaces: [], musicAssets: [], dialogueAssets: [], scenes: [],
      audioSources: [], soundSamples: [],
      images: [{ id: 'a.jpg', name: 'a.jpg' }, { id: 'loose.png', name: 'loose.png' }],
      textures: [{ id: 'a.jpg', name: 'a' }], textureIds: ['a.jpg'],
    }
    const { next } = reconcileVfs(EMPTY_VFS, libs, { landingFolder: '/' })
    const shown = new Set(buildFileManagerData(next, libs).map(e => e.id))
    expect(shown.has('/Source/a.jpg')).toBe(false)
    expect(findMissingFromExplorer(next, libs, shown).map(m => m.assetId)).toEqual([])
    // A loose image (no texture) that the tree lost is still reported.
    shown.delete('/Source/loose.png')
    expect(findMissingFromExplorer(next, libs, shown).map(m => m.assetId)).toEqual(['loose.png'])
  })
})

describe('the source registry', () => {
  it('holds a source while its addon runs', () => {
    const source = { id: 'test-src', name: 'Test' } as AssetSource
    const off = registerAssetSource(source)
    expect(assetSourceById('test-src')).toBe(source)
    expect(assetSources()).toContain(source)
    off()
    expect(assetSourceById('test-src')).toBeUndefined()
  })
})

describe('a material from a texture set', () => {
  it('gets a relief depth that reads at its size', () => {
    expect(reliefDepth(1)).toBeCloseTo(0.02)
    expect(reliefDepth(0.05)).toBe(0.005)
    expect(reliefDepth(10)).toBe(0.05)
    expect(reliefDepth(undefined)).toBeCloseTo(0.02)
  })

  it('glows at an emissive map and cuts out at an opacity map', () => {
    const lit = materialFromMaps({ baseColor: 'c', emissive: 'e', opacity: 'o' })
    expect(lit.textures.get('emissiveMap')).toBe('e')
    expect(lit.properties.get('emissiveFactor')).toEqual([1, 1, 1])
    expect(lit.textures.get('maskMap')).toBe('o')
    expect(lit.properties.get('alphaCutoff')).toBe(0.5)
    const plain = materialFromMaps({ baseColor: 'c' })
    expect(plain.textures.has('emissiveMap')).toBe(false)
    expect(plain.textures.has('maskMap')).toBe(false)
    expect(plain.properties.get('alphaCutoff') ?? 0).toBe(0)
  })
})

describe('missing downloaded files (repair)', () => {
  const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
  const imageTex = (id: string, provenance?: AssetProvenance) => ({ ...texture(id, provenance), source: { kind: 'image', imageId: id }, imageIds: [id] }) as unknown as TextureAsset

  // The Valley's Poly Haven props: their maps were filed as "no stored image" while their Files were still being read.
  it('groups the downloaded textures with no bytes by the download that brought them', () => {
    const pot = prov({ assetId: 'brass_pot_02', name: 'Brass Pot 02' })
    const vase = prov({ assetId: 'brass_vase_03', name: 'Brass Vase 03' })
    const textures = [
      texture('brass_pot_02_diff_1k.jpg', pot),
      texture('brass_pot_02_nor_gl_1k.jpg', pot),
      imageTex('brass_vase_03_diff_1k.jpg', vase), // image-sourced, but its bytes are gone too
      imageTex('brass_vase_03_arm_1k.jpg', vase),  // this one is fine
      texture('builtin'),                          // no provenance: nothing to download it from
      { ...texture('pack', pot), source: { kind: 'pack', spec: {} } } as unknown as TextureAsset,
    ]
    const groups = missingSourceTextures(textures, id => id === 'brass_vase_03_arm_1k.jpg')
    expect(groups.map(g => [g.assetId, g.variant, g.textures.map(t => t.id)])).toEqual([
      ['brass_pot_02', '1k', ['brass_pot_02_diff_1k.jpg', 'brass_pot_02_nor_gl_1k.jpg']],
      ['brass_vase_03', '1k', ['brass_vase_03_diff_1k.jpg']],
    ])
    expect(groups[0]).toMatchObject({ sourceId: 'poly-haven', sourceName: 'Poly Haven', kind: 'model', name: 'Brass Pot 02' })
    // A 2k download of the same asset is another download.
    expect(missingSourceTextures([texture('a', pot), texture('b', prov({ assetId: 'brass_pot_02', variant: '2k' }))], () => false)).toHaveLength(2)
    expect(missingSourceTextures(textures, () => true)).toEqual([])
  })

  it('narrows the groups to what one asset names', () => {
    const groups = missingSourceTextures([texture('a.jpg', prov()), texture('b.jpg', prov()), texture('c.jpg', prov({ assetId: 'other' }))], () => false)
    const one = missingFor(groups, ['b.jpg', 'unrelated'])
    expect(one.map(g => g.textures.map(t => t.id))).toEqual([['b.jpg']])
    expect(missingFor(groups, ['nothing'])).toEqual([])
  })

  it('finds the file a texture was made from in a fresh download', () => {
    expect(fileNameOfTextureId('pot_diff_1k.jpg (2)')).toBe('pot_diff_1k.jpg')
    expect(fileNameOfTextureId('pot (2) diff.jpg')).toBe('pot (2) diff.jpg')
    const files = [file('pot.gltf'), file('Pot_Diff_1k.jpg'), file('pot_nor_gl_1k.jpg')]
    const modelDownload = { kind: 'model' as const, files, name: 'Pot' }
    expect(fileForTexture(texture('pot_diff_1k.jpg', prov()), modelDownload)).toBe(files[1])
    expect(fileForTexture(texture('pot_nor_gl_1k.jpg (2)', prov()), modelDownload)).toBe(files[2])
    expect(fileForTexture(texture('pot_arm_1k.jpg', prov()), modelDownload)).toBeNull()
    const normal = file('rock_nor.png')
    const materialDownload = { kind: 'material' as const, maps: { normal }, name: 'Rock' }
    expect(fileForTexture(texture('anything (3)', prov({ kind: 'material', part: 'normal' })), materialDownload)).toBe(normal)
    expect(fileForTexture(texture('x', prov({ kind: 'material', part: 'orm' })), materialDownload)).toBeNull()
  })
})
