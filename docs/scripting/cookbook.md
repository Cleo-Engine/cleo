# Cookbook

Recipes for the mechanics most applications are made of, each built from the engine's general pieces (nodes, templates,
scripts, events, data assets) and laid out the way a careful person would lay out their own project. They are
written for people and for agents driving Studio through its MCP tools alike: each shows the tool calls that make
it, then its scripts. [Patterns](patterns.md) has smaller recipes and a list of the usual mistakes; the example
projects have whole applications (`engine_api {example:"<words>"}` finds their scripts).

Every script here type-checks against the engine. The comment on its first line is where it lives (its import
path).

---

## How a feature is laid out

- **A folder per feature, its kinds of asset in subfolders:** `/Characters/Player/{Scripts,Materials}`,
  `/Characters/Enemies/Goblin`, `/Props/Gem`. Code shared by several features goes in `/Core/Scripts`. Every tool
  that makes an asset takes `folder`; without one it goes to its kind's folder, never the root.
- **One job per script, on the node it is about.** A node takes one script, so a character is a few nodes: the
  body that moves (its controller decides where), a `Health` child, a `Weapon` child. A script that grows past a
  few hundred lines, or handles input, combat and the HUD at once, is several scripts.
- **Shared behaviour in a base class.** `CollectibleNode` knows how to be picked up; `GemNode` and `CoinNode`
  extend it and only say what they give. A script imports another by its path:
  `import CollectibleNode from '@/Props/Collectible/Scripts/Collectible'`.
- **Repeated things are templates; their kinds are variants.** Build one, `makeTemplate`, then place copies
  (`create {template, at: [...]}`). A bigger gem is a variant of the gem with other field values (`makeVariant`),
  not a copy of its script.
- **Tuning numbers and on-screen words are `@attribute`s**, set per template, variant or copy. Nodes a script
  works with outside its own children are typed fields (`door: DoorNode`, `hud: UITextNode`), set in the
  inspector or with scene_edit `scriptFields`; no searching the scene by name.
- **Who is who is a group.** The player's root (the node a trigger or a collision reports) is in the `player`
  group, enemies in `enemies` (scene_edit `"props":{"groups":["player"]}`, or Studio's Groups row). A script asks
  `other.isInGroup('player')`; `this.scene.nodesInGroup('enemies')` finds them all.
- **Talking between scripts:** a direct call through a typed field when one thing drives another; an event
  dispatched at a node (it bubbles to its ancestors) for "something happened here"; an event on a channel
  (`Events.emit('app:Scored', 10)`, heard by `@onEvent('app:Scored')`) for the whole application. See
  [Events](events.md).

## Start a game mode from a prefab

A first-person or third-person player, a shooter, a kit of pickups and doors: when the project's Prefabs source is on,
start from the prefab that fits and build on it, rather than writing a controller from nothing. The catalogue grows,
so search it rather than guess an id.

```text
asset_search {"kind":"prefab","query":"third person"}
asset_import {"source":{"from":"cleo-prefabs","id":"<an id the search listed>","kind":"prefab","place":true,"at":[0,0,0]}}
engine_api   {"doc":"<the docs page the answer names>"}
workspace    {"action":"openAsset","kind":"template","name":"<its player template>"}
```

The search says what each prefab places (a player through a Start Point, a copy, an autoload), its controls, the kits
it brings and its docs page; the import installs it with those kits under `/Prefabs` and places it as one undo step. A
scene whose Start Point already makes another player keeps it unless the call says `"place":"replace"`. Then change
the prefab's own templates (they are the project's files now), or give your kinds of player variants of them, and keep
new behaviour in scripts of your own beside them.

## Health and damage

A `Health` child on anything that can be hurt: it keeps the hit points and says when they change. Whatever deals
damage finds it by name and calls `damage`.

```text
scene_edit {"folder":"/Characters/Player","ops":[
  {"op":"create","type":"empty","name":"Health","parent":"/Player","script":"Health","scriptFields":{"max":100}}]}
```

```ts
// @/Core/Scripts/Health
import { Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Hit points. Dispatches Damaged and Died at itself: they bubble to the character and on to the game. */
export default class HealthNode extends Node {
  @attribute max = 100
  @attribute hp = 100
  private dead = false

  onStart() { this.hp = Math.min(this.hp, this.max) }

  damage(amount: number, from?: Node) {
    if (this.dead || amount <= 0) return
    this.hp = Math.max(0, this.hp - amount)
    this.dispatchEvent('Damaged', { hp: this.hp, max: this.max, from })
    if (this.hp === 0) { this.dead = true; this.dispatchEvent('Died', { from }) }
  }

  heal(amount: number) { if (!this.dead) this.hp = Math.min(this.max, this.hp + amount) }
}
```

```ts
// @/Core/Scripts/Hazard
import { Node, TriggerNode } from 'cleo'
import { attribute } from 'cleo/decorators'
import HealthNode from '@/Core/Scripts/Health'

/** A trigger that hurts what enters it, every `interval` seconds while it stays. */
export default class HazardNode extends TriggerNode {
  @attribute damagePerHit = 10
  @attribute interval = 0.5
  private inside = new Map<Node, () => void>()

  onTriggerEnter(other: Node) {
    const health = other.find<HealthNode>('Health')
    if (!health || this.inside.has(other)) return
    const hit = () => { health.damage(this.damagePerHit, this); this.inside.set(other, this.after(this.interval, hit)) }
    hit()
  }

  onTriggerExit(other: Node) {
    this.inside.get(other)?.()
    this.inside.delete(other)
  }
}
```

A character's own script hears its death with `@eventListener('Died')` (events at it or beneath it); an application
manager hears every death with `@onEvent('Died')`.

## Blood on hit

A hit sprays and leaves a stain where it lands: a [sprite effect](../studio/sprite-effects.md) (a liquid baked in Cleo
Creator, or one made in Studio; `asset_list {"kind":"spriteEffect"}`) named by a field on what takes the hits, played
once where the blow lands, turned to the surface it struck. It lights itself as its bake allows, lays its stain and goes
when it is done.

```text
scene_edit {"folder":"/Characters/Enemies/Goblin","ops":[
  {"op":"create","type":"empty","name":"Hit Effects","parent":"/Goblin","script":"HitEffects","scriptFields":{"blood":"Blood Splatter"}}]}
```

```ts
// @/Core/Scripts/HitEffects
import { Node, SpriteEffect, SpriteEffectNode } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Shows where a blow lands on its parent: whatever lands it calls `showHit` with the point and the surface normal. */
export default class HitEffectsNode extends Node {
  @attribute blood: SpriteEffect | null = null

  showHit(point: [number, number, number], normal: [number, number, number]) {
    const scene = this.scene
    if (!this.blood || !scene) return
    SpriteEffectNode.spawn(this.blood, scene.root, point, { normal })
  }
}
```

A melee swing or a bullet that finds `Hit Effects` beside the `Health` it damages calls both. A fire or a torch's smoke
needs no script: drag the sprite effect onto the level.

## Pickups

A base class for "lying in the world, taken by the player", and a subclass per kind that says what it gives.
Each kind is a template; a kind with other numbers is a variant.

```text
script_write {"scripts":[
  {"name":"Collectible","folder":"/Props/Collectible/Scripts","source":"..."},
  {"name":"Gem","folder":"/Props/Gem/Scripts","source":"..."}]}
scene_edit {"ops":[
  {"op":"create","type":"trigger","name":"Gem","as":"$gem","script":"Gem","shapes":[{"type":"sphere","radius":0.4}]},
  {"op":"create","type":"sphere","parent":"$gem","scale":[0.4,0.4,0.4],"material":"Gem Blue"},
  {"op":"makeTemplate","node":"$gem","folder":"/Props/Gem"},
  {"op":"create","template":"Gem","as":"$g","at":[[2,0.5,0],[4,0.5,0],[6,0.5,0]]}]}
scene_edit {"ops":[{"op":"update","node":"/Gem 1","scriptFields":{"points":50}},
  {"op":"makeVariant","node":"/Gem 1","name":"Big Gem","folder":"/Props/Gem"}]}
```

```ts
// @/Props/Collectible/Scripts/Collectible
import { Node, TriggerNode, Events } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Taken once by a node in the `player` group; what it gives is the subclass's `give`. */
export default class CollectibleNode extends TriggerNode {
  @attribute sound: string = ''
  private taken = false

  onTriggerEnter(other: Node) {
    if (this.taken || !other.isInGroup('player')) return
    this.taken = true
    this.give(other)
    Events.emit('app:Collected', this.name)
    this.despawn()
  }

  /** What taking it does. */
  protected give(_taker: Node): void {}
}
```

```ts
// @/Props/Gem/Scripts/Gem
import { Node, Events } from 'cleo'
import { attribute } from 'cleo/decorators'
import CollectibleNode from '@/Props/Collectible/Scripts/Collectible'

/** A gem: worth points. */
export default class GemNode extends CollectibleNode {
  @attribute points = 10
  protected give(_taker: Node) { Events.emit('app:Scored', this.points) }
}
```

## Score and HUD

The score is kept by one node and shown by another; neither knows the gems.

```ts
// @/Game/Scripts/Score Keeper
import { Node, Events } from 'cleo'
import { onEvent, save } from 'cleo/decorators'

/** The score: kept in saves, and announced on the app channel whenever it changes. */
export default class ScoreKeeperNode extends Node {
  @save score = 0

  onStart() { Events.emit('app:ScoreChanged', this.score) }

  @onEvent('app:Scored') add(points: number) {
    this.score += points
    Events.emit('app:ScoreChanged', this.score)
  }
}
```

```ts
// @/UI/Scripts/Score Text
import { UITextNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/** A HUD line showing the score. */
export default class ScoreTextNode extends UITextNode {
  @attribute label = 'Score'
  @onEvent('app:ScoreChanged') show(score: number) { this.text = `${this.label}: ${score}` }
}
```

Put the Score Keeper on a game-manager template and list it in the project's autoloads
(`project {section:"autoloads", data:["Game Manager"]}`) so it carries across scenes.

## Spawning from templates

```ts
// @/Core/Scripts/Spawner
import { Node, type TemplateName } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Makes copies of a template around itself, one every `interval` seconds, up to `max` alive. */
export default class SpawnerNode extends Node {
  @attribute template: TemplateName = ''
  @attribute interval = 3
  @attribute max = 5
  @attribute radius = 4
  private alive: Node[] = []

  onStart() { this.tick() }

  private tick() {
    this.alive = this.alive.filter(n => n.scene)
    if (this.template && this.alive.length < this.max && this.scene) {
      const a = Math.random() * Math.PI * 2
      const [x, y, z] = this.worldPosition
      const made = this.scene.instantiate(this.template, { position: [x + Math.cos(a) * this.radius, y, z + Math.sin(a) * this.radius] })
      if (made) this.alive.push(made)
    }
    this.after(this.interval, () => this.tick())
  }
}
```

## Doors and switches

A switch knows the door it opens through a typed field (set in the inspector, or `scriptFields` with a node
ref); the door knows only how to open.

```ts
// @/Props/Door/Scripts/Door
import { Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Slides up by `lift` metres over `seconds` when opened. */
export default class DoorNode extends Node {
  @attribute lift = 3
  @attribute seconds = 1
  private from = 0
  private t = -1

  open() { if (this.t < 0) { this.from = this.position[1]; this.t = 0 } }

  onUpdate(delta: number) {
    if (this.t < 0 || this.t >= 1) return
    this.t = Math.min(1, this.t + delta / this.seconds)
    this.setY(this.from + this.lift * this.t * this.t * (3 - 2 * this.t))
  }
}
```

```ts
// @/Props/Door/Scripts/Pressure Plate
import { Node, TriggerNode } from 'cleo'
import DoorNode from '@/Props/Door/Scripts/Door'

/** Opens its door when the player steps on it. */
export default class PressurePlateNode extends TriggerNode {
  door: DoorNode | null = null

  onTriggerEnter(other: Node) {
    if (other.isInGroup('player')) this.door?.open()
  }
}
```

## Checkpoints and saving

```ts
// @/Props/Checkpoint/Scripts/Checkpoint
import { Node, TriggerNode, Saves, Logger } from 'cleo'

/** Saves the game when the player reaches it (fields marked @save, and Saves values, go in the save). */
export default class CheckpointNode extends TriggerNode {
  private reached = false

  async onTriggerEnter(other: Node) {
    if (this.reached || !other.isInGroup('player')) return
    this.reached = true
    Saves.set('checkpoint', this.name)
    await Saves.save('auto')
    Logger.log(`Checkpoint ${this.name} saved`)
  }
}
```

`Saves.load('auto')` brings it back, from a menu's Continue button. [Saving and loading](saves.md) has the
rest.

## Scene flow

```ts
// @/Game/Scripts/Exit
import { Node, TriggerNode, App, type SceneName } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Takes the player to the next scene. */
export default class ExitNode extends TriggerNode {
  @attribute next: SceneName = ''

  onTriggerEnter(other: Node) {
    if (this.next && other.isInGroup('player')) App.loadScene(this.next)
  }
}
```

To skip the wait, build the next scene before the player reaches the exit: a trigger in the room before it
calls `App.preloadScene(this.next)`, and the exit's `App.loadScene` then enters it at once (see
[Preloading the next scene](scene-and-app.md#preloading-the-next-scene)).

## Timers and simple states

`this.after(seconds, fn)` runs `fn` once (and returns a cancel); a field says which state the node is in. A
behaviour with more than three or four states belongs in an AI brain asset instead (below).

```ts
// @/Props/Trap/Scripts/Spike Trap
import { Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Up for `upSeconds`, down for `downSeconds`, forever. */
export default class SpikeTrapNode extends Node {
  @attribute upSeconds = 1
  @attribute downSeconds = 2
  @attribute height = 0.6
  private up = false

  onStart() { this.flip() }

  private flip() {
    this.up = !this.up
    this.setY(this.up ? this.height : 0)
    this.after(this.up ? this.upSeconds : this.downSeconds, () => this.flip())
  }
}
```

## Enemies: a base class, kinds, and a brain

What every enemy shares (taking hits, dying, its reward) is a base script; each kind extends it with its own
numbers. Where it goes and when it attacks is an AI brain asset on its Controller, not script code: the brain is
data the AI editor shows, and the same brain drives every copy.

```text
asset_read  {"kind":"aiBrain","example":true}
asset_write {"kind":"aiBrain","name":"Goblin","folder":"/Characters/Enemies/Goblin/AI","data":{...},"assignTo":["/Goblin/Brain"]}
engine_api  {"example":"enemy brain patrol chase"}
```

```ts
// @/Characters/Enemies/Base Enemy/Scripts/Enemy
import { Node, Events } from 'cleo'
import { attribute, eventListener } from 'cleo/decorators'

/** Every enemy: worth `reward` when it dies (its Health child says when). */
export default class EnemyNode extends Node {
  @attribute reward = 10

  @eventListener('Died') died() {
    Events.emit('app:Scored', this.reward)
    this.after(1, () => this.despawn())
  }
}
```

```ts
// @/Characters/Enemies/Goblin/Scripts/Goblin
import { attribute } from 'cleo/decorators'
import EnemyNode from '@/Characters/Enemies/Base Enemy/Scripts/Enemy'

/** A goblin: cheap and quick. Its speed is its Character's, its tactics its brain's. */
export default class GoblinNode extends EnemyNode {
  @attribute reward = 5
}
```

## An opponent that follows something

A rival bat, a goalkeeper, a turret that tracks: the brain steers and the script only says where to. A controller
sees characters by itself; anything else (a ball) it is told, through `goalPoint` and a state whose `targetKey` is
`point`. `arrive` slows to a stop there. The bat is a Character, so its speed is its `walkSpeed` and it cannot pass
through a wall.

```text
scene_edit  {"ops":[
  {"op":"create","type":"character","name":"Rival","as":"$r","position":[6,0,0],"props":{"mass":80}},
  {"op":"create","type":"cube","parent":"$r","name":"Bat","position":[0,0.5,0],"scale":[0.4,1,2]},
  {"op":"update","node":"$r","shapes":"fit"},
  {"op":"update","node":"/Rival/character","props":{"walkSpeed":6}},
  {"op":"create","type":"controller","parent":"$r","name":"Brain","props":{"controlSource":"ai","controlledId":"/Rival/character","steering.maxSpeed":6}}]}
asset_write {"kind":"aiBrain","name":"Rival","folder":"/Characters/Rival/AI","assignTo":["/Rival/Brain"],"data":{"kind":"behavior","machine":{
  "parameters":[],"transitions":[],"states":[{"name":"Track","goal":"arrive","targetKey":"point","isEntry":true}]}}}
```

```ts
// @/Characters/Rival/Scripts/Rival Controller
import { ControllerNode, Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/** Tells the rival's brain where the ball is, on the line it guards; the brain's Track state does the moving. */
export default class RivalControllerNode extends ControllerNode {
  @attribute ball!: Node
  @attribute lineX = 6

  onThink(delta: number) {
    this.goalPoint = [this.lineX, 0, this.ball.worldPosition[2]]
  }
}
```

An easier rival is a slower `walkSpeed`. One that waits in the middle while the ball goes away is a second state and
a transition, in the brain. The ball itself is a Collider the physics bounces: `restitution` 1, `friction` 0,
`linearDamping` 0, `linearConstraints` `[1, 0, 1]`, and a script that sets its `velocity` once, to serve. Each wall
is its own static Collider: `shapes:"fit"` makes one box round everything under a node.

## A burst when something happens

Sparks on a goal, dust on a landing: a particle system asset that plays once, one node of it, and a script that says
when and where.

```text
asset_write {"kind":"particleSystem","name":"Goal Sparks","folder":"/Effects","preset":"sparks","set":{
  "emitters.0.looping":false,"emitters.0.spawn.1.params.bursts.0.cycles":1,"emitters.0.init.4.params.colorA":[1,1,1,1]}}
scene_edit  {"ops":[{"op":"create","type":"particleSystem","name":"Goal Sparks","props":{"playOnStart":false},"assets":{"particleSystem":"Goal Sparks"}}]}
```

The white colour lets the node's `tint` give it; leave that line out to keep the preset's own.

```ts
// @/Effects/Scripts/Goal Effects
import { Node, ParticleSystemNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/** Bursts where a goal was scored, in the colour of who scored it. */
export default class GoalEffectsNode extends Node {
  @attribute sparks!: ParticleSystemNode

  @onEvent('app:Goal') goal(at: [number, number, number], tint: [number, number, number, number]) {
    this.sparks.setWorldPosition(at)
    this.sparks.tint = tint
    this.sparks.restart()
  }
}
```

The one who sees the goal sends it: `Events.emit('app:Goal', this.worldPosition, [1, 0.3, 0.1, 1])`.

## Camera shake

A Camera Rig shakes itself, and fades the shake out: `shake(0..1)` adds to it, so two hits shake harder than one.

```text
scene_edit {"ops":[{"op":"create","type":"cameraRig","name":"Rig","preset":"topDown","props":{"armLength":16}}]}
```

```ts
// @/Camera/Scripts/Shake On Goal
import { CameraRigNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/** The rig, shaken by a goal. How far and how fast are the rig's own Shake settings. */
export default class ShakeOnGoalNode extends CameraRigNode {
  @attribute strength = 0.5

  @onEvent('app:Goal') goal() {
    this.shake(this.strength)
  }
}
```

## A custom shader driven by a script

The shader is a material asset with its inputs declared as uniforms; a script sets one by its bare name.
`mode:"deferred"` fills the surface and the engine lights it; `asset_read {"kind":"material","example":true}` shows
the other modes.

```text
material_write {"name":"Bat Glow","type":"custom","folder":"/Characters/Rival/Materials","assignTo":["/Rival/Bat"],"shader":{"mode":"deferred",
  "source":"void surface(inout Surface s) {\n  s.albedo = u_tint;\n  s.metallic = 0.0;\n  s.roughness = 0.6;\n  s.emissive = u_tint * u_glow;\n}",
  "uniforms":[{"name":"tint","type":"vec3","value":[0.1,0.5,1]},{"name":"glow","type":"float","value":0}]}}
```

```ts
// @/Characters/Rival/Scripts/Glow On Hit
import { ModelNode } from 'cleo'
import { attribute, eventListener } from 'cleo/decorators'

/** Lights up when its body is hit, and fades. */
export default class GlowOnHitNode extends ModelNode {
  @attribute fade = 4
  private glow = 0

  @eventListener('Hit') hit() { this.glow = 3 }

  onUpdate(delta: number) {
    if (this.glow <= 0) return
    this.glow = Math.max(0, this.glow - this.fade * delta)
    this.model.material.properties.set('glow', this.glow)
  }
}
```

## Music that drives the application

A piece of music's event tracks fire on channels of their own as the music is heard passing them: waves on the beat, a boss
on the drop. The data is in the music (`asset_write {"kind":"music", ...}`); the application only listens.

```text
asset_write {"kind":"music","name":"Arena Theme","folder":"/Audio/Music","set":{"eventTracks":[
  {"id":"waves","name":"Waves","channel":"arena","events":[{"beat":0,"name":"Wave"},{"beat":64,"name":"Boss","value":"golem"}]}]},
  "assignTo":["/Music"]}
```

```ts
// @/Game/Scripts/Wave Director
import { Node, type TemplateName } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/** Spawns a wave on the music's Wave events, and its boss on Boss. */
export default class WaveDirectorNode extends Node {
  @attribute enemy: TemplateName = ''
  @attribute perWave = 3

  @onEvent('arena:Wave') wave() {
    for (let i = 0; i < this.perWave; i++) this.scene?.instantiate(this.enemy, { position: [i * 2 - this.perWave, 0, 10] })
  }

  @onEvent('arena:Boss') boss(info: { value?: string | number }) {
    if (typeof info.value === 'string') this.scene?.instantiate(info.value, { position: [0, 0, 12] })
  }
}
```

## A 2D level from a tilemap

```text
asset_import {"path":"C:/art/tiles.png","folder":"/Level/Tiles","pixelArt":true}
asset_write  {"kind":"tileset","name":"Ground","folder":"/Level/Tiles","data":{"texture":"tiles","tileWidth":16,"tileHeight":16}}
scene_edit   {"ops":[{"op":"create","type":"tilemap","name":"Level","layers":[{"layer":"Ground","tileset":"Ground"}]}]}
world_edit   {"node":"/Level","tiles":{"rows":["#........#","#..###...#","##########"],"legend":{"#":1,".":null}}}
```

A tileset with terrains takes terrain names in the legend (`"g":"Grass"`), autotiled. The player is a
Character Body 2D; [Tilemap and 2D](../studio/tilemap-2d.md) and the Duskwell example
(`engine_api {example:"duskwell player"}`) have the rest.

## See also

- [Patterns](patterns.md) — small recipes and the usual mistakes.
- [Events](events.md) — channels, events at nodes, `@onEvent`, `@eventListener`.
- [Attribute types](attribute-types.md) — what a field can name.
- [Agent link](../studio/ai-agent-link.md) — the MCP tools these recipes call.
