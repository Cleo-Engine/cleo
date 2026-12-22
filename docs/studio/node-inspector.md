# Node inspector

The **Properties** panel. What it shows depends on the selected node's type.

Every selection is composed the same way:

1. **Node Information** — name, ID, node type, child count, **Spawn on start** (when off, the node
   stays dormant until a script calls `spawn()` on it), **Groups** (names it shares with other nodes, comma
   separated: see [Groups](../scripting/node-api.md#groups)), **While paused** (its
   [process mode](../scripting/lifecycle.md#process-mode-what-runs-while-paused)), **Render layers** (the
   [render layers](scene-authoring.md#render-layers) it and its children are on: As its parent unless set), **Motion
   blur** on nodes with geometry, and Delete. Whether a camera rig sees through a node is decided by the collision layer of the Collider it
   is in (see [Camera Rig](#cameras)).
2. **Transform** — position, rotation (degrees), scale. Hidden for screen-space UI, which has no
   meaningful transform.
3. **Model slot**, when the node has geometry.
4. **A type-specific editor.**

Selecting the scene **root** shows [Scene settings](scene-authoring.md#scene-settings) instead.

A number can be dragged by its label (X, Y, Z...) sideways, typed after a click in its box, or stepped with the ‹ and ›
arrows that show at the box's ends while the pointer is over it; hold an arrow to keep stepping. A read-only number
does none of these. A vector's fourth value is yellow: W of a vector or quaternion, A of a colour. A value too long
for its box is shown shorter (fewer decimals, then `1.2e6`); point at it for the whole number.

> On a node inside a placed template instance, only the Transform, the instance root's **name**,
> **public script attribute values** and the properties its template **exposes** are editable; they become that
> instance's overrides, each with a **revert** marker. The exposed properties of every node of the instance are
> shown together on its root (see [Exposed properties](scene-authoring.md#templates)). Everything else is
> disabled: open the template to change it. A slim yellow banner tops the panel: point at its template icon for what
> the copy may change and how many of its nodes differ from the template; it offers **Editable children**,
> **Revert all** and **Make variant**.
>
> In a template's tab each row that can be written has an **eye** at its end, deciding whether placed copies may
> set it.
>
> The node **type** can only be changed on a template root.

## Common sections

| Section | Appears on | What it does |
|---|---|---|
| **Model** | Imported models, and those made in the Creator | Which model asset it came from, and a jump into the model editor. |
| **Shape** | Primitive and Complex Geometries | What the shape is made from: its sizes, its steps, its segments. See [Shape](#shape). |
| **Material** | Model nodes, decals | Linked material thumbnail, edit / unlink / create. **One slot per submesh** on a merged import. A decal takes **PBR materials only**: linking any other kind is refused with a message. |
| **Skeleton** | Nodes that are, or contain, a skinned model | The skeleton asset the character's clips, animators and blend spaces come from, with a ✎ into the rig editor. The list holds only the character's own skeleton and the skeletons it has been retargeted to. **Retarget skeleton…** adds another: pick a skeleton that has clips, check the mapping (**Map bones…** drags bones between the two), and **Use skeleton** saves the mapping on the character's own skeleton and switches it over. Sockets, foot IK and the ragdoll keep following the character's own bones. Under it, **This character** holds the little the character decides for itself; see [This character](#this-character). |
| **Save** | Any non-UI node | What the application's saves keep of this node. **Saved** keeps its transform, whether it is spawned, its body's motion and its variables, and remembers when it is removed; on a template's root it makes every copy a script instantiates a Saved one. **Saved fields** lists its script's `@save` fields, which are kept whether or not it is Saved. **Custom state** shows when its script has an `onSave`. See [Saving and loading](../scripting/saves.md). |
| **NetSync** | Any non-UI node, while Project ▸ NetSync ▸ Online play is on | Whether the application's host sends this node to its players. **Synced** says why when it is automatic (a Character, a Collider with mass, a script with `@synced` fields or `@netcall` methods); otherwise it is a switch, and while off every player sees the node as the level placed it. **Synced fields** and **Netcalls** list what its script sends. See [Options › Project › NetSync](options.md#netsync). |
| **Socket** | Any non-UI node, when a character with sockets is in reach or the node is already attached | Pins the node to a bone [socket](animation.md#sockets) on a character's skeleton — the sword in the hand: a target (**Nearest character above**, or a specific character) and a socket. |
| **Behaviors** | Any node | Not in Properties: the separate **Behaviors** panel, with the script slot and that node's values for the script's attributes. See [Scripting workflow](scripting-workflow.md#the-behaviors-panel). |
| **Collider** | Collider nodes | The rigid body: mass, surface, layers, constraints, and its shapes. See [Collider](physics.md#collider). |
| **Trigger** | Trigger nodes | The sensor: its layers and shapes in a 3D scene, its box in a 2D one. See [Trigger](physics.md#trigger). |

> The Model and Skeleton sections appear only on the node that actually has the mesh, or on the
> root of a placed model instance. They no longer appear on cameras, spatial sounds or any ancestor
> above a mesh — those were showing because a debug helper counted as a child.

### Transform

Where the node is, relative to its parent, and the world pose that gives it. **Reset** puts it back at the
origin, unrotated, at scale 1.

On a camera, **Move to View** puts the camera where the viewport is, looking the same way: fly the view until it
frames the shot, select the camera, and press it. **Ctrl+Z** puts the camera back. It copies the view of the focused
pane in a split viewport, and only its position and rotation: the camera keeps its own field of view, so the two frame
the same shot only when their fields of view match. It is unavailable in Play, where the viewport looks through the
application's camera. In Simulate it works, and like any edit made then it lasts until Stop.

| Field | Meaning |
|---|---|
| **Position** | From the parent, in metres. |
| **Rotation** | Euler angles, in degrees, about X, Y and Z. A positive Y turns it left: counter-clockwise, seen from above. |
| **Scale** | Per axis, before its rotation. |
| **World Position** | Read-only: where it is in the world. |
| **Quaternion** | Read-only: its rotation from the parent, as a quaternion (x, y, z, w). |
| **World Quaternion** | Read-only: its rotation in the world. |

### Shape

The parameters of a shape from the Add palette's [Primitive](scene-authoring.md#primitive-geometries) and
[Complex Geometries](scene-authoring.md#complex-geometries). Changing one makes the mesh again and keeps the node's
material, place and children. Each shape shows the ones it has.

Sizes are in metres, before the node's scale. A size that cannot be, such as a hole wider than its ring, is held to the
nearest that can.

A **Collider** over the shape does not follow it: press its shape's **Fit** again. A shape kept as a model asset shows
the Model section instead, as its mesh belongs to the asset. From a script, `node.setShape({ steps: 12 })` does the same:
see [ModelNode](../reference/node-types.md#modelnode--model).

| Field | Meaning |
|---|---|
| **Steps**, **Rungs**, **Posts** | How many it has, spread evenly over its size. |
| **Sides** | The sides of a prism: 3 is a triangle, 8 an octagon. |
| **Teeth**, **Points** | How many a gear or a star has. |
| **Turns** | How many times a spring winds round. |
| **Turns round**, **Turns through** | How many times a knot goes round its middle, and through its hole. Numbers that share a factor (2 and 4) make the simpler knot (1 and 2). |
| **Length**, **Width**, **Height**, **Depth** | Its size from side to side, up and front to back. A capsule's height includes its round ends. |
| **Radius** | From its middle to its edge. A torus's and a knot's is to the middle of the tube; a solid's with flat faces, to its corners. |
| **Outer radius**, **Inner radius** | To the outside, and to the hole or the inner edge. A pipe bend's inner radius is its bore: 0 closes its ends. A star's is to the notches between its points. |
| **Root radius** | To the foot of a gear's teeth. |
| **Hole radius** | A gear's axle hole; 0 for none. |
| **Tube radius**, **Pipe radius**, **Wire radius** | How thick the tube, pipe or wire is, from its middle. |
| **Bend radius** | From the middle of the turn to the middle of the pipe. |
| **Top radius**, **Bottom radius** | The two ends of a shape that narrows. 0 makes a frustum's end a point. |
| **Thickness** | How thick its walls are, or how thick a gear is. |
| **Center height** | How far the middle of each face stands out, which gives a star raised points. |
| **Edge radius** | How round the edges are. |
| **Top size** | How large the top is beside the bottom: 0 is a point, 1 as large. |
| **Tip offset** | Where the tip is: 0 over the middle, -1 and 1 over a corner, for a right triangle. |
| **Low edge height** | How high the low edge of a ramp stands; 0 comes down to the floor. |
| **Deck** | How deep the flat top behind a quarter pipe's curve is. |
| **Leg height** | How far an arch's sides run straight down. |
| **Base width**, **Base height**, **Capital width**, **Capital height** | A column's blocks at its foot and its head. A height of 0 leaves one out. |
| **Openings** | How many doors or windows the wall has, side by side. |
| **Opening width**, **Opening height** | Each one's size. |
| **Opening bottom** | How far above the floor it starts: 0 for a door. |
| **Opening offset** | How far they are moved along the wall from its middle. |
| **Spacing** | The wall between two of them. |
| **Post size** | How thick a railing's posts are. |
| **Rail width**, **Rail depth** | How thick a ladder's sides are, across and front to back. |
| **Rung thickness** | How thick a ladder's rungs are. |
| **Top rail height** | How tall the rail along the top is. |
| **Middle rails**, **Middle rail thickness** | How many rails run between the posts, and how thick they are. |
| **Underside** | **Solid** down to the floor, **Sloped** along the steps, or **Open**: the steps alone. |
| **Tread thickness** | How thick the steps are. On spiral stairs 0 fills the height of each. |
| **Column radius** | A post up the middle of spiral stairs; 0 for none. |
| **Tooth width** | How much of the room for each tooth it takes at its foot. |
| **Tooth taper** | How much narrower a tooth is at its tip: 0 is square, 1 is pointed. |
| **Sweep** | How far round it goes: 360 is a whole turn, less leaves a slice out and closes the cut. Spiral stairs can go round more than once. |
| **Curve angle** | How far a quarter pipe curves up: 90 ends upright. |
| **Clockwise** | Which way spiral stairs wind going up, seen from above. |
| **Top cut**, **Bottom cut** | How much of the ball's height is sliced off flat, 0 to 1. A bottom cut of 0.5 is a dome. |
| **Segments** | How many flat pieces its curve is made of. More is rounder and heavier. |
| **Tube segments**, **Pipe segments**, **Wire segments** | The same, round the tube, pipe or wire. |
| **Segments per turn** | The same, along each turn of a spring. |
| **Rings**, **Cap rings** | How many bands it has from top to bottom, from edge to edge of a flat ring, or over each round end of a capsule. |
| **Edge segments** | How many pieces each rounded edge has. |
| **Width segments**, **Height segments**, **Depth segments** | How many pieces each side is split into, for a material or a script that bends the mesh. |
| **Detail** | How many times each face is split toward a ball. 0 keeps a solid's flat faces. |
| **Caps**, **Base** | Whether its ends are closed. Off, it is a skin with nothing inside, seen from outside only unless its material is double-sided. |
| **Inside corner** | Fills the inside of a corner between two ramps, not the outside. |
| **Floor**, **Ceiling**, **Front wall**, **Back wall**, **Left wall**, **Right wall** | Which sides of the box are there. |
| **Shading** | **Smooth** hides the segments, **Flat** shows each as a face. |
| **Origin** | Where the node's position is on it: its **Center**, or its **Bottom**, so that a taller one grows up from the floor. |

### This character

A skinned model's clips, animators, blend spaces, foot placement and ragdoll belong to its skeleton, and are
authored in the [Skeleton part](animation.md#the-skeleton-part). The Skeleton section's **This character** rows hold
what each character decides for itself:

| Row | What it does |
|---|---|
| **Animator** | Which animator it runs: **its own**, or a [shared one](animation.md#shared-animators). Drop an Animator from Assets on it to use that one. ✎ opens it in the workspace; saving a shared one updates every character that uses it. |
| **Clip overrides** | On a shared animator: how many of its clips this character swaps for others. Click to list them, each with the clip that plays instead, or **(same)**. |
| **Ragdoll mass** | Multiplies the skeleton's ragdoll mass for this character. ✎ opens the skeleton, whose **Ragdoll** tab authors the bodies and joints. Not shown for a generic ragdoll. |
| **Ragdoll push** | A velocity, in m/s, added to the upper body as it starts to fall, in the character's own frame (left, up, forward). |
| **Reactions** | Which of the skeleton's [reaction sets](reactions.md) it takes hits, stumbles, falls and gets up with: the **Skeleton default**, a set by name, or **Off** (hits push its capsule and a fall goes limp, as before). ✎ opens the skeleton's **Reactions** tab. |
| **Reaction strength** | Multiplies every muscle of its set: above 1 a tough character that shrugs hits off, below 1 a weak one. |
| **Health** | 0 to 1, what each reaction starts from. Hits take it down; a wounded character staggers sooner and holds itself up less. |
| **Gets up** | Off: a reaction that ends on the ground stays there. |
| **Flinch holds control** | On (the default): after a hit its Character neither walks nor turns for a moment (the hit reaction's **Hold control**), and while it steps to stay up its facing follows its body; then its control comes back. Off: a hit never holds it (a player's character, whose input is never taken from it). |

### Morphs

On a placed model with [morphs](models-and-materials.md#morphs), its **Morphs** section sets this
placement's own values: a slider per morph name, on every model of the placed character that has it. A
value set here is held — over the model's default and its animation — and saved with the scene; the ✕
beside a row lets go of it (back to the model and its animation), and the reset button lets go of all of
them. A row this placement does not hold shows, dimmed, the weight drawn now.

A Sequencer track can key a morph too: its path is `morphs.<name>`, and it plays over everything,
handing back when the sequence stops.

### Face

A [Face node](faces.md#the-face-node) has its own card: the face asset it uses, its say over blinking and eye
movement, the models it drives, and the controls this placement holds (saved with the scene).

> A node **attached to a socket** has its transform rewritten every frame, so editing its Transform
> while attached does nothing visible. Move the socket's offset in the rig editor instead, or set the
> socket back to **Not attached**.

## By node type

### Cameras

#### Camera

Projection (perspective / orthographic), FOV or orthographic size, near and far clip planes, and a **Focus
Target**: the node depth of field focuses on, in place of the renderer's focus distance. While a camera rig
controls the FOV, the field shows the rig's value instead.

| Field | Meaning |
|---|---|
| **Type** | **Perspective**, with a field of view, or **Orthographic**, with a box. |
| **Field of View** | The vertical angle the camera sees, in degrees. |
| **Viewmodel FOV** | The lens nodes marked Viewmodel are drawn at, in degrees. 0 draws them as the world. |
| **Near** | The nearest the camera draws, in metres. |
| **Far** | The farthest it draws. |
| **Focus Target** | The node depth of field focuses on, measured along the view axis, in place of the renderer's focus distance. A target that despawns holds the last focus distance. |
| **Left** / **Right** / **Bottom** / **Top** | An orthographic camera's box, in world units from its centre. |

**Layers** — what the camera draws and what lights it, by [render layer](scene-authoring.md#render-layers), and how
much of the baked and sky light it sees. A night-vision camera renders Default and an IR layer, is lit by the IR
layer alone, and turns its Baked and Sky Lighting down, so the moonlit bounce does not show under the IR flood.

| Field | Meaning |
|---|---|
| **Renders** | The render layers this camera draws: a node is in its view when the node is on one of them. All layers by default. |
| **Lit by** | The render layers whose lights light its view: a light lights it when the light is on one of them. Of the directional lights it is lit by, it shades with one, its sun: the first that casts shadows, else the first. All layers by default. |
| **Baked Lighting** | 0 to 1, how much of the baked light it sees: the light probes' light and reflections, the GI Volumes' and the baked lightmaps'. Only Default-layer lights bake, so a camera lit by other layers turns this down. |
| **Sky Lighting** | 0 to 1, how much of the sky's light it sees: the sky light and the scene's ambient fill. |

**Output** — where the camera draws. Empty, it draws to the screen, as a camera does. With a
[Render Texture](assets.md#render-textures) it draws into that instead: a security monitor, a rear-view screen, a minimap, a portal.
Anything that takes a texture then shows its picture: a material, a sprite, a shape, a decal, a UI Image. **New Render
Texture** makes one for it. The camera is then never the one the screen shows, so keep another active for that.

| Field | Meaning |
|---|---|
| **Render To** | The Render Texture it draws into. Empty: the screen. |
| **Update** | When it draws. **While it is seen**: in the frames something on screen shows its picture, which costs nothing while the monitor is out of view. **Every frame**. **Every few frames**. **Only from a script**: when one calls `camera.capture()`. |
| **Every (frames)** | How many frames from one picture to the next. |

A picture costs about what a small view of the scene costs, by the texture's size: 512 × 512 is a good monitor. At most
two are drawn in a frame, the longest waiting first (**Camera Textures**, [Culling](rendering.md)). It has the camera's
own exposure, post effects and render layers. It differs from the screen in what a view needs a history for: no
temporal antialiasing, motion blur, clouds, volumetric fog or screen-space reflections; and objects show at the detail
the screen's camera gives them. A camera may see the screen that shows it: the picture in the picture is a frame older.

**Post-Processing** — the camera's post chain: the built-in effects and its screen materials, run top
to bottom. Each pass switches on or off and moves up or down; a built-in can only be switched off,
never removed, so there is always a row to switch it back on from. **Add screen material…** (or a
screen material dropped from Assets) appends a [Screen-mode material](models-and-materials.md#custom-materials),
and **Reset to default order** returns to the renderer's order. Motion blur, auto-exposure and the
final tonemap are fixed: they run before and after this list. A Camera 2D's list also has ready-made effects and
passes that run on the art's own pixels: see [2D post-processing](tilemap-2d.md#post-processing).

**Camera preview** — while a camera is selected, a card beside it in the viewport shows what it sees, drawn as the
application will draw it. The card sits clear of the camera's gizmo, and while the camera is off screen it waits in
the view's bottom-right corner. Its title bar names the camera and the shape it is drawn at: the shape of the
viewport the last time you played, or the Play window's size (Options ▸ Publish) when Play runs in a window of its
own. Switch it off with the eye menu's **Camera preview** row; its Runtime switch shows it in Simulate too.

A Camera 2D's card stays in the view's corner, as beside the camera it would cover the level. It shows the camera's
reference resolution at the zoom Play would start with, its [post-processing](tilemap-2d.md#post-processing) included.
On a screen between whole multiples of the reference resolution, Play shows a little more of the world.

The card has the camera's lens and shape, its render layers and the lights it is lit by, its post chain and screen
materials, its own exposure (metered from its own picture, with the exposure volumes round the camera) and its own
sun shadow. Studio's grid, icons, gizmos and helpers are left out. It differs from Play in these ways:

- It draws nothing that keeps a history from frame to frame: no clouds, volumetric fog, fluid volumes, screen-space
  reflections or SSIL, and no TAA or motion blur. It is smoothed with FXAA instead.
- Its sun shadow is one map over the whole view, coarser than the cascades Play draws.
- Detail levels, terrain detail, texture streaming and the spot and point shadows follow the editing view, so an
  object only the camera sees can show at lower detail. Foliage follows the camera's own view.
- It shows the scene, not the application's screen UI. World-space UI panels show.
- Nodes hidden with **Hide** or **Isolate** stay hidden.

Each card costs about one more scene render a frame while a camera is selected: its `cameraPreview.*` rows in
Options ▸ Engine ▸ Performance show what.

#### Physical Camera

A camera authored as a real one: a sensor and a lens in millimetres, an aperture, a shutter speed, an ISO, an ND
filter and a white balance. Each row is a setting a camera body or a lens has, and the picture follows from them:

- **The angle of view** comes from the focal length on the sensor, with the sensor fitted to the screen's shape by
  **Gate Fit**. A camera rig's **Rig Controls FOV**, and a sequence's FOV curve, zoom the lens.
- **The exposure** is manual. It comes from the aperture, the shutter speed, the ISO and the ND filter
  (EV100 = log2(N²/t) − log2(ISO/100) + the ND filter's stops). Nothing is metered while you look through it, and
  the scene's auto exposure and the exposure volumes do not apply. The defaults (f/8, 1/500 s, ISO 100) come to
  EV100 15, a sunny day, which is the scene's default exposure.
- **Depth of field** is the lens's own, whatever the scene's Depth of Field switch says. It uses this lens's focal
  length, aperture and focus, and the bokeh takes the shape of the iris. The renderer's **Max Blur** still caps it.
- **Motion blur** lasts as long as the shutter is open, so 1/50 s blurs four times as much as 1/200 s. The scene's
  Motion Blur switch, and the quality tiers, still turn it on or off.
- **Vignetting and noise.** The lens's natural vignetting and the sensor's noise at its ISO take the place of the
  scene's Vignette and Film Grain.

Its Studio camera preview card shows all of this as Play will.

**Sensor** — the sensor or film gate, and how it meets a screen of another shape.

| Field | Meaning |
|---|---|
| **Sensor** | A format: full frame, APS-C, Micro Four Thirds, Super 35, IMAX and others. Choosing one sets the size; another size reads Custom. |
| **Sensor Width** / **Sensor Height** | The sensor's size, in millimetres. A smaller sensor sees less through the same lens, and is noisier at the same ISO. |
| **Gate Fit** | How the sensor fills a screen of another shape. **Fill** crops it to the screen, as a camera's video mode crops a 3:2 sensor to 16:9. **Overscan** shows all of it. **Horizontal** and **Vertical** match one side. |

**Lens** — the lens on the body.

| Field | Meaning |
|---|---|
| **Focal Length** | Millimetres. Longer sees less and magnifies more, with a shallower depth of field at the same aperture. |
| **Field of View** | The horizontal and vertical angles the lens sees on the screen, in degrees. Read only. |
| **Widest Aperture** | The lens's largest opening, its smallest f-number (f/1.4 on a fast lens). **Aperture** cannot open further. |
| **Narrowest Aperture** | The smallest opening it stops down to (f/22). |
| **Minimum Focus** | The nearest the lens focuses, in metres. |
| **Aperture Blades** | Blades in the iris, 3 to 16. Out-of-focus highlights take the shape of the opening they leave. |
| **Rounded Blades** | The blades are curved. The opening is round wide open and grows corners as the lens is stopped down. Straight blades give a polygon at every aperture. |
| **Anamorphic Squeeze** | An anamorphic lens's squeeze: the picture is this much wider than the sensor, and out-of-focus highlights are ovals. 1 for an ordinary lens. |
| **Shift X** / **Shift Y** | Lens shift across the sensor, in millimetres, as on a shift lens. **Shift Y** raises the view while the camera stays level, so a building's verticals stay parallel. |

**Focus** — where the lens is focused.

| Field | Meaning |
|---|---|
| **Focus Distance** | Where the lens is focused, in metres. |
| **Focus Target** | The node the lens focuses on instead, measured along the view axis. |
| **Depth of Field** | The nearest and farthest distances that look sharp. A blur circle under the sensor's diagonal ÷ 1500 counts as sharp. Read only. |
| **Hyperfocal Distance** | Focused here, everything from half this distance to infinity looks sharp. Read only. |

**Exposure** — how much light the picture is made from.

| Field | Meaning |
|---|---|
| **Aperture** | The f-number. Each stop down (f/2.8 to f/4) halves the light and deepens the focus. |
| **Shutter Speed** | How long the shutter is open, in seconds: type 1/500 or 0.002. Doubling it doubles the light and the motion blur. |
| **ISO** | The sensor's sensitivity. Doubling it brightens the picture a stop, with more noise. |
| **ND Filter** | A neutral density filter on the lens, in stops of light it takes away (ND8 is 3). It lets a wide aperture or a slow shutter work in sunlight. |
| **EV100** | The exposure these settings are set for. 15 is a sunny day, 8 a bright interior, 3 a street at night. Read only. |
| **Light Meter** | What the camera's meter reads the scene at, and how many stops brighter (+) or darker (−) than that the settings expose it. It reads while the camera is drawn through. Read only. |

**Processing** — what the camera does with the sensor's picture.

| Field | Meaning |
|---|---|
| **White Balance** | The colour temperature that comes out white, in kelvin. 3200 K turns tungsten light white and daylight blue; 6500 K leaves colour as it is. |
| **Vignetting Correction** | The camera's correction of the lens's natural fall-off toward the corners. Off, the corners darken by the cos⁴ law, more on a wide lens. |
| **Noise Reduction** | How much of the sensor's noise, and its colour, the camera smooths away. |

**Clipping** — the nearest and farthest the renderer draws. These are not camera settings.

| Field | Meaning |
|---|---|
| **Near** | The nearest the camera draws, in metres. |
| **Far** | The farthest it draws. |

**Layers** — what the camera draws and is lit by, as on a [Camera](#camera).

| Field | Meaning |
|---|---|
| **Renders** | The render layers this camera draws. All layers by default. |
| **Lit by** | The render layers whose lights light its view. All layers by default. |
| **Baked Lighting** | 0 to 1, how much of the baked light it sees. |
| **Sky Lighting** | 0 to 1, how much of the sky's light it sees. |

**Post-Processing** — the camera's post chain, as on a Camera.

**Output** — the screen, or a [Render Texture](assets.md#render-textures) the camera draws into, as [any camera's](#camera).

| Field | Meaning |
|---|---|
| **Render To** | The Render Texture it draws into. Empty: the screen. |
| **Update** | While its picture is seen, every frame, every few frames, or only from a script (`camera.capture()`). |
| **Every (frames)** | How many frames from one picture to the next. |

#### Wide Camera

A camera that sees more than a flat picture can hold: a fisheye, a panorama, or everything round it. It is for 3D
scenes. The picture is joined from views of 90 degrees drawn round the camera, one for each direction it shows any of:
five for a 180° fisheye, six for a 360° picture. A click, a ray from the screen and a world-space UI land where the
picture shows things.

The scene is drawn once for each view, so it costs up to six times what an ordinary camera does. Lower **Face Size**
first when it is too slow.

Some of the picture is made differently from other cameras':

- Depth of field, god rays, lens flares, motion blur and TAA are left out. FXAA smooths the picture.
- Screen-space reflections and ambient occlusion, clouds, volumetric fog and fluid volumes are left out too.
- The sun's shadow is one map round the camera, coarser than the cascades another camera draws.
- Particles and sprites that turn to the camera turn to each view, so a large one can show a crease where two views meet.
- A flat panel of world-space UI keeps straight edges, laid between where its corners are.

**Lens** — what the picture holds, and how it is bent.

| Field | Meaning |
|---|---|
| **Projection** | **Fisheye**, a round lens. **Panoramic**, a strip round the camera with its verticals straight. **360°**, every direction, for a picture twice as wide as it is high: the form panorama viewers and headsets read. |
| **Mapping** | How a fisheye spreads its angles. **Even angles** spaces them evenly from the centre. **Even areas** gives equal parts of the world equal parts of the picture. **Keep shapes** bends things least, and enlarges them towards the rim. |
| **Frame** | **Whole circle** shows the round picture with the background round it. **Fill the picture** crops it, so the angle is from corner to corner. |
| **Angle** | Degrees across the fisheye's circle, or the panorama's width, up to 360. Keep shapes stops at 340. |
| **Vertical Angle** | Degrees a panorama sees from bottom to top, up to 170. Auto keeps the proportions of what is ahead. |
| **Background** | The colour round a whole circle. |
| **Face Size** | Pixels on a side of each view. Larger is sharper and slower. 1024 suits a 1080p screen. |

**Clipping** — the planes the camera draws between.

| Field | Meaning |
|---|---|
| **Near** / **Far** | The nearest and furthest distances drawn, in metres. |

**Layers** — what the camera draws and is lit by, as on a [Camera](#camera).

| Field | Meaning |
|---|---|
| **Renders** | The render layers this camera draws. All layers by default. |
| **Lit by** | The render layers whose lights light its view. All layers by default. |
| **Baked Lighting** | 0 to 1, how much of the baked light it sees. |
| **Sky Lighting** | 0 to 1, how much of the sky's light it sees. |

**Output** — the screen, or a [Render Texture](assets.md#render-textures) the camera draws into, as [any camera's](#camera).
**New Render Texture** makes one twice as wide as it is high for a 360° picture.

| Field | Meaning |
|---|---|
| **Render To** | The Render Texture it draws into. Empty: the screen. |
| **Update** | While its picture is seen, every frame, every few frames, or only from a script (`camera.capture()`). |
| **Every (frames)** | How many frames from one picture to the next. |

#### Camera Rig

Drives its child camera's position and rotation every frame, so edit the boom here rather than moving the
camera itself. Its groups:

- **Follow** — what drives position: the **Follow Target** (with none, the rig's own position is the
  pivot), an offset in world space or the target's heading or full rotation, and per-axis damping in
  seconds (`0` is rigid), along world or rig axes.
- **Aim** — what drives rotation: **Orbit** is script-driven (`rig.addYaw(dx)` / `rig.addPitch(dy)`,
  or a controller's look input), **Look At** turns to a target, **None** keeps the authored rotation.
  Then aim damping (look-at only), yaw and pitch, orbit sensitivity, and pitch and yaw limits. Setting
  a limit pair to one value locks that angle, which is how the Top-Down, Isometric and Side-Scroller
  presets hold their view.
- **Spring Arm** — **Arm Length**, how far back along the boom the camera sits (`0` is a
  first-person camera at the pivot), and **Socket Offset**. The rig's local +X is its *left*, so a
  negative X puts the camera over the right shoulder.
- **Field of View** — when **Rig Controls FOV** is on, the rig owns the camera's FOV and eases it
  with its own damping. Turning it off gives the camera back the FOV it had before.
- **Collision** — what happens when something is between the camera and the pivot. **Handle
  Obstruction** switches it on, and two sets of [collision layers](physics.md#layers) decide what reacts:
  - **Blocked by** pulls the camera in for a body on one of these layers. It tests physics collider
    shapes, terrain included: the same solids the character collides with. Trigger volumes, the follow
    and look-at targets and the rig's own character are always ignored. Default: every layer but See
    Through and No Camera.
  - **See through** passes a body on one of these layers instead, and dithers away the part of its
    Collider's meshes that blocks the view, inside a hole around the camera-to-player line. Foliage
    whose collision is on one of these layers is cut too. A layer in both lists is seen through. Default:
    See Through. **Hole Radius** is the hole's size in metres, **Hole Strength** how much of the surface
    goes at its centre. Shadows are unaffected, and under TAA the dither reads as a smooth see-through.

  A body on neither list does nothing to the camera: put small props on **No Camera** and the boom passes
  through them. Geometry with no Collider round it is never seen through.
- **Shake** — position and rotation amplitude, frequency and decay. Shake shows only while the scene
  runs (Play or Simulate), which is when **Test Shake** is worth pressing; a script calls
  `rig.shake(0.6)`.

> Put a shoulder offset on **Socket Offset**, not on the camera child — the rig rewrites the child's
> whole local position every frame.

| Field | Meaning |
|---|---|
| **Follow Target** | The node the rig follows. With none, the rig's own position is the pivot. |
| **Offset** | Where the pivot sits from the target (Y is the height), in the **Offset Space**. |
| **Offset Space** | **World**, the **target's heading**, or the **target's full rotation**. |
| **Damping** | Seconds of lag per axis. 0 is rigid; higher values lag further behind. |
| **Damping Axes** | Whether that lag is along the world's axes or the rig's (behind, side, up). |
| **Aim Mode** | **Orbit** is script-driven (`rig.addYaw(dx)`, `rig.addPitch(dy)`, or a controller's look input); **Look At** turns to a target; **None** keeps the authored rotation. |
| **Look At Target** | The node a Look At rig turns to. |
| **Look At Offset** | Where on it the rig looks, from its origin. |
| **Aim Damping** | Seconds a Look At rig takes to turn to its target. |
| **Yaw** | The rig's heading, in degrees. |
| **Pitch** | How far it looks up or down, in degrees. |
| **Yaw Sensitivity** | How much orbit input turns it. |
| **Pitch Sensitivity** | How much orbit input tilts it. |
| **Invert Pitch** | Up looks down. |
| **Pitch Min** / **Pitch Max** | The pitch's limits. One value locks it. |
| **Limit Yaw** | Keep the yaw between **Yaw Min** and **Yaw Max** (one value locks it). |
| **Yaw Min** / **Yaw Max** | The yaw's limits, when it is limited. |
| **Arm Length** | How far back along the boom the camera sits. 0 is a first-person camera at the pivot. |
| **Socket Offset** | Where the camera sits at the end of the arm. The rig's local +X is its left: a negative X puts it over the right shoulder. |
| **Rig Controls FOV** | The rig owns the camera's FOV and eases it. Off gives the camera back the FOV it had. |
| **FOV** | The FOV the rig holds, in degrees. |
| **FOV Damping** | Seconds the FOV takes to ease to a new value. |
| **Handle Obstruction** | React when something comes between the camera and the pivot. |
| **Blocked by** | The collision layers that pull the camera in along the arm. |
| **See through** | The collision layers it looks through, dithering their meshes away where they block the view. |
| **Probe Radius** | The thickness of the arm's test for what blocks it, in metres. |
| **Min Arm Ratio** | The shortest share of its length the arm is pulled in to. |
| **Pull In Time** | Seconds to pull in when blocked. |
| **Return Time** | Seconds to ease back out once clear. |
| **Hole Radius** | The see-through hole's size, in metres. |
| **Hole Strength** | How much of the surface goes at the hole's centre. |
| **Position Amplitude** | How far a shake moves the camera, per axis, in metres. |
| **Rotation Amplitude** | How far a shake turns it, per axis, in degrees. |
| **Frequency** | How fast it shakes, in hertz. |
| **Decay** | How fast a shake dies away, per second. |

### Lights and environment

#### Light

Photometric intensity — lux for directional, lumens for point, spot and area — colour, per-kind
parameters and shadow casting. **Presets** sets real-world lights: the colour from the source's colour
temperature, the range, cone and size of the real thing. Real brightness only shows in the setting a
light belongs to — a real 800 lm bulb changes no pixel in a scene exposed for daylight — so a preset
is brightened as far as the scene needs: a lamp until it lights the distance it is meant for as
brightly as that scene is exposed, a sun until it stands the right number of times over the ambient
fill. In a dark scene exposed for it, the real values apply unchanged. A new point or spot light
starts at 1500 lm, brightened the same way.

- **Emission** — colour and intensity, plus **Range** on point, spot and area lights and **Source
  Radius** on point and spot lights. An area light's lumens are the whole panel's, so a bigger panel
  of the same lumens glows less brightly per square metre. Brightness lives in the intensity, not the colour: keep the colour as the light's tint. A
  light converted from the old constant / linear / quadratic falloff says so, and **Reset to
  physical defaults** re-authors it in real units.
- **Flicker** — point and spot lights: how far the intensity wanders, as a share of it (a torch about
  0.15–0.25, a candle 0.1, a lamp 0), and **Flicker Speed**, roughly how many swells a second. Each light
  wanders on a beat of its own. It changes the intensity only, so a shadowed light keeps its cached shadow
  map. Flames and particle systems that follow the light (**Follow Light**) swell on the same beat.
- **Shadows** — **Cast Shadows**. A camera shades with one directional light, its sun: of the directional
  lights it is lit by (its **Lit by** [render layers](scene-authoring.md#render-layers)), the first with Cast
  Shadows on, else the first. The renderer fits that sun's shadow cascades around the camera. Spot and point lights get shadow maps of their
  own, reaching as far as the light's range, a few at a time
  ([Spot shadows](rendering.md#spot-shadows), [Point shadows](rendering.md#point-shadows)); any
  beyond that cap go unshadowed. In a 2D scene it casts [2D shadows](tilemap-2d.md#2d-shadows) instead: the
  Light Occluder 2Ds block the light, with hard edges.
- **Baking** — **Bake**, on by default: the light is captured into the light probes (and, in time, into
  baked lighting). Off, it still lights the scene live but no probe sees it — a flashlight, a muzzle flash,
  a light that moves or switches with gameplay, whose light frozen into a probe would linger where it no
  longer is. When a light with Bake on is moved, turned, recoloured, dimmed, resized or hidden after the
  probes were baked, this card says so with **Re-bake probes**.
- **Emitter** — area lights: **Shape** (a rectangle, or a disk), **Width** and **Height** in metres (a
  disk's **Diameter**), across the light's local X and Y, and **Two-sided**: both faces glow, half the
  lumens each. The light emits along its forward, the way a spot points; added from the Add menu it
  faces down, as a ceiling panel. The viewport draws its outline and a tick on the side it emits from.
  A one-sided light casts through a spot shadow map facing its emitting side, 75° each way (light
  grazing past that is unshadowed); a two-sided one through a point light's cube. Keep the fixture
  mesh round it from casting, or it shadows its own light.
- **Cone** — spot lights: **Inner Angle** and **Outer Angle**, half-angles in degrees. Full
  brightness inside the inner cone, nothing past the outer one. Narrowing the cone does not brighten
  the light.
- **Source** — directional lights: **Angular Radius**, the sun's apparent radius in radians (the
  real sun is 0.00465). It sets how broad the sun's reflection is on smooth surfaces, and softens
  shadow edges in proportion. **Drives the Sky** makes this light the one the sky atmosphere, the sky light,
  the clouds, their shadows and the night follow, in every camera; off on every light, the sky follows the
  Default layer's sun. Only a light on the Default layer can drive the sky.
- **2D** — in a 2D scene, point and spot lights: **Height**, how far in front of the art the light hangs, in
  units. A light low over the art rakes across a normal map's bumps and reaches a small circle; a high one lights
  a wider circle more evenly. Lights added in a 2D view start 1.5 in front of the art. Baking does not apply in
  2D, so that group is hidden there; **Shadows** stays, for [2D shadows](tilemap-2d.md#2d-shadows). **Presets**
  offers 2D ones (Torch, Lamp, Glow, and Moon for a directional light). See [2D lighting](tilemap-2d.md#2d-lighting).

| Field | Meaning |
|---|---|
| **Color** | The light's tint. Brightness lives in the intensity, not here. |
| **Intensity** | Lux for a directional light (a clear midday sun is about 100,000, an overcast one 10,000); lumens for the others, out of the whole light (a 100 W-equivalent bulb is about 1500, a candle 12, a 60 x 60 cm office panel 3600). |
| **Range** | Where the falloff reaches zero, in metres, and the light's culling radius. |
| **Source Radius** | How big the bulb is, in metres. It spreads the highlight into an image of the source, dimming its peak as much as it widens it: dramatic on polished surfaces, invisible on rough ones. |
| **Flicker** | How far the intensity wanders, as a share of it: a torch about 0.15 to 0.25, a candle 0.1, a lamp 0. |
| **Flicker Speed** | Roughly how many swells a second the slowest layer of the flicker makes; faster layers ride on top. |
| **Cast Shadows** | A camera's sun is the first directional light it is lit by with this on (else the first it is lit by), and its cascades follow the camera. Spot and point lights get shadow maps of their own (a few at a time, Options ▸ Engine ▸ Renderer). A one-sided area light casts through a spot light's map facing its emitting side, a two-sided one through a point light's cube. In a 2D scene, the Light Occluder 2Ds block the light instead ([2D shadows](tilemap-2d.md#2d-shadows)). |
| **Bake** | Captured into the light probes. Off, the light still lights the scene live, but no probe sees it: a flashlight, a muzzle flash, a light that moves or switches. Only a light on the Default render layer bakes: a light on other layers lights only the cameras lit by them. |
| **Inner Angle** | The spot light's full-brightness half-angle, in degrees. |
| **Outer Angle** | The half-angle where it reaches nothing, in degrees; always a little wider than the inner one. Narrowing the cone does not brighten the light. |
| **Shape** | A rectangle (a ceiling panel, a window, a screen) or a disk (a round downlight), across the light's local X and Y. |
| **Width** | Along the light's local X, in metres. A disk's **Diameter**. |
| **Height** | Along an area light's local Y, in metres. In a 2D scene, how far in front of the art a point or spot light hangs, in units (its position's Z). |
| **Two-sided** | Both faces glow, half the lumens each: a hanging tube or a lantern pane. Off, only the front face (the light's forward) does. |
| **Angular Radius** | The sun's apparent radius in radians (the real sun is 0.00465): how broad its reflection is, and how soft its shadow edges. |
| **Drives the Sky** | This directional light is the one the sky, the sky light, the clouds and the night follow in every camera. Off on every light, the first directional light on the Default layer drives it (one with Cast Shadows first). Only a Default-layer light can. |

#### Light Probe

Influence volume, blend distance, intensity, what it affects (lighting, reflections, or both),
capture mode and bake controls. A reflections-only probe gives a room or a pond its local reflections
without changing how the sky and ambient light it.

| Field | Meaning |
|---|---|
| **Resolution** | The captured cube's face size. |
| **Mode** | **Baked** captures when asked (Bake Probe, a relight); **Real-time** captures again every few seconds. |
| **Update every** | Seconds between a real-time probe's captures. |
| **Intensity** | Scales the probe's lighting and reflections. |
| **Follow the sun** | Relight the probe each time the sun has turned this many degrees (0: only when baked). |
| **Affects Lighting** | The light the probe bounces onto the surfaces inside its box. Off keeps the area lit by the sky light and ambient (or another probe). No re-bake needed. |
| **Affects Reflections** | What the surfaces inside its box mirror. |
| **Box Projection** | Parallax-correct the reflections against the box. Bounded probes only. |
| **Capture Shadows** | Light the capture with shadows: the sun's, from a map fit round the probe, and those of the spot and point lights set to Bake that reach it, from maps of the probe's own. Off, the captured scene is lit unshadowed. On by default; a relight, not a re-bake. |
| **Capture Occlusion** | Darken the captured scene's corners and the feet of its walls with ambient occlusion traced on each face, as SSAO darkens them on screen. Only while SSAO is on. On by default. |
| **Capture Indirect Light** | Light the captured scene with the GI Volumes' bounce light, as the view is lit: where a volume replaces the sky and ambient fill it does so in the capture too, and metal in the capture reflects the volume's light rather than the sky, so a room seen in a mirror is as dark as the room itself (an Additive volume only adds its light). The probe relights by itself once the volumes in its box have finished relighting (every five seconds at most while their light keeps changing). On by default. |
| **Size** | The box the probe lights, in metres, moving and rotating with the node. Any size at 0 leaves the probe unbounded: it affects the whole scene. |
| **Blend Distance** | How far a bounded probe's light feathers out at the edge of its box, in metres. |

**Cubemap Preview** — what the probe last captured, unwrapped into a 2 : 1 panorama. **Bake Probe**
captures again.

**Follow the sun** — relight the probe each time the scene's sun has turned this many degrees (0 = only when
baked), so its reflections and fill keep up with a moving sun, a sequence keying it or a day cycle, with no
script. A relight lights the captured scene again over a few frames; it never captures it again.

**Box Projection** — parallax-correct the reflections against the box: a surface inside it reflects what
the probe saw where its reflected ray leaves the box, so a room's walls land where they are on a polished
or wet floor. For rooms and corridors; leave it off for open ground, whose horizon is far away. Bounded
probes only.

A bake captures the probe's scene once, as a G-buffer, a few dozen objects a frame, and then lights it:
the lights set to **Bake** and the sky, and with them what the three **Capture** options add — shadows
from maps of the probe's own (the sun's fit round the probe, and the spot and point lights that reach it,
whether or not the camera sees them), ambient occlusion traced on each face, and the GI Volumes' bounce
light where the view has it. With all three on, what a mirror shows through the probe matches what it
shows through screen-space reflections at its edge. A **relight** lights that captured scene again
without drawing it — what **Follow the sun** does as the sun moves, a few frames per probe and no frame
over about 2 ms. One probe is worked on at a time, a step a frame, those never baked first and then the
nearest, and a probe keeps lighting and reflecting with its previous bake until the new one is complete.

When a light with Bake on changes after a probe was baked, the probe says it is **out of date**, with
which light and what changed, and **Re-bake** relights it. The Assets toolbar counts the out-of-date
probes in a warning badge; its list selects a probe and relights them all with **Re-bake all**. Only
lights that reach the probe count, and only while editing.

**Lighting** (Affects Lighting) reaches everything inside the probe's box, wherever the camera is: a room
lit by its probe is as dark seen through its door as from inside, so walking in changes nothing. Where
boxes overlap, the smallest one wins (a room inside a village), feathered into the next over the blend
distance. Outside every lighting probe, the ambient and the sky light light the scene. It applies to
every surface (meshes, the landscape, plants), to the forward materials (PBR, Blinn-Phong and cel, taken
at each object's centre), and to lit particles and lit sprites. Custom materials and the volumetric fog
keep the ambient and the sky light. Up to 16 lighting probes are used at a time, those in view. A probe's
lighting reaches the scene a frame or two after it is captured, and the previous capture keeps lighting
until then.

**Reflections** (Affects Reflections) work the same way: every reflecting probe in view, up to 16, gives
the surfaces inside its box their reflections, the smallest box first, wherever the camera is. A polished
floor in a room reflects the room whether you look at it from the doorway or stand on it. Outside every
probe, glossy surfaces reflect the sky. Forward materials and lit particles reflect the probe whose box
holds them.

A bounded probe's box shows as a wireframe while it is selected, with square handles on its six faces
for sizing it in the viewport — see [Volume handles](scene-authoring.md#volume-handles).

#### GI Volume

A box filled with a grid of irradiance probes that light every surface inside it with the light bounced
off the scene round them: a room lit through its door, the warm floor under a sunlit red wall, the
ceiling over a bonfire. Each probe's view of the scene is captured once, from the static geometry, and
relit whenever the light changes — the sun moving, a light set to **Bake** changed, the sky — so a time
of day needs no new capture. Only a change to the geometry inside asks for one (**Capture again**).

Inside the box the volume's light replaces the light probes' and the sky light's, wherever the camera is;
where volumes overlap the smaller claims first (a room's inside the street's). A probe that ends up inside
a wall, a rock or under the ground is switched off and the others light round it. Grow a room's box a
little past its walls (by its **Blend distance**), so its fade falls outside them and the floor and walls
take its light in full, and keep **Probe inset** at 0.5 so no probe stands on a wall, the floor or the
ceiling: one there sees through it to the outside's light, or the inside of the slab, and shows as a
bright or a dark cell on everything near it.

Rooms lit by lamps want **256** rays. A probe's rays each stand for a patch of its view; a lamp's glowing
fixture or the hot spot on the ceiling right over a lamp is smaller than a patch at 64 rays, so
neighbouring probes see it differently, and the difference shows as squares of light along the grid.

Selecting the volume shows its probes in the viewport, each a small sphere lit by the light it holds,
from the direction each side of the sphere faces: a probe by a sunlit wall is bright on that side. A
small red probe is inside geometry and switched off; a small grey one is not captured yet; a probe under
the ground is not drawn. Only the selected volume shows its probes.

What a capture sees is the static geometry: models, the landscape, and the trees and bushes painted on it
(each at its simplest level). Anything a script or a dynamic body moves is left out, and so is grass unless
**Include grass** is on.

| Field | Meaning |
|---|---|
| **Enabled** | Off leaves the volume in the scene without it lighting anything. |
| **Size** | Full extents of the box in metres, before the node transform, which it follows, rotation included. The face handles in the viewport size it too. |
| **Probes** | How many probes along each axis. The spacing, shown below the fields, is what decides how fine the light is: about 1 m in a room, 4 to 8 m over a street. One along an axis is a single layer in the middle of the box, whatever the inset, whose light holds through the box's whole depth on that axis: one up is a floor's layer of probes, lighting everything from the ground to the box's top. |
| **Probe inset** | How far the outer probes stand in from the box's faces, as a share of the spacing: 0 puts them on the faces, 0.5 (a new volume's) at the centres of the cells the box divides into. Between the outer probes and the faces the light holds theirs. |
| **Rays** | Rays per probe: 64, or 256 for small rooms, rooms lit by lamps and fine detail. |
| **Ray reach** | How far, in metres, a probe sees; beyond that a ray sees the sky. |
| **Capture resolution** | The size of each cube face a probe's capture draws. |
| **Blend distance** | How far inside its faces the volume's light fades in, in metres. |
| **Intensity** | Scales the volume's light. |
| **Normal bias** | How far a lookup point is pushed off a surface along its normal, as a fraction of the smallest spacing: against a surface shadowing itself. |
| **View bias** | How far a lookup point is pulled toward the camera, as the same fraction. |
| **Multi-bounce** | The bounces after the first: the volume lighting what its probes see with its own light. |
| **Additive** | Adds the volume's light to the fill that lights the box without it (the light probes, the scene ambient, the sky light) instead of replacing it. Off by default: a room is as dark as what its probes saw. On for a scene whose ambient is the dark's own faint light, a dungeon's, rather than the open sky's that walls shut out. |
| **Include grass** | Grass in the capture: billboard grass, and painted plants under 0.8 m. Off by default: a meadow hides nothing a probe a metre up cares about, and it is most of the plants. |

Below the fields, a line gives the capture's progress, then how many probes light and how many are inside
geometry. **Save bake** saves the finished capture with the project: the scene opens with it instead of
capturing again, and a published application carries it. A bake taken for another grid, or before the geometry
round the volume changed, is refused and the volume captures again; save a new one. **Capture again**
drops the saved bake and captures every probe again, after the static geometry inside the volume changed.

What counts as a change is the static scenery the probes' rays can reach: the models within the box and
**Max Ray Distance** round it (moved, added, removed, or given another kind of material), the ground's
heights there, and the Instanced Models' props and the landscape's plants there. A prop placed or a meadow
painted farther away changes nothing. (A bake saved before this rule counts the props and plants of the
whole scene, as it did; Save bake again to take the narrower rule.)

A volume captures only once for each change: the capture it takes in place of a stale bake is kept until
Studio closes, and lights it again when you press Play, stop, switch tabs or reopen the scene, as long as
the scenery is still the same. Nothing is written until you **Save bake**: the line under the fields says
when a volume is lit by that kept capture.

**Baked maps** bake ambient occlusion, texel by texel, for the static models inside the box: the foot of
a wall, the floor under a crate, the joints between stones, the probes' grid is too coarse for. They darken
only the light that comes from round about (the probes, the ambient, the sky, the screen-space bounce), never
the sun or a lamp's own light, and they hold as the sun moves. See [Baked occlusion maps](rendering.md#baked-occlusion-maps).
Opted into, they also bake each model's **indirect light**, for scenes whose lighting stays as it is: see
[Baked indirect lighting](rendering.md#baked-indirect-lighting).

| Field | Meaning |
|---|---|
| **Apply occlusion** | Off keeps the baked occlusion but shows none of it. |
| **Texel density** | Map texels per metre of surface. 10 by default: a 4 m wall gets a 40-texel map. More is sharper and slower to bake. |
| **Occlusion distance** | How far, in metres, an occluder still darkens a surface. 1.5 by default: contact and room-scale shading; a much larger value darkens whole interiors. |
| **Rays per texel** | 64, 128 or 256. More is smoother and slower to bake. |
| **Bake indirect lighting** | Off by default. On, a bake also bakes the light that reaches each model from round about, from the volume's probes as they are lit now. It holds only while the scene's lights stay as they were baked: move a lamp or turn the sun and the probes light those models again until you bake again. |
| **Apply indirect lighting** | Off keeps the baked light but uses none of it: the probes light the models, as without a bake. |
| **Indirect rays per texel** | 64, 144 or 256. More is smoother and slower to bake. |
| **Glowing surfaces light** | Off by default. On, emissive materials light the baked texels too, as bright as they glow: a candle lights its table. Off, their glow lights nothing but the probes. |

**Bake maps** bakes them (it can be cancelled), against every static model and the landscape round the box;
**Clear** removes them. A model with no second uv set of its own is given one ([lightmap
uvs](models-and-materials.md#lightmap-uvs)), carried in the bake. Baking the indirect light needs GI on and the
volume settled, and keeps the previous bake's occlusion when nothing it covers changed, so baking again after
moving a lamp is quick. The line above the buttons says how many models wear their maps and their baked light,
how many are outdated (a model moved or edited since the bake keeps no map until you bake again), and when the
lights no longer match the bake.

#### Exposure Volume

A region with its own exposure. While the camera is inside the box, the fields it overrides replace the
scene's exposure settings ([Tone and post](rendering.md#tone-and-post)), eased in over the blend
distance at its faces, so walking into a cave or a lit hall adapts the eye there. The scene's settings
are never changed: leave the volume and they apply again. The *Exposure* presets fill in every field
they set.

| Field | Meaning |
|---|---|
| **Enabled** | Off leaves the volume in the scene without it changing anything. |
| **Size** | Full extents of the box in metres, before the node transform, which it follows, rotation included. The face handles in the viewport size it too. |
| **Blend distance** | How far inside its faces the override fades in, in metres. 0 is a hard edge; the exposure still eases at its adaptation speed. |
| **Priority** | Where volumes overlap, they apply lowest priority first, each over the result so far, so the highest wins. At equal priority the smaller box wins. |

**Overrides** — the scene's exposure fields, each with a tick box. A ticked field takes the value set
here; an unticked one shows the scene's value, dimmed, and passes it through. Editing a field ticks it.
Above them, a line says whether the camera is inside the volume now, how strongly, and the EV it is
exposed at.

#### Volumetric Fog

A box of fog, mist, smoke or dust that the sun, the moon, the torches and the sky light scatter into: a
torch glows in the mist round it, shafts cross a smoky hall, a valley floor fills with haze at dawn. The
renderer draws it with a grid of cells over the camera's view, so everything behind the fog is dimmed by
it and lit by it. Overlapping volumes add up, as two banks of fog would. The scene's own height fog and god
rays are separate. Size it with the face handles in the viewport; the *Fog* presets set the medium.

| Field | Meaning |
|---|---|
| **Enabled** | Off leaves the volume in the scene without it drawing anything. |
| **Size** | Full extents of the box in metres, before the node transform, which it follows, rotation included. |
| **Blend Distance** | How far inside its faces the fog fades in, in metres. |
| **Priority** | Which volumes are drawn first when more are in view than the renderer draws (16). It never makes one volume hide another: they add. |
| **Density** | Extinction per metre: how fast the fog hides what is behind it. Visibility is about 3.9 / density metres. |
| **Albedo** | The share of the light the fog takes that it scatters rather than absorbs: near white for mist, darker and warmer for smoke. |
| **Anisotropy** | 0 scatters evenly; toward 1 the fog glows round a light seen through it, as mist does round a lamp. |
| **Height Falloff** | Per metre: the fog thins from the bottom face up. 0 is even through the box. |
| **Noise** | How much a drifting noise breaks the fog into wisps. |
| **Noise Scale** | Metres per wisp. |
| **Wind** | World metres per second the wisps drift. |
| **Emissive Color** | Light the fog gives off itself: a glowing haze, smoke over a fire. |
| **Emissive (nits)** | How bright that glow is, in cd/m² per metre of fog. |
| **Sun Scattering** | Multiplier on the sun or moon light the fog scatters (its shafts). |
| **Light Scattering** | Multiplier on the point and spot lights it scatters (the halos round torches). |
| **Ambient Scattering** | Multiplier on the sky's fill it scatters. |

A line above the fields says when the volume is not drawn and why: Volumetric Fog switched off in the
Renderer settings, the box out of view or past the fog distance, or over the volume cap.

#### Skybox

Six cube faces, laid out as an unfolded cube, each with its own image. Mutually exclusive with Sky
Atmosphere: adding one removes the other.

#### Sky Atmosphere

A physically based sky, baked to a cubemap whenever the sun moves, with air and fog **Presets**. See
[Node types](../reference/node-types.md#skyatmospherenode--skyatmosphere).

- **Sun** — follow the scene's directional light (**Use Scene Directional Light**) or point the sun
  yourself; its colour, intensity and disk size. With the scene's light, **Physical Units** (on for a
  new sky) lights the sky with that light's own lux instead of **Sun Intensity**: the sky, the sun disc
  and what reflects them then share one scale with every surface the sun lights, so neither the sky
  nor a mirror's reflection of the sun is brighter than it really is. The sky is calibrated to measured
  clear-sky light, standing in for the multiple and aerosol scattering a single-scattering sky leaves
  out, and its integral converges whatever the planet and atmosphere radii. **Exposure** trims it from there.
  A sky saved before physical units keeps its artistic one.
- **Atmosphere** — Rayleigh scattering (the blue of the sky) and Mie scattering (the haze around the
  sun) with their heights, exposure, ground colour, and the planet and atmosphere radii.
- **Night Sky** — procedural stars (brightness, density, colour variance) or a night-sky texture with
  its own intensity and rotation, plus airglow.
- **Moon** — part of the night sky. It rises opposite the sun, moved by the azimuth and elevation
  offsets, with a phase, size, colour and brightness. Once the sun has set, the scene's directional
  light shines from the moon at **Moonlight (lux)**, shadows included: the moon's own illuminance,
  whatever the sun's lux is, so the night in Studio is the night in the application. A real full moon
  gives about 0.25 lux; the default 1 is a bright, storybook one. The whole night sky (moonlit air,
  stars, airglow and the disc) follows the moon-to-sun ratio, so with lights in real units an auto
  exposure opens up to a sky that dark rather than the sky lighting the night. A scene saved before
  this stored the moonlight as a fraction of the sun and keeps it until the field is edited.
- **Quality** — the baked sky's resolution, and the view and light march steps.
- **Fog** — height fog, measured along each line of sight: density, start distance, maximum opacity,
  and the **Height** below which it is uniform and the **Height Falloff** with which it thins above
  that. Its colour is the sky's horizon colour in that direction, optionally blended toward a custom
  colour, and it hazes the sky near the horizon too, so fogged ground meets a fogged sky.
- **God Rays** — volumetric light shafts: intensity, density, anisotropy, maximum distance, march
  steps and tint.

| Field | Meaning |
|---|---|
| **Use Scene Directional Light** | The sun follows the scene's sky sun: the directional light that Drives the Sky, else the first on the Default render layer (one with Cast Shadows first). Off, you point it with **Sun Direction**. |
| **Sun Direction** | The direction toward the sun, when it does not follow the scene's light. |
| **Sun Color** | The sun's colour in the sky. |
| **Physical Units** | Light the sky with the scene light's own lux, so the sky, the sun disc and their reflections share one scale with what the sun lights. |
| **Sun Intensity** | The sky's sun, on the artistic scale (without Physical Units). |
| **Sun Disk Size** | The sun disc's apparent size, in degrees. The disc is drawn per pixel, so it stays round at any sky resolution. |
| **Rayleigh Scatter** | How strongly the air scatters: the blue of the sky. |
| **Rayleigh Height** | The height, in metres, over which the air thins by about two-thirds. |
| **Mie Scatter** | How strongly the haze scatters: the glow round the sun. |
| **Mie Height** | The height, in metres, over which the haze thins. |
| **Mie Anisotropy** | How forward the haze scatters: toward 1, a tighter glow round the sun. |
| **Exposure** | Trims the sky's brightness. |
| **Ground Color** | The colour of the ground below the horizon, and what it reflects into the sky. |
| **Planet Radius** | The planet's radius, in metres. |
| **Atmosphere Radius** | The top of the atmosphere, in metres from the planet's centre. |
| **Enable Night Sky** | Stars, airglow and the moon once the sun is down. |
| **Night Sky Texture** | A night-sky image instead of the procedural stars. |
| **Texture Intensity** | How bright the night-sky image is. |
| **Texture Rotation** | Turns the night-sky image round the up axis, in degrees. |
| **Star Brightness** | How bright the procedural stars are. |
| **Star Density** | How many stars there are. |
| **Star Colour Variance** | How much the stars' colours vary, from all white to blue and red giants. |
| **Airglow Color** | The faint glow of the night air itself. |
| **Airglow** | How bright that glow is. |
| **Enable Moon** | A moon in the night sky, rising opposite the sun. |
| **Moon Texture** | An image of the moon's face instead of the procedural one. |
| **Phase** | From new (0) through half to full (1). |
| **Size** | The moon disc's apparent size, in degrees. |
| **Offset Azimuth** | Moves the moon round the sky from opposite the sun, in degrees. |
| **Offset Elevation** | Raises or lowers the moon from opposite the sun, in degrees. |
| **Moon Color** | The moon disc's colour. |
| **Moon Brightness** | How bright the moon disc is drawn. |
| **Moonlight** | What the scene's directional light shines with from the moon, in lux, shadows included: a real full moon gives about 0.25 lux, the default 1 a storybook one. |
| **Resolution** | The baked sky's cubemap size, per face. |
| **View Steps** | Samples along each view ray through the atmosphere. |
| **Light Steps** | Samples toward the sun from each of those. |
| **Enable Fog** | Height fog, measured along each line of sight. |
| **Density** | How thick the fog is (and, for God Rays, how thick the shafts are). |
| **Start Distance** | Where the fog begins, in metres from the camera. |
| **Max Opacity** | The most the fog ever hides, however far. |
| **Height** | Below this the fog is uniform, in metres. |
| **Height Falloff** | How fast the fog thins above that height. |
| **Custom Color** | A colour the fog leans toward instead of the sky's horizon colour. |
| **Custom Color Blend** | How far it leans: 0 the sky's colour, 1 the custom one. |
| **Enable God Rays** | Volumetric light shafts. |
| **Intensity** | How bright the shafts are. |
| **Anisotropy** | How forward the shafts scatter: toward 1, they glow round the sun. |
| **Max Distance** | How far the shafts reach, in metres. |
| **March Steps** | Samples along each ray: more steps, smoother shafts. |
| **Tint** | A colour the shafts are multiplied by. |

#### Sky Light

Lights the scene with the sky itself: a surface facing up receives the zenith, one facing a sunset
receives the sunset. It works from the Sky Atmosphere or from a Skybox, whichever the scene has, so
there is no need for a light probe just to get ambient light.

It also gives glossy surfaces the sky to reflect. Where no light probe covers a surface and the scene
has no Environment Map, the reflection is the same sky, blurred to each surface's roughness, and it
follows the sun and clouds as they change (refreshed at most once a second). Intensity and tint apply
to it too. [Screen-space reflections](rendering.md#screen-space-reflections) fall back to it wherever
the screen has nothing to show.

Intensity, tint, ambient and night ambient, cloud response — and, while the scene draws volumetric
clouds, **Cloud Shadows** with a strength — plus an L0 read-out that separates "the projection has
not landed yet" from "the sky really is that dim". **Ambient** scales the scene's flat ambient fill
(Scene settings → Ambient); **Night Ambient** is how much of it is kept after sunset, so a night
without a moon can go almost pitch black while the day is unchanged. A new sky light keeps 0.0001 of
it, the same share a scene with a sky but no sky light keeps, so adding or deleting a sky light does
not change the night.

| Field | Meaning |
|---|---|
| **Intensity** | How strongly the sky lights the scene and is reflected. |
| **Tint** | A colour the sky's light is multiplied by. |
| **Ambient** | Scales the scene's flat ambient fill (Scene settings → Ambient) while this sky light is in the scene. That fill lights every shadow evenly and does not darken with the sky. At 0 only the sky light and any light probes light the shade. |
| **Night Ambient** | How much of that fill is kept once the sun is down. It fades with the sky over dusk. At 0 a moonless night goes almost pitch black; the moon, torches and the sky light still light it. |
| **Cloud Response** | How much the scene's clouds change the lighting. At 1 an overcast sky takes the sun's strength and warm cast and hands both to the sky, which goes flat: the scene reads white and shadowless. At 0 the clouds are drawn but light nothing. |
| **Cloud Shadows** | The volumetric clouds shade the ground: the sun is dimmed under each cloud, and the shadows drift with the cloud wind. Shown while the scene has enabled Volumetric Clouds. |
| **Shadow Strength** | How dark the cloud shadows are. |

#### Volumetric Clouds

Raymarched clouds: on or off, their opacity, and the groups below, with cloud **Presets**. See
[Node types](../reference/node-types.md#volumetriccloudsnode--volumetricclouds).

- **Shape** — coverage, density, cloud type (stratus to cumulonimbus), base altitude and thickness,
  the base and detail noise, curl turbulence, anvil bias and haze distance.
- **Lighting** — the sun (the scene's directional light, or a direction and colour of its own) and
  its intensity; the ambient, from the sky light or a colour of its own; ground albedo and sunset
  colour; extinction, albedo, forward and back scattering, silver lining and powder.
- **Multiple Scattering** — light that bounces more than once inside a cloud, approximated in
  octaves (1 is single scattering only): how many, and how much each octave keeps of the scattering
  (a), the extinction (b) and the phase eccentricity (c).
- **Animation** — how the clouds drift. **Follow Scene Wind** blows them the way the scene's
  [Wind](#wind) does, with **Wind Speed** as the altitude wind at that node's Strength 1: its
  Strength scales it, and 0 stills the sky. Without a Wind node the direction set here is used.
  **Detail Wind Factor** makes the detail noise drift faster than the base.
- **Sky Bake** — **Bake into Sky in Play**: play mode and published applications bake the clouds into the
  sky cubemap at load and draw that as a static texture instead of raymarching every frame. Wind and
  cloud shadows freeze at the bake. The bake paints over the Sky Atmosphere, so without one the
  clouds stay live. **Preview Baked in Studio** shows the bake while authoring, **Re-bake When the
  Sun Moves** bakes again during play once the sun has moved about 2°, and **Regenerate** bakes now,
  at a face size of 256 to 1024.
- **Quality** — resolution scale (rays per screen axis), march and light steps, maximum distance,
  jitter (hides banding) and temporal upscale (traces 1/16 of the pixels each frame and rebuilds the
  rest from history).

| Field | Meaning |
|---|---|
| **Enabled** | Off, the clouds are not drawn. |
| **Opacity** | How much of the clouds shows: 0 none. |
| **Coverage** | How much of the sky is cloud. |
| **Density** | How thick the cloud is inside. |
| **Cloud Type** | From flat stratus through stratocumulus and cumulus to towering cumulonimbus. |
| **Base Altitude** | The cloud layer's bottom, in metres. |
| **Thickness** | The cloud layer's depth, in metres. |
| **Base Noise Scale** | The size of the cloud shapes: smaller is bigger clouds. |
| **Detail Noise Scale** | The size of the detail eroding their edges. |
| **Detail Strength** | How much that detail eats into the shapes. |
| **Curl / Turbulence** | How much the detail swirls. |
| **Anvil Bias** | How much the tops of tall clouds spread out into anvils. |
| **Haze Distance** | Metres over which far clouds fade into the sky. |
| **Use Scene Directional Light** | The clouds are lit by the scene's sky sun (the directional light that Drives the Sky, else the Default layer's), in every camera. Off, by a direction and colour of their own. |
| **Sun Direction** | The direction toward the clouds' own sun. |
| **Sun Color** | The colour of the clouds' own sun. |
| **Sun Intensity** | How strongly the sun lights the clouds. |
| **Ambient from Sky Light** | The clouds take their ambient light from the sky light. Off, from the colour below. |
| **Ambient (Sky) Color** | The ambient light's colour. |
| **Ambient Intensity** | How strong the ambient light is. |
| **Ground Albedo** | The ground's colour, lighting the clouds' undersides. |
| **Sunset/Sunrise Color** | The colour the clouds take from a low sun. |
| **Extinction** | How much light the cloud swallows per metre (the first **Extinction**); the **Extinction (b)** of multiple scattering is how much each octave keeps of it. |
| **Albedo** | The share of the light the cloud scatters rather than absorbs. |
| **Forward Scatter** | How strongly the cloud glows round the sun behind it (the phase g). |
| **Back Scatter g** | The anisotropy of the light scattered back toward the sun. |
| **Back Scatter Weight** | How much back scattering there is. |
| **Silver Lining** | How bright the edges are with the sun behind the cloud. |
| **Silver Spread** | How far round the sun that lining reaches. |
| **Powder** | Dark edges where the cloud is thin, as on a sunlit cumulus. |
| **Octaves** | How many bounces inside the cloud are approximated: 1 is single scattering only. |
| **Scatter (a)** | How much each octave keeps of the scattering. |
| **Eccentricity (c)** | How much each octave keeps of the phase eccentricity. |
| **Follow Scene Wind** | The clouds blow the way the scene's Wind node does, with **Wind Speed** as the altitude wind at its Strength 1. |
| **Wind Direction** | Which way the clouds drift without a Wind node to follow. |
| **Wind Speed** | How fast the clouds drift, in metres per second. |
| **Detail Wind Factor** | How much faster the detail noise drifts than the shapes. |
| **Bake into Sky in Play** | Play and published applications bake the clouds into the sky at load and draw that instead of marching them every frame. Wind and cloud shadows freeze at the bake. |
| **Preview Baked in Studio** | Show the bake while authoring. |
| **Re-bake When the Sun Moves** | Bake again during play once the sun has moved about 2°. |
| **Bake Resolution** | The baked sky's face size. |
| **Resolution Scale** | Rays per screen axis, as a share of the screen's. |
| **March Steps** | Samples along each view ray through the clouds. |
| **Light Steps** | Samples toward the sun from each of those. |
| **Max Distance** | How far the clouds are marched, in metres. |
| **Jitter** | Hides banding by offsetting each ray a little. |
| **Temporal Upscale** | Traces 1/16 of the pixels each frame and rebuilds the rest from history. |

#### Decal

Size, opacity, sort order, angle and depth fade, which attributes it affects, receivers (every
surface or terrain only), and the pattern: the linked material, or the radial gradient's colours,
curve and ring. A notice repeats the limit that surprises people most: surface decals do not show on
Blinn-Phong or Cel materials. See [Node types](../reference/node-types.md#decalnode--decal).

**Radial pattern** — a procedural gradient instead of the material, for ground indicators: the outer
colour at the rim blends to the inner one at the centre along the chosen curve, with an optional ring
on the rim.

**Flipbook** — plays the material's maps as an atlas of frames, every map from the same cell: a pool
spreading, a stain drying. The Creator's liquid FX bake these (see [FX](../creator/fx.md#bake)). Frames
run left to right and then down from the top row; playback starts at the decal's first update in Play
and runs on application time, and outside Play the last frame shows. With **Loop** off, the last frame holds.

**Albedo opacity** — the albedo's share of the coverage. Below 1, with a dark base colour, the decal
darkens what it lands on while its roughness and normal still land whole: wet ground rather than paint.

| Field | Meaning |
|---|---|
| **Size** | The projection box at scale 1, in metres. The decal projects straight down the box's local −Y onto what lies inside it; the node's scale multiplies this. |
| **Opacity** | How much of the decal lands. |
| **Sort order** | Where decals overlap, the higher number lands on top. Ties go by id, never by distance. |
| **Angle fade** | How the decal fades on surfaces turned away from the projector. 0 turns the test off, so it lands on walls and back faces in the box too. |
| **Depth fade** | Feathers it toward the box's top and bottom faces, as a share of its half-height. 0 is a hard cut. |
| **Affects Albedo** | The decal writes the surface's colour. |
| **Affects Normal** | It writes the surface's normal (only when its material has a normal map). |
| **Affects Roughness / Metal / AO** | It writes the surface's roughness, metallic and ambient occlusion, which share one coverage. |
| **Affects Emissive** | It adds its emissive light. |
| **Receivers** | **All surfaces**, or **Terrain only**, which keeps rocks, props and foliage standing in the box clean (one extra depth pass over the terrain while such a decal is on screen). Either way, a surface whose material has **Receive decals** off takes none. |
| **Pattern** | The linked **Material**, or the **Radial** gradient. |
| **Animated** | Play the material's maps as a flipbook. |
| **Columns** / **Rows** | The flipbook's grid of cells. |
| **Frames** | Cells used, left to right and then down from the top row; at most columns × rows. |
| **Frame rate** | Frames per second of application time, so slow motion and hit-stop slow it too. |
| **Loop** | Off, the last frame holds, as a pool that has settled. |
| **Blend frames** | Cross-fade each frame into the next. |
| **Inner colour** | The radial pattern's colour at the centre, its alpha the coverage. |
| **Outer colour** | Its colour at the rim. |
| **Shape** | A circle or a square. |
| **Curve** | How the gradient falls from the centre to the rim. Power follows the exponent; the others hold the inner colour over the inner part and fall over the falloff band, like the terrain brush curves of the same names. |
| **Exponent** | The power curve from rim to centre. 0 is a flat, uniform disc. |
| **Falloff** | The share of the radius the gradient falls over. 0 is a hard edge. |
| **Ring colour** | The outline on the rim. Alpha 0 turns it off. |
| **Ring width** | The ring's width in screen pixels, so it stays crisp at any distance. |
| **Emissive** | Multiplies the pattern's colour into light added to the image. 0 is not emissive. |

#### Wind

One wind for the whole scene, and it is a field: the air has a speed and a direction at every point, and
both change from place to place and moment to moment. Plants sway only where their [Foliage material](models-and-materials.md#foliage-materials)
or a billboard foliage rule has a wind strength above 0; each one leans the way the air at its root is
going, as hard as it is blowing there.

- **Direction** and **Strength** are the wind as a whole. Strength 1 is about 7 m/s at the crest of a
  gust, which is what wind-enabled materials are authored for. The line under the sliders reads the air
  between gusts and at their crest.
- **Gust size** and **Gust speed**: gusts are Perlin noise rolling across the ground along the wind, this
  many metres between crests and travelling this fast, so you can watch them sweep a meadow.
- **Gustiness** is how much of the air the gusts carry: 0 is a steady stream, 1 still air between gusts.
- **Veer** is how far the wind turns away from its direction, either way, from one meadow to the next and
  as the gusts pass. 0 blows the same way everywhere.
- Past **Fade end** plants stop moving, and distant foliage then uses the cheaper still shaders.
- **Show field** keeps the [wind field overlay](scene-authoring.md#debug-overlays) up. Selecting this node
  shows it anyway: arrows of the air round the camera, coloured from blue (calm) to red (a gale) and
  pulsing with the gusts the grass is in, streaks carried by the air, and the Force Fields that move it.

**Presets** set the strength, gusts and veer and leave the direction alone. Local wind — a whirlwind, a
blast, a gap the wind funnels through, a sheltered courtyard — is a [Force Field](#effects) set to
**Affects wind**. Volumetric clouds can follow the wind too, and scripts read it with `windAt`.

| Field | Meaning |
|---|---|
| **Direction** | The way the wind blows, in degrees around the up axis (0 = +X, 90 = −Z). |
| **Strength** | Scales the air and every plant's lean at once: 0 is calm, 1 is what the materials were authored for (about 7 m/s in a full gust), 2 is a storm. |
| **Gust size** | Metres between gust crests. Small values make neighbouring plants move differently; large values make whole fields lean together. |
| **Gust speed** | How fast gusts roll across the ground, in metres per second. |
| **Gustiness** | How much of the air the gusts carry. 0 is a steady stream; 1 is still air between the gusts. |
| **Veer** | The most the wind turns away from its direction, either way, from one meadow to the next and as the gusts pass. 0 blows the same way everywhere. |
| **Fade start** | Where plants begin to stop moving with distance from the camera. |
| **Fade end** | Past this, plants stand still, and distant foliage uses the cheaper still shaders, which is where most of the performance comes from. |
| **Show field** | Draw the wind field in the viewport: arrows of the air round the camera, streaks carried by it, and the Force Fields that move it. Selecting this node shows it anyway; this keeps it up when you select something else. |

#### Weather

A box of rain or snow: inside it the landscape and its plants get wet or snowed on, and outside it
nothing changes. Size it with the face handles in the viewport, as a fog volume. Several may overlap;
where they do, the higher **Priority** is drawn over the lower, so a dry box inside a snowy one carves out
a dry pocket, and up to 4 near the camera draw at once. On the landscape, rain darkens and glosses the
ground and stands in puddles in its low, flat spots; snow settles on ground flat enough to hold it, low
ground first, drawn with the **Snow Material**. Foliage materials answer by their
[Weather](models-and-materials.md#foliage-materials) settings, per plant: rain darkens and glosses leaves
and blades, snow settles on what faces up, and both weigh plants down. **Falling** makes rain or snow
come down inside the box as particles round the camera, stopping at roofs; falling rain also stirs the
wet ground, with rings running across its puddles and drops hitting the ground round them. **Presets** go
from Dry through Rain and Storm to Snowed In and Blizzard and set the weather alone (what falls and how
hard included), never the box, the snow material, the shelter, or the sprite, size and speed of what
falls. A scene without one is dry; a weather node saved before volumes covers the whole scene, and **Make
bounded** gives it a box.

| Field | Meaning |
|---|---|
| **Enabled** | Off leaves the volume in the scene without it doing anything. |
| **Size** | Full extents of the box in metres, before the node transform, which it follows, rotation included. |
| **Blend Distance** | How far inside its faces the weather fades in, in metres. |
| **Priority** | Where volumes overlap, the higher draws over the lower; it also decides which 4 draw when more are near. |
| **Wetness** | 0 dry, 1 soaked: darker, glossier ground and leaves. |
| **Puddles** | How much of the wet ground's low, flat spots holds standing water: 0 none, 1 every hollow. |
| **Falling** | Nothing, Rain, Snow, or Rain and snow together, drawn as particles round the camera. It falls in from the sky above the box and stops under anything solid where **Shelter** is on. Overlapping volumes never double it; a higher-priority dry box carves it out. |
| **Rate** | How hard it falls: 0 nothing, 1 a downpour or a blizzard. Rain also sets how many drops stir the wet ground. |
| **Snow Share** | Rain and snow only: how much of what falls is snow, 0 all rain to 1 all snow, the rest rain. A sequence sweeping it from 0 to 1 turns the rain into snow, the two falling together on the way. |
| **Drop Size** / **Flake Size** / **Drop & Flake Size** | Times the realistic size: a few millimetres across a drop's streak, a centimetre or two a flake. |
| **Fall Speed** | Times the realistic terminal velocity: 8.5 m/s for rain, 1 m/s for snow. |
| **Trail Min** / **Trail Max** | Rain only. The length of each drop's streak as a multiple of the realistic default (1); every drop draws its own length at random between the two. Equal values give streaks all one length. |
| **Wind** | How much the scene's Wind node slants the rain and drifts the snow: 0 straight down, 1 with all of it. |
| **Sprite** | What each drop or flake looks like. **Built-in**: the engine's own streaks and flakes. **Tileset**: a tileset's atlas and grid, copied in, following later edits to the tileset. **Texture**: any texture cut into **Columns** x **Rows** cells over the whole image, the first **Frames** of them used. Each particle shows one random cell, or plays through them at **Frame Rate**. A rain cell's top is the end that leads as it falls. |
| **Snow** | 0 none, 1 thick: snow on flat ground and on what faces up on foliage. |
| **Snow Material** | What the landscape draws its snow with: a PBR material's colour, normal and roughness maps. Plants take its colour and roughness. None: flat white snow. |
| **Snow Tiling** | Metres per repeat of the snow material on the landscape. |
| **Snow Slope** | Degrees: ground steeper than this sheds its snow. |
| **Snow Breakup** | How much a noise breaks the snow's edge into patches: 0 a clean line, 1 ragged drifts. |
| **Shelter** | Covered ground and plants stay dry and free of snow: under a roof, an overhang, anything solid that casts a shadow from straight above. Off: the weather reaches everything in the box. |

A line above the fields says when the volume does nothing and why: disabled, dry, too far from the
camera, or over the volume cap. Lines below them say when what falls is not drawn: the viewport's
particle preview is off, or **Rain & Snow** is at 0 in the Renderer settings; and when Shelter is off
there, so rain falls indoors.

#### Water Volume

> **Experimental.** Water is new and still changing; its settings and bakes may change in a later version.

One body of water: a river, a lake, an ocean or a pool. A river joins other Water nodes by naming them
(**Flows from**, **Flows into**). What is in it floats by its **mass** against the water it displaces, a
river's current carries it downstream, and it rides the waves the wind gives the surface. The card's
fields and how water connects are in [Water](water.md).

#### Occlusion Volume

A box whose contents are not rendered while the camera cannot see the box; it draws nothing and
collides with nothing. Anything lying wholly inside it belongs to it — a light by its position — with
no parenting needed, and something poking out of the box is never hidden. The box cannot be seen when
it is off screen, behind the landscape, or behind what was drawn (a GPU occlusion query, so a room can
show its contents a frame late as you come round a door frame); with the camera inside, it is always
seen. Fit it to a room with its faces inside the walls, floor and ceiling — halfway into them is ideal,
so what stands on the floor or against a wall is wholly inside, and the box still hides behind the
walls' outer faces — and the room's contents are skipped whenever you cannot see into it. Drag its faces
in the viewport to fit it. Only deferred-shaded (PBR) geometry hides a box from the GPU query; glass
and other forward-shaded or transparent surfaces are seen through. The line under **Size** says what it did
last frame. It acts only with **Occlusion** at **+ Volumes** in
[Renderer settings › Optimizations](rendering.md#optimizations).

| Field | Meaning |
|---|---|
| **Enabled** | Off, the box hides nothing. |
| **Size** | Full extents of the box in metres, before the node transform. Drag its faces in the viewport to fit it. |

**Occlude** picks what it hides:

| Kind | What is skipped while the box is out of sight |
|---|---|
| **Models** | Static, skinned and cloth models inside it. |
| **Sprites** | Sprites and animated sprites. |
| **Particles** | Particle systems; a looping one also pauses its simulation. |
| **Lights** | Point and spot lights: they light nothing and render no shadow map. |
| **Decals** | Decals. |
| **Fluids** | Fluid volumes. |
| **Shadows** | The models' shadows. Off, its models are not drawn but still cast, for a shadow that falls out of the box into view. |

### Effects

**Particle System** — the effect asset it plays and how this instance plays it. See
[Particles](particles.md#in-a-scene).

#### Force Field

Pushes the particles of emitters that have the **Force Fields** module, and up to 16 fields act at once. **Force** picks what it does — **Wind** along the node's local +Y, **Radial**,
**Vortex** around local +Y, **Turbulence** or **Drag** — and **Shape** where: everywhere, a sphere or a
box (axis-aligned in the world), fading in over **Falloff** from its edge. Direction and axis come from
rotating the node, so there is no vector to type. See [Particles](particles.md#force-fields).

**Affects wind** makes it local wind as well: it joins the scene's [wind](#wind), so the foliage under it
bends, particles on **Scene wind** ride it and scripts read it. Its strength then reads as air speed
(m/s) — along +Y, toward the centre (negative is a blast outward), round +Y with a calm eye, or the speed
of its eddies — and a **Drag** field becomes a shelter, its strength the share of the wind it blocks.
Selecting it shows the wind field with its glyph: arrows, spokes in or out, a turning ring, eddies, or a
cross. The **Wind:** presets set it up; the first 8 such fields count.

| Field | Meaning |
|---|---|
| **Enabled** | Off, the field pushes nothing. |
| **Affects wind** | Also move the scene's air: foliage bends to it, Scene-wind particles ride it, and scripts read it with `windAt`. |
| **Force** | **Wind** along local +Y, **Radial** toward the centre, **Vortex** round local +Y, **Turbulence** (curl-noise swirl) or **Drag**. |
| **Strength** | m/s² (drag: per second), or the wind's speed. Moving the air: an air speed in m/s, or for a Drag field the share of the wind it blocks, 0 to 1. |
| **Frequency** | Turbulence's noise features per metre: lower is broader swirls. |
| **Shape** | **Global**, everywhere; a **Sphere**; or a **Box**, axis-aligned in the world. |
| **Radius** | The sphere's, in metres before the node scale. |
| **Half extents** | The box's, in metres before the node scale. |
| **Falloff** | The share of the shape, from its edge inward, over which the force fades in. |

#### Cloth

A rectangular panel that hangs, swings and blows in the wind: a cape, a banner, a flag.
It simulates while the scene plays (Play and Simulate) and shows its rest shape while you edit. The
panel hangs in the node's local XY plane, down its −Y, so placing and turning the node places it.
- **Width** and **Height** size it in metres; **Columns** and **Rows** set how finely it folds.
- **Held Edge**: **Top** for a cape or a banner, **Left** for a flag on its pole, **None** to let it
  fall.
- **Ride On**: **This node** holds the edge where the node is. Under a character, **Chest**, **Spine**,
  **Neck** or **Hips** carries it on that bone instead, so a cape follows the body through a roll.
- **Stiffness** resists stretching, **Bend** resists folding (silk at 0, canvas at 1), and **Damping**
  calms the swing. **Mass** is the whole panel's, in kilograms.
- **Wind Response** scales how hard the scene's [Wind](#wind) pushes it; 0 ignores it.
- **Collide With Character** keeps it outside the limbs of the character it hangs from, using the
  same capsules as its ragdoll. **Thickness** is how far it stays off them.

Its material is any PBR material, double-sided so both faces draw. The simulation costs a little CPU
time per cloth each frame; the Performance panel lists it under **Scene** as **cloth**.

| Field | Meaning |
|---|---|
| **Enabled** | Off, the cloth hangs at rest and does not simulate. |
| **Width** / **Height** | The panel's size, in metres. |
| **Columns** / **Rows** | How finely it folds. |
| **Held Edge** | **Top** for a cape or a banner, **Left** for a flag on its pole, **None** to let it fall. |
| **Ride On** | **This node** holds the edge where the node is; **Chest**, **Spine**, **Neck** or **Hips** carries it on that bone of the character above. |
| **Stiffness** | How much it resists stretching. |
| **Bend** | How much it resists folding: silk at 0, canvas at 1. |
| **Damping** | Calms the swing. |
| **Mass** | The whole panel's, in kilograms. |
| **Thickness** | How far it stays off the character's limbs. |
| **Wind Response** | How hard the scene's wind pushes it; 0 ignores it. |
| **Collide With Character** | Keep it outside the limbs of the character it hangs from, using its ragdoll's capsules. |

### Logic

**Character** — the body a controller drives. It turns a control intent into velocity and facing and never asks where
the intent came from, so the same character walks under a player, an AI or a script; control it with
a Controller node. Its section tunes movement: speeds, facing, turn-in-place, jump, and the three
values it publishes to its Animator, shown live while the scene runs. See
[Characters and controllers](../scripting/characters-and-controllers.md#character-tuning).

**Controller** — the driver that controls a Character and decides what it does, from player actions
or from a brain. See [AI agents](ai-agents.md#the-controller-inspector).

**Nav Mesh** — bake bounds, bake settings and the Bake button. See
[AI agents](ai-agents.md#navigation-meshes).

#### Instanced Model

Many copies of one model, placed by hand and drawn together (see
[Instanced Models](scene-authoring.md#instanced-models)).

| Field | |
|---|---|
| **Model** | The model every instance draws: picked from the list, or dropped from the Assets panel. The pencil opens it in the model editor. A model edited later reaches every instance. Skinned models cannot be instanced. |
| **Place**, **Paint**, **Erase** | The placing tools in the viewport: click to put one instance down, drag to scatter them, drag to take them away. |
| **Radius** | The Paint and Erase brush, in metres. |
| **Density** | How many instances Paint asks for in each square metre. |
| **Spacing** | No two painted instances closer than this, in metres. |
| **Size** | The size range new instances take, times the model's own. |
| **Random turn** | New instances turned at random about their up. |
| **Align to surface** | New instances stand up along the surface they are put on, not the world's up. |
| **Clear** | Remove every instance (a second click confirms). |
| **Break out** | The selected instances become placed copies of the model, each a node of its own. |
| **Cast shadows** | Whether the instances cast shadows. On by default. |
| **Cull distance** | Instances further than this from the camera are not drawn, in metres; 0 draws them at any distance. The node's Draw distance is this. |
| **Collision** | The one shape every instance stands in: none, or a box, cylinder or sphere shaped with **Edit…**. |

#### Start Point

Where the player starts. A Start Point is an Empty that names a template: when the scene starts (Play, or the
published application) it makes a copy of that template where it stands, facing its way. Only templates a player can be
made from are offered: ones holding a Controller with Source **Player** that controls a Character, a Character
Body 2D or a Vehicle inside the template. Every Start Point in a scene spawns, unless its **Spawn on start** is
off: then it waits until a script wakes it. See
[Spawning the player](../scripting/characters-and-controllers.md#spawning-the-player).

In the viewport, with the Studio icons on, it shows an arrow pointing down at the spot from just over the
player's head, and a disc on the ground as wide as the player. Both are **green** when the template fits there
and **red** when it would start inside something solid; grey while there is no template a player can be made
from (and in a 2D scene). Clicking the column the player would stand in selects the spawn.

What counts as solid is what the physics would collide with when the scene starts: every Collider with
**Simulate physics** on whose layers collide with the template's (including dynamic ones), plane colliders, and
the landscape. Triggers, meshes without a collider, and anything that starts dormant do not count. The test is
made a little smaller and a little higher than the template, so standing on a floor or against a wall is fine.
Near a cylinder's rim or a convex hull's edge it can call a near miss red.

| Field | |
|---|---|
| **Player** | The template the player is made from. A template that is gone, or no longer has a Controller a player drives, is shown as such until another is chosen. |
| **Status line** | Whether the template fits where the spawn stands, and what it would start inside when it does not. |

#### Sequence

A Sequence node plays a cinematic: a `.sequence` asset's tracks that move a camera along a path, cut
between cameras, animate properties of other nodes (a UI fade, the time of day, a light) and call script
methods at given moments. The node keeps its own copy of the sequence (a published application needs no library),
refreshed whenever the asset is saved. Play it from a script with `App.playSequence('Name')` or
`node.play()`; while it plays it owns what it drives, and `stop()` puts all of it back. See
[Sequencer](sequencer.md) and [Sequences](../scripting/scene-and-app.md#sequences).

| Field | |
|---|---|
| **Timeline** | The sequence asset it plays, its length and tracks. **✎** opens it in Sequencer mode, **✕** unlinks it (the copy keeps playing). Unlinked: pick one, drop one from the Assets tab, or **Edit in Sequencer** to make the copy an asset. |
| **Autoplay** | Start playing on the first frame of Play or of the published application. Never while editing. |
| **Slot rows** | One per slot: this scene's node for it, overriding the node the sequence was authored against (shown in brackets), which in turn wins over the slot's name path. |

### 2D

**Sprite** — tileset plus one tile, chosen from a tile grid.

**Animated Sprite** — an ordered tile list (drag a rectangle over the atlas), or the tile's own
animation metadata; fps and loop.

**Appearance** — tint, opacity, blending. **Tileset** — which tileset a sprite uses.

**Tilemap** — grid kind, cell width and height, entity layer, collision depth.

All four are described in full in [Tilemaps and 2D](tilemap-2d.md#sprites).

### Terrain

**Landscape** — the terrain's **structure**: size, resolution, chunk quads, paint resolution, and
heightmap import/export. The brushes are in [Landscape mode](terrain.md), not here.

### Audio

**Sound** — emitter behaviour: spatial or ambient, volume multiplier, loop, and for a spatial sound
its **Falloff**. The sample's own settings (loudness, loop points, fades, bus, effects) live in the
[sample editor](audio.md). See [Sound nodes](audio.md#sound-nodes).

**Video** — the video it plays and a **Preview**, where it shows its picture on its parent, playback, its
**Sound** (bus, volume, spatial) and **Falloff**. See [The Video card](video.md#the-video-card).

### UI

One editor for every UI type, in three parts: the element's own fields (titled **Canvas** on a root,
**Element** on anything else), **Anchor & Rect** (not on a root), and **Appearance**. See [UI](ui.md).

## Materials

The material editor is reached from a model node's material slot, or by opening a `.mat` asset.
Shader modes: **Basic**, **Blinn-Phong**, **PBR**, **Cel (toon)**, **Custom (shader)**.

Sections, depending on the shader: Colors (diffuse, specular, ambient, emission, shininess,
opacity), Properties, Toon, Textures, UV Mapping, **Height** (height map, world-unit versus UV depth,
invert, clip-at-UV-border), Cutout, Wind, and Options (side, transparency, shadow casting, probe
participation, wireframe).

Full detail: [Models and materials](models-and-materials.md#the-material-editor).

## Node references

Several fields name another node — a camera rig's follow target, a controller's control, a
camera's focus target. These use a node picker rather than a text field, and they are remapped when
a template is instantiated so a copy points at its own parts.

## See also

[Scene authoring](scene-authoring.md) · [Physics](physics.md) · [Node types](../reference/node-types.md)
