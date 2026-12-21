import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync, statSync } from 'node:fs'
import { SH_C0 } from 'cleo/splats/sh'
import { shCoefficients } from 'cleo/splats/container'
import { detectScanFormat, openPointSource, openSplatSource } from '../src/utils/scans/sources'
import { FileWindow, ByteCursor } from '../src/utils/scans/fileWindow'
import { parsePlyHeader, plyKind, readPlyHeader } from '../src/utils/scans/ply'
import { geoKeysCrs, readLasHeader, wktUnits } from '../src/utils/scans/las'
import { openLaz, type LazPerfModule } from '../src/utils/scans/laz'
import { degreeOfRestCount } from '../src/utils/scans/splatFormats'
import { inflateSpz, unpackSmallestThree } from '../src/utils/scans/spz'
import type { PointBatch, ScanFormat, SplatBatch } from '../src/utils/scans/types'
import { blobOf, dotSplat, lasFile, packSmallestThree, plyFile, plyPoints, splatPly, spzFile, testSplats, type TestPoint, type TestSplat } from './support/scanFixtures'

// Every scan reader against bytes built for it (tests/support/scanFixtures.ts): the values they hand over, how they
// scale and decode, the byte orders, and what they detect of a file (its kind, its harmonic degree, its CRS and units).

interface ReadPoints {
  positions: number[][]
  rgb: number[][]
  intensity: number[]
  classification: number[]
}

async function readPoints(bytes: Uint8Array, format: ScanFormat): Promise<ReadPoints & { attributes: { color: boolean; intensity: boolean; classification: boolean }; crs?: string; unitsHint: string | null; declared: number }> {
  const source = await openPointSource(blobOf(bytes), format)
  const out: ReadPoints = { positions: [], rgb: [], intensity: [], classification: [] }
  await source.stream((b: PointBatch) => {
    for (let i = 0; i < b.count; i++) {
      out.positions.push([b.positions[i * 3], b.positions[i * 3 + 1], b.positions[i * 3 + 2]])
      out.rgb.push([b.rgb[i * 3], b.rgb[i * 3 + 1], b.rgb[i * 3 + 2]])
      out.intensity.push(b.intensity[i])
      out.classification.push(b.classification[i])
    }
  })
  return { ...out, attributes: source.attributes, crs: source.crs, unitsHint: source.unitsHint, declared: source.declaredCount }
}

interface ReadSplats {
  positions: number[][]
  scales: number[][]
  rotations: number[][]
  opacity: number[]
  color: number[][]
  sh: number[][]
}

async function readSplats(bytes: Uint8Array, format: ScanFormat): Promise<ReadSplats & { degree: number }> {
  const source = await openSplatSource(blobOf(bytes), format)
  const out: ReadSplats = { positions: [], scales: [], rotations: [], opacity: [], color: [], sh: [] }
  const S = shCoefficients(source.shDegree) * 3
  await source.stream((b: SplatBatch) => {
    for (let i = 0; i < b.count; i++) {
      out.positions.push(Array.from(b.positions.subarray(i * 3, i * 3 + 3)))
      out.scales.push(Array.from(b.scales.subarray(i * 3, i * 3 + 3)))
      out.rotations.push(Array.from(b.rotations.subarray(i * 4, i * 4 + 4)))
      out.opacity.push(b.opacity[i])
      out.color.push(Array.from(b.color.subarray(i * 3, i * 3 + 3)))
      out.sh.push(Array.from(b.sh.subarray(i * S, i * S + S)))
    }
  })
  return { ...out, degree: source.shDegree }
}

const POINTS: TestPoint[] = [
  { x: 1.5, y: -2.25, z: 3, r: 255, g: 0, b: 17, intensity: 1000, classification: 2 },
  { x: -100.125, y: 0.5, z: 1024, r: 1, g: 128, b: 254, intensity: 65535, classification: 6 },
  { x: 0, y: 0, z: -7.75, r: 80, g: 90, b: 100, intensity: 0, classification: 9 },
]

/** A quaternion as a unit one with w ≥ 0 (q and -q are the same rotation). */
function canonical(q: readonly number[]): number[] {
  const n = Math.hypot(...q)
  const s = q[0] < 0 ? -1 : 1
  return q.map(c => (c / n) * s)
}

/** How alike two rotations are: |a · b| of the unit quaternions (1 when they are the same rotation). */
function alike(a: readonly number[], b: readonly number[]): number {
  return Math.abs(a.reduce((s, c, i) => s + c * b[i], 0)) / (Math.hypot(...a) * Math.hypot(...b))
}

describe('the file window', () => {
  it('reads ranges and aligned windows, and a cursor reads across them', async () => {
    const bytes = new Uint8Array(1000).map((_, i) => i & 0xff)
    const win = new FileWindow(blobOf(bytes), 64)
    expect(Array.from(await win.readRange(10, 3))).toEqual([10, 11, 12])
    await expect(win.readRange(999, 2)).rejects.toThrow()
    const seen: number[] = []
    for await (const { offset, bytes: w } of win.windows(4, 1000, 12)) {
      if (offset + w.length < 1000) expect(w.length % 12).toBe(0)
      seen.push(...w)
    }
    expect(seen).toEqual(Array.from(bytes.subarray(4)))
    const cursor = new ByteCursor(win, 100)
    expect(await cursor.ensure(150)).toBe(true)
    expect(cursor.bytes[cursor.pos]).toBe(100)
    cursor.skip(500)
    expect(cursor.offset).toBe(600)
    expect(await cursor.ensure(10)).toBe(true)
    expect(cursor.bytes[cursor.pos]).toBe(600 & 0xff)
    cursor.skip(395)
    expect(await cursor.ensure(10)).toBe(false)
  })
})

describe('format detection', () => {
  it('tells formats by their first bytes, and .splat by its name', async () => {
    expect(await detectScanFormat(blobOf(plyPoints(POINTS, { format: 'ascii' })))).toBe('ply')
    expect(await detectScanFormat(blobOf(lasFile(POINTS, { version: [1, 2], format: 0 })))).toBe('las')
    expect(await detectScanFormat(blobOf(lasFile(POINTS, { version: [1, 2], format: 0, compressed: true })))).toBe('laz')
    expect(await detectScanFormat(blobOf(spzFile(testSplats(2, 0), { version: 2, degree: 0 })))).toBe('spz')
    expect(await detectScanFormat(blobOf(dotSplat(testSplats(2, 0))), 'room.splat')).toBe('splat')
    await expect(detectScanFormat(blobOf(new Uint8Array(64)), 'notes.txt')).rejects.toThrow(/not a scan file/)
  })
})

describe('PLY', () => {
  it('parses the header: format, elements, list properties and its length', () => {
    const bytes = plyPoints(POINTS, { format: 'binary_little_endian', color: 'uchar', before: true, faces: [[0, 1, 2]] })
    const header = parsePlyHeader(bytes)
    expect(header.format).toBe('binary_little_endian')
    expect(header.elements.map(e => [e.name, e.count])).toEqual([['material', 2], ['vertex', 3], ['face', 1]])
    expect(header.elements[0].stride).toBeNull()
    expect(header.elements[1].stride).toBe(15)
    expect(header.elements[2].properties[0]).toEqual({ name: 'vertex_indices', type: 'int32', countType: 'uint8' })
    expect(new TextDecoder().decode(bytes.subarray(header.headerBytes - 11, header.headerBytes))).toBe('end_header\n')
    expect(header.comments).toEqual(['made by a test'])
  })

  for (const format of ['ascii', 'binary_little_endian', 'binary_big_endian'] as const) {
    it(`reads ${format} points with colour, intensity and class`, async () => {
      const bytes = plyPoints(POINTS, { format, color: 'uchar', intensity: { name: 'intensity', type: 'ushort' }, classification: 'classification', normals: true, before: true })
      const read = await readPoints(bytes, 'ply')
      expect(read.positions).toEqual(POINTS.map(p => [p.x, p.y, p.z]))
      expect(read.rgb).toEqual(POINTS.map(p => [p.r, p.g, p.b]))
      expect(read.intensity).toEqual(POINTS.map(p => p.intensity))
      expect(read.classification).toEqual(POINTS.map(p => p.classification))
      expect(read.attributes).toEqual({ color: true, intensity: true, classification: true })
    })
  }

  it('reads double and integer positions, and points with nothing else as white', async () => {
    for (const position of ['double', 'int']) {
      const pts = POINTS.map(p => ({ ...p, x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) }))
      const read = await readPoints(plyPoints(pts, { format: 'binary_big_endian', position }), 'ply')
      expect(read.positions).toEqual(pts.map(p => [p.x, p.y, p.z]))
      expect(read.rgb.every(c => c.join() === '255,255,255')).toBe(true)
      expect(read.attributes).toEqual({ color: false, intensity: false, classification: false })
    }
  })

  it('scales colours by their type: bytes as they are, 16-bit by the high byte, floats from 0..1', async () => {
    for (const color of ['ushort', 'float']) {
      const read = await readPoints(plyPoints(POINTS, { format: 'binary_little_endian', color }), 'ply')
      expect(read.rgb).toEqual(POINTS.map(p => [p.r, p.g, p.b]))
    }
  })

  it('finds intensity and class under their other names, and scales intensity into 16 bits', async () => {
    const pts = POINTS.map((p, i) => ({ ...p, intensity: [0.5, 1, 0][i] }))
    const read = await readPoints(plyPoints(pts, { format: 'binary_little_endian', intensity: { name: 'scalar_Intensity', type: 'float' }, classification: 'label' }), 'ply')
    expect(read.intensity).toEqual([32768, 65535, 0])
    expect(read.classification).toEqual(POINTS.map(p => p.classification))
    const bytes = await readPoints(plyPoints(POINTS.map((p, i) => ({ ...p, intensity: [10, 255, 0][i] })),
      { format: 'ascii', intensity: { name: 'scalar_intensity', type: 'uchar' }, classification: 'scalar_classification' }), 'ply')
    expect(bytes.intensity).toEqual([2570, 65535, 0])
    expect(bytes.classification).toEqual(POINTS.map(p => p.classification))
  })

  it('tells points, splats and meshes apart', async () => {
    expect(plyKind(parsePlyHeader(plyPoints(POINTS, { format: 'ascii' })))).toBe('pointCloud')
    expect(plyKind(parsePlyHeader(plyPoints(POINTS, { format: 'ascii', faces: [[0, 1, 2]] })))).toBe('mesh')
    expect(plyKind(parsePlyHeader(plyPoints(POINTS, { format: 'ascii', faces: [] })))).toBe('pointCloud')
    expect(plyKind(parsePlyHeader(splatPly(testSplats(2, 0), 0)))).toBe('splats')
    await expect(openPointSource(blobOf(plyPoints(POINTS, { format: 'ascii', faces: [[0, 1, 2]] })), 'ply')).rejects.toThrow(/meshes are not imported/)
  })

  it('reads a header past its first window', async () => {
    const comments = Array.from({ length: 3000 }, (_, i) => `a long comment line number ${i} to push the header past its first read`)
    const bytes = plyFile('ascii', [{ name: 'vertex', props: [{ name: 'x', type: 'float' }, { name: 'y', type: 'float' }, { name: 'z', type: 'float' }], rows: [[1, 2, 3]] }], comments)
    expect(bytes.length).toBeGreaterThan(65536)
    const header = await readPlyHeader(new FileWindow(blobOf(bytes)))
    expect(header.comments.length).toBe(3000)
    expect((await readPoints(bytes, 'ply')).positions).toEqual([[1, 2, 3]])
  })

  it('reads fewer points than declared when the file ends early', async () => {
    const bytes = plyPoints(POINTS, { format: 'binary_little_endian' })
    const read = await readPoints(bytes.subarray(0, bytes.length - 6), 'ply')
    expect(read.positions.length).toBe(2)
    expect(read.declared).toBe(3)
  })

  for (const degree of [0, 1, 2, 3]) {
    it(`reads degree ${degree} splats: sigmoid opacity, exp scales, (w, x, y, z), channel-major harmonics`, async () => {
      const splats = testSplats(5, degree, 7 + degree)
      const read = await readSplats(splatPly(splats, degree), 'ply')
      expect(read.degree).toBe(degree)
      splats.forEach((s, i) => {
        s.position.forEach((c, a) => expect(read.positions[i][a]).toBeCloseTo(c, 5))
        s.scale.forEach((c, a) => expect(read.scales[i][a]).toBeCloseTo(c, 5))
        canonical(s.rotation).forEach((c, a) => expect(canonical(read.rotations[i])[a]).toBeCloseTo(c, 5))
        expect(read.opacity[i]).toBeCloseTo(s.opacity, 5)
        s.color.forEach((c, a) => expect(read.color[i][a]).toBeCloseTo(c, 5))
        expect(read.sh[i].length).toBe(shCoefficients(degree) * 3)
        s.sh.forEach((c, k) => expect(read.sh[i][k]).toBeCloseTo(c, 5))
      })
    })
  }

  it('takes the degree from the f_rest count, keeping three bands of a deeper capture', () => {
    expect([0, 9, 24, 45, 72].map(degreeOfRestCount)).toEqual([0, 1, 2, 3, 3])
  })

  it('reads a splat PLY as points: centres with their base colours', async () => {
    const splats = testSplats(4, 1)
    const read = await readPoints(splatPly(splats, 1), 'ply')
    expect(read.attributes.color).toBe(true)
    splats.forEach((s, i) => {
      s.position.forEach((c, a) => expect(read.positions[i][a]).toBeCloseTo(c, 5))
      expect(read.rgb[i]).toEqual(s.color.map(c => Math.round(Math.min(1, Math.max(0, c)) * 255)))
    })
    expect(SH_C0).toBeGreaterThan(0)
  })
})

describe('LAS', () => {
  it('reads LAS 1.2 format 2: scale and offset, 16-bit colour by its high byte, the class under its flag bits', async () => {
    const pts = POINTS.map(p => ({ ...p, x: p.x + 500000, y: p.y + 4000000 }))
    const bytes = lasFile(pts, { version: [1, 2], format: 2, scale: [0.01, 0.001, 0.005], offset: [500000, 4000000, 10], geoKeys: [[3072, 32611], [3076, 9002]] })
    const header = await readLasHeader(new FileWindow(blobOf(bytes)))
    expect(header).toMatchObject({ versionMinor: 2, pointFormat: 2, recordLength: 26, pointCount: 3, compressed: false })
    const read = await readPoints(bytes, 'las')
    // Each coordinate is within half its scale step of what was written.
    read.positions.forEach((p, i) => [pts[i].x, pts[i].y, pts[i].z].forEach((c, a) => {
      expect(Math.abs(p[a] - c)).toBeLessThanOrEqual([0.01, 0.001, 0.005][a] / 2 + 1e-6)
    }))
    expect(read.rgb).toEqual(pts.map(p => [p.r, p.g, p.b]))
    expect(read.intensity).toEqual(pts.map(p => p.intensity))
    expect(read.classification).toEqual(pts.map(p => p.classification))
    expect(read.crs).toBe('EPSG:32611')
    expect(read.unitsHint).toBe('ft')
  })

  it('reads LAS 1.2 format 3 colour written as bytes as it is', async () => {
    const read = await readPoints(lasFile(POINTS, { version: [1, 2], format: 3, rgbBytes: true }), 'las')
    expect(read.rgb).toEqual(POINTS.map(p => [p.r, p.g, p.b]))
    expect(read.crs).toBeUndefined()
    expect(read.unitsHint).toBeNull()
  })

  it('reads LAS 1.4 format 7: the 64-bit count, the class byte, and the CRS from a WKT record', async () => {
    const wkt = 'PROJCS["NAD83 / test",GEOGCS["NAD83",DATUM["North_American_Datum_1983"],UNIT["degree",0.0174532925199433]],UNIT["US survey foot",0.304800609601219]]'
    const bytes = lasFile(POINTS, { version: [1, 4], format: 7, wkt })
    const header = await readLasHeader(new FileWindow(blobOf(bytes)))
    expect(header).toMatchObject({ versionMinor: 4, pointFormat: 7, recordLength: 36, pointCount: 3 })
    const read = await readPoints(bytes, 'las')
    read.positions.forEach((p, i) => [POINTS[i].x, POINTS[i].y, POINTS[i].z].forEach((c, a) => expect(p[a]).toBeCloseTo(c, 3)))
    expect(read.classification).toEqual(POINTS.map(p => p.classification))
    expect(read.rgb).toEqual(POINTS.map(p => [p.r, p.g, p.b]))
    expect(read.crs).toBe(wkt)
    expect(read.unitsHint).toBe('usft')
  })

  it('finds a WKT in an extended record after the points', async () => {
    const wkt = 'PROJCS["test",UNIT["metre",1]]'
    const read = await readPoints(lasFile(POINTS, { version: [1, 4], format: 6, wkt, wktAfter: true }), 'las')
    expect(read.crs).toBe(wkt)
    expect(read.unitsHint).toBe('m')
    expect(read.attributes.color).toBe(false)
    expect(read.rgb.every(c => c.join() === '255,255,255')).toBe(true)
  })

  it('reads the units and EPSG codes the CRS records name', () => {
    expect(wktUnits('GEOGCS["WGS 84",UNIT["degree",0.01745]]')).toBeNull()
    expect(wktUnits('PROJCS["x",GEOGCS["y",UNIT["degree",1]],UNIT["foot",0.3048]]')).toBe('ft')
    expect(wktUnits('PROJCRS["x",LENGTHUNIT["metre",1]]')).toBe('m')
    const keys = (pairs: [number, number][]) => {
      const k = new Uint16Array(4 + pairs.length * 4)
      k.set([1, 1, 0, pairs.length])
      pairs.forEach(([id, v], i) => k.set([id, 0, 1, v], 4 + i * 4))
      return new Uint8Array(k.buffer)
    }
    expect(geoKeysCrs(keys([[2048, 4326]]))).toEqual({ crs: 'EPSG:4326', unitsHint: null })
    expect(geoKeysCrs(keys([[3072, 32767], [2048, 4269], [3076, 9003]]))).toEqual({ crs: 'EPSG:4269', unitsHint: 'usft' })
    expect(geoKeysCrs(keys([[3076, 9001]]))).toEqual({ unitsHint: 'm' })
  })

  it('reads the points a short file has, and refuses a compressed one without its decompressor', async () => {
    const short = lasFile(POINTS, { version: [1, 2], format: 0, declare: 5 })
    const read = await readPoints(short, 'las')
    expect(read.positions.length).toBe(3)
    expect(read.declared).toBe(5)
    const zipped = lasFile(POINTS, { version: [1, 2], format: 1, compressed: true })
    await expect(openPointSource(blobOf(zipped), 'las')).rejects.toThrow(/compressed/)
    await expect(openPointSource(blobOf(zipped), 'laz')).rejects.toThrow(/No LAZ decompressor/)
  })
})

describe('.splat', () => {
  it('reads positions, linear scales, colour and opacity bytes, and byte rotations', async () => {
    const splats = testSplats(6, 0, 3)
    const read = await readSplats(dotSplat(splats), 'splat')
    expect(read.degree).toBe(0)
    splats.forEach((s, i) => {
      s.position.forEach((c, a) => expect(read.positions[i][a]).toBeCloseTo(c, 5))
      s.scale.forEach((c, a) => expect(read.scales[i][a]).toBeCloseTo(c, 5))
      s.color.forEach((c, a) => expect(Math.abs(read.color[i][a] - c)).toBeLessThanOrEqual(0.5 / 255 + 1e-6))
      expect(Math.abs(read.opacity[i] - s.opacity)).toBeLessThanOrEqual(0.5 / 255 + 1e-6)
      const want = canonical(s.rotation), got = canonical(read.rotations[i])
      want.forEach((c, a) => expect(Math.abs(got[a] - c)).toBeLessThan(0.02))
      expect(Math.hypot(...read.rotations[i])).toBeCloseTo(1, 5)
    })
  })
})

describe('SPZ', () => {
  it('packs and unpacks smallest-three rotations as the format does', () => {
    for (const s of testSplats(200, 0, 11)) {
      const n = Math.hypot(...s.rotation)
      const [w, x, y, z] = s.rotation.map(c => c / n)
      const q = [0, 0, 0, 0]
      unpackSmallestThree(packSmallestThree([x, y, z, w]), q)
      expect(alike([q[3], q[0], q[1], q[2]], [w, x, y, z])).toBeGreaterThan(0.99999)
    }
  })

  for (const version of [2, 3] as const) {
    for (const degree of [0, 1, 3]) {
      it(`reads version ${version}, degree ${degree}: fixed-point centres and the quantized attributes`, async () => {
        const splats: TestSplat[] = testSplats(40, degree, version * 10 + degree)
        const bits = 10
        const read = await readSplats(spzFile(splats, { version, degree, fractionalBits: bits }), 'spz')
        expect(read.degree).toBe(degree)
        splats.forEach((s, i) => {
          s.position.forEach((c, a) => expect(Math.abs(read.positions[i][a] - c)).toBeLessThanOrEqual(0.5 / 2 ** bits + 1e-9))
          expect(Math.abs(read.opacity[i] - s.opacity)).toBeLessThanOrEqual(0.5 / 255 + 1e-6)
          // A colour byte is a step of SH_C0 / (0.15 · 255) in the base colour.
          s.color.forEach((c, a) => expect(Math.abs(read.color[i][a] - c)).toBeLessThanOrEqual(0.5 * SH_C0 / (0.15 * 255) + 1e-6))
          // A scale byte is a step of 1/16 in its logarithm.
          s.scale.forEach((c, a) => expect(Math.abs(Math.log(read.scales[i][a]) - Math.log(c))).toBeLessThanOrEqual(0.5 / 16 + 1e-6))
          // Version 2 rebuilds w from three bytes, which is coarse where w is small; version 3 is close everywhere.
          expect(alike(read.rotations[i], s.rotation)).toBeGreaterThan(version === 3 ? 0.9999 : 0.995)
          s.sh.forEach((c, k) => expect(Math.abs(read.sh[i][k] - c)).toBeLessThanOrEqual(0.5 / 128 + 1e-6))
        })
      })
    }
  }

  it('refuses other versions, and files cut short', async () => {
    const raw = spzFile(testSplats(3, 0), { version: 2, degree: 0, raw: true })
    new DataView(raw.buffer).setUint32(4, 4, true)
    await expect(inflateSpz(blobOf(raw))).rejects.toThrow(/version 4/)
    const { gzipSync } = await import('node:zlib')
    await expect(inflateSpz(blobOf(new Uint8Array(gzipSync(raw))))).rejects.toThrow(/version 4/)
    const whole = spzFile(testSplats(3, 0), { version: 3, degree: 0, raw: true })
    await expect(inflateSpz(blobOf(new Uint8Array(gzipSync(whole.subarray(0, whole.length - 5)))))).rejects.toThrow(/ends before/)
    await expect(inflateSpz(blobOf(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])))).rejects.toThrow(/Not an SPZ/)
  })
})

// A LAZ cannot be written here (the decompressor only reads), so this runs against a real file when
// CLEO_LAZ_SAMPLE names one, and is skipped otherwise.
const lazSample = process.env.CLEO_LAZ_SAMPLE
describe.skipIf(!lazSample)('LAZ (CLEO_LAZ_SAMPLE)', () => {
  it('decompresses every point, inside the header\'s bounds', async () => {
    const require = createRequire(import.meta.url)
    const { createLazPerf } = require('laz-perf') as { createLazPerf: (m?: object) => Promise<LazPerfModule> }
    const bytes = new Uint8Array(readFileSync(lazSample!))
    expect(bytes.length).toBe(statSync(lazSample!).size)
    const win = new FileWindow(blobOf(bytes))
    const header = await readLasHeader(win)
    const source = await openLaz(win, () => createLazPerf())
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    const count = await source.stream(b => {
      for (let i = 0; i < b.count; i++) for (let a = 0; a < 3; a++) {
        const v = b.positions[i * 3 + a]
        if (v < min[a]) min[a] = v
        if (v > max[a]) max[a] = v
      }
    })
    source.close()
    expect(count).toBe(header.pointCount)
    for (let a = 0; a < 3; a++) {
      expect(min[a]).toBeGreaterThanOrEqual(header.min[a] - header.scale[a])
      expect(max[a]).toBeLessThanOrEqual(header.max[a] + header.scale[a])
    }
  }, 600_000)
})
