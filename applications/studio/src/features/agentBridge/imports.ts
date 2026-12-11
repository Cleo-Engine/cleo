import { TextureManager, uniqueTextureId } from 'cleo'
import { isModelFile } from '../../utils/importGrouping'
import { AUDIO_EXTS } from '../../utils/vfs'
import { IMAGE_EXTS } from '../assets/uploadRouter'
import { assetSourceById, assetSources } from '../assetSources/registry'
import type { SourceAssetKind } from '../assetSources/types'
import { ready, sleep, until, type BridgeHost, type CommandResult, type GetHost } from './bridgeHost'
import { CODECS } from './assetCodecs'
import { filedNote, folderFor } from './placement'
import { placeAssetsIn } from '../../utils/vfsPlacements'
import { AUDIO_USES, BATCH, audioImportOpen, defaultAudioChoice, type AudioImportChoice, type AudioUse } from '../sound/audioImport'
import { importAudioFiles } from '../sound/importAudio'
import { extractPeaks } from '../sound/waveform'

// asset_import: content from outside the project. Files the MCP server read for the agent (a path on this machine,
// a URL, or bytes it was handed: applications/mcp/src/importFiles.mjs) arrive here as base64 and go through Studio's
// own ingestion, as a drop on the Assets explorer would: images become textures, audio what `audio.as` says (a sound
// effect, a UI sound, music, a voice line: the audio window's choice, sound/importAudio.ts), a model (with its .bin and
// textures) the model importer's work, without their windows (the call says what the window would). An asset source (Poly Haven, ambientCG) is searched, or one of its assets
// downloaded and imported the way its browser does. Everything lands in the folder asked for, never the root.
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

async function importModels(h: BridgeHost, files: File[], p: any): Promise<string[]> {
  if (h.engine.pendingModelImport) throw new Error('A model import is waiting for its review in Studio: the user finishes or cancels it first.')
  const normalize = p.normalize === false ? { normalize: false } : { normalize: true, targetSize: typeof p.normalize === 'number' ? p.normalize : 2 }
  const res = await h.engine.importModelFiles(files, {
    ...(p.name ? { name: p.name } : {}),
    folder: folderFor('model', p.folder),
    decision: { ...normalize, separate: !!p.separate, merge: !!p.merge },
  })
  if (!res.models.length) throw new Error('The model import made nothing (see logs_read for why).')
  return [
    ...res.models.map(m => `model "${m.name}" (scene_edit create {model:"${m.name}"} places it)`),
    ...(res.materials.length ? [`${res.materials.length} material${res.materials.length === 1 ? '' : 's'}: ${res.materials.map(m => m.name).slice(0, 8).join(', ')}`] : []),
    `filed under ${folderFor('model', p.folder)}`,
  ]
}

async function fromSource(h: BridgeHost, p: any, signal?: AbortSignal): Promise<CommandResult> {
  const s = p.source
  const enabled = assetSources()
  const source = assetSourceById(s.from) ?? enabled.find(x => x.name.toLowerCase() === String(s.from).toLowerCase())
  if (!source) throw new Error(`No asset source "${s.from}"${enabled.length ? `: the project has ${enabled.map(x => `${x.id} (${x.name})`).join(', ')}` : ': turn one on in Project ▸ Addons (Poly Haven, ambientCG)'}.`)
  if (source.account) throw new Error(`${source.name} downloads need the user's own sign-in: the user adds it from its dock tab in Studio.`)
  const kind = (s.kind ?? 'model') as SourceAssetKind
  if (!source.kinds.includes(kind)) throw new Error(`${source.name} has ${source.kinds.join(', ')}, not ${kind}.`)
  if (!s.id) {
    const page = await source.search({ kind, text: s.query ?? '', limit: 12 }, signal)
    if (!page.items.length) return { text: `${source.name}: no ${kind} matches "${s.query ?? ''}".` }
    return {
      text: `${source.name} ${kind}s for "${s.query ?? ''}"${page.total !== undefined ? ` (${page.total} in all)` : ''}: import one with source {from:"${source.id}", kind:"${kind}", id}.\n`
        + page.items.map(i => `  ${i.id}: ${i.name}${i.tags.length ? ` [${i.tags.slice(0, 5).join(', ')}]` : ''}${(i as any).license ? ` (${(i as any).license.name ?? (i as any).license.id ?? ''})` : ''}`).join('\n'),
    }
  }
  if (!h.ingest) throw new Error('Studio cannot download from asset sources here.')
  const details = await source.details(kind, s.id, signal)
  const variant = s.variant ?? details.defaultVariant
  if (!details.variants.some(v => v.id === variant)) throw new Error(`"${variant}" is no download of it: ${details.variants.map(v => v.id).join(', ')}.`)
  const res = await h.ingest({ sourceId: source.id, kind, itemId: s.id, variant, name: details.name }, p.folder ? { folder: folderFor(kind === 'model' ? 'model' : kind === 'material' ? 'material' : 'texture', p.folder) } : {})
  if (!res) throw new Error('The download was cancelled or failed (logs_read says why).')
  const licence = `${details.license?.name ?? 'see its page'} by ${details.authors.map(a => a.name).join(', ') || source.name} (${details.pageUrl})`
  const what = res.kind === 'model' ? `model${res.models.length > 1 ? 's' : ''} ${res.models.map(m => `"${m.name}"`).join(', ')}`
    : res.kind === 'material' ? `material "${res.material.name}"`
    : res.kind === 'prefab' ? `prefab "${res.name}" under /Prefabs${res.place ? ` (its ${res.place.placement === 'spawn' ? 'player template, for a Player Spawn' : 'template'}: "${res.place.label}")` : ''}`
    : `sky "${res.name}" (six face textures)`
  if (res.kind === 'prefab')
    return { text: `${res.reused ? 'Already in the project' : 'Installed'} from ${source.name}: ${what}. Licence: ${details.license?.name ?? 'see its docs'}. Place it with scene_edit (a Player Spawn naming a player template, or a copy).` }
  return { text: `${res.reused ? 'Already in the project' : 'Imported'} from ${source.name}: ${what}. Licence: ${licence}. Credited in the published game's CREDITS.txt.` }
}

export async function assetImport(p: any, getHost: GetHost, signal?: AbortSignal): Promise<CommandResult> {
  const h = ready(getHost)
  if (p.source) return fromSource(h, p, signal)
  const files: InFile[] = p.files ?? []
  if (!files.length) throw new Error('asset_import needs path, url, base64 or source.')
  const all = files.map(toFile)
  const models = all.filter(isModelFile)
  const lines: string[] = []
  if (models.length) {
    // A model takes its .bin and textures with it; a loose image beside it is its texture too.
    lines.push(...await importModels(h, all, p))
  } else {
    const images = all.filter(f => isImage(f.name))
    const sounds = all.filter(f => isAudio(f.name))
    const other = all.filter(f => !isImage(f.name) && !isAudio(f.name))
    if (other.length) throw new Error(`Not images, audio or models: ${other.map(f => f.name).join(', ')}.`)
    if (images.length) lines.push(...await importTextures(h, getHost, images, folderFor('texture', p.folder), !!p.pixelArt, signal))
    if (sounds.length) lines.push(...await importSounds(h, getHost, sounds, p.folder, p.audio, signal))
  }
  await sleep(0)
  return { text: `Imported:\n  ${lines.join('\n  ')}\nNot an undo step (as in Studio): asset_files delete removes an import.` }
}
