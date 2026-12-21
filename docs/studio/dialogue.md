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
double-click it to change its words; Ctrl + click (Cmd on a Mac) picks several, and dragging one of them moves them
all. The wheel zooms the voice about the pointer, a right-drag (or Shift + wheel) pans it, and the fit button beside
its length shows the whole line again. ✂ cuts the caption at its sentences and times the parts by how much each says;
⤚ makes it one caption again. Below that, the caption as the application shows it. Every change is an undo step, and
**Ctrl+S** saves the dialogue into every Dialogue node that plays it.

#### Voice lane keys

**Help ▸ Keyboard Shortcuts** lists them while a dialogue tab is open.

| Key | Does |
|---|---|
| **Wheel** | Zoom the voice about the pointer |
| **Right-drag** | Pan along the voice (so do a sideways swipe and **Shift**+wheel) |
| **Ctrl+click** | Add a caption part to the picked ones, or take it out |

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
| **At node** | The speaker's node (the character), by name or name path (`Guard`, `Town/Guard`): looked for under the Dialogue node's parent first, then anywhere in the scene. The voice comes from there when the Dialogue node is spatial, and the character's [face](faces.md) says the lines. Empty: the Dialogue node itself, and no face. |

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

## Lip sync

A speaker whose node has a [Face node](faces.md#the-face-node) says each line with its mouth. A line can be **baked**:
its voice is read for the mouth shapes it makes (closed for M, B and P, wide open for "ah", rounded, puckered, teeth on
the lip for F and V, and so on), each timed, and its caption's words guide the reading. The face makes each shape with
its visemes, eased from one to the next, over whatever else its mouth is doing (its **Mouth blend** says how much
speech takes over). A line never baked still moves: the jaw opens as loud as the voice is.

Baking happens in Studio, once per line; an application plays the baked shapes and needs nothing else. The first bake of a
session loads the speech reader (about 40 MB) and takes a few seconds; later ones are quick. It reads English best.

| Setting | Meaning |
|---|---|
| **Lip sync** | In the **Dialogue** section: how many voiced lines are not baked (or were baked from another voice or other words), and **Bake all** to bake them. |
| **Mouth** | In the **Line** section: the selected line's mouth: not baked, how many shapes it was baked into, or baked from another voice or other words (bake it again). **Bake** bakes it; ✕ clears it. A mouth baked from another voice than the line's is not used: the jaw follows the voice instead. |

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
sessions in the application's save storage, and an application's settings menu changes it through `Captions`:

```ts
import { Captions } from 'cleo'
Captions.enabled = true ; Captions.sfx = false ; Captions.size = 'large' ; Captions.background = 0.8
Captions.show('A distant bell tolls', { seconds: 3 })    // a caption of the script's own
```

## Publishing

A Dialogue node carries its dialogue, and its lines' voices ship with the application. A movie render does not draw captions
yet.

## See also

- [Audio](audio.md) — samples, slices and the Voice bus dialogue plays on.
- [Events](../scripting/events.md) — listening on a channel, `@onEvent('dialogue:Line')`.
