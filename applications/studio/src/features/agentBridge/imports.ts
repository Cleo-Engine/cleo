import { TextureManager, uniqueTextureId } from 'cleo'
import { groupImportFiles, isModelFile } from '../../utils/importGrouping'
import { AUDIO_EXTS } from '../../utils/vfs'
import { IMAGE_EXTS } from '../assets/uploadRouter'
import { ready, sleep, until, type BridgeHost, type CommandResult, type GetHost } from './bridgeHost'
import type { ProgressReporter } from './bridgeClient'
import { CODECS } from './assetCodecs'
import { filedNote, folderFor } from './placement'
import { importFromSource } from './sources'
import { placeAssetsIn, uniqueChildFolder } from '../../utils/vfsPlacements'
import { folderSegment } from '../assetSources/ingestFolders'
import { AUDIO_USES, BATCH, audioImportOpen, defaultAudioChoice, type AudioImportChoice, type AudioUse } from '../sound/audioImport'
import { importAudioFiles } from '../sound/importAudio'
import { extractPeaks } from '../sound/waveform'
import { scanFilesOf } from '../assets/uploadRouter'
import { runScanImport, type ScanLibrary } from '../scans/useScanImport'
import { defaultScanChoice, scanImportOpen } from '../scans/scanImport'
import { volumeFilesOf } from '../assets/uploadRouter'
import { runVolumeImport, type VolumeLibrary } from '../volumeScans/useVolumeImport'
import { defaultVolumeChoice, volumeImportOpen } from '../volumeScans/volumeImportRequest'
import { videoFilesOf } from '../assets/uploadRouter'
import { runVideoImport, type VideoLibrary } from '../video/videoImport'

// asset_import: content from outside the project. Files the MCP server read for the agent (a path on this machine,
// a URL, or bytes it was handed: applications/mcp/src/importFiles.mjs) arrive here as base64 and go through Studio's
// own ingestion, as a drop on the Assets explorer would: images become textures, audio what `audio.as` says (a sound
// effect, a UI sound, music, a voice line: the audio window's choice, sound/importAudio.ts), a model (with its .bin and
// textures) the model importer's work, without their windows (the call says what the window would). An asset of an
// asset source the project has on is downloaded and imported the way its browser does (sources.ts, with which
// asset_search finds them). Everything lands in the folder asked for, never the root.
// Imports are not undo steps, as in Studio: the answer names what was made, for asset_files to remove.

interface InFile { name: string; data: string }

const extOf = (name: string) => { const i = name.lastIndexOf('.'); return i < 0 ? '' : name.slice(i).toLowerCase() }
const isImage = (n: string) => IMAGE_EXTS.includes(extOf(n))
const isAudio = (n: string) => (AUDIO_EXTS as readonly string[]).includes(extOf(n))
const baseName = (n: string) => n.slice(n.lastIndexOf('/') + 1)

function toFile(f: InFile): File {
  const bin = atob(f.data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const file = new File([bytes], baseName(f.name))
  // The model importer pairs a .gltf with its .bin and textures/ by these paths (utils/importGrouping.ts).
  if (f.name.includes('/')) (file as any).relativePath = f.name
  return file
}

async function importTextures(h: BridgeHost, getHost: GetHost, files: File[], folder: string, pixelArt: boolean, signal?: AbortSignal): Promise<string[]> {
  const ids = files.map(f => uniqueTextureId(f.name))
  placeAssetsIn(folder, 'texture', ids)
  files.forEach((f, i) => TextureManager.Instance.addTextureFromFile(f, { wrapping: 'repeat' }, ids[i]))
  h.engine.eventEmitter.emit('TEXTURES_CHANGED')
  // The texture records come from the reconcile, on a later render.
  await until(() => ids.every(id => getHost().engine.textures.some(t => t.id === id)), 15_000, 'the textures to be registered', signal)
  const lines: string[] = []
  for (const id of ids) {
    if (pixelArt) {
      const asset = getHost().engine.textures.find(t => t.id === id)!
      getHost().engine.saveTexture(CODECS.texture.with(getHost().engine, asset, { magFilter: 'nearest', minFilter: 'nearest', mipMap: false }) as any)
    }
    const t = TextureManager.Instance.getTexture(id)
    lines.push(`texture "${getHost().engine.textures.find(x => x.id === id)?.name ?? id}"${t?.width ? ` ${t.width}x${t.height}` : ''}${pixelArt ? ', pixel-art filtering' : ''}, ${await filedNote('texture', id)}`)
  }
  return lines
}

/** The agent's `audio` field as the audio window's choices: one per file, stems of one music, lines of one dialogue. */
export function audioChoices(files: readonly { name: string }[], audio: any, h: Pick<BridgeHost, 'engine'>): AudioImportChoice[] {
  const as = audio?.as as AudioUse | undefined
  if (!as || !AUDIO_USES.includes(as))
    throw new Error(`Say what the audio is for: audio {as: ${AUDIO_USES.map(u => `"${u}"`).join(' | ')}} (a sound effect, a UI sound, a stem of music, a dialogue line's voice), as the import window asks in Studio.`)
  const named = (list: readonly { id: string; name: string }[], name: unknown, kind: string) => {
    if (name === undefined || name === null || name === '') return ''
    const hit = list.find(x => x.name === name) ?? list.find(x => x.name.toLowerCase() === String(name).toLowerCase())
    if (!hit) throw new Error(`No ${kind} named "${name}"${list.length ? ` (the project has ${list.map(x => `"${x.name}"`).slice(0, 12).join(', ')})` : ''}: leave it out to make new ${kind}.`)
    return hit.id
  }
  const musicId = as === 'music' ? named(h.engine.musicAssets, audio.music, 'music') : ''
  const dialogueId = as === 'voice' ? named(h.engine.dialogueAssets, audio.dialogue, 'dialogue') : ''
  const speakers = dialogueId ? h.engine.dialogueAssets.find(d => d.id === dialogueId)!.dialogue.speakers : []
  const speaker = audio.speaker ? speakers.find(s => s.name.toLowerCase() === String(audio.speaker).toLowerCase())?.id : ''
  if (audio.speaker && dialogueId && !speaker) throw new Error(`No speaker "${audio.speaker}" in that dialogue: ${speakers.map(s => `"${s.name}"`).join(', ')}.`)
  return files.map((f, i) => ({
    ...defaultAudioChoice({ file: f as File, duration: 0 }),
    use: as,
    loop: !!audio.loop,
    slices: !!audio.slices,
    musicId: i > 0 && musicId === '' ? BATCH : musicId,
    tempo: typeof audio.tempo === 'number' ? audio.tempo : 120,
    beatsPerBar: typeof audio.beatsPerBar === 'number' ? audio.beatsPerBar : 4,
    fitOffset: audio.fitOffset !== false,
    dialogueId: i > 0 && dialogueId === '' ? BATCH : dialogueId,
    speaker: speaker ?? '',
    text: Array.isArray(audio.text) ? String(audio.text[i] ?? '') : i === 0 ? String(audio.text ?? '') : '',
  }))
}

async function importSounds(h: BridgeHost, getHost: GetHost, files: File[], folder: string | undefined, audio: any, signal?: AbortSignal): Promise<string[]> {
  if (audioImportOpen()) throw new Error('An audio import is waiting for its window in Studio: the user finishes or cancels it first.')
  const choices = audioChoices(files, audio, h)
  const items = await Promise.all(files.map(async file => ({
    file, peaks: await extractPeaks(new Uint8Array(await file.arrayBuffer())).catch(() => null),
  })))
  const folders = { sound: folderFor('sound', folder), music: folderFor('music', folder), dialogue: folderFor('dialogue', folder) }
  const done = await importAudioFiles(items, choices, { engine: () => getHost().engine, folders, signal })
  const failed = done.filter(d => d.error)
  if (failed.length === done.length) throw new Error(failed.map(f => `${f.file}: ${f.error}`).join('; ') + ' (logs_read {scope:"Audio"} says why).')
  return Promise.all(done.map(async d => d.error
    ? `${d.file}: FAILED, ${d.error}`
    : `${d.file}: sound "${getHost().engine.soundSamples.find(s => s.id === d.sampleId)?.name ?? d.sampleId}" as ${d.made}, ${await filedNote('sound', d.sampleId)}`))
}

/**
 * Where a model file's import goes: a folder of its own inside the one asked for (`/Props/Crate`), as Studio's import
 * makes one inside the folder being browsed, so its materials' folders and Shared/ stay together. Several model files
 * are each given theirs by the import itself, inside `parent`.
 */
export function modelImportFolder(parent: string, bundles: readonly { name: string }[], name?: string): string {
  return bundles.length === 1 ? uniqueChildFolder(parent, folderSegment(name || bundles[0].name)) : parent
}

async function importModels(h: BridgeHost, files: File[], p: any): Promise<string[]> {
  if (h.engine.pendingModelImport) throw new Error('A model import is waiting for its review in Studio: the user finishes or cancels it first.')
  const normalize = p.normalize === false ? { normalize: false } : { normalize: true, targetSize: typeof p.normalize === 'number' ? p.normalize : 2 }
  const parent = folderFor('model', p.folder)
  const folder = modelImportFolder(parent, groupImportFiles(files), p.name)
  const res = await h.engine.importModelFiles(files, {
    ...(p.name ? { name: p.name } : {}),
    folder,
    decision: { ...normalize, separate: !!p.separate, merge: !!p.merge },
  })
  if (!res.models.length) throw new Error('The model import made nothing (see logs_read for why).')
  return [
    ...res.models.map(m => `model "${m.name}" (scene_edit create {model:"${m.name}"} places it)`),
    ...(res.materials.length ? [`${res.materials.length} material${res.materials.length === 1 ? '' : 's'}: ${res.materials.map(m => m.name).slice(0, 8).join(', ')}`] : []),
    `filed under ${folder}${folder === parent ? '' : ' (its materials in folders of their own inside it)'}`,
  ]
}

/**
 * Point clouds and splat captures, with no review: each built as the review would start it (its format's up axis, the
 * units the file names, centred, every point), changed by `p.scan` (`{ as: 'pointCloud' | 'splats', up, units, centre,
 * maxPoints, minOpacity }`).
 */
async function importScans(h: BridgeHost, files: File[], p: any): Promise<string[]> {
  if (scanImportOpen()) throw new Error('A scan import is waiting for its review in Studio: the user finishes or cancels it first.')
  const o = p.scan ?? {}
  const ids = await runScanImport(files, () => h.engine as unknown as ScanLibrary, async items => items.map(item => {
    const base = defaultScanChoice(item)
    const kind = o.as === 'splats' && (item.probe.kind === 'splats' || item.probe.canBeSplats) ? 'splats'
      : o.as === 'pointCloud' && item.probe.canBePoints ? 'pointCloud' : base.kind
    return {
      ...base, kind,
      ...(o.up === 'z' || o.up === 'y' || o.up === '-y' ? { up: o.up } : {}),
      ...(typeof o.units === 'string' ? { units: o.units } : {}),
      ...(typeof o.centre === 'boolean' ? { centre: o.centre } : {}),
      ...(typeof o.maxPoints === 'number' ? { maxPoints: o.maxPoints } : {}),
      ...(typeof o.minOpacity === 'number' ? { minOpacity: o.minOpacity } : {}),
      ...(files.length === 1 && p.name ? { name: String(p.name) } : {}),
    }
  }))
  if (!ids.length) throw new Error('The scan import made nothing (logs_read {scope:"Import"} says why).')
  return ids.map(id => `scan asset ${id} (scene_edit create {type:"pointCloud", pointCloudId} or {type:"splats", splatsId} places it)`)
}

/**
 * Volume scans (NIfTI, NRRD, DICOM series, their labels), with no review: each built as the review would start it
 * (16-bit, its labels kept, made smaller only when it would not fit), changed by `p.volume` (`{ precision, shrink, labels }`).
 */
async function importVolumes(h: BridgeHost, files: File[], p: any): Promise<string[]> {
  if (volumeImportOpen()) throw new Error('A volume scan import is waiting for its review in Studio: the user finishes or cancels it first.')
  const o = p.volume ?? {}
  const ids = await runVolumeImport(files, () => h.engine as unknown as VolumeLibrary, undefined, async (items, limits) => items.map(item => {
    const base = defaultVolumeChoice(item, limits)
    const shrink = typeof o.shrink === 'number' ? Math.max(1, Math.min(16, Math.round(o.shrink))) : null
    return {
      ...base,
      ...(o.precision === 8 || o.precision === 16 ? { precision: o.precision } : {}),
      ...(shrink ? { shrink: [shrink, shrink, shrink] as [number, number, number] } : {}),
      ...(typeof o.labels === 'boolean' ? { labels: o.labels && item.probe.labels.length > 0 } : {}),
      ...(items.length === 1 && p.name ? { name: String(p.name) } : {}),
    }
  }))
  if (!ids.length) throw new Error('The volume scan import made nothing (logs_read {scope:"Import"} says why).')
  return ids.map(id => `volume scan asset ${id} (scene_edit create {type:"volumeScan", volumeId} places it)`)
}

/**
 * Videos (.mp4 .m4v .mov .mkv, a .webm with a picture), each stored as it came, with the captions files (.vtt .srt)
 * named as it is. `p.name` names a single video.
 */
async function importVideos(h: BridgeHost, files: File[], p: any): Promise<string[]> {
  const folder = folderFor('video', p.folder)
  const ids = await runVideoImport(files, () => h.engine as unknown as VideoLibrary, () => folder, p.name ? String(p.name) : undefined)
  if (!ids.length) throw new Error('The video import made nothing (logs_read {scope:"Import"} says why).')
  return ids.map(id => `video asset ${id} in ${folder} (a Video Screen or a Video node plays it: its videoId; a material slot shows it as texture "video:${id}")`)
}

export async function assetImport(p: any, getHost: GetHost, signal?: AbortSignal, progress?: ProgressReporter): Promise<CommandResult> {
  const h = ready(getHost)
  if (p.source) return importFromSource(h, getHost, p, signal, progress)
  const files: InFile[] = p.files ?? []
  if (!files.length) throw new Error('asset_import needs path, url, base64 or source.')
  let all = files.map(toFile)
  // Videos, and their captions: before audio, as a .webm is either (only one with a picture is a video).
  const videos = await videoFilesOf(all)
  const videoLines = videos.length ? await importVideos(h, videos, p) : []
  all = all.filter(f => !videos.includes(f))
  if (!all.length) return { text: `Imported:\n  ${videoLines.join('\n  ')}\nNot an undo step (as in Studio): asset_files delete removes an import.` }
  // Volume scans: their files go together (a series' slices, a scan and its labels).
  const volumes = await volumeFilesOf(all)
  if (volumes.length) {
    const lines = [...videoLines, ...await importVolumes(h, volumes, p)]
    return { text: `Imported:\n  ${lines.join('\n  ')}\nNot an undo step (as in Studio): asset_files delete removes an import.` }
  }
  // A PLY with faces is a model; any other is a scan.
  const scans = await scanFilesOf(all)
  const models = all.filter(f => isModelFile(f) && !scans.includes(f))
  const lines: string[] = [...videoLines]
  if (scans.length) {
    lines.push(...await importScans(h, scans, p))
  } else if (models.length) {
    // A model takes its .bin and textures with it; a loose image beside it is its texture too.
    lines.push(...await importModels(h, all, p))
  } else {
    const images = all.filter(f => isImage(f.name))
    const sounds = all.filter(f => isAudio(f.name))
    const other = all.filter(f => !isImage(f.name) && !isAudio(f.name))
    if (other.length) throw new Error(`Not images, audio, models or videos: ${other.map(f => f.name).join(', ')}.`)
    if (images.length) lines.push(...await importTextures(h, getHost, images, folderFor('texture', p.folder), !!p.pixelArt, signal))
    if (sounds.length) lines.push(...await importSounds(h, getHost, sounds, p.folder, p.audio, signal))
  }
  await sleep(0)
  return { text: `Imported:\n  ${lines.join('\n  ')}\nNot an undo step (as in Studio): asset_files delete removes an import.` }
}
