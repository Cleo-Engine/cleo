# Music

**Music** is adaptive: a song of **stems** that play together on one clock, cut into **sections** that loop or lead
on, with rules for moving between them on the beat, the bar or a section's end, **stingers** laid over the top, and
**markers** that fire events. A game moves the music with the play (calm, then combat on the next bar), and its scripts
follow the music in turn (a light that pulses on each beat, a door that opens on the drop).

Each song is a `.music` asset. A [Music node](#the-music-node) plays one: it keeps a copy of the song, refreshed when
the asset is saved.

## The music tab

**+ Add ▸ Music** in the Assets panel makes a song and opens it. The tab is the song's arrangement along its bars:

- the ruler counts bars and shows the **markers**;
- the sections lane holds the **sections**: drag one to move it, its edges to resize it (in whole bars), across empty
  lane to make one, double-click its name to rename it; a looping section is marked ↻;
- a lane per **stem** shows its sample's waveform on the song's clock.

The toolbar plays it: ▶ from the start section, ■ to stop. Click a section to move to it as the song's
[transitions](#transitions) say, just as a game would, or to play from it when it is silent. Click a stinger to lay it
over the music. **Intensity** previews which stems an intensity brings in. The settings are in Properties; every change
is an undo step, and **Ctrl+S** saves the song into every Music node that plays it.

| Setting | Meaning |
|---|---|
| **Intensity** | 0 to 100%: hear the stems that have an intensity range at this intensity, as a game sets `music.intensity`. |

### Song

The song's clock: what a bar and a beat are, and where the first one falls.

| Setting | Meaning |
|---|---|
| **Tempo** | Beats per minute at the start; [tempo changes](#tempo-and-meter-changes) move it along the song. |
| **Beats per bar** | The meter at the start: 4 for 4/4, 3 for a waltz. |
| **Offset** | Seconds into every stem the first beat of bar 1 falls at: the silence or pickup before it. |
| **Start** | The section a play starts from. |

### Stems

Each stem is a sample playing along the whole song, from bar 1, together with the others. **+** adds one; click one to
set it.

| Setting | Meaning |
|---|---|
| **Name** | What a script calls it (`music.setLayer('Drums', -6)`). |
| **Sample** | The sound sample it plays: its bus, effects and ducking apply. |
| **Volume** | dB. |
| **Intensity** | Heard only while the node's intensity is in a range: drums from 50%, the choir only at full. Off: always heard. |
| **From** | The range's low end. |
| **To** | The range's high end. Crossing into or out of the range fades the stem over a second. |

### Section

The section selected in the arrangement.

| Setting | Meaning |
|---|---|
| **Name** | What a script and a transition call it (`music.goTo('Combat')`). |
| **Start bar** | Where it starts in the song (its stems' bars). |
| **Bars** | How long it is. |
| **Loop** | Plays again from its start at its end, until something moves on. |
| **Then** | Not looping: the section that follows at its end, seamlessly, or the end of the music. |

### Transitions

The rules for moving between sections. A move takes the rule for its two sections, else the one from its section to
**Any**, else from **Any** to its target, else **Any** to **Any**; with none, it lands on the next bar, cut.

| Setting | Meaning |
|---|---|
| **At** | When the move lands: **At once**, the **Next beat**, the **Next bar** or the **Section end** (the end of the loop playing). |
| **Fade** | Seconds the old section fades out and the new one in over, from the landing. 0 cuts. |

### Stingers

Short pieces laid over the music: a hit when the boss appears, a flourish on victory. **+** adds one; ▶ lays it over
the preview.

| Setting | Meaning |
|---|---|
| **Sample** | The sound sample it plays. |
| **Slice** | One slice of it, for a sample with slices. |
| **At** | **At once**, the **Next beat** or the **Next bar**. |
| **Volume** | dB. |

### Markers

Named points of the song, at a bar and beat: each fires an event by its own name as the music passes it
(`@onMusicEvent('Drop')`).

## Tempo and meter changes

A song whose tempo or meter changes along the way keeps every beat where it is heard: from a given beat the tempo is
another, and from a given bar the meter is. Sections, transitions, beats, markers and charts all follow. A song with
none keeps one tempo and one meter throughout.

## Charts

A chart is a rhythm game's notes for the song: lanes (the columns notes fall in), and in them notes at a song beat
(fractional: 4.5 is halfway between the fifth and sixth beat), each a tap or a hold of some beats. A song can hold
several, one per difficulty ('Easy', 'Hard'); a [Rhythm node](rhythm.md) plays one of them over the Music node.

Notes are written on the song's own beats, so a chart follows the music: a looping section replays its notes every
pass, and a move to another section brings that section's notes.

## The Music node

**Audio ▸ Music** adds one. Pick the song in its card (or drop a `.music` from the Assets panel; the pencil opens it, or
makes a new one); ▶ and ■ hear it, and each section's button moves to it, outside Play too. While the game plays, the
header shows the section and bar heard.

| Setting | Meaning |
|---|---|
| **Play on start** | Start when the scene begins playing. |
| **Volume** | Its level over every stem and stinger. |
| **Intensity** | Which stems with an intensity range are heard. |
| **Pauses with game** | Holds while the game is paused, and goes on from the same place. Off: it plays on under a pause menu. |

## Events

As the music plays it fires, on the `audio` channel, at the Music node: **Section** (each section as it starts),
**Transition**, **Bar**, **Beat**, **Marker** (and each marker by its own name), **Stinger**, **Loop**, **MusicStart**
and **MusicEnd**, each as the player hears it: the output delay (a few ms on wired speakers, far more on Bluetooth)
after the audio is made. A script listens with `@onMusicEvent` (see [Events](../scripting/events.md)).

## From a script

```ts
music.play()                          // from the start section
music.goTo('Combat')                  // as the song's rules say: the next beat, say, with its fade
music.goTo('Outro', { at: 'end' })    // at the end of the loop playing
music.stinger('Victory')
music.intensity = 0.8                 // the stems for a tense moment
music.setLayer('Drums', -12, 2)       // dB, over seconds
music.section ; music.bar ; music.beat
music.songTime ; music.beatPhase      // seconds from bar 1, and 0..1 through the beat, as heard
```

The song's clock as heard, and presses against it, are in [Audio](../scripting/audio.md#the-music-clock).

## Publishing

A Music node carries its song, and its stems' and stingers' samples ship with the game. A movie render does not record
music yet.

## See also

- [Audio](audio.md) — samples, buses and the mixer the stems play through.
- [Events](../scripting/events.md) — `@onMusicEvent`.
