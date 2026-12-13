import { describe, it, expect, afterEach } from 'vitest'
import { Node, Scene } from 'cleo'
import { instantiateTemplate, type Template } from '../src/utils/templates'
import { rebuildCopies } from '../src/utils/copyCapture'
import { changeCount, disposeCopyReferences, isNameChanged, isPropChanged, revertName, revertProp } from '../src/utils/copyReference'
import { derivedNodeId } from '../src/utils/templateVariants'

// A placed copy keeps no record of what it changes: a template save takes each open copy down to its link against the
// template it was built from and rebuilds it from the new one, and the inspector tells (and reverts) the copy's own
// values by comparing with the template placed fresh.

function lamp(over: { brightness?: number; shade?: number; cord?: boolean } = {}): Template {
  const children: any[] = [
    { id: 't-bulb', name: 'Bulb', type: 'node', position: [0, 1, 0], variables: { brightness: { type: 'number', value: over.brightness ?? 2 } }, children: [] },
    { id: 't-shade', name: 'Shade', type: 'node', variables: { color: { type: 'number', value: over.shade ?? 1 } }, children: [] },
  ]
  if (over.cord) children.push({ id: 't-cord', name: 'Cord', type: 'node', children: [] })
  return { id: 'tpl-lamp', name: 'Lamp', textureIds: [], nodeJson: { id: 't-root', name: 'Lamp', type: 'node', children }, scripts: {} } as any
}

const libs = (t: Template) => ({ materials: [], models: [], templates: [t], terrainMaterials: [], scripts: [], tilesets: [], aiBrains: [] }) as any

function placed(t: Template) {
  const scene = new Scene()
  const scripts = new Map<string, string>()
  const id = instantiateTemplate(t, scene.root, { scripts }, [], { rootId: 'copy-1' })
  return { scene, scripts, copy: scene.getNodeById(id)! }
}
const child = (copy: Node, name: string) => copy.children.find(c => c.name === name)!

afterEach(() => disposeCopyReferences())

describe('a template save rebuilds each open copy from its link', () => {
  it('keeps what the copy changed and added, and takes what the template changed', async () => {
    const v1 = lamp()
    const { scene, scripts, copy } = placed(v1)
    try {
      const bulbId = child(copy, 'Bulb').id
      child(copy, 'Bulb').setVariable('brightness', 7, 'number')
      const sticker = new Node('Sticker', 'node', 'my-sticker')
      child(copy, 'Bulb').addChild(sticker)
      copy.name = 'Porch Lamp'

      const v2 = lamp({ brightness: 3, shade: 5, cord: true })
      const [rebuilt] = await rebuildCopies([{ scene, inst: copy }], v2, v1, { libs: libs(v2), scripts })
      expect(rebuilt).not.toBe(copy)
      expect(rebuilt.id).toBe('copy-1')
      expect(rebuilt.name).toBe('Porch Lamp')
      const bulb = child(rebuilt, 'Bulb')
      expect(bulb.id).toBe(bulbId)
      expect(bulb.getVariable('brightness')).toBe(7)                // the copy's own
      expect(child(rebuilt, 'Shade').getVariable('color')).toBe(5)   // the template's edit reached it
      expect(child(rebuilt, 'Cord').id).toBe(derivedNodeId('copy-1', 'Cord'))
      expect(bulb.children.map(c => c.id)).toEqual(['my-sticker'])
    } finally { scene.dispose() }
  })

  it('without the template it was built from, rebuilds the copy from the new template alone', async () => {
    const { scene, scripts, copy } = placed(lamp())
    try {
      child(copy, 'Bulb').setVariable('brightness', 7, 'number')
      const v2 = lamp({ brightness: 3 })
      const [rebuilt] = await rebuildCopies([{ scene, inst: copy }], v2, undefined, { libs: libs(v2), scripts })
      expect(child(rebuilt, 'Bulb').getVariable('brightness')).toBe(3)
    } finally { scene.dispose() }
  })

  it('does not replay an old override record over what the copy holds now', async () => {
    const v1 = lamp()
    const { scene, scripts, copy } = placed(v1)
    try {
      copy.setVariable('__overrides', JSON.stringify({ '': { name: 'Old Name' } }), 'string', 'private')
      copy.name = 'New Name'
      const v2 = lamp({ shade: 5 })
      const [rebuilt] = await rebuildCopies([{ scene, inst: copy }], v2, v1, { libs: libs(v2), scripts })
      expect(rebuilt.name).toBe('New Name')
      expect(rebuilt.getVariable('__overrides')).toBeUndefined()
    } finally { scene.dispose() }
  })
})

describe('what the inspector shows as a copy\'s own', () => {
  it('a name, a property and an added node differ from the template placed fresh, and revert to it', () => {
    const t = lamp()
    const { scene, copy } = placed(t)
    try {
      const l = libs(t)
      expect(changeCount(copy, l)).toBe(0)
      copy.name = 'Porch Lamp'
      child(copy, 'Bulb').setPosition([0, 2, 0])
      child(copy, 'Shade').addChild(new Node('Sticker'))
      expect(isNameChanged(copy, l)).toBe(true)
      expect(isPropChanged(child(copy, 'Bulb'), 'position', l)).toBe(true)
      expect(isPropChanged(child(copy, 'Shade'), 'position', l)).toBe(false)
      expect(changeCount(copy, l)).toBe(3)   // the root's name, the bulb's position, the sticker

      revertName(copy, l)
      revertProp(child(copy, 'Bulb'), 'position', l)
      expect(copy.name).toBe('Lamp')
      expect(Array.from(child(copy, 'Bulb').position)).toEqual([0, 1, 0])
      expect(changeCount(copy, l)).toBe(1)   // the sticker
    } finally { scene.dispose() }
  })
})
