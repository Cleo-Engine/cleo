# Physics backends

Physics runs behind a backend-neutral layer, the physics counterpart of the renderer's RHI, so it can run
on more than one physics engine. Three are implemented: Jolt, the default, Rapier and cannon-es. The
engine's tests pin the cannon step bit for bit, so cannon applications behave exactly as before.

## The layer

`src/physics/pal/` (the Physics Abstraction Layer) is laid out like `src/graphics/rhi/`:

| File | What it holds |
|---|---|
| `types.ts` | The vocabulary, as plain data: `ShapeDesc`, `ColliderDesc`, `BodyDesc`, `JointDesc`, `RayOptions`, `RayHit`, event kinds, `BodyHandle` / `JointHandle` |
| `world.ts` | `PhysicsWorld`, the one interface the engine simulates through |
| `capabilities.ts` | `PhysicsCapabilities`, what a backend can do (native capsule, collision group bits, joint limits, …), and the boot log line |
| `createWorld.ts` | The one place that knows every backend: `createPhysicsWorld(kind)`, and the two ends of copying a world into the physics worker |
| `replication.ts` | How a backend copies its world into the physics worker: a `WorldMirror` on the main thread, a `WorldReplica` in the worker |
| `backendSelect.ts` | Every backend a project may ask for, and `resolvePhysicsBackendRequest`: the one to run, and why it is not the one asked for |
| `cannon/` | The cannon-es backend, `CannonWorld`, and everything that only exists because of cannon: its broadphase, the heightfield and convex-SAT patches, the material table, the centre-of-mass bookkeeping |
| `rapier/` | The Rapier backend, `RapierWorld`, and `load.ts`, the one place its package is loaded (on demand) |
| `jolt/` | The Jolt backend, `JoltWorld`, `joltRagdollPlan.ts` (a ragdoll planned with Jolt's RagdollSettings), and `load.ts`, the one place its package is loaded (on demand) |
| `ragdollPlan.ts` | What a backend's ragdoll tools plan before a ragdoll is built (`PhysicsWorld.planRagdoll`), and the joints' solve order (`ragdollJointPriorities`) |
| `copy/` | Copying a world into the physics worker by description, for a backend whose world can say what each body and joint was made from (`DescribedWorld`): Rapier's and Jolt's |
| `shapeBounds.ts` | Bounds, parts and quaternion helpers measured from shape descriptions, for any backend |
| `jointFrames.ts` | Joint frames measured from joint descriptions, for a backend that builds joints from frames |

A `PhysicsWorld` is handle-based and immediate, like the RHI's `Device`. The engine keeps its own objects
and refers to the backend's by handle. Its conventions hold for every backend:

- A body's position and rotation are its **node origin's**, not its centre of mass. Colliders are placed
  from that origin. (cannon has no centre of mass of its own, so its backend keeps the offset itself.)
- Velocities are the centre of mass's, in world space.
- The engine cuts each frame into substeps and calls `step(dt)` once per substep, so every backend steps the
  same way. `onPreSubstep` runs before each one (buoyancy adds its forces there). A force lasts one substep.
- What a step produced is read afterwards: `forEachContact` (the last substep's contacts, normal pointing
  out of the first body) and `drainEvents` (sensor begin/end and first contacts, in order, since the last
  drain). Destroying a body drops its queued events.
- A body's collision geometry is read back as `colliderParts`, **as the backend simulates it**: cannon
  reports a capsule as its cylinder and two end spheres, and a cylinder with the polyhedron it collides as.
  The parts are placed in the body's collider frame (`getColliderFrame`: the centre of mass on cannon).
  Overlap queries, the trigger↔trigger pass, buoyancy, particle collision and Studio's live trigger
  overlay all measure bodies this way, so they measure exactly what the simulation sees.

## Engine bodies

`PhysicsBody` (`src/physics/physicsBody.ts`) is the engine's own body on any backend. It holds what the body
is made of (mass, damping, surface, layers, colliders); once `physics.addBody` has put it in a world, where it
is and how it moves live in the world. `position`, `quaternion`, `velocity` and `angularVelocity` are live
views: reading them reads the world, writing them writes it. Before it is added, the body keeps the state it
is given and starts from it.

- `physics.removeBody(body)` takes it out; it keeps its state and can be added again. `removeBody(body, true)`
  keeps it built in the world, disabled, so adding it again costs nothing: what the foliage collider pool does.
- A world clear (a scene change) keeps every body's last state; one added again is made afresh.
- `physics.addJoint(a, b, { kind: 'fixed' | 'ball' | 'hinge' | 'coneTwist', ... })` joins two bodies in the
  world and returns the joint for `physics.removeJoint` (what a ragdoll is built of).
- `physics.attachJoint(new PhysicsJoint(spec), a, b)` joins `a` to `b`, or to the world when `b` is null, with
  one of the [general joints](#general-joints), which follows its bodies through the world, reads back and can
  break.

`RigidBody` (a Collider node's, or `node.setBody`) and `Trigger` (a Trigger node's, or `node.setTrigger`) are engine bodies, and so are terrain
heightfields, foliage and tilemap colliders, ragdoll bones and `physics.addGroundPlane()`. What changed for
scripts when node bodies stopped being cannon's:

- `body.position` is the node's position, not the centre of mass's. They differ only for a dynamic body
  whose collider is offset and recentred (`recenterMass()`); `body.getColliderFrame(out)` gives the latter.
- First contacts (`onCollision`, `body.onCollide(listener)`) are delivered after the physics step, as the
  worker always delivered them, rather than in the middle of it. With the worker they now arrive in the same
  order as trigger enters and exits as on the main thread.
- A trigger's listeners are `trigger.onContact(listener)` as before; cannon's `addEventListener` is gone.
- `body.getAabb(out)` gives its bounds (min, then max), also before it is in a world.

## Choosing a backend

An application names its backend in **Options ▸ Engine ▸ Runtime ▸ Physics backend**. The choice belongs to the
project, not the machine: two engines do not simulate alike, so an application must play the same everywhere. The
published application's config always carries it (`physics.backend`), so an application keeps its backend even if the
engine's default changes.

Jolt is the default: a project that names no backend runs on it, and so does a request for one this build
does not know. A project stored before Jolt was the default has cannon written into its settings whether or
not anyone chose it, so it is read as Jolt (project settings version 5); one set to Rapier stays on Rapier.

The choice is a request, read when the engine starts. A backend that cannot load (Rapier or Jolt in a player
built without it, or a WASM engine that fails to start) falls back to cannon-es, which needs no loading. The log says why, and so
does `physics.backendFallbackReason`. `physics.backend` is the backend running, and `physics.requestedBackend`
the one asked for. `?physicsBackend=` in the URL asks for another backend for a comparison, in Studio
and in a web build. Each engine logs its backend at startup:

```
Physics ready — physics jolt · capsule native · groups 16-bit · cone limit native · f32 · worker capable
```

## Two different "where"s

**Backend** is which physics engine simulates. **Executor** is which thread steps it:
`src/physics/executor/` holds the inline executor (the main thread) and the worker executor (a Web Worker,
see [Physics threading](physics-threading.md)). `physics.executor` reads `'inline'` or `'worker'`.

## Adding a backend

1. Implement `PhysicsWorld` in `src/physics/pal/<name>/`, with its capabilities. Only that folder may import
   the library it wraps; `tests/physicsBackendBoundary.test.ts` holds every other file (and the declarations
   scripts are typed against) to it.
2. Add it to `PhysicsBackendKind`, to `createPhysicsWorld`, and as implemented to `PHYSICS_BACKENDS`. A
   backend whose library must load first (a WASM engine) loads it in `acquirePhysicsBackend`, through a
   dynamic `import()`. The engine starts `physics.load()` with the GPU and awaits it before building the
   world; a backend that fails to load falls back to cannon-es with the reason.
3. To run in the physics worker, implement its `WorldMirror` and `WorldReplica` (`replication.ts`) and add
   them to `createWorldMirror` / `createWorldReplica`. The format between them is its own. A backend that
   can snapshot its whole world may send that; cannon sends bodies and shapes. A backend that keeps what
   each body and joint was made from can implement `DescribedWorld` (`copy/describedWorld.ts`) and use the
   mirror and replica in `copy/`, as Rapier does. Without any of these, set `threadable: false` in its
   capabilities.
4. Add it to the list in `tests/pal/conformance.test.ts` and make that suite pass. It checks behaviour, not
   bits: lifecycle, the node-origin convention, gravity, impulses, one-substep forces, sleep, axis locks,
   every shape kind at rest, contacts, sensor events, rays, every joint kind, and that a copy stepped in
   the worker's place moves and reports like the world itself.

## Status

The layer was moved in by stages. Every stage kept the golden traces passing unchanged
(`tests/physicsGoldenTrace.test.ts`, and a second trace with ragdolls that ran on the since-retired Dungeon example) and the worker equal to the main thread
bit for bit.

| Stage | State |
|---|---|
| Interface, cannon backend, conformance suite | Done |
| `PhysicsSystem` steps, queries rays, reads contacts and trigger events, sets gravity and solver iterations through the interface | Done |
| Overlap queries, trigger↔trigger pass, buoyancy, particle colliders and Studio's trigger overlay read neutral collider descriptions | Done |
| Terrain, foliage and tilemap colliders, ragdolls and joints on engine bodies | Done |
| `RigidBody`, `Trigger` and `Shape` stop being cannon objects | Done |
| The physics worker copies the world through its backend's mirror and replica | Done |
| A test keeps `cannon-es` inside `src/physics/pal/cannon/`; scripts are typed without it; the project chooses its backend | Done |
| Rapier: the package, the spike, `RapierWorld` passing the conformance suite | Done |
| Rapier: the engine and a 2 km landscape scene on it; published applications carry only their backend | Done |
| Rapier in the physics worker | Done |
| Jolt: the package and the spike | Done |
| Jolt: `JoltWorld` passing the conformance suite | Done |
| Jolt: the engine and a 2 km landscape scene on it; published applications carry only their backend | Done |
| Jolt in the physics worker | Done |

## Vehicles

`PhysicsWorld.createVehicle(desc)` puts virtual wheels on a dynamic chassis
(`pal/vehicle/vehicleDesc.ts`). The description is in SI units and modelled on Jolt's
`VehicleConstraintSettings`, and every backend builds it with its own native vehicle:

| | Jolt | Rapier | cannon |
|---|---|---|---|
| Native vehicle | `VehicleConstraint` with `WheeledVehicleController` | `DynamicRayCastVehicleController` (Bullet's) | `RaycastVehicle` (Bullet's) |
| Ground found by | ray, sphere or cylinder cast | ray | ray, through the backend's filtered query |
| Suspension | soft constraint, by frequency and damping | Bullet spring, its stiffness and damping set from the same frequency and damping on the mass the wheel carries | as Rapier |
| Tyres | slip curves; grip clamped per axis | Bullet friction, capped at the curves' grip | as Rapier |
| Engine, gearbox, differentials | native | the shared model (`pal/vehicle/raycastDrive.ts`) | the shared model |
| Anti-roll bars | native | shared | shared |
| `maxPitchRollAngle` | native | shared (`pal/vehicle/leanController.ts`) | shared |
| `lean` (motorcycles) | shared, on Jolt's `MotorcycleController` (its steering limit) with its own lean controller off | shared | shared |

The shared model follows Jolt's controller closely. It has the torque curve, idle and redline, and an
automatic gearbox with switch time, clutch release and latency, which holds its upshift while a driven
wheel spins. Wheels spin up past the grip they have, brakes and the hand brake are torques up to the
tyre's sliding grip, and coasting brings engine drag. Rapier shares each wheel's rolling friction among
every wheel on the ground, so the brakes there would let a car creep down a slope; the shared model holds
the rest of each brake itself.

The lean controller is one model on all three: it aims at the lean that balances the turn the steering asks
for (tan φ = v² · tan δ / (L · g)) and pulls the chassis toward it with a spring and damper integrated
implicitly on its roll inertia. Jolt's own lean controller launched our chassis off the ground on its first
contact, with Jolt's default settings as much as with ours, so it is switched off and Jolt keeps only its
steering limit. Aiming at where the tyres' forces point (Jolt's model) rings a Bullet-port bike over: its
contact slides out as it tips, and the aim follows the tilt it should correct.

`tests/pal/vehicle.test.ts` holds the backends to one description. It checks that each settles, drives,
reverses, brakes, steers, holds on a slope with the hand brake, goes with its chassis, and copies into
the physics worker (vehicles copy like joints; each frame's input goes with the step, and each step's
wheel states come back with the bodies). It also checks that the backends ride within 1 cm of each other,
reach speeds within 25% of each other, and stop within 15% of each other's distance.

### Physical wheels

A description with `wheelBodies` and `wheelJoints` (both: one body and one joint per wheel, in its wheels'
order) has physical wheels: the backend builds no vehicle of its own, but `pal/vehicle/jointedVehicle.ts`, the same
on all three, through the `PhysicsWorld` interface only. The engine's `Vehicle` makes the bodies (a sphere of each
wheel's radius, its friction combined as the larger: `BodyDesc.frictionCombine: 'max'`) and their joints (six-axis:
X the axle, free; Y the suspension, limited to its travel, its position motor the spring, sized for the mass that
corner of the chassis carries; the swing about Y held at an offset: the steering). Every substep, before the solve,
it reads each joint (spin, compression), runs the gearbox and engine from the driven wheels' spin (`gearbox.ts`,
shared with the Bullet ports), applies the drive torque to each driven wheel (not reacted on the chassis, as a virtual
wheel's is not), holds each brake as the axle's velocity motor at 0 within its torque, steers (the held offset,
moving at 5 rad/s), lifts and pulls with the anti-roll bars and holds the chassis up (lean, pitch/roll limit); after
the solve it finds each wheel's ground among its contacts and writes the same state rows as the virtual vehicles.
A braked vehicle that has nearly stopped is held where it stands by an impulse at each braked contact, as the virtual
wheels' brakes are: between a heavy chassis and light wheels cannon's solver (no warm start) leaves the chain
unconverged, and a car on its hand brake crept down a slope at 0.24 m/s.

Rapier turns a body at most π/4 a step (47 rad/s at 60 Hz, ~60 km/h on a 35 cm wheel): while a body in a general
joint spins faster, its world's step is cut into up to four Rapier steps. Cylinders made wheels pull to one side at
speed on Rapier and Jolt (their contacts with the ground are not even across their width), so wheels are spheres.
In the worker the bodies and joints copy as any others; the vehicle copy carries the wheels' slots and joint ids.
`tests/vehicleJointed.test.ts` (every backend, inline and worker) and the presets' "on physical wheels" cases hold it.

## General joints

`JointDescV2` (`pal/types.ts`) adds the joints an application builds with, next to the four originals a ragdoll is built
of (which keep their exact path, bit for bit):

- `sixDof`: two frames (`frameA` in A, `frameB` in B, each from its node origin; X the main axis, Y the second) and
  six axes — X, Y, Z sliding in B's frame, then the twist about A's X and the swing about B's Y and Z (swing · twist,
  Jolt's decomposition) — each `locked` (optionally at an `offset` that can move later: a wheel's steering),
  `free` or `limited` (sliding limits may be soft: a `spring`), with a `motor` (velocity or position, at most
  `maxForce`) and `friction`. `swing: 'cone'` bounds a limited swing by an ellipse, `'pyramid'` each on its own.
- `distance`: anchors kept `min`..`max` apart (a rope, a rod), soft with a `spring`.

Both take `b: null` (the static world: Jolt's own fixed body, a fixed colliderless Rapier body made with the world,
a static cannon body in no world), `breakForce`/`breakTorque`, `collideConnected` and `report`. At runtime:
`setJointEnabled`, `setJointMotor`, `setJointOffset`, and `readJoint` (`joint/jointState.ts`: flags, each axis's
position and speed — measured by shared code from the bodies, so every backend reports the same numbers — and the
force and torque holding it). A spring or position motor that names no `mass` is sized for the mass or inertia its
axis moves (`joint/jointMass.ts`: a door's about its hinge, not its centre), worked out when the joint is made, so
the same frequency means the same on every backend.

| | Jolt | Rapier | cannon |
|---|---|---|---|
| Built as | `SixDOFConstraint` (a held offset a ±1e-4 limit window; pyramid swing when steering), `DistanceConstraint` | a generic joint, its locked axes masked, per-axis limits and motors through the joint set; a rope for distance; body 1 is B | `CleoJoint` (`cannon/cannonJoints.ts`): rows of cannon's solver, held, bounded, sprung or driven, aimed each substep |
| Soft limits | native (translation) | a position motor pulling back past the bound, switched each substep | SPOOK rows |
| Cone limit | an ellipse | each swing on its own; the twist is its rotation's X part (`coneLimit: 'approximate'`) | an ellipse |
| Turn on and off | `SetEnabled` | the joint made again | the rows switched |
| Loads, breaking | its lambdas, motors aside (`jointForces: 'native'`) | estimated from each body's momentum, gravity, applied forces, contact impulses and the other joints on it, leaf joints first, smoothed (`'estimated'`) | its rows' impulses (`'native'`) |

A joint breaks when its load passes a threshold: the backend stops it pulling and `readJoint` says so (latched).
In the worker, joints copy as records, what changes on them later (motors, offsets, on or off, broken) as rows of
`joint/jointCopy.ts`, and each step's loads and broken flags come back. `tests/pal/joints.test.ts` holds every
backend to the same behaviour (limits, springs' periods, motors, friction, breaking, the worker's copy bit for bit
on cannon) and `jointsFeel` to the same numbers.

## Joint drives

Joint drives (muscles) and body pins (strings) are what a [reactive ragdoll](reactive-ragdolls.md)
moves by. They are part of the `PhysicsWorld` interface (`pal/types.ts` `JointDrive`, `BodyPin`):

| Call | What it does |
|---|---|
| `setJointDrive(joint, drive \| null, subtree?, chain?)` | Gives a joint a muscle: `{ frequency, damping, maxTorque, friction?, gravityCompensation?, inertia? }`, frequency in Hz and damping a ratio. `subtree` is every body the joint holds up, for gravity compensation. `chain`, every body of the chain it belongs to (a ragdoll's parts): its spring is then sized to what it holds up against the rest of the chain, rather than against B alone (none if any of the rest is immovable). `inertia` (kg·m²) names the inertia the spring is sized for outright. `null` removes it. |
| `setJointTarget(joint, qRel, ω?, torque?)` | The rotation the muscle reaches for: A's rotation relative to B's (`inv(qB)·qA`), optionally the target's own spin, and a torque the muscle adds on top of its spring (B's frame, N·m, on A and its opposite on B, within `maxTorque`; Jolt's motors take it as asked, Rapier's shared spring at a softer equilibrium, and cannon's motors, velocity constraints, hold their spring against it). |
| `readJointDrive(joint, out)` | Last step's torque, saturation (0..1 of `maxTorque`) and the angle still to go. |
| `setBodyPin(body, pin \| null)` / `setBodyPinTarget(body, pose, velocity?)` | A spring on the body's world pose toward a target, capped in force and torque. |
| `applyTorque(body, τ)` | A torque for one substep (world). |

`capabilities.jointDrives` says how a backend drives them: `'native'` with its own motors, `'shared'` with the
engine's solver (`pal/drive/driveSolver.ts`). `capabilities.reactions` says whether characters react with their
whole body there: Jolt only. Elsewhere `PhysicsSystem.reactionsOf` gives `null` (the drives themselves still work
there, for a powered ragdoll started directly).

| | Jolt | cannon | Rapier |
|---|---|---|---|
| `jointDrives` | native | native | shared |
| Muscles on cone and hinge joints | `SwingTwistConstraint` / `HingeConstraint` motors, spring by stiffness and damping, `SetTargetOrientationBS(conj(qT))`; a target that turns (its spin, `setJointTarget`'s ω) is followed rather than trailed: a hinge's motor drives position and velocity together (`EMotorState_PositionAndVelocity`, `SetTargetAngularVelocity`), a cone's is aimed ahead of the target along its spin by the time a critically damped spring trails a steady turn by, `2ζ/Ω` (at most 0.3 rad); a cone of 5° or less (a planned knee or elbow) has its swing spring sized by the smaller of its two swing axes. Given the target velocity itself (`SetTargetAngularVelocityCS`), or a feed-forward torque, a swing-twist turned the swing of a limb held off its cone's centre (an arm from the shoulder) partly into twist | three `RotationalMotorEquation`s per joint (one on a hinge) retargeted every substep to the velocity the implicit spring asks for, capped by `maxTorque` | implicit spring torques, applied before the step |
| Muscles on ball and fixed joints, gravity compensation, friction, pins | shared | shared | shared |
| Reactions (`capabilities.reactions`) | yes | no | no |
| Kinematic and back (`capabilities.kinematicParts`, `setBodyType`) | yes | no | no |
| Ragdoll tools (`capabilities.ragdollPlanning`) | yes | no | no |

One set of numbers feels alike on every backend because the gains come from the same physics:

- A drive is an implicit (stable) spring-damper on the joint's relative rotation,
  `ω' = (ω + h·Ω²·e) / (1 + 2ζΩh + Ω²h²)` with `Ω = 2πf`, which cannot blow up however stiff it is.
- Its inertia is the subtree's **about the pivot** (a hand and a thigh both reach the pose in the time the
  frequency says), and Jolt's motors are handed the same stiffness and damping in N·m/rad (`k = I·Ω²`,
  `c = 2ζIΩ`) along each motor axis.
- Gravity compensation adds the subtree's weight times its lever about the pivot as a feed-forward torque, so a
  loose muscle does not sag.
- Jolt and Rapier sort a body's principal inertia axes, so each reports its inertia frame
  (`DriveBodies.inertiaFrame`) and the solver rotates into it.

`tests/pal/drives.test.ts` holds the backends to this: a pendulum reaches its target, a hinge turns only on
its axis, the torque cap holds and saturates, a critically damped drive does not overshoot, gravity
compensation stops the sag, a pin converges, a destroyed joint loses its drive, and an unused solver changes
nothing (the golden traces stay bit for bit). The feel check drives the same hinge on all three: Jolt's motors
and cannon's motor equations, solved with the joint, agree within 20% at a quarter of a second. Rapier's shared
spring is torques the step adds, held back for stability, so it is slower there (at least 40% as far).

cannon's cone-twist measures twist from a perpendicular it picks itself, so a joint made in a turned pose
started past its twist limit and fought the muscle for as long as it lived. `JointDesc.matchTwist` (opt-in;
powered ragdolls set it) measures it from the pose the joint is made in, as Jolt and Rapier do
(`pal/cannon/matchedConeTwist.ts`). `JointDesc.rest` (A's rotation in B's frame) measures a hinge's angle and a
cone-twist's twist from that pose instead, on every backend: a ragdoll put back into the world where it lies
gives the pose its joints were first made in.

Drives and pins copy into the [physics worker](physics-threading.md#joint-drives) and step there bit for bit
as on the main thread.

### Jolt's ragdoll tools

Where `capabilities.ragdollPlanning` (Jolt), a powered ragdoll is built with what Jolt's own
ragdolls are built with, through the layer, so its bodies and joints are still the engine's (and copy into the
worker like any other):

| What | How |
|---|---|
| The plan | `PhysicsWorld.planRagdoll(parts)` (`pal/ragdollPlan.ts`, `jolt/joltRagdollPlan.ts`): a throwaway `RagdollSettings` of the parts in the bind pose (a `Skeleton`, a `RagdollPart` each with its shape and mass) run through `Stabilize()` and `DisableParentChildCollisions()`, read back and freed; nothing enters the world. Cached per layout, scale and mass. |
| Inertias | `Stabilize()` raises a parent's inertia toward its children's (Strunk, "Stop my constraints from blowing up!"); the body takes that inertia (`BodyDesc.inertia`, `MassAndInertiaProvided`) at its anatomical mass (`keepMasses`: `Stabilize()` also evens the chain's masses out, a 3 kg hand, which a reacting body must not have). |
| Self-collision | The pairs `DisableParentChildCollisions()` turns off (every parent and child, and the parts already within 3 cm in the bind pose) become each part's `BodyDesc.selfFilter`: one `GroupFilterTable` per ragdoll (its own group id), a part per sub-group, filtered in Jolt's broad phase. A table is held while any body of its group lives. |
| Solve order | Each joint's `JointDesc.priority` is the height of the chain below it (`CalculateConstraintPriorities`' rule, ported and held to the native one): a joint is solved after the ones it carries. Each has `positionIterations` 4 of its own (`mNumPositionStepsOverride`). |
| Knees and elbows | One `SwingTwistConstraint` each, its twist axis the hinge and its twist range the profile's bend (`twistMin`/`twistMax`, one-sided), a 2° cone round it: one constraint where a hinge and a limiting cone were two. It reads zero at the bind pose's bend, keeping the made-in pose's turn off the hinge (`JointDesc.rest`), so it never starts outside its cone. The drive on it is a swing drive. |
| Swept parts | Hands, forearms, feet and the head are `BodyDesc.motionQuality: 'linearCast'` (`EMotionQuality_LinearCast`): flung at a wall they stop at it. |
| Kinematic parts | `PhysicsWorld.setBodyType(h, 'kinematic' \| 'dynamic')` (`SetMotionType`), keeping velocity and mass: a reacting character's legs on its animation. Moved by the velocity the engine gives it each step. |

`tests/pal/joltRagdoll.test.ts` holds them: a kinematic round trip keeps its velocity and nothing pushes it, and a
switched body steps in the worker as inline, bit for bit; a swept ball stops at a wall a discrete one passes; two
parts of one group that ignore each other do not collide, of two groups they do, and 200 groups made and gone leave
nothing; a one-sided twist range holds both ways; priority and position steps land on the constraint; a motor given
its target's spin trails a turning target by far less (hinge and cone), and a cone whose target swings off its
centre gets no twist from the spin, with a fixed or a free parent, and follows a twisting target too; a planned humanoid keeps its total mass,
filters every parent and child, makes one joint per part, sweeps its hands, forearms, feet and head, and bends its
knee only within its range; the ported priorities equal the native ones; 200 plans do not grow Jolt's heap.

## Rapier compared with cannon

A project picks Rapier in Options ▸ Engine ▸ Runtime. What differs from cannon:

- **Characters are capsules.** A capsule collider is one shape on Rapier, not a cylinder with two spheres,
  so a character slides over edges rather than catching on the cylinder's rim.
- **Joints are rigid.** cannon's solver lets a joint give a little; Rapier's holds exactly, and rapier.js
  has no setting to soften it. A ragdoll's limbs carry more of an impact: a body that falls flat whips its
  light limbs harder than on cannon.
- **Cone limits are approximate**: a box of swing on two axes rather than a round cone.
- **Joint `maxForce` is ignored.** A joint holds whatever the load.
- **Single precision.** Positions carry about seven significant digits. That is plenty at the scale of a
  level, but not for bit-for-bit comparisons.
- **Queries cost a little more after things move.** Rapier refits its query tree only inside a step. The
  first ray of a frame in which a body was moved by hand runs two zero-length steps first. In a 2 km landscape
  scene that is about 2 ms of ray time a frame, because triggers follow their characters every frame.
- **In the physics worker** Rapier is copied by description: each body as the description it was made from
  and each joint as the record it was built from (frames measured at creation included). The copy steps
  exactly as the main thread would: every position and velocity is identical, the golden scene's included
  (`tests/rapierWorker.test.ts`). A rotation written back into this thread's world reads one unit in the
  last place off, because Rapier renormalises what it is given.
- **Published size.** A Rapier application ships about 4.3 MB more. Rapier is a chunk of the published player of
  its own, which the page and the physics worker share, and Publish copies it only into a Rapier application.

## Jolt compared with cannon

A project picks Jolt in Options ▸ Engine ▸ Runtime. What differs from cannon:

- **Characters are capsules**, as on Rapier.
- **Cone limits are native**: a round cone, where Rapier's is a box of swing.
- **Joint `maxForce` is ignored**, as on Rapier. A joint holds whatever the load.
- **Single precision**, as on Rapier.
- **Queries are cheap.** Jolt's broadphase follows every write, so a ray never waits for a refit: in a
  2 km landscape scene about 0.6–0.9 ms of rays a frame (40–50 rays), where Rapier spends about 2 ms. The step itself
  takes about 0.5–0.8 ms a frame on the main thread there.
- **Memory is fixed.** Jolt's heap is 128 MB and cannot grow. A world costs about 20 MB of it and holds at
  most 16,384 bodies; a 2 km landscape scene in Play uses about 36 MB. Running out stops the physics for good.
- **Heightfields are compressed**: terrain heights are about a millimetre or two off.
- **Single-threaded.** Its threaded build cannot run the engine (see the spike below).
- **In the physics worker** Jolt is copied by description, as Rapier is, and each body in the copy is made
  with the `BodyID` its original has, since Jolt's simulation depends on them. The copy steps exactly as
  the main thread would: every position, velocity and rotation of the golden scene is identical
  (`tests/joltWorker.test.ts`). In a 2 km landscape scene the worker steps in about 0.5 ms, and a step comes back in
  under a millisecond.
- **Published size.** A Jolt application ships about 3.6 MB more. Jolt is a chunk of the published player of its
  own, which the page and the physics worker share, and Publish copies it only into a Jolt application.

## Rapier: what the spike found

Measured on `@dimforge/rapier3d-compat` 0.21.0, the package the engine uses: its WASM is embedded in the
JavaScript (base64), which a published application loads as one chunk with no file of its own to fetch. The
bundle is about 4.3 MB.

- **Sleep.** With automatic sleep off (`setCanSleep(false)`), a body put to sleep by hand stays asleep,
  `setLinvel(v, false)` does not wake it, and a body that hits it does. That is the engine's freeze. But a
  pair ALREADY in contact when one side is put to sleep is no longer solved, and nothing wakes it: a crate
  resting on one put to sleep sinks through it. So each step first wakes a body put to sleep by hand that an
  awake dynamic body touches (`RapierWorld._wakeTouched`), as cannon and Jolt behave, and the engine puts a
  resting body to sleep only together with everything it touches (`PhysicsSystem._updateActivation`).
- **Queries see the last step.** Ray and shape queries run against a tree Rapier refits inside `step`. A
  body added, moved or turned since is invisible to them. Two zero-length steps refit it and change no
  position or velocity bit. The backend runs them before a query when something changed.
- **Events.** Collision events are per collider, so the backend counts collider pairs per body pair (begin
  on the first, end on the last). A begin raised in a zero-length step is not raised again by the next real
  step, so those events are kept. A sensor on a fixed body sees a kinematic one only with
  `KINEMATIC_FIXED` among its active collision types.
- **Contacts.** `contactPairsWith(collider)` lists a collider's pairs, and `contactPair(a, b)` gives the
  manifold. Its normal points from the pair's first collider to its second, and `flipped` says the pair was
  asked the other way round.
- **Heightfield.** The heights are column-major: `heights[col * (nrows + 1) + row]`, where rows run along +Z
  and columns along +X. It is centred on the collider and scaled to its full size. The layer's field starts
  at its corner and runs along +X and −Z, so the backend transposes it, flips Z, and offsets the collider by
  half its size.
- **Forces persist** until `resetForces`, so the backend resets them after every step: a force lasts one
  substep, as on cannon.
- **Damping** is `v *= 1 / (1 + c·dt)`. cannon's `(1 − d)^dt` becomes `c = −ln(1 − d)`.
- **Determinism.** Two worlds built the same way step bit for bit alike, and `takeSnapshot` round-trips.
- **Precision.** Single (f32): conformance tolerances follow `capabilities.precision`.
- **Collision groups** are 16 + 16 bits (membership << 16 | filter). The engine's layers stop at `1 << 10`.
  A ray with groups `0xFFFFFFFF` skips a collider whose filter is 0, as a cannon ray skips a body whose mask
  is 0.
- **Joints.** Fixed, spherical, revolute, and a spherical joint with per-axis angular limits for the cone
  (swing on Y and Z, twist on X: a box rather than a cone, so `coneLimit: 'approximate'`). No `maxForce`.
- **Timings** read 0 unless `profilerEnabled` is set.

## Jolt: what the spike found

Measured on `jolt-physics` 1.1.1 (JoltPhysics.js, the WASM build of Jolt Physics), loaded only by
`pal/jolt/load.ts`.

- **The build.** The package's default, `wasm-compat`, is single-threaded with its WASM embedded (base64,
  about 3.2 MB), so it runs in a published application. The threaded build needs a cross-origin isolated page, and
  it also calls a contact listener written in JavaScript from its job threads, where that JavaScript does not
  exist: a step with job threads and a listener aborts. The backend needs a listener (sensor and contact
  events, contacts, per-contact response and friction), so Jolt runs single-threaded. Threads would need a
  JoltPhysics.js build with a contact recorder written in C++.
- **Memory is fixed.** The WASM heap is 128 MB in both builds and cannot grow: an allocation past it aborts.
  A world costs about 11 MB before its first body (10 MB of it the step's scratch allocator), about 20 MB at
  the sizes the engine asks for. Destroying the world (`JoltInterface`) returns all of it. The backend frees
  its world when it is cleared or disposed, and one dropped without either is freed when it is collected.
- **Lifetimes.** Everything made with `new Jolt.X` is freed with `Jolt.destroy`. Shapes are reference
  counted: one made from settings must be `AddRef`ed before the settings are destroyed and `Release`d once
  a body holds it, or it is freed under the body. Static methods (`sGetObjectLayer`, `sGetFreeMemory`) are
  reached through the class's prototype.
- **Sleep.** With sleeping off (`mAllowSleeping = false`), a body deactivated by hand stays asleep, a
  velocity written through `Body` leaves it asleep, and a body that hits it wakes it: the engine's freeze.
- **Sensors** report through the same callbacks as contacts. A static sensor sees a kinematic body only
  while that body is active; `mCollideKinematicVsNonDynamic` lets a sensor see static and sleeping bodies.
  Kinematic bodies are added active and never sleep, so a hurtbox teleported every frame keeps detecting.
  A body that goes to sleep inside a sensor leaves it, as on cannon. A removed body is reported gone in the
  next step, by its `BodyID`; the backend keys bodies by index and sequence number, so an index reused by a
  new body is never mistaken for the old one.
- **Contacts.** Callbacks come per sub-shape pair, so the backend counts them per body pair, as on Rapier.
  The manifold's normal points from the first body to the second. A callback costs about 1.4 µs: 500
  resting spheres step in 7.6 ms without a listener and 9.3 ms with one (1,261 callbacks a step).
- **Heightfield.** Square, with the sample count rounded up to a multiple of its block size (2); the extra
  samples are holes (`cNoCollisionValue`). Heights are compressed to 8 bits per sample within each block:
  about 1.6 mm off on a sloped field.
- **Rest.** Bodies rest at their exact height; no penetration shows.
- **Rays.** By default a convex shape is solid (a ray from inside hits at 0) and back faces are ignored.
  With `mTreatConvexAsSolid` off and back faces on, a ray meets each body's entry and exit faces, as on
  cannon, and one from inside meets the way out.
- **Damping** is `v *= 1 − c·dt`. cannon's `(1 − d)^dt` becomes `c = −ln(1 − d)`, as on Rapier.
- **Angular velocity** is clamped to `mMaxAngularVelocity`, about 47 rad/s by default; the backend raises it.
  Locking every degree of freedom is allowed: the body stays put.
- **Determinism.** Two worlds built the same way step bit for bit alike, but the simulation depends on the
  bodies' `BodyID`s: the same bodies under other IDs end up half a metre apart within two seconds.
  `CreateBodyWithID` with the original's IDs makes a copy step exactly alike, whatever its own history,
  which is how the physics worker's copy is built.
- **Collision layers.** `ObjectLayerPairFilterMask` packs a 16-bit group and a 16-bit mask into each body's
  object layer and collides two bodies by cannon's rule. Everything shares one broadphase layer.
