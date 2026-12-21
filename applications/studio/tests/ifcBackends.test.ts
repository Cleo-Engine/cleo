import { describe, expect, it } from 'vitest'
import { IfcAPI } from 'web-ifc'
import { readIfc, type IfcReader, type IfcReadResult } from '../src/utils/ifcRead'
import { readerSlot } from '../src/utils/ifcReaders'
import { fallbackReason, ifcLiteBackend, readIfcWithFallback, webIfcBackend, type IfcBackend } from '../src/utils/ifcBackends'
import { IfcFixture } from './helpers/ifcFixtures'

// Studio's two IFC readers (utils/ifcBackends.ts): web-ifc and IFClite give the same model in the same frame, and the
// second is used when the first cannot read a file or makes no geometry for much of it.

const webIfc = webIfcBackend(readerSlot(async () => {
  const api = new IfcAPI()
  await api.Init(undefined, true)
  return api as unknown as IfcReader
}))

/** Each element by GlobalId: what both readers must agree on. */
function byGlobalId(r: IfcReadResult) {
  const out = new Map<string, { name: string; type: string; level: string | null; props: unknown; materials: string[]; classifications: string[] }>()
  r.elements.globalIds.forEach((g, e) => out.set(g, {
    name: r.elements.names[e], type: r.elements.types[e],
    level: r.elements.storey[e] >= 0 ? r.elements.storeys[r.elements.storey[e]] : null,
    props: r.elements.properties[e], materials: r.elements.materials?.[e] ?? [], classifications: r.elements.classifications?.[e] ?? [],
  }))
  return out
}

/** The box of every vertex, in the file's frame (Y up): what lines models up. */
function fileBox(r: IfcReadResult) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const b of r.batches) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k] + r.origin[k]); max[k] = Math.max(max[k], b.max[k] + r.origin[k]) }
  return { min, max }
}

describe('web-ifc and IFClite', async () => {
  const f = new IfcFixture({ siteAt: [100000, 50000, 30] })
  const ground = f.storey('Ground'), first = f.storey('First', { elevation: 3 })
  const a = f.box(ground, { name: 'Wall A', color: [0.8, 0.2, 0.2] })
  const b = f.box(ground, { name: 'Wall B', at: [5, 0, 0] })
  f.box(first, { name: 'Slab', entity: 'IFCSLAB', size: [10, 6, 0.3] })
  f.bare(first, 'IFCSENSOR', 'Sensor')
  const typeSet = f.pset('Pset_WallCommon', [f.prop('FireRating', "IFCLABEL('EI30')")])
  f.type('IFCWALLTYPE', 'Basic Wall', [typeSet], [a, b], '.STANDARD.')
  f.pset('Pset_WallCommon', [f.prop('FireRating', "IFCLABEL('EI90')"), f.prop('Height', 'IFCLENGTHMEASURE(3.)')], [b])
  f.associateMaterial([a], f.material('Brick'))
  f.classify([b], 'Uniclass 2015', 'Ss_25_10_30')
  f.mapConversion({ eastings: 500000, northings: 5700000, height: 10 })
  const bytes = f.bytes()
  const [w, l] = await Promise.all([webIfc.read(bytes, () => {}, {}), ifcLiteBackend.read(bytes, () => {}, {})])

  it('read the same elements, names, types and levels', () => {
    const ww = byGlobalId(w), ll = byGlobalId(l)
    expect([...ll.keys()].sort()).toEqual([...ww.keys()].sort())
    for (const [g, x] of ww) expect({ ...ll.get(g)!, props: null, materials: null, classifications: null }).toEqual({ ...x, props: null, materials: null, classifications: null })
    expect(l.report.drawn).toBe(w.report.drawn)
  })

  it('read the same properties, a type\'s under the element\'s own, and the same materials and classifications', () => {
    const ww = byGlobalId(w), ll = byGlobalId(l)
    for (const [g, x] of ww) {
      expect(ll.get(g)!.props, g).toEqual(x.props)
      expect(ll.get(g)!.materials).toEqual(x.materials)
      expect(ll.get(g)!.classifications).toEqual(x.classifications)
    }
  })

  it('put the model in the same frame, 100 km from the file\'s zero', () => {
    const bw = fileBox(w), bl = fileBox(l)
    for (let k = 0; k < 3; k++) {
      expect(Math.abs(bw.min[k] - bl.min[k])).toBeLessThan(1e-3)
      expect(Math.abs(bw.max[k] - bl.max[k])).toBeLessThan(1e-3)
    }
  })

  it('read the same map conversion, and name themselves in the report', () => {
    expect(l.georef).toEqual(w.georef)
    expect(w.report.reader).toMatch(/^web-ifc/)
    expect(l.report.reader).toBe('IFClite')
  })
})

describe('reading with a fallback', () => {
  const f = new IfcFixture()
  f.box(f.storey('L1'), { name: 'Wall' })
  const bytes = f.bytes()
  const failing: IfcBackend = { id: 'broken', read: async () => { throw new Error('memory access out of bounds') } }
  /** A reader whose result says it made no geometry for `failed` of `elements`. */
  const poor = (id: string, failed: number, elements = 10): IfcBackend => ({
    id, read: async (b, p, o) => {
      const r = await webIfc.read(b, p, o)
      return { ...r, report: { ...r.report, reader: id, elements, issues: [{ code: 'geometry-failed', level: 'warning', message: '', count: failed, examples: [] }] } }
    },
  })

  it('uses the next reader when one throws, and says why', async () => {
    const r = await readIfcWithFallback(bytes, () => {}, [failing, webIfc])
    expect(r.elements.names).toEqual(['Wall'])
    expect(r.report.issues[0]).toMatchObject({ code: 'fallback-reader', level: 'warning' })
    expect(r.report.issues[0].message).toMatch(/broken could not read it \(memory access out of bounds\)/)
  })

  it('tries the next reader on a poor read, keeping the better', async () => {
    expect(fallbackReason((await poor('a', 2).read(bytes, () => {}, {})))).toBeNull()
    const better = await readIfcWithFallback(bytes, () => {}, [poor('a', 5), poor('b', 1)])
    expect(better.report.reader).toBe('b')
    expect(better.report.issues.find(i => i.code === 'fallback-reader')!.message).toMatch(/a made no geometry for 5 of 10/)
    const worse = await readIfcWithFallback(bytes, () => {}, [poor('a', 5), poor('b', 8)])
    expect(worse.report.reader).toBe('a')
    expect(worse.report.issues.find(i => i.code === 'fallback-reader')!.message).toMatch(/b was tried too/)
  })

  it('throws the first reader\'s error when none reads the file', async () => {
    await expect(readIfcWithFallback(bytes, () => {}, [failing, { ...failing, id: 'other' }])).rejects.toThrow('out of bounds')
  })

  it('reads with web-ifc alone a file it reads well', async () => {
    const r = await readIfcWithFallback(bytes, () => {}, [webIfc, failing])
    expect(r.report.issues.some(i => i.code === 'fallback-reader')).toBe(false)
    expect(r.elements.names).toEqual((await readIfc((await (async () => { const api = new IfcAPI(); await api.Init(undefined, true); return api })()) as any, bytes)).elements.names)
  })
})
