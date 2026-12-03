import { describe, it, expect } from 'vitest'
import { Scene } from 'cleo'
import {
  alignCopyIds, applyCopyPatch, captureCopy, compactSceneJson, copyBaseJson, expandCopy, expandSceneJson, hasCopyStubs,
  isCopyStub, isEmptyPatch, sameCopy, sameValue, stubOf, STALE_PATCH_VAR, type CopySource,
} from '../src/utils/templateInstances'
import { CopyBases, normalizeCopy } from '../src/utils/templateBase'
import { derivedNodeId, cloneJson } from '../src/utils/templateVariants'
import { instantiateTemplate } from '../src/utils/templates'
import { buildGameData } from '../src/features/publish/buildGameData'

// A placed copy stored as its link: the copy's own id, name and placement, and one diff against its template. These
// pin the pure half: what a diff holds, that laying it over the template gives the copy back, and what is never
// counted as a change.

const tpl = (): CopySource => ({
  id: 'tpl-lamp',
  nodeJson: {
    id: 't-root', name: 'Lamp', type: 'node', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
    variables: { __scriptId: { type: 'string', value: 'scr-lamp' } }, scriptVars: { glow: 1 },
    children: [
      { id: 't-pole', name: 'Pole', type: 'node', position: [0, 1, 0], children: [
        { id: 't-bulb', name: 'Bulb', type: 'light', intensity: 2, color: [1, 1, 1], children: [] },
      ] },
      { id: 't-rig', name: 'Rig', type: 'cameraRig', followId: 't-bulb', position: [0, 0, 0], cameraNodeId: 't-cam', children: [
        { id: 't-cam', name: 'Cam', type: 'camera', position: [0, 0, -5], children: [] },
      ] },
    ],
  },
  scripts: { 't-root': 'class source' },
})

/** A copy of `tpl()` as `copyBaseJson` builds it for root `id`, placed and named. */
function placed(id = 'copy-1') {
  const json = copyBaseJson(tpl(), id)
  json.name = 'Porch Lamp'
  json.position = [5, 0, 2]
  json.variables.__overrides = { type: 'string', value: '{"":{"name":"Porch Lamp"}}', access: 'private' }
  return json
}

const pole = (copy: any) => copy.children[0]
const bulb = (copy: any) => copy.children[0].children[0]

describe('a copy against its base', () => {
  it('an untouched copy changes nothing, whatever its name and placement', () => {
    const copy = placed()
    const patch = captureCopy(copy, copyBaseJson(tpl(), 'copy-1'))
    expect(isEmptyPatch(patch)).toBe(true)
  })

  it('records only what the copy changed, at the node\'s path, and gives it back', () => {
    const copy = placed()
    bulb(copy).intensity = 7
    bulb(copy).color = [1, 0.5, 0]
    const base = copyBaseJson(tpl(), 'copy-1')
    const patch = captureCopy(copy, base)
    expect(patch.nodes).toEqual({ 'Pole/Bulb': { merge: { intensity: 7, color: [1, 0.5, 0] } } })
    applyCopyPatch(base, patch)
    expect(sameCopy(base, copy)).toBe(true)
  })

  it('keeps an added child whole, ids and all, in its place among the template\'s', () => {
    const copy = placed()
    const shade = { id: 'my-shade', name: 'Shade', type: 'node', children: [{ id: 'my-tassel', name: 'Tassel', type: 'node', children: [] }] }
    pole(copy).children.unshift(shade)
    const base = copyBaseJson(tpl(), 'copy-1')
    const patch = captureCopy(copy, base)
    expect(patch.added).toEqual([{ parent: 'Pole', index: 0, node: shade }])
    applyCopyPatch(base, patch)
    expect(pole(base).children.map((c: any) => c.id)).toEqual(['my-shade', derivedNodeId('copy-1', 'Pole/Bulb')])
    expect(sameCopy(base, copy)).toBe(true)
  })

  it('pairs a template node by id even when an added namesake comes before it', () => {
    const copy = placed()
    pole(copy).children.unshift({ id: 'my-bulb', name: 'Bulb', type: 'light', intensity: 9, children: [] })
    const patch = captureCopy(copy, copyBaseJson(tpl(), 'copy-1'))
    // The template's Bulb is unchanged; the new one is an addition, not a change to it.
    expect(patch.nodes).toEqual({})
    expect(patch.added.map(a => a.node.id)).toEqual(['my-bulb'])
  })

  it('a copy built before ids were derived takes its base\'s ids; then nothing differs', () => {
    const copy = placed()
    pole(copy).id = 'random-pole'
    bulb(copy).id = 'random-bulb'
    copy.children[1].followId = 'random-bulb'
    const base = copyBaseJson(tpl(), 'copy-1')
    const remap = alignCopyIds(copy, base)
    expect(remap).toEqual(new Map([['random-pole', derivedNodeId('copy-1', 'Pole')], ['random-bulb', derivedNodeId('copy-1', 'Pole/Bulb')]]))
  })

  it('never counts what the engine drives: a rig\'s pose, its camera\'s, a socket follower\'s', () => {
    const copy = placed()
    copy.children[1].position = [3, 2, 1]
    copy.children[1].rotation = [11.999999, 0, 0]
    copy.children[1].children[0].position = [0, 1, -4]
    bulb(copy).socketAttachment = { target: 'parent', socket: 'hand' }
    bulb(copy).position = [9, 9, 9]
    const base = copyBaseJson(tpl(), 'copy-1')
    bulb(base).socketAttachment = { target: 'parent', socket: 'hand' }
    expect(isEmptyPatch(captureCopy(copy, base))).toBe(true)
  })

  it('reads float32 drift and typed arrays as the same values', () => {
    expect(sameValue(12, 11.999999046325684)).toBe(true)
    expect(sameValue(new Float32Array([0.1, 0.2]), [0.1, 0.2])).toBe(true)
    expect(sameValue({ a: 1, b: undefined }, { a: 1 })).toBe(true)
    expect(sameValue(1, 1.001)).toBe(false)
  })

  it('does not count a shared script\'s cached source or an empty scriptVars', () => {
    const copy = placed()
    delete copy.script
    pole(copy).scriptVars = {}
    const base = copyBaseJson(tpl(), 'copy-1')
    expect(base.script).toBe('class source')
    expect(isEmptyPatch(captureCopy(copy, base))).toBe(true)
  })

  it('keeps the asset transform a model inside it was rebuilt from (the next model edit applies against it)', () => {
    const copy = placed()
    const trs = { type: 'string', value: '[1,2,3]' }
    pole(copy).variables = { __modelBaseTRS: trs }
    expect(captureCopy(copy, copyBaseJson(tpl(), 'copy-1')).nodes).toEqual({ Pole: { merge: { variables: { __modelBaseTRS: trs } } } })
  })
})

describe('the stub', () => {
  it('keeps the placement and the link, and the diff; expanding it gives the copy back', () => {
    const copy = placed()
    copy.scriptVars = { glow: 3 }
    bulb(copy).intensity = 4
    const stub = stubOf(copy, captureCopy(copy, copyBaseJson(tpl(), 'copy-1')))
    expect(isCopyStub(stub)).toBe(true)
    expect(stub).toMatchObject({ id: 'copy-1', name: 'Porch Lamp', type: 'node', position: [5, 0, 2] })
    // The old override record is not kept: the copy's own values are in its diff.
    expect(Object.keys(stub.variables ?? {}).sort()).toEqual(['__templateId'])
    expect(stub.instance.template).toBe('tpl-lamp')
    expect(stub.instance.patch.nodes).toEqual({ '': { merge: { scriptVars: { glow: 3 } } }, 'Pole/Bulb': { merge: { intensity: 4 } } })
    const back = expandCopy(stub, tpl())
    expect(sameCopy(back, copy)).toBe(true)
    expect(back.name).toBe('Porch Lamp')
    expect(back.position).toEqual([5, 0, 2])
    expect(back.variables.__overrides).toBeUndefined()
  })

  it('a patch for a node the template dropped waits on the copy, and comes back in the next diff', () => {
    const copy = placed()
    bulb(copy).intensity = 4
    const stub = stubOf(copy, captureCopy(copy, copyBaseJson(tpl(), 'copy-1')))
    const dropped = tpl()
    dropped.nodeJson.children[0].children = []                 // the template no longer has Pole/Bulb
    const back = expandCopy(stub, dropped)
    expect(JSON.parse(back.variables[STALE_PATCH_VAR].value)).toEqual({ nodes: { 'Pole/Bulb': { merge: { intensity: 4 } } } })
    const again = captureCopy(back, copyBaseJson(dropped, 'copy-1'))
    expect(again.nodes['Pole/Bulb']).toEqual({ merge: { intensity: 4 } })
    // And when the template has the node again, the copy's value is back on it.
    const restored = expandCopy(stubOf(back, again), tpl())
    expect(bulb(restored).intensity).toBe(4)
  })
})

describe('a scene stored with stubs', () => {
  const sceneOf = (...children: any[]) => ({ id: 'root', name: 'root', type: 'node', children })

  it('compacts every copy, re-ids an older copy and what points into it, and expands back', async () => {
    const legacy = placed('copy-2')
    bulb(legacy).id = 'random-bulb'
    bulb(legacy).intensity = 5
    const watcher = { id: 'w', name: 'Watcher', type: 'cameraRig', followId: 'random-bulb', children: [] }
    const scene = sceneOf(placed('copy-1'), legacy, watcher)
    const result = await compactSceneJson(scene, async copy => copyBaseJson(tpl(), copy.id))
    expect(result).toEqual({ stubs: 2, inline: [] })
    expect(scene.children.every((c: any, i: number) => i === 2 || isCopyStub(c))).toBe(true)
    expect(watcher.followId).toBe(derivedNodeId('copy-2', 'Pole/Bulb'))

    expect(hasCopyStubs(scene)).toBe(true)
    expect(expandSceneJson(scene, id => id === 'tpl-lamp' ? tpl() : undefined)).toEqual({ expanded: 2, ids: ['copy-1', 'copy-2'], missing: [] })
    expect(bulb(scene.children[1]).id).toBe(watcher.followId)
    expect(bulb(scene.children[1]).intensity).toBe(5)
    expect(hasCopyStubs(scene)).toBe(false)
  })

  it('leaves a copy whole when it has no base, or when its stub would not be smaller', async () => {
    const big = placed('copy-3')
    for (const c of [...pole(big).children]) c.intensity = 99
    pole(big).children.push(...Array.from({ length: 30 }, (_, i) => ({ id: `extra-${i}`, name: `Extra ${i}`, type: 'node', children: [] })))
    const scene = sceneOf(placed('copy-1'), big)
    const result = await compactSceneJson(scene, async copy => copy.id === 'copy-1' ? null : copyBaseJson(tpl(), copy.id))
    expect(result.stubs).toBe(0)
    expect(result.inline.map(i => i.reason).sort()).toEqual(['no-base', 'not-smaller'])
  })

  it('a stub whose template is gone stays a stub: nothing it stores is lost', () => {
    const scene = sceneOf(stubOf(placed(), captureCopy(placed(), copyBaseJson(tpl(), 'copy-1'))))
    const before = cloneJson(scene)
    expect(expandSceneJson(scene, () => undefined)).toEqual({ expanded: 0, ids: [], missing: [{ id: 'copy-1', name: 'Porch Lamp', template: 'tpl-lamp' }] })
    expect(scene).toEqual(before)
  })
})

describe('bases built by the engine', () => {
  const template = () => ({
    id: 'tpl-crate', name: 'Crate', textureIds: [],
    nodeJson: {
      id: 'c-root', name: 'Crate', type: 'node', children: [
        { id: 'c-lid', name: 'Lid', type: 'node', position: [0, 1, 0], children: [] },
        { id: 'c-rig', name: 'Rig', type: 'cameraRig', followId: 'c-lid', children: [] },
      ],
    },
    scripts: {},
  }) as any
  const libs = (t: any) => ({ materials: [], models: [], templates: [t], terrainMaterials: [], scripts: [], tilesets: [], aiBrains: [] }) as any

  it('a fresh placement, saved as a scene saves it, is exactly its base', async () => {
    const t = template()
    const scene = new Scene()
    try {
      const maps = { scripts: new Map<string, string>() }
      const id = instantiateTemplate(t, scene.root, maps, [], { rootId: 'copy-9' })
      const saved = await buildGameData({ scene, scripts: maps.scripts, useCache: true })
      const copy = saved.scene.children.find((c: any) => c.id === id)
      const base = await new CopyBases({ libs: libs(t) }).baseFor(copy)
      expect(base.id).toBe('copy-9')
      expect(isEmptyPatch(captureCopy(copy, base))).toBe(true)
      // And the stub, expanded and saved again, is the same copy.
      const stub = stubOf(copy, captureCopy(copy, base))
      const again = await normalizeCopy(expandCopy(stub, t), { libs: libs(t) })
      expect(sameCopy(again, copy)).toBe(true)
    } finally { scene.dispose() }
  })

  it('a base is the same however many times it is built', async () => {
    const t = template()
    const copy = copyBaseJson(t, 'copy-1')
    const a = await new CopyBases({ libs: libs(t) }).baseFor(copy)
    const b = await new CopyBases({ libs: libs(t) }).baseFor(copy)
    expect(a).toEqual(b)
    expect(await normalizeCopy(a, { libs: libs(t) })).toEqual(a)
  })
})
