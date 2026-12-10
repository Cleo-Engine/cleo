import { useSyncExternalStore } from 'react'
import { DEFAULT_SOUND_SETTINGS, dialoguePartId, musicPartId, type DialogueLine, type MusicStem, type SoundSettings } from 'cleo'
import { buildMusicAsset, type MusicAsset } from '../../utils/musicAssets'
import { buildDialogueAsset, type DialogueAsset } from '../../utils/dialogueAssets'
import type { Peaks } from './waveform'

// What an audio file becomes on its way in, asked in AudioImportModal before anything is made (importAudio.ts makes
// it): a sound effect, a UI sound, music (a stem of a .music asset) or a dialogue line's voice. The pure half, and the
// store the modal reads, as sprites/imageImport.ts is for images.

export type AudioUse = 'effect' | 'ui' | 'music' | 'voice'
export const AUDIO_USES: readonly AudioUse[] = ['effect', 'ui', 'music', 'voice']

/** The mixer bus each use plays on (mixerConfig.ts: voice ducks music by default). */
export const USE_BUS: Record<AudioUse, string> = { effect: 'sfx', ui: 'ui', music: 'music', voice: 'voice' }

/** A music or dialogue target: '' a new one named after the file, BATCH the new one an earlier file of this import made. */
export const BATCH = '@batch'

/** One file in the window: read and decoded first, so the window can play it and say how long it is. */
export interface AudioImportItem {
  file: File
  /** An object URL of the file, for the preview (revoked when the window closes). */
  url: string
  duration: number
  channels: number
  sampleRate: number
  /** Its decoded loudness, for slices and its first sound; null when the browser could not decode it. */
  peaks: Peaks | null
}

export interface AudioImportChoice {
  use: AudioUse
  /** A sound effect that loops. */
  loop: boolean
  /** A sound effect whose separate sounds each become a slice (the Sound tab's Detect). */
  slices: boolean
  /** Music: the music asset (its id) the sound becomes a stem of; '' new music, BATCH the one this import made. */
  musicId: string
  /** New music: its tempo and meter. */
  tempo: number
  beatsPerBar: number
  /** New music: bar 1 where the first sound is heard (the Clock card's Fit offset). */
  fitOffset: boolean
  /** Voice: the dialogue (its id) the sound becomes a line of; '' new dialogue, BATCH the one this import made. */
  dialogueId: string
  /** Voice: a speaker's id in that dialogue; '' its first. */
  speaker: string
  /** Voice: the line's text, its caption. */
  text: string
}

const stemOf = (name: string) => name.replace(/\.[^./\\]+$/, '') || name

/**
 * What a file most likely is, from its name, then its length: a name says music, voice or UI; over 30 s it is music;
 * otherwise a sound effect.
 */
export function guessAudioUse(name: string, duration: number): AudioUse {
  const n = stemOf(name).toLowerCase()
  const word = (re: string) => new RegExp(`(^|[^a-z])(${re})([^a-z]|$)`).test(n)
  if (word('vo|voice|voiceover|line|dialog|dialogue|bark')) return 'voice'
  if (word('music|theme|bgm|ost|soundtrack|score|stem')) return 'music'
  if (word('ui|click|hover|button|menu|select|confirm|cancel|back')) return 'ui'
  if (duration > 30) return 'music'
  return 'effect'
}

/** The window's starting point for an item. */
export function defaultAudioChoice(item: Pick<AudioImportItem, 'file' | 'duration'>): AudioImportChoice {
  return {
    use: guessAudioUse(item.file.name, item.duration),
    loop: false, slices: false,
    musicId: '', tempo: 120, beatsPerBar: 4, fitOffset: true,
    dialogueId: '', speaker: '', text: '',
  }
}

/** The sound's own settings for its use: its bus, and a loop for an effect that loops. */
export function settingsForUse(choice: Pick<AudioImportChoice, 'use' | 'loop'>): SoundSettings {
  return {
    ...DEFAULT_SOUND_SETTINGS,
    effects: [],
    bus: USE_BUS[choice.use],
    loop: choice.use === 'effect' && choice.loop,
  }
}

/** A stem for a sample, named after it. */
export function stemFor(sampleId: string): MusicStem {
  return { id: musicPartId('stem'), name: stemOf(sampleId), sampleId, volume: 0 }
}

/**
 * `base` with `stems` added after its own, or (no base) new music named `name` holding them, at the tempo, meter and
 * offset given. A new object either way: Studio's music is replaced, never edited in place.
 */
export function musicWithStems(
  base: MusicAsset | null, name: string, stems: MusicStem[],
  clock: { tempo: number; beatsPerBar: number; offset: number },
): MusicAsset {
  if (base) return { ...base, music: { ...base.music, stems: [...base.music.stems, ...stems] } }
  const made = buildMusicAsset(name)
  return {
    ...made,
    music: {
      ...made.music,
      tempo: Math.min(400, Math.max(20, clock.tempo || 120)),
      beatsPerBar: Math.min(16, Math.max(1, Math.round(clock.beatsPerBar) || 4)),
      offset: Math.max(0, Math.round(clock.offset * 1000) / 1000),
      stems,
    },
  }
}

/** A dialogue line voiced by `sampleId`, said by `speaker`, captioned `text`. */
export function lineFor(sampleId: string, speaker: string, text: string): DialogueLine {
  return { id: dialoguePartId('line'), speaker, text, sampleId, slice: '', segments: [], event: '', hold: 2 }
}

/** `base` with `lines` added after its own, or (no base) new dialogue named `name` holding them. */
export function dialogueWithLines(base: DialogueAsset | null, name: string, lines: DialogueLine[]): DialogueAsset {
  if (base) return { ...base, dialogue: { ...base.dialogue, lines: [...base.dialogue.lines, ...lines] } }
  const made = buildDialogueAsset(name)
  return { ...made, dialogue: { ...made.dialogue, lines } }
}

/** The speaker a line goes to: the one chosen if that dialogue has it, else its first (a new dialogue's is 'speaker-1'). */
export function speakerFor(dialogue: DialogueAsset | null, chosen: string): string {
  const speakers = dialogue?.dialogue.speakers ?? buildDialogueAsset('x').dialogue.speakers
  return speakers.some(s => s.id === chosen) ? chosen : speakers[0]?.id ?? ''
}

/** A sound id free in `taken`: the file's name, else `stem_1.ext`, `stem_2.ext`... (as a texture's). */
export function uniqueSoundId(filename: string, taken: (id: string) => boolean): string {
  if (!taken(filename)) return filename
  const dot = filename.lastIndexOf('.')
  const stem = dot > 0 ? filename.slice(0, dot) : filename
  const ext = dot > 0 ? filename.slice(dot) : ''
  let n = 1
  while (taken(`${stem}_${n}${ext}`)) n++
  return `${stem}_${n}${ext}`
}

/** "1:05.2", "0:03.4". */
export function formatDuration(seconds: number): string {
  if (!(seconds > 0)) return '0:00.0'
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`
}

/** One line saying what the choice makes, under the window's fields. */
export function describeAudioChoice(choice: AudioImportChoice, ctx: { name: string; musicName?: string; dialogueName?: string; sliceCount?: number }): string {
  const bus = { sfx: 'SFX', ui: 'UI', music: 'Music', voice: 'Voice' }[USE_BUS[choice.use]] ?? USE_BUS[choice.use]
  const sound = `A sound on the ${bus} bus`
  switch (choice.use) {
    case 'effect': {
      const sliced = choice.slices ? (ctx.sliceCount ? `, its ${ctx.sliceCount} sounds as slices` : ', with no separate sounds to slice') : ''
      return `${choice.loop ? 'A looping sound' : 'A sound'} on the ${bus} bus${sliced}, for a Sound node or a script to play.`
    }
    case 'ui': return `${sound}, for menus and buttons: not placed in the world.`
    case 'music': return choice.musicId === ''
      ? `${sound}, the first stem of new music "${stemOf(ctx.name)}" at ${choice.tempo} bpm, ${choice.beatsPerBar}/4${choice.fitOffset ? ', bar 1 on its first sound' : ''}.`
      : `${sound}, a stem of ${choice.musicId === BATCH ? 'the music the first file makes' : `"${ctx.musicName ?? 'the music'}"`}.`
    case 'voice': return choice.dialogueId === ''
      ? `${sound}, the voice of a line of new dialogue "${stemOf(ctx.name)}"${choice.text ? '' : ' (its text can be written later)'}.`
      : `${sound}, the voice of a new line of ${choice.dialogueId === BATCH ? 'the dialogue the first file makes' : `"${ctx.dialogueName ?? 'the dialogue'}"`}.`
  }
}

// --- the store the modal reads ------------------------------------------------------------------------------

interface Pending {
  items: AudioImportItem[]
  defaults: (item: AudioImportItem) => AudioImportChoice
  resolve: (choices: AudioImportChoice[] | null) => void
}

let pending: Pending | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(l => l())

/**
 * Ask about `items` in the window. Resolves with a choice per item, in order, or null when the import is cancelled.
 * A second request while one is open waits for it.
 */
export function requestAudioImport(items: AudioImportItem[], defaults: Pending['defaults']): Promise<AudioImportChoice[] | null> {
  if (!items.length) return Promise.resolve([])
  const open = (): Promise<AudioImportChoice[] | null> => new Promise(resolve => {
    pending = { items, defaults, resolve: choices => { pending = null; notify(); resolve(choices) } }
    notify()
  })
  if (!pending) return open()
  return new Promise(resolve => {
    const wait = () => { if (!pending) { listeners.delete(wait); open().then(resolve) } }
    listeners.add(wait)
  })
}

/** Close the open request as cancelled (the progress window's Cancel). */
export function cancelAudioImport(): void { pending?.resolve(null) }

/** Whether the window is open, for whoever must not start another import under it (the agent). */
export function audioImportOpen(): boolean { return pending !== null }

/** The open request, for the modal. */
export function usePendingAudioImport(): Pending | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => pending,
  )
}
