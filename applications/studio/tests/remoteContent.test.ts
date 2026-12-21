import { describe, expect, it } from 'vitest'
import { openContainer, blobRangeReader } from 'cleo'
import {
  GrowingFile, PreviewSample, buildPreview, buildRawScan, nameOfUrl, rawFileKind, readsWhileDownloading, sampleRecords,
} from '../src/player/remote/rawScanBuild'
import { blobOf, lasFile, plyPoints, splatPly, testSplats, type TestPoint } from './support/scanFixtures'

// Raw captures read by URL and built in the player: read while they still download, sampled for a preview, then
// probed and built like an import.

const points = (n: number): TestPoint[] => Array.from({ length: n }, (_, i) => ({
  x: (i % 50) * 0.1, y: Math.floor(i / 50) * 0.1, z: (i % 7) * 0.05, r: i % 256, g: 128, b: 255 - (i % 256), intensity: i % 1000, classification: 2 + (i % 3),
}))

/** A growing file fed `bytes` in pieces of `step`, one piece a tick. */
function trickle(bytes: Uint8Array, step: number): GrowingFile {
  const file = new GrowingFile(bytes.byteLength)
  void (async () => {
    for (let o = 0; o < bytes.byteLength; o += step) {
      await new Promise(r => setTimeout(r, 0))
      file.append(bytes.slice(o, o + step))
    }
    file.finish()
  })()
  return file
}

describe('a file that is still arriving', () => {
  it('answers a read once its bytes are in, and reads like a Blob', async () => {
    const bytes = new Uint8Array(1000).map((_, i) => i & 255)
    const file = trickle(bytes, 64)
    expect(file.received).toBeLessThan(1000)
    const head = await file.bytes(900, 910)
    expect([...head]).toEqual([...bytes.subarray(900, 910)])
    const blob = file.asBlob()
    expect(blob.size).toBe(1000)
    expect([...new Uint8Array(await blob.slice(10, 20).arrayBuffer())]).toEqual([...bytes.subarray(10, 20)])
    await file.whenDone()
    expect(file.blob().size).toBe(1000)
  })

  it('fails its waiting reads when the download fails', async () => {
    const file = new GrowingFile(100)
    const read = file.bytes(0, 50)
    file.fail(new Error('connection lost'))
    await expect(read).rejects.toThrow('connection lost')
  })

  it('names the file in an address, for its extension', () => {
    expect(nameOfUrl('https://data.test/scans/room%201.ply?sig=1#x')).toBe('room 1.ply')
    expect(readsWhileDownloading('ply')).toBe(true)
    expect(readsWhileDownloading('laz')).toBe(false)
  })
})

describe('the preview of what has arrived', () => {
  it('samples a PLY of points as it downloads, evenly, and builds a preview from the sample', async () => {
    const bytes = plyPoints(points(5000), { format: 'binary_little_endian', color: 'uchar', intensity: { name: 'intensity', type: 'ushort' }, classification: 'classification' })
    const file = trickle(bytes, 4096)
    const { format, splats } = await rawFileKind(file.asBlob(), 'site.ply')
    expect(format).toBe('ply')
    expect(splats).toBe(false)
    const sample = new PreviewSample('points', 1000)
    let up: string | null = 'unset'
    await sampleRecords(file.asBlob(), format, 'pointCloud', sample, f => { up = f.up })
    expect(up).toBeNull()
    expect(sample.seen).toBe(5000)
    expect(sample.kept).toBe(1000)
    const preview = await buildPreview(sample, { kind: 'pointCloud', up: 'z', centre: false }, { up: null, units: null })
    const opened = await openContainer<{ count: number }>('CLEOPTS1', blobRangeReader(preview.blob))
    expect(opened.header.count).toBe(1000)
  })

  it('samples a splat PLY into a .splat preview, built as splats', async () => {
    const bytes = splatPly(testSplats(800, 1), 1)
    const sample = new PreviewSample('splats', 300)
    await sampleRecords(blobOf(bytes), 'ply', 'splats', sample, () => {})
    expect(sample.kept).toBe(300)
    const preview = await buildPreview(sample, { kind: 'splats', up: 'auto', centre: true }, { up: '-y', units: null })
    const opened = await openContainer<{ count: number; shDegree: number }>('CLEOSPL1', blobRangeReader(preview.blob))
    expect(opened.header.count).toBeGreaterThan(0)
    expect(opened.header.shDegree).toBe(0)
  })
})

describe('building a raw file', () => {
  it('builds a LAS into a point cloud, its up axis the format\'s own', async () => {
    const bytes = lasFile(points(300), { version: [1, 2], format: 2 })
    const { built, decision } = await buildRawScan(blobOf(bytes), 'yard.las', { kind: 'pointCloud', up: 'auto', centre: true }, () => {})
    expect(decision.up).toBe('z')
    expect((built.header as { count: number }).count).toBe(300)
  })

  it('refuses to build points as splats, and a mesh at all', async () => {
    const bytes = plyPoints(points(10), { format: 'binary_little_endian' })
    await expect(buildRawScan(blobOf(bytes), 'site.ply', { kind: 'splats', up: 'auto', centre: true }, () => {}))
      .rejects.toThrow(/holds points, not Gaussian splats/)
    const mesh = plyPoints(points(3), { format: 'binary_little_endian', faces: [[0, 1, 2]] })
    await expect(rawFileKind(blobOf(mesh), 'chair.ply')).rejects.toThrow(/mesh, not a scan/)
  })
})
