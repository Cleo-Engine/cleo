import { describe, it, expect, beforeAll } from 'vitest'
import { mat4 } from 'gl-matrix'
import { Node } from 'cleo'
import { setGLContext } from 'cleo/graphics/rhi/webgl2/glContext'
import { WebGL2Device } from 'cleo/graphics/rhi/webgl2/webgl2Device'
import { setDevice } from 'cleo/graphics/rhi/deviceHandle'
import { Geometry } from 'cleo/core/geometry'
import { Material } from 'cleo/graphics/material'
import { Model } from 'cleo/graphics/model'
import { AnimatedModel } from 'cleo/animation/animatedModel'
import { ModelNode } from 'cleo/core/scene/nodes/modelNode'
import { centerOnOrigin, drawnVertexBox, recenterIfOffOrigin } from '../src/utils/models'

// A downloaded pine baked its scene placement into the glTF root matrix: 20 m tall, 365 m below and
// 367 m away from the origin. The plain and merge-only import paths kept that verbatim, so the model tab
// showed nothing and the tree dropped out of sight wherever it was placed; only the grouped path (both
// modal toggles on) re-centred.

/** A part whose bounds are a unit sphere around its world position. */
function part(name: string, at: [number, number, number]): Node {
  const n = new Node(name)
  n.setPosition(at)
  ;(n as any).getBoundingSphere = () => ({ center: [...(n as any).worldPosition], radius: 1 })
  return n
}

function rooted(...parts: Node[]): Node {
  const root = new Node('Import')
  for (const p of parts) root.addChild(p)
  root.updateTransforms()
  return root
}

describe('recenterIfOffOrigin', () => {
  it('brings a far-off model back to the origin, keeping its parts\' layout', () => {
    const a = part('Bark', [-15, -365, 367]), b = part('Leaves', [-15, -355, 367])
    const root = rooted(a, b)
    expect(recenterIfOffOrigin(root, [a, b])).toBe(true)
    expect([...a.position].map(v => Math.round(v))).toEqual([0, -5, 0])
    expect([...b.position].map(v => Math.round(v))).toEqual([0, 5, 0])
  })

  it('leaves a model authored around its own pivot alone', () => {
    const feet = part('Body', [0, 0.9, 0])   // bounds reach y -0.1: the origin is inside
    const root = rooted(feet)
    expect(recenterIfOffOrigin(root, [feet])).toBe(false)
    expect(feet.position[1]).toBeCloseTo(0.9)
  })

  it('converts through the root scale a fit-to-size import puts on the root', () => {
    const a = part('Far', [100, 0, 0])
    const root = rooted(a)
    root.setScale([2, 2, 2])
    root.updateTransforms()
    expect(recenterIfOffOrigin(root, [a])).toBe(true)
    root.updateTransforms()
    expect(Math.abs((a as any).worldPosition[0])).toBeLessThan(1e-4)
  })
})

// The import modal's "Centre on the origin": the middle of every vertex as drawn, whatever the file did.
describe('centerOnOrigin', () => {
  // A stub GL context and device (as tests/morphRows.test.ts): models allocate buffers on construction.
  beforeAll(() => {
    let n = 0
    const constants: Record<string, number> = { UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004 }
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture'])
    const gl = new Proxy({}, { get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined) })
    setGLContext(gl as any)
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext))
  })

  /** A triangle spanning x0..x0+1, y0..y0+1 at z 0. */
  const triangle = (x0: number, y0: number) =>
    new Geometry([x0, y0, 0, x0 + 1, y0, 0, x0, y0 + 1, 0], [], [0, 0, 1, 0, 0, 1, 0, 0, 1], undefined, undefined, [0, 1, 2], true)
  const staticPart = (name: string, x0: number, y0: number) => new ModelNode(name, new Model(triangle(x0, y0), Material.PBR({})))

  it('centres a model of several parts on all of them together, keeping their layout', () => {
    const a = staticPart('A', 10, 0), b = staticPart('B', 13, 0)    // together x 10..14, y 0..1
    const root = rooted(a, b)
    expect(centerOnOrigin(root, [a, b])).toBe(true)
    expect(a.position[0]).toBeCloseTo(-12); expect(b.position[0]).toBeCloseTo(-12)
    const box = drawnVertexBox([a, b])!
    expect(box.min[0]).toBeCloseTo(-2); expect(box.max[0]).toBeCloseTo(2)
    expect(box.min[1]).toBeCloseTo(-0.5); expect(box.max[1]).toBeCloseTo(0.5)
  })

  it('centres a model standing on its own origin too, which recenterIfOffOrigin leaves alone', () => {
    const body = staticPart('Body', -0.5, 0)                           // feet at the origin
    const root = rooted(body)
    expect(recenterIfOffOrigin(root, [body])).toBe(false)
    expect(centerOnOrigin(root, [body])).toBe(true)
    expect(body.position[1]).toBeCloseTo(-0.5)
  })

  it('measures a skinned part as its skeleton holds it at rest, not in the units it was bound in', () => {
    // Bound in centimetres under a 0.01 armature, as an exported character head comes: the mesh sits 150 cm up.
    const skin = {
      joints: [{ nodeIndex: 1, inverseBindMatrix: mat4.create(), parentIndex: 0 }],
      nodeParents: new Map([[1, 0]]),
      nodeTransforms: new Map([[0, mat4.fromScaling(mat4.create(), [0.01, 0.01, 0.01])], [1, mat4.create()]]),
    }
    const model = new AnimatedModel(triangle(0, 150), Material.PBR({}), skin, new Float32Array(12), new Float32Array(12).map((_, i) => (i % 4 === 0 ? 1 : 0)), [])
    const head = new ModelNode('Head', model)
    const root = rooted(head)
    expect(centerOnOrigin(root, [head])).toBe(true)
    expect(head.position[1]).toBeCloseTo(-1.505)                         // 1.50..1.51 m, not 150..151
  })

  it('moves a part under a scaled parent by the same world distance as the rest', () => {
    const a = staticPart('A', 10, 0)
    const holder = new Node('Holder'); holder.setScale([2, 2, 2]); holder.addChild(a)
    const root = rooted(holder)
    expect(centerOnOrigin(root, [a])).toBe(true)
    const box = drawnVertexBox([a])!                                    // drawn at x 20..22 before
    expect(box.min[0] + box.max[0]).toBeCloseTo(0)
  })
})
