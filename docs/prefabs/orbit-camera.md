# Orbit Camera

A camera that turns about a point: what a product, a building, a machine or a scan is shown with. Drag it into a
scene from the **Cameras** category of the [Prefabs](../studio/prefabs.md) tab and press Play: it fits everything
drawn in the view, and you turn round it. It builds on the [Viewer Core](viewer-core.md) kit.

```
Orbit Camera        Camera Rig, script Orbit Camera
└── Camera
```

## Controls

| Input | Does |
|---|---|
| Drag (left button, one finger) | Turns round the point. |
| Right- or middle-drag, two fingers | Slides the point across the view. |
| Wheel, pinch | Comes closer or goes back, toward what is under the pointer. |
| W A S D, left stick | Slides the point along the ground. |
| Right stick | Turns round the point. |
| Double click, double tap | Turns to the point under the pointer, and turns about it from then on. |
| F | Fits everything drawn in the view. |
| Home, H | Flies back to where it started. |
| Shift, held | Everything faster. |

## Attributes

Beside the [Viewer Camera](viewer-core.md#the-cameras)'s own (start view, distance limits, smoothing, flights):

| Attribute | What it does |
|---|---|
| **Turn speed** | Degrees it turns for each pixel dragged. |
| **Zoom speed** | How fast the wheel and a pinch zoom. |
| **Pan speed** | How fast a drag slides it; 1 keeps what is dragged under the pointer. |
| **Can pan** | Off: it only turns about one point, as round a product on a turntable. |
| **Idle turn speed**, **Idle turn after** | Turning by itself, in degrees a second, once left alone that many seconds. 0: never. |

The rig's own **Pitch min** and **Pitch max** limit how far it looks down and up: a product shown from above only
wants a pitch min of 0.

## Making it yours

- **A product viewer:** a variant with **Can pan** off, **Pitch min** 0, **Min distance** and **Max distance** close
  round the product, and an idle turn of 10 degrees a second after 4 seconds.
- **Starting where you placed it:** set **Start view** to `placed`, and place and turn the rig in Studio.
- **With other cameras:** a [viewpoints bar](viewpoints.md) gives every viewer camera in the scene a button. Leave
  **Live on start** on for the one the view starts with.
