# Music

**Music** is adaptive: **stems** that play together on one clock, cut into **sections** that loop or lead
on, with rules for moving between them on the beat, the bar or a section's end, **stingers** laid over the top, and
**event tracks** whose events fire on channels of their own. An application moves the music with the play (calm, then combat
on the next bar), and its scripts follow the music in turn (a light that pulses on each beat, a door that opens on the
drop, a light show on its own channel).

Each piece of music is a `.music` asset. A [Music node](#the-music-node) plays one: it keeps a copy of the music, refreshed when
the asset is saved.

## The music tab

**+ Add ▸ Music** in the Assets panel makes a piece of music and opens it. The tab is the music's arrangement along its bars:

- the ruler counts bars;
- the tempo lane under it holds the [tempo and meter changes](#tempo-and-meter-changes), the tempo along its top row and
  the meter along its bottom one: click a row to add a change there (a tempo change on the grid, a meter change on the
  nearest bar), click a change to select it (the [Clock](#clock) card then shows it), drag one to move it, double-click
  one (the opening tempo and meter at bar 1 too) to set its value;
- the sections lane holds the **sections**: drag one to move it, its edges to resize it (in whole bars), across empty
  lane to make one, double-click its name to rename it;
- the loops lane under it shows, for each looping section, the bars that go round (↻): drag its edges to loop only
  part of the section, an intro before it that plays once on the way in (see [Loop bars](#section));
- a lane per [event track](#event-tracks-and-channels) holds its events, each named on it; **+** under them adds a
  track;
- a lane per **stem** shows its sample's waveform on the music's clock.

Every bar and beat follows the music's [tempo and meter changes](#tempo-and-meter-changes). The settings are in
Properties (titled **Music**), and the [transitions](#transitions) in the **Transitions** tab beside it; every change is
an undo step, and **Ctrl+S** saves the music into every Music node that plays it. The tab's
unsaved mark says whether the music differs from what was saved: an undo back to it clears the mark, and unsaved edits
stay through leaving the tab (another tab, a Play) and coming back.

**Playing it.** The transport plays from the **cursor**, the dimmed line: ▶ plays (and becomes ❚❚ to pause, which holds
the music where it is), ■ stops and puts the cursor back where the playback began, and the buttons either side move the
cursor to the start, back or forward a beat, and to the end. A click on the ruler plays from there; its right-click can
just move the cursor there. The readout shows the time and the bar and beat. Click a section's button to move to it as
the music's [transitions](#transitions) say, just as an application would, or to play from it when it is silent. Click a
stinger to lay it over the music. **Intensity** previews which stems an intensity brings in. With **Follow** on, the
view scrolls to keep the playhead in sight.

**Zooming.** The mouse wheel over the arrangement zooms about the pointer; a right-drag pans it (so do a sideways
swipe and Shift+wheel); − and + zoom about the middle, and the fit button shows the whole music.

**Picking several.** Ctrl + click (Cmd on a Mac) adds a section, an event, or a tempo or meter change to the selection,
or takes it out. Dragging one of them moves them all, and **Delete** deletes them all.

**Events.** In the event track lanes: click an empty spot for an event (named as the track's last one), drag along a lane
for one that lasts, drag events to move them in time and across lanes (to another track), Ctrl-click (or Shift-click)
or Shift-drag to select several. Drag an event's right edge to make it last (a moment becomes one that lasts), and a lasting event's left
edge to move its start, its end kept. With **Snap** on, all of it lands on the grid; off, anywhere.

**Menus.** Right-click a part of the arrangement for what can be done to it:

| Right-click | Menu |
|---|---|
| A section (in its lane, its loop or its toolbar button) | Play from here, Start the music here, Loop, Loop all its bars (when it loops part of them), Rename, Duplicate (after the last section), Delete (not the last one) |
| An event (or the selection it is in) | Play from here, Duplicate (right after them), Make it last a beat or Make a moment, Delete |
| An empty spot of a track, or its name | Add an event here, Play from here, Add an event track, Delete the track |
| A stem | Remove stem (its sample stays in the project) |
| The ruler | Play from here, Move the cursor here |
| A tempo or meter change | Set the tempo (or the beats a bar), Play from here, Delete (not the opening ones) |
| An empty spot of the tempo lane | Add a tempo change here, Add a meter change here, Play from here |

| Setting | Meaning |
|---|---|
| **Intensity** | 0 to 100%: hear the stems that have an intensity range at this intensity, as an application sets `music.intensity`. |
| **Snap** | On: events land on the grid of the division beside it, a whole beat down to an eighth of one, or a third or a sixth for triplets. Off: anywhere. Sections always span whole bars. |
| **Metronome** | A tick on every beat while the music plays, the first of each bar higher. |
| **Onsets** | Marks on each stem where a sound in it starts, to line beats and events up with. |
| **Follow** | Keep the playhead in view while it plays. |

### Keys

The tab's keys work while it has focus (click in it). **Help ▸ Keyboard Shortcuts** lists them while a music tab
is open.

| Key | Does |
|---|---|
| **Space** | Play, or pause; again goes on from there (from the cursor, if it was moved meanwhile) |
| **Home** / **End** | The cursor to the start / the end of the last section |
| **,** / **.** | The cursor back / forward a beat |
| **Esc** | Select nothing |
| **Delete** | Delete the selected events, the selected sections, or the selected tempo and meter changes |
| **Ctrl+D** | Duplicate the selected events, or the selected section |
| **Ctrl+A** | Select every event |
| **←** / **→** | Nudge the selected events a grid step (a sixteenth of a beat with Snap off; **Shift**: a bar) |
| **↑** / **↓** | Move them a track up / down |
| **N** | Snap on / off |
| **M** | Metronome on / off |
| **F** | Follow on / off |
| **+** / **−** / **0** | Zoom in / out / to fit |
| **Wheel** | Zoom about the pointer |
| **Right-drag** | Pan along the music (so do a sideways swipe and **Shift**+wheel) |
| **Ctrl+click** | Add a section, an event, or a tempo or meter change to the selection, or take it out |

### Clock

The music's clock: what a bar and a beat are, and where the first one falls. It shows the tempo or the meter selected in
the tempo lane (click one there), and with none selected the opening tempo and meter, at bar 1.

| Setting | Meaning |
|---|---|
| **Tempo** | Beats per minute: at the start, or from the selected tempo change on; [tempo changes](#tempo-and-meter-changes) move it along the music. |
| **Beats per bar** | The meter: 4 for 4/4, 3 for a waltz. At the start, or from the selected meter change on. |
| **From beat** | Where the selected tempo change starts: a music beat, counted from 0 at bar 1. ✕ deletes the change. |
| **From bar** | Where the selected meter change starts. ✕ deletes the change. |
| **Offset** | Seconds into every stem the first beat of bar 1 falls at: the silence or pickup before it. |
| **Start** | The section a play starts from. |
| **Tap tempo** | Tap along with the beat: the opening tempo follows your taps (their median gap; a pause of two seconds starts again). |
| **Fit offset** | Sets **Offset** to where the first sound of the first stem starts. |

### Event tracks

The music's [event tracks](#event-tracks-and-channels): + adds one, the arrows move one up or down (when two events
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
| **Beat** | The music beat it is on, from 0 at bar 1. |
| **Track** | The track it is in, and so the channel it fires on. |
| **Length** | Beats it lasts, passed on with it (as `length`, and `duration` in seconds); 0 for a moment. |
| **Value** | A value of the application's own passed on with it: a number when it reads as one (`3`, `0.5`), else the text (`red`). |

### Stems

Each stem is a sample playing along the whole piece, from bar 1, together with the others. **+** adds one; click one to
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
| **Start bar** | Where it starts in the music (its stems' bars). |
| **Bars** | How long it is. |
| **Loop** | Plays again at its end, until something moves on: from its start, or from its first loop bar. |
| **Loop bars** | Looping, the bars that go round, counted from 1 at the section's first bar: from one bar to the end of another (the loops lane's edges drag them too). The bars before them play once, on the way in; those after them are not played while it loops. **All** loops the whole section again. |
| **Then** | Not looping: the section that follows at its end, seamlessly, or the end of the music. |

### Transitions

The rules for moving between sections, in a dock tab of their own beside **Music** (**+ Rule** adds one). A move takes
the rule for its two sections, else the one from its section to **Any**, else from **Any** to its target, else **Any**
to **Any**; with none, it lands on the next bar, cut.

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

A piece of music whose tempo or meter changes along the way keeps every beat where it is heard: from a given beat the tempo is
another, and from a given bar the meter is. Sections, transitions, beats and event tracks all follow. A piece of music with none
keeps one tempo and one meter throughout. They are added, moved and set in the music tab's tempo lane, and the
[Clock](#clock) card sets the one selected there.

## Event tracks and channels

An event track is a lane of the music's own events, sent on one event channel: a light show on `lights`, enemy spawns
on `enemies`, camera shakes on `camera`. Each event sits at a music beat (fractional: 4.5 is halfway between the fifth
and sixth beat), has a name, and may last some beats or carry a value of the application's own (a colour, an intensity, which
enemy). As the music passes an event, it fires by its name on its track's channel, at the Music node, as the player
hears it. A track with no channel fires on the Music node's own.

```ts
@onEvent('lights:*') light(info) {                       // everything the music does to the lights
  if (info.event === 'Strobe') this.strobe(info.duration) // seconds it lasts
  else this.flash(info.value)
}
@onEvent('enemies:Spawn') spawn(info) { this.spawner.spawn(info.value) }
```

An event follows the music: a looping section fires its events on every pass, and a move to another section brings
that section's. An event's name can say a channel of its own (`fx:Burst`), as an animation marker's can. Each carries
`{ event, track, music, section, bar, beat, musicBeat, time, value, length, duration, node }`.

An application whose play keeps time with the music (a press on the beat, cues to hit as they come) lays those cues out as
events too, and times the player's presses against the music's clock: see
[The music clock](../scripting/audio.md#the-music-clock).

A piece of music from before event tracks had markers, named points at a bar and beat: they read as a **Markers** track on the
Music node's channel, so `@onEvent('music:Drop')` still hears the marker named Drop.

## The Music node

**Audio ▸ Music** adds one. Pick the music in its card (or drop a `.music` from the Assets panel; the pencil opens it, or
makes a new one); ▶ and ■ hear it, and each section's button moves to it, outside Play too. While the application plays, the
header shows the section and bar heard.

| Setting | Meaning |
|---|---|
| **Play on start** | Start when the scene begins playing. |
| **Volume** | Its level over every stem and stinger. |
| **Intensity** | Which stems with an intensity range are heard. |
| **Pauses with application** | Holds while the application is paused, and goes on from the same place. Off: it plays on under a pause menu. |
| **Channel** | The event channel it fires on. Empty: `music`. Give two pieces of music that play at once a channel each to keep their events apart. |

## Events

As the music plays it fires, at the Music node, on its channel (`music` unless its **Channel** names another):
**Section** (each section as it starts), **Transition**, **Bar**, **Beat**, **Stinger**, **Loop**, **MusicStart** and
**MusicEnd**, and each [event track](#event-tracks-and-channels)'s events on their own channels, each as the player
hears it: the output delay (a few ms on wired speakers, far more on Bluetooth) after the audio is made. A script listens with `@onEvent('music:Beat')`, or
`@onEvent('music:*')` for all of them (see [Events](../scripting/events.md#music-dialogue-and-clip-events)).

## From a script

```ts
music.play()                          // from the start section
music.goTo('Combat')                  // as the music's rules say: the next beat, say, with its fade
music.goTo('Outro', { at: 'end' })    // at the end of the loop playing
music.stinger('Victory')
music.intensity = 0.8                 // the stems for a tense moment
music.setLayer('Drums', -12, 2)       // dB, over seconds
music.section ; music.bar ; music.beat
music.musicTime ; music.beatPhase      // seconds from bar 1, and 0..1 through the beat, as heard
```

The music's clock as heard, and presses against it, are in [Audio](../scripting/audio.md#the-music-clock).

## Publishing

A Music node carries its music, and its stems' and stingers' samples ship with the application. A movie render does not record
music yet.

## See also

- [Audio](audio.md) — samples, buses and the mixer the stems play through.
- [Events](../scripting/events.md) — listening on a channel, `@onEvent('music:Beat')`.
