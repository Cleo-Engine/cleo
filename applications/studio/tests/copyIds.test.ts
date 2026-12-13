import { describe, it, expect } from 'vitest'
import { CameraRigNode, Node, Scene } from 'cleo'
import { assignCopyIds, assignFreshIds, isCopyRootJson, isModelRootJson } from '../src/utils/copyIds'
import { derivedNodeId } from '../src/utils/templateVariants'
import { regenerateIds } from '../src/utils/nodeSubtree'
import { instantiateTemplate, TEMPLATE_ID_VAR, type Template } from '../src/utils/templates'
import { reinstantiate, resyncScene } from '../src/utils/sceneResync'
import { MODEL_ID_VAR, type ModelAsset } from '../src/utils/models'
import { assetHashKey, hashAsset, ASSET_HASH_VERSION } from '../src/utils/assetHash'

// A copy's root keeps its id through every rebuild, and every node inside it is named by where it is. Before, each
// rebuild minted random ids for the whole copy: undo steps, the selection and references from elsewhere had to be
// patched afterwards, and whatever the patching did not know about was lost.

const maps = () => ({ scripts: new Map<string, string>() })
const link = (id: string) => ({ [TEMPLATE_ID_VAR]: { type: 'string', value: id } })

function lamp(): Template {
  return {
    id: 'tpl-lamp', name: 'Lamp',
    nodeJson: {
      id: 'l-root', name: 'Lamp', type: 'node',
      children: [
        { id: 'l-pole', name: 'Pole', type: 'node', children: [
          { id: 'l-bulb', name: 'Bulb', type: 'node', children: [] },
          { id: 'l-bulb2', name: 'Bulb', type: 'node', children: [] },
        ] },
        { id: 'l-rig', name: 'Rig', type: 'cameraRig', followId: 'l-bulb', children: [] },
      ],
    },
    scripts: { 'l-bulb': 'bulb script' },
  } as any
}

describe('the ids of a copy', () => {
  it('names every node below the root by its path, and keeps the root\'s', () => {
    const json = lamp().nodeJson
    const map = new Map<string, string>()
    assignCopyIds(json, 'copy-1', map)
    expect(json.id).toBe('copy-1')
    expect(json.children[0].id).toBe(derivedNodeId('copy-1', 'Pole'))
    expect(json.children[0].children[1].id).toBe(derivedNodeId('copy-1', 'Pole/Bulb#1'))
    expect(map.get('l-bulb')).toBe(derivedNodeId('copy-1', 'Pole/Bulb'))
    expect(json.children[0].children[0].__sourceId).toBe('l-bulb')
  })

  it('lets a copy nested inside own the ids below it', () => {
    const json: any = { id: 'a', name: 'Outer', type: 'node', children: [
      { id: 'b', name: 'Inner', type: 'node', variables: link('tpl-inner'), children: [
        { id: 'c', name: 'Leaf', type: 'node', children: [] },
      ] },
    ] }
    assignCopyIds(json, 'outer', new Map())
    const inner = json.children[0]
    expect(inner.id).toBe(derivedNodeId('outer', 'Inner'))
    expect(inner.children[0].id).toBe(derivedNodeId(inner.id, 'Leaf'))
  })

  it('names a subtree rebuilt inside a copy below that copy, at its place in it', () => {
    const json: any = { id: 'm', name: 'Hero', type: 'node', children: [{ id: 'h', name: 'Hips', type: 'node', children: [] }] }
    assignCopyIds(json, 'kept-model-id', new Map(), 'player-copy', 'Body/Hero')
    expect(json.id).toBe('kept-model-id')
    expect(json.children[0].id).toBe(derivedNodeId('player-copy', 'Body/Hero/Hips'))
  })

  it('a duplicate gives each copy a fresh root, and the ids its rebuild will give back', () => {
    const scene: any = { id: 's', name: 'root', type: 'node', children: [
      { id: 'p', name: 'Plain', type: 'node', children: [{ id: 'q', name: 'Child', type: 'node', children: [] }] },
      { id: 'c', name: 'Lamp', type: 'node', variables: link('tpl-lamp'), children: [{ id: 'cp', name: 'Pole', type: 'node', children: [] }] },
      { id: 'm', name: 'Rock', type: 'node', variables: { [MODEL_ID_VAR]: { type: 'string', value: 'rock' } }, children: [{ id: 'mm', name: 'Mesh', type: 'node', children: [] }] },
    ] }
    let n = 0
    assignFreshIds(scene, new Map(), () => `fresh-${n++}`)
    const [plain, copy, model] = scene.children
    expect(plain.id).toMatch(/^fresh-/)
    expect(plain.children[0].id).toMatch(/^fresh-/)
    expect(copy.id).toMatch(/^fresh-/)
    expect(copy.children[0].id).toBe(derivedNodeId(copy.id, 'Pole'))
    expect(model.children[0].id).toBe(derivedNodeId(model.id, 'Mesh'))
  })

  it('regenerateIds re-points references after renumbering', () => {
    const json: any = { id: 'r', name: 'R', type: 'node', variables: link('t'), children: [
      { id: 'x', name: 'X', type: 'node', children: [] },
      { id: 'rig', name: 'Rig', type: 'cameraRig', followId: 'x', children: [] },
    ] }
    regenerateIds(json, new Map())
    expect(json.children[1].followId).toBe(json.children[0].id)
    expect(json.children[0].id).toBe(derivedNodeId(json.id, 'X'))
  })

  it('reads the link variables as copyIds spells them', () => {
    expect(isCopyRootJson({ variables: link('t') })).toBe(true)
    expect(isModelRootJson({ variables: { [MODEL_ID_VAR]: { type: 'string', value: 'm' } } })).toBe(true)
    expect(isCopyRootJson({ variables: {} })).toBe(false)
  })
})

describe('a rebuilt copy keeps its ids', () => {
  it('the same template placed with the same root id builds the same ids, and the scripts follow them', () => {
    const scene = new Scene()
    try {
      const m = maps()
      instantiateTemplate(lamp(), scene.root, m, undefined, { rootId: 'copy-1' })
      const bulb = derivedNodeId('copy-1', 'Pole/Bulb')
      expect(scene.getNodeById(bulb)?.name).toBe('Bulb')
      expect(m.scripts.get(bulb)).toBe('bulb script')
      expect((scene.getNodeById(derivedNodeId('copy-1', 'Rig')) as CameraRigNode).followId).toBe(bulb)
    } finally { scene.dispose() }
  })

  it('a template edit rebuilds the copy onto the same ids: what pointed into it still does, without patching', () => {
    const scene = new Scene()
    try {
      const m = maps()
      const rootId = instantiateTemplate(lamp(), scene.root, m)
      const copy = scene.getNodeById(rootId)!
      const pole = copy.children.find(c => c.name === 'Pole')!
      const bulbId = pole.children[0].id
      // Something OUTSIDE the copy follows a node inside it.
      const watcher = new CameraRigNode('watcher')
      watcher.followId = bulbId
      scene.addNode(watcher)

      const edited = lamp()
      edited.nodeJson.children.push({ id: 'l-new', name: 'Shade', type: 'node', children: [] })
      const rebuilt = reinstantiate(scene, copy, m, (parent, id) => instantiateTemplate(edited, parent, m, undefined, { rootId: id }))!
      expect(rebuilt.id).toBe(rootId)
      expect(rebuilt).not.toBe(copy)
      expect(scene.getNodeById(bulbId)?.name).toBe('Bulb')
      expect(scene.getNodeById(watcher.followId!)).toBe(scene.getNodeById(bulbId))
      expect(rebuilt.children.find(c => c.name === 'Shade')!.id).toBe(derivedNodeId(rootId, 'Shade'))
    } finally { scene.dispose() }
  })

  it('a model rebuilt inside a copy takes the ids a fresh copy would give it', () => {
    const model = {
      id: 'model-hero', name: 'Hero',
      nodeJson: { id: 'm-root', name: 'Hero', type: 'node', children: [{ id: 'm-hips', name: 'Hips', type: 'node', children: [] }] },
    } as unknown as ModelAsset
    const template: Template = {
      id: 'tpl-player', name: 'Player',
      nodeJson: {
        id: 'p-root', name: 'Player', type: 'node',
        children: [{
          id: 'p-model', name: 'Hero', type: 'node',
          variables: { [MODEL_ID_VAR]: { type: 'string', value: model.id } },
          children: [{ id: 'p-hips', name: 'Hips', type: 'node', children: [] }],
        }],
      },
      scripts: {},
    } as any
    const scene = new Scene()
    try {
      const m = maps()
      const rootId = instantiateTemplate(template, scene.root, m)
      const heroId = derivedNodeId(rootId, 'Hero')
      const hipsId = derivedNodeId(rootId, 'Hero/Hips')
      const before = scene.getNodeById(heroId)
      expect(scene.getNodeById(hipsId)).toBeDefined()
      const libs = { materials: [], models: [model], templates: [template], terrainMaterials: [], scripts: [], tilesets: [], aiBrains: [] } as any
      // The template is current; the model reads as changed, so the model inside the copy is rebuilt from it.
      resyncScene(scene, m, libs, { [assetHashKey('template', template.id)]: hashAsset(template) }, ASSET_HASH_VERSION)
      const hero = scene.getNodeById(heroId) as Node
      expect(hero?.getVariable(MODEL_ID_VAR)).toBe(model.id)
      expect(hero).not.toBe(before) // really rebuilt, from the model asset
      expect(hero.children[0].id).toBe(hipsId)
    } finally { scene.dispose() }
  })
})
