# Fly Camera

A camera that flies where it looks: for what is too big to turn about, such as a site, a scan or a whole level. Drag
it into a scene from the **Cameras** category of the [Prefabs](../studio/prefabs.md) tab and press Play. It builds
on the [Viewer Core](viewer-core.md) kit.

```
Fly Camera          Camera Rig (no arm: its eye is the rig), script Fly Camera
└── Camera
```

## Controls

| Input | Does |
|---|---|
| Drag (either button, one finger), right stick | Looks round. |
| W A S D, left stick | Flies forward, back and sideways, where it looks. |
| E, Q | Rises and sinks. |
| Wheel | Flies forward or back a step. While dragging: faster or slower. |
| Pinch | Flies forward or back. |
| Double click, double tap | Turns to the point under the pointer. |
| F | Fits everything drawn in the view. |
| Home, H | Flies back to where it started. |
| Shift, held | Faster. |

## Attributes

Beside the [Viewer Camera](viewer-core.md#the-cameras)'s own:

| Attribute | What it does |
|---|---|
| **Fly speed** | Metres a second. The wheel changes it while you drag. |
| **Min fly speed**, **Max fly speed** | The slowest and fastest the wheel takes it. |
| **Look speed** | Degrees it turns for each pixel dragged. |
| **Wheel step** | Metres one step of the wheel flies it, when not dragging. |

A flight (home, a fit, a viewpoint) ends with the eye where the flight put the camera, so flying on from there is
seamless.
