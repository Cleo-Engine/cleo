# UI

UI elements are ordinary scene nodes with their own layout pass. That means a HUD is part of the
scene tree, can be spawned and despawned, can carry scripts, and is edited with the same tools as
everything else.

The eleven node types and their properties are in
[Node types → UI](../reference/node-types.md#ui); authoring is in [UI (editor)](../studio/ui.md).

## Screen space and world space

A `UIRootNode` is either:

- **screen** — a HUD. Ignores `Node.position` / `rotation` / `scale` entirely; everything is
  anchors and offsets, scaled from a reference resolution (default `1920 × 1080`).
- **world** — a panel that lives in the scene, above a machine or over an enemy's head. Uses the
  node transform, and can billboard, clamp to screen edges and hide behind the camera.

## Layout

Rectangles are authored as an **anchor** pair against the parent, plus two **offsets**.

```ts
anchorMin: [number, number]     // 0..1 of the parent rect
anchorMax: [number, number]
offsetMin: [number, number]     // pixels from the anchor
offsetMax: [number, number]
pivot: [number, number]
```

| Anchors | Behaviour |
|---|---|
| both `[0, 0]` | Pinned to one corner; fixed size. |
| min `[0,0]`, max `[1,1]` | Stretches with the parent. |
| both `[0.5, 0.5]` | Pinned to the centre; fixed size. Centred with symmetric offsets, e.g. `setRect(-50, -20, 100, 40)`. The offsets are the rect's corners; the inspector's **Pos X** is where the pivot sits. |
| min `[0,0]`, max `[1,0]` | Full width, fixed height — a top or bottom bar. |

Helpers:

```ts
setRect(x: number, y: number, w: number, h: number): UINode
setAnchor(x: number, y: number): UINode
stretch(l: number, t: number, r: number, b: number): UINode
```

Each returns the node, so they chain: `label.setAnchor(0.5, 0).setRect(-100, 20, 200, 40)`.

Resolved values are read-only and **live objects rewritten in place**: `rect`, `localRect`,
`screenRect`, `clipRect`, `resolvedOpacity`, `resolvedVisible`, `onScreen`, `measuredContentSize`.

`sizing: 'content'` makes an element size itself to what it contains rather than to its rect.

## Containers

`UIStackNode` lays children out in a row or column with a `gap`, a `justify` and an `align`, inside its border and
`padding`, CSS flexbox's way; with `wrap` they flow onto more lines. `UISpacerNode` has a `flex` weight and pushes
things apart. `UIGridNode` puts them in cells (`columns`, `cellSize`, `spacing`). Between them you rarely need to
position anything by hand. Set `sizing = 'content'` on a stack or a grid and it fits what it holds.

Each child says how it sits in a stack:

```ts
item.grow = 1               // take the free space (a Spacer's flex is its grow)
item.shrink = 1             // give some back when they do not fit (default 0: they overflow)
item.basis = 120            // its size along the stack before growing or shrinking (-1: its own)
item.minSize = [80, 0]      // limits, width and height (0: none)
item.maxSize = [240, 0]
item.margin = [8, 0, 8, 0]  // left, top, right, bottom
item.alignSelf = 'end'      // across the stack: 'auto' follows the stack's align
badge.ignoreLayout = true   // placed by its own anchors inside the stack, out of the flow
```

A `UIScrollNode` shows part of what it holds, clipping the rest: a list longer than the screen. The wheel scrolls it,
and so does the focus moving onto an element out of view.

```ts
list.scroll                 // [x, y] scrolled, in reference units; set it to jump
list.scrollBy(0, 120)       // a page down
list.scrollIntoView(item)   // the least scroll that shows it
list.maxScroll              // how far it goes
list.contentSize            // how far its children reach
```

## Colours

`tint` and the other colour fields are **sRGB `0..1` RGBA**, not linear. `[1, 0, 0, 1]` is red at
full alpha. Beyond a flat fill, an element has a `gradientColor` it fades into (at `gradientAngle`
degrees), per-corner `cornerRadii`, and a drop shadow (`shadowColor`, `shadowOffset`, `shadowBlur`,
`shadowSpread`; a Text's is its letters' shadow). An image shows a region of its texture with `uvRect`,
repeats with `fit = 'tile'`, and nine-slices with `slice` (left, top, right, bottom, in the image's pixels).

## Styles

The project's UI theme (Options ▸ Project ▸ UI theme) holds named styles. An element pointing at one with
`style` shows every value the style sets, unless it sets that value itself; its getters read what shows.

```ts
button.style = 'Primary'
button.tint                      // the style's colour, as drawn
button.tint = [1, 0, 0, 1]       // set here: kept over the style ('tint' is in button.styleOverrides)
button.resetStyleOverride('tint') // the style's again
button.look()                    // every styled value as it shows now, its state's (hover, pressed...) included
```

An application can switch the whole theme, a high-contrast one from its settings menu, say:

```ts
import { setUITheme, uiTheme } from 'cleo'
const normal = uiTheme()
setUITheme({ ...normal, tokens: { ...normal.tokens, text: [1, 1, 0, 1] } })
```

## Writing a HUD

One script for the whole HUD, rather than one per element: find the widgets once, write them every
frame.

```ts
import { Node, UIProgressBarNode, UIRootNode, UITextNode } from 'cleo'

export default class HudNode extends UIRootNode {
  private _player: Node | null = null
  private _clock: UITextNode | null = null
  private _health: UIProgressBarNode | null = null

  onStart() {
    this._player = this.findNode('Playable')
    this._clock  = this._find('Clock')  as UITextNode
    this._health = this._find('Health') as UIProgressBarNode

    const player = this._player as any
    if (this._health && player) {
      this._health.min = 0
      this._health.max = player.maxHealth ?? 100
    }
  }

  onUpdate() {
    const player = this._player as any
    if (this._clock)  this._clock.text = this.clockText()
    if (this._health && player) this._health.value = player.health
  }

  /** Depth-first over this root's own subtree — getChildByName is direct children only. */
  private _find(name: string): Node | null {
    const walk = (node: Node): Node | null => {
      for (const child of node.children) {
        if (child.name === name) return child
        const found = walk(child)
        if (found) return found
      }
      return null
    }
    return walk(this)
  }
}
```

Two things make this cheap enough to do every frame:

- **Assigning an unchanged value early-returns.** Writing the same string to `text` or the same
  number to `value` does nothing.
- **The UI layout pass runs after every `onUpdate`**, so a value written here is on screen the same
  frame, not one behind.

Skipping missing widgets rather than asserting lets you build a HUD up a piece at a time.

## Widget events

A widget sends an event on the `ui` channel when the player uses it. The event is dispatched **at the
widget**, with the widget as its first argument, and bubbles up through its ancestors. One controller
script on a menu's root therefore hears every widget under it:

```ts
import { App, UIRootNode, UISliderNode } from 'cleo'
import { eventListener } from 'cleo/decorators'

export default class PauseMenuNode extends UIRootNode {
  @eventListener('ui:Pressed', { where: { name: 'Resume' } })
  resume() { this.visible = false; App.resume() }

  @eventListener('ui:Pressed', { where: { name: 'Quit' } })
  quit() { App.loadScene('Title') }

  @eventListener('ui:ValueChanged', { where: { name: 'Volume' } })
  volume(_slider: UISliderNode, value: number) { /* … */ }
}
```

| Event | Sent by | Arguments |
|---|---|---|
| `ui:Pressed` | A button, when clicked, `press()`ed, or Submitted while it holds the focus (not while `disabled`) | the button |
| `ui:ValueChanged` | A slider, toggle or text field, when the player changes it | the widget, its new value (`number`, `boolean` or `string`) |
| `ui:Submitted` | A text field, on Enter or `submit()` | the field, its value |
| `ui:Focused` | An element, when it takes the focus | the element |
| `ui:Blurred` | An element, when it loses the focus | the element |
| `ui:Cancel` | The focused element, on the UI map's Cancel (Escape, pad B) | the element |
| `ui:ScreenOpened` | A root, when `UI.screens.push` opens it | the root |
| `ui:ScreenClosed` | A root, when it closes as a screen | the root |
| `ui:Selected` | A List, when the focus moves onto another entry or a script selects one | the list, the index, the item |
| `ui:Rebound` | A Key Capture, when it bound the key the player pressed | the key capture, the action, the source |

- **`where` matches the first argument**, the widget, so `{ name: 'Resume' }` picks one button. Without
  it, the listener hears every widget under the node; `Events.current.target` is the widget too.
- **They work while the application is paused.** A click is delivered at once, whatever the pause.
- **A listener that throws is reported** in the console, and the other listeners still run.
- **`UIEvents.Pressed`** and the other `UIEvents` names spell the same strings, for code that would
  rather not type them.

See [Events](events.md) for listening at a node, capture, `stopPropagation` and the rest.

### Handlers in the widget's own script

A widget's own script can override its handler instead. It runs first, then the event is sent:

```ts
onPress(): void                          // UIButtonNode
onValueChanged(value: number): void      // UISliderNode
onValueChanged(checked: boolean): void   // UIToggleNode
onValueChanged(value: string): void      // UITextInputNode
onSubmit(value: string): void            // UITextInputNode
```

```ts
import { UIButtonNode, App } from 'cleo'

export default class PlayButtonNode extends UIButtonNode {
  public targetScene: string = 'Level 1'

  onPress() { App.loadScene(this.targetScene) }
}
```

Assigning another widget's handler from a controller (`resume.onPress = () => …`) still works, but
the script editor marks it as deprecated: it replaces any script the button has of its own, and a hot
reload of that script removes it. Listen for the event instead, and fire a button with `press()`,
which honours `disabled`.

> **Assigning `value` sends nothing** — only user input does. That is what stops a script mirroring a
> value into a widget from re-entering itself. To apply a value as if the user had, use
> `setValueFromFraction`, `nudge()`, `toggle()`, `setValueFromInput()` or `press()`.

## Focus and navigation

A menu can be played with the keyboard and a pad. Open it as a [screen](#screens), or give one of its
elements the **focus**, and from then on the `UI` input map drives the menu, every frame, paused or
not:

| Action | Default keys | What it does |
|---|---|---|
| **Navigate** | Arrow keys, left stick | Moves the focus to the nearest element that way on screen. Held, it repeats. |
| **Submit** | Enter, pad A | `activate()`s the focused element: a button presses, a toggle flips, a text field takes the keyboard. |
| **Cancel** | Escape, pad B | Sends `ui:Cancel` at the focused element, bubbling up to the menu. |

Tab and Shift+Tab move along the tree, round and round. Left and right move a focused slider's
value instead of the focus (up and down, for a vertical one).

```ts
import { App, UIRootNode, UIButtonNode } from 'cleo'
import { eventListener } from 'cleo/decorators'

export default class PauseMenuNode extends UIRootNode {
  open() {
    App.pause()
    this.visible = true
    this.getNode<UIButtonNode>('Card/Resume')?.focus()   // the pad and keys now move through this menu
  }

  @eventListener('ui:Cancel')
  back() { this.close() }

  close() {
    this.visible = false
    App.resume()
  }
}
```

- **Nothing is focused until a script says so**, by opening a screen or calling `focus()`. A menu that
  does neither behaves as it did: clicks press its buttons, and any keys it reads itself are its own. A
  click on a button takes the focus only inside the menu being navigated.
- **The frame a menu takes the focus**, the key that opened it does nothing in it: holding Down while
  opening a menu does not move its focus, and the Enter that opened it does not press its first button.
- **The focus follows the screen.** An element that is hidden, disabled or removed hands the focus to
  the nearest element left in its menu; when the menu itself is hidden, nothing is focused.
- **Neighbours** are found on screen. To route the focus another way, name them on the element:
  `focusUp`, `focusDown`, `focusLeft`, `focusRight`, `focusNext` and `focusPrevious` (Studio: the
  **Focus** card). `focusWrap` on the root wraps the arrows round at the edges.
- **What can take it** is `focusMode`: `'auto'` (a usable button, slider, toggle or text field),
  `'always'` (any element, an inventory slot drawn as a panel), `'never'`.

| Member | On | |
|---|---|---|
| `focus()` | any element | Take the focus, with the ring showing. Returns false if it cannot. |
| `blur()` | any element | Let it go: nothing is focused, and the menu stops navigating. |
| `focused`, `focusVisible` | any element | Holds the focus; the ring shows (not after a click). |
| `moveFocus(direction)` | any element | One step: `'up'`, `'down'`, `'left'`, `'right'`, `'next'`, `'previous'`. |
| `activate()` | any element | What Submit does to it. |
| `acceptsFocus` | any element | Whether it can take the focus now, by its `focusMode`. |
| `nudge(steps)` | slider | Move the value by its `step` (or a twentieth of the range), as the player. |
| `editing`, `setEditing(on)` | text field | It holds the keyboard; give it or take it back. |

`UI.focused` is the element holding the focus, or null.

## Screens

`UI.screens` is a stack of menus, each a screen Canvas (a `UIRootNode`). The top one is the menu being
navigated: the focus lands on its first element (or its **Initial focus**) once it is laid out, and
nothing below it takes the focus or, by default, a click.

```ts
import { UI, UIRootNode } from 'cleo'
import { onAction } from 'cleo/decorators'

export default class HudNode extends UIRootNode {
  @onAction('Pause')
  togglePause() {
    const menu = this.scene.findNode('Pause Menu') as UIRootNode
    if (UI.screens.has(menu)) UI.screens.remove(menu)
    else UI.screens.push(menu, { pausesGame: true, closeOnCancel: true })
  }
}
```

Escape is both the UI map's Pause and its Cancel. While this menu is open the application is paused, and with it
the HUD's script (its process mode inherits), so the second Escape is heard as Cancel, which closes the
menu. A script that must hear its keys while a paused menu is open needs `processMode = 'always'`.

| Member | |
|---|---|
| `UI.screens.push(root, options?)` | Open a Canvas on top. It is shown while open, and its script runs while paused. Returns it, or null. |
| `UI.screens.push('Template', options?)` | Make a Canvas from a template and open it; it is removed again when it closes. |
| `UI.screens.pop()` | Close the top screen. Returns it, or null. |
| `UI.screens.remove(root)` | Close one wherever it is in the stack. |
| `UI.screens.clear()` | Close them all. |
| `UI.screens.top`, `.list`, `.has(root)` | The top screen; all of them, bottom first; whether one is open. |

What a screen does while it is open comes from its root's **Screen stack** settings, which `push`'s
`options` override for that push:

| Option | Default | While open |
|---|---|---|
| `pausesGame` | `false` | The application is paused. It resumes when the last screen that paused it closes; an application paused already stays paused. |
| `blocksGameInput` | `true` | The application's input maps are off, all but `UI`. |
| `freesCursor` | `true` | The mouse is free; it is captured again afterwards if it was. |
| `blocksBelow` | `true` | It takes every click over it, nothing under it is clicked, `Input.mouse.overUI` is true over it, and the touch controls hide. |
| `closeOnCancel` | `false` | Cancel (Escape, pad B) closes it, unless a `ui:Cancel` listener calls `Events.current.cancel()`. |
| `initialFocus` | `''` | The element, by name, the focus lands on. Empty: the first that can take it. |

- **Each setting is undone by the last screen that wants it**: close a pause menu under an options
  screen that also pauses and the application stays paused until the options screen closes too.
- **The key or click that opens or closes a screen does nothing else.** What is held at that moment
  reads as up until it is let go: the Enter that opened a menu does not press its first button, and
  the click on Resume does not fire the gun bound to the mouse button.
- **Closing gives the focus back** to the element that held it before the screen opened.
- **A screen whose root is removed or despawned closes** on the next frame, giving back what it took.
- **Loading a scene from a menu** gives the application back what the open screens took.

## Showing and hiding

UI is the only node family that **persists `visible`**, so hiding a panel in Studio stays hidden
at runtime.

```ts
private _pip(bar: UIProgressBarNode | null, left: number, duration: number): void {
  if (!bar) return
  const running = left > 0
  if (bar.visible !== running) bar.visible = running     // only write on a change
  if (running) bar.value = left / Math.max(0.001, duration)
}
```

## Progress bars

`min`, `max`, `value`, `direction` (`'ltr' | 'rtl' | 'btt' | 'ttb'`), and `smoothing`, which eases
the fill toward its target. Smoothing advances in `update`, so it **freezes while paused** — which
is what you want for a pause menu, and worth knowing if you expected a bar to keep animating.

## World-space UI

```ts
space: 'world'
uiTargetId: string            // node to follow
referenceDistance: number     // distance at which scale is 1
minScale / maxScale: number
billboard: boolean
clampToScreen: boolean        // keep an off-screen marker at the edge
hideBehindCamera: boolean
depthComposite: boolean       // drawn into the frame: what stands in front of it hides it
```

Readouts: `scaleFactor`, `origin`, `offscreen`, `edgeAngleDeg`. `edgeAngleDeg` is what you point an
off-screen arrow with.

A world canvas with **Hidden by the world** (`depthComposite`) is drawn into the application's frame while it runs, so what
stands in front of it hides it; see [UI → Canvases](../studio/ui.md#canvases). `root.composited` says whether it is
drawn that way now (the page can draw its elements, and it is not clamped to the screen).

## Menus and pausing

The simplest pause menu is a [screen](#screens) with `pausesGame`: `UI.screens.push(menu, {
pausesGame: true })` does all of the below, and `UI.screens.pop()` undoes it. To build one by hand:
UI layout still solves while paused, and buttons still respond to clicks. Three things make a menu
behave:

- **Keys while paused.** Give the menu's script `processMode = 'always'` (it also opens the menu) or
  `'whenPaused'`, so its `@onAction` handlers and `onUpdate` run while the application is paused. See
  [Lifecycle → Process mode](lifecycle.md#process-mode-what-runs-while-paused).
- **Input maps.** Turn gameplay input off while the menu is open. The `UI` map (Navigate, Submit,
  Cancel, Pause) is on by default.
- **The cursor.** `Input.releaseMouse()` frees it and keeps it free: a click on the menu's backdrop
  does not capture it again. Resuming the application or enabling a map again ends that, so the next click
  on the application captures the mouse as usual.

```ts
open() {
  App.pause()
  Input.disableMap('Gameplay')
  Input.releaseMouse()
  this.visible = true
}

close() {
  this.visible = false
  Input.enableMap('Gameplay')
  App.resume()
}
```

## Animation

`animate` eases an element's look or place over the application's real clock, while it runs and while it is paused (a menu
fading in over a paused application): `opacity`, `tint`, `position` (a slide), the offsets, `scale2d`, `rotationDeg`, a
border or gradient colour. It resolves when it lands; another animation of the same value takes over.

```ts
panel.opacity = 0
await panel.animate({ opacity: 1, position: [0, 0] }, 0.3, 'easeOutBack')
button.animate({ scale2d: [1.1, 1.1] }, { seconds: 0.15, easing: 'easeOut', delay: 0.05 })
panel.stopAnimations(true)        // where they were going
```

Easings: `linear`, `easeIn`, `easeOut`, `easeInOut`, `easeOutCubic`, `easeInOutCubic`, `easeOutBack`,
`easeOutElastic`, `instant`. `UI.reducedMotion` (the device's preference in a published application, and a setting a menu
may offer) makes every animation land at once.

## Binding to a script's fields

`@bind` writes a field's value into a UI element whenever the field changes, and once as the node spawns:

```ts
import { bind } from 'cleo/decorators'
export default class HudNode extends UIRootNode {
  @bind('Health', 'value') hp = 1
  @bind('Score', 'text', 'Score: {}') score = 0
  @bind('Warning', 'visible') danger = false
}
```

## Lists

A `UIListNode` shows one entry per item, each a copy of its **Item template**, reused as the items change:

```ts
const list = this.find('Saves', UIListNode)!
list.setItems(slots, (entry, slot, i) => {
  entry.find('Name', UITextNode)!.text = slot.name
  entry.find('Time', UITextNode)!.text = slot.time
})
@eventListener('ui:Selected') picked(list: UIListNode, index: number) { this.load(index) }
```

`selectedIndex`, `select(i)`, `entryAt(i)`, `entries`, `items`. Without a binder, a text or number item is written
into the entry's first Text.

## Text and languages

A Text with a **Text key** (`textKey`) shows that key's text in the player's language, from the project's strings
(Options ▸ Project ▸ Text), and changes with the language. A script asks for text, numbers and dates the same way:

```ts
UI.locale = 'fr'                                  // one of UI.locales; 'pseudo' to test a layout
UI.translate('greeting', { name: 'Ada' })         // "Bonjour, {name}" -> "Bonjour, Ada"
UI.translate('coins', { count: 3 })               // picks coins.one / coins.other for 3, the language's way
UI.formatNumber(1234.5)                           // "1 234,5" in French
UI.formatDate(new Date(), { dateStyle: 'long' })
UI.formatCurrency(4.99, 'EUR')
UI.rtl                                            // the language is written right to left
```

A keyed Text fills its key's placeholders from `textParams`, and keeps them filled in whatever language the player
switches to; a `count` picks the plural form. Assigning the same values again does nothing, so a HUD can write them
every frame:

```ts
diamonds.textKey = 'hud.diamonds'                 // "{count} diamond" / "{count} diamonds"
diamonds.textParams = { count: player.diamonds }   // "3 diamonds", "3 diamantes" once the player picks Español
```

A button's or toggle's label that is a key of the strings shows that key's text. A published application starts in the
language closest to the player's own; Studio's Play starts in UI mode's preview language.

**Rich text.** With **Rich text** on (`richText`), a Text takes a few tags, never HTML: `<b>`, `<i>`, `<u>`, `<s>`,
`<color=#ffcc00>` or `<color=$accent>` (a theme token), `<size=24>` or `<size=150%>`, `<br>`, and `<action=Jump>`,
which draws the key or button bound to that action as a key cap, for the device the player last used for it:
`Press <action=Jump> to jump`. On a phone or tablet the key cap names the on-screen button that action is on, as the
button reads (its **Label** in Options ▸ Project ▸ Input), until the player picks up a keyboard or a pad. A key's
name follows the player's language where the strings have it (`input.key.ShiftLeft`; see
[Options → Text](../studio/options.md#text)); `Input.bindingLabel` reads the same. A tag it does not know is shown as written, so a player's name is always safe.

**Fitting.** `overflow` (`'visible'`, `'clip'`, `'ellipsis'`), `maxLines`, and `shrinkToFit` with `minFontSize`
decide what a Text does with more than fits its rect.

**Reach.** `UI.textScale` (0.5 to 3) sizes every UI font for the player: a settings menu's text size slider. A Text
with `announce` on is read out by a screen reader whenever it changes.

## Screen size and safe area

A screen Canvas with **Inside safe area** (`respectSafeArea`) lays out clear of a phone's notch and home bar, or a
TV's overscan: the published application reads the device's safe area. `UI.scale` is the player's UI size, an accessibility
setting a settings menu writes: every screen Canvas is drawn that many times its own scale (`0.25` to `4`, default
`1`), and a Canvas laid out to fit its screen keeps fitting.

```ts
@attribute uiSize = 1
applySettings() { UI.scale = this.uiSize }
```

## Layout helpers

If you compute your own rectangles: `uiSetRect`, `uiSolveRect`, `uiRootScale`, `uiProjectToScreen`,
`worldUIScale`, `uiIntersectRect`, `uiRectOffscreen`, `uiStackLayout`, `uiFlexLayout`, `uiGridLayout`.

## See also

[UI (editor)](../studio/ui.md) · [Node types → UI](../reference/node-types.md#ui) · [Scene and app](scene-and-app.md)
