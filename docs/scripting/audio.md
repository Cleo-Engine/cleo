# Audio

Sound is played by `SoundNode`s, which reference a **sound sample** asset. The sample owns the
loudness, loop points, fades, bus and effects; the node owns where it is and when it plays. Several
nodes referencing one sample means retuning one footstep retunes all of them.

Authoring is in [Audio (editor)](../studio/audio.md).

## Playing a sound

```ts
const sfx = this.findNode('Explosion') as SoundNode

sfx.play()
sfx.play({ restart: true })   // every voice stopped for this one (offset, vary: false also)
sfx.play({ slice: 'Step 3' }) // one slice of the sample ('*' a random one, '' the whole sample)
sfx.play({ volume: 0.6 })     // this play's own volume, on top of the node's; the other voices keep theirs
sfx.stop()                    // every voice
sfx.pause()
sfx.resume()
sfx.fadeTo(volume: number, seconds: number): void
sfx.get isPlaying: boolean      // any voice sounding
sfx.get activeVoices: number    // voices going (playing or paused)
sfx.syncSpatial(): void
```

Node properties:

| Property | Meaning |
|---|---|
| `mode` | `'ambient'` (no position) or `'spatial'`. |
| `sampleId` | Which sample asset to play. |
| `volume` | Multiplier on the sample's own volume. |
| `loopMode` | `'inherit'` (follow the sample) / `'on'` / `'off'`. |
| `playOnStart` | |
| `spatial` | Distance model and falloff. |
| `distanceModel`, `refDistance`, `maxDistance`, `rolloffFactor` | Shortcuts into `spatial`. |
| `voices` | How many plays sound at once, 1..32. 1 (the default): a play restarts it. |
| `whenFull` | `'oldest'` / `'quietest'` / `'farthest'` (the voice a play steals when all are busy) or `'skip'`. |
| `voicesStayPut` | Spatial: a voice stays where it was played instead of following the node. |
| `pitchVariation` | Semitones, 0..12: each play's random pitch offset, either way. |
| `volumeVariation` | 0..1: each play is quieter by a random share up to this. |
| `retrigger` | Seconds: a play this soon after the last one is ignored. |
| `slice` | Which [slice](../studio/audio.md#slices) of the sample it plays: `''` the whole sample, a slice's name, or `'*'` (`RANDOM_SLICE`) a different one each play, never the one before. |
| `slices` | The slice names of its sample (read only). |

A field typed `SliceName` names a slice of a Sound node's sample (the node's own, or one under it); the
inspector lists them.

A gun is one node with several `voices`, not a pool of copies: see
[Overlap](../studio/audio.md#overlap).

> `play()` is a **silent no-op** when `scene.soundsEnabled === false`. That is how Studio keeps
> a scene quiet while you author it — so a sound that does nothing in the viewport but works in Play
> is behaving correctly.

## One-shots

A sound node that plays and then despawns is usually cleaner than a pool:

```ts
public playAt(sampleId: string, position: vec3): void {
  const node = this.scene?.instantiate('Sfx One Shot', { position })
  if (!node) return
  const sound = node as SoundNode
  sound.sampleId = sampleId
  sound.play()
  node.after(5, () => node.remove())
}
```

Remember that the timer lives on the node it is scheduled on — here the one-shot itself, which is
fine because it survives long enough to fire.

## Dialogue and captions

A [Dialogue](../studio/dialogue.md) node plays lines with voices and captions; `Captions` is the player's caption choice.

```ts
import { DialogueNode, Captions } from 'cleo'
import { onEvent } from 'cleo/decorators'

const talk = this.findNode('Intro Talk') as DialogueNode
talk.play() ; talk.playLine('greet') ; talk.skip() ; talk.stop()
talk.isPlaying ; talk.currentLine ; talk.finished

Captions.enabled = true ; Captions.sfx = false ; Captions.size = 'large'   // kept between sessions
Captions.show('The radio crackles', { seconds: 3 })

@onEvent('dialogue:Line') said(info) { this.portrait.show(info.speaker) }
@onEvent('dialogue:DialogueEnd', { where: { dialogue: 'Intro' } }) done() { this.openGate() }
```

A Dialogue node fires on the `dialogue` channel unless its **Channel** names another. A line's event can name
one itself: `fx:Reveal` fires `Reveal` on `fx`.

## Music

A [Music](../studio/music.md) node plays a song: sections on the audio clock, moved between on the beat or the bar.

```ts
import { MusicNode } from 'cleo'
import { onEvent } from 'cleo/decorators'

const music = this.findNode('Score') as MusicNode
music.play() ; music.stop(1)                 // from the start section; a 1 s fade out
music.goTo('Combat')                         // when the song's rule says (`{ at: 'bar', fade: 2 }` overrides it)
music.stinger('Victory') ; music.intensity = 0.8 ; music.setLayer('Drums', -12, 2)
music.section ; music.bar ; music.beat ; music.isPlaying
music.songTime ; music.songBeat ; music.beatPhase   // as heard, smooth from frame to frame

@onEvent('music:Beat', { where: { section: 'Combat' } }) pulse(info) { this.light.intensity = 2 }
```

A Music node fires on the `music` channel unless its **Channel** names another: two songs playing at once, each on a
channel of its own, are told apart that way.

### The music clock

Music keeps time by the audio clock as the player **hears** it: the moment a sound leaves the speakers, which is
the output delay (a few ms on wired speakers, 100 ms or more on Bluetooth) after the audio is made. Events fire,
and every read below moves, on that clock.

```ts
music.songTime        // seconds from bar 1 beat 1 of what is heard (a loop going round comes back to its start)
music.songBeat        // beats from bar 1 beat 1, with the fraction
music.beatPhase       // 0..1 through the beat: 0 on the beat. Animate a pulse or a bob by it
music.heardTime       // the audio-clock time heard now: what a music event's info.time is on
music.timeline()      // the song's playback for the next 4 s: what is scheduled, then what it will play by itself

// A press against the beat: what the player heard at the moment they pressed, exact whatever the frame rate.
for (const press of Input.presses('Attack')) {
  if (!press.down) continue
  const off = music.offBeat(press)        // s from the nearest beat: negative early, positive late; null if silent
  if (off !== null && Math.abs(off) < 0.08) this.onBeatAttack()
}
music.timeOfPress(press)                  // the audio-clock time it was heard at
```

`AudioManager.Instance.clock` is the clock itself (`heardNow()`, `ctxAtPerf(ms)`, `perfAtCtx(t)`, `outputDelay`):
what maps an input event's time onto the audio clock and back. The music clock does not follow `Game.timeScale`: a
hit-stop or slow motion slows the game, never the song.

## Rhythm

A [Rhythm](../studio/rhythm.md) node plays one of a song's charts over a Music node: it judges each lane's presses (its
input action's `Input.presses`, at their own times) against the chart's notes on the heard clock, and keeps the score.
It draws nothing; a game reads the notes ahead and draws them.

```ts
import { RhythmNode, Rhythm } from 'cleo'
import { onEvent } from 'cleo/decorators'

const rhythm = this.findNode('Chart') as RhythmNode
for (const note of rhythm.upcoming()) {         // within `lookahead` s, and those just past still within reach
  note.id ; note.lane ; note.beat               // the note in this pass of the song; its lane; its song beat
  note.timeUntil ; note.endUntil                // s until it (and a hold's tail) should cross the hit line, as seen
  note.hold ; note.state                        // 'pending' | 'held' | 'hit' | 'missed' | 'dropped'
  note.judgement ; note.offset                  // once judged: 'Perfect'…'Miss', and ms off (negative early)
}
rhythm.upcoming(2, 0)                           // 2 s ahead, the first lane only
rhythm.combo ; rhythm.maxCombo ; rhythm.score ; rhythm.accuracy ; rhythm.counts ; rhythm.judged
rhythm.press(lane) ; rhythm.release(lane)       // a lane pressed by the game's own input (now, or at a perf time)
rhythm.reset()                                  // the score over
rhythm.chart = 'Hard' ; rhythm.laneActions = ['Left', 'Down', 'Up', 'Right']
rhythm.windows = { perfect: 30 }                // ms, either way
rhythm.music ; rhythm.chartData ; rhythm.lanes

@onEvent('rhythm:Hit') hit(info) { this.flash(info.lane, info.judgement) }
@onEvent('rhythm:Miss', { where: { lane: 0 } }) missLeft() { … }
@onEvent('rhythm:ChartEnd') done(info) { this.showResults(info.score, info.accuracy) }
```

The events are **Hit**, **Miss**, **Judgement** (each hit and miss), **ComboBreak**, **HoldStart**, **HoldEnd**,
**ChartStart** and **ChartEnd**, each with `{ lane, beat, judgement, offset, combo, score, accuracy, time, note,
chart, rhythm }`, on the `rhythm` channel unless the node's **Channel** names another.

The player's calibration is `Rhythm`: `Rhythm.audioOffset` (ms taken off every press: the delay between hearing and
pressing the engine cannot see) and `Rhythm.visualOffset` (ms ahead notes are placed, so they reach the eye as their
sound reaches the ear), kept in the player's preferences over the project's defaults; `Rhythm.reset()` goes back to
those. The tempo map behind every beat is `tempoMap(song)` (`secondsAtBeat`, `beatAtSeconds`, `beatAtBar`, `barAt`).

```ts
// From a settings menu: the built-in calibration screen (needs the Game UI feature). Saves both offsets on Done.
const saved = await Rhythm.calibrate()          // { audioOffset, visualOffset } in ms, or null when cancelled
Rhythm.calibrate({ steps: ['audio'], taps: 20, bpm: 90, styles: { panel: 'Card' } })
```

The arithmetic behind it is `CalibrationSession` and `tapOffset(clicks, taps)` (audio-clock seconds in, the median
lateness out, the warm-up and wild taps left out), for a game that builds a calibration of its own.

## Surfaces

What things are made of, for sound (see [Surfaces](../studio/surfaces.md)): footsteps and impacts by surface.

```ts
import { Surfaces, AudioManager } from 'cleo'

Surfaces.footstep(this, { speed: 3 })           // a step under this node, on whatever it stands on
Surfaces.impact('metal-id', hit.point, 6)        // a surface's impact at a point, as hard as a 6 m/s hit
const ground = Surfaces.at(this.worldPosition, { scene: this.scene })   // { id, name, footsteps, impacts, … }
Surfaces.byName('Wood') ; Surfaces.get(id) ; Surfaces.list ; Surfaces.default
collider.surface = Surfaces.byName('Metal')!.id  // what a ColliderNode is made of
footsteps.step()                                 // a FootstepsNode, stepping by hand

// Any sample once at a point (or unplaced with null), on its own bus: a few of one sample at most at once.
AudioManager.Instance.playAt(sampleId, position, { slice: '*', volume: 0.8, pitchVariation: 1 })
```

A field typed `SurfaceName` is picked from the project's surfaces in the inspector, and holds the id.

## The listener

Placed automatically each frame from the active camera, in the audio pass **after** the camera-rig
pass, with every spatial emitter synced in the same pass. Both ends are therefore sampled at one
instant, which is what stops a rig-driven camera producing panning that lags by a frame.

You do not normally place it yourself, but you can:

```ts
AudioManager.Instance.setListener(position: vec3, forward: vec3, up: vec3): void
```

## The mixer

The project's buses (Studio's **Mixer**): the built-in `master`, `music`, `sfx` and `ui`, plus whatever the project
adds (`voice`, `ambience`...). A script changes their LIVE values: what it sets lasts until the project's mixer
changes the same value, or the game leaves Play.

```ts
import { Audio } from 'cleo'

const mixer = Audio.mixer              // = AudioManager.Instance.mixer

mixer.busIds: BusId[]                  // master first
mixer.has(bus: BusId): boolean
mixer.volume(bus: BusId): number                              // fader, dB
mixer.setVolume(bus: BusId, db: number, seconds = 0): void    // moved over `seconds`
mixer.gain(bus: BusId): number                                // fader as a linear gain (1 = 0 dB)
mixer.setGain(bus: BusId, v: number, seconds = 0): void
mixer.muted(bus: BusId): boolean
mixer.setMuted(bus: BusId, m: boolean): void
mixer.sendLevel(bus: BusId, to: BusId): number                // dB
mixer.setSendLevel(bus: BusId, to: BusId, db: number, seconds = 0): void
mixer.resetToConfig(): void            // every live value back to the project's

Audio.outputVolume: number             // 0..1, after master: the game's volume option
```

An options screen is a handful of sliders:

```ts
onValueChanged(value: number) {
  Audio.mixer.setGain('music', value)
}
```

Every move is smoothed (a few milliseconds even at `seconds = 0`), so a fader never clicks. A bus marked
**Pauses with game** pauses its voices while `Game.pause()` holds, and resumes them after.

### Snapshots

The project's snapshots (Studio's Mixer) by id or name. One base snapshot at a time is crossfaded; overlays lie over
it at an intensity, stacked in the project's order.

```ts
mixer.snapshot(name: string | null, seconds?: number): void   // crossfade to it (null: back to the live mix);
                                                               // seconds defaults to the snapshot's own fade
mixer.activeSnapshot: string | null
mixer.overlay(name: string, intensity = 1, seconds = 0): void  // 0..1, reached over seconds
mixer.clearOverlay(name: string, seconds = 0): void
mixer.overlays(): { id: string; intensity: number }[]
mixer.effectiveVolume(bus: BusId): number                      // the fader as heard, snapshots applied
```

```ts
onStart() { Audio.mixer.snapshot('Combat', 2) }
onUpdate() { Audio.mixer.overlay('Underwater', this.depth / 10, 0.2) }
```

### The place

The reverb the listener hears is the project's environment with the reverb zones that reach the listener blended over
it (see [Reverb zones](../studio/audio.md#reverb-zones)); a zone's own snapshot is laid over the mix as strongly.

```ts
AudioManager.Instance.place: EnvironmentParams   // { decay, preDelay, damping, wet } now
zone.preset = 'cave'                              // a ReverbZoneNode: a preset, or set decay / preDelay / damping / wet
zone.wet = -6
sound.occlusion = true                            // a spatial SoundNode, muffled through walls
```

### Ducking

The project's ducking rules run on their own. A source that is not a sample's voice can count as playing on a bus:

```ts
mixer.reportLevel(bus: BusId, level: number): void   // linear, once a frame while it sounds
mixer.duckGain(bus: BusId): number                   // how far a bus is ducked now, linear
```

### Meters

```ts
const release = mixer.requestMetering()      // analysers on every bus until released
mixer.readMeter(bus: BusId): { peakDb: number; rmsDb: number; clip: boolean } | null
release()
```

## Effects

Each sample can carry an **effect rack**: `filter`, `eq`, `distortion`, `delay`, `reverb`, `compressor`.
Authored per sample in Studio; adjustable at runtime through `EffectRack`.

## The manager

```ts
AudioManager.Instance

get mixer: Mixer
get sounds: Map<string, Sound>
get hasWebAudio: boolean

getSound(id: string): Sound | undefined
getSource(id: string)
addSoundFromBytes(...) ; addSoundFromFile(...)
applySettings(id: string, settings: SoundSettings): void
removeSound(id: string): void
stopAll(): void
suspend(): void ; resume(): void
clear(): void
```

`hasWebAudio` is worth checking before building anything that assumes audio exists.

`suspend()` and `resume()` are the right pair for a tab-visibility handler or a pause menu that
should silence everything rather than duck it.

## A `Sound` directly

```ts
play(slice?: string): number | null   // a voice id; `slice`: only that slice of the sample
slices: readonly SoundSlice[]          // { name, start, end } in seconds
stop(voiceId?: number) ; pause(voiceId?) ; resume(voiceId?)
isPlaying(voiceId?: number): boolean
seek(seconds: number, voiceId?: number)
fade(from: number, to: number, seconds: number, voiceId?: number)
setVoiceVolume(...) ; setVoicePan(...) ; setVoicePosition(...) ; setVoiceSpatial(...)
applySettings(next: SoundSettings): void
onLoad(fn: () => void): void
get duration / settings / source
```

Voice ids let you address one playing instance of a sample when several overlap.

## Attenuation

```ts
attenuationAt(distance: number, settings: SpatialSettings): number
```

Distance models: `'inverse'`, `'linear'`, `'exponential'`. Useful when you want a gameplay value —
how loudly a guard could have heard something — to match what the player hears.

## See also

[Audio (editor)](../studio/audio.md) · [Scene and game](scene-and-game.md)
