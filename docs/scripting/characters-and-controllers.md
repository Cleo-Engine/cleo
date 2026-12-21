# Characters and controllers

Movement is split in two. A **Character** is the body: it turns an intent into velocity and facing and
never learns where the intent came from. A **Controller** is the driver: it controls a character and
writes that intent each frame, from player input or from a brain. (Older versions said a controller
*possesses* its *pawn*; it controls a character now, and the names below changed with it.)

The point of the split is that the same character can be handed to an AI without forking anything —
set the controller's source to AI and the same body walks itself with the same animations.

```
Playable            <- CharacterNode. Has the RigidBody. Must sit at the scene ROOT.
├── Model           <- the animated mesh; no script
├── Camera Pivot    <- CameraRigNode
│   └── Camera
└── Controller      <- ControllerNode, controlling Playable
```

## Control

```ts
type AnyCharacter = CharacterNode | CharacterBody2DNode
type Controllable = AnyCharacter | VehicleNode
control(node: Controllable | null): this        // last-control-wins, warns when stealing
release(): this
get controlled: Controllable | null
get/set controlledId: string | null
```

A controller drives a 2D body (`CharacterBody2DNode`) exactly as it drives a Character — see
[2D characters](#2d-characters).

It drives a [Vehicle](../studio/vehicles.md) too, through the same intent: `move` x steers (+1 right), `move` y
drives (+1 forward; held against the way it rolls it brakes, then reverses), and `jumpHeld`, the jump button held,
holds the hand brake. Only a player source drives one (AI steering walks: an AI controller asks nothing of a
vehicle, and warns once, unless its `onThink` writes the intent). Controlling a car and releasing the character is
how a player gets into it ([Vehicles](../studio/vehicles.md)).

`controlledId` is remapped when a template is instantiated, so a spawned copy controls **its own**
character rather than the template's. That is why the controller belongs *inside* the template, as a
child of the character — a controller left at the scene root keeps pointing at the id the character
used to have, and the copy silently stops moving.

> **Keep the controller as the last child.** With `aimSource: 'controlled'`, the controller finds the
> camera rig by walking the character's children depth-first and taking the first `CameraRigNode` it
> meets — a walk that includes the controller itself. Keeping the rig ahead of it means the rig is
> found at index 0.

Scenes, templates and sequences saved before the rename still load: `possessedId`, the aim source `'possessed'`,
`driveWhenUnpossessed` and a Sequencer `possess` track read as `controlledId`, `'controlled'`,
`driveWithoutController` and a `control` track, and are saved under the new names. Scripts are not rewritten:
`possess()` and `possessed` are gone, so a script calling them needs `control()` and `controlled`.

## Spawning the player

A **Start Point** node ([node types](../reference/node-types.md#startpointnode--startpoint)) is
where the player starts. It names a template whose Controller a player drives (Source Player, controlling a
Character, a Character Body 2D or a Vehicle inside the template), and when the scene starts it makes a copy
of that template there, facing its way:

```ts
class StartPointNode extends Node {
  templateId: string | null        // the template, by id
  get player(): Node | null        // the copy it made (or adopted after a load), while it is in the scene
  spawnPlayer(): Node | null       // make another copy now: a respawn
  get spawnYaw(): number           // the turn about world up a copy is made with, degrees
}
```

- The copy is made before any script's `onConstruct`, so `@find('Player')` (the template root's name) finds
  it like a placed node, and its handlers run in the same passes as everything else's.
- **Every awake Start Point spawns.** One with **Spawn on start** off waits, and makes its player when it is
  woken (`spawn()`): a checkpoint, or a second player's start.
- The copy takes the view: its first active Camera becomes the scene's, unless one is claimed already.
- It turns only about world up, so the player stands upright however the spawn is tilted.
- **Saves.** Mark the template's root **Saved** to keep the player across saves and scene visits: the copy a
  load brings back is adopted, not doubled. A copy that is not Saved is made fresh each time.
- **Multiplayer.** The copy is made on the same ids on every machine, so a NetSync host hands it to the first
  player who joins, like a placed player. Players beyond it get the application's **Player template** when one is set,
  else a copy of a Start Point's template at that spawn.

Respawning is `spawn.player?.remove()` followed by `spawn.spawnPlayer()`, or moving the player back to the
spawn's `worldPosition`.

## The intent

```ts
interface ControlIntent {
  move: [number, number]       // desired movement, in the basis below
  basisYaw: number             // the yaw `move` is expressed relative to
  aimYaw: number               // where to face, world degrees
  aimPitch: number             // where to look vertically, degrees, + down (as CameraRigNode)
  look: [number, number]       // this frame's look delta
  sprint: boolean
  crouch: boolean
  speedScale: number           // throttle, 0..1
  requests: Record<IntentRequest, number>
}

const INTENT_REQUESTS = ['jump', 'interact', 'primary', 'secondary']
```

A player Controller takes the aim from its camera rig as the rig stands once Look has steered it this frame:
`aimYaw` (and `basisYaw`) from its yaw, `aimPitch` from its pitch. A look-at reads both.

Requests are **buffered**, not booleans: each carries a time-to-live, which is what gives jump
buffering (press slightly early, still jump on landing) for free.

```ts
raiseRequest(out, kind, bufferSeconds)
isRequested(intent, kind): boolean
consumeRequest(intent, kind): boolean
decayRequests(intent, delta)
```

From a script on a character, `drive()` hands you a mutable intent and marks it fresh:

```ts
onUpdate() {
  if (this.isCrouching) this.drive().speedScale = 0.5
}
```

## Character tuning

The inspector's **Character** section sets these fields, in groups; the table below gives each one's
script name and default.

- **Speed** — **Walk** and **Run** speeds, the **Slow walk** its controller's Walk action asks for, a strafing character's **Sideways** and **Backward** shares of them,
  **Acceleration** (`0` snaps to full speed; see
  [on slopes](#acceleration-on-slopes)), **Braking**, **Turn Friction**, **Air Control** and **Slope Limit**, the steepest
  ground the character stands on without sliding down it.
- **Avoiding** — **Avoid obstacles** steers the walk clear of static walls and posts, and of other characters at a
  walk; see the table.
- **Facing** — **Aim** turns the body toward where the controller is looking (a strafe character),
  **Velocity** toward where it travels (a face-your-movement character), and **None** leaves rotation
  alone. **Sprinting** gives it another facing while it sprints (a strafing character that turns to run where it
  sprints). **Turn Speed** is how fast the body swings while moving; **Direction Smooth** glides the
  blend-space direction axis.
- **Jump** — take-off **Speed**, and a higher one while **Sprinting** if it has one. **Coyote** keeps a jump working just after walking off an edge,
  **Buffer** keeps one pressed just before landing, and **Lockout** suppresses the ground projection
  right after take-off so it cannot flatten the jump.
- **Crouch** — the capsule's **Height** while the intent crouches, and the **Crouch speed** it moves at. See
  [Crouching](#crouching).
- **Advanced** — **Recover below** puts the character back where it first stood once it has fallen that far (off
  the edge of the floor). **Drive without a Controller** runs locomotion with nothing controlling the character.
  Off by default, so an uncontrolled character is inert and cannot fight physics for its own velocity.

The **Turn in place** group is [below](#turn-in-place), and **Animator outputs** shows the
[four outputs](#animator-outputs) live while the scene runs.

| Field | Script name | Default | Meaning |
|---|---|---|---|
| **Walk** | `walkSpeed` | `1.5` | Units per second at a walk. |
| **Run** | `runSpeed` | `4` | Units per second while the controller sprints. |
| **Slow walk** | `slowWalkSpeed` | `0` | Units per second while the controller's **Walk** action is held (the intent's `walk`): a slow walk under the usual pace. Held with Sprint, it walks. `0`: no slow walk, and the action does nothing. |
| **Sideways** | `sideSpeed` | `1` | With **Face** set to **Aim**: the speed going sideways, as a share (10% to 100%) of the speed going ahead. A person steps sideways slower than they walk forward. Between ahead, sideways and back the speed follows an ellipse through the three. Shown only for **Aim**. |
| **Backward** | `backSpeed` | `1` | With **Face** set to **Aim**: the speed going backward, as a share of the speed going ahead. Shown only for **Aim**. |
| **Acceleration** | `acceleration` | `0` | Units/s^2, measured **along the ground**. `0` snaps to full speed, which is what a keyboard character usually wants; above `0` makes the `isAccelerating` / `isDecelerating` animation built-ins meaningful. See [on slopes](#acceleration-on-slopes). |
| **Braking** | `brakingDeceleration` | `0` | Units/s^2 it slows at, let go of or turning back, where **Acceleration** is how fast it speeds up. A person stops over most of a second from a run but sets off faster, and a motion-matched character's path shows a stop coming that way. `0`: it slows at its Acceleration. Needs an Acceleration. |
| **Turn Friction** | `turnFriction` | `0` | Per second: how fast a moving body's velocity turns toward a new direction, keeping its speed (8 is a common value). `0` leaves turning to Acceleration, which is slower and loses speed through the turn. A reversal is braked through, never turned. Needs an Acceleration. See [Turning](#turning). |
| **Avoid obstacles** | `avoidObstacles` | `false` | Steers the walk clear of what is in its way: static bodies (walls, posts; not loose props) and, below **People below**, other characters. It keeps the way it is driven while that is clear for **Reach**; else it takes the nearest clear way either side, 15° at a time up to 75°, at the part of its speed still going the wanted way. So it passes a post on its open side, walks along a wall met at a slant, and slows to a stop against one met head on. Stairs it can climb (no steeper than **Slope limit**) and ramps are no wall to it. A [motion-matched](../studio/motion-matching.md) character's predicted path bends the same way, so it steps round before it gets there. |
| **Reach** | `avoidReach` | `1.2` | Metres of clear way it wants ahead before it stops steering. |
| **Look ahead** | `avoidLookAhead` | `0.8` | Seconds: the clear way it wants grows to its speed times this when that is further than **Reach**, so at a run it starts round a post or a person metres out, a curve rather than a swerve at the last step. `0` keeps **Reach** at every speed. |
| **People below** | `avoidPeopleBelow` | `2` | Metres a second: below it, other characters are passed like posts, met where they will be by the time it gets to them (their own walk carried on); faster, it goes straight at them. |
| **Air Control** | `airControl` | `1` | Steering while airborne, as the share of the gap to the steered velocity closed per **second**: `1` steers freely, `0` keeps the launch velocity, `0.5` halves the gap in a second at any frame rate. |
| **Slope Limit** | `slopeLimit` | `45` | Degrees: the steepest ground the character stands on without sliding down it. On ground up to this steep, gravity only presses it into the ground, so it stands still, sets off, brakes and climbs as on the flat. Steeper ground it slides down. `0` turns it off. See [on slopes](#acceleration-on-slopes). |
| **Face** | `facingMode` | `'aim'` | What the body turns toward: **Aim** (`'aim'`, a strafe character), **Velocity** (`'velocity'`, a face-your-movement character) or **None** (`'none'`, rotation left alone). |
| **Sprinting** | `sprintFacingMode` | `'same'` | Its facing while it sprints: **As above** (`'same'`), or one of the three. A third-person character strafes facing the camera and turns to run where it sprints with **Aim** above and **Velocity** here. |
| **Turn Speed** | `turnSpeed` | `540` | Degrees/s the body swings to the aim **while moving**. |
| **Direction Smooth** | `directionSmoothing` | `0.12` | Seconds the blend-space direction axis takes to glide. |
| **Direction From** | `moveDirSource` | `'input'` | What `moveDir`, the blend-space direction, reads: **Input**, the way the player pushes, or **Velocity**, the way the body really travels. See [Turning](#turning). |
| **Speed** | `jumpSpeed` | `4` | The jump's take-off speed, upward. |
| **Sprinting** | `sprintJumpSpeed` | `0` | The take-off speed of a jump made at a sprint: a higher jump at a run (a motion-matched character's high jump). `0`: **Speed** at every pace. `takeOffSpeed` reads the one it would jump at now. |
| **Coyote** | `coyoteSeconds` | `0.12` | Seconds after walking off an edge that a jump still counts as from the ground. |
| **Buffer** | `jumpBufferSeconds` | `0.15` | Seconds a jump pressed just before landing is remembered for. |
| **Lockout** | `jumpLockoutSeconds` | `0.15` | Seconds after take-off the ground projection is suppressed, so it cannot flatten the jump. |
| **Wind-up** | `jumpWindup` | `0` | Seconds from a jump being asked for to the feet leaving the ground, for the animation to crouch and push off in. The character reads `isJumping` from the start and keeps going the way it went. A [motion-matched](../studio/motion-matching.md#jumping-and-falling) **Air** state plays a captured wind-up and may cut it shorter, to leave the ground when its capture does (`takeOffIn`). `0` leaves at once. |
| **Height** | `crouchCapsuleHeight` | `0` | Metres: the Collider's capsule's whole height while the character crouches. `0`: it never crouches and its capsule never changes. |
| **Crouch speed** | `crouchSpeed` | `0.5` | Its speed crouching, as a share of the walk it would go at. A crouch never sprints. |
| **Recover below** | `recoverBelow` | `0` | Metres it may fall below where it first stood before it is put back there, standing still (`teleport`). `0`: it falls as far as it falls. |
| **Drive without a Controller** | `driveWithoutController` | `false` | Run locomotion with nothing controlling this character. Off, an uncontrolled character is inert and cannot fight physics for its own velocity. |

### Crouching

With a **Crouch** height set (`crouchCapsuleHeight`), a character crouches while its intent's `crouch` is on: the
first capsule of the Collider it stands in is shortened to that height, its feet where they were, it moves at
`crouchSpeed` of its walk and never sprints. It reads `crouched` true (bind it to a `Crouching` parameter). It
stands back up as soon as `crouch` goes off, but only where the standing capsule fits: under a low ceiling it
stays down until it walks out. A jump stands it up first, and is dropped where there is no room. The capsule is
rebuilt in one go on every physics backend, the physics worker included.

### Gait, for animation

What a character is asked to do, read by an animator as built-in values (bind a parameter to the Character, its
model's **Parent**): `gait` (`0` not moving, `1` a slow walk, `2` its usual pace, `3` a sprint), `moveAngle` (the way
it is asked to go against the way it faces, positive to its left), `hasMoveInput`, `isWalking`, `isSprinting`,
`turnInPlace` (the [turn on the spot](#turn-in-place) under way, `−1`/`−2` left, `1`/`2` right) and `jumpCount` (a
counter: a Trigger parameter fires on each jump). A [motion-matched](../studio/motion-matching.md#choosing-by-what-the-character-does)
character's styles choose its database's frames by them, so its locomotion needs no script. The same values are
plain properties in script.

A player Controller sets `walk` from its **Walk** action (`walkAction`, empty by default) while it is held.

A player Controller sets `crouch` from its **Crouch** action (`crouchAction`): held, or with **Crouch toggles**
(`crouchToggle`) on, pressed once to crouch and again to stand, a sprint or a jump standing it up too.

### Turning

With an `acceleration`, the velocity has to catch up with a new direction, and two settings decide how that looks.

- **`turnFriction`** turns the velocity toward the input, keeping its speed: at 8 (a common ground
  friction), a quarter turn is mostly done in a quarter of a second. At 0, `acceleration` alone moves the velocity
  in a straight line to the new one. That is slower (half a second for a jog at 11 m/s^2), and the speed dips to
  70% halfway while the body coasts on its old heading, which reads as ice. A reversal (past 135 degrees) is never
  turned, only braked through, so a running turn or a stop still sees the body slow down first. It has no effect
  with `acceleration: 0`, which snaps.
- **`moveDirSource: 'velocity'`** makes `moveDir` the body's actual direction of travel instead of the input's. With
  `'input'`, a blend space plays the new direction the moment the stick moves, while the body is still travelling
  the old way, and the feet slide sideways until the velocity catches up. Below a tenth of the commanded speed (as
  it sets off, or at the zero of a reversal) the input stands in.

Both are off by default, which is the original behaviour.

### Turn-in-place

A standing character with `facingMode: 'aim'` does not rotate itself. When the aim gets more than
`turnThreshold` (**Threshold**) away from the body it raises a `turnRequest`, and the turn clip's
**root motion** rotates the body. The turn holds until the body is back within `turnReleaseAngle`
(**Release**): two angles rather than one, so a camera hovering on the threshold does not make the
turn chatter.

| Field | Script name | Default | Meaning |
|---|---|---|---|
| **Threshold** | `turnThreshold` | `90` | Aim-vs-body angle, in degrees, that triggers a turn in place. |
| **Release** | `turnReleaseAngle` | `10` | The deadzone, inside the threshold, at which the turn is done. |
| **Settle** | `turnSettleSeconds` | `0.12` | Seconds the aim must stay past the threshold before a 90° turn engages, up to 5 s, so a camera swept round to the back plays the 180 instead. Longer lets a look-at layer turn the head before the body follows. |
| **Settle past 135** | `turnSettleFarSeconds` | `0` | Seconds the aim must stay past 135° before the 180° turn engages; `0` engages it at once. |
| **Turn by itself** | `turnInPlaceSpeed` | `0` | Degrees a second the standing body turns toward the aim itself once a turn engages, until it releases. `0` leaves the turn to a turn-in-place clip's root motion. For a character without such clips, a [motion-matched](../studio/motion-matching.md) one say: its turning steps are picked from the turn this predicts. |

- **The choice of clip waits for the aim to settle.** A camera swept round to the back crosses 90°
  long before it reaches 180°; picking the clip at that crossing would always play the 90. So a turn
  engages only once the aim has stayed past the threshold for `turnSettleSeconds` — or, past 135°, where
  it can only be the 180, for `turnSettleFarSeconds` (at once by default). `0` disables the wait. A
  character with a look-at layer waits longer (a second, say) so its head is seen to turn before its body.
- **The clip is chosen once**, when the turn engages, and held until it releases.
- **A turn releases** when the body is within `turnReleaseAngle` of the aim — or when it has
  **overshot** it, so a latched turn cannot keep rotating the body further away. If the aim is still
  past the threshold, a fresh turn engages towards it.
- **Moving cancels a turn.** The moment the character moves, `turnRequest` drops to `0` and the body
  swings to the aim at `turnSpeed`. Give each turn state a transition back to locomotion on the same
  speed gate Idle uses, ahead of its exit-time return, or the clip plays out under the walk and its
  root motion keeps rotating a body locomotion is already steering.

### `acceleration` on slopes

The ramp is measured along the ground plane and against the body's **real** velocity, not a remembered
command. Two consequences worth knowing before you tune it:

- **Anything that resists the body throttles the ramp**, because the gap it closes each frame is measured
  from what the body is actually doing. That is what lets knockback, a conveyor or a moving platform
  compose with locomotion instead of fighting it, and it is why a character in a crowd accelerates only as
  fast as the crowd allows.
- **On a slope, gravity does not pull against it** on ground up to `slopeLimit` (45 degrees). A
  character is authored `friction: 0`, the usual choice since it owns its own speed. So every physics
  substep would integrate all of gravity into it, and the solver takes back only the part pressing into
  the ground. The part along the ground would be left over, at `g*sin(slope)`: a character standing on a
  ramp would creep down it, brake going down at `acceleration - g*sin(slope)`, and climb at that rate too,
  stalling when `acceleration` is below it.
- **The slope hold.** While the character stands on walkable ground no steeper than its limit, and is not
  taking off, the physics step gives it a force against gravity's pull along that ground. Gravity then only
  presses it into the ground. It stands still on a ramp, and starts, brakes and climbs at `acceleration` as
  on the flat, on every physics backend and in the physics worker. On steeper ground, and with
  `slopeLimit: 0`, gravity's pull along the slope comes back, and `acceleration` must outpull it.

## Going over obstacles

`character.findTraversal(options?, further?)` measures what is in front of it, by casts through the physics world
the way it is driven (else the way it faces): a face at the shins, waist or chest within reach, how high its top
stands over the floor, how deep it is, whether there is room on it, and where the ground beyond is. It returns what
to do with it, `{ kind: 'hop' | 'vault' | 'mantle', target, distance, inReach }`, or null for nothing to go over (too
high, too oblique, a stair or slope to walk up, no room on top). `target` is what a motion-matched **Over** state
takes (`animator.setMotionTarget(target)`, then its trigger; see
[Vaulting and climbing](../studio/motion-matching.md#vaulting-and-climbing)). Static walls, boxes and ledges are
found as they are placed: nothing needs marking.

| Option | Default | |
|---|---|---|
| `reach` | `1.4` | Metres ahead it looks, standing; `lead` seconds at its speed further (`0.5`), and `further` more. |
| `lowest` | `0.3` | The lowest top worth going over: lower, it steps over. |
| `hopBelow` | `0.65` | Thin tops lower than this are hopped, higher ones vaulted. |
| `vaultHeight`, `mantleHeight` | `1.3`, `1.6` | The highest wall it vaults and ledge it climbs onto. |
| `standDepth` | `0.6` | Tops at least this deep are climbed onto. |
| `dropLimit` | `1.5` | How much lower the ground beyond may be for a vault or hop to land there. |
| `maxSlant` | `55` | Degrees off square to the face it still goes over. |

`findTraversal(world, from, options, further)` is the same measure for anything else that walks: a `raycast` and where
it stands. The 3D example's `Locomotion State` script calls it on Jump, waiting for an obstacle found a little beyond
reach to come within it.

## Animator outputs

A character publishes four fields for its animator to read, shown live in the inspector
while the scene runs. Bind one from an animator parameter of type **Variable** whose node reference
is the character (**Parent**, from a model that is its child).

They are **plain fields, not getters**, because the animator's variable binding uses an own-property
check that a prototype getter fails.

| Field | Meaning |
|---|---|
| `moveDir` | Strafe angle relative to facing: `0` ahead, **`-90` right**, **`+90` left**, `±180` back. |
| `isJumping` | True from take-off until the feet land, and through a jump's wind-up before it (`jumpWindup`). |
| `turnRequest` | Turn clip selector: `0` none, `±1` 90°, `±2` 180°. |
| `crouched` | True while it crouches (see [Crouching](#crouching)). |
| `groundSlope` | Degrees the ground rises along the way it goes (the way it faces, standing): positive uphill, negative downhill, `0` in the air. Matched by a motion database's `slope` attribute (see [Attributes](../studio/motion-matching.md#attributes)). |

Speed is not among them — read it as the built-in `planarSpeed`, which is **measured**, so a
character jammed against a wall reads 0 and drops to idle instead of running on the spot.

> ### `turnRequest` has the opposite sign to `moveDir`
>
> `moveDir` is an angle and follows the engine's counter-clockwise convention. `turnRequest` is a
> **clip selector**: wire `Turn90R` / `Turn180R` to the *positive* side. Wired the other way, the
> turn clip's root motion drives the body away from the camera and the turn never completes.

## Sign conventions

Angles are counter-clockwise, because yaw is `atan2(x, z)`: with forward `+Z` and up `+Y`, a
character's right is `forward × up = −X`, so turning right is a **negative** rotation.

| Input | `moveDir` |
|---|---|
| Forward (W) | `0` |
| Right (D) | `−90` |
| Left (A) | `+90` |
| Back (S) | `±180` |

Some engines label strafe-right `+90`. This one cannot, without contradicting the yaw every other
angle uses. Getting it backwards is easy to miss, because forward and backward still look correct.

## Writing a script on a character

Keep it to application state. Movement belongs to the node.

```ts
import { CharacterNode, Logger } from 'cleo'
import type { ActionState } from 'cleo'

export default class PlayerNode extends CharacterNode {
  public maxHealth: number = 100
  public health: number = 100

  onStart() {
    this.setVariable('isPlayer', true, 'boolean', 'public')
  }

  onAction(action: string, state: ActionState) {
    // Jump is handled by the Character itself — the Controller raises it as a buffered request
    // and locomotion consumes it, which is what gives it coyote time. This is for your own verbs.
    if (action === 'Interact' && state.started) this.interact()
  }

  public damage(amount: number): boolean {
    this.health = Math.max(0, this.health - amount)
    return this.health <= 0
  }
}
```

> **Never write `this.velocity` on a Character.** Locomotion writes it every frame; a second writer
> produces a character that stutters. Influence movement through the inspector's tuning or through
> `this.drive()`.
>
> Engine work on these nodes lives in `update()`, and your work in `onUpdate()`. They are separate
> deliberately: a script's methods are installed as own properties on the node, so a script method
> named `update` would shadow the engine's.

## 2D characters

A `CharacterBody2DNode` is the 2D character: it walks or flies, runs and jumps from an intent, with coyote
time and a jump buffer, and a Controller controls it the same way. Put the controller last among its
children, as in 3D:

```
Player              <- CharacterBody2DNode (its script: the game's moves)
├── Sprite          <- AnimatedSpriteNode, its state machine reading the body
├── Sword           <- TriggerNode (a 2D trigger in a 2D scene)
└── Player Controller  <- ControllerNode, Source: Player, controlling Player
```

**The 2D intent is in world axes.** `move[0]` is +x (right), `move[1]` is +y (up): a flier climbs with
it, and a walker holding it down with a jump drops through a one-way platform. `basisYaw`, the aim and
the look mean nothing to a 2D body, so a player controller reads its Move stick straight into it.
`setMove2D(intent, x, y)` writes one. Sprint picks the run speed; `speedScale` throttles; a raised `jump`
request jumps.

**An application's own moves go in `onMove2D`.** The engine walks and jumps the body; a dash, a double jump, a
wall jump or a jump cut is the application's, as a roll or a sprint is over a 3D Character. The handler runs every
physics substep (1/120 s or shorter), after the body's contacts are known and before the engine steers,
so a move lasts the same time at any frame rate:

```ts
export default class Hero extends CharacterBody2DNode {
  public hasDoubleJump = true
  private _airJumps = 0

  onMove2D(dt: number, substep: number): boolean {
    if (this.isGrounded) this._airJumps = this.hasDoubleJump ? 1 : 0
    // A press the engine's own jump cannot take (in the air): this game's double jump.
    if (this.jumpRequested && !this.canJump && this._airJumps > 0) {
      this.consumeJump()
      this._airJumps--
      this.velocity2D[1] = this.jumpSpeed * 0.9
    }
    return false   // true would own this substep: no engine steering or jump, your velocity2D stands
  }
}
```

Return `true` to own the substep — gravity (times `gravityScale`) and collision still run, so a dash sets
`gravityScale = 0` for its length. `maxFallSpeed` is writable too (a wall slide). The body publishes what
a script or a sprite's state machine reads: `isGrounded`, `onWall` (-1, 0, 1), `facing`, `canJump`,
`jumpRequested`, `isJumping`, `justJumped`, `justLanded`, and the measured-motion builtins (`planarSpeed` is
|vx| for a walker). Duskwell's warrior (`examples/duskwell/Assets/Characters/Warrior/Scripts/DuskPlayer.ts`) is the full set: double jump,
dash, wall slide and wall jump, jump cut, knock-back.

## Camera rigs

A third-person pivot must be a `CameraRigNode`, not a plain empty node.

A rig publishes its yaw as a **world** yaw and cancels its parent's rotation every frame. That is
what stops the camera being dragged around when the body turns underneath it — the aim you set with
the mouse is held no matter how the body spins.

```ts
import { CameraRigNode, Input } from 'cleo'

export default class CameraPivotNode extends CameraRigNode {
  public minDistance: number = 1.5
  public maxDistance: number = 8
  public zoomSpeed: number = 0.6

  onUpdate(delta: number) {
    const zoom = Input.value('Zoom')
    if (zoom !== 0) {
      this.armLength = Math.min(this.maxDistance,
                       Math.max(this.minDistance, this.armLength - zoom * this.zoomSpeed))
    }
  }
}
```

Most of what used to be script on a pivot is now rig inspector fields — arm length, sensitivity,
pitch limits, socket offset, and collision (the camera pulls in at walls instead of clipping
through).

> The rig **rewrites the Camera child's whole local position every frame**. A shoulder offset must
> go on the rig's `socketOffset`, never on the camera itself, or it is overwritten.
>
> The rig runs in the scene's late pass, after every `onUpdate`, so a rig-driven camera cannot trail
> its target by a frame the way a script-driven pivot did.

## The pure control layer

If you want to build your own movement rather than use `CharacterNode`, the pieces it is made of
are exported and are pure functions with no DOM and no engine dependency:

```ts
// Intent
createIntent() ; clearIntent(out) ; applyPlayerReading(out, reading, basisYaw, jumpBufferSeconds)
forwardFromYaw(yaw) ; rightFromYaw(yaw) ; moveWorldDirection(...) ; setMoveWorld(...)
shortestAngle(from, to)

// Locomotion
LOCOMOTION_DEFAULTS ; locomotionTuning(over?) ; createLocomotionState()
stepLocomotion(intent, sense, tuning, state): LocomotionOutput
// -> { velocity, yaw | null, moveDir, isJumping, turnRequest, jumped, next }

// Steering
STEERING_DEFAULTS ; steeringTuning(over?) ; createSteeringState(seed?)
seek ; flee ; arrive ; pursue ; followTarget ; wander
separate ; align ; cohere ; avoidObstacles ; blendSteering ; intentFromDesired
```

`stepLocomotion` is pinned by the engine's own tests, so building on it is safer than
reimplementing the same arithmetic.

## See also

[AI](ai.md) · [Motion and physics](motion-and-physics.md) · [Animation](animation.md) · [Third-person character example](third-person-character.md)
