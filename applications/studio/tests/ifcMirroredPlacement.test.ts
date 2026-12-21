import { describe, it, expect } from 'vitest'
import { ImportIssues } from 'cleo/elements/importReport'
import type { ElementPiece } from 'cleo/elements/batchElements'
import { mirrors, streamGeometry } from '../src/utils/ifc/geometry'
import type { IfcReader } from '../src/utils/ifcRead'

// A BIM tool places a mirrored copy (the left-hand door of a right-hand one) with a placement whose determinant is
// negative. Its points and normals go through that matrix, which turns the triangles' winding inside out while the
// normals still face out: drawn from both sides, such a part lit from inside, dark. The reader turns its triangles back.

/** One triangle in the XY plane facing +Z, its normals +Z, read through a reader that places it with `matrix`. */
function readerPlacing(matrix: number[]): IfcReader {
  const verts = new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1])
  const index = new Uint32Array([0, 1, 2])
  const placed = { geomType: 0, geometryExpressID: 7, color: { x: 1, y: 1, z: 1, w: 1 }, flatTransformation: matrix }
  return {
    StreamAllMeshes: (_model: number, fn: (mesh: any, index: number, total: number) => void) =>
      fn({ expressID: 42, geometries: { size: () => 1, get: () => placed } }, 0, 1),
    GetGeometry: () => ({ GetVertexData: () => 0, GetVertexDataSize: () => 0, GetIndexData: () => 0, GetIndexDataSize: () => 0, delete: () => {} }),
    GetVertexArray: () => verts,
    GetIndexArray: () => index,
  } as unknown as IfcReader
}

function read(matrix: number[]): ElementPiece {
  const pieces: ElementPiece[] = []
  streamGeometry(readerPlacing(matrix), 0, new ImportIssues(), () => 0, p => pieces.push(p), () => {})
  return pieces[0]
}

/** Whether the triangle's corners run round the way its first normal faces. */
function facesItsNormal(p: ElementPiece): boolean {
  const [a, b, c] = Array.from(p.indices).map(i => [p.positions[i * 3], p.positions[i * 3 + 1], p.positions[i * 3 + 2]])
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  return n[0] * p.normals[0] + n[1] * p.normals[1] + n[2] * p.normals[2] > 0
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
/** Mirrored in X, and moved. */
const MIRRORED = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1]
/** Turned half round Y: no mirror, though two axes are negative. */
const TURNED = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]

describe('a mirrored IFC placement', () => {
  it('is told by its determinant', () => {
    expect(mirrors(IDENTITY)).toBe(false)
    expect(mirrors(MIRRORED)).toBe(true)
    expect(mirrors(TURNED)).toBe(false)
  })

  it('reads wound the way its normals face', () => {
    for (const m of [IDENTITY, MIRRORED, TURNED]) expect(facesItsNormal(read(m))).toBe(true)
    expect(Array.from(read(IDENTITY).indices)).toEqual([0, 1, 2])
    expect(Array.from(read(MIRRORED).indices)).toEqual([0, 2, 1])
  })
})
