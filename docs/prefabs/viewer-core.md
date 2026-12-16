# Viewer Core

A kit: what the viewer cameras and tools share. Installing any of them brings it, and it installs on its own too,
from the **Kits** category of the [Prefabs](../studio/prefabs.md) tab. Everything is in `/Prefabs/Viewer Core`.

| | |
|---|---|
| **Viewer Camera** | The base class of every viewer camera: a [Camera Rig](../reference/node-types.md#camerarignode--camerarig) that turns about a point, eases its moves, flies, fits and goes home. |
| **Viewpoint** | A saved view: a camera placed where the view should be. A viewpoints bar lists them, a hotspot can use one. |
| **Viewer Events** | What the cameras and tools say to each other, on the `viewer` channel. |
| **Pointer Gesture** | The mouse as a viewer reads it: a click, a drag, a double click, and what was pressed over UI. |
| **Framing** | The box round what nodes draw, and how far a camera stands to see it whole. |

## The cameras

A viewer camera is a Camera Rig with a script extending `ViewerCameraNode`, its Camera under it. The rig turns about
its pivot, looking at it from a yaw, a pitch and a distance (its arm). Each kind moves those its own way: the
[Orbit Camera](orbit-camera.md), the [Fly Camera](fly-camera.md) and the [Map Camera](map-camera.md). What they all
do:

| Input | Does |
|---|---|
| **View Fit** (F) | Fits everything drawn in the view. |
| **View Home** (Home, H) | Flies back to where it started. |
| Double click, **View Focus** (double tap) | Turns to the point under the pointer, and turns about it from then on. |
| **View Faster** (Shift), held | Everything moves faster. |

| Attribute | What it does |
|---|---|
| **Start view** | `fit`: it starts fitting everything drawn. `placed`: it keeps the pose it was placed with. |
| **Live on start** | The view is looked through it when the scene starts. With several viewer cameras, leave it on for one. |
| **Label** | The name its button shows in a [viewpoints bar](viewpoints.md). |
| **Min distance**, **Max distance** | How close to its pivot it comes, and how far it goes. |
| **Smoothing** | Seconds a move takes to settle: a little glides on, 0 stops dead. |
| **Flight seconds** | How long Home, a fit and a viewpoint flight take. |
| **Fit padding** | Room a fit leaves round what it fits. |
| **Faster multiplier** | How much faster View Faster makes it. |
| **Zoom to cursor** | The wheel closes in on what is under the pointer, rather than on the middle of the view. |

Only the camera the view is looked through reads input, and nothing pressed over UI moves it: dragging a slider never
turns the view. A camera keeps the mouse free (no pointer capture), as a viewer does.

## Talking to the cameras

A tool, or a script of the application, asks the camera the view is looked through with `ViewerEvents`:

```ts
// @/Showroom/Scripts/Showroom Buttons
import { Node } from 'cleo'
import { eventListener } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Viewer Core/Core/Scripts/Viewer Events'

/** The showroom's own buttons: home, and a close look at the engine. */
export default class ShowroomButtonsNode extends Node {
  @eventListener('ui:Pressed', { where: { name: 'Home' } }) home() { ViewerEvents.home() }
  @eventListener('ui:Pressed', { where: { name: 'Engine' } }) engine() {
    ViewerEvents.flyTo([2.4, 1.6, -3], [0, 0.8, 0], 1.2)
  }
}
```

| Event | Asks |
|---|---|
| `viewer:Home` | Fly home. |
| `viewer:Fit` (nodes, seconds) | Fit those nodes, or everything drawn. |
| `viewer:Focus` (point) | Turn to a point. |
| `viewer:FlyTo` (eye, target, seconds) | Fly so the camera stands at `eye` looking at `target`. |
| `viewer:Use` (camera) | Look through another viewer camera. |
| `viewer:Projection` (`perspective`, `orthographic`, `toggle`) | Perspective or orthographic. |
| `viewer:Tool` (name) | Which tool takes clicks in the view: `measure`, or empty for the default (the [Inspector](inspector.md)). |

And they tell: `viewer:CameraChanged` (the camera now looked through), `viewer:ProjectionChanged`.

## A camera of your own

Extend `ViewerCameraNode` and override `steer`, which reads the frame's input and moves `viewGoal` (pivot, yaw,
pitch, distance); the base eases the rig toward it, and keeps fit, home, focus, flights and the events:

```ts
// @/Exhibit/Scripts/Turntable Camera
import { Input } from 'cleo'
import { attribute } from 'cleo/decorators'
import ViewerCameraNode from '@/Prefabs/Viewer Core/Cameras/Scripts/Viewer Camera'

/** Left and right only, round a product on a turntable: drag sideways to turn, the wheel to come closer. */
export default class TurntableCameraNode extends ViewerCameraNode {
  @attribute degreesPerPixel = 0.3
  viewerKind = 'orbit'

  protected steer(_delta: number, faster: number): boolean {
    const drag = Input.vector('View Drag')
    const wheel = Input.mouse.overUI ? 0 : Input.value('View Zoom')
    if (drag[0]) this.viewGoal.yaw -= drag[0] * this.degreesPerPixel
    if (wheel) this.zoomBy(Math.exp(wheel * 0.0015 * faster))
    return !!(drag[0] || wheel)
  }
}
```

## Input actions

The install adds a **Viewer** map with these actions (an action the project already has keeps its own bindings):

| Action | Bindings |
|---|---|
| View Drag | A left-button drag, a one-finger drag |
| View Drag Alt | A right- or middle-button drag, a two-finger drag |
| View Zoom | The wheel |
| View Pinch | A pinch |
| View Look | The right stick |
| View Move | W A S D, the left stick |
| View Lift | E up, Q down |
| View Faster | Shift |
| View Fit | F |
| View Home | Home, H |
| View Focus | A double tap |
| View Select | A tap |
| View Measure | M |

The cameras and tools tell a click from a drag themselves (Pointer Gesture): a press that comes up where it went down
is a click, one that travels is a drag, and two clicks close together are a double click.
