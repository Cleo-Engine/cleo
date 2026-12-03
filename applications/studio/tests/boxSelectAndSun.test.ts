import { describe, it, expect } from 'vitest'
import { mat4 } from 'gl-matrix'
import { boxSelectIds } from '../src/utils/boxSelect'
import { angleBetween, horizonPoints, projectOnSphere, sunAngles } from '../src/utils/sunDirection'
import { parseBookmarks } from '../src/features/viewport/cameraBookmarks'

describe('box select', () => {
  // A camera at the origin looking down -Z, 90° wide, onto a 100 x 100 view.
  const proj = mat4.perspective(mat4.create(), Math.PI / 2, 1, 0.1, 100)
  const view = mat4.create()
  const viewProj = mat4.multiply(mat4.create(), proj, view)

  it('takes the nodes whose point falls in the box, in front of the camera, once each', () => {
    const ids = boxSelectIds(viewProj, 100, 100, { x0: 60, y0: 60, x1: 40, y1: 40 }, [
      { id: 'centre', point: [0, 0, -5] },
      { id: 'centre', point: [0, 0, -6] },
      { id: 'right', point: [4, 0, -5] },
      { id: 'behind', point: [0, 0, 5] },
    ])
    expect(ids).toEqual(['centre'])
    expect(boxSelectIds(viewProj, 100, 100, { x0: 0, y0: 0, x1: 100, y1: 100 }, [{ id: 'right', point: [4, 0, -5] }])).toEqual(['right'])
  })
})

describe('the sun widget', () => {
  it('reads elevation and heading from where the light comes from', () => {
    // Light travelling straight down: the sun is overhead.
    expect(sunAngles([0, -1, 0]).elevation).toBeCloseTo(90)
    // Travelling along -Z: the sun is on the +Z horizon, heading 0; along -X: toward +X, heading 90.
    expect(sunAngles([0, 0, -1])).toEqual({ elevation: 0, heading: 0 })
    expect(sunAngles([-1, 0, 0]).heading).toBeCloseTo(90)
    expect(sunAngles([1, 0, 0]).heading).toBeCloseTo(270)
    expect(sunAngles([0, 1, -1]).elevation).toBeCloseTo(-45)
  })

  it('measures a turn, and projects the sphere as the camera sees it', () => {
    expect(angleBetween([1, 0, 0], [0, 1, 0])).toBeCloseTo(90)
    expect(angleBetween([0, 0, 0], [0, 1, 0])).toBe(0)
    const view = mat4.create() // looking down -Z, +Y up
    expect(projectOnSphere(view, [0, 1, 0])).toEqual({ x: 0, y: -1, front: true })
    expect(projectOnSphere(view, [0, 0, -1]).front).toBe(false)
    expect(projectOnSphere(view, [0, 0, 1]).front).toBe(true)
    const horizon = horizonPoints(view, 4)
    expect(horizon).toHaveLength(5)
    horizon.forEach(p => expect(Math.abs(p.y)).toBeLessThan(1e-9))
  })
})

describe('camera bookmarks', () => {
  it('reads what was stored, and drops anything malformed', () => {
    const store = parseBookmarks({
      'scene:a': {
        1: { position: [1, 2, 3], quaternion: [0, 0, 0, 1] },
        2: { position: [1, 2], quaternion: [0, 0, 0, 1] },
        0: { position: [1, 2, 3], quaternion: [0, 0, 0, 1] },
        3: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], ortho: { top: 1, bottom: -1, left: -1, right: 1 } },
      },
      'scene:b': 'nonsense',
    })
    expect(Object.keys(store)).toEqual(['scene:a'])
    expect(Object.keys(store['scene:a']).sort()).toEqual(['1', '3'])
    expect(store['scene:a']['3'].ortho).toEqual({ top: 1, bottom: -1, left: -1, right: 1 })
    expect(parseBookmarks(null)).toEqual({})
  })
})
