import { describe, it, expect, afterEach } from 'vitest'
import { importLayout, materialFolderName } from '../src/utils/importLayout'
import { EMPTY_VFS, reconcileVfs } from '../src/utils/vfs'
import {
  childFolderNames, placementFor, registerVfsView, relocateAssets, relocationFor, settleRelocations, uniqueChildFolder,
} from '../src/utils/vfsPlacements'

// Where a model import files what it makes (utils/importLayout.ts): a folder per material with its own textures and
// instances, Shared/Textures for what several read, all inside the model's own folder.

const libsWith = (over: Record<string, unknown[]>): any => ({
  materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], rigs: [],
  tilesets: [], aiBrains: [], animControllers: [], boneMasks: [], poseAssets: [], particleSystems: [], sequences: [],
  surfaces: [], musicAssets: [], dialogueAssets: [], scenes: [], audioSources: [], soundSamples: [], images: [], textures: [],
  textureIds: [], ...over,
})

describe('the import layout', () => {
  const layout = importLayout('/Props/Chair', [
    { id: 'oak', name: 'Oak Wood', textureIds: ['oak_diff.jpg', 'shared_nrm.png'] },
    { id: 'brass', name: 'Brass', textureIds: ['brass_rough.png', 'shared_nrm.png'] },
  ])

  it('gives each material a folder named after it', () => {
    expect(layout.base).toBe('/Props/Chair')
    expect(layout.materialFolder('oak')).toBe('/Props/Chair/Oak Wood')
    expect(layout.materialFolder('brass')).toBe('/Props/Chair/Brass')
    expect(layout.materialFolder('other')).toBeUndefined()
  })

  it("keeps a texture with the one material that reads it, and what several read in Shared", () => {
    expect(layout.textureFolder('oak_diff.jpg')).toBe('/Props/Chair/Oak Wood/Textures')
    expect(layout.textureFolder('brass_rough.png')).toBe('/Props/Chair/Brass/Textures')
    expect(layout.textureFolder('shared_nrm.png')).toBe('/Props/Chair/Shared/Textures')
    // One no material reads (the model's alone, or a map the import baked into another) is Shared too.
    expect(layout.textureFolder('leftover.png')).toBe('/Props/Chair/Shared/Textures')
  })

  it("puts a material's instances in its MaterialInstances folder", () => {
    expect(layout.instanceFolder('oak')).toBe('/Props/Chair/Oak Wood/MaterialInstances')
    expect(layout.instanceFolder('unknown')).toBe('/Props/Chair/MaterialInstances')
  })

  it('names the folders apart, ignoring case, and never Shared', () => {
    const l = importLayout('/', [
      { id: 'a', name: 'Wood', textureIds: [] },
      { id: 'b', name: 'wood', textureIds: [] },
      { id: 'c', name: 'Shared', textureIds: [] },
      { id: 'd', name: 'Metal/Painted', textureIds: [] },
      { id: 'e', name: 'Glass', textureIds: [] },
    ], { taken: ['glass'] })
    expect(['a', 'b', 'c', 'd', 'e'].map(id => l.materialFolder(id)))
      .toEqual(['/Wood', '/wood (2)', '/Shared (2)', '/Metal-Painted', '/Glass (2)'])
    expect(materialFolderName('..')).toBe('Material')
    expect(materialFolderName('  ')).toBe('Untitled')
  })
})

describe('sorting what an import registered early', () => {
  afterEach(() => registerVfsView(null))

  const libs = libsWith({
    materials: [{ id: 'oak', name: 'Oak Wood' }],
    images: [{ id: 'oak_diff.jpg', name: 'oak_diff.jpg' }],
    textures: [{ id: 'oak_diff.jpg', name: 'oak_diff' }],
    textureIds: ['oak_diff.jpg'],
  })

  it('moves an indexed texture and its image once, then leaves them to the user', () => {
    // Read while the review was open: indexed in the folder being browsed.
    const early = reconcileVfs(EMPTY_VFS, libs, { landingFolder: '/Props' }).next
    expect(early.entries.find(e => e.kind === 'texture')?.path).toBe('/Props/oak_diff.tex')

    relocateAssets('/Props/Chair/Oak Wood/Textures', 'texture', ['oak_diff.jpg'])
    const sorted = reconcileVfs(early, libs, { landingFolder: '/Props', placeFolder: placementFor, relocate: relocationFor }).next
    const pathOf = (kind: string) => sorted.entries.find(e => e.kind === kind)?.path
    expect(pathOf('texture')).toBe('/Props/Chair/Oak Wood/Textures/oak_diff.tex')
    expect(pathOf('image')).toBe('/Props/Chair/Oak Wood/Textures/Source/oak_diff.jpg')
    expect(sorted.folders).toEqual(expect.arrayContaining(['/Props/Chair', '/Props/Chair/Oak Wood/Textures/Source']))

    // Settled once it is there; a move the user makes after that stays.
    settleRelocations(sorted.entries)
    expect(relocationFor('texture', 'oak_diff.jpg')).toBeUndefined()
    expect(relocationFor('image', 'oak_diff.jpg')).toBeUndefined()
    const moved = { ...sorted, entries: sorted.entries.map(e => (e.kind === 'texture' ? { ...e, path: '/Mine/oak_diff.tex' } : e)) }
    const again = reconcileVfs(moved, libs, { landingFolder: '/Props', placeFolder: placementFor, relocate: relocationFor }).next
    expect(again.entries.find(e => e.kind === 'texture')?.path).toBe('/Mine/oak_diff.tex')
  })

  it('seats one not indexed yet straight in its folder', () => {
    relocateAssets('/Chair/Shared/Textures', 'texture', ['oak_diff.jpg'])
    const first = reconcileVfs(EMPTY_VFS, libs, { landingFolder: '/', placeFolder: placementFor, relocate: relocationFor }).next
    expect(first.entries.find(e => e.kind === 'texture')?.path).toBe('/Chair/Shared/Textures/oak_diff.tex')
    expect(first.entries.find(e => e.kind === 'image')?.path).toBe('/Chair/Shared/Textures/Source/oak_diff.jpg')
    settleRelocations(first.entries)
    expect(relocationFor('texture', 'oak_diff.jpg')).toBeUndefined()
  })

  it('names a new model folder apart from the ones already there', () => {
    registerVfsView({ folders: () => ['/Props', '/Props/Chair', '/Props/Chair/Oak', '/Props/table'], landing: () => '/Props' })
    expect(childFolderNames('/Props').sort()).toEqual(['Chair', 'table'])
    expect(uniqueChildFolder('/Props', 'Chair')).toBe('/Props/Chair (2)')
    expect(uniqueChildFolder('/Props', 'Table')).toBe('/Props/Table (2)')
    expect(uniqueChildFolder('/Props', 'Lamp', ['lamp'])).toBe('/Props/Lamp (2)')
    expect(uniqueChildFolder('/', 'Props')).toBe('/Props (2)')
  })
})
