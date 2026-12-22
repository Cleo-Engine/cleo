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

A [Music](../studio/music.md) node plays a piece of music: sections on the audio clock, moved between on the beat or the bar.

```ts
import { MusicNode } from 'cleo'
import { onEvent } from 'cleo/decorators'

const music = this.findNode('Score') as MusicNode
music.play() ; music.stop(1)                 // from the start section; a 1 s fade out
music.goTo('Combat')                         // when the music's rule says (`{ at: 'bar', fade: 2 }` overrides it)
music.stinger('Victory') ; music.intensity = 0.8 ; music.setLayer('Drums', -12, 2)
music.section ; music.bar ; music.beat ; music.isPlaying
music.musicTime ; music.musicBeat ; music.beatPhase   // as heard, smooth from frame to frame

@onEvent('music:Beat', { where: { section: 'Combat' } }) pulse(info) { this.light.intensity = 2 }
```

A Music node fires on the `music` channel unless its **Channel** names another: two pieces of music playing at once, each on a
channel of its own, are told apart that way.

### The music clock

Music keeps time by the audio clock as the player **hears** it: the moment a sound leaves the speakers, which is
the output delay (a few ms on wired speakers, 100 ms or more on Bluetooth) after the audio is made. Events fire,
and every read below moves, on that clock.

```ts
music.musicTime        // seconds from bar 1 beat 1 of what is heard (a loop going round comes back to its start)
music.musicBeat        // beats from bar 1 beat 1, with the fraction
music.beatPhase       // 0..1 through the beat: 0 on the beat. Animate a pulse or a bob by it
music.heardTime       // the audio-clock time heard now: what a music event's info.time is on
music.timeline()      // the music's playback for the next 4 s: what is scheduled, then what it will play by itself

// A press against the beat: what the player heard at the moment they pressed, exact whatever the frame rate.
for (const press of Input.presses('Attack')) {
  if (!press.down) continue
  const off = music.offBeat(press)        // s from the nearest beat: negative early, positive late; null if silent
  if (off !== null && Math.abs(off) < 0.08) this.onBeatAttack()
}
music.timeOfPress(press)                  // the audio-clock time it was heard at
```

`AudioManager.Instance.clock` is the clock itself (`heardNow()`, `ctxAtPerf(ms)`, `perfAtCtx(t)`, `outputDelay`):
what maps an input event's time onto the audio clock and back. The music clock does not follow `App.timeScale`: a
hit-stop or slow motion slows the application, never the music. The tempo map behind every beat is `tempoMap(music)`
(`secondsAtBeat`, `beatAtSeconds`, `beatAtBar`, `barAt`).

An application played to the music (presses on the beat, cues to hit as they come) is made of these pieces and the music's
[event tracks](../studio/music.md#event-tracks-and-channels): lay the cues out as events (a track per kind, a lasting
event for a held one, its value for anything else), hear them as they pass with `@onEvent('cues:*')`, and show the ones
coming up from the playback ahead, each at the heard time it will sound:

```ts
import { eventTrackTimes } from 'cleo'

const now = music.heardTime, ahead = 2
const times = eventTrackTimes(music.music)              // per track: its events' music seconds, in order
for (const span of music.timeline(now, now + ahead)) {  // the playback ahead, a loop going round included
  const end = span.musicStart + (span.ctxEnd - span.ctxStart)
  times.forEach(({ track, secs }) => secs.forEach((s, i) => {
    if (s < span.musicStart || s >= end) return
    const at = span.ctxStart + (s - span.musicStart)     // the heard time it sounds at
    if (at < now || at >= now + ahead) return
    this.showCue(`${span.serial}.${span.pass}.${track.id}.${i}`, track.events[i], at - now)   // id, event, s until
  }))
}
```

Each press is then `music.timeOfPress(press)` against that time: how early or late the player was, exact whatever the
frame rate. A delay the engine cannot see (a TV's picture, a wireless pad) is the application's to take off: an offset the
player sets in its options, kept in their [save](saves.md).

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
changes the same value, or the application leaves Play.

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

Audio.outputVolume: number             // 0..1, after master: the application's volume option
```

An options screen is a handful of sliders:

```ts
onValueChanged(value: number) {
  Audio.mixer.setGain('music', value)
}
```

Every move is smoothed (a few milliseconds even at `seconds = 0`), so a fader never clicks. A bus marked
**Pauses with application** pauses its voices while `App.pause()` holds, and resumes them after.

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

### The listener

The scene is heard from its first active [Listener](../studio/audio.md#listener) node, else from the active camera.
`Audio.listener` chooses which Listener:

```ts
Audio.listener = this.findNode('Drone ears')   // hear the scene from there
Audio.listener = null                          // back to the first active one, else the camera
listener.makeCurrent()                         // the same, from the node
this.scene.audioListener                       // the Listener heard from now, or null (the camera)
```

A chosen Listener that is removed or turned off is passed over.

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

[Audio (editor)](../studio/audio.md) · [Scene and app](scene-and-app.md)
