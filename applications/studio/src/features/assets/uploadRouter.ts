import { TextureManager, AudioManager } from 'cleo'
import { groupImportFiles, isModelFile, isMotionFile } from '../../utils/importGrouping'
import { AUDIO_EXTS } from '../../utils/vfs'
import { plyHoldsMesh } from '../../utils/scans/ply'
import { sniffDicom, volumeFileKind } from '../../utils/scans/volume/volumeImport'
import { isCaptionFileName, isVideoFileName } from '../../utils/videoAssets'

// Routes a batch of OS files dropped on (or picked from) the asset explorer to the right ingestion path.
// SVAR's built-in <Uploader> is not used: it never records a dropped file's relative path, and
// groupImportFiles needs those paths to pair a .bin and a textures/ folder with the right .gltf.

// A .ktx2 is kept as a PNG of its level 0 (engine TextureManager: no browser decodes KTX2); publishing makes KTX2 again.
export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.bmp', '.tga', '.webp', '.tiff', '.gif', '.ktx2']

function extOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i).toLowerCase()
}

export function isImageFile(file: File): boolean {
  return IMAGE_EXTS.includes(extOf(file.name))
}

/** A building or plant model from a BIM tool (.ifc, or .ifczip), imported as an Element Model (features/elements/useIfcImport.ts). */
export function isIfcFile(file: File): boolean {
  const ext = extOf(file.name)
  return ext === '.ifc' || ext === '.ifczip'
}

/**
 * A scan: a point cloud (PLY, LAS, LAZ) or a Gaussian splat capture (PLY, .splat, .spz), imported through the scan
 * review (scans/useScanImport.ts), which reads which of the two a PLY is. A PLY with faces is a mesh, and a model:
 * {@link scanFilesOf} leaves it to the model import.
 */
export const SCAN_EXTS = ['.ply', '.las', '.laz', '.splat', '.spz'] as const

/** Whether `file` may be a scan, by its extension alone (a PLY may also be a mesh: see {@link scanFilesOf}). */
export function isScanFile(file: File): boolean {
  return (SCAN_EXTS as readonly string[]).includes(extOf(file.name))
}

/**
 * The scans among `files`: every LAS, LAZ, SPLAT and SPZ file, and every PLY that is not a mesh. A PLY's header says
 * which it is; a PLY mesh (a scanned object with its faces, often textured) goes to the model import instead.
 */
export async function scanFilesOf(files: readonly File[]): Promise<File[]> {
  const scans: File[] = []
  for (const file of files) {
    if (!isScanFile(file)) continue
    if (extOf(file.name) === '.ply' && await plyHoldsMesh(file)) continue
    scans.push(file)
  }
  return scans
}

/**
 * The volume scan files among `files` (scans/../volumeScans/useVolumeImport.ts): NIfTI, NRRD (with the data file a
 * detached header names), DICOM (by extension, or sniffed when a file has none: a series' slices often have no
 * extension), and a dataset.json naming labels when a NIfTI comes with it.
 */
export async function volumeFilesOf(files: readonly File[]): Promise<File[]> {
  const out: File[] = []
  const byName = new Map(files.map(f => [f.name.toLowerCase(), f]))
  let nifti = false
  for (const file of files) {
    const kind = volumeFileKind(file.name)
    if (kind === 'nifti') nifti = true
    if (kind === 'nifti' || kind === 'nrrd' || kind === 'dicom') out.push(file)
    else if (kind === 'maybeDicom' && await sniffDicom(file)) out.push(file)
    else if (kind === 'nhdr') {
      out.push(file)
      const named = /^data ?file:\s*(.+)$/im.exec(await file.slice(0, 8192).text())?.[1]?.trim()
      const data = named ? byName.get(named.replace(/^.*[\\/]/, '').toLowerCase()) : undefined
      if (data) out.push(data)
    }
  }
  if (nifti) for (const file of files) if (volumeFileKind(file.name) === 'dataset') out.push(file)
  return out
}

export function isAudioFile(file: File): boolean {
  return (AUDIO_EXTS as readonly string[]).includes(extOf(file.name))
}

/**
 * Whether a file has a picture: what decides a `.webm`, which is an audio extension too. Read with mediabunny, the
 * container's headers only; a file it cannot read has none.
 */
export async function hasVideoTrack(file: Blob): Promise<boolean> {
  try {
    const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny')
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
    try { return !!(await input.getPrimaryVideoTrack()) } finally { input.dispose() }
  } catch {
    return false
  }
}

/**
 * The videos among `files` (features/video/videoImport.ts): every .mp4, .m4v, .mov and .mkv, and each .webm that has a
 * picture (one with only sound stays audio). With them, the captions files (.vtt, .srt) named as one of them is
 * (`talk.mp4` with `talk.vtt` or `talk.en.srt`), which become its captions.
 */
export async function videoFilesOf(files: readonly File[], hasVideo: (file: File) => Promise<boolean> = hasVideoTrack): Promise<File[]> {
  const videos: File[] = []
  for (const file of files) {
    if (!isVideoFileName(file.name)) continue
    if (extOf(file.name) === '.webm' && !(await hasVideo(file))) continue
    videos.push(file)
  }
  if (!videos.length) return videos
  const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase()
  const stems = new Set(videos.map(v => stem(v.name)))
  const captions = files.filter(f => isCaptionFileName(f.name)
    && (stems.has(stem(f.name)) || stems.has(stem(f.name).replace(/\.[a-z]{2,3}(?:-[a-z]{2,4})?$/, ''))))
  return [...videos, ...captions]
}

/**
 * Register one image file as a texture, keyed by its filename.
 *
 * The Image and Texture ASSET records are not minted here. `reconcileTextureAssets` derives both from
 * what ends up registered in the TextureManager, so every ingestion path — this one, the model importer,
 * the atlas importer, a scene parse — gets them for free instead of each remembering to create a pair.
 *
 * `addTextureFromFile` rather than a FileReader data URL: it reads the ArrayBuffer directly and retains
 * the compressed bytes, which is what lets the texture be persisted at all. Routing megabytes of image
 * through base64 was pure overhead.
 */
function addTexture(file: File): void {
  TextureManager.Instance.addTextureFromFile(file, { wrapping: 'repeat' }, file.name)
}

/**
 * Register one audio file as a sound sample, keyed by its filename.
 *
 * Like `addTexture`, this mints NO asset records: `reconcileSoundAssets` derives both the AudioSource and
 * the SoundSample from whatever ends up registered in the AudioManager, so this path and a bundle import
 * and a scene parse all get their records from one place.
 *
 * `addSoundFromFile` reads the ArrayBuffer and retains the compressed bytes, which is what makes the
 * sample persistable and publishable at all.
 */
function addSound(file: File, onRegistered: () => void): void {
  // The emit is deferred to the callback: the bytes are read asynchronously, so a sample is not in the
  // AudioManager when this returns. Announcing the change early runs the reconciler against a registry
  // that does not hold it yet — it mints nothing, and nothing fires again to correct that.
  AudioManager.Instance.addSoundFromFile(file, undefined, file.name, () => onRegistered())
}

export type UploadDeps = {
  importModelFiles: (files: File[]) => Promise<unknown>
  emit: (event: string) => void
  /**
   * Where images with no model go, when set: in the 2D view, the image review (sprites/useImageImport.ts), which
   * makes sprites and sheets of them too. Unset, they become plain textures. Images that come with a model are
   * that model's textures either way.
   */
  importImages?: (files: File[]) => Promise<unknown>
  /**
   * Where audio goes, when set: the import window (sound/useAudioImport.ts), which asks what each file is for (a sound
   * effect, a UI sound, music, a voice line) before anything is made. Unset, each file becomes a plain sound at once.
   */
  importAudio?: (files: File[]) => Promise<unknown>
  /**
   * Where motion files (`.bvh`) go, when set: the animation import, which asks which character to retarget them onto.
   * Unset, they go with the models, whose import hands them on to the same place.
   */
  importAnimations?: (files: File[]) => Promise<unknown>
  /** Where IFC files go: each one an Element Model (features/elements/useIfcImport.ts). Unset, they are ignored. */
  importIfc?: (files: File[]) => Promise<unknown>
  /** Where scans go (point clouds, splat captures): the scan review (features/scans/useScanImport.ts). Unset, ignored. */
  importScans?: (files: File[]) => Promise<unknown>
  /** Where volume scans go (NIfTI, NRRD, DICOM series): their review (features/volumeScans/useVolumeImport.ts). Unset, ignored. */
  importVolumes?: (files: File[]) => Promise<unknown>
  /**
   * Where videos go, with the captions files named as they are (features/video/videoImport.ts). Unset, ignored: a
   * `.webm` with a picture is not taken for audio either way.
   */
  importVideos?: (files: File[]) => Promise<unknown>
}

/**
 * Ingest a mixed batch of files.
 * A batch containing any model file goes to importModelFiles whole: it runs groupImportFiles itself, which
 * decides that `rock.bin` belongs to `rock.gltf` and not to `tree.gltf`. Unclaimed images become textures.
 */
export async function runUpload(files: File[], deps: UploadDeps): Promise<void> {
  if (!files.length) return

  // Videos before audio: a `.webm` is either, and only one with a picture is a video. Nothing else claims them.
  const videos = await videoFilesOf(files)
  if (videos.length) {
    if (deps.importVideos) await deps.importVideos(videos)
    files = files.filter(f => !videos.includes(f))
    if (!files.length) return
  }

  // Audio is routed first and independently of everything else: no import bundle ever claims a sound
  // file, so it can never be double-registered by the model path below.
  const sounds = files.filter(isAudioFile)
  if (sounds.length && deps.importAudio) {
    // Asked first, and waited for: a model or an image in the same drop gets its own window after this one closes.
    await deps.importAudio(sounds)
  } else if (sounds.length) {
    // One emit per file that lands, rather than one for the batch: the reads resolve independently, and
    // the reconciler is idempotent, so the extra passes cost a comparison each.
    for (const file of sounds) addSound(file, () => deps.emit('SOUNDS_CHANGED'))
  }

  // IFC files carry their own geometry and data, and nothing else claims them: straight to their import.
  const ifcs = files.filter(isIfcFile)
  if (ifcs.length) {
    if (deps.importIfc) await deps.importIfc(ifcs)
    files = files.filter(f => !isIfcFile(f))
    if (!files.length) return
  }

  // Volume scans: their files go together (a series' slices, a scan and its labels), claimed by nothing else.
  if (deps.importVolumes) {
    const volumes = await volumeFilesOf(files)
    if (volumes.length) {
      await deps.importVolumes(volumes)
      files = files.filter(f => !volumes.includes(f))
      if (!files.length) return
    }
  }

  // Scans, the same: a file of their own each, claimed by nothing else. A PLY mesh stays in the batch, for the
  // model import below.
  const scans = await scanFilesOf(files)
  if (scans.length) {
    if (deps.importScans) await deps.importScans(scans)
    files = files.filter(f => !scans.includes(f))
    if (!files.length) return
  }

  // Motion files have no mesh and no textures: straight to the animation import, and out of the batch below.
  const motions = files.filter(isMotionFile)
  if (motions.length && deps.importAnimations) {
    await deps.importAnimations(motions)
    files = files.filter(f => !isMotionFile(f))
    if (!files.length) return
  }

  const hasModel = files.some(isModelFile) || files.some(isMotionFile)
  if (!hasModel) {
    const images = files.filter(isImageFile)
    if (!images.length) return
    if (deps.importImages) { await deps.importImages(images); return }
    images.forEach(addTexture)
    deps.emit('TEXTURES_CHANGED')
    return
  }

  // Files the mesh importer will consume; every other image becomes a loose texture.
  const claimed = new Set<File>()
  for (const bundle of groupImportFiles(files)) for (const f of bundle.files) claimed.add(f)

  const loose = files.filter(f => !claimed.has(f) && isImageFile(f))
  if (loose.length) {
    loose.forEach(addTexture)
    deps.emit('TEXTURES_CHANGED')
  }

  await deps.importModelFiles(files)

  // ...and then every CLAIMED image the import did not end up registering itself.
  //
  // A bundle claims an image so the mesh importer can RESOLVE it, not so it can be swallowed. Several
  // routes drop maps the file plainly references: an .fbx goes through assimp's glTF2 converter, whose
  // exporter emits only baseColorTexture (the normal map arrives as aiTextureType_HEIGHT, which it does
  // not look for, and AO/roughness go the same way), and glTF has no height channel at all. Those files
  // then exist in NEITHER the material nor the texture library, and the only way to assign one is to
  // upload it again with the model deselected. groupImportFiles' own doc comment calls this out as the
  // silent failure over-claiming causes.
  //
  // After the import, not before, and keyed by FILENAME — `uniqueTextureId` hands back the bare name
  // when it is free, so anything the loader already registered is skipped here rather than duplicated
  // under a "name (2)" alias that no material points at.
  const unregistered = files.filter(f =>
    claimed.has(f) && isImageFile(f) && !TextureManager.Instance.textures.has(f.name))
  if (unregistered.length) {
    unregistered.forEach(addTexture)
    deps.emit('TEXTURES_CHANGED')
  }
}
