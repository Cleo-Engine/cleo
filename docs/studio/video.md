# Video

Video files play in three places: on screens in the world (a TV in a living room, a billboard, a security monitor's
recording), in boxes of the UI (a menu's moving background, a clip in a tutorial), and over the whole application as
cutscenes. Their sound goes through the mixer like any other sound, so the buses' faders, ducking and pause apply to
it, and their captions go to the player's captions.

Video is an [experimental feature](project-features.md): it works, but its settings may still change. Playing a video
from an address, a live stream, a webcam or a shared screen, and videos with transparency, come later.

## Importing videos

Drop an `.mp4`, `.m4v`, `.mov`, `.webm` or `.mkv` file on the Assets panel. A `.webm` with a picture in it is a video;
one with only sound is a sound. Studio reads the file's size, length, frame rate and codec and keeps the file as it
is; nothing is converted. The asset's preview shows a frame from it and what it holds, and takes a captions file
(`.vtt` or `.srt`) to show with it.

What plays everywhere: **H.264 video with AAC sound in an `.mp4`**, which every browser and the desktop application
play, and VP9 or AV1 in a `.webm` for browsers other than older Safaris. HEVC (H.265) plays only where the computer
has a decoder for it, and ProRes nowhere: Studio says so on import. Make the file the size it will be seen at: a
screen across a room needs 1280 × 720 at most.

## Video screens

**Add ▸ Audio & Video ▸ Video Screen** places a screen, 1 m tall and 16:9: a quad, black and a little glossy, with a
Video node under it that shows its picture as the quad's glow and plays its sound from the screen. Dragging a video
from the Assets panel into the viewport places a screen already playing it, shaped like the video.

The screen is a Model like any other: move it, scale it, give its material another look. The Video under it only
puts its picture in one slot of the material (its emission, or its base colour), and the material's own colour
multiplies it: keep the emission colour white for the picture as it is. A screen glows by its emission strength, so
in a dark room it lights nothing but looks bright, as a TV does; lower the strength for a dimmer screen.

A screen out of view costs nothing on the GPU: its picture is written only while something draws it. Its decode goes
on, so it is still where it should be when you look back; **Pause when unseen** stops that too.

## The Video card

A Video node plays a video. Its picture is a texture any material slot can show (see [In a material](#in-a-material)),
and with **Shows in** set, it shows itself in its parent's material. Pick its video at the top of the card, or drop
one on the node. It does not play while you build, as sounds do not: **Play** previews it with its sound, and the
application plays it on its own when it starts.

| Setting | Meaning |
|---|---|
| **Video** | The video it plays, from the project's videos. Its poster and what the file is are shown below it. |
| **Preview** | Plays it here, with its sound, and stops it. |
| **Shows in** | Where it shows its picture on the Model or Decal it is under: **Nothing** (a texture only, for materials to name), the parent's **emission** (a screen), or its **base colour** (a poster lit by the room). The parent's own material is left as it is; the node shows its picture in a copy. |
| **Play on start** | Start playing when the scene starts. |
| **Loop** | Start again at the end. |
| **Speed** | How fast it plays: `1` as recorded, `0.5` half speed, `2` double. |
| **Pause when unseen** | Pause while nothing draws its picture, and go on when something does. Its sound pauses with it. |
| **Captions** | Show the video's captions while it plays, when the player has captions on. |

### Sound

How the video's sound is heard: through the mixer on a bus, from the screen or the same everywhere.

| Setting | Meaning |
|---|---|
| **Muted** | Silent. |
| **Volume** | Its level in dB, before its bus. |
| **Bus** | The mixer bus its sound plays on: **SFX** by default. A video of someone talking can go on **Voice**, so music ducks under it. |
| **Spatial** | Heard from where the node is, quieter with distance and from its side, as a Spatial Sound is (a Video Screen's is on). Off, it is heard the same everywhere. |

### Falloff

How a spatial video's sound drops with distance, as a [Spatial Sound's](audio.md#falloff) does.

| Setting | Meaning |
|---|---|
| **Distance model** | Inverse, linear or exponential: how volume drops with distance. |
| **Reference** | Full volume within this radius. |
| **Max** | Linear falls silent here; the other models only clamp at it. |
| **Rolloff** | How steeply it falls off. 0 is no attenuation. |

## In a material

A video's picture is the texture `video:<video id>`, which the Video card shows to copy. A material slot that names it
shows the picture of whichever Video node is playing that video: several screens can show one broadcast, played once.
Where no node plays it, the slot draws black. A material's slot picker lists the project's videos with its textures.

Only one node writes a video's picture at a time: the one that started playing it last. Two nodes playing the same
video at different places in it show as one.

## In the UI

**Add ▸ UI — Elements ▸ Video** puts a video in a box of the UI. It is drawn by the page, as the rest of the UI is,
so it costs the renderer nothing and turns with a world panel laid flat. See [Video](ui.md#video) on the UI page.

## Cutscenes

A cutscene plays a video over the whole application, on top of its UI, until it ends or the player skips it:

```ts
import { Logger, playCutscene } from 'cleo'

const how = await playCutscene('intro-video-id', { skip: 'hold' })
if (how === 'skipped') Logger.log('skipped the intro', 'Script')
```

It shows the video's captions over it, takes every input while it plays (none reaches the application under it), and
by default lets the application run on underneath; `pauseApplication: true` pauses it until the cutscene ends. See
[Video](../scripting/video.md#cutscenes) in the scripting guide for every option.

## Pausing

A Video pauses with the application (the pause menu, `App.pause`) and goes on when it resumes, picture and sound
together. One whose process mode is **Always** keeps playing: a pause menu's background video. **When paused** plays
only while the application is paused.

## Publishing

A published application carries each video its scenes play, or its materials name, as the file it was imported from,
inside its data (the pack files beside `data.bin`; a long video is cut across several). It is read as it plays,
never whole:

- The desktop application reads it from its packs on disk by range.
- A web build plays it through a small service worker (`cleo-media.js`, written beside `index.html` when the
  application has videos), which reads the packs by range as the video asks. That needs the page to be served over
  HTTPS (or from `localhost`) by a host that answers range requests, as most do. Where the worker cannot run, or the
  browser will not play a video through it, the video is read whole first, which shows as a wait before a long one
  starts.
- Play in window reads it from the packed application Studio leaves for the window.

A browser starts a video with sound only once the page has been used. A video that starts before then plays silent
and gets its sound at the first click or key press; the desktop application starts them with sound.

## Not yet

- A video at an address, a live stream (HLS, DASH), a webcam or a shared screen.
- Videos with transparency.
- A rendered movie (**Render ▸ Movie**) shows a video as it plays in real time, not frame by frame, so a movie with a
  playing screen may not match the video's timing exactly.
- A playing video inside a world panel set to **Hidden by the world**, and a video as a 360° sky.
