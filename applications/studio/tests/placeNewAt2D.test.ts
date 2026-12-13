import { describe, expect, it } from 'vitest'
import { LightNode, PointLight, DirectionalLight, Scene, LIGHT_UNIT, newLightOptions } from 'cleo'
import { placeNewAt } from '../src/features/viewportPlacement'

// A light an Add makes in a 2D view hangs its Height in front of the art (addCatalog `lightFor`); placing it where it
// was dropped, or at the middle of the view, keeps that Height over the plane it lands on.

const sceneOf = (dimension: '2D' | '3D') => { const s = new Scene(); s.dimension = dimension; return s }

describe('placeNewAt', () => {
  it('keeps a 2D point light\'s Height over the plane it lands on', () => {
    const scene = sceneOf('2D')
    const torch = new LightNode('torch', new PointLight({ unit: LIGHT_UNIT, ...newLightOptions('point') }))
    torch.height2D = 1.5
    scene.addNode(torch)
    placeNewAt(torch, [3, 4, 0.25], scene.root)
    expect([...torch.position]).toEqual([3, 4, 1.75])
    expect(torch.height2D).toBe(1.75)
    scene.dispose()
  })

  it('lands a directional light, and any light in a 3D scene, on the point itself', () => {
    const flat = sceneOf('2D')
    const moon = new LightNode('moon', new DirectionalLight({ unit: LIGHT_UNIT, ...newLightOptions('directional') }))
    flat.addNode(moon)
    moon.setPosition([0, 0, 1.5])
    placeNewAt(moon, [2, 2, 0], flat.root)
    expect(moon.position[2]).toBe(0)
    const deep = sceneOf('3D')
    const bulb = new LightNode('bulb', new PointLight({ unit: LIGHT_UNIT, ...newLightOptions('point') }))
    deep.addNode(bulb)
    bulb.setPosition([0, 0, 1.5])
    placeNewAt(bulb, [1, 2, 3], deep.root)
    expect([...bulb.position]).toEqual([1, 2, 3])
    flat.dispose(); deep.dispose()
  })
})
