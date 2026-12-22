import { describe, expect, it } from 'vitest'
import { Geometry, parseGeometry, serializeGeometry } from 'cleo'
import { BUILTIN_SHAPES, builtinShapeOf, type BuiltinShapeId } from '../src/features/sceneInspector/builtinShapes'

describe('built-in shapes', () => {
  it.each(Object.keys(BUILTIN_SHAPES) as BuiltinShapeId[])('knows a %s, saved and read back too', id => {
    const geometry = BUILTIN_SHAPES[id].geometry()
    expect(builtinShapeOf(geometry)).toBe(id)
    expect(builtinShapeOf(parseGeometry(serializeGeometry(geometry)))).toBe(id)
  })

  it('does not take a mesh of its own for one, even with as many triangles', () => {
    const cube = Geometry.Cube()
    const moved = new Float32Array(cube.positions)
    moved[0] += 0.05
    expect(builtinShapeOf(new Geometry(moved, cube.normals, cube.uvs, cube.tangents, cube.bitangents, cube.indices))).toBeNull()
    expect(builtinShapeOf(Geometry.Cube(2, 1, 1))).toBeNull()
    expect(builtinShapeOf(new Geometry())).toBeNull()
  })
})
