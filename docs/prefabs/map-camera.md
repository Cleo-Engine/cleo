# Map Camera

A camera that looks down on the ground like a map: for sites, floor plans, cities and fields. Drag it into a scene
from the **Cameras** category of the [Prefabs](../studio/prefabs.md) tab and press Play. It builds on the
[Viewer Core](viewer-core.md) kit.

```
Map Camera          Camera Rig, script Map Camera
└── Camera
```

## Controls

| Input | Does |
|---|---|
| Drag (left button, one finger) | Slides the ground: the point grabbed stays under the pointer. |
| Right- or middle-drag, two fingers | Sideways turns the map, up and down tilts it. |
| Wheel, pinch | Comes down toward what is under the pointer, or goes up. |
| W A S D, left stick | Slides the map the way the view faces. |
| Right stick | Turns and tilts. |
| Double click, double tap | Turns to the point under the pointer. |
| F | Fits everything drawn in the view. |
| Home, H | Flies back to where it started. |

The ground a drag holds is the surface under the pointer when the drag begins (a collider, terrain, a model), or the
height of the point the map turns about when there is none.

## Attributes

Beside the [Viewer Camera](viewer-core.md#the-cameras)'s own:

| Attribute | What it does |
|---|---|
| **Min tilt**, **Max tilt** | The flattest and steepest it tilts, in degrees down from the horizon; 90 looks straight down. |
| **Start tilt** | The tilt it starts at. |
| **Turn speed** | Degrees it turns and tilts for each pixel dragged. |
| **Zoom speed** | How fast the wheel and a pinch zoom. |
| **Key pan speed** | How fast the move keys slide the map, at 10 m away (it scales with the distance). |

**Max distance** is how high it may go.
