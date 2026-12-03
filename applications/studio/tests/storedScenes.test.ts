import { describe, it, expect, vi } from 'vitest'
import { Logger, Scene } from 'cleo'
import { expandStoredScene, storedSceneHasLinks, unpackStoredCopies } from '../src/utils/storedScenes'
import { bundleEntries } from '../src/utils/bundleRead'
import { captureCopy, copyBaseJson, stubOf } from '../src/utils/templateInstances'
import { resyncScene } from '../src/utils/sceneResync'
import { applyGameData } from '../src/utils/projectStorage'
import { projectGameData } from '../src/features/publish/projectGameData'
import { TEMPLATE_ID_VAR, type Template } from '../src/utils/templates'
import { derivedNodeId } from '../src/utils/templateVariants'
import { assetHashKey, ASSET_HASH_VERSION } from '../src/utils/assetHash'

// Reading a stored scene whose copies are kept as links: every reader rebuilds them from the current templates first,
// a copy whose template is gone stands in empty and keeps its link, and the resync never rebuilds a rebuilt copy
// again from its template alone (which would drop what it changes).

const lamp = (brightness = 2): Template => ({
  id: 'tpl-lamp', name: 'Lamp', textureIds: [],
  nodeJson: {
    id: 't-root', name: 'Lamp', type: 'node',
    children: [{ id: 't-bulb', name: 'Bulb', type: 'node', variables: { brightness: { type: 'number', value: brightness } }, children: [] }],
  },
  scripts: {},
} as any)
const brightnessOf = (json: any) => json.variables.brightness.value

/** A stored scene holding one copy of `lamp()` as its link, with its bulb turned up to 7. */
function storedScene(template = lamp()): any {
  const copy = copyBaseJson(template, 'copy-1')
  copy.name = 'Porch Lamp'
  copy.position = [4, 0, 0]
  copy.children[0].variables.brightness.value = 7
  const stub = stubOf(copy, captureCopy(copy, copyBaseJson(template, 'copy-1')))
  return { scene: { id: 'root', name: 'root', type: 'node', children: [stub] }, assetHashes: {}, assetHashVersion: ASSET_HASH_VERSION }
}

const libs = (templates: Template[]) => ({ materials: [], models: [], templates, terrainMaterials: [], scripts: [], tilesets: [], aiBrains: [] }) as any

describe('expandStoredScene', () => {
  it('rebuilds each copy from the current template, with what it changes, and names the copies it rebuilt', () => {
    const data = storedScene()
    expect(storedSceneHasLinks(data)).toBe(true)
    const rebuilt = expandStoredScene(data, { templates: [lamp(3)], materials: [] })
    expect([...rebuilt]).toEqual(['copy-1'])
    expect(storedSceneHasLinks(data)).toBe(false)
    const copy = data.scene.children[0]
    expect(copy).toMatchObject({ id: 'copy-1', name: 'Porch Lamp', position: [4, 0, 0] })
    expect(copy.children[0].id).toBe(derivedNodeId('copy-1', 'Bulb'))
    expect(brightnessOf(copy.children[0])).toBe(7)
  })

  it('leaves a copy whose template is gone as its link', () => {
    const data = storedScene()
    expect(expandStoredScene(data, { templates: [], materials: [] }).size).toBe(0)
    expect(data.scene.children[0].instance.template).toBe('tpl-lamp')
  })
})

describe('a copy whose template is gone', () => {
  it('parses as an empty stand-in that keeps its link, says so, and saves it back as it was', async () => {
    const data = storedScene()
    const link = structuredClone(data.scene.children[0].instance)
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {})
    const scene = new Scene()
    try {
      applyGameData(data, { scene, scripts: new Map() } as any)
      const node = scene.getNodeById('copy-1')!
      expect(node.children.length).toBe(0)
      expect(node.storedInstance).toEqual(link)
      expect(warn.mock.calls.some(c => String(c[0]).includes('Porch Lamp'))).toBe(true)
      // The resync neither unlinks it nor rebuilds it: its template is still missing.
      resyncScene(scene, { scripts: new Map() }, libs([]), {}, ASSET_HASH_VERSION)
      expect(node.getVariable(TEMPLATE_ID_VAR)).toBe('tpl-lamp')
      const saved = await node.serialize()
      expect(saved.instance).toEqual(link)
    } finally { scene.dispose(); warn.mockRestore() }
  })
})

describe('the resync after reading', () => {
  it('does not rebuild a copy rebuilt from its link, even when its template changed since the save', () => {
    const data = storedScene()
    const edited = lamp(5)
    const rebuilt = expandStoredScene(data, { templates: [edited], materials: [] })
    const scene = new Scene()
    try {
      applyGameData(data, { scene, scripts: new Map() } as any)
      // Saved against an older template: its hash differs, so without `rebuilt` the copy would be built again from
      // the template alone and its bulb would go back to the template's 5.
      const saved = { [assetHashKey('template', edited.id)]: 'older' }
      resyncScene(scene, { scripts: new Map() }, libs([edited]), saved, ASSET_HASH_VERSION, rebuilt)
      expect(scene.getNodeById(derivedNodeId('copy-1', 'Bulb'))!.getVariable('brightness')).toBe(7)
      // Which is what happens when the resync is not told.
      resyncScene(scene, { scripts: new Map() }, libs([edited]), saved, ASSET_HASH_VERSION)
      expect(scene.getNodeById(derivedNodeId('copy-1', 'Bulb'))!.getVariable('brightness')).toBe(5)
    } finally { scene.dispose() }
  })
})

describe('projectGameData', () => {
  it('reads a project\'s scenes with their copies whole', () => {
    const data = storedScene()
    const bundle = {
      manifest: { projectName: 'P', mainSceneId: 's1', sceneMetas: [{ id: 's1', name: 'Main' }] },
      scenes: { s1: data },
      libraries: { templates: [lamp()], materials: [], scripts: [] },
      vfs: { entries: [] },
    }
    const game = projectGameData(bundle)
    const copy = game.scenes.s1.scene.children[0]
    expect(copy.instance).toBeUndefined()
    expect(brightnessOf(copy.children[0])).toBe(7)
    // The stored bundle itself is untouched.
    expect(bundle.scenes.s1.scene.children[0].instance).toBeDefined()
  })
})

describe('deleting a template', () => {
  it('unpacks its copies in a stored scene: whole, unlinked, and copies of other templates left as links', () => {
    const data = storedScene()
    const other = stubOf(copyBaseJson({ ...lamp(), id: 'tpl-other' }, 'copy-2'), { version: 2, nodes: {}, added: [], removed: [], scripts: {} })
    data.scene.children.push(other)
    expect(unpackStoredCopies(data, lamp(), [])).toBe(1)
    const unpacked = data.scene.children[0]
    expect(unpacked.instance).toBeUndefined()
    expect(unpacked.variables[TEMPLATE_ID_VAR]).toBeUndefined()
    expect(brightnessOf(unpacked.children[0])).toBe(7)
    expect(data.scene.children[1].instance.template).toBe('tpl-other')
  })
})

describe('a bundle of scenes keeping copies as links', () => {
  it('is format 3, which a Cleo that reads only whole copies refuses', async () => {
    const bundle: any = {
      manifest: { formatVersion: 2, kind: 'project', createdAt: 0, sceneMetas: [{ id: 's1', name: 'Main' }] },
      scenes: { s1: storedScene() }, vfs: { entries: [] },
      libraries: { materials: [], terrainMaterials: [], templates: [lamp()], models: [] },
      textures: [],
    }
    const manifest = (entries: any[]) => JSON.parse(entries.find(e => e.path === 'manifest.json').data)
    expect(manifest(await bundleEntries(structuredClone(bundle))).formatVersion).toBe(3)
    expandStoredScene(bundle.scenes.s1, { templates: [lamp()], materials: [] })
    expect(manifest(await bundleEntries(bundle)).formatVersion).toBe(2)
  })
})
