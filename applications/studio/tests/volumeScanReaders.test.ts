import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readNifti } from '../src/utils/scans/volume/nifti'
import { readNrrd, readNrrdHeader, nrrdDataFile } from '../src/utils/scans/volume/nrrd'
import { readDicom, numberOf, textOf, DICOM_TAGS } from '../src/utils/scans/volume/dicom/part10'
import { readSeries } from '../src/utils/scans/volume/dicom/series'
import { decodeRle } from '../src/utils/scans/volume/dicom/rle'
import { decodeJpegLossless } from '../src/utils/scans/volume/dicom/jpegLossless'
import { decodeWithModule } from '../src/utils/scans/volume/dicom/codecs'
import { datasetLabelNames, labelNameOf, MaskMerger, pairLabels, sortLabels, type ReadImage } from '../src/utils/scans/volume/labels'
import { buildVolume, probeVolumes, releaseVolumes } from '../src/utils/scans/volume/volumeImport'
import { gzip, dicomBytes, fileOf, int16Bytes, jpegLosslessEncode, niftiBytes, nrrdBytes, rleEncode16 } from './support/volumeScanFixtures'

// The volume scan import's readers: NIfTI, NRRD, DICOM (its syntaxes, its pixel codings, its series), the labels that
// go with a scan, and the probe and build the import worker runs, patient details never kept.

const ramp = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i))

describe('NIfTI', () => {
  it('reads the voxels, the sform (turned to the patient frame) and the scale', () => {
    const values = ramp(4 * 3 * 2, i => i * 10 - 100)
    const bytes = niftiBytes({ dims: [4, 3, 2], values, sform: [[-2, 0, 0, 10], [0, -2, 0, 20], [0, 0, 3, 30]], slope: 2, intercept: 5 })
    const image = readNifti(bytes)
    expect(image.dims).toEqual([4, 3, 2])
    expect(image.spacing).toEqual([2, 2, 3])
    // RAS -2 along x is LPS +2, and the origin's x and y change sign.
    expect([image.toPatient[0], image.toPatient[5], image.toPatient[10]]).toEqual([2, 2, 3])
    expect([image.toPatient[12], image.toPatient[13], image.toPatient[14]]).toEqual([-10, -20, 30])
    expect(image.values[0]).toBe(-100 * 2 + 5)
    expect(image.values[23]).toBe(130 * 2 + 5)
    expect(image.integer).toBe(false)
  })

  it('keeps 16-bit values as they are when nothing scales them, and refuses a two-file image', () => {
    const image = readNifti(niftiBytes({ dims: [2, 2, 2], values: ramp(8, i => i), pixdim: [0.5, 0.5, 1] }))
    expect(image.values).toBeInstanceOf(Int16Array)
    expect(image.integer).toBe(true)
    expect(image.spacing).toEqual([0.5, 0.5, 1])
    const twoFile = niftiBytes({ dims: [1, 1, 1], values: [0] })
    twoFile.set([0x6e, 0x69, 0x31, 0], 344)
    expect(() => readNifti(twoFile)).toThrow(/separate \.img/)
  })
})

describe('NRRD', () => {
  it('reads an attached gzipped NRRD in its space, and a segmentation\'s names', async () => {
    const values = ramp(8, i => i)
    const bytes = nrrdBytes({
      type: 'short', dimension: '3', sizes: '2 2 2', encoding: 'gzip', endian: 'little', space: 'right-anterior-superior',
      'space directions': '(1.5,0,0) (0,1.5,0) (0,0,2)', 'space origin': '(5,6,7)',
    }, { Segment0_Name: 'Liver', Segment0_LabelValue: '3', Segment0_Color: '1 0 0' }, gzip(int16Bytes(values)))
    const header = readNrrdHeader(bytes)
    expect(nrrdDataFile(header)).toBeNull()
    const image = await readNrrd(header, bytes.subarray(header.dataStart))
    expect(image.dims).toEqual([2, 2, 2])
    expect(image.toPatient[0]).toBe(-1.5)
    expect([image.toPatient[12], image.toPatient[13], image.toPatient[14]]).toEqual([-5, -6, 7])
    expect(Array.from(image.values)).toEqual(values)
    expect(image.labels).toEqual([{ value: 3, name: 'Liver', colour: [1, 0, 0] }])
  })

  it('names a detached header\'s data file', () => {
    const header = readNrrdHeader(nrrdBytes({ type: 'uchar', dimension: '3', sizes: '1 1 1', encoding: 'raw', 'data file': 'scan.raw' }, {}, null))
    expect(nrrdDataFile(header)).toBe('scan.raw')
  })
})

describe('DICOM', () => {
  it('reads the wanted elements only, stepping over a nested sequence, in explicit and implicit VR', async () => {
    for (const implicit of [false, true]) {
      const image = await readDicom(dicomBytes({ rows: 2, columns: 3, samples: ramp(6, i => i), implicit, patientName: 'Jane^Example', window: [40, 400] }))
      expect(numberOf(image, DICOM_TAGS.rows)).toBe(2)
      expect(numberOf(image, DICOM_TAGS.columns)).toBe(3)
      expect(textOf(image, DICOM_TAGS.modality)).toBe('CT')
      expect(numberOf(image, DICOM_TAGS.windowWidth)).toBe(400)
      // Neither the patient's name nor the one in the sequence is among what was read.
      expect(JSON.stringify([...image.values.values()])).not.toMatch(/Jane|Secret|ID-0042/)
      expect(image.pixels?.byteLength).toBe(12)
    }
  })

  it('decodes RLE and lossless JPEG pixels', async () => {
    const samples = new Uint16Array(ramp(64, i => (i % 7) * 300 + (i > 40 ? 9000 : 0)))
    expect(Array.from(decodeRle(rleEncode16(samples), 64, 16))).toEqual(Array.from(samples))
    const frame = decodeJpegLossless(jpegLosslessEncode(samples, 8, 8, 16))
    expect([frame.width, frame.height]).toEqual([8, 8])
    expect(Array.from(frame.samples)).toEqual(Array.from(samples))
    for (const coding of ['rle', 'jpegLossless'] as const) {
      const image = await readDicom(dicomBytes({ rows: 8, columns: 8, samples, coding }))
      expect(image.coding).toBe(coding)
      expect(image.fragments?.length).toBe(1)
    }
  })

  it('decodes JPEG-LS and JPEG 2000 through their WebAssembly decoders', async () => {
    const require = createRequire(import.meta.url)
    const samples = new Uint16Array(ramp(64 * 64, i => (i * 37) % 4000))
    const shape = { rows: 64, columns: 64, bitsAllocated: 16, bitsStored: 16, signed: false }
    for (const [pkg, kind, Encoder] of [['@cornerstonejs/codec-charls', 'jpegLs', 'JpegLSEncoder'], ['@cornerstonejs/codec-openjpeg', 'jpeg2000', 'J2KEncoder']] as const) {
      const factory = require(`${pkg}/wasmjs`) as CleoWasmFactory
      const wasm = require.resolve(`${pkg}/wasm`)
      const module = await factory({ locateFile: () => wasm })
      const encoder = new module[Encoder]!()
      encoder.getDecodedBuffer({ width: 64, height: 64, bitsPerSample: 16, componentCount: 1, isSigned: false }).set(new Uint8Array(samples.buffer))
      if (kind === 'jpeg2000') encoder.setQuality?.(true, 0)
      encoder.encode()
      const encoded = encoder.getEncodedBuffer().slice()
      encoder.delete()
      expect(Array.from(decodeWithModule(module, kind, encoded, shape))).toEqual(Array.from(samples))
    }
  }, 60_000)

  it('orders a series by position, scales it, and says what is odd about it', async () => {
    const slice = (z: number, instance: number, extra: Partial<Parameters<typeof dicomBytes>[0]> = {}) => ({
      image: undefined as unknown, file: instance, folder: 'patient/CT_CHEST', bytes: dicomBytes({
        rows: 2, columns: 2, samples: [z, z + 1, z + 2, z + 3], position: [0, 0, z], instance, intercept: -1024, pixelSpacing: [0.5, 0.75], ...extra,
      }),
    })
    const raw = [slice(6, 4), slice(0, 1), slice(4, 3), slice(2, 2, { burnedIn: true })]
    const slices = await Promise.all(raw.map(async r => ({ image: await readDicom(r.bytes), file: r.file, folder: r.folder })))
    const { series, skipped } = await readSeries(slices)
    expect(skipped).toEqual([])
    expect(series.length).toBe(1)
    const s = series[0]
    expect(s.name).toBe('CT_CHEST')
    expect(s.grid.dims).toEqual([2, 2, 4])
    expect(s.grid.spacing).toEqual([0.75, 0.5, 2])
    expect(s.grid.unit).toBe('HU')
    expect(s.grid.values).toBeInstanceOf(Int16Array)
    // In order along z, each slice's first sample its z less 1024.
    expect([0, 1, 2, 3].map(k => s.grid.values[k * 4])).toEqual([-1024, -1022, -1020, -1018])
    expect(s.files).toEqual([1, 2, 3, 4])
    expect(s.warnings.join(' ')).toMatch(/burned into/)

    // Uneven slices and a tilted gantry are said.
    const tilted = await Promise.all([slice(0, 1), slice(2, 2), slice(7, 3)].map(async (r, k) => {
      const bytes = dicomBytes({ rows: 2, columns: 2, samples: [0, 0, 0, 0], position: [0, k * 1.5, [0, 2, 7][k]], instance: k + 1 })
      return { image: await readDicom(bytes), file: k, folder: '' }
    }))
    const odd = (await readSeries(tilted)).series[0]
    expect(odd.warnings.join(' ')).toMatch(/unevenly spaced/)
    expect(odd.warnings.join(' ')).toMatch(/tilted/)
  })
})

describe('labels', () => {
  const image = (name: string, folder: string, values: number[], extra: Partial<ReadImage> = {}): ReadImage => ({
    file: 0, name, folder, dims: [2, 2, 1], toPatient: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    values: Int16Array.from(values), integer: true, saysLabels: false, labels: [], ...extra,
  })

  it('tells labels from scans, names them, and pairs them by name and grid', () => {
    expect(labelNameOf('adrenal_gland_left')).toBe('Adrenal gland left')
    expect([...datasetLabelNames({ labels: { 0: 'background', 1: 'spleen' } })]).toEqual([[1, 'spleen']])
    expect([...datasetLabelNames({ labels: { background: 0, liver: 1, tumour: 2 } })]).toEqual([[1, 'liver'], [2, 'tumour']])
    const scan = image('spleen_10.nii.gz', 'Task09/imagesTr', [-1000, 50, 60, 900])
    const label = image('spleen_10.nii.gz', 'Task09/labelsTr', [0, 1, 1, 0])
    const { scans, labels } = sortLabels([scan, label], new Map([[1, 'spleen']]))
    expect(scans).toEqual([scan])
    expect(labels[0].defs).toEqual([{ value: 1, name: 'Spleen', colour: labels[0].defs[0].colour }])
    const { pairs, unpaired } = pairLabels(scans, labels)
    expect(pairs.get(scan)).toBe(labels[0])
    expect(unpaired).toEqual([])
  })

  it('merges a folder of masks into one grid, a label a mask', () => {
    const merger = new MaskMerger('s0011/segmentations')
    merger.add(image('liver.nii.gz', 's0011/segmentations', [1, 1, 0, 0]))
    merger.add(image('spleen.nii.gz', 's0011/segmentations', [0, 0, 0, 1]))
    merger.add({ ...image('odd.nii.gz', 's0011/segmentations', [1]), dims: [1, 1, 1] })
    const grid = merger.result()!
    expect(Array.from(grid.labels)).toEqual([1, 1, 0, 2])
    expect(grid.defs.map(d => d.name)).toEqual(['Liver', 'Spleen'])
    expect(grid.stem).toBe('s0011')
    expect(merger.skipped).toEqual(['odd.nii.gz is on another grid'])
  })
})

describe('probing and building volume files', () => {
  it('finds each scan with its labels, holds it, and builds it without a word of patient text', async () => {
    const values = ramp(16 * 16 * 8, i => ((i % 16) - 10) * 100)
    const ct = fileOf(gzip(niftiBytes({ dims: [16, 16, 8], values, pixdim: [1, 1, 2], description: 'Jane Example' })), 'ct.nii.gz', 'case1/ct.nii.gz')
    const masks = ['liver', 'spleen'].map((organ, k) => fileOf(niftiBytes({ dims: [16, 16, 8], values: ramp(16 * 16 * 8, i => (i % 2 === k ? 1 : 0)), datatype: 2, pixdim: [1, 1, 2] }),
      `${organ}.nii.gz`, `case1/segmentations/${organ}.nii.gz`))
    const series = ramp(3, z => fileOf(dicomBytes({ rows: 4, columns: 4, samples: ramp(16, i => i + z), position: [0, 0, z * 2], instance: z + 1, patientName: 'Jane^Example' }),
      `IM${z}`, `dicom/IM${z}`))
    const { probes, skipped } = await probeVolumes([ct, ...masks, ...series, fileOf('{}', 'notes.txt')])
    expect(skipped).toEqual([])
    expect(probes.map(p => p.format).sort()).toEqual(['dicom', 'nifti'])
    const nifti = probes.find(p => p.format === 'nifti')!
    expect(nifti.name).toBe('ct')
    expect(nifti.unit).toBe('HU')
    expect(nifti.labels.map(l => l.name)).toEqual(['Liver', 'Spleen'])
    expect(nifti.labelSource).toBe('2 masks in segmentations')
    expect(nifti.previews.front.width).toBeGreaterThan(0)
    const dicom = probes.find(p => p.format === 'dicom')!
    expect(dicom.dims).toEqual([4, 4, 3])
    expect(dicom.privacy).toMatch(/not read/)

    for (const probe of probes) {
      const { blob, header } = await buildVolume(probe.token, { name: probe.name, precision: 16, shrink: [1, 1, 1], labels: true })
      const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()))
      expect(text).not.toMatch(/Jane|Example|Secret|ID-0042/)
      expect(header.dims).toEqual(probe.dims)
    }
    // Built: let go of.
    await expect(buildVolume(nifti.token, { name: 'x', precision: 8, shrink: [1, 1, 1], labels: false })).rejects.toThrow(/import its files again/)
    releaseVolumes(['none'])
  })
})
