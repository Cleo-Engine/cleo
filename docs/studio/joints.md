# Joints

A joint holds two bodies together, or holds one body to the world: a door on its hinges, a drawer on its rails,
a lamp on a chain, a trailer's tow bar, a wheel on its axle. A **Joint** node does it. Put it under a
[Collider](physics.md#collider) with mass, the body it moves (**A**), and point **Connected to** at another
Collider, the body it is held to (**B**). Leave **Connected to** empty to hold the body to the world, where the
joint is when the scene starts.

Where the Joint node is, is where the joint is. Its **+X** is the joint's main axis: the line a hinge turns about,
a slider slides along, a wheel spins about, a cone twists about. Its **+Y** is its second axis: where a hinge reads
0°, and the line a wheel's suspension slides along and its steering turns about. Turn the node to aim them: a door's
hinge is the node turned so its X points up. With the colliders overlay on, the viewport draws a Joint's axes, its
limits and a line to what it is connected to.

1. **Add ▸ [Simulation](scene-authoring.md#simulation) ▸ Joint** with the Collider selected. The joint is put under
   it, as a Hinge to the world.
2. **Move and turn the Joint** to where the bodies meet, its X along the axis they turn or slide on.
3. **Choose its Type**, and **Connected to** if it holds another body.
4. **Set its limits, motor, friction and breaking load** in its sections. Press Play.

The joint is measured from where its bodies stand when it is first made. Its limits and angles stay where they were
then for the rest of the run, after a body is turned off and back on, or the joint is edited in Play.

Joints work the same on every physics backend: Cannon, Rapier and Jolt, and in the physics worker. The scripting
side is in [Motion and physics](../scripting/motion-and-physics.md#joints).

## Joint

The Joint node joins the body of the Collider it is under to another Collider's body, or to the world.

| Setting | Meaning |
|---|---|
| **Type** | What it lets the bodies do (see the types below). Changing it keeps the other settings. |
| **Connected to** | The body it holds A to: pick a Collider, or a node in one, or drop one from the scene tree. Empty: the world. |
| **Collide connected** | The two bodies collide with each other too. Off (the default): they pass through each other where they meet, as a hinge's two halves do. |
| **Enabled** | The joint holds its bodies. Off: it lets go until turned on again. Live in Play. |
| **Channel** | The event channel its events fire on. Empty: `joint`. |

| Type | What it does |
|---|---|
| **Fixed** | Glues the two bodies together where they are. Something to break off: give it a **Break force**. |
| **Hinge** | Turns about X, nothing else: a door, a lever, a wheel on a cart. **Limited** keeps it within an angle range. |
| **Slider** | Slides along X, nothing else: a drawer, a piston, a lift. **Limited** keeps it within a range. |
| **Ball** | Turns every way about one point: a chain's links, a ball-and-socket. |
| **Cone-Twist** | Turns within a cone about X and twists a little: a shoulder, a hanging sign. |
| **Distance** | Keeps a point of A between a min and max length from a point of B: a rope (0 to its length), a rod (both the same), a spring (with a **Spring**). |
| **Wheel** | Spins about X freely, slides along Y on a sprung suspension, and is steered about Y: a wheel on its own body. |
| **6-DOF** | Each of the six axes locked, free or limited: anything the other types are not. |

### Limits

How far the joint may turn or slide. Past a limit it stops hard, or springs back with a **Spring**.

| Setting | Meaning |
|---|---|
| **Limited** | Hinge and Slider: held within their range. Off: they turn or slide freely. |
| **Min angle** / **Max angle** | Hinge: the range it may turn, in degrees from where it was made. |
| **Min position** / **Max position** | Slider: the range it may slide along X, in metres from where it was made. |
| **Swing limit** | Cone-Twist: the half-angle of the cone X stays in, in degrees. |
| **Twist limit** | Cone-Twist: how far it may twist about X either way, in degrees. |
| **Min length** / **Max length** | Distance: the range of the length between its two ends, in metres. A rope is 0 to its length. |
| **Other end** | Distance: the far end, in the Joint node's frame: on B, or in the world. The node itself is the near end, on A. |
| **X** / **Y** / **Z** | 6-DOF: sliding along each axis is **Locked**, **Free** or **Limited**. |
| **Twist** / **Swing Y** / **Swing Z** | 6-DOF: turning about X (the twist), and swinging about Y and Z, is **Locked**, **Free** or **Limited**. A swing limited on both Y and Z is a cone. |
| **X range** / **Y range** / **Z range** | 6-DOF: a limited sliding axis's range, metres. |
| **Twist range** / **Swing Y range** / **Swing Z range** | 6-DOF: a limited turning axis's range, degrees. |

### Spring

Soft limits: a body past a sliding limit is pulled back like on a spring, rather than stopped dead. A Distance
joint with a spring is a bungee or a spring.

| Setting | Meaning |
|---|---|
| **Spring** | How stiff, in Hz: how many times a second it would bounce. 0: the limits are hard. |
| **Spring damping** | How fast the bounce dies: 1 settles without overshooting, less bounces, more is slow. |

### Suspension

A Wheel joint's suspension: the wheel slides along Y on a spring toward where it was placed.

| Setting | Meaning |
|---|---|
| **Travel** | How far it may move up and down from where it was placed, in metres. |
| **Frequency** | How stiff the spring is, in Hz, for the mass it carries. A car's is about 1.5. |
| **Damping** | How fast the bounce dies: 0.5 is a road car's. |
| **Sprung mass** | The kg its spring carries. 0: its share of the body it is connected to (that body's mass over its Wheel joints). |

### Steering

A Wheel joint's steering: the wheel turned about Y, held there.

| Setting | Meaning |
|---|---|
| **Steer angle** | Degrees it is turned about Y. Live in Play: a script steers with `setSteer(degrees)`. |

### Motor

A motor on the joint's main axis: a Hinge's or Wheel's turning, a Slider's sliding, or a 6-DOF's **Motor axis**.

| Setting | Meaning |
|---|---|
| **Motor** | **Off**; **Speed**: turns or slides at the **Target** speed (a wheel driving, a conveyor, a brake at 0); **Position**: turns or slides to the **Target** and holds it there, on a spring (a servo, a self-closing door). |
| **Motor axis** | 6-DOF: the axis the motor and friction act on. |
| **Target** | Degrees per second or degrees (turning), metres per second or metres (sliding). Live in Play: a script sets it with `setMotorTarget()`. |
| **Max force** | The most the motor pushes with: N·m turning, N sliding. What a heavy load overpowers. |
| **Motor frequency** | Position: how stiffly it pulls to the target, in Hz, for what it turns. |
| **Motor damping** | Position: 1 reaches the target without overshooting. |

### Friction

Resistance to motion while the motor is off: a stiff hinge, a drawer that stays where it is pushed.

| Setting | Meaning |
|---|---|
| **Friction** | N·m (turning) or N (sliding) it takes to move the main axis. A Ball's or Cone-Twist's resists turning every way. |

### Break

A joint can break: once the force or torque holding it passes its limit it lets go for good, and fires **Break**.

| Setting | Meaning |
|---|---|
| **Break force** | N: it breaks once the force holding it together passes this. 0: never. A 10 kg weight hangs on about 100 N. |
| **Break torque** | N·m: as Break force, for the twisting load. 0: never. |

### Live

While Play runs: the joint's angle or position, its speed, the force and torque holding it, and whether it broke.

## Events

A Joint fires **Break** on its channel (`joint` unless its **Channel** names another) the frame it breaks: at the
node, so an `@eventListener('joint:Break')` on it or above it hears it, then to the channel's listeners
(`@onEvent('joint:Break')`). The event carries `{ node, force, torque }`.

## Backends

Every joint runs on every backend, and in the physics worker. Where they differ:

| | Cannon | Rapier | Jolt |
|---|---|---|---|
| **How** | Built from the solver's own rows | Rapier's generic joints | Jolt's six-axis and distance constraints |
| **Cone limits** | An ellipse | Each swing on its own (a box), the twist looser at its corners | An ellipse |
| **Breaking load** | The solver's own | Estimated from how the bodies moved and what else pushed them: close for a joint between few bodies, rougher in a crowd | The solver's own |

## See also

- [Physics](physics.md) · [Vehicles](vehicles.md) (a vehicle's wheels can be bodies on Wheel joints)
- [Motion and physics](../scripting/motion-and-physics.md#joints) · [Physics backends](../reference/physics-backends.md#general-joints)
