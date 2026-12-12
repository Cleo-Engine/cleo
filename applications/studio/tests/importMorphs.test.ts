import { describe, it, expect } from 'vitest'
import { completeDescriptorMorphs, dropEmptyClips, weldDescriptors } from '../src/workers/importJobs'
import { morphTargetsFromDense, type MorphTargets } from 'cleo/animation/morphTargets'
import type { GltfParseResult } from 'cleo/graphics/utils/gltfLoader'

// An .fbx arrives through assimp unwelded (every triangle owns its corners), so the worker welds it. The weld
// renumbers vertices; a mesh's morphs must follow, and corners that move differently must never be shared.

/** A flat quad written unwelded: 6 corners, corners 2 and 3 at (1,1,0), corners 0 and 4... see below. */
function unweldedQuad(lift: Record<number, number>): GltfParseResult {
  // Triangles (0,1,2) and (3,4,5): corners 0/3 at (0,0,0), 2/4 at (1,1,0); 1 at (1,0,0), 5 at (0,1,0).
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0])
  const normals = new Float32Array(18).map((_, i) => (i % 3 === 2 ? 1 : 0))
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1])
  const dense = new Float32Array(18)
  for (const [corner, dz] of Object.entries(lift)) dense[Number(corner) * 3 + 2] = dz
  const morph: MorphTargets = morphTargetsFromDense(['lift'], [dense], null, 6)
  return {
    meshes: [{
      name: 'Quad', materialIndex: 0,
      geometry: { positions, normals, uvs, tangents: new Float32Array(0), bitangents: new Float32Array(0), indices: new Uint32Array([0, 1, 2, 3, 4, 5]) },
      jointIndices: new Float32Array(24), jointWeights: new Float32Array(24).map((_, i) => (i % 4 === 0 ? 1 : 0)), skinIndex: 0,
      morph: { targets: morph, defaults: { lift: 0.5 } },
    }],
    materials: [], images: [], skins: [], animations: [],
  } as unknown as GltfParseResult
}

describe('import worker: morphs through the weld', () => {
  it('welds corners that move alike and renumbers the morph onto the shared vertex', () => {
    const parsed = unweldedQuad({ 2: 0.5, 4: 0.5 })
    weldDescriptors(parsed, 45)
    const mesh = parsed.meshes[0]
    expect(mesh.geometry.positions.length / 3).toBe(4)
    const m = mesh.morph!.targets
    expect(m.vertices.length).toBe(1)
    const v = m.vertices[0]
    expect(Array.from(mesh.geometry.positions.subarray(v * 3, v * 3 + 3))).toEqual([1, 1, 0])
    expect(mesh.morph!.defaults).toEqual({ lift: 0.5 })
    expect(mesh.jointIndices!.length).toBe(16)
  })

  it('keeps corners that move differently apart', () => {
    const parsed = unweldedQuad({ 2: 0.5 })
    weldDescriptors(parsed, 45)
    expect(parsed.meshes[0].geometry.positions.length / 3).toBe(5)
  })

  it('measures normal deltas for morphs the file left without', () => {
    const parsed = unweldedQuad({ 2: 0.5, 4: 0.5 })
    weldDescriptors(parsed, 45)
    expect(parsed.meshes[0].morph!.targets.normalDeltas).toBeNull()
    completeDescriptorMorphs(parsed)
    const m = parsed.meshes[0].morph!.targets
    expect(m.normalDeltas).not.toBeNull()
    expect(m.vertices.length).toBeGreaterThan(1)   // the corners around the lifted one tilt too
  })
})

describe('empty takes', () => {
  it('are not clips: only a take with a channel or a morph curve is kept', () => {
    const kept = dropEmptyClips([
      { name: 'Take 001', channels: [], curves: [] },
      { name: 'Walk', channels: [{}] },
      { name: 'Smile', channels: [], curves: [{}] },
    ])
    expect(kept.map(c => c.name)).toEqual(['Walk', 'Smile'])
  })
})
