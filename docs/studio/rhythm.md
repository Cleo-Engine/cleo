# Rhythm

A rhythm game in Cleo is a song with a chart and a Rhythm node that judges it. The chart (the notes, in lanes) is part
of the song: a `.music` asset can hold several, one per difficulty (see [Rhythm charts](music.md#rhythm-charts)). The Rhythm node
plays one of them over a [Music](music.md#the-music-node) node, judges each lane's presses against its notes, and
keeps the score. It draws nothing: a game reads the notes coming up and draws them its own way, with sprites, UI nodes
or models, and reacts to the judgements as events.

Everything runs on the audio clock as the player **hears** it: a note is due when its sound leaves the speakers, and a
press counts at the moment it was made, not at the frame that read it. A short calibration takes the player's own delay
off (see [Calibration](#calibration)).

## The Rhythm node

**Audio ▸ Rhythm** adds one. It follows the Music node it names, or its parent when that is a Music node, or the
scene's first. Pick the chart in its card and, for each of the chart's lanes, the input action that plays it (actions
are made in the [Input](input.md) panel: one per lane, bound to keys, pad buttons or on-screen buttons). While the game
plays, the header shows the combo and the accuracy.

| Setting | Meaning |
|---|---|
| **Chart** | Which of the song's charts it plays. None chosen: the first. |
| **Lanes** | The input action each lane of the chart is played with. A lane without one takes only a script's presses. |
| **Music** | The Music node whose song it follows. Empty: its parent when that is a Music node, else the scene's first. |
| **Lookahead** | Seconds ahead `upcoming()` lists notes by default: how far up the lane a game shows them. |
| **Channel** | The event channel it fires on. Empty: `rhythm`. Give two players' charts a channel each to keep their events apart. |

### Timing

How far off a press may be and still count, in milliseconds either way. A press within **Perfect** of its note is a
Perfect, within **Great** a Great, and so on; past **Bad** it does not reach the note at all. Bad still hits the note
but breaks the combo, as a miss does.

| Setting | Meaning |
|---|---|
| **Perfect** | Milliseconds: the window for a Perfect (22 by default). |
| **Great** | Milliseconds: the window for a Great (45 by default). |
| **Good** | Milliseconds: the window for a Good (90 by default). |
| **Bad** | Milliseconds: the widest window, past which a press reaches no note and a note left alone is missed (135 by default). |
| **Hold release** | Milliseconds before a hold's end it may be let go and still complete (100 by default). |

### Assist

A tick on every note, exactly on its time: to learn a chart by ear, or to check one against the music.

| Setting | Meaning |
|---|---|
| **Tick on notes** | Play the tick. |
| **Sound** | The sample it plays. None: a short synthesized tick. |
| **Volume** | Its level. |

## Judging

A press goes to the earliest note in its lane that is not judged yet and within **Bad**: a fast run is hit in order,
and a press between two notes never skips one. A press with no note in reach does nothing. A note no press reached is
missed once its window has passed. A hold's head is judged like a tap; let go near its end (within **Hold release**)
or later and it completes, earlier and it is dropped. A hold still held at its end completes by itself.

The chart follows the music: a looping section plays its notes again on every pass, and a move to another section
(`music.goTo`) brings that section's notes. Each note in each pass has its own id (`note.id`), the same every frame,
so a game can keep a sprite per note. Pausing the music keeps what was judged.

The Rhythm node judges before scripts update, so a handler and `onUpdate` see the same frame's results. It does not
follow `Game.timeScale`: a hit-stop or slow motion slows the game, never the song.

## Events

At the Rhythm node, on its channel (`rhythm` unless its **Channel** names another), a script hears **Hit**, **Miss**,
**Judgement** (each hit and each miss), **ComboBreak**, **HoldStart**, **HoldEnd**, **ChartStart** and **ChartEnd**
(the song over and every note judged). Each carries the lane, the judgement, how far off the press was (`offset`, ms,
negative early), the combo, the score and the accuracy so far, so `where` picks the ones a script wants:

```ts
@onEvent('rhythm:Hit') hit(info) { this.flash(info.lane, info.judgement) }
@onEvent('rhythm:Miss', { where: { lane: 0 } }) missLeft() { this.shake() }
@onEvent('rhythm:*') any(info) { this.log(info.event) }
```

See [Events](../scripting/events.md#music-rhythm-dialogue-and-clip-events).

## From a script

```ts
for (const note of rhythm.upcoming()) {                 // the notes to draw, in time order
  const y = hitLineY - note.timeUntil * speed           // seconds until it should cross the line
  drawNote(note.id, note.lane, y, note.hold ? note.endUntil * speed : 0, note.state)
}
rhythm.combo ; rhythm.maxCombo ; rhythm.score ; rhythm.accuracy ; rhythm.counts.Perfect
rhythm.press(2) ; rhythm.release(2)                     // a lane pressed by the game's own input
rhythm.reset()                                          // the score over
```

See [Audio](../scripting/audio.md#rhythm) for every member.

## Calibration

The player's delays the engine cannot see (a TV's picture, a Bluetooth headset the browser under-reports, the
controller itself) are taken off by the player's calibration, kept with their own preferences: an **audio offset**
taken off every press, and a **visual offset** that moves where notes are drawn. `Rhythm.audioOffset` and
`Rhythm.visualOffset` (milliseconds) read and set them; a project's defaults for a new player are in
[Options ▸ Project ▸ Audio](options.md#audio).

`Rhythm.calibrate()` opens a calibration screen of its own over the game (paused, its music held), made of UI
nodes and styled by the project's [UI theme](options.md#ui-theme) when it has the usual styles (**Panel**,
**Title**, **Text**, **Button**). It takes two steps:

- **Audio** — a click track plays; the player taps any key or pad button (or the screen) along with it. The first
  taps are warm-up; the rest, each at the moment it was made, give how late the player lands. Taps too uneven to
  trust start the step over.
- **Visual** — a flash lights with each click as the player sees it; they move the slider (or press left and right)
  until the flash lands with the click.

**Done** saves both; **Cancel** (or Escape, pad B) leaves them as they were; **Skip** passes a step. Call it from a
menu: a browser starts sound only after the player has pressed something. It resolves with the offsets saved, or
null when cancelled (or when the game has no Game UI feature or no Web Audio):

```ts
const saved = await Rhythm.calibrate({ bpm: 100, taps: 16, steps: ['audio', 'visual'] })
```

The screen's words are string-table keys (`rhythm.calibrate.title`, `rhythm.calibrate.audio`, …), so a game's own
[Text](options.md#text) translates them. The visual step measures how late the page shows a picture; a game that
draws its notes on the 3D canvas rather than with UI nodes can be up to a frame different.

## Publishing

A Rhythm node ships with its settings; the chart is in its Music node's song.

## See also

- [Music](music.md) — the song, its sections, tempo and charts.
- [Input](input.md) — the actions lanes are played with.
- [Audio (scripting)](../scripting/audio.md#rhythm) — the Rhythm node, the `Rhythm` API and the music clock.
