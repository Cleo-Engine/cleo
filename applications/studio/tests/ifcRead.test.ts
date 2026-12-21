import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { IfcAPI } from 'web-ifc'
import { readIfc } from '../src/utils/ifcRead'

// An IFC file read into an Element Model's batches and element table (utils/ifcRead.ts), with the IFC reader Studio's
// import worker uses, here in Node. The fixture is two walls on one storey, written by hand: a 4 x 0.2 x 3 m box each,
// the second 5 m along X, the first carrying a property set.

describe('reading an IFC file', async () => {
  const api = new IfcAPI()
  await api.Init(undefined, true)
  const bytes = new Uint8Array(readFileSync(path.join(__dirname, 'fixtures', 'twoWalls.ifc')))
  const result = await readIfc(api as any, bytes)

  it('names each element by its GlobalId, name, type and storey', () => {
    expect(result.schema).toBe('IFC4')
    expect(result.elements.globalIds).toEqual(['7YvctVUKr0kugbFTf53O9L', '8YvctVUKr0kugbFTf53O9L'])
    expect(result.elements.names).toEqual(['Wall A', 'Wall B'])
    expect(result.elements.types).toEqual(['IfcWall', 'IfcWall'])
    expect(result.elements.storeys).toEqual(['Ground floor'])
    expect(result.elements.storey).toEqual([0, 0])
  })

  it('keeps each element\'s property sets', () => {
    expect(result.elements.properties[0]).toEqual({ Pset_WallCommon: { FireRating: 'EI60', IsExternal: true } })
    expect(result.elements.properties[1]).toBeNull()
  })

  it('merges nearby elements into one batch, each one range of it with its own colour, Y up and in metres', () => {
    expect(result.batches).toHaveLength(1)
    const b = result.batches[0]
    expect(b.colors).toHaveLength(2)
    expect(b.colors[0] >>> 24).toBe(255)
    expect(Array.from(b.ranges).filter((_, i) => i % 3 === 0)).toEqual([0, 1])
    expect(b.ranges[2] + b.ranges[5]).toBe(b.indices.length)
    expect(b.ranges[4]).toBe(b.ranges[2])
    const ys = Array.from(b.positions).filter((_, i) => i % 3 === 1)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(3, 4)
    const xs = Array.from(b.positions).filter((_, i) => i % 3 === 0)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(9, 4)
    expect(b.normals.length).toBe(b.positions.length)
    expect(result.triangles).toBe(b.indices.length / 3)
  })
})
