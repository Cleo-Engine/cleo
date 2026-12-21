import { beforeEach, describe, expect, it } from 'vitest'
import { encodeVolume, payloadSource, resetPayloadSources, volumeContainer, VolumeScanNode, VOLUME_MAGIC } from 'cleo'
import { packDataBinForPlay } from '../src/features/publish/pack'
import { collectScanIds } from '../src/features/publish/buildMultiSceneAppData'
import { bufferSource } from '../src/player/dataBinSource'
import { readDataHeader } from '../src/player/unpack'
import { installScanSources } from '../src/player/appContent'
import { runUpload, volumeFilesOf } from '../src/features/assets/uploadRouter'
import { kindOfExt, KIND_EXT, KIND_LABEL } from '../src/utils/vfs'
import { SCAN_FILE_EXT, SCAN_MAGIC, VOLUME_SCAN_DRAG_MIME } from '../src/utils/scanAssets'
import { scanNodeFor, scanOfDrop, fitCropToScan, cropIsDefault } from '../src/utils/scanNodes'
import { edgesOfScene, walkRefs } from '../src/utils/assetEdges'
import { buildSceneRefs } from '../src/utils/references'
import { Scene } from 'cleo'
import { scanOfRel, scanRel } from '../src/utils/folder/layout'
import { ADD_ITEMS } from '../src/features/sceneInspector/addCatalog'
import { FEATURE_ADD_ITEMS } from '../src/features/projectFeatures/featureUi'
import { autoShrink, defaultVolumeChoice, gpuBytes, type VolumeImportItem } from '../src/features/volumeScans/volumeImportRequest'
import type { VolumeProbe } from '../src/utils/scans/volume/volumeTypes'
import { dicomBytes, fileOf, niftiBytes } from './support/volumeScanFixtures'

// Volume scans as Studio keeps them: an asset kind of their own beside the other scans, dropped into a scene as a
// Volume Scan node, packed into data.bin, read there a part at a time, and what a drop of volume files is routed as.

const tiny = () => encodeVolume({
  dims: [4, 4, 4], spacing: [1, 1, 1], toPatient: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  values: Int16Array.from({ length: 64 }, (_, i) => i * 10 - 300), labels: null, labelDefs: [], modality: 'CT', unit: 'HU', windows: [],
}, { precision: 16, shrink: [1, 1, 1] })

describe('the volume scan asset kind', () => {
  it('has an extension, a payload file and a container magic of its own', () => {
    expect(KIND_EXT.volumeScan).toBe('.volumescan')
    expect(kindOfExt('.volumescan')).toBe('volumeScan')
    expect(KIND_LABEL.volumeScan).toBe('volume scan')
    expect(SCAN_MAGIC.volumeScan).toBe(VOLUME_MAGIC)
    expect(SCAN_FILE_EXT.volumeScan).toBe('.cgvol')
    expect(scanOfRel(scanRel('abc', 'volumeScan'))).toEqual({ id: 'abc', kind: 'volumeScan' })
  })

  it('is placed by a drop as a Volume Scan node, and the node links its asset', async () => {
    const drop = scanOfDrop({ getData: (t: string) => (t === VOLUME_SCAN_DRAG_MIME ? 'ct1' : '') })
    expect(drop).toEqual({ kind: 'volumeScan', id: 'ct1' })
    const node = scanNodeFor('volumeScan', 'ct1', 'Chest CT') as VolumeScanNode
    expect(node).toBeInstanceOf(VolumeScanNode)
    expect(node.volumeId).toBe('ct1')
    const linked: any[] = []
    walkRefs(await node.serialize(), linked)
    expect(JSON.stringify(linked)).toContain('ct1')
    const scene = new Scene()
    scene.root.addChild(node)
    const refs = buildSceneRefs(scene)
    expect(refs.volumeScanIds).toEqual(['ct1'])
    expect(edgesOfScene(refs as any).map(e => `${e.to.kind}:${e.to.id}`)).toContain('volumeScan:ct1')
    expect(cropIsDefault(node)).toBe(true)
    expect(fitCropToScan(node)).toBe(false) // no header read yet
  })

  it('is an Add item of the Data group, offered with its feature', () => {
    const item = ADD_ITEMS.find(i => i.id === 'volumeScan')
    expect(item).toMatchObject({ category: 'data', dimension: '3D', placeable: false })
    expect(FEATURE_ADD_ITEMS.volumeScans).toEqual(['volumeScan'])
  })
})

describe('volume scans in a published application', () => {
  beforeEach(() => resetPayloadSources())

  it('are found in scenes and packed, and their parts read back one at a time', async () => {
    const out = new Map()
    collectScanIds({ type: 'node', children: [{ type: 'volumeScan', volumeId: 'ct1' }, { type: 'volumeScan', volumeId: '' }] }, out)
    expect([...out]).toEqual([['ct1', 'volumeScan']])

    const encoded = tiny()
    const blob = new Blob(volumeContainer(encoded) as BlobPart[])
    const { buffer } = await packDataBinForPlay({ scenes: {}, scans: [{ kind: 'volumeScan', id: 'ct1', blob }] })
    const source = bufferSource(buffer)
    const header = await readDataHeader(source)
    const scan = header.manifest.scans![0]
    expect(scan).toMatchObject({ kind: 'volumeScan', id: 'ct1', header: { version: 1, dims: [4, 4, 4] } })
    installScanSources({ source, header, claimed: new Set() }, header.manifest)
    const payload = await payloadSource('volumeScan', 'ct1')
    expect([...await payload!.read(0)]).toEqual([...encoded.parts[0]])
  })
})

describe('dropping volume files', () => {
  it('sends NIfTI, NRRD and DICOM (with or without an extension) to their import, together, and the rest on', async () => {
    const nifti = fileOf(niftiBytes({ dims: [1, 1, 1], values: [0] }), 'ct.nii.gz')
    const slice = fileOf(dicomBytes({ rows: 1, columns: 1, samples: [0] }), 'IM0001')
    const notDicom = fileOf('hello', 'README')
    const dataset = fileOf('{"labels":{}}', 'dataset.json')
    expect((await volumeFilesOf([nifti, slice, notDicom, dataset])).map(f => f.name)).toEqual(['ct.nii.gz', 'IM0001', 'dataset.json'])
    const seen: Record<string, string[]> = {}
    const note = (k: string) => async (files: File[]) => { seen[k] = files.map(f => f.name) }
    await runUpload([nifti, slice, new File(['x'], 'crate.glb')], { importModelFiles: note('models'), importVolumes: note('volumes'), emit: () => {} })
    expect(seen.volumes).toEqual(['ct.nii.gz', 'IM0001'])
    expect(seen.models).toEqual(['crate.glb'])
  })
})

describe('the volume review', () => {
  const probe = (dims: [number, number, number], labels = 0): VolumeProbe => ({
    token: 't', name: 'scan', format: 'nifti', files: [0], dims, spacing: [1, 1, 1], modality: 'CT', unit: 'HU', range: [-1000, 1000],
    windows: [], labels: Array.from({ length: labels }, (_, i) => ({ value: i + 1, name: `L${i}`, colour: [1, 1, 1] as [number, number, number] })),
    labelSource: null, previews: { front: { width: 1, height: 1, pixels: new Uint8ClampedArray(4) }, side: { width: 1, height: 1, pixels: new Uint8ClampedArray(4) }, top: { width: 1, height: 1, pixels: new Uint8ClampedArray(4) } },
    warnings: [], privacy: null,
  })
  const item = (p: VolumeProbe): VolumeImportItem => ({ probe: p, previews: { front: '', side: '', top: '' } })

  it('keeps a scan as read when it fits, and makes it smaller until it does', () => {
    expect(defaultVolumeChoice(item(probe([512, 512, 400], 3)))).toMatchObject({ precision: 16, labels: true, shrink: [1, 1, 1] })
    expect(gpuBytes(probe([512, 512, 400], 3), { precision: 16, shrink: [1, 1, 1], labels: true })).toBe(512 * 512 * 400 * 3)
    // Past the budget (512 MB) at 16-bit: halved.
    expect(autoShrink(probe([1024, 1024, 600]), 16, false, { max3D: 2048, budgetBytes: 512 * 1024 * 1024 })).toEqual([2, 2, 2])
    // Past the device's 3D textures: smaller until every side fits.
    expect(autoShrink(probe([600, 600, 3000]), 8, false, { max3D: 2048, budgetBytes: 4e9 })).toEqual([2, 2, 2])
  })
})
