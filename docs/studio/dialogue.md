# Dialogue and captions

**Dialogue** is what characters say: a conversation played a line at a time, or a set of **barks** of which one plays
each time (a guard's "Who's there?"). Each line has a speaker, its caption, the recorded voice that says it, and
optionally an event it fires. **Captions** write what is said, and what is heard ("[door creaks]"), on the screen.

Each dialogue is a `.dialogue` asset. A [Dialogue node](#the-dialogue-node) plays one: it keeps a copy, refreshed when
the asset is saved. There is no lip sync yet.

## The dialogue tab

**+ Add ▸ Dialogue** in the Assets panel makes one and opens it. The tab lists the lines in order — drag one by its
number to move it — each with its speaker, its caption (type it in place) and its voice; ▶ on a line hears it, with its
caption, ✕ removes it, **+** adds one. ▶ in the toolbar plays from the selected line to the end.

Under the list is the selected line's voice, with its **caption segments** on a lane under the waveform: the caption in
parts, each shown over its stretch of the voice. Drag across the lane to make a part, its edges to retime it,
double-click it to change its words. ✂ cuts the caption at its sentences and times the parts by how much each says;
⤚ makes it one caption again. Below that, the caption as the game shows it. Every change is an undo step, and
**Ctrl+S** saves the dialogue into every Dialogue node that plays it.

### Dialogue

How the lines play.

| Setting | Meaning |
|---|---|
| **Mode** | **In order**: from the first line to the last. **A random line (barks)**: one line each play, never the one before. |
| **Gap** | Seconds between lines. |

### Speakers

Who speaks. **+** adds one.

| Setting | Meaning |
|---|---|
| **At node** | The name of the node the speaker's voice comes from (the character), when the Dialogue node is spatial; empty: the Dialogue node itself. |

A speaker's colour is the colour of its name in captions.

### Line

The selected line.

| Setting | Meaning |
|---|---|
| **Voice** | The sound sample that says it. None: the caption shows for the line's hold, in silence. |
| **Slice** | One slice of the sample, for a recording of many lines. |
| **Caption** | What is said, as captions show it (the whole line, when it has no segments). |
| **Event** | An event the line fires as it starts: `Reveal` on the node's channel (`@onEvent('dialogue:Reveal')`), or `fx:Reveal` on another. |
| **Hold** | Seconds a line without a voice shows for. |

## The Dialogue node

**Audio ▸ Dialogue** adds one. Pick the dialogue in its card (or drop a `.dialogue` from the Assets panel; the pencil
opens it, or makes a new one). ▶ plays it, » skips to the next line, ■ stops, outside Play too; while it plays the header
shows the line being said.

| Setting | Meaning |
|---|---|
| **Play on start** | Start when the scene begins playing. Off by default: dialogue usually waits for a trigger or a script. |
| **Spatial** | Each voice comes from its speaker's node (or this one), heard by distance. Off: heard flat, everywhere (a narrator, a radio call). |
| **Captions** | Show its lines as captions, when the player has captions on. |
| **Volume** | Its voices' level. |
| **Channel** | The event channel it fires on. Empty: `dialogue`. |

From a script: `talk.play()`, `talk.playLine('greet')`, `talk.skip()`, `talk.stop()`, `talk.isPlaying`,
`talk.currentLine`, `talk.finished`. It fires, on its channel (`dialogue` unless its **Channel** names another),
**DialogueStart**, **Line** (each line as it starts), each line's own event, **LineEnd** and **DialogueEnd**: a script
listens with `@onEvent('dialogue:Line')`, or `@onEvent('dialogue:Line', { where: { speaker: 'Mara' } })` for one
speaker's.

## Captions

Captions show at the bottom of the screen: dialogue lines with their speaker's name, and **sound captions** — a sample
with a caption (Sound tab ▸ **Caption**) posts it when one of its voices starts within its range of the listener, with
an arrow for the side it came from, and "x3" when it repeats. Dialogue comes first; at most **Max lines** show.

The project sets how they start (**Options ▸ Project ▸ Audio ▸ Captions**); the player's own choice is kept between
sessions in the game's save storage, and a game's settings menu changes it through `Captions`:

```ts
import { Captions } from 'cleo'
Captions.enabled = true ; Captions.sfx = false ; Captions.size = 'large' ; Captions.background = 0.8
Captions.show('A distant bell tolls', { seconds: 3 })    // a caption of the script's own
```

## Publishing

A Dialogue node carries its dialogue, and its lines' voices ship with the game. A movie render does not draw captions
yet.

## See also

- [Audio](audio.md) — samples, slices and the Voice bus dialogue plays on.
- [Events](../scripting/events.md) — listening on a channel, `@onEvent('dialogue:Line')`.
