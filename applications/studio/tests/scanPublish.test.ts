import { beforeEach, describe, expect, it } from 'vitest'
import { encodeContainer, payloadSource, resetPayloadSources } from 'cleo'
import { packDataBinForPlay, PLAYER_CONTRACT } from '../src/features/publish/pack'
import { collectScanIds } from '../src/features/publish/buildMultiSceneAppData'
import { blobSource, bufferSource } from '../src/player/dataBinSource'
import { readDataHeader } from '../src/player/unpack'
import { installScanSources } from '../src/player/appContent'
import { runUpload } from '../src/features/assets/uploadRouter'
import { groupImportFiles } from '../src/utils/importGrouping'
import { defaultScanChoice, viewOf, type ScanImportItem } from '../src/features/scans/scanImport'

// Scans on their way through the app: from a dropped file to the review, and from the scan store into data.bin, where
// the player reads them a part at a time while the scene runs.

const parts = [new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7, 8, 9, 10, 11, 12]), new Uint8Array(0)]
const stored = () => new Blob(encodeContainer('CLEOPTS1', { version: 1, count: 1, nodes: { mask: [0], count: [1] } }, parts) as BlobPart[])

describe('scans in a published application', () => {
  beforeEach(() => resetPayloadSources())

  it('finds the scans scenes and templates show, however deep', () => {
    const out = new Map<string, 'pointCloud' | 'splats'>()
    collectScanIds({ type: 'node', children: [
      { type: 'pointCloud', pointCloudId: 'site', children: [{ type: 'splats', splatsId: 'room' }] },
      { type: 'pointCloud', pointCloudId: '' },
      // A name in other data is not a node.
      { type: 'model', pointCloudId: 'no' },
    ] }, out)
    expect([...out]).toEqual([['site', 'pointCloud'], ['room', 'splats']])
  })

  it('packs a node\'s own scan whatever its old URL fields said, and every scan of a Volume Scan\'s sequence', () => {
    const out = new Map<string, 'pointCloud' | 'splats' | 'volumeScan'>()
    collectScanIds({ type: 'node', children: [
      // Retired fields: ignored, so its own asset is packed like any other.
      { type: 'splats', splatsId: 'room', contentSource: 'url', contentUrl: 'https://data.test/room.cgspl' },
      { type: 'volumeScan', volumeId: 'head', animate: true, volumeSequence: ['beat1', 'beat2', '', 7] },
    ] }, out)
    expect([...out]).toEqual([['room', 'splats'], ['head', 'volumeScan'], ['beat1', 'volumeScan'], ['beat2', 'volumeScan']])
  })

  for (const kind of ['blob', 'buffer'] as const) {
    it(`packs a stored scan and reads its parts one at a time from a ${kind} source`, async () => {
      const { buffer } = await packDataBinForPlay({ scenes: {}, scans: [{ kind: 'pointCloud', id: 'site', blob: stored() }] })
      const source = kind === 'blob' ? blobSource(new Blob([buffer])) : bufferSource(buffer)
      const header = await readDataHeader(source)
      expect(header.manifest.contract).toBe(PLAYER_CONTRACT)
      const scan = header.manifest.scans![0]
      expect(scan).toMatchObject({ kind: 'pointCloud', id: 'site', header: { version: 1, count: 1 } })
      // The part table is the chunk references now.
      expect((scan.header as any).parts).toBeUndefined()
      expect(scan.parts.map(p => p.l)).toEqual([4, 8, 0])

      installScanSources({ source, header, claimed: new Set() }, header.manifest)
      const before = source.stats.requests
      const payload = await payloadSource('pointCloud', 'site')
      expect(source.stats.requests).toBe(before) // the header came with the manifest: nothing read yet
      expect([...await payload!.read(1)]).toEqual([5, 6, 7, 8, 9, 10, 11, 12])
      expect([...await payload!.read(0)]).toEqual([1, 2, 3, 4])
      await expect(payload!.read(9)).rejects.toThrow(/no part 9/)
      expect(await payloadSource('splats', 'site')).toBeNull()
    })
  }

  it('refuses a stored payload that is not what its record says', async () => {
    await expect(packDataBinForPlay({ scenes: {}, scans: [{ kind: 'splats', id: 'x', blob: stored() }] })).rejects.toThrow(/CLEOSPL1/)
  })
})

describe('dropping scan files', () => {
  const file = (name: string) => new File(['x'], name)

  it('sends every scan to the review and leaves the rest of the drop to its own', async () => {
    const seen: Record<string, string[]> = {}
    const note = (k: string) => async (files: File[]) => { seen[k] = files.map(f => f.name) }
    await runUpload([file('site.LAZ'), file('room.ply'), file('hall.spz'), file('sit.splat'), file('crate.glb')], {
      importModelFiles: note('models'), importScans: note('scans'), emit: () => {},
    })
    expect(seen.scans).toEqual(['site.LAZ', 'room.ply', 'hall.spz', 'sit.splat'])
    expect(seen.models).toEqual(['crate.glb'])
  })

  it('sends a PLY with faces to the model import, with its texture, and a PLY of points or splats to the review', async () => {
    const ply = (name: string, elements: string) => new File([`ply\nformat binary_little_endian 1.0\ncomment TextureFile statue.jpg\n${elements}end_header\n`], name)
    const mesh = ply('statue.ply', 'element vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\n')
    const points = ply('site.ply', 'element vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 0\nproperty list uchar int vertex_indices\n')
    const splats = ply('room.ply', 'element vertex 1\nproperty float x\nproperty float y\nproperty float z\nproperty float f_dc_0\nproperty float opacity\nproperty float scale_0\nproperty float rot_0\n')
    const seen: Record<string, string[]> = {}
    const note = (k: string) => async (files: File[]) => { seen[k] = files.map(f => f.name) }
    await runUpload([mesh, points, splats], { importModelFiles: note('models'), importScans: note('scans'), emit: () => {} })
    expect(seen.scans).toEqual(['site.ply', 'room.ply'])
    expect(seen.models).toEqual(['statue.ply'])
    // The mesh is a model bundle like any other, and takes the image beside it for its texture.
    expect(groupImportFiles([mesh, file('statue.jpg')]).map(b => b.files.map(f => f.name))).toEqual([['statue.ply', 'statue.jpg']])
  })

  const item = (probe: Partial<ScanImportItem['probe']>, name = 'Quarry.las'): ScanImportItem => ({
    file: file(name), previews: { x: '', y: '', z: '' },
    probe: { kind: 'pointCloud', defaultUp: 'z', unitsHint: 'usft', canBePoints: true, canBeSplats: false, ...probe } as ScanImportItem['probe'],
  })

  it('starts the review from what the file says', () => {
    expect(defaultScanChoice(item({}))).toMatchObject({ name: 'Quarry', kind: 'pointCloud', up: 'z', units: 'usft', centre: true, maxPoints: null })
    expect(defaultScanChoice(item({ kind: 'splats', defaultUp: '-y', unitsHint: null }, 'room.ply'))).toMatchObject({ name: 'room', kind: 'splats', up: '-y', units: 'm' })
  })

  it('shows the side of the file that is up for each up axis', () => {
    expect(viewOf('z', 'top').raster).toBe('z')
    expect(viewOf('z', 'front')).toEqual({ raster: 'y' })
    expect(viewOf('y', 'front')).toEqual({ raster: 'z' })
    // A capture whose up is -Y stands on its head in the file: shown turned over.
    expect(viewOf('-y', 'front')).toEqual({ raster: 'z', transform: 'scaleY(-1)' })
  })
})
