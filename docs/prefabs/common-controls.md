# Common Controls

The cameras and tools a viewer is made of: an application for looking at something rather than playing it, such as
a product shown from every side, a building walked through, a site seen from above or a scan measured. Open the
**Tools** category of the [Prefabs](../studio/prefabs.md) tab, open **Common Controls**, and drag each control you
want from its **Contents** onto the viewport. They work together, and any one works alone. Everything installs under
`/Prefabs/Common Controls`.

| Control | What it is |
|---|---|
| [Orbit Camera](#orbit-camera) | Turns round a point: products, buildings, machines, scans. |
| [Fly Camera](#fly-camera) | Flies where it looks: sites, scans, whole levels. |
| [Map Camera](#map-camera) | Looks down on the ground like a map: sites, plans, cities. |
| [Walkthrough Visitor](#walkthrough) | Walks through at eye height, with gravity, against the walls. |
| [Viewpoints Bar](#viewpoints), [Viewpoint](#a-viewpoint) | Saved views, and a bar that flies to them and switches cameras. |
| [Inspector](#inspector) | Outlines and names what the pointer is on; a click selects it and shows its details. |
| [Measure Tool](#measure) | Click two surfaces to measure the distance between them. |
| [Hotspot](#hotspots), Hotspot Card | Numbered pins on the points that matter, each with a card and a view. |

Drop one camera, then the tools. With two cameras or more, the viewpoints bar switches between them. What each kind
of viewer usually puts together:

| Viewer | Camera | Tools |
|---|---|---|
| A product, a configurator | Orbit Camera, turning by itself when left alone, panning off | Hotspots, Viewpoints for its best views |
| A building, a machine, a model to inspect | Orbit Camera, with a Walkthrough to go inside | Inspector, Measure, Viewpoints |
| An interior to walk through | Walkthrough, with an Orbit Camera for an overview | Viewpoints as a tour, Hotspots |
| A site, a plan, a city | Map Camera | Inspector, Viewpoints |
| A large scan or level | Fly Camera | Measure, Viewpoints |

## The cameras

A viewer camera is a [Camera Rig](../reference/node-types.md#camerarignode--camerarig) with a script extending
`ViewerCameraNode`, its Camera under it. The rig turns about its pivot, looking at it from a yaw, a pitch and a
distance (its arm). Each kind moves those its own way. What they all do:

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
| **Label** | The name its button shows in a [viewpoints bar](#viewpoints). |
| **Min distance**, **Max distance** | How close to its pivot it comes, and how far it goes. |
| **Smoothing** | Seconds a move takes to settle: a little glides on, 0 stops dead. |
| **Flight seconds** | How long Home, a fit and a viewpoint flight take. |
| **Fit padding** | Room a fit leaves round what it fits. |
| **Faster multiplier** | How much faster View Faster makes it. |
| **Zoom to cursor** | The wheel closes in on what is under the pointer, rather than on the middle of the view. |
| **Capture drag** | A drag in the view takes the mouse while it lasts (pointer lock): the cursor hides, the drag goes on past the window's edge, and the cursor comes back where the drag began. Off, the cursor moves with the drag and stops at the edge. |

Only the camera the view is looked through reads input, and nothing pressed over UI moves it: dragging a slider never
turns the view. A click never captures the mouse, as in a viewer, but a drag in the view holds it until the button
comes up (**Capture drag**), so a long turn never runs into the edge of the screen. The tools keep the mouse free with
`keepMouseFree()` (Viewer Events), which leaves it to a camera holding it for a drag: a tool of your own that wants
clicks calls it every frame. A browser refuses the lock for a moment after it was let go, so a drag right after another
may go uncaptured; it still turns the view. The cameras tell a click from a drag themselves: a press that comes up where it went down is a click, one that travels is a drag, and two clicks close
together are a double click.

What a camera looks at stays inside its Camera's clip range: a fit from far out widens the far plane, and a close
look at something small brings the near plane in. A camera that starts by fitting fits again while what the scene
draws grows or shrinks (a point cloud streaming in, a model still loading, a capture cropped as it arrives), until you
move it or a tool asks it for a view; each of those fits is also where Home goes.

A fit takes in everything drawn, as far as each node's crop box lets it: a cropped Point Cloud, Gaussian Splats or
Volume Scan node is as large as what its crop leaves. A Gaussian splat capture's background often reaches far round
it, so fitting a whole one frames it from outside: crop it (its **Crop** settings) to what it shows, or set **Start
view** to `placed` and place the camera. The [Scientific Visualization example](../studio/sciviz-example.md) crops each
capture to where its splats are dense as it arrives.

### Orbit Camera

```
Orbit Camera        Camera Rig, script Orbit Camera
└── Camera
```

| Input | Does |
|---|---|
| Drag (left button, one finger) | Turns round the point. |
| Right- or middle-drag, two fingers | Slides the point across the view. |
| Wheel, pinch | Comes closer or goes back, toward what is under the pointer. |
| W A S D, left stick | Slides the point along the ground. |
| Right stick | Turns round the point. |

| Attribute | What it does |
|---|---|
| **Turn speed** | Degrees it turns for each pixel dragged. |
| **Zoom speed** | How fast the wheel and a pinch zoom. |
| **Pan speed** | How fast a drag slides it; 1 keeps what is dragged under the pointer. |
| **Can pan** | Off: it only turns about one point, as round a product on a turntable. |
| **Idle turn speed**, **Idle turn after** | Turning by itself, in degrees a second, once left alone that many seconds. 0: never. |

The rig's own **Pitch min** and **Pitch max** limit how far it looks down and up: a product shown from above only
wants a pitch min of 0. A product viewer is a variant with **Can pan** off, **Pitch min** 0, **Min distance** and
**Max distance** close round the product, and an idle turn of 10 degrees a second after 4 seconds. To start where you
placed it, set **Start view** to `placed`, and place and turn the rig in Studio.

### Fly Camera

```
Fly Camera          Camera Rig (no arm: its eye is the rig), script Fly Camera
└── Camera
```

| Input | Does |
|---|---|
| Drag (either button, one finger), right stick | Looks round. |
| W A S D, left stick | Flies forward, back and sideways, where it looks. |
| E, Q | Rises and sinks. |
| Wheel | Flies forward or back a step. While dragging: faster or slower. |
| Pinch | Flies forward or back. |

| Attribute | What it does |
|---|---|
| **Fly speed** | Metres a second. The wheel changes it while you drag. |
| **Min fly speed**, **Max fly speed** | The slowest and fastest the wheel takes it. |
| **Look speed** | Degrees it turns for each pixel dragged. |
| **Wheel step** | Metres one step of the wheel flies it, when not dragging. |

A flight (home, a fit, a viewpoint) ends with the eye where the flight put the camera, so flying on from there is
seamless.

### Map Camera

```
Map Camera          Camera Rig, script Map Camera
└── Camera
```

| Input | Does |
|---|---|
| Drag (left button, one finger) | Slides the ground: the point grabbed stays under the pointer. |
| Right- or middle-drag, two fingers | Sideways turns the map, up and down tilts it. |
| Wheel, pinch | Comes down toward what is under the pointer, or goes up. |
| W A S D, left stick | Slides the map the way the view faces. |
| Right stick | Turns and tilts. |

The ground a drag holds is the surface under the pointer when the drag begins (a collider, terrain, a model), or the
height of the point the map turns about when there is none.

| Attribute | What it does |
|---|---|
| **Min tilt**, **Max tilt** | The flattest and steepest it tilts, in degrees down from the horizon; 90 looks straight down. |
| **Start tilt** | The tilt it starts at. |
| **Turn speed** | Degrees it turns and tilts for each pixel dragged. |
| **Zoom speed** | How fast the wheel and a pinch zoom. |
| **Key pan speed** | How fast the move keys slide the map, at 10 m away (it scales with the distance). |

**Max distance** is how high it may go.

### Walkthrough

Walk through a building or a site at eye height, as a visitor: with gravity, against the walls, up the stairs.
Dropping the **Walkthrough Visitor** makes a [Start Point](../scripting/characters-and-controllers.md#spawning-the-player),
and the visitor starts there. It needs floors with colliders (see [Physics](../studio/physics.md)).

```
Walkthrough Visitor   Collider (capsule)
└── Character
    ├── View          Camera Rig at eye height, script Walk View
    │   └── Camera
    └── Controller    script Walkthrough
```

| Input | Does |
|---|---|
| **Move** (W A S D, left stick) | Walks. |
| **Look**: a drag, the right stick | Looks round. The mouse stays free: a click never captures it. |
| **Sprint** (Shift), **Jump** (Space) | Runs, jumps. |
| A click or a tap on the floor | Walks there by itself, round what is in the way when the scene has a [navigation mesh](../studio/ai-agents.md#navigation-meshes). A move key or a drag takes the walk back. |
| **View Home** (Home, H) | Back where it started. |

The visitor's View takes part with the other viewer cameras: a viewpoints bar gives it a button (**Walk**), and the
view switches to it there. While the view is looked through another camera, the visitor stands still, and its keys
are that camera's. **Live on start** on the View starts the scene looking through it. A viewpoint pressed while
walking flies the first other viewer camera there, which the view switches to.

| On | Attribute | What it does |
|---|---|---|
| View | **Label** | The name its button shows. |
| View | **Live on start** | The view starts looking through the visitor. |
| Controller | **Walk on click** | A click or a tap on the floor walks there. |
| Controller | **Floor slope** | How steep a surface may be and still be floor to walk to, in degrees. |
| Controller | **Arrive within** | How close to the point a walk ends, in metres. |

The walking itself is the Character's (its speeds, its step height, its slope limit) and the Controller's: see
[Characters and controllers](../scripting/characters-and-controllers.md).

## Viewpoints

Saved views, and the bar that flies the view to them. Place a **Viewpoint** where a view should be, as you would place
a camera (its frustum shows what it frames), and the **Viewpoints Bar** gives it a button. Drag the bar in once, and
viewpoints as many as you want.

```
Viewpoints Bar      Canvas (screen), script Viewpoints Bar
├── Hint            names the button under the pointer
├── Bar
│   ├── Home, Fit
│   ├── Views       a button for each Viewpoint (list of Viewpoint Button)
│   ├── Cameras     a button for each viewer camera (list of Camera Button)
│   └── Projection, Measure, Fullscreen
└── Icons           hidden: the pictures the buttons show

Viewpoint           Camera (never looked through), script Viewpoint
```

| Button | Does |
|---|---|
| **Home** | Flies the view back to where it started. |
| **Fit** | Fits everything drawn in the view. |
| A viewpoint | Flies the view there, in its **Seconds**. |
| A camera | Looks through that viewer camera: an Orbit, a Fly or a Map camera, or a Walkthrough's visitor. Shown with two or more. |
| **Projection** | Perspective or orthographic. An orthographic view keeps its size where the camera turns about. |
| **Measure** | Turns the [Measure](#measure) tool on and off. Shown when the scene has one. |
| **Fullscreen** | Fills the screen with the application, and back (`App.setFullscreen`). |

Each button names itself above the bar while the pointer is on it. Every word it shows is an attribute (**Words**), so
it can be put in another language. To change the pictures, give the images under **Icons** other textures: every
button showing one follows. **Show viewpoints**, **Show cameras**, **Show projection**, **Show measure** and **Show
fullscreen** on the bar take buttons away (a scene with a toolbar of its own that switches to Measure hides the bar's). The bar, its buttons and the two button templates are UI nodes of the project's
[UI theme](../studio/ui.md): restyle them in UI mode.

### A Viewpoint

| Attribute | What it does |
|---|---|
| **Label** | The name its button shows. Empty: the node's name. |
| **Order** | Its place in the bar, lowest first. Equal ones keep the scene's order. |
| **Seconds** | How long the flight there takes. |
| **Focus distance** | How far ahead of it lies the point the camera turns about once there. |

A script flies there too: `viewpoint.go()`, or `ViewerEvents.flyTo(eye, target, seconds)` for any view.

## Inspector

Point at something in the view to see what it is: it is outlined, and after a moment a tooltip names it. Click it, or
tap it, to select it: the outline holds and a card shows its name, its type, where it sits and its public variables,
with buttons to frame it, hide it, show it alone, and show everything again. It works with any camera (a viewer camera
frames the selection with **Focus**).

```
Inspector           Canvas (screen), script Inspector
├── Tooltip         the name, beside the pointer
│   └── Tooltip Text
└── Card            the selection, top right
    ├── Title, Kind, Details
    └── Focus, Hide, Isolate, Show All, Close
```

| Input | Does |
|---|---|
| Pointing | Outlines what a click would select; the tooltip names it after **Hover delay**. |
| A click, a tap | Selects it. A click on nothing, or Escape, lets it go. |
| **Focus** | Fits the selection in the view. |
| **Hide** | Hides it. **Show All** brings back everything hidden. |
| **Isolate** | Hides everything else drawn; pressed again (**Show all**), shows it again. |

A click selects the whole object a surface belongs to: the nearest [template copy](../studio/scene-authoring.md#templates)
round it (a chair, a pump), or the surface's own node when it is in none. While the view is looked through a
Walkthrough, a click on the floor walks rather than selects. While the Measure tool is on, clicks measure.

| Attribute | What it does |
|---|---|
| **Hover delay** | Seconds the pointer rests before the tooltip names what it is on. |
| **Show tooltip**, **Outline hover** | The tooltip, and the thin outline round what the pointer is on. |
| **Select whole** | Off: a click selects the surface's own node, not its template copy. |
| **Only group** | Only nodes in this group (or under one in it) can be picked. Empty: anything drawn. |
| **Skip group** | Nodes in this group (or under one) are never picked: a floor, a sky dome. `not inspectable` by default. |
| **Outline color** | The outline's colour. |
| **Show variables**, **Max variables** | The node's public [variables](../scripting/node-api.md) on the card, and how many. |

The Inspector sends `inspector:Selected` with the node selected (or null), so your scripts can react: show a panel of
their own, read a live value, open a document.

```ts
// @/Plant/Scripts/Pump Panel
import { Node, UITextNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/** A panel of its own for the pump selected: its live pressure. */
export default class PumpPanelNode extends Node {
  @attribute readout: UITextNode = null
  private pump: Node | null = null

  @onEvent('inspector:Selected') selected(node: Node | null) {
    this.pump = node && node.isInGroup('pumps') ? node : null
  }

  onUpdate() {
    if (this.readout) this.readout.text = this.pump ? `${this.pump.getVariable('pressure') ?? '?'} bar` : ''
  }
}
```

The outline is the scene's own (`scene.setHighlight`, see [Rendering](../scripting/rendering.md#outlining-nodes)): a
script of yours can outline nodes the same way.

## Measure

Measure in the view: turn the tool on, pick what to measure from the buttons above the bar, and click on surfaces. A
viewpoints bar gives it a button.

| Mode | Clicks | Reads |
|---|---|---|
| **Distance** | Two points | The length of the line between them. |
| **Height** | Two points | How far one is above the other, drawn as a vertical leg up from the lower one and across to the higher. |
| **Angle** | Three points | The angle at the second, between the lines to the other two, in degrees. |
| **Area** | Three to sixteen points round an area | Its area on the plane the points lie closest to, and its perimeter. A double click, Enter or a click on its first point closes it. |

A distance and a height carry a ruler: marks along the line in the tool's unit, a longer one every fifth and tenth,
numbered where there is room. The step follows the line on the screen, one or five times a power of ten: a short line,
or one seen close, has a mark every tenth of a metre; as it grows (or the view backs off) every half metre, metre, or
5 m. No more than 25 marks and 10 numbers show on one line, and none closer than **Scale gap** pixels; on the heart
in millimetres they are millimetres. An angle draws its arc at the vertex, and an area's closing side is a guide until
it is closed.

```
Measure Tool        script Measure Tool
├── Overlay         Canvas (screen): the measurement, drawn over the view
│   ├── Styles      hidden: the look of each part (Line, Guide, Arc, Tick, Point, Live Point, Tick Label)
│   ├── Lines       filled with copies of Line and Guide as a measurement needs them
│   ├── Arcs, Ticks, Points, Tick Labels
│   └── Reading     the reading (as wide as its text)
│       └── Length
└── Modes           Canvas (screen), shown while measuring
    ├── Mode Strip  Distance, Height, Angle, Area
    └── Hint Panel  Mode Hint: what to click
```

To restyle a measurement, change its part under **Styles**: every copy takes that part's colour, corners, border,
shadow (and a number's font). A Line is a band `Line width` pixels wide; a Guide and an Arc are 0.6 of that.

| Input | Does |
|---|---|
| **View Measure** (M), the bar's Measure | Turns the tool on and off. While it is on, clicks measure rather than select. |
| **View Measure Mode** (N), the mode buttons | The next mode, or the one pressed. |
| A click, a tap | The next point. A click after a finished measurement starts a new one. |
| **Submit** (Enter), a double click | Closes an area. |
| Escape | Clears the measurement; a second Escape turns the tool off. |

What is being placed follows the pointer (gliding after it, rather than jumping between surfaces), so you see the
reading and its ruler before you click. A point lands on what is drawn (a model, a sprite, a scan) or on a collider
(terrain too), whichever is nearer; in a see-through volume scan, where it has become half opaque. The measurement is
drawn on the screen over the view, at its size in pixels, once everything has moved in a frame: it never trails the
camera, it reads the same on a model, inside a volume scan or across a point cloud, and the scene's bloom and exposure
never change it. A line that runs behind the camera is cut where it passes it.

| Attribute | What it does |
|---|---|
| **Unit** | `m`, `cm`, `mm` or `ft` (areas in its square). |
| **Decimals** | Decimal places shown (an angle always has one). |
| **Line width** | The lines' width on screen, in pixels. |
| **Show scale** | The ruler along a distance or a height. |
| **Scale gap** | The least gap between ruler marks on the screen, in pixels (8). |
| **Mode** | What it measures when it is first turned on. |
| **Show modes** | The mode buttons while it is on. Off, a script or N chooses the mode. |
| **Words** | The hint each mode shows. |

A script hears each measurement with `@onEvent('measure:Done')`: its value (metres for a distance or a height,
degrees for an angle, square metres for an area), the mode, and the points. It can measure too: `setMode('area')`,
`place(point)`, `finish()`, `clear()`; `value`, `measuring` and `points` read it back.

## Hotspots

Numbered pins on the points that matter: the features of a product, the rooms of a building, the parts of a machine.
A pin floats over its point and hides behind what is in front of it; a click opens its card and flies the view to look
at it, and **Previous** and **Next** step through them all as a tour. Drag **Hotspot Card** into a scene once, and a
**Hotspot** onto each point.

```
Hotspot             script Hotspot
└── Marker          Canvas (world): billboarded, hidden behind what is in front
    └── Pin         a round button
        └── Number

Hotspot Card        Canvas (screen), script Hotspot Tour
└── Card
    ├── Title, Text, Count
    └── Previous, Next, Close
```

| On | Attribute | What it does |
|---|---|---|
| Hotspot | **Title**, **Text** | What its card says. |
| Hotspot | **Order** | Its place in the tour, and the number on its pin. 0: numbered by the scene's order. |
| Hotspot | **View** | The view it opens with: a [Viewpoint](#a-viewpoint) in the scene. |
| Hotspot | **View distance** | How close the view comes when the hotspot has no Viewpoint of its own. |
| Hotspot | **Seconds** | How long the flight to it takes. |
| Card | **Fly to hotspot** | Fly the view to each hotspot as it opens. |
| Card | **Count words** | How the count reads: `{n} of {total}`. |

Give a hotspot a **View** to choose the view it opens with: place a Viewpoint where that view should be, and pick it.
Without one, the view turns to the hotspot from where it is, coming within **View distance**. On the card, **Next**,
**Previous** and the arrow keys (**Hotspot Next**, **Hotspot Previous**) step to the next hotspot or the one before,
round the ends; **Close** or Escape puts it away. A script opens a hotspot with `hotspot.open()`, and hears one open
with `@onEvent('hotspot:Open')`.

## Scripting the controls

The scripts every control shares are in `/Prefabs/Common Controls/Core/Scripts`:

| Script | What it is |
|---|---|
| **Viewer Camera** | The base class of every viewer camera: a Camera Rig that turns about a point, eases its moves, flies, fits and goes home. |
| **Viewer Events** | What the cameras and tools say to each other, on the `viewer` channel. |
| **Pointer Gesture** | The mouse as a viewer reads it: a click, a drag, a double click, and what was pressed over UI. |
| **Framing** | The box round what nodes draw, and how far a camera stands to see it whole. |
| **View Space** | Where a viewer camera stands (its pivot, angles and distance), and the way it looks from there. |

### Talking to the cameras

A tool, or a script of the application, asks the camera the view is looked through with `ViewerEvents`:

```ts
// @/Showroom/Scripts/Showroom Buttons
import { Node } from 'cleo'
import { eventListener } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'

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
| `viewer:Tool` (name) | Which tool takes clicks in the view: `measure`, or empty for the default (the Inspector). |

And they tell: `viewer:CameraChanged` (the camera now looked through), `viewer:ProjectionChanged`.

### A camera of your own

Extend `ViewerCameraNode` and override `steer`, which reads the frame's input and moves `viewGoal` (pivot, yaw,
pitch, distance); the base eases the rig toward it, and keeps fit, home, focus, flights and the events:

```ts
// @/Exhibit/Scripts/Turntable Camera
import { Input } from 'cleo'
import { attribute } from 'cleo/decorators'
import ViewerCameraNode from '@/Prefabs/Common Controls/Core/Scripts/Viewer Camera'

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
| View Measure Mode | N |
| Hotspot Next, Hotspot Previous | The right and left arrows, the bumpers |

The Walkthrough reads the project's own **Move**, **Look**, **Sprint** and **Jump**, as a player does.
