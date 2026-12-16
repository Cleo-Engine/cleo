import { describe, it, expect } from 'vitest'
import { DirectionalLight, LightNode, Node, Scene, SoundNode, Choice, Vec3, Color } from 'cleo'
import { ICON_CATEGORY_HEX } from '@cleo/app-kit/ui/iconCategories'
import { buildTemplateFromNode, instantiateTemplate, TEMPLATE_ID_VAR, type Template } from '../src/utils/templates'
import { setExposed } from '../src/utils/exposedProperties'
import { EDITABLE_CHILDREN_VAR } from '../src/utils/copyEditing'
import {
  MAX_EXPOSED_ROWS, exposedValueText, hoverCardOf, placeHoverCard, typeWords, type HoverCardContext, type ValueNames,
} from '../src/features/viewport/hoverCardContent'
import { parseEditorPrefs, DEFAULT_EDITOR_PREFS } from '../src/features/options/editorPrefs'

/**
 * The scene and template viewport's hover card: what it says about the node under a resting pointer (its name and
 * type, the template a copy is of, its script, its parent and children), where it opens, and its Options switch.
 */

const NAMES: ValueNames = {
  asset: (kind, id) => (kind === 'material' && id === 'm1' ? 'Brick' : null),
  layers: (value, mask) => (mask ? `mask ${value}` : `layer ${value}`),
}

function ctx(over: Partial<HoverCardContext> = {}): HoverCardContext {
  return {
    top: null,
    templateOf: () => null,
    changedCount: () => 0,
    scriptOf: () => null,
    names: NAMES,
    ...over,
  }
}

const maps = () => ({ scripts: new Map<string, string>() })

describe('the hover card of a node', () => {
  it('names a plain node by what it does, and leaves out the parent when it is the top of the tree', () => {
    const scene = new Scene()
    const group = new Node('Props')
    const crate = new Node('Crate')
    scene.root.addChild(group)
    group.addChild(crate)
    // Studio's own children (an icon, a helper) are not counted.
    group.addChild(new Node('__editor__icon'))

    const top = hoverCardOf(group, ctx({ top: scene.root }))
    expect(top.name).toBe('Props')
    expect(top.type).toBe('Group')
    expect(top.parent).toBeUndefined()
    expect(top.children).toBe(1)

    const leaf = hoverCardOf(crate, ctx({ top: scene.root }))
    expect(leaf.type).toBe('Empty')
    expect(leaf.parent).toBe('Props')
    expect(leaf.children).toBe(0)
    expect(leaf.template).toBeUndefined()
    expect(leaf.script).toBeUndefined()
  })

  it('colours the type as its icon is coloured: by its category, a light by its own colour', () => {
    const hum = new SoundNode('Hum')
    expect(hoverCardOf(hum, ctx()).typeColor).toBe(ICON_CATEGORY_HEX.audio)
    expect(hoverCardOf(hum, ctx()).type).toBe('Sound')

    const sun = new LightNode('Sun', new DirectionalLight({ diffuse: [1, 0, 0] as any }), true)
    const card = hoverCardOf(sun, ctx())
    expect(card.type).toBe('Light')
    // The light's red, lifted a touch toward white as its glyph shows it.
    expect(card.typeColor).toBe('#ff2626')
  })

  it('spells out a type the catalogue does not name', () => {
    expect(typeWords('giVolume')).toBe('GI Volume')
    expect(typeWords('someNewThing')).toBe('Some New Thing')
  })

  it('shows the script only when the node has one', () => {
    const node = new Node('Door')
    expect(hoverCardOf(node, ctx()).script).toBeUndefined()
    expect(hoverCardOf(node, ctx({ scriptOf: n => (n === node ? 'DoorScript' : null) })).script).toBe('DoorScript')
  })
})

describe('the hover card of a placed template copy', () => {
  /** A Lamp: a root with a Hum sound under it, its volume and position exposed. */
  async function lamp(): Promise<{ scene: Scene; copy: Node; template: Template }> {
    const root = new Node('Lamp')
    const hum = new SoundNode('Hum', { volume: 0.5 })
    root.addChild(hum)
    setExposed(hum, 'volume', true)
    setExposed(hum, 'position', true)
    const template = { ...(await buildTemplateFromNode(root, maps())), id: 'tpl-lamp' }
    const scene = new Scene()
    const copy = scene.getNodeById(instantiateTemplate(template, scene.root, maps()))!
    return { scene, copy, template }
  }

  it('says what it is a copy of, what the copy changed and what its template exposes', async () => {
    const { scene, copy } = await lamp()
    const card = hoverCardOf(copy, ctx({
      top: scene.root,
      templateOf: id => (id === 'tpl-lamp' ? { name: 'Lamp', baseName: 'Light Fitting' } : null),
      changedCount: root => (root === copy ? 2 : 0),
    }))
    expect(card.template).toMatchObject({ id: 'tpl-lamp', name: 'Lamp', baseName: 'Light Fitting', changed: 2, editableChildren: false, moreExposed: 0 })
    // As the inspector shows them: the volume a gain in dB.
    expect(card.template!.exposed).toEqual([
      { label: 'Volume', text: '-6.0 dB' },
      { label: 'Position', text: '0, 0, 0' },
    ])
    expect(card.inside).toBeUndefined()
  })

  it('lists at most a handful of exposed rows and counts the rest', async () => {
    const root = new Node('Rack')
    for (let i = 0; i < MAX_EXPOSED_ROWS + 2; i++) {
      const hum = new SoundNode(`Hum${i}`, { volume: 1 })
      root.addChild(hum)
      setExposed(hum, 'volume', true)
    }
    const template = { ...(await buildTemplateFromNode(root, maps())), id: 'tpl-rack' }
    const scene = new Scene()
    const copy = scene.getNodeById(instantiateTemplate(template, scene.root, maps()))!
    const card = hoverCardOf(copy, ctx({ top: scene.root }))
    expect(card.template!.exposed).toHaveLength(MAX_EXPOSED_ROWS)
    expect(card.template!.moreExposed).toBe(2)
    // A template the project no longer has.
    expect(card.template!.name).toBe('a missing template')
  })

  it('tells a node inside a copy whose children are editable which copy it is in', async () => {
    const { scene, copy } = await lamp()
    copy.setVariable(EDITABLE_CHILDREN_VAR, true, 'boolean', 'private')
    const hum = copy.children.find(c => c.name === 'Hum')!
    const card = hoverCardOf(hum, ctx({ top: scene.root, templateOf: () => ({ name: 'Lamp' }) }))
    expect(card.template).toBeUndefined()
    expect(card.inside).toEqual({ copy: copy.name, template: 'Lamp' })
    expect(card.parent).toBe(copy.name)
    expect(hoverCardOf(copy, ctx({ top: scene.root })).template!.editableChildren).toBe(true)
  })

  it('is no copy at the root of the template a tab edits, nor are its nodes inside one', () => {
    // A template's tab: its root carries the template's id, and is the top of the tree.
    const scene = new Scene()
    const root = new Node('Lamp')
    root.setVariable(TEMPLATE_ID_VAR, 'tpl-lamp', 'string')
    const bulb = new Node('Bulb')
    scene.root.addChild(root)
    root.addChild(bulb)
    const c = ctx({ top: root, templateOf: () => ({ name: 'Lamp' }) })
    expect(hoverCardOf(root, c).template).toBeUndefined()
    expect(hoverCardOf(root, c).parent).toBeUndefined()
    const inner = hoverCardOf(bulb, c)
    expect(inner.inside).toBeUndefined()
    expect(inner.parent).toBeUndefined()
  })
})

describe('an exposed value in words', () => {
  const t = (type: any, value: unknown, extra: object = {}) => exposedValueText({ type, ...extra }, value, NAMES)

  it('reads each kind of value', () => {
    expect(t({ kind: 'number' }, 1.23456).text).toBe('1.23')
    expect(t({ kind: 'number', integer: true }, 3.7).text).toBe('4')
    expect(t({ kind: 'number' }, 0.5, { display: 'db' }).text).toBe('-6.0 dB')
    expect(t({ kind: 'number' }, 0.25, { unit: '%' }).text).toBe('25 %')
    expect(t({ kind: 'number' }, 2, { readout: (v: number) => `x${v}` }).text).toBe('x2')
    expect(t({ kind: 'boolean' }, true).text).toBe('On')
    expect(t({ kind: 'boolean' }, false).text).toBe('Off')
    expect(t(Choice(['rect', 'disk'], ['Rectangle', 'Disk']).property, 'disk').text).toBe('Disk')
    expect(t(Vec3.property, [1, 2.5, 3.333]).text).toBe('1, 2.5, 3.33')
    expect(t(Color.property, [1, 0, 0])).toEqual({ text: '#ff0000', swatch: '#ff0000' })
    expect(t({ kind: 'asset', asset: 'material' }, { $asset: 'material', id: 'm1' }).text).toBe('Brick')
    expect(t({ kind: 'asset', asset: 'material' }, { $asset: 'material', id: 'gone' }).text).toBe('Missing')
    expect(t({ kind: 'node', className: 'Node' }, { $nodePath: '../Lamps/Left' }).text).toBe('Left')
    expect(t({ kind: 'layers' }, 4).text).toBe('layer 4')
    expect(t({ kind: 'layers', mask: true }, 6).text).toBe('mask 6')
    expect(t({ kind: 'list', of: { kind: 'number' } }, [1, 2, 3]).text).toBe('3 items')
    expect(t({ kind: 'string' }, 'x'.repeat(40)).text).toHaveLength(32)
    expect(t({ kind: 'string' }, null).text).toBe('None')
  })
})

describe('where the hover card opens', () => {
  it('right of and below the pointer, flipped where it would leave the view', () => {
    expect(placeHoverCard(100, 100, 200, 80, 1000, 600)).toEqual({ left: 114, top: 118 })
    // Near the right edge it opens to the pointer's left.
    expect(placeHoverCard(900, 100, 200, 80, 1000, 600).left).toBe(900 - 14 - 200)
    // Near the bottom it opens above the pointer.
    expect(placeHoverCard(100, 560, 200, 80, 1000, 600).top).toBe(560 - 8 - 80)
    // Never outside the view.
    const tight = placeHoverCard(5, 5, 300, 200, 250, 150)
    expect(tight.left).toBeGreaterThanOrEqual(4)
    expect(tight.top).toBeGreaterThanOrEqual(4)
  })
})

describe('the hover card option', () => {
  it('is on with a one-second delay by default, and the delay stays between half a second and five', () => {
    expect(DEFAULT_EDITOR_PREFS.hoverCards).toBe(true)
    expect(DEFAULT_EDITOR_PREFS.hoverCardDelay).toBe(1)
    expect(parseEditorPrefs({}).hoverCards).toBe(true)
    expect(parseEditorPrefs({ hoverCards: false }).hoverCards).toBe(false)
    expect(parseEditorPrefs({ hoverCardDelay: 2.5 }).hoverCardDelay).toBe(2.5)
    expect(parseEditorPrefs({ hoverCardDelay: 0.1 }).hoverCardDelay).toBe(1)
    expect(parseEditorPrefs({ hoverCardDelay: 30 }).hoverCardDelay).toBe(1)
  })
})
