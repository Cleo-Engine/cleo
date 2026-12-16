import { describe, it, expect } from 'vitest'
import { probeScan, PREVIEW_SIZE } from '../src/utils/scans/probe'
import { scanChecks } from '../src/utils/scans/checks'
import type { Raster, ScanBuildOptions, ScanProbe } from '../src/utils/scans/types'
import { blobOf, dotSplat, lasFile, plyPoints, splatPly, spzFile, testSplats, type TestPoint } from './support/scanFixtures'

// The probe: one pass over a scan file for what the review shows (counts, bounds, attributes really present, classes,
// the intensity range, CRS and units, the up axis to offer, three previews), and the plain-language checks made from it.

const W = PREVIEW_SIZE

function pixel(r: Raster, x: number, y: number): number[] {
  const o = (y * r.width + x) * 4
  return Array.from(r.pixels.subarray(o, o + 4))
}

function drawn(r: Raster): number {
  let n = 0
  for (let i = 3; i < r.pixels.length; i += 4) if (r.pixels[i] === 255) n++
  return n
}

/** A field of points, 400 x 300 across and a few metres high (Z up), with colour, intensity and classes. */
function field(n: number): TestPoint[] {
  let s = 99
  const rand = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 }
  return Array.from({ length: n }, (_, i) => ({
    x: rand() * 400, y: rand() * 300, z: rand() * 6,
    r: (i * 7) & 0xff, g: (i * 13) & 0xff, b: (i * 29) & 0xff,
    intensity: 1000 + Math.floor(rand() * 1000), classification: [2, 2, 2, 5, 6][i % 5],
  }))
}

const POINTS = { kind: 'pointCloud', up: 'z', units: 'm', centre: true, maxPoints: null, minOpacity: 0 } as const satisfies ScanBuildOptions

describe('probing a scan', () => {
  it('measures a point PLY: bounds, attributes, classes, the intensity range, Z up, previews', async () => {
    const pts = field(20_000)
    const progress: [number, string][] = []
    const probe = await probeScan(blobOf(plyPoints(pts, { format: 'binary_little_endian', color: 'uchar', intensity: { name: 'intensity', type: 'ushort' }, classification: 'classification' })),
      { onProgress: (f, stage) => progress.push([f, stage]) })
    expect(probe).toMatchObject({ format: 'ply', kind: 'pointCloud', canBePoints: true, canBeSplats: false, count: 20_000, declaredCount: 20_000, shDegree: 0, unitsHint: null, defaultUp: 'z' })
    expect(probe.attributes).toEqual({ color: true, intensity: true, classification: true })
    expect(probe.classes).toEqual({ 2: 12_000, 5: 4_000, 6: 4_000 })
    for (let a = 0; a < 3; a++) {
      expect(probe.bounds.min[a]).toBeCloseTo(Math.min(...pts.map(p => [p.x, p.y, p.z][a])), 3)
      expect(probe.bounds.max[a]).toBeCloseTo(Math.max(...pts.map(p => [p.x, p.y, p.z][a])), 3)
    }
    // Intensities are uniform over 1000..1999: the 1st and 99th percentiles sit about 10 in from either end.
    expect(probe.intensityRange[0]).toBeGreaterThanOrEqual(1000)
    expect(probe.intensityRange[0]).toBeLessThan(1025)
    expect(probe.intensityRange[1]).toBeGreaterThan(1975)
    expect(probe.intensityRange[1]).toBeLessThanOrEqual(1999)
    for (const r of [probe.previews.x, probe.previews.y, probe.previews.z]) {
      expect(r.width).toBe(W)
      expect(r.height).toBe(W)
      expect(r.pixels.length).toBe(W * W * 4)
      expect(drawn(r)).toBeGreaterThan(1000)
    }
    // The top view keeps the bounds' 4:3 aspect: 192 rows of image between two transparent bands of 32.
    const rows = Array.from({ length: W }, (_, y) => Array.from({ length: W }, (_, x) => pixel(probe.previews.z, x, y)[3]).some(Boolean))
    expect(rows.slice(0, 31).some(Boolean)).toBe(false)
    expect(rows.slice(225).some(Boolean)).toBe(false)
    expect(rows.slice(33, 223).every(Boolean)).toBe(true)
    expect(progress[progress.length - 1][0]).toBeGreaterThan(0.9)
    expect(progress.some(([, stage]) => stage === 'Reading points')).toBe(true)
  })

  it('draws each view from its + side: the nearest point wins, image axes as documented', async () => {
    const pts: TestPoint[] = [
      { x: 0, y: 0, z: 0, r: 255, g: 0, b: 0 },
      { x: 0, y: 0, z: 5, r: 0, g: 255, b: 0 },
      { x: 10, y: 10, z: 10, r: 0, g: 0, b: 255 },
    ]
    const probe = await probeScan(blobOf(plyPoints(pts, { format: 'ascii', color: 'uchar' })))
    // Along z, u = +x right and v = +y up: (0, 0) is the bottom left, where the higher (green) point hides the red.
    expect(pixel(probe.previews.z, 0, W - 1)).toEqual([0, 255, 0, 255])
    expect(pixel(probe.previews.z, W - 1, 0)).toEqual([0, 0, 255, 255])
    // Along y, u = +x and v = +z up: red at the bottom left, green above it.
    expect(pixel(probe.previews.y, 0, W - 1)).toEqual([255, 0, 0, 255])
    expect(pixel(probe.previews.y, 0, Math.floor(W - 1 - 5 * 25.6))[1]).toBe(255)
    // Along x, u = +y and v = +z up.
    expect(pixel(probe.previews.x, W - 1, 0)).toEqual([0, 0, 255, 255])
  })

  it('colours a cloud without colour by intensity, and without either by height', async () => {
    const pts = field(2000)
    const grey = await probeScan(blobOf(plyPoints(pts, { format: 'binary_little_endian', intensity: { name: 'intensity', type: 'ushort' } })))
    expect(grey.attributes).toEqual({ color: false, intensity: true, classification: false })
    expect(grey.classes).toEqual({})
    const z = grey.previews.z.pixels
    let tinted = 0
    for (let i = 0; i < z.length; i += 4) if (z[i + 3] && (z[i] !== z[i + 1] || z[i] !== z[i + 2])) tinted++
    expect(tinted).toBe(0)
    expect(drawn(grey.previews.z)).toBeGreaterThan(500)
    const plain = await probeScan(blobOf(plyPoints(pts, { format: 'binary_little_endian' })))
    expect(plain.attributes).toEqual({ color: false, intensity: false, classification: false })
    expect(plain.intensityRange).toEqual([0, 65535])
    const side = plain.previews.y.pixels
    const colours = new Set<string>()
    for (let i = 0; i < side.length; i += 4) if (side[i + 3]) colours.add(`${side[i]},${side[i + 1]},${side[i + 2]}`)
    expect(colours.size).toBeGreaterThan(20)
  })

  it('offers Y up for a PLY whose thinnest extent is not Z', async () => {
    const pts = field(500).map(p => ({ ...p, y: p.z, z: p.y }))
    expect((await probeScan(blobOf(plyPoints(pts, { format: 'ascii' })))).defaultUp).toBe('y')
  })

  it('reads a LAS: its CRS, units, Z up, a short file, and a colour format left black as no colour', async () => {
    const pts = field(3000).map(p => ({ ...p, x: p.x + 300000, y: p.y + 5000000, r: 0, g: 0, b: 0 }))
    const wkt = 'PROJCS["test",UNIT["metre",1]]'
    const bytes = lasFile(pts, { version: [1, 4], format: 7, wkt, declare: 3100, offset: [300000, 5000000, 0] })
    const probe = await probeScan(blobOf(bytes))
    expect(probe).toMatchObject({ format: 'las', kind: 'pointCloud', count: 3000, declaredCount: 3100, crs: wkt, unitsHint: 'm', defaultUp: 'z' })
    expect(probe.attributes).toEqual({ color: false, intensity: true, classification: true })
    expect(probe.bounds.min[0]).toBeGreaterThan(300000)
    const checks = scanChecks(probe, POINTS)
    expect(checks).toContain('The file has no colours: the points are drawn by height.')
    expect(checks).toContain('The file declares 3,100 points but 3,000 were read.')
    expect(checks.some(c => c.startsWith('The coordinates are 5000 km from the origin: they are moved into the asset\'s origin'))).toBe(true)
    expect(checks.some(c => c.includes('units'))).toBe(false)
    const kept = scanChecks(probe, { ...POINTS, centre: false })
    expect(kept.some(c => c.includes('are kept there'))).toBe(true)
  })

  it('reads splat captures: kind, degree, default up, scale outliers', async () => {
    const splats = testSplats(300, 2, 4)
    splats[0].scale = [3, 0.01, 0.01]
    splats[1].scale = [0.01, 5, 0.01]
    const ply = await probeScan(blobOf(splatPly(splats, 2)))
    expect(ply).toMatchObject({ format: 'ply', kind: 'splats', canBeSplats: true, canBePoints: true, count: 300, shDegree: 2, defaultUp: '-y', scaleOutliers: 2 })
    expect(ply.attributes).toEqual({ color: true, intensity: false, classification: false })
    expect(drawn(ply.previews.z)).toBeGreaterThan(50)
    const splatChecks = scanChecks(ply, { ...POINTS, kind: 'splats' })
    expect(splatChecks).toContain('2 splats are larger than a tenth of the capture: they may show as haze.')
    expect(splatChecks.some(c => c.includes('no colours'))).toBe(false)

    const dot = await probeScan(blobOf(dotSplat(splats)), { name: 'capture.splat' })
    expect(dot).toMatchObject({ format: 'splat', kind: 'splats', count: 300, shDegree: 0, defaultUp: '-y' })
    const spz = await probeScan(blobOf(spzFile(splats, { version: 3, degree: 2 })))
    expect(spz).toMatchObject({ format: 'spz', kind: 'splats', count: 300, shDegree: 2, defaultUp: 'y' })
    expect(scanChecks(spz, { ...POINTS, kind: 'splats' }).some(c => c.includes('units'))).toBe(false)
  })

  it('says a PLY mesh is not a scan, with counts only', async () => {
    const mesh = await probeScan(blobOf(plyPoints(field(3), { format: 'ascii', faces: [[0, 1, 2]] })))
    expect(mesh).toMatchObject({ kind: 'mesh', canBePoints: false, canBeSplats: false, count: 3 })
    expect(drawn(mesh.previews.x)).toBe(0)
    expect(scanChecks(mesh, POINTS)).toEqual(['PLY meshes are not imported as scans: import the file as a model.'])
  })

  it('warns of unknown units, very large clouds, and the points kept', () => {
    const probe = {
      format: 'ply', kind: 'pointCloud', canBeSplats: false, canBePoints: true, count: 60_000_000, declaredCount: 60_000_000,
      fileBytes: 1, bounds: { min: [0, 0, 0], max: [10, 10, 10] }, attributes: { color: true, intensity: false, classification: false },
      classes: {}, intensityRange: [0, 65535], shDegree: 0, unitsHint: null, defaultUp: 'z',
      previews: { x: null, y: null, z: null },
    } as unknown as ScanProbe
    const checks = scanChecks(probe, POINTS)
    expect(checks).toEqual([
      'The file does not say its units: metres are assumed.',
      '60,000,000 points make a large asset and a long build: consider keeping fewer.',
    ])
    expect(scanChecks(probe, { ...POINTS, maxPoints: 10_000_000 })).toEqual(['The file does not say its units: metres are assumed.'])
  })
})
