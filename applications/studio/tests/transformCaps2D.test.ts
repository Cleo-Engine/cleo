import { describe, expect, it } from 'vitest'
import { effectiveGizmoMode2D, transformCaps2D, transformCaps2DOf } from '../src/features/viewport/transformCaps2D'

// The 2D world's rectangles are world-aligned and sized by their own fields: the 2D view's gizmo only moves them.

const MOVE_ONLY = ['tilemap', 'room2D', 'camera2D', 'characterBody2D', 'body2D', 'lightOccluder2D', 'trigger']

describe('transformCaps2D', () => {
  it('refuses turning and scaling the 2D rectangles, with a reason for each', () => {
    for (const nodeType of MOVE_ONLY) {
      const caps = transformCaps2D({ nodeType })
      expect(Object.keys(caps).sort(), nodeType).toEqual(['rotation', 'scale'])
      expect(caps.rotation!.length).toBeGreaterThan(10)
      expect(caps.scale).toMatch(/sized by/)
      expect((caps as Record<string, string>).position).toBeUndefined()
    }
  })

  it('lets a Collider 2D shaped as a circle, capsule or polygon turn and scale: its outline does', () => {
    for (const shape of ['circle', 'capsule', 'polygon']) expect(transformCaps2D({ nodeType: 'body2D', shape }), shape).toEqual({})
    expect(Object.keys(transformCaps2D({ nodeType: 'body2D', shape: 'box' }))).toHaveLength(2)
    // A Light Occluder 2D shares the shapes, so it shares the rule.
    for (const shape of ['circle', 'capsule', 'polygon']) expect(transformCaps2D({ nodeType: 'lightOccluder2D', shape }), shape).toEqual({})
    expect(Object.keys(transformCaps2D({ nodeType: 'lightOccluder2D', shape: 'box' }))).toHaveLength(2)
  })

  it('allows everything else, and nothing selected', () => {
    for (const nodeType of ['sprite', 'animatedSprite', 'parallaxLayer', 'model', 'light', 'empty'])
      expect(transformCaps2D({ nodeType }), nodeType).toEqual({})
    expect(transformCaps2D(null)).toEqual({})
  })

  it("lets a 3D scene's Trigger turn and scale: it is a volume there", () => {
    expect(transformCaps2D({ nodeType: 'trigger' }, false)).toEqual({})
    expect(Object.keys(transformCaps2D({ nodeType: 'tilemap' }, false))).toHaveLength(2)
  })

  it('refuses a selection what any node in it refuses', () => {
    const caps = transformCaps2DOf([{ nodeType: 'sprite' }, { nodeType: 'room2D' }, null])
    expect(Object.keys(caps).sort()).toEqual(['rotation', 'scale'])
    expect(transformCaps2DOf([{ nodeType: 'sprite' }, { nodeType: 'sprite' }])).toEqual({})
  })
})

describe('effectiveGizmoMode2D', () => {
  it('shows Move in place of a refused mode, and the chosen mode otherwise', () => {
    const blocked = transformCaps2D({ nodeType: 'tilemap' })
    expect(effectiveGizmoMode2D('rotation', blocked)).toBe('position')
    expect(effectiveGizmoMode2D('scale', blocked)).toBe('position')
    expect(effectiveGizmoMode2D('position', blocked)).toBe('position')
    expect(effectiveGizmoMode2D('scale', {})).toBe('scale')
  })
})
