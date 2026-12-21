# Third Person

Explore a level in third person: an animated mannequin that walks, jogs, sprints, jumps and crouches, with a camera
that orbits it and pulls in at walls. Drag **Third Person** from the [Prefabs](../studio/prefabs.md) tab onto the
floor of a level that has colliders. A Start Point appears where you dropped it; press **Play** and click the view
to take the mouse.

It builds on [Gameplay Core](gameplay-core.md), which comes with it. Its files are in `/Prefabs/Third Person`.

The mannequin and most of its clips are under CC0: free for any use, no credit required. Its idle, walking and
jogging clips are motion capture under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): free for any use,
commercial too, as long as the people who recorded it are credited. A published application does that for you: it lists
both in its credits (see [Credits](../studio/publishing.md#credits)), and the prefab's details name them before you
install it.

## Controls

| Action | Keyboard and mouse | Gamepad | What it does |
|---|---|---|---|
| **Move** | W A S D | Left stick | Jog, relative to the camera. A light push on the stick walks. |
| **Look** | Mouse (click the view first) | Right stick | Orbit the camera |
| **Sprint** | Shift | Left stick press | Sprint while held |
| **Jump** | Space | A | Jump |
| **Crouch** | C | B | Crouch while held: slower, and under low things |
| **Interact** | E | X | Use what the HUD names |

Crouch and Interact are added to the project's input map when the prefab is installed. An action your project
already has keeps your bindings.

## The player

```
TP Player              Collider: a capsule 1.8 m tall, in the player group
└── Character          Character: jogs at 2.2 m/s, sprints at 7, faces the way it moves
    ├── Mannequin      the model, running the Mannequin Animator
    ├── Camera Rig     Camera Rig, Third-Person style: orbits, pulls in at walls
    │   └── Camera
    ├── Interactor     Interactor (Gameplay Core), nearest mode
    ├── HUD            the Interact Prompt
    └── Controller     Controller, Source Player, moving the Character relative to the Camera Rig
```

How fast it goes, jumps and turns is on the **Character**; the camera's distance, angles and collision are on the
**Camera Rig**; which actions drive it are on the **Controller**. See
[Characters and controllers](../scripting/characters-and-controllers.md). Third Person has no script of its own.

## The animator

**Mannequin Animator** (`/Prefabs/Third Person/Mannequin`) picks the mannequin's clip from what the Character does,
through parameters bound to it, so no script feeds it:

| Parameter | Bound to |
|---|---|
| `speed` | the body's measured `planarSpeed` |
| `grounded`, `airTime` | the body's `isGrounded` and `airTime` |
| `crouched`, `jumping` | the Character's `crouched` and `isJumping` |

Its states are **Idle**, **Walk**, **Jog** and **Sprint** (by speed: walk below 1.3 m/s, sprint above 4),
**Crouch Idle** and **Crouch Walk**, and **Jump**, **Fall** and **Land**. Each moving state plays its clip at the
Character's speed over the speed the clip was animated at, so the feet keep to the ground whatever **Walk Speed** and
**Run Speed** you give the Character. Open it with a double-click to see or change the graph (see
[The Animator](../studio/animation.md#the-animator)).

Idle, Walk and Jog play motion capture, in `/Prefabs/Third Person/Motion Capture` with **Capture Skeleton**, the
skeleton it was recorded on, which they are retargeted from. Beside them are the same walk and jog backward and to
either side, which [Third Person Shooter](third-person-shooter.md) blends while aiming. The mannequin also carries
the pistol, hit and death clips that Third Person Shooter uses.

The performer stood with relaxed, rounded shoulders, which on the mannequin's longer collarbones read as a hunch.
The mannequin's skeleton straightens every clip from Capture Skeleton with **Capture Posture**, a pose beside the
clips that draws the collarbones back and down and lifts the chest and the head (its **Retargeting** section,
**Posture**: see [The Skeleton part](../studio/animation.md#the-skeleton-part)). Clips you add from the same
capture get it too; set the posture to **None** to see them as recorded.

## Feet on the ground

The mannequin's skeleton has [foot placement](../studio/animation.md#foot-placement) with foot locking on: its feet
stand on the ground under them, on slopes and steps too, and a planted foot holds its spot while the body moves or
turns over it instead of sliding. The moving capture clips say when each foot is planted, with
[foot-lock windows](../studio/animation.md#foot-lock-windows). A character of your own gets foot placement once its
skeleton has it: open the skeleton's **Foot Placement** tab and fill it from the bone names.

## Interacting

The HUD names the nearest usable thing in front of the mannequin: "E  Read". To make something usable, give it a
script that extends Gameplay Core's `Interactable` (see [Interacting](gameplay-core.md#interacting)). The details
pane offers Gameplay Core's **Note** to drag in: a sign with a line of text, to start from.

## Your own character

The mannequin is a stand-in. To play as your own character:

1. Import your model into the project. It needs a humanoid skeleton.
2. Open TP Player, select **Mannequin**, and put your model in its place, on the Character.
3. On its Skeleton section, set **Animator** to **Mannequin Animator**. The clips are retargeted to your skeleton
   (see [Retargeting](../studio/animation.md)).
4. Adjust the Collider's capsule to your character's height.

As with any prefab, a **variant** of TP Player in your own folder keeps your changes through updates.

## See also

- [Gameplay Core](gameplay-core.md), [Third Person Shooter](third-person-shooter.md)
- [Animation](../studio/animation.md), [Characters and controllers](../scripting/characters-and-controllers.md)
