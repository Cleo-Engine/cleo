import { describe, expect, it } from 'vitest'
import { Scene, SpriteNode, AnimatedSpriteNode, TilemapNode, Camera2DNode, LightNode } from 'cleo'
import EventEmitter from '@cleo/app-kit/utils/eventEmitter'
import {
  ADD_ITEMS, addItemCategory, addItemsIn, addMenuCategories, findAddItem, offeredIn, LIGHT_HEIGHT_2D, type AddContext,
} from '../src/features/sceneInspector/addCatalog'

// The Add catalog follows the view: the 2D view offers the 2D category first and nothing only a 3D scene uses, the
// 3D view leaves the 2D-only nodes out, and what an item makes is made for the dimension it is added in.

const ids = (items: { id: string }[]) => items.map(i => i.id)

describe('the Add catalog by dimension', () => {
  it('offers exactly the 2D pieces in the 2D category of the 2D view, in order', () => {
    expect(ids(addItemsIn('sprites', undefined, '2D'))).toEqual([
      'sprite', 'animatedSprite', 'tilemap', 'camera2D', 'room2D', 'parallaxLayer', 'characterBody2D', 'body2D', 'lightOccluder2D',
      'rect2D', 'roundRect2D', 'ellipse2D', 'capsule2D', 'ring2D', 'star2D', 'polygon2D', 'freeform2D', 'line', 'trigger',
    ])
  })

  it('leads the 2D view with the 2D category, labelled 2D, and drops the categories with nothing for it', () => {
    const scene = addMenuCategories('scene', undefined, '2D')
    expect(scene[0].category).toMatchObject({ value: 'sprites', label: '2D' })
    expect(scene.map(e => e.category.value)).toEqual(['sprites', 'gameplay', 'lights', 'audio', 'effects', 'data'])
    for (const { items } of scene) for (const item of items) expect(item.dimension).not.toBe('3D')
  })

  it('keeps the 2D-only nodes out of the 3D view, and the Trigger in Simulation there', () => {
    const scene = addMenuCategories('scene', undefined, '3D')
    for (const { items } of scene) for (const item of items) expect(item.dimension).not.toBe('2D')
    expect(ids(addItemsIn('sprites', undefined, '3D'))).toEqual(['sprite', 'animatedSprite', 'tilemap'])
    expect(ids(addItemsIn('primitives', undefined, '3D')).at(-1)).toBe('line')
    expect(addItemCategory(findAddItem('trigger')!, '3D')).toBe('simulation')
    expect(addItemCategory(findAddItem('trigger')!, '2D')).toBe('sprites')
  })

  it('offers every item in at least one view, and with no view given, every item', () => {
    for (const item of ADD_ITEMS) expect(offeredIn(item, '2D') || offeredIn(item, '3D')).toBe(true)
    const all = addMenuCategories('both').flatMap(e => e.items)
    expect(all.length).toBe(ADD_ITEMS.length)
  })

  it('marks the meshes, skies and 3D bodies 3D-only, and shares lights, sound and gameplay', () => {
    for (const id of ['cube', 'stairs', 'skybox', 'landscape', 'collider', 'character', 'areaLight', 'perspectiveCamera'])
      expect(findAddItem(id)!.dimension).toBe('3D')
    for (const id of ['empty', 'controller', 'startPoint', 'pointLight', 'spotlight', 'directionalLight', 'spatialSound', 'music', 'particleSystem'])
      expect(findAddItem(id)!.dimension).toBeUndefined()
  })
})

describe('what an Add item makes in each dimension', () => {
  const ctx = (dimension: '2D' | '3D', spriteOrder: 'side' | 'topDown' = 'side'): AddContext => ({
    editorScene: new Scene(), eventEmitter: new EventEmitter(), dimension,
    twoD: { pixelsPerUnit: 32, pixelArt: true, spriteOrder },
  })

  it('makes a 2D light from its 2D presets, raised off the art; a 3D one as before', async () => {
    const torch = await findAddItem('pointLight')!.create(ctx('2D')) as LightNode
    const bulb = await findAddItem('pointLight')!.create(ctx('3D')) as LightNode
    expect(torch.light.intensity).toBe(400)
    expect(torch.height2D).toBe(LIGHT_HEIGHT_2D)
    expect(bulb.light.intensity).toBe(1500)
    expect(bulb.position[2]).toBe(0)
    const moon = await findAddItem('directionalLight')!.create(ctx('2D')) as LightNode
    expect(moon.light.intensity).toBe(2)
    expect(moon.position[2]).toBe(0)
    // Its 2D shadows are asked for, not given: a 3D sun still casts from the start.
    expect(moon.castShadows).toBe(false)
    expect((await findAddItem('directionalLight')!.create(ctx('3D')) as LightNode).castShadows).toBe(true)
    // No 2D table for a spot: it keeps the engine's defaults, raised as the others.
    const spot = await findAddItem('spotlight')!.create(ctx('2D')) as LightNode
    expect(spot.light.intensity).toBe(1500)
    expect(spot.height2D).toBe(LIGHT_HEIGHT_2D)
  })

  it('lays a sprite flat in 2D and turns it to the camera in 3D', async () => {
    const flat = await findAddItem('sprite')!.create(ctx('2D')) as SpriteNode
    const facing = await findAddItem('sprite')!.create(ctx('3D')) as SpriteNode
    expect(flat.constraints).toBe('free')
    expect(facing.constraints).toBe('spherical')
    const animated = await findAddItem('animatedSprite')!.create(ctx('2D')) as AnimatedSpriteNode
    expect(animated.constraints).toBe('free')
  })

  it('makes a 2D tilemap without 3D colliders, ordering sprites as the project says', async () => {
    const side = (await findAddItem('tilemap')!.create(ctx('2D', 'side')) as TilemapNode).tilemap
    const topDown = (await findAddItem('tilemap')!.create(ctx('2D', 'topDown')) as TilemapNode).tilemap
    const three = (await findAddItem('tilemap')!.create(ctx('3D')) as TilemapNode).tilemap
    expect([side.colliders3D, side.entitySort]).toEqual([false, 'none'])
    expect([topDown.colliders3D, topDown.entitySort]).toEqual([false, 'y'])
    expect([three.colliders3D, three.entitySort]).toEqual([true, 'y'])
  })

  it("makes a Camera 2D at the project's pixels per unit", async () => {
    const camera = await findAddItem('camera2D')!.create(ctx('2D')) as Camera2DNode
    expect(camera.pixelsPerUnit).toBe(32)
    expect(camera.active).toBe(true)
  })

  it("follows the scene's own dimension when the view is not given", async () => {
    const scene = new Scene()
    scene.dimension = '2D'
    const sprite = await findAddItem('sprite')!.create({ editorScene: scene, eventEmitter: new EventEmitter() }) as SpriteNode
    expect(sprite.constraints).toBe('free')
  })
})
