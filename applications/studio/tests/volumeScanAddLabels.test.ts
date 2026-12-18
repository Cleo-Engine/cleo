import { describe, expect, it } from 'vitest'
import { openContainer, blobRangeReader, VOLUME_MAGIC, type VolumeHeader } from 'cleo'
import { buildVolume, probeVolumes } from '../src/utils/scans/volume/volumeImport'
import { addVolumeLabels } from '../src/utils/scans/volume/addLabels'
import { fileOf, gzip, niftiBytes } from './support/volumeScanFixtures'

// Add labels… on a volume scan asset: label files imported apart from their scan, fitted to its grid and written
// into its payload. Labels added afterwards must make the very asset an import of the scan with them makes.

const DIMS: [number, number, number] = [16, 16, 8]
const COUNT = DIMS[0] * DIMS[1] * DIMS[2]
const ramp = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i))
const SFORM: [number[], number[], number[]] = [[-1.25, 0, 0, 10], [0, -1.25, 0, 20], [0, 0, 1.5, 30]]

const mri = () => fileOf(gzip(niftiBytes({ dims: DIMS, values: ramp(COUNT, i => (i * 37) % 900), sform: SFORM })), 'la_003.nii.gz', 'Task02/imagesTr/la_003.nii.gz')
const labelFile = (datatype: 2 | 16 = 2) => fileOf(gzip(niftiBytes({
  dims: DIMS, values: ramp(COUNT, i => (i % 16 > 4 && i % 16 < 11 ? 1 : 0)), datatype, sform: SFORM,
})), 'la_003.nii.gz', 'Task02/labelsTr/la_003.nii.gz')
const dataset = () => fileOf(JSON.stringify({ labels: { 0: 'background', 1: 'left atrium' } }), 'dataset.json', 'Task02/dataset.json')

/** A scan imported alone, as Size and Precision chose: its stored payload. */
async function importAlone(shrink: [number, number, number] = [1, 1, 1]): Promise<Blob> {
  const { probes } = await probeVolumes([mri()])
  return (await buildVolume(probes[0].token, { name: 'la_003', precision: 16, shrink, labels: false })).blob
}

async function headerOf(blob: Blob): Promise<VolumeHeader> {
  return (await openContainer<VolumeHeader>(VOLUME_MAGIC, blobRangeReader(blob))).header
}

describe('adding labels to a volume scan asset', () => {
  it('makes the asset an import of the scan with its labels makes, byte for byte', async () => {
    for (const shrink of [[1, 1, 1], [2, 2, 2]] as [number, number, number][]) {
      const { probes } = await probeVolumes([mri(), labelFile(), dataset()])
      const together = await buildVolume(probes[0].token, { name: 'la_003', precision: 16, shrink, labels: true })
      const added = await addVolumeLabels(await importAlone(shrink), [labelFile(), dataset()])
      expect(added.header.labels.map(l => l.name)).toEqual(['Left atrium'])
      expect(added.source).toBe('la_003.nii.gz')
      expect(added.skipped).toEqual([])
      const a = new Uint8Array(await added.blob.arrayBuffer()), b = new Uint8Array(await together.blob.arrayBuffer())
      expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
    }
  })

  it('takes labels stored as floats, and replaces the labels a scan had', async () => {
    const once = await addVolumeLabels(await importAlone(), [labelFile(16)])
    expect(once.header.labels.map(l => l.name)).toEqual(['Label 1'])
    const masks = ['wall', 'pool'].map((name, k) => fileOf(niftiBytes({ dims: DIMS, values: ramp(COUNT, i => (i % 2 === k ? 1 : 0)), datatype: 2, sform: SFORM }), `${name}.nii.gz`))
    const twice = await addVolumeLabels(once.blob, masks)
    expect(twice.header.labels.map(l => l.name)).toEqual(['Wall', 'Pool'])
    expect(twice.source).toBe('2 masks in the files given')
    expect((await headerOf(twice.blob)).labels.map(l => l.name)).toEqual(['Wall', 'Pool'])
  })

  it('refuses labels on another grid, and files that are not labels', async () => {
    const scan = await importAlone()
    const other = fileOf(niftiBytes({ dims: [8, 8, 8], values: ramp(512, () => 1), datatype: 2 }), 'other.nii.gz', 'labelsTr/other.nii.gz')
    await expect(addVolumeLabels(scan, [other])).rejects.toThrow(/other\.nii\.gz is 8 × 8 × 8 voxels .*not on the scan's grid \(16 × 16 × 8/)
    const shifted = fileOf(niftiBytes({ dims: DIMS, values: ramp(COUNT, () => 1), datatype: 2, sform: [[-1.25, 0, 0, 60], SFORM[1], SFORM[2]] }), 'shifted.nii.gz')
    await expect(addVolumeLabels(scan, [shifted])).rejects.toThrow(/not on the scan's grid/)
    await expect(addVolumeLabels(scan, [mri()])).rejects.toThrow(/not labels/)
  })
})
