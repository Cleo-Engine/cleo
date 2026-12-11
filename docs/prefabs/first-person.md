# First Person

Walk a level in first person: look with the mouse or the right stick, walk, sprint, jump, crouch, and use what
the level offers. Drag **First Person** from the [Prefabs](../studio/prefabs.md) tab onto the floor of a level
that has colliders. A Player Spawn appears where you dropped it; press **Play** and click the view to take the
mouse.

It builds on [Gameplay Core](gameplay-core.md), which comes with it. Its files are in `/Prefabs/First Person`.

## Controls

| Action | Keyboard and mouse | Gamepad | What it does |
|---|---|---|---|
| **Move** | W A S D | Left stick | Walk, relative to where you look |
| **Look** | Mouse (click the view first) | Right stick | Turn and look up and down |
| **Sprint** | Shift | Left stick press | Run while held |
| **Jump** | Space | A | Jump |
| **Crouch** | C | B | Crouch while held: slower, and under low things |
| **Interact** | E | X | Use what the HUD names |

Crouch and Interact are added to the project's input map when the prefab is installed. An action your project
already has keeps your bindings.

## The player

```
FP Player              Collider: a capsule 1.8 m tall, in the player group
└── Character          Character: walks, sprints, jumps and crouches (Character tuning)
    ├── Head           Camera Rig, First-Person style, at eye height; First Person View script
    │   └── Camera
    ├── Interactor     Interactor (Gameplay Core), aim mode
    ├── HUD            a dot in the middle of the view, and the Interact Prompt
    └── Controller     Controller, Source Player, controlling the Character
```

Almost all of it is the engine's own nodes. How fast it walks, runs, jumps and turns is on the **Character**;
how far it can look up and down and its field of view are on the **Head** camera rig; which actions drive it are
on the **Controller**. See [Characters and controllers](../scripting/characters-and-controllers.md).

The one script of its own is **First Person View**, on the Head:

| Attribute | What it does |
|---|---|
| **Eye Height** | How high the eyes are, standing, in metres. |
| **Crouch Eye Height** | How high, crouched. The view eases between the two. |
| **Bob** | How far the view bobs as you walk, in metres. 0 for none. |
| **Bob Rate** | How many bobs a metre walked. |
| **Landing Dip** | How far the view dips when you land from a fall. |

## Interacting

The HUD names what is in the middle of the view when it can be used: "E  Open". To make something usable, give it
a script that extends Gameplay Core's `Interactable` (see [Interacting](gameplay-core.md#interacting)). The **Note**
template, in the Gameplay Core kit, is one to start from: drag it into the scene and set its text.

## Making it your own

- **Tune it**: select the Player Spawn's template in the Assets explorer (`/Prefabs/First Person/FP Player`) and
  open it. Its Character, Camera Rig and Controller are yours to change.
- **Keep updates working**: rather than editing the prefab's files, make a **variant** of FP Player
  (right-click it ▸ Create Variant) in a folder of your own and point the Player Spawn at it. An update of the
  prefab then reaches your variant, and your changes stay.
- **Add to it**: a flashlight is a Spot light under the Head; a health bar is a [Health](gameplay-core.md#health)
  child and a UI bar. [First Person Shooter](first-person-shooter.md) is this player with weapons.

## See also

- [Gameplay Core](gameplay-core.md), [First Person Shooter](first-person-shooter.md)
- [Characters and controllers](../scripting/characters-and-controllers.md), [Input](../studio/input.md)
