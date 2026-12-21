// An IFC model's triangles, streamed product by product from the reader: each mesh placed (its transform applied),
// in metres, Y up, moved to the origin, and handed on as an Element Model piece of the element it belongs to.
// Geometry the reader made no triangles for is counted in the import report.

import type { ElementPiece } from 'cleo/elements/batchElements'
import type { ImportIssues } from 'cleo/elements/importReport'
import type { IfcReader } from '../ifcRead'

export interface StreamedGeometry {
  /** Products with geometry drawn only as lines or points. */
  linesOnly: Set<number>
  triangles: number
}

/**
 * Streams every product's meshes. `elementOf(expressID)` names the element a product's pieces belong to (making it on
 * its first piece); `add` takes each piece.
 */
export function streamGeometry(api: IfcReader, model: number, issues: ImportIssues,
                               elementOf: (expressID: number) => number, add: (piece: ElementPiece) => void,
                               onProgress: (fraction: number, stage: string) => void): StreamedGeometry {
  const linesOnly = new Set<number>()
  let triangles = 0
  api.StreamAllMeshes(model, (mesh, index, total) => {
    if (total > 0 && index % 200 === 0) onProgress(0.05 + 0.7 * (index / total), `Reading the geometry (${index.toLocaleString('en-US')} / ${total.toLocaleString('en-US')} parts)`)
    for (let g = 0; g < mesh.geometries.size(); g++) {
      const placed = mesh.geometries.get(g)
      if (placed.geomType !== 0) {
        linesOnly.add(mesh.expressID)
        continue
      }
      let geometry: ReturnType<IfcReader['GetGeometry']> | null = null
      try {
        geometry = api.GetGeometry(model, placed.geometryExpressID)
        const verts = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize())
        const idx = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize())
        const count = verts.length / 6
        if (count === 0 || idx.length === 0) continue
        const c = placed.color
        const m = placed.flatTransformation
        const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3)
        for (let v = 0; v < count; v++) {
          const x = verts[v * 6], y = verts[v * 6 + 1], z = verts[v * 6 + 2]
          positions[v * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]
          positions[v * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
          positions[v * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
          const nx = verts[v * 6 + 3], ny = verts[v * 6 + 4], nz = verts[v * 6 + 5]
          const tx = m[0] * nx + m[4] * ny + m[8] * nz, ty = m[1] * nx + m[5] * ny + m[9] * nz, tz = m[2] * nx + m[6] * ny + m[10] * nz
          const l = Math.hypot(tx, ty, tz) || 1
          normals[v * 3] = tx / l
          normals[v * 3 + 1] = ty / l
          normals[v * 3 + 2] = tz / l
        }
        // The index view into the reader's memory is copied once, here: the next geometry reuses that memory.
        const indices = idx.slice()
        // A mirrored placement turns the winding inside out and not the normals (both go through the same matrix): its
        // triangles are turned back, so each faces the way its normals do.
        if (mirrors(m)) for (let t = 0; t + 2 < indices.length; t += 3) { const b = indices[t + 1]; indices[t + 1] = indices[t + 2]; indices[t + 2] = b }
        add({ element: elementOf(mesh.expressID), color: [c.x, c.y, c.z, c.w], positions, normals, indices })
        triangles += idx.length / 3
      } catch {
        issues.note('geometry-failed', 'warning', 'Elements whose geometry the reader could not make are in the table but not drawn.', mesh.expressID)
      } finally {
        geometry?.delete()
      }
    }
  })
  return { linesOnly, triangles }
}

/** Whether a column-major 4x4 placement mirrors what it places: its 3x3 part's determinant is negative. */
export function mirrors(m: ArrayLike<number>): boolean {
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
  return det < 0
}
