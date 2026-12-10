import { AudioManager, Logger } from 'cleo'
import type { SoundSampleAsset } from '../../utils/soundSamples'
import type { MusicAsset } from '../../utils/musicAssets'
import type { DialogueAsset } from '../../utils/dialogueAssets'
import { placeAssetsIn } from '../../utils/vfsPlacements'
import { detectSlices, firstSoundAt } from './sliceDetect'
import type { Peaks } from './waveform'
import {
  BATCH, dialogueWithLines, lineFor, musicWithStems, settingsForUse, speakerFor, stemFor, uniqueSoundId,
  type AudioImportChoice, type AudioUse,
} from './audioImport'

// Makes what the audio window chose (audioImport.ts): each file registered as a sound set up for its use (its bus,
// its loop, its slices), then the music its stems join and the dialogue its lines join, with Studio's own builders and
// library actions. Shared by the window's hook (useAudioImport.ts) and the agent's asset_import (agentBridge/imports.ts).

/** The slice of Studio the import reads and changes; `engine()` is read fresh, since its libraries change as it adds. */
export interface AudioImportEngine {
  soundSamples: SoundSampleAsset[]
  musicAssets: MusicAsset[]
  dialogueAssets: DialogueAsset[]
  saveSoundSample: (asset: SoundSampleAsset) => void
  addMusicAsset: (asset: MusicAsset) => void
  saveMusicAsset: (asset: MusicAsset) => void
  addDialogueAsset: (asset: DialogueAsset) => void
  saveDialogueAsset: (asset: DialogueAsset) => void
  eventEmitter: { emit: (event: any, ...args: any[]) => void }
}

export interface AudioImportDeps {
  engine: () => AudioImportEngine
  /** Where the sounds and any new music or dialogue are filed; unset, the folder the Assets panel shows (as a drop). */
  folders?: { sound: string; music: string; dialogue: string }
  /** Each file's progress: 'saving' as it starts, then 'done' or 'failed' with why. */
  onStep?: (index: number, stage: 'saving' | 'done' | 'failed', detail?: string) => void
  signal?: AbortSignal
}

export interface ImportedAudio {
  file: string
  /** The sound's id (what a Sound node, a stem or a line names), or '' when it failed. */
  sampleId: string
  use: AudioUse
  /** What it made, in a sentence ("music: a stem of "Theme""). */
  made: string
  /** The music or dialogue it joined, by name. */
  music?: string
  dialogue?: string
  slices: number
  error?: string
}

const stemOf = (name: string) => name.replace(/\.[^./\\]+$/, '') || name
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/** `name`, or `name 2`, `name 3`... when the library has one by that name already. */
export function freeName(name: string, list: readonly { name: string }[]): string {
  const taken = new Set(list.map(x => x.name.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  let n = 2
  while (taken.has(`${name} ${n}`.toLowerCase())) n++
  return `${name} ${n}`
}

async function until(test: () => boolean, ms: number, what: string, signal?: AbortSignal): Promise<void> {
  const end = Date.now() + ms
  while (!test()) {
    if (signal?.aborted) throw new Error('Cancelled.')
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`)
    await sleep(50)
  }
}

/** A new music or dialogue asset's key in the grouping: `new:` and the index of the file that makes it. */
const NEW = 'new:'

/**
 * Which files go into which music (or dialogue), in file order: an existing asset by its id, each '' a new asset of its
 * own keyed by its file, and BATCH the first new one of the import (or a new one of its own when there is none).
 * Files that failed are left out.
 */
export function groupTargets(
  choices: readonly AudioImportChoice[], done: readonly { sampleId: string }[], use: AudioUse, target: (c: AudioImportChoice) => string,
): Map<string, number[]> {
  const groups = new Map<string, number[]>()
  let firstNew: string | undefined
  choices.forEach((c, i) => {
    if (c.use !== use || !done[i]?.sampleId) return
    const t = target(c)
    let key: string
    if (t === '') { key = `${NEW}${i}`; firstNew ??= key }
    else if (t === BATCH) { key = firstNew ?? `${NEW}${i}`; firstNew ??= key }
    else key = t
    groups.set(key, [...(groups.get(key) ?? []), i])
  })
  return groups
}

/** Register `file` as sound `id` with `settings`; the sample record comes from Studio's reconcile on a later render. */
function register(file: File, id: string, choice: AudioImportChoice, deps: AudioImportDeps): Promise<void> {
  return new Promise((resolve, reject) => {
    const got = AudioManager.Instance.addSoundFromFile(file, settingsForUse(choice), id, registered => {
      deps.engine().eventEmitter.emit('SOUNDS_CHANGED')
      if (registered) resolve()
      else reject(new Error('the audio stack could not take it (the Audio log says why)'))
    })
    if (got === undefined) reject(new Error('the audio stack could not take it (the Audio log says why)'))
  })
}

/**
 * Import `items` as `choices` say (one choice per item, in order). Files that fail are reported and the rest go on.
 * Music and dialogue are made or changed once each, after every sound is in: a batch of stems becomes one music asset.
 */
export async function importAudioFiles(
  items: { file: File; peaks: Peaks | null }[], choices: AudioImportChoice[], deps: AudioImportDeps,
): Promise<ImportedAudio[]> {
  const out: ImportedAudio[] = []
  const taken = (id: string) => AudioManager.Instance.sounds.has(id) || deps.engine().soundSamples.some(s => s.id === id)
  const claimed = new Set<string>()

  // 1. The sounds, each set up for its use.
  for (let i = 0; i < items.length; i++) {
    const { file, peaks } = items[i], choice = choices[i]
    deps.onStep?.(i, 'saving')
    const id = uniqueSoundId(file.name, x => claimed.has(x) || taken(x))
    claimed.add(id)
    const result: ImportedAudio = { file: file.name, sampleId: '', use: choice.use, made: '', slices: 0 }
    out.push(result)
    try {
      if (deps.folders) { placeAssetsIn(deps.folders.sound, 'soundSample', [id]); placeAssetsIn(deps.folders.sound, 'audioSource', [id]) }
      await register(file, id, choice, deps)
      await until(() => deps.engine().soundSamples.some(s => s.id === id), 20_000, `the sound "${id}" to be registered`, deps.signal)
      result.sampleId = id
      if (choice.use === 'effect' && choice.slices && peaks) {
        const slices = detectSlices(peaks.rms, peaks.rmsWindow)
        if (slices.length > 1) {
          const sample = deps.engine().soundSamples.find(s => s.id === id)!
          deps.engine().saveSoundSample({ ...sample, settings: { ...sample.settings, slices } })
          result.slices = slices.length
        }
      }
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err)
      deps.onStep?.(i, 'failed', result.error)
    }
  }

  // 2. Music: the stems each target gets, in file order. Each '' is new music of its own; BATCH joins the first new one.
  const musicTargets = groupTargets(choices, out, 'music', c => c.musicId)
  const dialogueTargets = groupTargets(choices, out, 'voice', c => c.dialogueId)
  for (const [target, indices] of musicTargets) {
    const first = indices[0], choice = choices[first]
    const stems = indices.map(i => stemFor(out[i].sampleId))
    const base = !target.startsWith(NEW) ? deps.engine().musicAssets.find(m => m.id === target) ?? null : null
    const peaks = items[first].peaks
    const offset = !base && choice.fitOffset && peaks ? firstSoundAt(peaks.rms, peaks.rmsWindow) : 0
    const asset = musicWithStems(base, freeName(stemOf(items[first].file.name), deps.engine().musicAssets), stems, { tempo: choice.tempo, beatsPerBar: choice.beatsPerBar, offset })
    if (base) deps.engine().saveMusicAsset(asset)
    else {
      if (deps.folders) placeAssetsIn(deps.folders.music, 'music', [asset.id])
      deps.engine().addMusicAsset(asset)
    }
    for (const i of indices) {
      out[i].music = asset.name
      out[i].made = base ? `music: a stem of "${asset.name}"` : i === first
        ? `music: new music "${asset.name}" at ${asset.music.tempo} bpm${offset > 0 ? `, bar 1 at ${asset.music.offset} s` : ''}, ${stems.length} stem${stems.length === 1 ? '' : 's'}`
        : `music: a stem of "${asset.name}"`
    }
  }

  // 3. Dialogue: the lines each target gets, in file order.
  for (const [target, indices] of dialogueTargets) {
    const first = indices[0]
    const base = !target.startsWith(NEW) ? deps.engine().dialogueAssets.find(d => d.id === target) ?? null : null
    const lines = indices.map(i => lineFor(out[i].sampleId, speakerFor(base, choices[i].speaker), choices[i].text))
    const asset = dialogueWithLines(base, freeName(stemOf(items[first].file.name), deps.engine().dialogueAssets), lines)
    if (base) deps.engine().saveDialogueAsset(asset)
    else {
      if (deps.folders) placeAssetsIn(deps.folders.dialogue, 'dialogue', [asset.id])
      deps.engine().addDialogueAsset(asset)
    }
    for (const i of indices) {
      out[i].dialogue = asset.name
      out[i].made = base || i !== first ? `a voice line of "${asset.name}"` : `a voice line of new dialogue "${asset.name}"`
    }
  }

  for (let i = 0; i < out.length; i++) {
    const r = out[i]
    if (r.error) { Logger.error(`Import of ${r.file} failed: ${r.error}`, 'Studio'); continue }
    if (!r.made) r.made = r.use === 'ui' ? 'a UI sound' : `a sound effect${choices[i].loop ? ' that loops' : ''}${r.slices ? `, ${r.slices} slices` : ''}`
    Logger.log(`Imported ${r.file} as ${r.made}`, 'Studio')
    deps.onStep?.(i, 'done', r.made)
  }
  return out
}
