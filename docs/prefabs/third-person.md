# Third Person

Explore a level in third person: an animated mannequin that walks, jogs, sprints, jumps and crouches, with a camera
that orbits it and pulls in at walls. Drag **Third Person** from the [Prefabs](../studio/prefabs.md) tab onto the
floor of a level that has colliders, and press **Play**.

It builds on [Gameplay Core](gameplay-core.md), which comes with it. Its files are in `/Prefabs/Third Person`.

The mannequin and its animations are Quaternius's, from the Universal Animation Library, under CC0: free for any
use, no credit required. A published game credits them anyway (see [Credits](../studio/publishing.md#credits)).

## Controls

| Action | Keyboard and mouse | Gamepad | What it does |
|---|---|---|---|
| **Move** | W A S D | Left stick | Walk or jog, relative to the camera |
| **Look** | Mouse (click the view first) | Right stick | Orbit the camera |
| **Sprint** | Shift | Left stick press | Sprint while held |
| **Jump** | Space | A | Jump |
| **Crouch** | C | B | Crouch while held |
| **Interact** | E | X | Use what the HUD names |
| **Zoom** | Mouse wheel | | Bring the camera in or out |

## The player

```
TP Player              Collider: a capsule 1.8 m tall, in the player group
└── Character          Character: faces the way it moves
    ├── Mannequin      the model, with its animator: idle, walk, jog, sprint, jump, fall, land, crouch
    ├── Camera Rig     Camera Rig, Third-Person style, with collision
    │   └── Camera
    ├── Interactor     Interactor (Gameplay Core), nearest mode
    ├── HUD            the Interact Prompt
    └── Controller     Controller, Source Player, controlling the Character
```

The animator picks its clips from what the Character does: its speed, whether it is on the ground, whether it is
crouched. Open the Mannequin's animator to see or change them. Its speeds are the Character's: change **Walk Speed**
and **Run Speed** there, and the animator's blend space follows.

## Your own character

The mannequin is a stand-in. To play as your own character:

1. Import your model (it needs a humanoid skeleton) into the project.
2. Open TP Player, select **Mannequin**, and replace its model with yours. The animator retargets the clips to your
   skeleton (see [Retargeting](../studio/animation.md)).
3. Adjust the Collider's height to your character.

As with any prefab, a **variant** of TP Player in your own folder keeps your changes through updates.

## See also

- [Gameplay Core](gameplay-core.md), [Third Person Shooter](third-person-shooter.md)
- [Animation](../studio/animation.md), [Characters and controllers](../scripting/characters-and-controllers.md)
