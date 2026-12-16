# Walkthrough

Walk through a building or a site at eye height, as a visitor: with gravity, against the walls, up the stairs. Drag it
into a scene from the **Cameras** category of the [Prefabs](../studio/prefabs.md) tab: it becomes a
[Start Point](../scripting/characters-and-controllers.md#spawning-the-player), and the visitor starts there. It
builds on the [Viewer Core](viewer-core.md) kit, and needs floors with colliders (see [Physics](../studio/physics.md)).

```
Walkthrough Visitor   Collider (capsule)
└── Character
    ├── View          Camera Rig at eye height, script Walk View
    │   └── Camera
    └── Controller    script Walkthrough
```

## Controls

| Input | Does |
|---|---|
| **Move** (W A S D, left stick) | Walks. |
| **Look**: a drag, the right stick | Looks round. The mouse stays free: a click never captures it. |
| **Sprint** (Shift), **Jump** (Space) | Runs, jumps. |
| A click or a tap on the floor | Walks there by itself, round what is in the way when the scene has a [navigation mesh](../studio/ai-agents.md#navigation-meshes). A move key or a drag takes the walk back. |
| **View Home** (Home, H) | Back where it started. |

## With the other viewer cameras

The visitor's View takes part with the viewer cameras: a [viewpoints bar](viewpoints.md) gives it a button (**Walk**),
and the view switches to it there. While the view is looked through another camera, the visitor stands still, and its
keys are that camera's. **Live on start** on the View starts the scene looking through it.

A viewpoint pressed while walking flies the first other viewer camera there, which the view switches to.

## Attributes

| On | Attribute | What it does |
|---|---|---|
| View | **Label** | The name its button shows. |
| View | **Live on start** | The view starts looking through the visitor. |
| Controller | **Walk on click** | A click or a tap on the floor walks there. |
| Controller | **Floor slope** | How steep a surface may be and still be floor to walk to, in degrees. |
| Controller | **Arrive within** | How close to the point a walk ends, in metres. |

The walking itself is the Character's (its speeds, its step height, its slope limit) and the Controller's: see
[Characters and controllers](../scripting/characters-and-controllers.md).
