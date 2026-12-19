import { describe, it, expect } from 'vitest'
import { Node, Scene } from 'cleo'
import { instantiateTemplate, type Template } from '../src/utils/templates'
import {
  addChildRefusal, copyAround, copyIdsDerived, copyLockApplies, hasEditableChildren, isLockedInCopy, isTemplateNode, lockedCopiesAround, pickTarget,
  restructureRefusal, setEditableChildren, EDITABLE_CHILDREN_VAR,
} from '../src/utils/copyEditing'
import { buildGameData } from '../src/features/publish/buildGameData'
import { compactSceneJson, expandSceneJson, isCopyStub } from '../src/utils/templateInstances'
import { CopyBases } from '../src/utils/templateBase'
import { parseCopy } from '../src/utils/copyCapture'

// Editable Children: a copy whose insides can be edited in the scene. Its template's nodes keep their names and places,
// what it adds is its own, and all of it is kept in the copy's link.

const lamp = (): Template => ({
  id: 'tpl-lamp', name: 'Lamp', textureIds: [], scripts: {},
  nodeJson: {
    id: 't-root', name: 'Lamp', type: 'node', children: [
      { id: 't-pole', name: 'Pole', type: 'node', position: [0, 1, 0], children: [
        { id: 't-bulb', name: 'Bulb', type: 'node', variables: { brightness: { type: 'number', value: 2 } }, children: [] },
      ] },
    ],
  },
} as any)
const libs = (t: Template) => ({ materials: [], models: [], templates: [t], terrainMaterials: [], scripts: [], tilesets: [], aiBrains: [] }) as any

function placed() {
  const scene = new Scene()
  const scripts = new Map<string, string>()
  const copy = scene.getNodeById(instantiateTemplate(lamp(), scene.root, { scripts }, [], { rootId: 'copy-1' }))!
  const pole = copy.children[0]
  const bulb = pole.children[0]
  return { scene, scripts, copy, pole, bulb }
}

describe('which editor modes the copy lock applies in', () => {
  // UI mode edits the scene's own UI nodes, most of which sit inside a placed Player copy in the examples: without
  // the lock there, a drag or a field change became a silent per-copy override. A template tab must stay unlocked,
  // because its root carries the copy marker and every node would read as locked.
  it('applies in Scene and UI mode, never in a template tab or another mode', () => {
    expect(copyLockApplies('scene', false)).toBe(true)
    expect(copyLockApplies('ui', false)).toBe(true)
    // A template tab, in its Scene mode ('template') and in its UI mode alike.
    expect(copyLockApplies('template', true)).toBe(false)
    expect(copyLockApplies('ui', true)).toBe(false)
    for (const mode of ['landscape', 'tilemap', 'material', 'options']) expect(copyLockApplies(mode, false)).toBe(false)
  })
})

describe('what a copy allows', () => {
  it('locks its insides by default: properties, structure, and a click selects the copy', () => {
    const { scene, copy, pole, bulb } = placed()
    try {
      expect(hasEditableChildren(copy)).toBe(false)
      expect(copyAround(bulb)).toBe(copy)
      expect(copyAround(copy)).toBeNull()
      expect(isLockedInCopy(bulb)).toBe(true)
      expect(isLockedInCopy(copy)).toBe(true)
      expect(addChildRefusal(pole)).toMatch(/Editable Children/)
      expect(restructureRefusal(bulb)).toMatch(/change it in the template/)
      expect(restructureRefusal(copy)).toBeNull()               // the copy itself is a placement
      expect(pickTarget(bulb)).toBe(copy)
    } finally { scene.dispose() }
  })

  it('with Editable Children on: everything inside is editable and takes children, the template\'s nodes keep their places', () => {
    const { scene, copy, pole, bulb } = placed()
    try {
      setEditableChildren(copy, true)
      expect(copy.getVariable(EDITABLE_CHILDREN_VAR)).toBe(true)
      expect(isLockedInCopy(bulb)).toBe(false)
      expect(addChildRefusal(pole)).toBeNull()
      expect(isTemplateNode(bulb)).toBe(true)
      expect(restructureRefusal(bulb)).toMatch(/From the template/)
      expect(pickTarget(bulb)).toBe(bulb)

      const added = new Node('Sticker')
      pole.addChild(added)
      expect(isTemplateNode(added)).toBe(false)
      expect(restructureRefusal(added)).toBeNull()

      setEditableChildren(copy, false)
      expect(copy.variables.has(EDITABLE_CHILDREN_VAR)).toBe(false)
      expect(isLockedInCopy(bulb)).toBe(true)
    } finally { scene.dispose() }
  })

  it('lets a second click into a selected copy select its part, and keeps it there', () => {
    const { scene, copy, pole, bulb } = placed()
    try {
      // Nothing selected, or something else: the copy.
      expect(pickTarget(bulb, null)).toBe(copy)
      expect(pickTarget(bulb, scene.root)).toBe(copy)
      // The copy selected: the part under the pointer.
      expect(pickTarget(bulb, copy)).toBe(bulb)
      // A part selected: another part of the same copy, directly.
      expect(pickTarget(pole, bulb)).toBe(pole)
      // Another copy's part selected: this copy, as a first click.
      const { scene: other, bulb: elsewhere } = placed()
      try { expect(pickTarget(bulb, elsewhere)).toBe(copy) } finally { other.dispose() }
    } finally { scene.dispose() }
  })

  it('opens the locked copies a selected part is inside of, and not a selected copy itself', () => {
    const { scene, copy, pole, bulb } = placed()
    try {
      expect(lockedCopiesAround(bulb)).toEqual([copy])
      expect(lockedCopiesAround(pole)).toEqual([copy])
      expect(lockedCopiesAround(copy)).toEqual([])
      expect(lockedCopiesAround(null)).toEqual([])
      // A copy whose children are editable shows them anyway: nothing to open.
      setEditableChildren(copy, true)
      expect(lockedCopiesAround(bulb)).toEqual([])
    } finally { scene.dispose() }
  })

  it('tells a copy built before ids were derived', () => {
    const { scene, copy, pole } = placed()
    try {
      expect(copyIdsDerived(copy)).toBe(true)
      ;(pole as any)._id = 'random-old-id'
      expect(copyIdsDerived(copy)).toBe(false)
    } finally { scene.dispose() }
  })
})

describe('an edited copy, saved and read back', () => {
  it('keeps the inner change, the added node (on its id) and the switch itself', async () => {
    const { scene, scripts, copy, pole, bulb } = placed()
    try {
      setEditableChildren(copy, true)
      bulb.setVariable('brightness', 9, 'number')
      pole.setPosition([0, 3, 0])
      pole.addChild(new Node('Sticker', 'node', 'my-sticker'))

      const saved = await buildGameData({ scene, scripts, useCache: true })
      const result = await compactSceneJson(saved.scene, new CopyBases({ libs: libs(lamp()) }).baseFor)
      expect(result.stubs).toBe(1)
      const stub = saved.scene.children.find(isCopyStub)
      expect(stub.variables[EDITABLE_CHILDREN_VAR].value).toBe(true)

      expandSceneJson(saved.scene, () => lamp())
      const again = new Scene()
      try {
        parseCopy(again.root, saved.scene.children.find((c: any) => c.id === 'copy-1'), { scripts: new Map() })
        const copy2 = again.getNodeById('copy-1')!
        expect(hasEditableChildren(copy2)).toBe(true)
        expect(again.getNodeById(bulb.id)!.getVariable('brightness')).toBe(9)
        expect(Array.from(again.getNodeById(pole.id)!.position)).toEqual([0, 3, 0])
        expect(again.getNodeById('my-sticker')!.parent!.id).toBe(pole.id)
      } finally { again.dispose() }
    } finally { scene.dispose() }
  })
})
