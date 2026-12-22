# Audio

Sound is split in two: a **sound sample** asset carries how something sounds, and a **Sound node**
carries where and when it plays.

That split is deliberate — several nodes referencing one sample means retuning one footstep retunes
every footstep in the application.

## Sound samples

Import an audio file (`.wav`, `.mp3`, `.ogg`, `.m4a`, `.flac`, `.aac`, `.opus`, `.webm`) by dropping
it on the Assets panel, with its **Import** button, or with **+ Add ▸ Sound**. Each file is asked about first
([Importing audio](#importing-audio)): what it is for decides the sample's bus and what else is made with it.

Opening a sample shows it as a timeline, and its settings in Properties, from its file down to its
[effect rack](#effects). Every change is an undo step (Ctrl+Z); a slider dragged is one step.

### Importing audio

Before anything is made, a window asks what the file is for, as a model's review does. It plays the file
(the button beside its length), and starts on what the file most likely is: a name with `music`, `theme` or
`bgm` reads as music, `vo` or `voice` as a voice line, `ui` or `click` as a UI sound; a file over 30 seconds
as music; anything else as a sound effect. Several files are asked about one at a time. **Cancel** makes
nothing; the progress window shows each file "Waiting for you" meanwhile, and its Cancel does the same.

| Field | What it does |
|---|---|
| **Use** | **Effect**: a sound effect, a sample on the SFX bus for a [Sound node](#sound-nodes) or a script to play. **UI**: a sample on the UI bus, for menus and buttons. **Music**: a sample on the Music bus, a stem of [music](music.md). **Voice**: a sample on the Voice bus, the voice of a [dialogue](dialogue.md) line. |
| **Loop** | A sound effect that plays round until stopped: an engine, a fire, a hum. |
| **Split into slices** | Each separate sound in the file becomes a [slice](#slices), as the Sound tab's **Detect** makes them: a set of footsteps or impacts recorded in one file. |
| **Music** | The music the sample is a stem of: new music named after the file, music the project has (the stem is added after its own), or the new music of an earlier file of the same import. |
| **Tempo** | New music's beats per minute; **Beats per bar** its meter. Tap tempo and tempo changes are in its Clock card afterwards. |
| **Bar 1 on the first sound** | New music's bars start where its first sound is heard, not at the file's first sample (the Clock card's **Fit offset**). |
| **Dialogue** | The dialogue the line is added to: new dialogue named after the file, dialogue the project has, or the new dialogue of an earlier file. |
| **Speaker** | Who says the line, in dialogue with more than one speaker. |
| **Line** | The line's text, its caption while the voice plays. It can be written later in the dialogue's tab. |
| **The same for the other files** | With several files, the rest go the same way: stems of the same music, the next lines of the same dialogue. |

**Accept & Import** makes the sample, set up for its use, and what goes with it. A sound's bus, loop and
slices change later in its Sound tab like any other's. A sound picked from a Sound node's own slot comes in
as that node's sound, without the window.

### The timeline

- **Overview** — the whole file, with a box over the part shown below: click or drag it to move there.
- **Ruler** and **waveform** — the wheel zooms about the pointer, down to single samples (or the zoom icons;
  **F** fits the file); a right-drag, a sideways swipe or Shift + wheel scrolls. Click to put the **cursor** (where
  play starts); drag to **select** a span (Shift extends it), which then plays on its own, and becomes a slice
  (**S**) or the loop region (**L**).
- **Fades** — the ramps at each end, with a handle each: drag to set the fade's length.
- **Loop** lane — the loop region: drag across the lane to make one, drag it or its edges to move it. Outside
  it the waveform is dimmed.
- **Slices** lane — the [slices](#slices): drag across to make one, drag one or its edges, double-click to
  rename, right-click to play it, make it the loop region or delete it. Ctrl + click (Cmd on a Mac) adds a slice to
  the chosen ones, or takes it out: dragging one of them moves them all, and **Delete** removes them all.
- **Transport** — to the start, nudge the cursor, play or pause (Space), to the end, stop, loop.

Snapping (the magnet) pulls edges, selections and the cursor to the other edges, the loop points and the
cursor. **Enter** goes back to the start, **Home** and **End** move the cursor, **Delete** removes the chosen
slices, **Esc** clears the selection.

#### Timeline keys

While the timeline has focus. **Help ▸ Keyboard Shortcuts** lists them while a Sound tab is open.

| Key | Does |
|---|---|
| **Space** | Play, or pause |
| **Enter** | Stop, and the cursor back to the start |
| **Home** / **End** | The cursor to the start / the end |
| **S** | A slice of the selection |
| **L** | The selection as the loop region |
| **Delete** | Delete the chosen slices |
| **F** | Fit the whole file |
| **Esc** | Clear the selection |
| **Wheel** | Zoom about the pointer |
| **Right-drag** | Scroll along the file (so do a sideways swipe and **Shift**+wheel) |
| **Ctrl+click** | Add a slice to the chosen ones, or take it out |

### Sample

The audio file the sample reads, with its length and size. **Replace file** plays another file with these
settings: the sample, and every node playing it, keep everything else. A sample whose file has gone missing
keeps its settings; one registered at runtime has no file in the project behind it.

### Playback

How loud the sample is, how high, and where it sits between the speakers.

- **Volume** — the sample's own level, in dB (0 dB is the file as recorded). A Sound node's volume multiplies
  on top of it.
- **Pitch** — in semitones, -12 to +24. Speed follows it: there is no time-stretch.
- **Pan** — stereo position. Ignored by a spatial Sound node, whose panner owns the stereo field.
- **Preload** — decode at load rather than on first play, for a sound that must not be late. It applies on the
  next load: in Studio the sample is already decoded.

Double-click a slider's track to put it back (0 st, centre, no fade).

### Loop

Whether the sample repeats, and between which points. **Loop** turns it on; the points are the region on the
Loop lane, or typed here (**From selection** takes the timeline's selection). A region takes effect on the next
play, because a buffer's loop points are read when it starts.

- **Start** — where the loop begins, in seconds.
- **End** — where it ends, in seconds; 0 means the end of the file.

Loop points matter for music: a track that loops at an arbitrary boundary clicks, and a track that
loops at the right one does not.

### Fades

A ramp up from silence when the sample starts (**In**) and down to silence when it stops (**Out**),
in seconds; 0 is off. A stop waits for the fade-out to finish.

### Routing

- **Bus** — where the sample's output is mixed: one of the project's buses (see [Buses](#buses)); the bus icon
  opens the [Mixer](#mixer). A bus the project no longer has shows in orange, and the sample plays on **SFX**
  until it exists again.

### Caption

A sound caption, written on screen ("[door creaks]") when one of this sample's voices starts within its range of the
listener, with an arrow for the side it came from, and counted ("x3") when it repeats while it shows: for players who
cannot hear it. Shown only while the player has captions and sound captions on (see
[Dialogue and captions](dialogue.md#captions)).

| Setting | Meaning |
|---|---|
| **Text** | What the caption says, without brackets. Empty: no caption. |
| **Range** | Metres from the listener it is captioned within (an ambient sound's wherever it is heard). |

### Slices

Named parts of the one file, each played on its own as if it were a sound of its own: one recording holding
every variation of a footstep, a sheet of UI blips, a take of hits. A [Sound node](#sound-nodes) plays one
slice, or a different one at random each time (**Plays**), so every variation shares the sample's decode,
settings and effect rack. Slices are the bands on the timeline's Slices lane.

| Setting | Meaning |
|---|---|
| **Name** | What a Sound node, a clip's sound action or a script plays it by. Unique in the sample. |
| **Start** | Where it begins, in seconds into the file. |
| **End** | Where it ends. Its voice fades out just before (over the sample's **Out** fade, or 15 ms) so a cut through a sound's tail does not click. |
| **Length** | How long it lasts. |
| **Level** | dB, -24 to 24: this slice louder or quieter than the sample, so the variations of one take play evenly. It can raise a slice past the sample's full volume. |
| **Add** | A new slice from the selection, or half a second at the cursor. |
| **Detect** | Finds the sounds in the recording from its loudness and makes a slice of each, replacing the list: each starts just before its sound rises and ends where it has died away, or just before the next one. |
| **Sensitivity** | How loud a sound must rise, between the recording's noise floor and its loudest moment, for Detect to find it: lower finds quieter ones. |
| **Name prefix** | What detected and added slices are named, with a number: `Step 1`, `Step 2`. |
| **Normalize** | Sets every slice's **Level** so its loudest moment is at -3 dB. |
| **Clear** | Deletes every slice. |

### Effects

The sample's own effect rack (each kind is described in the Effects section below): drag a card to reorder, its
switch bypasses it, **+** adds one. A filter, an EQ and a compressor draw the curve their settings make.

## Sound nodes

A Sound node plays a sample from somewhere in the scene: what this emitter does, never what the
sample sounds like. Add **Audio ▸ Spatial Sound** or **Ambient Sound**; both are placed where you drop
them in the viewport.

| Setting | Meaning |
|---|---|
| **Sample** | Which sample asset to play: picked, imported, or dropped from the Assets panel. Its card shows its waveform, the bus it plays on, its length, slices and effects; the pencil (or a double-click on the waveform) opens it in the sample editor. With none, the emitter is silent. |
| **Mode** | **Spatial** emitters are placed in the world and attenuated by distance from the listener; **Ambient** ones are heard unplaced, at a constant level, within their [area](#area). |
| **Volume** | This emitter's level in dB, **on top of** the sample's own. |
| **Loop** | **Sample** follows the sample's own loop setting; **On** or **Off** overrides it for this emitter only. |
| **Plays** | For a sample with [slices](#slices): the **Whole sound**, **One slice**, or a **Random slice** each play, never the one before (every footstep from one take). |
| **Slice** | The slice it plays, with **Plays** on **One slice**. |
| **Play on start** | Start automatically when the scene begins playing. |

Sounds are silent while you author: press **Play** in the toolbar to hear the scene, or audition one
emitter with the play button under its sample. The meter beside it shows how loud the emitter is where the
listener is, and the count how many of its voices are going.

### Falloff

How a spatial sound's volume drops with distance — ambient sounds have none. The curve is drawn from the
same formulae the audio engine uses, so what is plotted is what is heard: drag its two handles to move the
**Reference** and **Max** distances, and while the application plays a line marks where the listener is. **Presets**
cover the common cases, from a small prop to a distant event heard across the map.

| Setting | Meaning |
|---|---|
| **Distance model** | Inverse, linear or exponential: how volume drops with distance. |
| **Reference** | Full volume within this radius; it gets no louder closer in. |
| **Max** | Linear falls silent here; the other models only clamp at it. |
| **Rolloff** | How steeply it falls off. 0 is no attenuation at all. |

### Area

Where an ambient sound is heard: a box, under the node's transform, that the listener walks into. A forest's
birdsong over the forest, a room's tone in the room, a waterfall's roar across its clearing. Inside, it plays at its
full level; over the blend distance inside the faces it fades in, so walking through one never jumps; outside it is
silent, though its voices keep going, so a bed is where it would be when you come back. A sound with no blend distance
still eases in over a few hundredths of a second, so the step does not click. Drag the box's faces in the viewport
to fit it; it shows while the sound is selected. **Whole scene** turns the box off, for what is heard everywhere:
music, a menu's sounds. A new Ambient Sound starts with a 10 × 4 × 10 m box; one saved before areas existed is the whole
scene's.

| Setting | Meaning |
|---|---|
| **Whole scene** | Heard everywhere, the box ignored. |
| **Size** | The box's full extents, under the node's transform. Drag its faces in the viewport. |
| **Blend distance** | Metres inside the faces over which it fades in. |

While the application plays, the card's header shows how much of it the listener hears now.

### Overlap

What happens when an emitter is played again while it still sounds: a gun's shots, footsteps, impacts.
With one voice (the default) a play restarts the sound; with more, each play rings on over the others,
so a rapid-fire gun whose shot has a long tail is one Sound node with enough voices. Press **▶ Play**
again while it sounds to hear them layer; the hint beside it counts the voices going.

| Setting | Meaning |
|---|---|
| **Voices** | How many plays can sound at once, 1 to 32. 1: a new play restarts the sound. |
| **When full** | With every voice busy, a new play **steals** the oldest, the quietest (its volume times how loud the sample is where it has got to, and its distance) or the farthest from the listener, fading it out in 30 ms so the cut does not click; or **Skip new** keeps them all and drops the play. |
| **Stay put** | Spatial: each voice stays where it was played (a shot rings where it was fired) instead of following the emitter. **Steal farthest** needs it, since voices that follow the emitter are all as far away. |
| **Pitch ±** | Each play's pitch moves by a random amount up to this many semitones, either way, so repeats do not sound like one sample. 0.5 is subtle. |
| **Volume ±** | Each play is quieter by a random share up to this (never louder). |
| **Retrigger** | Seconds: a play this soon after the last one is ignored, against stacked footsteps or a double trigger. |

### Occlusion

A spatial sound heard through a wall: while something solid stands between it and the listener it is muffled and
quieter, eased in and out so a pillar passing by does not click. A ray from the listener tests each occluding emitter
a few times a second, through what stands still: moving bodies, characters, vehicles and the prop the emitter rides
on do not block it. The rays a frame may cast are shared by every emitter (**Options ▸ Project ▸ Audio ▸ Occlusion
rays**); the nearest, longest-untested ones go first, and one out of earshot is not tested.

| Setting | Meaning |
|---|---|
| **Occlusion** | Test this emitter, and muffle it while it is blocked. Off by default. |
| **Blocked by** | The collision layers that block it. |
| **Muffled to** | Hz: how far the highs are cut when it is blocked (900 Hz by default). |
| **Quieter by** | dB it drops when it is blocked (-10 dB by default). |

While the application plays, the card's header says whether it is blocked now.

A script plays it the same way (`sound.play()`); `sound.play({ restart: true })` stops every voice for the
new one, and a sequence's audio track always plays its sound that way, without the random pitch and volume.
`sound.play({ slice: 'Step 3' })` plays one slice instead of the node's own (`'*'` a random one, `''` the whole
sample), and `sound.play({ volume: 0.6 })` sets that play's own volume, on top of the node's, without changing
the voices still sounding: one Sound node can play every footstep, each as loud as its gait.

What characters say, captioned, is [Dialogue](dialogue.md). Adaptive music, whose sections move with the play and whose beats and markers fire events, is [Music](music.md).
Footsteps that follow the ground and the knock of things hitting each other are [surfaces](surfaces.md): a
Footsteps node under a character, and the colliders, landscape surfaces and water that say what they are made of.

Sound emitters show an icon in the viewport when **Studio icons** is on in the debug eye menu (a
speaker for a spatial emitter, a waveform for an ambient one), and are picked by it. A
spatial emitter's falloff sphere (drawn at **Max**) and an ambient one's area appear only while that
emitter is selected.

## Listener

Sounds are heard from the camera, until a **Listener** (**Audio ▸ Listener**) is in the scene: spatial sounds, reverb
zones and occlusion are then heard from where it stands. On a third-person character it makes a sound as loud as it is
far from the character, not from the camera behind it.

| Setting | Meaning |
|---|---|
| **Active** | Off, it is never heard from. |
| **Facing** | What decides left and right: **As the node** is turned, or **As the camera** is, which keeps a sound on the side of the screen it is seen on. |

With several, the first active one in the scene tree is heard from. A script can choose another:
`Audio.listener = node` (see [Audio in scripts](../scripting/audio.md#the-listener)).

## Reverb zones

A **Reverb Zone** (**Audio ▸ Reverb Zone**) gives a region a sound of its own: while the LISTENER is inside its box,
the place's reverb rings as the zone says, eased in over its blend distance at the faces. A cave, a hall, a corridor,
the inside of a tent. The reverb plays on the [Environment](#mixer) aux, which every bus that sends to it feeds (SFX
does by default); a sample's own reverb insert is separate and belongs to the sound, not the place.

Where zones overlap they apply in priority order (lowest first, each blended over the result so far), and the
larger box first at equal priority, so the more specific one wins. Under them all is the project's own environment
(**Options ▸ Project ▸ Audio ▸ Environment**), none by default. The card draws the tail the zone rings with and, in
Play, how far inside the listener is.

| Setting | Meaning |
|---|---|
| **Enabled** | Off leaves it in the scene without it changing anything. |
| **Place** | A preset (**Room**, **Hall**, **Corridor**, **Cave**, **Cathedral**, **Forest**, **Underwater**, **None**) or **Custom**. Moving any of the four rows below makes it Custom, starting from the preset. |
| **Decay** | Seconds the tail rings. |
| **Pre-delay** | Seconds before the tail starts: a bigger room comes back later. |
| **Damping** | Hz above which the tail's highs die away: low for soft furnishing, damp stone or water. |
| **Level** | dB of reverb heard. |
| **Snapshot** | A mixer [snapshot](#snapshots) laid over the mix while the listener is inside, as strongly as the zone applies: music down in the cave, the outdoor ambience off indoors. Its name or id. |

### Box

| Setting | Meaning |
|---|---|
| **Size** | The box's full extents, under the node's transform. Drag its faces in the viewport. |
| **Blend distance** | Metres inside the faces over which the zone fades in. |
| **Priority** | Order among overlapping zones: a higher one applies later and wins. |

Changing a decay a long way swaps the impulse over 0.4 s rather than at once, so walking from a room into a hall
never clicks. A movie render rings as the application did.

## Buses

Every sample plays on one of the project's buses. Every project has **Master**, **Music**, **SFX** and **UI**;
a new project also has **Voice** (what dialogue plays on), the **Environment** aux (the place's reverb, silent
until there is one) and a rule that turns music down while a voice speaks. The project's buses, their inserts,
sends and ducking live in `ProjectSettings/audio.json` (see [File formats](../reference/file-formats.md#project-audio-settings--projectsettingsaudiojson)).

Buses nest: each feeds another (its output), and every chain ends at **Master**, which feeds the application's output
volume (**Options ▸ Engine ▸ Audio ▸ Output volume**). An application's options screen is a handful of sliders:

```ts
Audio.mixer.setGain('music', value)
```

## Mixer

The **Mixer** tab (beside Logger and Assets) shows the project's buses as channel strips, Master pinned on the
right. Every change is the project's (saved in `ProjectSettings/audio.json`) and is one undo step; a fader dragged
is one step for the whole drag.

Each strip, top to bottom:

- **Name** — double-click to rename. The bus's id (what a sample and a script name it by) never changes.
- **Inserts** — the bus's effect rack, run top to bottom: drag a card to reorder it, its switch bypasses it, its
  settings open from the sliders icon, **+** adds one. The same effects as a sample's, including **EQ**.
- **Sends** — a level into an aux (a return such as **Environment**), and whether it taps the bus before its fader
  (**pre**) or after it (**post**). Right-click a send to remove it.
- **Output** — the bus this one feeds. Every chain ends at Master.
- **Mute** and **Solo** — mute is saved; solo is an audition (only this bus, what it feeds and what feeds it are
  heard) and is never saved, published or rendered.
- **Fader** — the bus's level in dB: drag the cap (Shift for fine), scroll for half-dB steps, double-click for
  0 dB, or click the readout to type a level (`-6`, `-inf`). A ring marks the level a script or a snapshot has moved
  it to in Play.
- **Meter** — the bus's output, peak and average, with a peak mark that holds and a clip light that stays lit
  until clicked.

The strip's menu (right-click, or its dots) renames, recolours, adds a send to an aux, marks the bus to **pause
with the application** (its sounds pause while `App.pause()` holds; leave it off for a pause menu's music), or deletes a
bus the project added (what fed it feeds Master; samples routed to it play on SFX until a bus of its id exists).

The toolbar adds a **bus** or an **aux**, picks and edits **snapshots**, opens the **ducking** rules, turns the
meters on or off, and locks the Mixer under the viewport in Play, where it shows the application's levels live.

### Snapshots

A snapshot is a saved mix an application moves between: *Combat*, *Underwater*, *Pause menu*. It holds only the values it
changes (a fader, a mute, a send, an insert's parameter); everything else keeps the live mix.

- Pick one in the toolbar to hear the mix crossfade to it. That is an audition: the project always starts on the
  live mix.
- **+** captures the mix as it is now into a new snapshot.
- The sliders icon edits the picked one: its name, its **fade** (seconds a crossfade into it takes unless a script
  says otherwise) and its values, each removable. **Update from mix** recaptures it; **Delete** removes it.

An application crossfades to one with `Audio.mixer.snapshot('Combat')` and lays another over the mix at an intensity with
`Audio.mixer.overlay('Underwater', depth)` (see [Scripting ▸ Audio](../scripting/audio.md#snapshots)). Levels blend
in dB, frequencies in octaves, and a mute switches half way.

### Ducking

A ducking rule turns one bus down while another plays: by default **Voice ducks Music** by 9 dB. Each rule has:

- **Trigger** and **target** — the bus that, while one of its sounds is louder than the **threshold**, turns the
  other down.
- **Amount** — how far down, in dB.
- **Attack**, **Hold** and **Release** — how fast it goes down, how long it stays down after the trigger stops, and
  how fast it comes back. The plot draws the envelope for one second of speech.

A rule follows what the trigger bus's sounds are playing (each sound's level, and its loudness at that moment), not
how loud they are where the listener stands. The strip of a ducked bus shows how far down it is right now.

## Effects

Each sample can carry an effect rack — `filter`, `eq`, `distortion`, `delay`, `reverb`, `compressor` — run
top to bottom, so order matters: a filter before a distortion is not the same patch as one after it.
Because the rack is on the *sample*, every node playing it inherits the effect — the right place for
"this radio always sounds like a radio".

Each insert can be bypassed, moved or removed, and keeps its settings while bypassed. Effects need
Web Audio; a device that falls back to HTML5 audio plays the sample dry.

## The listener

Placed automatically from the active camera, every frame, in the audio pass **after** the camera-rig
pass — so a rig-driven camera's panning is sampled at the same instant as its position rather than
lagging by a frame. There is nothing to set up.

## Playing from script

```ts
const sfx = this.findNode('Explosion') as SoundNode
sfx.play()
sfx.fadeTo(0, 1.5)
```

Full API: [Audio (scripting)](../scripting/audio.md).

> **Sound is silent while you author.** `play()` is a no-op when the scene's sounds are disabled,
> which is how Studio keeps a scene quiet while you work in it. A sound that does nothing in the
> viewport but works in Play is behaving correctly.

## Publishing

Audio sources and sound samples are carried **explicitly** in a project bundle rather than
re-derived, because loop points, fades, bus assignment and effect racks cannot be recovered from a
`.wav`.

## See also

[Audio (scripting)](../scripting/audio.md) · [Assets](assets.md) · [Node inspector](node-inspector.md)
