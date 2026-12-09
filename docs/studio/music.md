# Music

**Music** is adaptive: a song of **stems** that play together on one clock, cut into **sections** that loop or lead
on, with rules for moving between them on the beat, the bar or a section's end, **stingers** laid over the top, and
**event tracks** whose events fire on channels of their own. A game moves the music with the play (calm, then combat
on the next bar), and its scripts follow the music in turn (a light that pulses on each beat, a door that opens on the
drop, a light show on its own channel).

Each song is a `.music` asset. A [Music node](#the-music-node) plays one: it keeps a copy of the song, refreshed when
the asset is saved.

## The music tab

**+ Add ▸ Music** in the Assets panel makes a song and opens it. The tab is the song's arrangement along its bars:

- the ruler counts bars;
- the sections lane holds the **sections**: drag one to move it, its edges to resize it (in whole bars), across empty
  lane to make one, double-click its name to rename it; a looping section is marked ↻;
- a lane per lane of the [chart](#rhythm-charts) being edited holds its notes;
- a lane per [event track](#event-tracks-and-channels) holds its events, each named on it; **+** under them adds a
  track;
- a lane per **stem** shows its sample's waveform on the song's clock.

Every bar and beat follows the song's [tempo and meter changes](#tempo-and-meter-changes). The toolbar plays it: ▶ from
the start section, ■ to stop, or click the ruler to play from there. Click a section to move to it as the song's
[transitions](#transitions) say, just as a game would, or to play from it when it is silent. Click a stinger to lay it
over the music. **Intensity** previews which stems an intensity brings in. The settings are in Properties; every change
is an undo step, and **Ctrl+S** saves the song into every Music node that plays it.

In the chart lanes: click an empty spot for a tap, drag along a lane for a hold, drag notes to move them in time and
across lanes, drag a hold's end to stretch it, Shift-click or Shift-drag to select several, and right-click or press
**Delete** to remove them. Notes snap to the toolbar's **Snap**. The event track lanes work the same way: a click adds
an event (named as the track's last one), a drag one that lasts, and dragging one across lanes moves it to that track.

| Setting | Meaning |
|---|---|
| **Intensity** | 0 to 100%: hear the stems that have an intensity range at this intensity, as a game sets `music.intensity`. |
| **Chart** | The chart edited in the lanes. Properties ▸ Charts adds one, or **+** beside the lanes. |
| **Snap** | How finely notes snap: a whole beat down to an eighth of one, or a third or a sixth for triplets. |
| **Record** | While the song plays, the keys 1 to 9 add notes to the chart's first nine lanes where you hear them (your timing calibration taken off), snapped; a key held for a grid step or more makes a hold. A take is one undo step. |
| **Metronome** | A tick on every beat while the song plays, the first of each bar higher. |
| **Assist** | A tick on every note of the chart while the song plays: to hear the chart against the music. |
| **Onsets** | Marks on each stem where a sound in it starts, to line notes and beats up with. |

### Song

The song's clock: what a bar and a beat are, and where the first one falls.

| Setting | Meaning |
|---|---|
| **Tempo** | Beats per minute at the start; [tempo changes](#tempo-and-meter-changes) move it along the song. |
| **Beats per bar** | The meter at the start: 4 for 4/4, 3 for a waltz. |
| **Offset** | Seconds into every stem the first beat of bar 1 falls at: the silence or pickup before it. |
| **Start** | The section a play starts from. |
| **Tap tempo** | Tap along with the beat: the tempo follows your taps (their median gap; a pause of two seconds starts again). |
| **Fit offset** | Sets **Offset** to where the first sound of the first stem starts. |
| **Tempo changes** | From a song beat (counted from 0 at bar 1), another tempo. |
| **Meter changes** | From a bar, another number of beats per bar. |

### Charts

The song's [rhythm charts](#rhythm-charts), one per difficulty: + adds one, the dot picks the one edited in the lanes,
the copy button starts a new one from it. Under them, the lanes of the chart edited.

| Setting | Meaning |
|---|---|
| **Name** | The chart's name, which a Rhythm node picks it by: a difficulty. |
| **Lanes** | Its lanes, in order: rename one, add one (up to 16), or remove one with its notes. The number is the key that records into it. |

### Note

The notes selected in the lanes: one to set exactly, or several to remove together.

| Setting | Meaning |
|---|---|
| **Beat** | The song beat it is on, from 0 at bar 1. |
| **Lane** | Its lane, from 1. |
| **Length** | Beats it is held for; 0 for a tap. |
| **Tag** | A word of the game's own for it (a kind of note), passed on with its events. |

### Event tracks

The song's [event tracks](#event-tracks-and-channels): + adds one, the arrows move one up or down (when two events
fall together, the upper track's fires first), and the cross removes one with its events.

| Setting | Meaning |
|---|---|
| **Name** | The track's name: what its lane shows, and what its events carry as `track`. |
| **Channel** | The event channel its events fire on (`lights`: `@onEvent('lights:*')` hears them all). Empty: the Music node's own (`music`, unless the node names another). |

### Event

The events selected in the event track lanes: one to set exactly, or several to remove together.

| Setting | Meaning |
|---|---|
| **Name** | What it fires as: `Flash` on its track's channel, or `fx:Flash` on fx. |
| **Beat** | The song beat it is on, from 0 at bar 1. |
| **Track** | The track it is in, and so the channel it fires on. |
| **Length** | Beats it lasts, passed on with it (as `length`, and `duration` in seconds); 0 for a moment. |
| **Value** | A value of the game's own passed on with it: a number when it reads as one (`3`, `0.5`), else the text (`red`). |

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

## Tempo and meter changes

A song whose tempo or meter changes along the way keeps every beat where it is heard: from a given beat the tempo is
another, and from a given bar the meter is. Sections, transitions, beats, event tracks and charts all follow. A song with
none keeps one tempo and one meter throughout.

## Rhythm charts

A chart is a rhythm game's notes for the song: lanes (the columns notes fall in), and in them notes at a song beat
(fractional: 4.5 is halfway between the fifth and sixth beat), each a tap or a hold of some beats. A song can hold
several, one per difficulty ('Easy', 'Hard'); a [Rhythm node](rhythm.md) plays one of them over the Music node.

Notes are written on the song's own beats, so a chart follows the music: a looping section replays its notes every
pass, and a move to another section brings that section's notes.

## Event tracks and channels

An event track is a lane of the song's own events, sent on one event channel: a light show on `lights`, enemy spawns
on `enemies`, camera shakes on `camera`. Each event sits at a song beat (fractional, like a note), has a name, and may
last some beats or carry a value of the game's own (a colour, an intensity, which enemy). As the music passes an
event, it fires by its name on its track's channel, at the Music node, as the player hears it. A track with no channel
fires on the Music node's own.

```ts
@onEvent('lights:*') light(info) {                       // everything the song does to the lights
  if (info.event === 'Strobe') this.strobe(info.duration) // seconds it lasts
  else this.flash(info.value)
}
@onEvent('enemies:Spawn') spawn(info) { this.spawner.spawn(info.value) }
```

An event follows the music as a note does: a looping section fires its events on every pass, and a move to another
section brings that section's. An event's name can say a channel of its own (`fx:Burst`), as an animation marker's
can. Each carries `{ event, track, music, section, bar, beat, songBeat, time, value, length, duration, node }`.

A song from before event tracks had markers, named points at a bar and beat: they read as a **Markers** track on the
Music node's channel, so `@onEvent('music:Drop')` still hears the marker named Drop.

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
| **Channel** | The event channel it fires on. Empty: `music`. Give two songs that play at once a channel each to keep their events apart. |

## Events

As the music plays it fires, at the Music node, on its channel (`music` unless its **Channel** names another):
**Section** (each section as it starts), **Transition**, **Bar**, **Beat**, **Stinger**, **Loop**, **MusicStart** and
**MusicEnd**, and each [event track](#event-tracks-and-channels)'s events on their own channels, each as the player
hears it: the output delay (a few ms on wired speakers, far more on Bluetooth) after the audio is made. A script listens with `@onEvent('music:Beat')`, or
`@onEvent('music:*')` for all of them (see [Events](../scripting/events.md#music-rhythm-dialogue-and-clip-events)).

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
- [Events](../scripting/events.md) — listening on a channel, `@onEvent('music:Beat')`.
