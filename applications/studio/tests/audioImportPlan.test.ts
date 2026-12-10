import { describe, expect, it } from 'vitest'
import { DEFAULT_SOUND_SETTINGS } from 'cleo'
import {
  BATCH, defaultAudioChoice, describeAudioChoice, dialogueWithLines, guessAudioUse, lineFor, musicWithStems, settingsForUse,
  speakerFor, stemFor, uniqueSoundId, type AudioImportChoice,
} from '../src/features/sound/audioImport'
import { freeName, groupTargets } from '../src/features/sound/importAudio'
import { firstSoundAt } from '../src/features/sound/sliceDetect'
import { audioChoices } from '../src/features/agentBridge/imports'
import { runUpload } from '../src/features/assets/uploadRouter'
import { buildMusicAsset } from '../src/utils/musicAssets'
import { buildDialogueAsset } from '../src/utils/dialogueAssets'

// The audio import window's choices (sound/audioImport.ts) and how they are made (sound/importAudio.ts): what a file
// most likely is, the sound's settings for its use, music and dialogue built around new sounds, which files go into
// which music or dialogue, and audio routed to the window instead of becoming a sound at once.

const file = (name: string) => new File([new Uint8Array([1, 2, 3])], name)
const choice = (p: Partial<AudioImportChoice>): AudioImportChoice => ({ ...defaultAudioChoice({ file: file('x.wav'), duration: 1 }), ...p })

describe('what a file most likely is', () => {
  it('reads its name first, then its length', () => {
    expect(guessAudioUse('Main Theme.ogg', 5)).toBe('music')
    expect(guessAudioUse('bgm_forest.mp3', 5)).toBe('music')
    expect(guessAudioUse('vo_guard_01.wav', 90)).toBe('voice')
    expect(guessAudioUse('Voice Intro.mp3', 3)).toBe('voice')
    expect(guessAudioUse('ui_click.wav', 0.2)).toBe('ui')
    expect(guessAudioUse('Button Hover.wav', 0.2)).toBe('ui')
    expect(guessAudioUse('Danse Macabre.mp3', 412)).toBe('music')
    expect(guessAudioUse('explosion_big.wav', 2.5)).toBe('effect')
    // A word inside another is not that word: "guide" is no "ui", "online" no "line".
    expect(guessAudioUse('guide_step.wav', 1)).toBe('effect')
    expect(guessAudioUse('online_ping.wav', 1)).toBe('effect')
  })
})

describe('the sound for its use', () => {
  it('goes on its bus, and loops only as an effect asked to', () => {
    expect(settingsForUse(choice({ use: 'effect' })).bus).toBe('sfx')
    expect(settingsForUse(choice({ use: 'ui' })).bus).toBe('ui')
    expect(settingsForUse(choice({ use: 'music' })).bus).toBe('music')
    expect(settingsForUse(choice({ use: 'voice' })).bus).toBe('voice')
    expect(settingsForUse(choice({ use: 'effect', loop: true })).loop).toBe(true)
    expect(settingsForUse(choice({ use: 'music', loop: true })).loop).toBe(false)
    const s = settingsForUse(choice({ use: 'effect' }))
    expect(s.volume).toBe(DEFAULT_SOUND_SETTINGS.volume)
    expect(s.effects).not.toBe(DEFAULT_SOUND_SETTINGS.effects)
  })

  it('takes a free id: the file name, else a numbered one', () => {
    const taken = new Set(['hit.wav', 'hit_1.wav'])
    expect(uniqueSoundId('boom.wav', id => taken.has(id))).toBe('boom.wav')
    expect(uniqueSoundId('hit.wav', id => taken.has(id))).toBe('hit_2.wav')
  })
})

describe('music and dialogue around new sounds', () => {
  it('makes new music of the stems at the tempo, meter and offset given', () => {
    const m = musicWithStems(null, 'Theme', [stemFor('theme.ogg'), stemFor('drums.ogg')], { tempo: 96, beatsPerBar: 3, offset: 0.2314 })
    expect(m.name).toBe('Theme')
    expect(m.music.stems.map(s => [s.name, s.sampleId, s.volume])).toEqual([['theme', 'theme.ogg', 0], ['drums', 'drums.ogg', 0]])
    expect([m.music.tempo, m.music.beatsPerBar, m.music.offset]).toEqual([96, 3, 0.231])
    expect(m.music.sections.length).toBeGreaterThan(0)
  })

  it('adds stems after the ones music has, keeping its clock, as a new object', () => {
    const base = musicWithStems(null, 'Battle', [stemFor('a.ogg')], { tempo: 140, beatsPerBar: 4, offset: 0 })
    const next = musicWithStems(base, 'ignored', [stemFor('b.ogg')], { tempo: 60, beatsPerBar: 7, offset: 9 })
    expect(next.id).toBe(base.id)
    expect(next.name).toBe('Battle')
    expect(next.music.stems.map(s => s.sampleId)).toEqual(['a.ogg', 'b.ogg'])
    expect(next.music.tempo).toBe(140)
    expect(base.music.stems).toHaveLength(1)
  })

  it('makes dialogue of the lines, or adds them after its own, said by a speaker it has', () => {
    const d = dialogueWithLines(null, 'Intro', [lineFor('vo_1.wav', speakerFor(null, ''), 'Halt!')])
    expect(d.name).toBe('Intro')
    expect(d.dialogue.lines.map(l => [l.sampleId, l.text, l.speaker, l.slice, l.hold])).toEqual([['vo_1.wav', 'Halt!', 'speaker-1', '', 2]])
    const two = { ...buildDialogueAsset('Talk'), }
    two.dialogue = { ...two.dialogue, speakers: [...two.dialogue.speakers, { id: 'guard', name: 'Guard', color: '#fff', node: '' }] }
    expect(speakerFor(two, 'guard')).toBe('guard')
    expect(speakerFor(two, 'nobody')).toBe('speaker-1')
    const more = dialogueWithLines(d, 'x', [lineFor('vo_2.wav', 'speaker-1', '')])
    expect(more.dialogue.lines.map(l => l.sampleId)).toEqual(['vo_1.wav', 'vo_2.wav'])
  })

  it('groups files by the music they join: each new one its own, a batch with the first new one', () => {
    const done = [{ sampleId: 'a' }, { sampleId: 'b' }, { sampleId: '' }, { sampleId: 'd' }, { sampleId: 'e' }]
    const existing = buildMusicAsset('Old')
    const groups = groupTargets([
      choice({ use: 'music', musicId: '' }),
      choice({ use: 'music', musicId: BATCH }),
      choice({ use: 'music', musicId: BATCH }),          // failed: left out
      choice({ use: 'music', musicId: existing.id }),
      choice({ use: 'music', musicId: '' }),
    ], done, 'music', c => c.musicId)
    expect([...groups.entries()]).toEqual([['new:0', [0, 1]], [existing.id, [3]], ['new:4', [4]]])
    // Effects and voices are not music's.
    expect(groupTargets([choice({ use: 'effect' })], [{ sampleId: 'a' }], 'music', c => c.musicId).size).toBe(0)
  })

  it('says what a choice makes', () => {
    expect(describeAudioChoice(choice({ use: 'effect', loop: true }), { name: 'fire.wav' })).toMatch(/^A looping sound on the SFX bus/)
    expect(describeAudioChoice(choice({ use: 'music', musicId: '', tempo: 100 }), { name: 'Theme.ogg' })).toMatch(/new music "Theme" at 100 bpm/)
    expect(describeAudioChoice(choice({ use: 'voice', dialogueId: 'd1' }), { name: 'vo.wav', dialogueName: 'Intro' })).toMatch(/a new line of "Intro"/)
    for (const use of ['effect', 'ui', 'music', 'voice'] as const)
      expect(describeAudioChoice(choice({ use }), { name: 'a.wav' })).not.toMatch(/song/i)
  })
})

describe("the agent's audio import", () => {
  const theme = buildMusicAsset('Theme')
  const intro = buildDialogueAsset('Intro')
  const h = { engine: { musicAssets: [theme], dialogueAssets: [intro] } } as any

  it('must say what the audio is for, as the window asks', () => {
    expect(() => audioChoices([file('a.wav')], undefined, h)).toThrow(/audio \{as: "effect" \| "ui" \| "music" \| "voice"\}/)
    expect(() => audioChoices([file('a.wav')], { as: 'song' }, h)).toThrow(/Say what the audio is for/)
  })

  it('makes several files stems of one new music, or of the music it names', () => {
    const fresh = audioChoices([file('a.ogg'), file('b.ogg')], { as: 'music', tempo: 90 }, h)
    expect(fresh.map(c => [c.use, c.musicId, c.tempo])).toEqual([['music', '', 90], ['music', BATCH, 90]])
    expect(audioChoices([file('a.ogg')], { as: 'music', music: 'theme' }, h)[0].musicId).toBe(theme.id)
    expect(() => audioChoices([file('a.ogg')], { as: 'music', music: 'Nope' }, h)).toThrow(/No music named "Nope" \(the project has "Theme"\)/)
  })

  it('makes a voice a line of the dialogue it names, with its text', () => {
    const [c] = audioChoices([file('vo.wav')], { as: 'voice', dialogue: 'Intro', text: 'Halt!' }, h)
    expect([c.use, c.dialogueId, c.text]).toEqual(['voice', intro.id, 'Halt!'])
  })
})

describe('audio dropped on the Assets panel', () => {
  it('goes to the import window, and the rest of the drop after it', async () => {
    const order: string[] = []
    const sound = file('step.wav'), model = file('crate.glb')
    await runUpload([sound, model], {
      importAudio: async files => { order.push(`audio:${files.map(f => f.name).join(',')}`) },
      importModelFiles: async files => { order.push(`models:${files.map(f => f.name).join(',')}`) },
      emit: () => {},
    })
    expect(order).toEqual(['audio:step.wav', 'models:step.wav,crate.glb'])
  })
})

describe('names and the first sound', () => {
  it('names new music or dialogue apart from what the library has', () => {
    expect(freeName('Theme', [{ name: 'Battle' }])).toBe('Theme')
    expect(freeName('Theme', [{ name: 'theme' }, { name: 'Theme 2' }])).toBe('Theme 3')
  })

  it('finds where a recording first sounds, even with no onset to read', () => {
    const w = 0.005
    // 0.3 s of silence, then a steady tone: no rise out of a floor for the onset reading, still a first sound.
    const steady = new Float32Array(7000).map((_, i) => (i * w < 0.3 ? 0 : 0.3))
    expect(firstSoundAt(steady, w)).toBeCloseTo(0.3, 2)
    // A hit after silence: its onset.
    const hit = new Float32Array(400).map((_, i) => (i * w >= 0.5 && i * w < 0.7 ? 0.5 : 0.0005))
    expect(firstSoundAt(hit, w)).toBeCloseTo(0.5, 1)
    expect(firstSoundAt(new Float32Array(100), w)).toBe(0)
  })
})
