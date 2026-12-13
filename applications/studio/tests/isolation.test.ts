import { describe, it, expect } from 'vitest'
import { Geometry, Material, Model, ModelNode, Node, Scene } from 'cleo'
import { endIsolation, isIsolated, isolate, nodesToHide } from '../src/features/viewport/isolation'

// Isolate: only the selection draws; its ancestors, lights and the like stay; ending it shows exactly what it hid.

const mesh = (name: string) => {
  const m = Object.create(Model.prototype)
  Object.assign(m, { _geometry: Geometry.Cube(), _materials: [Material.PBR({ baseColor: [1, 1, 1], roughness: 0.5, metallic: 0 })], _submeshes: [], _geometryVersion: 0 })
  return new ModelNode(name, m)
}

describe('isolation', () => {
  it('hides what draws outside the selection, keeps its ancestors and what does not draw', () => {
    const scene = new Scene()
    const group = new Node('Group')
    const keep = mesh('Keep'), sibling = mesh('Sibling'), far = mesh('Far'), lamp = new Node('Lamp group')
    const hidden = mesh('Already hidden')
    scene.addNode(group); group.addChild(keep); group.addChild(sibling)
    scene.addNode(far); scene.addNode(lamp); scene.addNode(hidden)
    hidden.visible = false
    expect(nodesToHide(scene, [keep]).map(n => n.name).sort()).toEqual(['Far', 'Sibling'])

    const run = (fn: () => void) => fn()
    isolate(scene, [keep], run)
    expect(isIsolated(scene)).toBe(true)
    expect(far.authoredVisible).toBe(false)
    expect(keep.authoredVisible).toBe(true)
    endIsolation(run)
    expect(isIsolated()).toBe(false)
    expect(far.authoredVisible).toBe(true)
    expect(sibling.authoredVisible).toBe(true)
    expect(hidden.authoredVisible).toBe(false)
  })
})
