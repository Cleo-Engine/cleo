# Scene and app

Spawning things, moving between scenes, and the session-level facade.

## The `App` facade

The script-facing surface for anything above a single scene.

```ts
import { App } from 'cleo'

App.loadScene(nameOrId: string, options?: { loadingScreen?: boolean | { title?: string } }): Promise<void>
App.onLoadProgress((fraction: number, stage: string) => void): () => void   // returns unsubscribe
App.preloadScene(nameOrId: string, options?: { onProgress?: (fraction, stage) => void }): Promise<boolean>
App.isSceneReady(nameOrId: string): boolean
App.releasePreload(nameOrId?: string): void
App.maxPreloadedScenes: number            // get and set: 1 by default, 0 turns preloading off
App.sceneName: string
App.sceneNames(): string[]

App.isPaused: boolean
App.pause() ; App.resume() ; App.togglePause()
App.time: number                          // milliseconds of UNPAUSED game time (time scale applied)

App.timeScale: number                     // get and set: 1 real time, 0.5 half speed, 0 stopped
App.slowMotion(scale: number, seconds: number, options?: { easeOut?: number }): void
App.hitStop(seconds?: number, scale?: number): void   // defaults 0.08 s at 0.2
App.clearSlowMotion(): void
App.effectiveTimeScale: number            // the scale the last frame ran at
App.unscaledDelta: number                 // the last frame's real delta, seconds

App.gravity: [number, number, number]     // get and set

App.getRenderSettings(): RenderSettings | undefined
App.updateRenderSettings(settings: Partial<RenderSettings>): void

App.isFullscreen: boolean
App.setFullscreen(on: boolean): Promise<boolean> ; App.toggleFullscreen(): Promise<boolean>

App.movieRender: { sequenceNodeId, sequenceName, width, height, fps } | null   // the movie being rendered
```

**Fullscreen.** `App.setFullscreen(true)` fills the screen with the application: in Studio's Play the view with its
UI, and in a published application the whole page. A browser allows it only right after a click or a key press, so
call it from a button's `ui:Pressed` or an input handler. It resolves true once the screen is as asked, and false
when the browser refused, or when a page that embeds the application does not allow it.

```ts
export default class PlayButtonNode extends UIButtonNode {
  onPress() { App.loadScene('Level 1') }
}
```

`App.loadScene` throws, at the call, if no host is installed. That only happens outside Studio
and the published player, so in practice it always works. The promise resolves once the new scene
has started.

The scene left behind is taken apart: each of its nodes loses its parent, its children and its scene,
so anything still holding one keeps that node, not the whole scene. A script that awaits
`App.loadScene` resumes on a node of the scene it left. There, `this.scene` is null, finders find
nothing and timers do not run. Do the work for the new scene in that scene's own scripts.

The new scene brings its own render settings: what its scene saved, applied before it starts. So a
scene's scripts can still change them in `onStart`, and what the last scene's scripts changed does
not follow the player into the next.

With `loadingScreen`, the switch is covered by the application's loading screen: Cleo's logo filling with progress, the
load's `title` under the heading (in place of the application's name) and the stage, in the look the project's Splash and loading settings give it, unless a script restyled
it or put up its own (`LoadingScreen`, see [Loading screens and intro cards](loading-screens.md)).
The screen belongs to the host, not to either scene, so it stays up across the swap. It lifts once the
new scene's first frames run smoothly. The progress is the host's real stages:

- reading the scene;
- unpacking models and terrain;
- building it;
- starting.

To drive a loading UI of your own, use `App.onLoadProgress`.

```ts
App.loadScene('Crypt', { loadingScreen: { title: 'The Crypt' } })
```

> A menu that turned the Gameplay input map off must turn it back on **before** `loadScene`. A scene
> switch resets held keys, but keeps which maps are enabled.

### Preloading the next scene

`App.preloadScene` builds a scene while the player is still in this one, so that `App.loadScene` later
enters it at once, with no loading screen. Call it when the player is heading that way: on entering the room
before the door, not when the door opens.

```ts
// @/Game/Scripts/Preload Zone
import { Node, TriggerNode, App, type SceneName } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Builds the scene behind the next door as the player walks into this room. */
export default class PreloadZoneNode extends TriggerNode {
  @attribute next: SceneName = ''

  onTriggerEnter(other: Node) {
    if (this.next && other.isInGroup('player')) App.preloadScene(this.next)
  }
}
```

```ts
// The door: whatever is left of the build happens while it opens.
async open() {
  this.playOpening()
  await App.preloadScene(this.next)
  App.loadScene(this.next, { loadingScreen: { title: 'The Crypt' } })
}
```

A preloaded scene is read, built and put on the GPU, but not started: nothing in it runs, plays or collides
until it is entered, and its `onStart` handlers run then, as for any load.

The build is paced so the application keeps running smoothly: a few milliseconds each frame, a group of props or a
batch of landscape chunks at a time. A single large object, such as a character with its rig, is still built
in one step, so the build takes longer than a load behind the loading screen. Preload early, as the player
walks into the room, not at the door.

- **Ready:** `loadScene` enters it at once. No loading screen shows, whatever `loadingScreen` says.
- **Still building:** `loadScene` shows the loading screen and waits for that build rather than starting
  another. Pass `loadingScreen: false` to wait without the screen.
- **Never preloaded:** `loadScene` loads as before.

`App.preloadScene` resolves `true` once the scene is ready. It resolves `false` for the scene being played,
for an unknown name, or with preloading off. Asking again for a scene being built joins that build.

One scene is held at a time by default: preloading another lets the first go. Raise `App.maxPreloadedScenes`
for a room with two exits. Each held scene keeps its own meshes and baked data in memory beside the one being
played. `App.releasePreload` lets go of a held scene early, for example when the player turns back.

What the player leaves in a scene comes back as they left it (see [Saving and loading](save-game.md)). If
the player leaves that scene, or a save loads, after the scene was preloaded, it is built again when entered,
with the loading screen, so its saved state is up to date.

**Shared assets.** A static model that two scenes both place is read and uploaded once and shared: the
same rock, wall or crate, at any position, rotation or scale. This holds for every scene switch, preloaded
or not, so a scene built from the current scene's assets loads close to instantly. Skinned models keep a
copy each. Placements share their vertices, so a script that rewrites one model's geometry must first give
it its own with `model.setGeometry(...)`.

## The scene

```ts
get root: Node
get nodes: Set<Node>                       // SPAWNED nodes only
get activeCamera: CameraNode | undefined
setActiveCamera(node: CameraNode | null): void

findNode(name: string): Node | undefined
getNodesByName(name: string): Node[]
getNodeById(id: string): Node | undefined
nodesInGroup(name: string): Node[]          // spawned nodes in a group, tree order (see Node API ▸ Groups)
firstInGroup(name: string): Node | undefined
callGroup(name: string, method: string, ...args): number

addNode(n: Node) ; addNodes(...n: Node[])
removeNode(n: Node) ; removeNodesByName(name: string) ; removeNodeById(id: string)

instantiate(nameOrId: string, options?: InstantiateOptions): Node | null

get/set ambientLight: vec3                 // in LUX
get/set environmentMap: Texture | null
get/set animationsEnabled / soundsEnabled / spawnRulesEnabled
get hasStarted: boolean
get stats: SceneStats

physics: PhysicsSystem
ai?: AISystem                              // OPTIONAL — always guard
```

### Typed node sets

The scene keeps lists per node kind, rebuilt lazily when the tree changes: `lights`, `models`,
`sprites`, `landscapes`, `tilemaps`, `lodGroups`, `cameraRigs`, `characters`, `controllers`,
`navMeshes`, `sounds`, `lightProbes`, `exposureVolumes`, `decals`, `uiRoots`, `uiNodes`, `skybox`,
`volumetricClouds`, `skyAtmosphere`, `skyLight`.

```ts
for (const light of this.scene.lights) light.castShadows = false
```

> These contain **spawned nodes only**. A dormant node is absent from every one of them while
> staying findable by name and id.

## Spawning from templates

```ts
interface InstantiateOptions {
  parent?: Node
  name?: string
  position?: number[]
  rotation?: number[]
  scale?: number[]
}
```

```ts
const zombie = this.scene?.instantiate('Zombie', {
  position: at,
  rotation: [0, Math.random() * 360, 0],
})
if (!zombie) {
  // instantiate already logged the template names it knows about; say why we are giving up
  Logger.warn('no "Zombie" template, so no zombies', 'Script')
  return
}
```

`instantiate` deep-copies the template, regenerates every node id, remaps internal references so a
copy points at **its own** parts, **always spawns** (overriding the template's `spawnOnStart`), and
fires `onSpawn` then `onStart` before returning.

The reference keys that get remapped are `followId`, `lookAtId`, `cameraNodeId`, `uiTargetId`,
`focusTargetId`, `controlledId`, `aimSourceId`, `navMeshId` and `collisionIgnoreIds`. References
pointing *outside* the copied subtree are deliberately left alone.

**A template's first spawn costs no more than its next.** Its shaders are built before the scene starts: the
loading step draws a copy of every template the scene can spawn (spawnWarmup.ts; [The interface ▸ background
work](../studio/interface.md)), and its scripts are compiled ahead. A node a script builds in code
(`new ParticleSystemNode(…)`) is not prepared: on WebGPU its shaders build off the main thread the first time it
draws, so it appears a moment late rather than holding the application, and Studio remembers them for the next session.

### The template registry

```ts
registerTemplates(list: NodeTemplate[]): void
clearTemplates(): void
getTemplate(nameOrId: string): NodeTemplate | undefined
templateNames(): string[]
registeredTemplates(): NodeTemplate[]   // every one by id, two of one name included
```

The registry is **global**, not per scene, and loading a scene must not clear it. Duplicate names
warn and the first wins.

## A complete spawner

```ts
import { Logger, Node, clamp, lerp } from 'cleo'

export default class SpawnerNode extends Node {
  public templateName: string = 'Zombie'
  public baseInterval: number = 6
  public levelRamp: number = 0.35
  public minInterval: number = 0.8
  public maxAlive: number = 14
  public minPlayerDistance: number = 18

  private _director: Node | null = null
  private _live: Node[] = []

  onStart() {
    this._director = this.findNode('GameManager')
    if (!this._director) {
      Logger.warn('no GameManager, so the spawner cannot place anything', 'Script')
      return
    }
    this.after(this.intervalSeconds(), () => this._tick())
  }

  private _tick(): void {
    // Drop the ones that removed themselves, so maxAlive counts what is actually alive.
    this._live = this._live.filter(z => z && z.scene && !z.markForRemoval)

    if (this._live.length < this.maxAlive) this._spawnOne()
    this.after(this.intervalSeconds(), () => this._tick())
  }

  public intervalSeconds(): number {
    const director = this._director as any
    const level = Math.max(1, director?.level ?? 1)
    return Math.max(this.minInterval, this.baseInterval / (1 + this.levelRamp * (level - 1)))
  }

  private _spawnOne(): void {
    const at = (this._director as any).findGroundSpot(this.minPlayerDistance)
    if (!at) return                    // no walkable spot this tick; the next one tries again
    const node = this.scene?.instantiate(this.templateName, { position: at })
    if (node) this._live.push(node)
  }
}
```

Three things this does deliberately:

- It lives on **its own node at the scene root**, because timers die with their node — a spawner
  living on one of the things it spawns would stop scheduling when that thing died.
- It reschedules with `after` rather than using `every`, so the interval can change as the application
  gets harder.
- Failing to find a spot is not an error. The next tick tries again from scratch.

## The event bus

The engine's own events travel on the `engine` channel of the event system ([Events](events.md));
`engineEventBus` is a typed view of it. For an application's own events use `Events`, `GameEvents` and the
event decorators instead.

```ts
import { engineEventBus } from 'cleo'

engineEventBus.on('SCENE_CHANGED', change => { /* … */ })
engineEventBus.off(…) ; engineEventBus.once(…) ; engineEventBus.emit(…)
```

| Event | Payload |
|---|---|
| `SCENE_CHANGED` | `SceneChange { kind, node?, prop?, prev?, next? }` |
| `LOG` / `LOG_UPDATE` / `LOG_CLEAR` | Logger traffic |
| `RENDER_SETTINGS_CHANGED` | |
| `INPUT_ACTION` / `INPUT_MAP_CHANGED` | |
| `ASSET_CHANGED` | `{ origin, affected }` |
| `NODE_DIRTY` | `{ node, aspects, scene }`: what `node.markDirty` said went stale, once per node per frame, before it is drawn |

`ChangeKind` is one of `structure`, `visibility`, `name`, `transform`, `variable`, `physics`,
`script`, `material`, `texture`, `light`, `camera`, `environment`, `component`. A `structure`
change also carries a `StructureOp`: `add`, `remove`, `reparent`, `reparent-detach`, `spawn`,
`despawn`, `sleep`.

> Property-level events are gated on authoring mode, which is **off** in a published application, so a
> shipped application pays nothing for them. Structural events always fire, because the scene itself
> depends on them. Do not build gameplay on the property-level events — they will not be there.

## Scene lifecycle

```ts
scene.start() ; scene.stop() ; scene.update(delta, time, paused)
scene.dispose()
```

> **`dispose()` frees GPU meshes, physics bodies, terrain and sounds.** Call it only on a scene you
> are throwing away. Never on one you intend to keep.

## Autoloads

An application's **autoloads** are templates it makes once, when it starts, and carries alive into every scene it loads
after: a music director, the player's inventory, a quest log, a pause menu. The project lists them in Options ▸
Project ▸ Published application ▸ **Autoloads**; they work the same in Play, in a published application and on a NetSync host.

```ts
App.autoload<T>(name: string): T | undefined   // by its template's name (or id)
App.autoloads: Node[]                          // all of them, in the project's order
```

```ts
export default class DoorNode extends Node {
  onTriggerEnter() {
    App.autoload<QuestLogNode>('Quest Log')?.complete('Find the door')
    App.loadScene('Crypt')   // the quest log comes along, with everything it knows
  }
}
```

The first scene makes them (in the order listed), and they start with it. On every `App.loadScene` the same
nodes move into the new scene before the old one is taken apart: their fields, their pending `after`/`every`
timers and their input handlers come with them, and they neither start nor spawn again. Their ids are derived from
their template's, so they are the same in every run and on every NetSync peer.

Keep them to logic and UI. Physics belongs to each scene: a collider inside an autoload does not carry over. To keep
something running while the application is paused (a pause menu), give it a [process mode](lifecycle.md#process-mode-what-runs-while-paused).

## Cameras

```ts
scene.setActiveCamera(node: CameraNode | null): void
```

This **pins** the active camera. Loading a scene clears the pin, so set it after the scene is in
place rather than before. `scene.pinnedCamera` reads the pin back (null when nothing is pinned).

## Sequences

A **Sequence** node plays a cinematic: a timeline of tracks that move a camera along a path, cut between
cameras, animate properties (a UI fade, a script field, a renderer setting, `App.timeScale`) and call
methods at given moments. Play one by name, or through the node:

```ts
const tour = App.playSequence('Valley Tour')          // the player, or undefined (with a warning)
await tour?.finished                                    // 'finished' or 'stopped'

const intro = this.findNode('Intro') as SequenceNode
intro.play({ from: 4, bindings: { Hero: this } })       // start 4 s in, with this node in the Hero slot
intro.pause(); intro.resume(); intro.seek(10); intro.skip()
intro.stop()                                            // and put back everything it changed
intro.onFinished(reason => { /* ... */ })
intro.onEvent((name, key) => { /* every event key it passes */ })
```

- **While it plays it owns what it drives.** Every target is captured the first time the sequence writes
  it, and `stop()` restores all of them: the camera and the pin, a property, the time scale. A playback
  that runs to its end keeps its final state (the camera cut hands the camera back) until `stop()`.
- **Event keys** call a method on the Sequence node itself, so a script attached to it is the cinematic's
  director, or on the node in a slot. They fire as the playhead passes them, never on a `seek`.
- **It runs before every `onUpdate`**, in the scene's sequence pass, so a script reads this frame's values
  and a camera the sequence moves renders the frame it moved.
- **Its clock** is application time (it follows `App.timeScale`, and stops with `App.pause()`) unless the
  sequence says `real`.
- **Script sections** give a method a stretch of time instead of a moment. It is called with a context as
  the playhead enters the section, every frame inside it, and as it leaves (on `stop()` too), so the
  method can animate anything code can reach. A section the playhead passes inside one frame still gets
  its enter and exit; a `seek` skips it. Work from `ctx.local` (or `ctx.alpha`) rather than counting
  frames, and a scrub or a seek shows what playback would.
- **A hold section** stops the playback at its end, holding the frame, until the method calls
  `ctx.resume()` or something calls the node's `resume()`: a cinematic that waits for a door to open, a
  line of dialogue to be read, a level to load. The method is still called every frame while it waits
  (`update`, with `dt` 0), so it can watch for what it waits on. `isHolding` says whether it is waiting.

### Movies

The Sequencer's **Render** films a sequence offline ([Render Movie](../studio/sequencer.md#render-movie)).
While it does, `App.movieRender` names the Sequence node being filmed, from before the scene starts, and it
is `null` the rest of the time. An application whose cinematic starts from its own UI (a title menu's "Play intro")
checks it in `onStart` and plays the sequence at once, since nobody is there to press the button; otherwise
the movie plays the sequence itself. The application's clock is the movie's for the duration: `onUpdate`'s delta is
exactly a frame (or a sample) of it, and input is ignored.

```ts
onStart() {
  this.openMenu()
  if (App.movieRender?.sequenceNodeId === this.intro.id) this.playIntro()
}
```

```ts
export default class IntroDirector extends SequenceNode {
  // A Script track section with method 'flicker' calls this over its span.
  flicker(ctx: SequenceScriptContext) {
    const lamp = this.findNode('Lamp') as LightNode
    if (ctx.phase === 'exit') { lamp.light.intensity = 800; return }
    lamp.light.intensity = 800 * (0.5 + 0.5 * Math.sin(ctx.local * 30)) * ctx.weight
  }
  // A hold section: the playback waits at its end until the gate's script says it is open.
  waitForGate(ctx: SequenceScriptContext) {
    if ((this.findNode('Gate') as any)?.isOpen) ctx.resume()
  }
}
```

The context: `phase` (`'enter'`, `'update'` or `'exit'`), `time` (sequence seconds), `local` and
`duration` (seconds into the section, and its length), `alpha` (`local / duration`), `weight` (its ease-in
and ease-out ramp), `dt` (since the last call; 0 on entering and on a seek), `seeking`, `stopped` (an exit
because the playback was stopped), `args` (the section's), `sequence` (the node playing) and `resume()`.

The other tracks a sequence can carry, which need no code: **Animation** plays a clip on a character's
animator as an action, its time locked to the timeline; **Audio** plays a sound node from the point the
timeline is at, faded by the section's eases; **Spawn** instantiates a template while its section lasts
(and can put the new node in a slot for the other tracks to drive); **Control** has a controller control a
character for the section. See [Sequencer](../studio/sequencer.md).

## Timers on the scene

The node-level `after` / `every` / `wait` are the ones to use. The scene-level equivalents exist
because that is where the timers actually live:

```ts
scene.scheduleAfter(node, seconds, cb): () => void
scene.scheduleEvery(node, seconds, cb): () => void
scene.cancelTimers(node): void
```

## See also

[Lifecycle](lifecycle.md) · [UI](ui.md) · [Publishing (editor)](../studio/publishing.md) · [Patterns](patterns.md)
