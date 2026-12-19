# Video

Playing videos from a script: a Video node on a screen in the world, a UI Video in a menu, and cutscenes over the
whole application. The nodes and their settings are on the [Video](../studio/video.md) page; this is what a script
does with them. Video is an experimental feature: its API may still change.

## A video node

A Video node (and a UI Video) plays like a Sound node:

```ts
import { ModelNode, VideoNode } from 'cleo'

// On a Video Screen (the Model): its Video, paused and played from elsewhere (a button, a trigger's script).
export default class TelevisionNode extends ModelNode {
    public toggle(): void {
        const tv = this.find('video', VideoNode)
        if (!tv) return
        if (tv.isPlaying) tv.pause(); else tv.resume()
    }
}
```

| Member | What it does |
|---|---|
| `play({ offset? })` | Plays from `offset` seconds, else from where it is (the start, once it ended). Does nothing in Studio's authoring scene, which keeps videos still. |
| `pause()`, `resume()` | Stops where it is, and goes on from there. |
| `stop()` | Stops and goes back to the start. |
| `seek(seconds)` | Moves to that point, playing or not. |
| `playhead`, `duration` | Seconds into the video, and its length (`0` until it has loaded). |
| `isPlaying` | Playing, or meaning to be: started and waiting for its file, or held by the application's pause. |
| `ready` | Its file has loaded far enough to show a frame. |
| `onEnded(fn)` | Calls `fn` each time it plays to its end (not when it loops). Returns the function that stops it. |
| `videoId` | The video it plays. Setting it opens that one, playing if the old one was. |
| `gain` | A multiplier on its volume, not saved: what a sequence fades. |

The settings in its card are properties of the same names: `loop`, `muted`, `volume`, `playbackRate`, `bus`,
`spatial`, `showIn`, `pauseWhenUnseen`, `captions`. A Video's picture is the texture in `textureId` (`video:<id>`),
which a material's slot can name to show it.

A field typed `VideoName` lists the project's videos in the inspector and holds the one picked, by id:

```ts
import { VideoNode, type VideoName } from 'cleo'

// On a Video node: the next channel each time `next()` is called.
export default class ChannelsNode extends VideoNode {
    public channels: VideoName[] = []
    private _at = 0

    public next(): void {
        if (this.channels.length === 0) return
        this._at = (this._at + 1) % this.channels.length
        this.videoId = this.channels[this._at]
        this.play()
    }
}
```

A Sequencer audio track drives a Video node as it drives a Sound: put the node in the track's slot.

## Cutscenes

`playCutscene(videoId, options?)` plays a video over the whole application, on top of its UI and with its captions
over it, until it ends or the player skips it, and resolves with how it finished: `'ended'`, `'skipped'`, or
`'failed'` (no such video, or a host with no page).

```ts
import { App, Node, playCutscene, type VideoName } from 'cleo'

export default class IntroNode extends Node {
    public intro: VideoName = ''

    async onStart() {
        await playCutscene(this.intro, { skip: 'afterFirstView', pauseApplication: true })
        await App.loadScene('Level 1')
    }
}
```

| Option | Meaning |
|---|---|
| `skip` | When it can be skipped: `'anyInput'` (the default: a key, a click, a touch or a gamepad button), `'hold'` (held down for `holdSeconds`, the hint filling as it is held), `'afterFirstView'` (any input, once it has been watched to the end on this device), or `'never'`. Inputs in its first 0.4 s are not a skip. |
| `holdSeconds` | How long `'hold'` takes. Default `1`. |
| `skipLabel` | What the hint in the corner says while it can be skipped. Default "Skip" ("Hold to skip"); `''` shows none. |
| `bus` | The mixer bus its sound plays on. Default `'sfx'`. |
| `volume` | `0` to `1`. |
| `captions` | Show its captions (when the player has captions on). Default on. |
| `fit` | `'contain'` (the default: the whole picture, letterboxed) or `'cover'` (filling the view, cropped). |
| `background` | The CSS colour around a letterboxed picture. Default black. |
| `pauseApplication` | Pause the application while it plays, and resume it after if it was running. Default off. |

While it plays it takes every input: none reaches the application under it. Only one plays at a time: a second
`playCutscene` ends the first as skipped. `skipCutscene()` ends the one playing, and `cutscenePlaying()` says whether
one is.

## See also

- [Video](../studio/video.md): importing videos, screens, the Video card, publishing
- [Audio](audio.md): the mixer and its buses
- [UI](ui.md): the UI Video element is a UI node like the others
