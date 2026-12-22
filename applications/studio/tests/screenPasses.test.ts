import { describe, expect, it } from 'vitest'
import { Camera, Camera2DNode, CameraNode, CustomMaterial, DEFAULT_POST_CHAIN, Scene, resolvePostChain, type PostChainEntry } from 'cleo'
import { chainRows, defaultOrder, moveRow, renumberChain, sameChain, setResolution } from '../src/utils/postChain'
import { getScreenMaterialIds, renameScreenPass, setScreenPasses } from '../src/utils/screenMaterials'
import { collectSceneMaterialIds } from '../src/utils/references'
import { resyncScene } from '../src/utils/sceneResync'
import { ASSET_HASH_VERSION, buildAssetHashes } from '../src/utils/assetHash'
import type { MaterialAsset } from '../src/utils/materials'

// The Post-Processing section of a camera: what its rows are, and that a pass keeps its order, its switch and the size
// it runs at when the list it is in changes. A Camera 2D is held to all of it.

const ids = (chain: readonly PostChainEntry[]) => chain.map(e => e.effect)
const asset = (id: string, mode: 'screen' | 'forward' = 'screen'): MaterialAsset => {
  const mat = CustomMaterial.Create(null, mode)
  mat.fragmentSource = `vec4 fragment() { return vec4(1.0); } // ${id}`
  mat.refreshType()
  return { id, name: id.toUpperCase(), material: mat.serialize(), textureIds: [], thumbnail: '' }
}
const library = (...list: MaterialAsset[]) => (id: string) => list.find(a => a.id === id)
const art = (camera: CameraNode) => resolvePostChain(camera.postChain, camera.screenMaterials.length)
  .filter(e => e.resolution === 'art').map(e => camera.screenMaterials[Number(e.effect.slice('material:'.length))].name)

describe('the rows', () => {
  const chain = resolvePostChain([
    { effect: 'bloom', enabled: true }, { effect: 'depthOfField', enabled: false }, { effect: 'material:0', enabled: true, resolution: 'art' },
    { effect: 'vignette', enabled: true },
  ], 1)

  it('leave out what a flat 2D frame never runs, and keep it in the chain', () => {
    const flat = chainRows(chain, { camera2D: true, flat: true })
    expect(ids(flat.art.map(r => r.entry))).toEqual(['material:0'])
    expect(ids(flat.screen.map(r => r.entry))).toEqual(['bloom', 'vignette', 'lensFlare', 'chromatic', 'filmGrain'])
    const full = chainRows(chain, { camera2D: true, flat: false })
    expect(ids(full.screen.map(r => r.entry))).toContain('godRays')
    // A camera with no art pixels has one list, whatever its chain says.
    expect(chainRows(chain, { camera2D: false, flat: false }).art).toEqual([])
    expect(chainRows(chain, { camera2D: false, flat: false }).screen).toHaveLength(chain.length)
  })

  it('move past what is hidden between them, which keeps its place', () => {
    const { screen } = chainRows(chain, { camera2D: true, flat: true })
    const up = moveRow(chain, screen, 1, -1)
    expect(ids(up).slice(0, 4)).toEqual(['vignette', 'bloom', 'depthOfField', 'material:0'])
    expect(up.find(e => e.effect === 'depthOfField')?.enabled).toBe(false)
    const down = moveRow(chain, screen, 0, 1)
    expect(ids(chainRows(down, { camera2D: true, flat: true }).screen.map(r => r.entry)).slice(0, 2)).toEqual(['vignette', 'bloom'])
    expect(moveRow(chain, screen, 0, -1)).toEqual(chain)
    expect(moveRow(chain, screen, screen.length - 1, 1)).toEqual(chain)
    for (const moved of [up, down]) expect([...ids(moved)].sort()).toEqual([...ids(chain)].sort())
  })

  it('switch size, a built-in never', () => {
    const at = chain.findIndex(e => e.effect === 'material:0')
    const screen = setResolution(chain, at, 'screen')
    expect(screen.at(-1)).toEqual({ effect: 'material:0', enabled: true })
    expect(setResolution(screen, screen.length - 1, 'art').at(-1)).toEqual({ effect: 'material:0', enabled: true, resolution: 'art' })
    expect(setResolution(chain, 0, 'art')).toEqual(chain)
  })

  it('reset to the default order, each pass at the size it had', () => {
    const reset = defaultOrder(chain)
    expect(ids(reset)).toEqual([...DEFAULT_POST_CHAIN, 'material:0'])
    expect(reset.at(-1)?.resolution).toBe('art')
    expect(reset.every(e => e.enabled)).toBe(true)
    expect(sameChain(reset, chain)).toBe(false)
    expect(sameChain(reset, defaultOrder(reset))).toBe(true)
  })

  it('follow their materials when those are renumbered', () => {
    const two: PostChainEntry[] = [{ effect: 'material:1', enabled: false, resolution: 'art' }, { effect: 'bloom', enabled: true }, { effect: 'material:0', enabled: true }]
    expect(renumberChain(two, ['a', 'b'], ['b'])).toEqual([{ effect: 'material:0', enabled: false, resolution: 'art' }, { effect: 'bloom', enabled: true }])
  })
})

describe("a camera's passes", () => {
  const [a, b, c] = [asset('a'), asset('b'), asset('c')]

  it('go by the names of their materials, and a new one runs where it is told to', () => {
    const camera = new Camera2DNode('Camera 2D')
    setScreenPasses(camera, ['a'], library(a, b, c))
    expect(camera.postChain).toBeNull()   // nothing to say yet: the default order follows the materials
    setScreenPasses(camera, ['a', 'b'], library(a, b, c), 'art')
    setScreenPasses(camera, ['a', 'b', 'c'], library(a, b, c), 'screen')
    expect(getScreenMaterialIds(camera)).toEqual(['a', 'b', 'c'])
    expect(camera.screenMaterial('B')).toBe(camera.screenMaterials[1])
    expect(art(camera)).toEqual(['B'])
  })

  it('keep their sizes when another is deleted, or stops being a screen material', () => {
    const camera = new Camera2DNode('Camera 2D')
    setScreenPasses(camera, ['a'], library(a, b, c))
    setScreenPasses(camera, ['a', 'b'], library(a, b, c), 'art')
    setScreenPasses(camera, ['a', 'b'], library(asset('a', 'forward'), b))
    expect(getScreenMaterialIds(camera)).toEqual(['b'])
    expect(art(camera)).toEqual(['B'])
    setScreenPasses(camera, [], library())
    expect(camera.screenMaterials).toEqual([])
    expect(camera.postChain?.some(e => e.effect.startsWith('material:'))).toBe(false)
  })

  it('count as used, and follow a rename, on a Camera 2D as on any other', () => {
    const scene = new Scene()
    const flat = new Camera2DNode('Camera 2D'), deep = new CameraNode('Camera', new Camera({ type: 'perspective' }))
    for (const camera of [flat, deep]) { scene.addNode(camera); setScreenPasses(camera, ['a'], library(a)) }
    expect(collectSceneMaterialIds(scene).has('a')).toBe(true)
    deep.remove?.()
    renameScreenPass(scene, 'a', 'Ripple')
    expect(flat.screenMaterial('Ripple')).not.toBeNull()
    expect(flat.screenMaterial('A')).toBeNull()
    scene.dispose()
  })

  it('get their names in a scene saved before passes had any, which is no change to the scene', () => {
    const scene = new Scene(), camera = new Camera2DNode('Camera 2D')
    scene.addNode(camera)
    setScreenPasses(camera, ['a', 'b'], library(a, b), 'art')
    const own = [...camera.screenMaterials]
    for (const mat of own) mat.name = ''
    const none = new Set<string>()
    const libs = { materials: [a, b], models: [], templates: [], terrainMaterials: [], scripts: [], tilesets: [], aiBrains: [] } as any
    const hashes = buildAssetHashes({ materialIds: new Set(['a', 'b']), modelIds: none, templateIds: none, terrainMaterialIds: none }, libs)
    const maps = { bodies: new Map(), triggers: new Map(), scripts: new Map(), sounds: new Map() } as any
    expect(resyncScene(scene, maps, libs, hashes, ASSET_HASH_VERSION)).toBe(false)
    expect(camera.screenMaterials).toEqual(own)   // the same passes, only named
    expect(own.map(m => m.name)).toEqual(['A', 'B'])
    scene.dispose()
  })

  it("only a Camera 2D's: the paths that keep cameras in step ask for a camera of any kind", async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    for (const file of ['features/EngineContext.tsx', 'utils/references.ts', 'utils/sceneResync.ts'])
      expect(readFileSync(join(__dirname, '..', 'src', file), 'utf-8'), file).not.toContain('isCameraType')
  })
})
