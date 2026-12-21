// Model-import jobs, runnable in a Web Worker OR inline on the main thread.
// Must never touch the DOM or construct a WebGL object. The GL half lives in `Loader`.
//
// Imports engine MODULES (`cleo/<path>`), never the `cleo` barrel. The barrel is not worker-safe: it
// pulls in howler, which throws "HowlerGlobal is not defined" at import time when there is no `window`.
// The worker then never starts, importClient's onerror re-runs every job INLINE, and a 120 MB FBX freezes
// Studio for two minutes with no error anywhere. importWorkerSafety.test.ts loads this file with no
// DOM to keep it that way.

import { parseAssimpFiles, parseResultTransferables, convertToGltf2FromFiles, readAssimpMaterials } from 'cleo/graphics/utils/assimpLoader'
import { GLTFLoader } from 'cleo/graphics/utils/gltfLoader'
import { parseBvh } from 'cleo/animation/bvh'
import type { AssimpParseResult, AssimpTextureSlots } from 'cleo/graphics/utils/assimpLoader'
import type { GltfParseResult } from 'cleo/graphics/utils/gltfLoader'
import type { Animation, Skin } from 'cleo/animation/animatedModel'
import { Geometry } from 'cleo/core/geometry'
import { completeMorphNormals, weldWithMorphs } from 'cleo/animation/morphImport'
import { readFbxSource, bindEmbeddedImages, slotsFromFbx, decodeDataUriImages, applyFbxMaterials } from 'cleo/graphics/utils/fbxEmbedded'
import { refineImportedMaterials } from 'cleo/graphics/utils/importMaterials'
import { applyFbxMorphs, applyFbxTakes, readFbxBlendShapes } from 'cleo/graphics/utils/fbxBlendShapes'
import { isBinaryFbx } from 'cleo/graphics/utils/fbxEmbedded'
import { Logger } from 'cleo/core/logger'
import { readMtl, type MtlLibrary } from 'cleo/graphics/utils/mtlReader'
import { objPbrOf, objAsParseResult } from 'cleo/graphics/utils/objMaterials'
import { decodeRadianceHdr } from '../utils/hdri/rgbe'
import { decodeExr, isExr } from '../utils/hdri/exr'
import { equirectToCubeFaces } from '../utils/hdri/equirectToCube'
import { equirectToLdr } from '../utils/hdri/equirectToLdr'
import { ifcResultTransferables, type IfcReader, type IfcReadResult } from '../utils/ifcRead'
import { readerSlot } from '../utils/ifcReaders'
import { ifcLiteBackend, readIfcWithFallback, webIfcBackend } from '../utils/ifcBackends'
// The IFC reader (web-ifc) and its WebAssembly: loaded only by an IFC import.
import { startWebIfc } from '../utils/startWebIfc'
import { probeScan } from '../utils/scans/probe'
import { buildPointCloud } from '../utils/scans/octreeBuild'
import { buildSplats } from '../utils/scans/splatEncode'
import type { LazPerfModule } from '../utils/scans/laz'
import type { ScanBuildOptions, ScanProbe } from '../utils/scans/types'
import type { PointCloudHeader } from 'cleo/pointClouds/container'
import type { SplatsHeader } from 'cleo/splats/container'
import type { VolumeHeader } from 'cleo/volumeScans/container'
import { buildVolume, probeVolumes, releaseVolumes } from '../utils/scans/volume/volumeImport'
import { addVolumeLabels } from '../utils/scans/volume/addLabels'
import type { VolumeChoice, VolumeProbe } from '../utils/scans/volume/volumeTypes'
// The LAZ decompressor's WebAssembly, by URL: like the IFC reader, it is started only by a LAZ import (lazModule below).
import lazWasmUrl from 'laz-perf/lib/web/laz-perf.wasm?url'

/** Non-glTF formats (.obj/.fbx/.glb) — assimp's WASM converter. */
export interface ParseModelJob {
  kind: 'parseModel'
  files: File[]
}

/** .gltf — the engine's own glTF reader. `animated` also extracts skins/animations/joint bindings. */
export interface ParseGltfJob {
  kind: 'parseGltf'
  files: File[]
  animated: boolean
}

/**
 * .fbx/.glb — convert to glTF2 with assimp, then read the result with the engine's own glTF reader.
 *
 * The detour is required for skinning: the assjson path (`parseModel`) carries no bones.
 */
export interface ParseModelAsGltfJob {
  kind: 'parseModelAsGltf'
  files: File[]
  animated: boolean
  /**
   * Weld the meshes HERE, at this auto-smooth angle (see `Geometry.weldSmoothWith`), so the main thread
   * receives finished geometry. 0 or absent leaves them as converted. The weld and the tangent rebuild
   * after it were ~0.7 s of frozen editor on a 120 MB character when they ran on the main thread.
   */
  weldCreaseDeg?: number
}

/**
 * Animation clips (+ the source skeleton) from any model file, for import/retargeting.
 *
 * Same glTF2 detour as {@link ParseModelAsGltfJob} for non-glTF input.
 */
export interface ParseAnimationsJob {
  kind: 'parseAnimations'
  files: File[]
}

/**
 * An HDRI sky (a Radiance .hdr equirectangular panorama) cut into a Skybox's six faces (utils/hdri). A 2k panorama
 * is a few seconds of arithmetic, which is why it is a job here and not a call on the main thread.
 */
export interface HdriToCubeJob {
  kind: 'hdriToCube'
  file: File
  /** Each face's size in pixels; default the panorama's width / 4, at most 2048. */
  faceSize?: number
  exposureEv?: number
}

/**
 * An HDRI sky as an 8-bit 2:1 panorama (utils/hdri/equirectToLdr.ts): the texture a Skybox shows as its panorama, or
 * a Data Binding names for one.
 */
export interface HdriToPanoramaJob {
  kind: 'hdriToPanorama'
  file: File
  /** The panorama's width in pixels; default the HDRI's, at most 4096. */
  width?: number
  exposureEv?: number
}

/** .ifc — a building or plant model, read into an Element Model's batches and element table (utils/ifcRead.ts). */
export interface ParseIfcJob {
  kind: 'parseIfc'
  file: File
}

/**
 * A point cloud or splat capture (PLY, LAS, LAZ, .splat, SPZ) read once through: what it holds, its bounds and
 * attributes, and three small views of it, for the review before it is built (utils/scans/probe.ts).
 */
export interface ProbeScanJob {
  kind: 'probeScan'
  file: File
}

/** A scan built into a point cloud asset's container, as the review decided (utils/scans/octreeBuild.ts). */
export interface BuildPointCloudJob {
  kind: 'buildPointCloud'
  file: File
  probe: ScanProbe
  decision: ScanBuildOptions
}

/** A splat capture built into a splat asset's container (utils/scans/splatEncode.ts). */
export interface BuildSplatsJob {
  kind: 'buildSplats'
  file: File
  probe: ScanProbe
  decision: ScanBuildOptions
}

/**
 * Volume scan files (NIfTI, NRRD, DICOM series, their labels) read once through into the scans they hold, each held
 * by the worker for its build (utils/scans/volume/volumeImport.ts).
 */
export interface ProbeVolumesJob {
  kind: 'probeVolumes'
  files: File[]
}

/** A held volume scan built into its asset's container. */
export interface BuildVolumeJob {
  kind: 'buildVolume'
  token: string
  choice: VolumeChoice
}

/** Held volume scans let go of (their import was cancelled). */
export interface ReleaseVolumesJob {
  kind: 'releaseVolumes'
  tokens: string[]
}

/** A volume scan asset's stored payload given the labels in `files` (Add labels…, utils/scans/volume/addLabels.ts). */
export interface AddVolumeLabelsJob {
  kind: 'addVolumeLabels'
  scan: Blob
  files: File[]
}

export type ImportJob = ParseModelJob | ParseGltfJob | ParseModelAsGltfJob | ParseAnimationsJob | HdriToCubeJob | HdriToPanoramaJob | ParseIfcJob
  | ProbeScanJob | BuildPointCloudJob | BuildSplatsJob
  | ProbeVolumesJob | BuildVolumeJob | ReleaseVolumesJob | AddVolumeLabelsJob

export interface ParseModelResult {
  kind: 'parseModel'
  parsed: AssimpParseResult
}

export interface ParseAnimationsResult {
  kind: 'parseAnimations'
  /** `skin` stays nullable: an animation-only file may carry no skin. */
  parsed: { animations: Animation[]; skin: Skin | null }
}

export interface ParseGltfResult {
  kind: 'parseGltf'
  parsed: GltfParseResult
  /**
   * Texture slots assimp's glTF2 exporter dropped, by material index — set only by `parseModelAsGltf`.
   * Plain objects of strings, so the structured clone back to the main thread is free.
   */
  recovered?: AssimpTextureSlots[]
}

export interface HdriToCubeResult {
  kind: 'hdriToCube'
  /** The panorama's size. */
  width: number
  height: number
  /** Each face's size, and the six faces' RGBA8 pixels in +X, -X, +Y, -Y, +Z, -Z order, row 0 at the top. */
  size: number
  faces: Uint8ClampedArray[]
}

export interface HdriToPanoramaResult {
  kind: 'hdriToPanorama'
  /** The panorama's RGBA8 pixels, row 0 at the top. */
  width: number
  height: number
  pixels: Uint8ClampedArray
}

export interface ParseIfcResult {
  kind: 'parseIfc'
  read: IfcReadResult
}

export interface ProbeScanResult {
  kind: 'probeScan'
  probe: ScanProbe
}

/**
 * A built container, as a Blob: it posts back by reference, and the browser keeps a large one on disk, so a
 * cloud of hundreds of megabytes never has to be one buffer on either side.
 */
export interface BuildPointCloudResult {
  kind: 'buildPointCloud'
  blob: Blob
  header: PointCloudHeader
}

export interface BuildSplatsResult {
  kind: 'buildSplats'
  blob: Blob
  header: SplatsHeader
}

export interface ProbeVolumesResult {
  kind: 'probeVolumes'
  probes: VolumeProbe[]
  /** Files that held no scan, and why. */
  skipped: string[]
}

export interface BuildVolumeResult {
  kind: 'buildVolume'
  blob: Blob
  header: VolumeHeader
}

export interface ReleaseVolumesResult {
  kind: 'releaseVolumes'
}

export interface AddVolumeLabelsResult {
  kind: 'addVolumeLabels'
  blob: Blob
  header: VolumeHeader
  /** Where the labels came from (a file, or the masks merged). */
  source: string
  /** Files passed over, and why. */
  skipped: string[]
}

export type ImportJobResult = ParseModelResult | ParseGltfResult | ParseAnimationsResult | HdriToCubeResult | HdriToPanoramaResult | ParseIfcResult
  | ProbeScanResult | BuildPointCloudResult | BuildSplatsResult
  | ProbeVolumesResult | BuildVolumeResult | ReleaseVolumesResult | AddVolumeLabelsResult

export interface ImportJobOutcome {
  result: ImportJobResult
  /** Buffers to hand over rather than copy. Detaches them here, so only transfer a final reply. */
  transfer: Transferable[]
}

/** Progress callback shape. The inline path supplies a no-op. */
export type ProgressSink = (fraction: number, stage: string) => void

/** The IFC reader (web-ifc, MPL-2.0), started on first use and started anew after a file it failed on. */
const ifcReader = readerSlot<IfcReader>(startWebIfc)

/**
 * The LAZ decompressor (laz-perf, Apache-2.0), started once on first use. Its browser build serves a page and a
 * worker alike; it is told where its WebAssembly is, as the bundler emitted it.
 */
let lazStarted: Promise<LazPerfModule> | null = null
type LazFactory = (module: object) => Promise<LazPerfModule>
function lazModule(): Promise<LazPerfModule> {
  return lazStarted ??= (async () => {
    // A CommonJS package: its factory is a named export, or one on the default export, by how it was bundled.
    const lazPerf = await import('laz-perf') as unknown as { createLazPerf?: LazFactory; default?: { createLazPerf?: LazFactory } }
    const create = lazPerf.createLazPerf ?? lazPerf.default?.createLazPerf
    if (!create) throw new Error('The LAZ decompressor could not be loaded')
    return create({ locateFile: (path: string) => (path.endsWith('.wasm') ? lazWasmUrl : path) })
  })().catch(error => {
    // A start that failed is not remembered, so the next LAZ import tries again.
    lazStarted = null
    throw error
  })
}

export async function runImportJob(job: ImportJob, onProgress: ProgressSink = () => {}): Promise<ImportJobOutcome> {
  switch (job.kind) {
    case 'probeScan': {
      const probe = await probeScan(job.file, { laz: lazModule, onProgress })
      const { x, y, z } = probe.previews
      return { result: { kind: 'probeScan', probe }, transfer: [x.pixels.buffer, y.pixels.buffer, z.pixels.buffer] }
    }
    case 'buildPointCloud': {
      const { blob, header } = await buildPointCloud(job.file, job.probe, job.decision, onProgress, { laz: lazModule })
      return { result: { kind: 'buildPointCloud', blob, header }, transfer: [] }
    }
    case 'buildSplats': {
      const { blob, header } = await buildSplats(job.file, job.probe, job.decision, onProgress)
      return { result: { kind: 'buildSplats', blob, header }, transfer: [] }
    }
    case 'probeVolumes': {
      const { probes, skipped } = await probeVolumes(job.files, onProgress)
      const transfer = probes.flatMap(p => [p.previews.front.pixels.buffer, p.previews.side.pixels.buffer, p.previews.top.pixels.buffer])
      return { result: { kind: 'probeVolumes', probes, skipped }, transfer }
    }
    case 'buildVolume': {
      const { blob, header } = await buildVolume(job.token, job.choice, onProgress)
      return { result: { kind: 'buildVolume', blob, header }, transfer: [] }
    }
    case 'releaseVolumes': {
      releaseVolumes(job.tokens)
      return { result: { kind: 'releaseVolumes' }, transfer: [] }
    }
    case 'addVolumeLabels': {
      const { blob, header, source, skipped } = await addVolumeLabels(job.scan, job.files, onProgress)
      return { result: { kind: 'addVolumeLabels', blob, header, source, skipped }, transfer: [] }
    }
    case 'parseIfc': {
      onProgress(0.02, 'Starting the IFC reader')
      const bytes = new Uint8Array(await job.file.arrayBuffer())
      // web-ifc, and IFClite when web-ifc cannot read the file (utils/ifcBackends.ts).
      const read = await readIfcWithFallback(bytes, onProgress, [webIfcBackend(ifcReader), ifcLiteBackend])
      onProgress(1, 'Read')
      return { result: { kind: 'parseIfc', read }, transfer: ifcResultTransferables(read) }
    }
    case 'hdriToCube': {
      onProgress(0.05, 'Reading the HDRI')
      // A Radiance .hdr (Poly Haven) or an OpenEXR .exr (ambientCG), told apart by their first bytes, not the name.
      const bytes = new Uint8Array(await job.file.arrayBuffer())
      const image = isExr(bytes) ? await decodeExr(bytes) : decodeRadianceHdr(bytes)
      onProgress(0.3, 'Building the sky')
      const faceSize = job.faceSize ?? Math.min(2048, Math.max(16, Math.round(image.width / 4)))
      const { size, faces } = equirectToCubeFaces(image, { faceSize, exposureEv: job.exposureEv })
      onProgress(0.95, 'Built')
      return {
        result: { kind: 'hdriToCube', width: image.width, height: image.height, size, faces },
        transfer: faces.map(f => f.buffer),
      }
    }
    case 'hdriToPanorama': {
      onProgress(0.05, 'Reading the HDRI')
      const bytes = new Uint8Array(await job.file.arrayBuffer())
      const image = isExr(bytes) ? await decodeExr(bytes) : decodeRadianceHdr(bytes)
      onProgress(0.4, 'Building the panorama')
      const { width, height, pixels } = equirectToLdr(image, { width: Math.min(4096, job.width ?? image.width), exposureEv: job.exposureEv })
      onProgress(0.95, 'Built')
      return { result: { kind: 'hdriToPanorama', width, height, pixels }, transfer: [pixels.buffer] }
    }
    case 'parseModel': {
      onProgress(0.05, 'Reading model')
      const parsed = await parseAssimpFiles(job.files)
      // PBR, as every other route imports: assimp's reading plus the .mtl's own text for what it loses (the glass
      // models, Tf, the PBR extension), through the import rules (graphics/utils/objMaterials.ts).
      onProgress(0.8, 'Reading materials')
      const pbr = objPbrOf(parsed, await readMtlFiles(job.files), job.files.map(f => f.name))
      const asGltf = objAsParseResult(parsed, pbr)
      await refineImportedMaterials(asGltf, job.files, 'obj')
      pbr.notes = asGltf.notes
      parsed.pbr = pbr
      onProgress(0.95, 'Parsed')
      return { result: { kind: 'parseModel', parsed }, transfer: parseResultTransferables(parsed) }
    }
    case 'parseGltf': {
      onProgress(0.05, 'Reading glTF')
      const parsed = await new GLTFLoader().parseDescriptorsFromFiles(job.files, job.animated)
      // The import rules (graphics/utils/importMaterials.ts): measured, baked and refined while the bytes are here.
      onProgress(0.8, 'Reading materials')
      await refineImportedMaterials(parsed, job.files, 'gltf')
      completeDescriptorMorphs(parsed)
      onProgress(0.95, 'Parsed')
      return { result: { kind: 'parseGltf', parsed }, transfer: GLTFLoader.parseResultTransferables(parsed) }
    }
    case 'parseModelAsGltf': {
      // A binary .fbx is read here first: its embedded images and material slots come straight out of
      // its node records, and the copy handed to assimp has those images REMOVED. assimpjs copies its
      // input into WASM one byte at a time — 80 s for a 120 MB character, 110 MB of which was
      // its own textures — so a 2 MB stripped file is what makes this import take seconds, not minutes.
      onProgress(0.03, 'Reading embedded textures')
      const fbx = await readFbxSource(job.files)
      const forAssimp = fbx?.stripped
        ? job.files.map(f => (f === fbx.file ? new File([fbx.stripped! as Uint8Array<ArrayBuffer>], f.name) : f))
        : job.files
      onProgress(0.08, 'Converting model')
      const converted = await convertToGltf2FromFiles(forAssimp)
      onProgress(0.4, 'Reading glTF')
      // The ORIGINAL files stay in the list: externally-referenced textures remain relative URIs for
      // GLTFLoader.findFile to resolve. Converted first so its .gltf wins the `.gltf` lookup.
      const parsed = await new GLTFLoader().parseDescriptorsFromFiles([...converted, ...job.files], job.animated)
      // The conversion keeps each blend shape's deltas but drops its name, default weight and animation: read
      // those from the FBX itself (fbxBlendShapes.ts).
      await nameFbxMorphs(parsed, fbx?.bytes ?? null, job.files)
      // A take that moves nothing (an exporter's empty default take) is not a clip: it would be stored as an
      // animation asset that plays nothing.
      parsed.animations = dropEmptyClips(parsed.animations)
      // The exporter above emits baseColorTexture and little else — FBX's Bump channel arrives as
      // aiTextureType_HEIGHT, which it does not look for, and AMBIENT/SPECULAR have no destination in
      // its output at all — so the other maps are recovered from the SOURCE.
      onProgress(0.8, 'Recovering material maps')
      let recovered: AssimpTextureSlots[]
      const isFbx = job.files.some(f => f.name.toLowerCase().endsWith('.fbx'))
      if (fbx) {
        // A binary .fbx: its own node records name every slot and carry every embedded image, read in
        // milliseconds. The assimp route below costs a second full conversion (~45 s on a 120 MB
        // character, and enough heap to abort the WASM module) and returns file NAMES only.
        recovered = slotsFromFbx(fbx.info, parsed)
        parsed.embedded = fbx.info.embedded
        bindEmbeddedImages(parsed, fbx.info)
        // Its transparency, transmission and opacity maps, as the file has them (the conversion reads its own way).
        applyFbxMaterials(parsed, fbx.info, job.files)
      } else {
        const read = await readAssimpMaterials(job.files)
        recovered = read.slots
        // An ASCII .fbx: the same reading, from assimp's own (it is the one that could see the records).
        if (isFbx) applyFbxMaterials(parsed, { embedded: [], materials: read.materials }, job.files)
      }
      // Base64 data URIs decoded HERE, off the main thread. The glTF2 export embeds every image that
      // way, and decoding a 20 MB string on the main thread was part of what froze Studio.
      decodeDataUriImages(parsed)
      onProgress(0.85, 'Reading materials')
      await refineImportedMaterials(parsed, job.files, isFbx ? 'fbx' : 'gltf')
      if (job.weldCreaseDeg && job.weldCreaseDeg > 0) {
        onProgress(0.9, 'Welding meshes')
        weldDescriptors(parsed, job.weldCreaseDeg)
      }
      completeDescriptorMorphs(parsed)
      onProgress(0.95, 'Parsed')
      return { result: { kind: 'parseGltf', parsed, recovered }, transfer: GLTFLoader.parseResultTransferables(parsed) }
    }
    case 'parseAnimations': {
      // A motion-capture file is its own reader: a skeleton and one take, no conversion.
      const motion = job.files.find(f => /\.bvh$/i.test(f.name))
      if (motion) {
        onProgress(0.1, 'Reading motion capture')
        const parsed = parseBvh(await motion.text(), motion.name.replace(/\.[^.]+$/, ''))
        onProgress(0.95, 'Parsed')
        return { result: { kind: 'parseAnimations', parsed }, transfer: [] }
      }
      // Mirrors Loader.loadAnimationsFromFile rather than calling it: importing `Loader` would drag in
      // the GL assembly half, which cannot exist in a worker.
      onProgress(0.05, 'Converting model')
      const hasGltf = job.files.some(f => /\.(gltf|glb)$/i.test(f.name))
      const parseFiles = hasGltf ? job.files : await convertToGltf2FromFiles(job.files)
      onProgress(0.5, 'Reading animations')
      const parsed = await new GLTFLoader().loadAnimationsFromFiles(parseFiles)
      // An FBX's blend-shape animation (the conversion drops it), as named curves on its clips.
      const fbxFile = hasGltf ? undefined : job.files.find(f => f.name.toLowerCase().endsWith('.fbx'))
      if (fbxFile) {
        const bytes = new Uint8Array(await fbxFile.arrayBuffer())
        const shapes = isBinaryFbx(bytes) ? await readFbxBlendShapes(bytes) : null
        if (shapes?.takes.length) applyFbxTakes(parsed.animations, shapes.takes)
      }
      onProgress(0.95, 'Parsed')
      // Nothing worth transferring; structured clone handles the Maps on `skin` natively (JSON would not).
      return { result: { kind: 'parseAnimations', parsed }, transfer: [] }
    }
    default:
      throw new Error(`Unknown import job: ${(job as any).kind}`)
  }
}

/**
 * Name an FBX's morphs and give them their default weights and animation, from the binary FBX (the assimp
 * conversion keeps only the deltas). An ASCII .fbx keeps generic names, said once.
 */
async function nameFbxMorphs(parsed: GltfParseResult, bytes: Uint8Array | null, files: File[]): Promise<void> {
  if (!parsed.meshes.some(m => m.morph)) return
  if (!bytes) {
    if (files.some(f => f.name.toLowerCase().endsWith('.fbx')))
      Logger.warn('This FBX is not binary: its blend shapes keep generic names and their animation is not read. Export it as binary FBX to keep them.', 'Import')
    return
  }
  const shapes = await readFbxBlendShapes(bytes)
  if (!shapes) return
  // The deltas too, from the FBX's own shapes (the conversion's are not the shapes): fbxBlendShapes.ts.
  const { unmatched, named, withMorphs } = applyFbxMorphs(parsed, shapes)
  if (unmatched)
    Logger.warn(`${unmatched} mesh${unmatched === 1 ? '' : 'es'} of this FBX could not be matched to the file's blend shapes, so their morphs are as the conversion made them and may be wrong.`, 'Import')
  if (named < withMorphs)
    Logger.warn(`Named the morphs of ${named} of ${withMorphs} meshes from the FBX; the rest keep generic names (their shape counts did not match).`, 'Import')
}

/** The clips that move something: a channel or a morph curve. */
export function dropEmptyClips<T extends { channels?: unknown[]; curves?: unknown[] }>(clips: T[]): T[] {
  return clips.filter(c => (c.channels?.length ?? 0) > 0 || (c.curves?.length ?? 0) > 0)
}

/**
 * Weld every mesh in place: geometry, rebuilt tangents and — for a skinned mesh — its joint indices and
 * weights, carried into the welded vertex order (an un-carried skin explodes the mesh when animated).
 */
export function weldDescriptors(parsed: GltfParseResult, creaseDeg: number): void {
  for (const mesh of parsed.meshes) {
    const g = mesh.geometry
    const skinned = !!(mesh.jointIndices && mesh.jointWeights)
    const raw = new Geometry(g.positions, g.normals, g.uvs, g.tangents, g.bitangents, g.indices).setLightmapUVs(g.lightmapUVs)
    // Morphs ride through the weld too: their signature keeps differently-moved corners apart, and they are
    // renumbered with the vertices.
    const welded = weldWithMorphs(raw, creaseDeg,
      skinned ? { indices: mesh.jointIndices!, weights: mesh.jointWeights! } : null, mesh.morph?.targets ?? null)
    const geometry = welded.geometry
    mesh.geometry = {
      positions: geometry.positions, normals: geometry.normals, uvs: geometry.uvs,
      tangents: geometry.tangents, bitangents: geometry.bitangents, indices: geometry.indices,
      ...(geometry.hasLightmapUVs ? { lightmapUVs: geometry.lightmapUVs } : {}),
    }
    if (skinned) { mesh.jointIndices = welded.jointIndices; mesh.jointWeights = welded.jointWeights }
    if (mesh.morph && welded.morphs) mesh.morph = { ...mesh.morph, targets: welded.morphs }
  }
}

/**
 * Normal deltas measured for every morph a file left without (an FBX through assimp carries none), here in
 * the worker rather than on the main thread at assembly.
 */
export function completeDescriptorMorphs(parsed: GltfParseResult): void {
  for (const mesh of parsed.meshes)
    if (mesh.morph) mesh.morph = { ...mesh.morph, targets: completeMorphNormals(mesh.geometry, mesh.morph.targets) }
}

/** Every uploaded .mtl, read and merged (an OBJ may name several libraries). Null when there is none. */
async function readMtlFiles(files: File[]): Promise<MtlLibrary | null> {
  const libraries = await Promise.all(files.filter(f => f.name.toLowerCase().endsWith('.mtl')).map(async f => readMtl(await f.text())))
  if (!libraries.length) return null
  return { materials: libraries.flatMap(l => l.materials), ...(libraries.find(l => l.exporter)?.exporter ? { exporter: libraries.find(l => l.exporter)!.exporter } : {}) }
}
