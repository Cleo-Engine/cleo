# Input

Scripts read **actions** — named verbs like `Jump` and `Move` — never key codes. What drives an
action is authored in Studio's Input panel and can be rebound by the player, so the same script
runs on a keyboard, a gamepad and a touch screen without changing.

The bindings themselves are documented in [Input bindings](../reference/input-bindings.md); how to
author them is in [Input (editor)](../studio/input.md).

## The facade

```ts
import { Input } from 'cleo'

Input.vector(action: string): [number, number]   // Y positive UP
Input.value(action: string): number              // -1..1 for an axis, 0..1 for an analog button
Input.pressed(action: string): boolean           // true every frame it is held
Input.started(action: string): boolean           // true only on the frame the press began
Input.released(action: string): boolean
Input.heldSeconds(action: string): number
Input.phase(action: string): 'idle' | 'started' | 'performed' | 'canceled'
Input.state(action: string): Readonly<ActionState>
Input.device(action: string): DeviceKind | null  // what last drove it
Input.presses(action: string): readonly InputPress[]  // this frame's presses and releases, each with its own time
Input.hasTouchScreen: boolean                    // a phone or tablet: where the on-screen controls are drawn
```

An unknown action name reads idle rather than throwing, so a typo is a silent no-op — check the
Input panel's monitor if something does nothing.

Actions can be addressed bare (`'Jump'`) or qualified with their map (`'Gameplay/Jump'`). Qualify
when two maps define the same name.

```ts
onUpdate(delta: number) {
  const move = Input.vector('Move')            // already composed and normalized
  const sprint = Input.pressed('Sprint')

  if (Input.started('Jump') && this.isGrounded) this.jump()
}
```

`Move` arrives **analog**: a half-pushed stick walks at half speed, while a key is always full.

A tap quicker than one frame is never lost: a key, mouse button or on-screen button pressed and let go
between two frames reads as `started` (and `pressed`) on the next frame and `released` on the one after.

## Exact press times

`started` says which frame a press landed in, and a frame is 16 ms or more. A timed parry, a "hit it
on the beat" mechanic or an application played to music needs the moment itself: `Input.presses` lists the
action's presses and releases this frame, each dated to when the device reported it.

```ts
for (const press of Input.presses('Parry')) {
  if (press.down) this.tryParry(press.time)   // ms on the performance.now() clock
}
```

```ts
interface InputPress {
  time: number            // ms, performance.now() clock: the input event's own time
  down: boolean           // true for a press, false for a release
  device: DeviceKind
  part?: CompositePart    // the composite part it came through ('up', 'left', 'positive'...)
}
```

The list is empty on most frames and holds several when the player is quick or two keys bound to the
action go down together: each physical press counts. Keys, mouse buttons, pad buttons and on-screen
buttons report presses; sticks, the pointer and gestures do not. A pad press is dated by the pad's own
timestamp when it gives one (a few ms off at worst), otherwise by the frame.

To compare a press with the music, turn it into the audio clock's time with the Music node:
`music.timeOfPress(press)` and `music.offBeat(press)` (see [Audio](audio.md#the-music-clock)).

## Push instead of poll

```ts
onAction(action: string, state: ActionState) {
  if (action === 'Interact' && state.started) this.interact()
}
```

`onAction` fires just before that frame's `onUpdate`, only on nodes that actually override it, and
there is nothing to unregister when the node despawns.

To run one method per action instead of branching inside `onAction`, decorate it:

```ts
@onAction('Interact') interact() { … }                 // pressed
@onAction('Interact', 'released') letGo() { … }        // released
```

See [Decorators](decorators.md#input-onaction).

```ts
interface ActionState {
  kind: ActionKind          // 'button' | 'axis' | 'vector'
  value: number
  vector: [number, number]
  pressed: boolean
  started: boolean
  released: boolean
  phase: ActionPhase
  heldSeconds: number
  device: DeviceKind | null
}
```

For a global listener that is not tied to a node:

```ts
const stop = Input.onAction('Pause', state => { if (state.started) App.togglePause() })
// '*' matches every action
stop()      // unsubscribe
```

> ### A controller must poll, not use `onAction`
>
> `onAction` is dispatched inside the node loop, which runs **after** the control pass. A
> `ControllerNode` deciding what to do this frame has to read `Input.started(…)` directly; an
> `onAction` handler would act one frame late. This is why the built-in controller polls.

## Maps

Actions are grouped into maps (`Gameplay`, `UI`, and any you add). Enabling and disabling maps is
how you switch context:

```ts
Input.enableMap('UI')
Input.disableMap('Gameplay')      // the player stops steering while the menu is up
Input.isMapEnabled('Gameplay')
Input.enabledMaps                 // readonly
```

## The mouse as a cursor

Actions suit verbs (`Fire`, `Look`). An application that wants the **cursor** — point-and-click, click-to-move,
a strategy game or 2D application — reads `Input.mouse`, which is independent of the action map:

```ts
Input.mouse.x / .y / .position      // canvas CSS pixels, Y down (a finger moves them too)
Input.mouse.nx / .ny                // the same, 0..1
Input.mouse.viewSize                // the view's [width, height] in CSS pixels: what the pixels are of
Input.mouse.deltaX / .deltaY        // movement this frame (the only motion while captured)
Input.mouse.wheelX / .wheelY        // scroll this frame
Input.mouse.overCanvas              // the cursor is over the game
Input.mouse.overUI                  // ...over an interactive UI node, or an open menu screen

Input.mouse.down(button?)           // held        — 'left' (default) | 'middle' | 'right' | 'back' | 'forward'
Input.mouse.pressed(button?)        // went down this frame (a press + release in one frame still reports)
Input.mouse.released(button?)       // came up this frame
Input.mouse.heldSeconds(button?)

Input.mouse.setCursor('crosshair')  // any CSS cursor; '' = default. hide() / show() for a custom cursor
Input.mouse.capture() / release() / locked    // the same pointer lock as Input.captureMouse()
```

Under capture there is no cursor: `x`/`y` keep the last position and `deltaX`/`deltaY` are what to read.

In the world, through the scene's active camera:

```ts
Input.mouse.ray()                   // the world ray through the cursor, or null
Input.mouse.pick({ maxDistance?, filter?, precise? })   // nearest renderable node → RaycastHit | null
Input.mouse.pickPhysics({ layerMask?, ignore?, maxDistance? })   // first collider (terrain too) → point, normal, node
Input.mouse.groundPoint(y = 0)      // where the cursor meets the horizontal plane at y → vec3 | null
Input.mouse.worldPoint2D()          // a 2D game's world point [x, y] (the z = 0 plane)
```

```ts
onUpdate() {
  if (Input.mouse.pressed('left') && !Input.mouse.overUI) {
    const hit = Input.mouse.pickPhysics()
    if (hit) this.agent.moveTo(hit.point)
  }
}
```

`pick` finds render geometry the way Studio does and skips UI, terrain and tilemaps; use `pickPhysics`
(or `groundPoint`) for the ground.

## Prompts for the player's device

`Input.device(action)` names the device that drove an action this frame: `'key'`, `'gamepad'`, `'virtual'` (an
on-screen control) and so on, or null while it is idle. Remember the last one a player pressed to word a prompt
for what they hold: *Shift*, *RB* or *the Dash button*. Before they have pressed anything (a title screen),
`Input.hasTouchScreen` says whether this is a phone or tablet, the devices the on-screen controls are drawn on. A
laptop with a touch screen answers false: it has a keyboard. The controls themselves go up once the application reads an
action one of them drives, so a title screen naming the Jump button should read Jump, as Duskwell's does.

```ts
// Every press of the game's buttons says what it came from (Duskwell's HUD does this).
@onAction('Jump') @onAction('Dash')
pressed(state: ActionState) { if (state.device) this.lastDevice = state.device }

dashPrompt() {
  const touch = (this.lastDevice ?? (Input.hasTouchScreen ? 'virtual' : 'key')) === 'virtual'
  this.say(touch ? 'Dash: the Dash button' : 'Dash: Shift')
}
```

## Mouse capture

```ts
Input.captureMouse()
Input.releaseMouse()
Input.isMouseCaptured
```

Pointer lock has to be requested from a user gesture, so `captureMouse` is something you call from
a click handler or a button press, not from `onStart`.

`releaseMouse` keeps the cursor free. In Play and in a published application a click on the application normally takes
the mouse, but after `releaseMouse` it does not, until the application calls `captureMouse`, resumes from
`App.pause()` or enables an input map again. That is what a menu needs: it opens with
`releaseMouse()`, and a click on its backdrop cannot hide the cursor under it. Closing it the usual way
(`App.resume()`, or `Input.enableMap('Gameplay')`) lets the next click take the mouse again.

The default `Look` binding already handles both cases: mouse movement drives it when the pointer is
locked **or** while the left button is held, and never when the cursor is merely passing over the
page.

The lock asks for raw mouse input where the browser has it (no OS acceleration), and the engine drops
the glitched readings Chromium sometimes reports under a lock: the first movement after the lock is
taken or released, and a single huge jump out of nowhere (over 150 px and eight times anything in the
movements just before it). Those used to swing a camera half round in one frame. A real fast flick
builds up over several movements and is never dropped.

### Letting the mouse go

```ts
InputSystem.releaseKey: string | null   // a key code, 'Escape' by default; null = none
InputSystem.releasePointerLock(): void
```

While the pointer is locked, a press of the release key lets the mouse go. The press is used up
there: no action and no `isKeyDown` sees it. Unlocked, the release key is an ordinary key again.
Studio sets it from **Options ▸ Studio ▸ Viewport ▸ Play ▸ Release mouse**, for Play in Studio and
for Play in a window.

### Browser shortcuts

`preventDefault` keeps most keys from the browser while the application owns the keyboard (Space does not
scroll, Ctrl+S does not save the page). A few it cannot stop: in a normal tab Chrome keeps **Ctrl+W**,
**Ctrl+T**, **Ctrl+N** and **Ctrl+Tab** from the page, so an application that walks on Ctrl and W closes the tab.

In fullscreen the engine can take those as well. While the application owns the keyboard, the pointer is
locked **and** the page is fullscreen, the input system holds the whole keyboard (the browser's
Keyboard Lock, where the browser has it). It lets the keyboard go as soon as any of the three ends.
Under the lock the browser no longer frees the mouse on Esc: the release key does that, and holding
Esc leaves fullscreen.

```ts
InputSystem.isKeyboardLocked: boolean   // the whole keyboard is held right now
```

An application's own fullscreen button (`element.requestFullscreen()` from a click) is all a published web
build needs. In Studio, Play has a fullscreen icon in the viewport's top-right corner. Outside
fullscreen Studio asks before the tab closes while an application plays. The desktop app binds none of
these keys, so none of this is needed there.

## The map in force

```ts
Input.map        // the InputMap in force: the authored one, with the player's rebinds
```

## Rebinding

A controls menu shows what each action is bound to and lets the player change it. The **Key Capture** UI element
does the whole row (see [UI → Key Capture](../studio/ui.md#key-capture)); a script can do the same:

```ts
Input.binding('Jump', { device: 'keyboard' })        // the BindingSource, or null
Input.bindingLabel('Jump', { device: 'gamepad' })   // 'A'
Input.bindingLabel('Move', { part: 'up' })           // 'W'

async rebindJump() {
  const source = await Input.captureNext('keyboard')    // the next key or mouse button; null if cancelled
  if (source) Input.rebind('Jump', source)              // in place of its keyboard binding
}
Input.cancelCapture()
Input.resetBindings()                                   // every rebind undone: the map as authored
```

The second argument picks one of an action's bindings: its composite `part` (`up`, `left`... of a Move; absent, the
bindings without a part), its `device` family (`keyboard` takes keys and mouse buttons, `gamepad` a pad's buttons and
sticks), and its `slot` (`0` the first, `1` the alternative). `rebind` replaces the binding of the new source's family
unless told otherwise, and adds one when there is none. While `captureNext` waits, no action fires, so the key
pressed to rebind Jump does not also jump.

A rebind lasts until `resetBindings()` or the next play session. To keep a player's bindings, save `Input.map` and
give it back to `InputSystem.setMap(saved)` as the application starts.

`InputSystem.beginRebind(filter?)` and `cancelRebind()` are what `captureNext` uses, for a filter of your own.

## Other `InputSystem` members

You rarely need these — `Input` is the intended surface — but they exist:

```ts
InputSystem.isKeyDown(code: string): boolean      // raw, bypasses the action system
InputSystem.get changedThisFrame: readonly ActionChange[]
InputSystem.setMap(raw: unknown): void
InputSystem.setOverlayMaps(maps): void
InputSystem.layoutVirtualControls(w: number, h: number): void
InputSystem.virtualReading(id: string)
InputSystem.get hasSeenGamepad: boolean
InputSystem.pointerLockOnClick: boolean
InputSystem.preventDefault: boolean
InputSystem.resetState(): void
```

`isKeyDown` is an escape hatch for debug shortcuts. Anything a player will use should be an action.

A key typed into a text field — an input in the application's own UI — is not application input: no action and no
`isKeyDown` sees it, and `preventDefault` never swallows it, so the field keeps every letter. Clicking the
application view takes the keyboard back from the field.

## See also

[Input bindings](../reference/input-bindings.md) · [Input (editor)](../studio/input.md) · [Characters and controllers](characters-and-controllers.md)
