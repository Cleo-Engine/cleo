import { describe, it, expect } from 'vitest'
import { Body2DNode, Camera2DNode, CharacterBody2DNode, LightOccluder2DNode, NavMeshNode, Node, Room2DNode, Scene, Sprite, SpriteNode, TriggerNode } from 'cleo'
import { GRIPS, solveRectDrag, type RectDragOptions } from '@cleo/app-kit/gizmo/rectGizmoMath'
import type { RectTarget } from '@cleo/app-kit/gizmo/RectGizmo'
import { RECT_COLORS, guideRects, polygonPointsTarget, rect2DOf, rect2DTargets } from '../src/features/gizmo/rect2DTargets'
import { rectSnapGrid } from '../src/features/viewport/snap2D'

// The 2D view's rect grips as each node takes them: a size, a size on the feet, an offset, a zoom, a dead zone, a
// sprite's scale with its pivot kept; and what other rects offer a drag to line up with.

const ctx = { mode: 'position' as const, sceneIs2D: true }

function scene2D(...nodes: Node[]): Scene {
  const scene = new Scene()
  scene.dimension = '2D'
  for (const n of nodes) scene.addNode(n)
  scene.root.updateTransforms(null)
  return scene
}

/** Drag `target`'s grip `key` by `delta`, as RectGizmo does, and write the result. */
function drag(target: RectTarget, key: string, delta: [number, number], opts: RectDragOptions = {}) {
  const start = target.rect()
  const restore = target.capture()
  const { rect } = solveRectDrag(start, GRIPS.find(g => g.key === key)!, delta, {
    symmetric: target.centred, keepAspect: target.keepAspect ?? false, minSize: target.minSize, ...opts,
  })
  target.apply(rect, start)
  return restore
}

describe('rect grips on 2D nodes', () => {
  it('resizes a room from one side, the node following the centre', () => {
    const room = new Room2DNode('Hall', [10, 6])
    room.setPosition([5, 3, 0])
    scene2D(room)
    const [t] = rect2DTargets(room, ctx)
    const restore = drag(t, 'e', [4, 0])
    expect(room.size).toEqual([14, 6])
    expect(room.worldPosition[0]).toBeCloseTo(7, 6)
    restore()
    expect(room.size).toEqual([10, 6])
    expect(room.worldPosition[0]).toBeCloseTo(5, 6)
  })

  it('keeps a character body on its feet', () => {
    const body = new CharacterBody2DNode('Hero')
    body.setPosition([0, 2, 0])
    scene2D(body)
    const [t] = rect2DTargets(body, ctx)
    expect(t.rect()).toEqual({ min: [-0.4, 2], max: [0.4, 3.8] })
    drag(t, 's', [0, -1])
    expect(body.size[1]).toBeCloseTo(2.8, 6)
    expect(body.worldPosition[1]).toBeCloseTo(1, 6)
  })

  it('moves a trigger\'s box by its offset, the node staying put', () => {
    const trigger = new TriggerNode('Hitbox')
    trigger.setPosition([3, 1, 0])
    scene2D(trigger)
    const [t] = rect2DTargets(trigger, ctx)
    drag(t, 'e', [2, 0])
    expect(trigger.size).toEqual([3, 1])
    expect(trigger.offset).toEqual([1, 0])
    expect(trigger.worldPosition[0]).toBeCloseTo(3, 6)
    expect(rect2DTargets(trigger, { ...ctx, sceneIs2D: false })).toEqual([])
  })

  it('sizes a collider about the side it keeps', () => {
    const body = new Body2DNode('Ledge', [2, 1])
    scene2D(body)
    drag(rect2DTargets(body, ctx)[0], 'w', [-2, 0])
    expect(body.size).toEqual([4, 1])
    expect(body.worldPosition[0]).toBeCloseTo(-1, 6)
  })

  it('zooms a camera by its frame and sizes its dead zone, both about its centre', () => {
    const cam = new Camera2DNode('Cam')
    scene2D(cam)
    const [frame, deadZone] = rect2DTargets(cam, ctx)
    expect(frame.rect().max[0]).toBeCloseTo(15, 6)
    drag(frame, 'e', [30, 0])
    expect(cam.zoom).toBeCloseTo(1 / 3, 6)
    drag(deadZone, 'ne', [1, 0.25])
    expect(cam.deadzone[0]).toBeCloseTo(4, 6)
    expect(cam.deadzone[1]).toBeCloseTo(2, 6)
  })

  it('scales a sprite in Scale mode, its pivot keeping its place in the quad', () => {
    const sprite = new SpriteNode('Crate', new Sprite({}), 'free')
    sprite.setPosition([2, 3, 0])
    sprite.setScale([2, 2, 1])
    scene2D(sprite)
    expect(rect2DTargets(sprite, ctx)).toEqual([])
    const [t] = rect2DTargets(sprite, { ...ctx, mode: 'scale' })
    expect(t.rect()).toEqual({ min: [1, 2], max: [3, 4] })
    const restore = drag(t, 'ne', [1, 1])
    expect(sprite.scale[0]).toBeCloseTo(3, 6)
    expect(sprite.scale[1]).toBeCloseTo(3, 6)
    sprite.updateTransforms(null)
    expect(sprite.worldPosition[0]).toBeCloseTo(2.5, 6)
    expect(sprite.worldPosition[1]).toBeCloseTo(3.5, 6)
    restore()
    expect(sprite.scale[0]).toBe(2)
  })

  it('sizes a 2D nav mesh box, and offers none to a 3D or unbounded one', () => {
    const nav = new NavMeshNode('Nav')
    scene2D(nav)
    expect(rect2DTargets(nav, ctx)).toEqual([])
    nav.space = '2D'
    expect(rect2DTargets(nav, ctx)).toEqual([])
    nav.size = [10, 4, 1]
    drag(rect2DTargets(nav, ctx)[0], 'n', [0, 2])
    expect(nav.size).toEqual([10, 6, 1])
    expect(nav.worldPosition[1]).toBeCloseTo(1, 6)
  })

  it('lines a drag up with the other rects, not its own nor its children', () => {
    const room = new Room2DNode('Hall', [10, 6])
    const body = new CharacterBody2DNode('Hero')
    const hitbox = new TriggerNode('Hitbox')
    body.addChild(hitbox)
    const scene = scene2D(room, body)
    const rects = guideRects(scene.root, body, true)
    expect(rects).toEqual([rect2DOf(room, true)])
  })

  it('snaps an edge to the cells with Alt or grid snap, else to art pixels', () => {
    const snap = { cell: [1, 1] as [number, number], origin: [0, 0] as [number, number], pixel: 1 / 16, gridAlways: false, pixelAlways: true }
    expect(rectSnapGrid(snap, true)?.step).toEqual([1, 1])
    expect(rectSnapGrid(snap, false)?.step).toEqual([1 / 16, 1 / 16])
    expect(rectSnapGrid({ ...snap, pixelAlways: false }, false)).toBeNull()
  })
})

describe("a Light Occluder 2D's grips", () => {
  it("are a Collider 2D's, by shape, in its own colour", () => {
    const scene = new Scene()
    const occ = new LightOccluder2DNode('Wall', [3, 1])
    scene.addNode(occ)
    scene.root.updateTransforms(null)
    const ctx = { mode: 'position' as const, sceneIs2D: true }
    const box = rect2DTargets(occ, ctx)
    expect(box.map(t => [t.label, t.color])).toEqual([['Light Occluder 2D', RECT_COLORS.occluder]])
    occ.shape = 'circle'
    expect(rect2DTargets(occ, ctx)[0].label).toBe('Light Occluder 2D circle')
    occ.shape = 'polygon'
    expect(rect2DTargets(occ, ctx)).toEqual([])
    expect(rect2DTargets(occ, { ...ctx, mode: 'scale' })[0].label).toBe('Light Occluder 2D polygon')
    expect(polygonPointsTarget(occ)?.color).toBe(RECT_COLORS.occluder)
    expect(rect2DOf(occ, true)).not.toBeNull()
  })
})
