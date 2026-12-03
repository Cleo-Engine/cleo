import { describe, it, expect } from 'vitest'
import { Node, Scene, SoundNode } from 'cleo'
import { resyncScene } from '../src/utils/sceneResync'
import { buildTemplateFromNode, instantiateTemplate, TEMPLATE_ID_VAR, type Template } from '../src/utils/templates'
import {
  clearPropOverride, isPropOverridden, overrideCount, readOverrides, setPropOverride,
  pathOf,
} from '../src/utils/templateOverrides'
import {
  EXPOSED_VAR, canExpose, declaredRow, exposableInTemplate, exposedKeys, exposedSectionsOf, isExposed, setExposed,
} from '../src/utils/exposedProperties'
import { createVariant } from '../src/utils/templateVariants'

/**
 * A template's EXPOSED built-in properties: chosen per node in the template's tab, set per placed copy from its root,
 * kept through every rebuild from the template, and back to the template's value when the template stops exposing
 * one.
 */

const maps = () => ({ scripts: new Map<string, string>() })
const libs = (templates: Template[]) =>
  ({ materials: [], models: [], templates, terrainMaterials: [], scripts: [], tilesets: [], aiBrains: [] }) as any

/** A Lamp: a root with a Hum sound under it, its volume and its position exposed. */
async function lampTemplate(volume = 0.5, expose = true): Promise<Template> {
  const root = new Node('Lamp')
  const hum = new SoundNode('Hum', { volume })
  root.addChild(hum)
  if (expose) { setExposed(hum, 'volume', true); setExposed(hum, 'position', true) }
  const t = await buildTemplateFromNode(root, maps())
  return { ...t, id: 'tpl-lamp' }
}

function place(scene: Scene, template: Template): Node {
  const id = instantiateTemplate(template, scene.root, maps())
  return scene.getNodeById(id)!
}

const humOf = (copy: Node) => copy.children.find(c => c.name === 'Hum') as SoundNode

describe('exposing a template\'s properties', () => {
  it('keeps the exposed keys on the node, and none when nothing is exposed', () => {
    const n = new SoundNode('Hum')
    setExposed(n, 'volume', true)
    setExposed(n, 'mode', true)
    expect(exposedKeys(n)).toEqual(['volume', 'mode'])
    expect(isExposed(n, 'volume')).toBe(true)
    setExposed(n, 'volume', false)
    setExposed(n, 'mode', false)
    expect(n.getVariable(EXPOSED_VAR)).toBeUndefined()
  })

  it('offers the eye on the template\'s own nodes and a copy placed in it, not inside that copy', () => {
    const root = new Node('Room')
    const lamp = new Node('Lamp')
    lamp.setVariable(TEMPLATE_ID_VAR, 'tpl-lamp', 'string')
    const inside = new Node('Bulb')
    root.addChild(lamp)
    lamp.addChild(inside)
    expect(exposableInTemplate(root, root)).toBe(true)
    expect(exposableInTemplate(lamp, root)).toBe(true)
    expect(exposableInTemplate(inside, root)).toBe(false)
  })

  it('exposes only rows a copy could write', () => {
    const n = new SoundNode('Hum')
    expect(canExpose(declaredRow(n, 'volume')!, n)).toBe(true)
    expect(canExpose(declaredRow(n, 'worldPosition')!, n)).toBe(false)
  })

  it('travels with the template into each copy, which lists what it may set', async () => {
    const scene = new Scene()
    try {
      const copy = place(scene, await lampTemplate())
      const sections = exposedSectionsOf(copy, pathOf)
      expect(sections.map(s => `${s.path}:${s.decl.title}:${s.keys.join(',')}`).sort()).toEqual(['Hum:Sound:volume', 'Hum:Transform:position'])
    } finally { scene.dispose() }
  })
})

describe('a copy\'s values for exposed properties', () => {
  it('are its overrides, kept through a rebuild from an edited template', async () => {
    const scene = new Scene()
    try {
      const m = maps()
      const template = await lampTemplate(0.5)
      const mine = place(scene, template)
      const plain = place(scene, template)
      humOf(mine).volume = 0.9
      setPropOverride(humOf(mine), 'volume', 0.9)
      humOf(mine).setPosition([0, 3, 0])
      setPropOverride(humOf(mine), 'position', [0, 3, 0])
      expect(isPropOverridden(humOf(mine), 'volume')).toBe(true)
      expect(overrideCount(mine)).toBe(2)
      expect(readOverrides(mine)['Hum'].props).toEqual({ volume: 0.9, position: [0, 3, 0] })

      // The template changes its default: the copy that set its own keeps it, the other takes the new one.
      const edited = { ...(await lampTemplate(0.2)), id: template.id }
      expect(resyncScene(scene, m, libs([edited]), undefined)).toBe(true)
      const [a, b] = Array.from(scene.nodes).filter(n => n.getVariable(TEMPLATE_ID_VAR))
      const rebuiltMine = readOverrides(a)['Hum'] ? a : b
      const rebuiltPlain = rebuiltMine === a ? b : a
      // Really rebuilt (a new node), and on the same id: a rebuild gives a copy its ids back.
      expect(rebuiltMine).not.toBe(mine)
      expect(rebuiltMine.id).toBe(mine.id)
      expect(humOf(rebuiltMine).volume).toBeCloseTo(0.9)
      expect(Array.from(humOf(rebuiltMine).position)).toEqual([0, 3, 0])
      expect(humOf(rebuiltPlain).volume).toBeCloseTo(0.2)
      void plain
    } finally { scene.dispose() }
  })

  it('go back to the template\'s when the template stops exposing them', async () => {
    const scene = new Scene()
    try {
      const m = maps()
      const template = await lampTemplate(0.5)
      const mine = place(scene, template)
      humOf(mine).volume = 0.9
      setPropOverride(humOf(mine), 'volume', 0.9)
      const closed = { ...(await lampTemplate(0.5, false)), id: template.id }
      expect(resyncScene(scene, m, libs([closed]), undefined)).toBe(true)
      const rebuilt = Array.from(scene.nodes).find(n => n.getVariable(TEMPLATE_ID_VAR))!
      expect(humOf(rebuilt).volume).toBeCloseTo(0.5)
      // Kept in the record, so exposing it again brings the copy's value back.
      expect(readOverrides(rebuilt)['Hum'].props).toEqual({ volume: 0.9 })
    } finally { scene.dispose() }
  })

  it('are cleared one at a time', async () => {
    const scene = new Scene()
    try {
      const mine = place(scene, await lampTemplate())
      setPropOverride(humOf(mine), 'volume', 0.9)
      setPropOverride(humOf(mine), 'position', [1, 1, 1])
      clearPropOverride(humOf(mine), 'volume')
      expect(isPropOverridden(humOf(mine), 'volume')).toBe(false)
      expect(isPropOverridden(humOf(mine), 'position')).toBe(true)
    } finally { scene.dispose() }
  })
})

describe('a variant', () => {
  it('inherits what its base exposes', async () => {
    const base = await lampTemplate()
    const variant = createVariant(base, 'Bright Lamp', 'tpl-bright-lamp')
    const hum = (variant.nodeJson.children as any[]).find(c => c.name === 'Hum')
    expect(JSON.parse(hum.variables[EXPOSED_VAR].value)).toEqual(['volume', 'position'])
  })
})
