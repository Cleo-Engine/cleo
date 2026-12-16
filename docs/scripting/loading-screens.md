# Loading screens and intro cards

What an application shows while it starts and while it switches scenes, and the cards it can play first. By default this
is Cleo's own splash, the one Studio opens with: Cleo's logo filling up as the application loads, **CLEO ENGINE** above,
and under it, where Studio's says *Studio*, the application's name and version: `Duskwell (1.0.2)`.

There are three ways to change it, and they stack:

1. **Settings, no code.** Options ▸ Project ▸ Published application ▸ **Splash and loading**: the heading, subtitle,
   colours, background image and logo, the intro cards, a *Made with Cleo Engine* card, and the startup script.
   See [Options](../studio/options.md#published-application).
2. **`LoadingScreen`**, from a script: restyle that screen, or put up one of your own.
3. **`Splash`**, from a script: play full-screen cards (a studio logo, a title card) whenever you like, or choose
   the ones the application plays as it starts.

## The screens

- **The start-up splash** covers the page from the moment it opens until the first scene's first frames run
  smoothly. Its progress bar is the whole start-up as one: downloading the application, starting the graphics and
  compiling the shaders, the textures, then building the first scene.
- **A scene switch's screen** covers the application's view while `App.loadScene` runs with `loadingScreen` set (see
  [Scene and app](scene-and-app.md#the-app-facade)). A load's `title` shows under the heading, in place of the
  application's name. A scene `App.preloadScene` has ready is entered with no screen. One still being preloaded shows
  the screen until it is ready (see [Preloading the next scene](scene-and-app.md#preloading-the-next-scene)).

Both are the same screen, so one style changes both. In Studio, Play in the viewport has no start-up, so it shows
only the scene switches' screens; **Play in window** starts the way the published application does, splash and cards
included.

## The startup script

A script asset chosen as the **Startup script** (Options ▸ Project ▸ Published application ▸ Splash and loading) runs as
the application starts, before anything of it has loaded. It is a module, not a node's script: its top level runs once,
and it can import other scripts as usual.

```ts
// /Boot/Startup.script
import { LoadingScreen, Splash } from 'cleo'

LoadingScreen.style({ title: 'NIGHTFALL', accent: '#c0392b', background: '#0b0b10' })
Splash.atStart([{ text: 'Red Lantern Games presents', seconds: 2 }])
```

What exists when it runs: `LoadingScreen`, `Splash`, `App.onLoadProgress`, `Events`, `Logger`, and the modules it
imports. What does not: the engine's renderer, any scene or node, input, audio. Set things up for later here; do
the application's own work in its scenes' scripts.

A startup script that throws is reported in the console and skipped: the application starts without it. In Studio it runs
each time Play starts, so the scene switches' screens look as they will in the application.

## Restyling Cleo's screen

```ts
LoadingScreen.style(style: LoadingScreenStyle): void   // merged over the current style
LoadingScreen.current: Readonly<LoadingScreenStyle>    // the settings' style with style() over it
LoadingScreen.reset(): void                            // back to the settings
```

| Field | Default | |
|---|---|---|
| `title` | `'CLEO ENGINE'` | The heading. `''` hides it. |
| `subtitle` | `'<name> (<version>)'` | Under it: the application's name and version (Options ▸ Project ▸ Published application). `''` hides it. |
| `background`, `textColor`, `accent` | Cleo's | CSS colours: the screen, its text, and the logo's glow and the bar. |
| `backgroundImage` | none | A picture covering the screen. |
| `logo` | Cleo's | The image that fills with progress. `null`: no logo, a plain bar instead. |
| `showStage`, `showPercent` | `true` | The line under the logo: what is loading, and how far along. |

Fields left out keep what they were: the settings' value, else Cleo's. An image is an `ImageRef`: a `Texture` (a
script field's), a texture asset's id, or a URL.

> An image a script names by texture id is in the application only if something else in it uses that texture. Pick the
> screen's images in the settings (they always ship), and restyle the rest from the script.

## A screen of your own

```ts
LoadingScreen.use(factory: LoadingScreenFactory | null): void   // null: Cleo's again
LoadingScreen.custom: boolean                                   // whether one is in place

type LoadingScreenFactory = (container: HTMLElement, info: LoadingScreenInfo) => LoadingScreenView
interface LoadingScreenInfo { kind: 'startup' | 'scene'; title: string; scene?: string; game: { name: string; version: string } }
interface LoadingScreenView { update(fraction: number, stage: string): void; close(): void | Promise<void> }
```

The factory is called each time a screen opens, with an empty element already covering the page (the start-up)
or the application's view (a scene switch). Build into it with the DOM and return how the engine drives it: `update` with
the progress (0 to 1, never going backwards) and the stage's name, then `close` when the load is done. `close` may
return a promise to animate out; the element is removed after it.

```ts
import { LoadingScreen } from 'cleo'

LoadingScreen.use((container, info) => {
  container.style.background = '#000'
  container.innerHTML = `<div style="position:absolute;bottom:40px;left:40px;color:#fff;font:600 24px sans-serif"></div>`
  const label = container.firstElementChild as HTMLElement
  return {
    update(fraction) { label.textContent = `${info.title} ${Math.round(fraction * 100)}%` },
    async close() {
      container.animate([{ opacity: 1 }, { opacity: 0 }], 300)
      await new Promise(r => setTimeout(r, 300))
    },
  }
})
```

A factory that throws, or returns no view, is reported and Cleo's screen is shown instead; an error inside
`update` or `close` is reported and the load goes on.

## Intro cards

```ts
Splash.play(cards: SplashCard[], options?: { skippable?: boolean }): Promise<void>
Splash.atStart(cards: SplashCard[] | null): void
interface SplashCard { image?: ImageRef; text?: string; background?: string; seconds?: number; fade?: number }
```

A card is an image, a line of text, or both, over a background (black by default). Each fades in (`fade`, 0.6 s),
stays (`seconds`, 2.5 s) and fades out, then the next. A key, a click or a touch skips the card on screen, unless
`skippable` is false. `play` resolves once the last card is gone.

**As the application starts**, it plays the cards from the settings (*Made with Cleo Engine* first when that is on) over
the start-up splash, while loading goes on behind them; the first scene starts once they have ended.
`Splash.atStart` in the startup script replaces those cards, the *Made with Cleo Engine* one included (add
`madeWithCleoCard()` to keep it), and `null` plays none.

**Anywhere else**, `Splash.play` shows cards over everything on demand: a chapter title between scenes, say.

```ts
await Splash.play([{ text: 'Chapter II', seconds: 1.5 }])
await App.loadScene('Crypt', { loadingScreen: true })
```

## What lasts how long

What a script sets (`style`, `use`, `atStart`) lasts as long as its scripts' modules: for the whole application in a
published build, across every `App.loadScene`; in Studio, until Play stops. Each Play starts again from the
settings. A screen opened before a change keeps its look; the next one has it.

## See also

- [Scene and app](scene-and-app.md): `App.loadScene` and `App.onLoadProgress`.
- [Options](../studio/options.md#published-application): the Splash and loading settings.
- [Publishing](../studio/publishing.md): what a published application's page carries.
