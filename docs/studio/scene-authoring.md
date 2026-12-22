# Scene authoring

Building the scene tree: adding nodes, arranging them, selecting and moving them, making prefabs,
and seeing what is normally invisible.

## The hierarchy

A virtualized tree with per-type icons. You can:

- **rename** inline (names are validated),
- **toggle visibility** with the eye,
- **drag to re-parent**,
- **drop a node onto a placed template** to add it to that template (see [Adding a node to a template](#adding-a-node-to-a-template)),
- **drop new nodes, models, templates and scripts** onto a node to add them under it,
- **drag a node out onto the Assets panel** to save it as a template,
- **right-click** a node for everything else (see [Context menu](#context-menu)).

Selecting the tree's **root** shows [Scene settings](#scene-settings) instead of a node inspector.

A plain node's icon says what it is doing: the root has its own (a small tree on the ground), an empty node holding
others is a **group** (three circles in brackets: they move with it), and an empty one with nothing under it is a
circle.

A node picked in the viewport is shown in the tree (its parents opened, the list scrolled to it) and in the Graph view.
Each document tab keeps its own selection: going back to a tab selects what was selected there.

In a long tree the selected node's parents stay in reach:

- **Pinned parents**: once a parent's own row has scrolled up out of view, it is pinned at the top of the tree, above
  the rows, outermost first (the root never is). Click one to select it.
- **The parent arrow**: the selected row shows an up arrow in its parent's guide line. Click it to select that parent.

A name too long for the panel ends in "…", so a row's buttons (the eye, the template pen, the script and lock
glyphs) always stay in view.

### Icon colours

A node's icon is coloured by what the node is, and an asset's icon by the same rule, so a Sound node and the sound it
plays are the same pink wherever they appear: the tree, the graph view, the Add palette and menus, the viewport
icons, the node's card in the inspector, the [Assets](assets.md) panel and the document tabs.

| Colour | Category | Nodes | Assets |
|---|---|---|---|
| Pink | Audio | Sound, Reverb Zone, Listener, Footsteps, Music, Dialogue | Audio source, Sound, Music, Dialogue, Surface |
| Blue | Environment | Sky Light, Light Probe, GI, Exposure and Occlusion Volumes, Volumetric Fog, Skybox, Sky Atmosphere, Clouds, Landscape, Wind, Weather, Water, Fluid | Landscape Geometry, Landscape Material |
| The light's own | Lights | Lights (warm white in the Add palette) | — |
| Mint | Geometry & materials | Models and shapes | Model, Material, Material Instance, Texture, Image |
| Coral | Effects | Decal, Particle System, Sprite Effect, Force Field | Particle System |
| Steel | Physics | Collider, Trigger, Cloth, Vehicle, Wheel | — |
| Green | Logic | Empty, Character, Controller, Start Point, Nav Mesh | Script, AI Brain |
| Peach | Cameras & cinematics | Camera, Camera Rig, Sequence | Sequence |
| Gold | Animation | Face | Animation, Animator, Blend Space, Rig, Bone Mask, Pose, Face |
| Lime | 2D | Sprites, Tilemap, Camera 2D, Room, Parallax Layer, the 2D bodies, Light Occluder 2D | Tileset, Sprite Animation |
| Cyan | UI | Every UI element | — |
| Violet | Scenes & templates | A placed template | Scene, Template |

A light's icon follows its colour as you change it, from the inspector, a script, a Sequencer key or anywhere else,
brightened so a dim or deep-coloured light still reads. The Sequencer's audio, animation, script, foliage and camera
cut tracks wear the same colours.

### Context menu

Right-click a node in the tree, a card in the graph view, or a node in the viewport (a right-click that does not
drag: a right drag pans) for what can be done to it. A node you right-click outside the selection is selected
first; inside it, the menu acts on the whole selection. Right-click empty space in the panel to add a node at the
top level, paste, or open and close every row. A row that cannot be used says why in its tooltip.

The menu opens short: **Rename**, **Duplicate**, **Copy**, **Paste** and **Delete**; **Swap with parent** and
**Group under new node** (and, on models, **Add convex hull** or **Group under collider and add convex hull**; on
placed copies of a model, **Merge into Instanced Model**; on an Instanced Model with instances selected, **Break out
instances**);
**Frame in viewport** and **Hide** or **Show**. The last row, **More options**, shows the rest in its place (the
number beside it says how many), and the menu stays open. In a template's tab, **Eject from template** follows
Delete.

Every move keeps where each node stands in the world, and each action is one undo step.

| Action | What it does |
|---|---|
| **Swap with parent** | The node takes its parent's place, and the parent goes under it as its last child. The parent keeps its other children and the node keeps its own. Not when the parent is the root, or a placed template (or inside one). |
| **Group under new node** | A new empty node where the first selected node stood, with the selected nodes moved under it. Its name is ready to type. **Ctrl+G**. |
| **Add convex hull** | On models under a Collider: one convex hull covering just those models, in that Collider, at Very High definition. See [Shapes](physics.md#shapes). |
| **Group under collider and add convex hull** | On models under no Collider: a new static Collider where the first of them stood, with them moved under it and a convex hull of them in it. Its name is ready to type. |
| **Merge into Instanced Model**, **Convert to Instanced Model** | On placed copies of one model: one [Instanced Model](#instanced-models) of it in their place, an instance where each copy stood. Each copy must be the model alone (no children, script or template of its own), scaled evenly, under one parent. |
| **Break out instances** | On an Instanced Model with instances selected: placed copies of its model where they stand, each a node of its own (for a script, children, its own material), and the instances gone. |
| **Move to top level** | The nodes go under the root, after its last child. |
| **Add child** | A node from the [Add catalog](#the-add-catalog), under this one. |
| **Rename** | Rename the node in place. **F2**. |
| **Duplicate** | A copy of each node right after it, numbered (`Crate 2`), with new ids. A copy of a placed template stays a placement of it, with its overrides. **Ctrl+D**. |
| **Copy**, **Cut** | The nodes, with everything under them, onto Studio's clipboard. **Ctrl+C**, **Ctrl+X**. |
| **Paste**, **Paste as child** | The clipboard's nodes after this one, or under it. Pastes into another scene or template too. **Ctrl+V**. |
| **Delete** | Delete the nodes. **Del**. |
| **Eject from template** | In a template's tab: take the node out of the template and put it in the open scene. See [Ejecting a node](#ejecting-a-node). |
| **Select children**, **Select all below** | Select the node's children, or everything under it. |
| **Select same template**, **Select same model** | Select every placed copy of the node's template, or every placement of its model, in the open scene. |
| **Copy transform**, **Paste transform** | Keep where the node stands in the world, how it is turned and its scale; put the selected nodes there, turned and scaled the same, even under other parents. One undo step. **Ctrl+Shift+C**, **Ctrl+Shift+V**. |
| **Align** | Line the selected nodes up with the one clicked: their centres on X, Y or Z, or their bottoms or tops. One undo step. |
| **Distribute** | Space three or more nodes evenly along X, Y or Z, between the two furthest apart (which stay). One undo step. |
| **Isolate**, **End isolation** | Draw only the selection (with the scene's lights and sky) until you end it. **Shift+H**. |
| **Lock in viewport**, **Unlock in viewport** | A locked node is never picked in the viewport: clicks, boxes and right-clicks go through it to what is behind. The Scene panel still selects it, and its row shows a padlock (click it to unlock). Kept with the scene. |
| **Frame in viewport** | Bring the node to the middle of the view. **F**. |
| **Hide**, **Show** | Turn the nodes off or on in Studio, as the eye does. One undo step, however many. **H** in the viewport. |
| **Expand all below**, **Collapse all below** | Open or close the node's row and every row under it. |
| **Edit template**, **Make variant**, **Editable children**, **Revert to template**, **Unpack template** | On a placed template: open the template, save this copy as a [variant](#template-variants) of it, open its inside for editing ([Editable children](#editable-children); **Lock children** closes it), drop everything it changed, or turn it into plain nodes with no link to the template. |
| **Save as template** | A template from the node, with its children, assets and scripts, as dropping it on the Assets panel makes. |
| **Create script**, **Edit script**, **Detach script** | The node's behavior script. |
| **Copy node path** | The node's name path from the root (`Player/Camera Rig/Camera`) to the clipboard, as `getChildByName` reads it. |
| **Export as glTF…** | The selected nodes and everything under them as one `.glb`, for another tool to open (see [Export as glTF](models-and-materials.md#export-as-gltf)). On the root: the whole scene. |

Duplicate, Copy, Cut, Paste, Group under new node and Swap with parent are in the **Edit** menu too, for the
selection. Their keys act in the Scene panel and in the viewport, never while you type in a field, and Copy and
Cut leave selected text alone.

### Graph view

The graph button beside **Filter nodes** switches the panel between the tree and a **graph view**: the same
hierarchy drawn top-down as cards, a parent above its children. A run of children that have no children
of their own stacks into one column, so a root with forty leaves stays narrow enough for the side panel.
The panel remembers which view you last used.

Everything the tree does works in the graph too:

- the **filter**, which shows each match and its ancestors in both views;
- **selection**, kept in step with the viewport. Ctrl/⌘-click adds to it, and the **arrow keys** move to the nearest card in that direction;
- **rename** (double-click or F2) and **delete** (Delete or Edit ▸ Delete);
- the **eye**, **script** and **template** buttons, and **collapse** with the chevron. A collapsed card shows how many nodes it hides, and collapsing a node in one view also collapses it in the other;
- **drag to re-parent or re-order**. Dropping on the middle of a card makes the node its last child. Dropping on its edge places the node before or after it: the left or right edge of side-by-side cards, the top or bottom edge of stacked ones;
- drops of **new nodes and scripts** onto a card, and **dragging a card out** onto the Assets panel or a node field.

Drag the empty canvas to pan, scroll to zoom, and use the corner buttons to zoom or fit the whole graph.

## The Add catalog

Two palettes: **Scene Elements** in scene mode (and while painting a landscape or a tilemap), **UI
Elements** in UI mode, and both while you edit a template. Each is one list of every element it offers, under a
heading per category, with a rail of the categories down its left: a category's button scrolls the list to it, and
the rail lights the category the list is in. An element's icon has the colour of the node it adds, as the scene tree
will show it. Hover an element for what it is (F1 opens its row below).

- **Search** — the field over the list finds elements in every category at once: by their name, or by their
  category's name ("lights" lists every light). The best match comes first and is what **Enter** adds; the arrow keys
  move through the matches, **Esc** clears the search, and **Ctrl+F** anywhere in the palette goes to the field.
- **Recent** — the last eight elements you added, from a palette, an Add menu, a drop or the command palette (not
  what the agent adds), listed first and ranked first in a search. Right-click one to take it out.
- **Favourites** — the elements you pin: right-click an element, then **Add to Favourites** (and **Remove from
  Favourites** to unpin it). They are listed after Recent, on every project.

Every entry can be **clicked** — which parents it under the current selection — or **dragged** into
the tree or the viewport. A dragged entry lands at the point under the cursor unless it is marked
not placeable. Clicked with nothing selected, a new node lands where a drop at the middle of the view
would (on a surface, on the ground, in the [2D view](tilemap-2d.md#the-2d-view) on the tilemap's plane), so it is
where you are looking; a child of a selected node starts on its parent instead.

The palette follows the view. In the [2D view](tilemap-2d.md#the-2d-view) it offers the [2D](#2d) category first
and nothing that only a 3D scene uses (meshes, skies, 3D colliders, the sun), and what it makes is made for 2D: a
sprite lies flat in the plane, a Camera 2D takes the project's pixels per unit. In the 3D view the 2D-only nodes
are left out. Each view remembers where its list was.

### Logic

The nodes a scene's logic hangs on: empty holders, the character, driver and navigation mesh that AI and
player characters are built from, and where the player starts. Colliders and triggers are in [Simulation](#simulation),
and a 2D scene's in [2D](#2d).

| Entry | What you get |
|---|---|
| **Empty** | A bare node: a transform, children, somewhere to hang a script. |
| **Character** | The body a controller drives, standing in a [Collider](physics.md#character-setup) that holds its capsule (mass 1, no friction, no tipping). The Character is what gets selected. |
| **Controller** | The brain that drives a character: the player's input or an AI's decisions. Point it at a Character; see [Controller](node-inspector.md#logic). |
| **Start Point** | Where the player starts: names a template a player drives and makes a copy of it there when the scene starts. Its arrow and disc show green where the template fits, red where it would start inside something. See [Start Point](node-inspector.md#start-point). |
| **Nav Mesh** | The walkable surface AI characters find their way on, baked inside a `20 × 10 × 20` box. See [Navigation meshes](ai-agents.md#navigation-meshes). |
| **Sequence** | Plays a cinematic: a `.sequence` asset's camera paths, cuts, property animation and script calls, edited in [Sequencer mode](sequencer.md). |
| **Face** | A character's face: put it under the character's root, and it moves the morphs and face bones of every model under that root as one face, blinks and looks. See [Faces](faces.md#the-face-node). |

> The Nav Mesh box defaults to a real size rather than the class default of "whole scene", so a node
> you just added shows its volume and cyan preview immediately. Scenes saved before volumes existed
> stay unbounded.

### Cameras

What the application is seen through. The first active camera a scene starts with is the one the player sees.

| Entry | What you get |
|---|---|
| **Perspective** | A camera that sees in perspective, as an eye does: far things are smaller. Field of view, clip planes and depth of field are in its [Camera](node-inspector.md#camera) card. |
| **Orthographic** | A camera with no perspective: things keep their size however far they are. For top-down, isometric and side views. |
| **Physical** | A camera set as a real one is: a full-frame sensor and a 35 mm lens, with a manual exposure for a sunny day (f/8, 1/500 s, ISO 100). Its angle of view, exposure, depth of field and motion blur follow from its sensor, lens, aperture, shutter and ISO. See [Physical Camera](node-inspector.md#physical-camera). |
| **Wide** | A camera that sees more than a flat picture holds: a 180° fisheye to start with, or a panorama or the whole 360°. It draws the scene several times over. See [Wide Camera](node-inspector.md#wide-camera). |
| **Camera Rig** | A third-person camera boom, with its perspective camera child already attached: it follows a target, orbits it, and keeps out of walls. See [Camera Rig](node-inspector.md#camera-rig). |

### Lights

The lights of a scene, in real units (lux and lumens). The sky's own light is the Sky Light.

| Entry | What you get |
|---|---|
| **Directional** | The sun: parallel light from one direction over the whole scene, casting the shadows of everything it reaches. |
| **Point** | A bulb: light from one point in every direction, fading with distance. |
| **Spotlight** | A torch or stage light: a cone of light from one point. |
| **Area** | A glowing panel, facing down as a ceiling light does: soft light from a whole rectangle, with soft shadows. |
| **Sky Light** | Lights the scene with the sky itself, so a surface facing up takes the zenith's colour and one facing a sunset its glow. Scene-wide, so it is not placed. See [Sky Light](node-inspector.md#sky-light). |

### Audio and video

Sound in the world, the music and the spoken lines, and video. See [Audio](audio.md) and [Video](video.md).

| Entry | What you get |
|---|---|
| **Spatial Sound** | A sound that comes from where it stands: heard louder near it and from its side. See [Sound nodes](audio.md#sound-nodes). |
| **Ambient Sound** | A sound that fills a `10 × 4 × 10` area, heard the same everywhere inside it and fading over 2 m at its edge: a forest, a room's hum. See [Area](audio.md#area). |
| **Video Screen** | A screen 1 m tall, 16:9, standing where you drop it: a quad whose glow is a video, with a Video under it that plays it and whose sound comes from the screen. Pick its video in the Video card, or drop a video from the Assets panel to make one already playing it. See [Video screens](video.md#video-screens). |
| **Video** | A video playing on its own: its picture a texture any material can show, its sound heard the same everywhere (a cutscene's soundtrack). Not placed. See [The Video card](video.md#the-video-card). |
| **Reverb Zone** | A `10 × 4 × 10` box whose echo every sound heard inside takes on: a room, a cave, a hall. See [Reverb zones](audio.md#reverb-zones). |
| **Listener** | Where sounds are heard from, instead of the camera. See [Listener](audio.md#listener). |
| **Footsteps** | Plays the steps of the characters under it, the sound picked by the surface each foot lands on. See [Footsteps](surfaces.md#footsteps-node). |
| **Music** | Plays a music asset's tracks and moves between them as the application asks. Scene-wide, so it is not placed. See [The Music node](music.md#the-music-node). |
| **Dialogue** | Plays a dialogue asset's lines, with captions. See [The Dialogue node](dialogue.md#the-dialogue-node). |

### 2D

The pieces of a 2D scene: its sprites and tilemaps, its camera and rooms, its bodies and triggers. The 2D view
shows this category first. In the 3D view it holds the sprites and tilemaps a 3D scene draws too.

| Entry | What you get |
|---|---|
| **Sprite** | One picture from a tileset: flat in the plane in the 2D view, facing the camera in the 3D one. It shows nothing until a tileset is picked. See [Sprite](tilemap-2d.md#sprite). |
| **Animated Sprite** | A sprite that plays clips of frames from a tileset (12 frames a second, looping). See [Animated sprite](tilemap-2d.md#animated-sprite). |
| **Tilemap** | A grid painted with tiles: orthogonal, 1 × 1 cells, one "Ground" layer. In a 2D scene, no 3D colliders and the project's sprite order. See [Tilemaps](tilemap-2d.md#tilemaps). |
| **Camera 2D** | The 2D camera, at the project's pixels per unit: sized in art pixels, it follows a node through rooms. 2D view only. See [2D cameras and rooms](tilemap-2d.md#2d-cameras-and-rooms). |
| **Room** | One `30 × 17` screen of a 2D world, which a Camera 2D keeps inside. 2D view only. See [Room](tilemap-2d.md#room). |
| **Parallax Layer** | A backdrop sprite that moves with only part of the camera's travel, so it seems far away. 2D view only. See [Parallax Layer](tilemap-2d.md#parallax-layer). |
| **Character Body 2D** | A 2D character's box and its walking, jumping and falling. 2D view only. See [Character Body 2D](tilemap-2d.md#character-body-2d). |
| **Collider 2D** | A 2D box: static, or falling onto the tilemaps and other colliders when it has mass. 2D view only. See [Collider 2D](tilemap-2d.md#collider-2d). |
| **Light Occluder 2D** | A shape that blocks 2D lights that Cast Shadows: put one over a wall, a pillar or a ledge. Draws nothing in the application. 2D view only. See [Light Occluder 2D](tilemap-2d.md#light-occluder-2d). |
| **Rectangle**, **Rounded Rectangle**, **Ellipse**, **Capsule 2D**, **Ring 2D**, **Star 2D**, **Regular Polygon**, **Free Polygon** | A flat shape with a fill, an outline, 2D light and collision. 2D view only. See [Shape 2D](lines-trails-shapes.md#shape-2d). |

The **Trigger** is here in the 2D view as well, a 1 × 1 box there (see [Trigger 2D](tilemap-2d.md#trigger-2d)); in
the 3D view it is in [Simulation](#simulation).

### Primitive Geometries

Simple shapes to build and test with, each a model with the default material: PBR, white, roughness 0.5. The
flat ones are drawn on both sides. Their sizes, segments and more are in their [Shape](node-inspector.md#shape) section.

| Entry | What you get |
|---|---|
| **Cube** | A 1 m cube. |
| **Rounded Cube** | A 1 m cube with its edges and corners rounded off, 10 cm round. |
| **Sphere** | A ball 1 m across. |
| **Geodesic Sphere** | A ball 1 m across made of near-equal triangles, which shades and deforms more evenly than Sphere's. |
| **Hemisphere** | Half a ball, 1 m across and 0.5 m tall, on a flat base. |
| **Capsule** | A pill 1 m tall: a 0.5 m cylinder with half-spheres on its ends. |
| **Cylinder** | A cylinder 1 m across and 1 m tall. |
| **Cone** | A cone 1 m across its base and 1 m tall. |
| **Frustum** | A cone with its top cut off: 1 m across the base, 0.5 m across the top, 1 m tall. |
| **Torus** | A ring, like a doughnut, 1 m across. |
| **Pyramid** | A four-sided pyramid on a 1 m square base, 1 m tall. |
| **Triangular Prism** | An upright prism on a triangle with 1 m sides, 1 m tall. |
| **Hexagonal Prism** | An upright prism on a hexagon 1 m across its corners, 1 m tall. |
| **Tetrahedron** | Four triangles: the smallest solid with flat faces. Its corners touch a ball 1 m across. |
| **Octahedron** | Eight triangles, like two pyramids base to base. Its corners touch a ball 1 m across. |
| **Dodecahedron** | Twelve pentagons. Its corners touch a ball 1 m across. |
| **Icosahedron** | Twenty triangles. Its corners touch a ball 1 m across. |
| **Quad** | A flat 1 m square, drawn on both sides. |
| **Circle** | A flat disc 1 m across. |
| **Ring** | A flat disc 1 m across with a hole half as wide. |
| **Triangle** | A flat triangle. |
| **Line** | A line through points you drag in the viewport. In a 2D view it is with the 2D shapes. See [Line](lines-trails-shapes.md#line). |

### Complex Geometries

Unit-size blockout shells for laying a level out, and a few shapes to dress it with. Set one's size, steps or openings
in its [Shape](node-inspector.md#shape) section to fit the space; put it under a Collider to make it solid.

| Entry | What you get |
|---|---|
| **Instanced Model** | Many copies of one model, placed by hand and drawn together in a few draws. Pick the model in its card, then place copies with its tools. See [Instanced Models](#instanced-models). |
| **Ramp** | A wedge rising 1 m over 1 m. |
| **Corner Ramp** | A wedge rising towards one corner, for the corner of two ramps. |
| **Stairs** | A flight of 8 steps, 1 m wide, deep and tall. |
| **Spiral Stairs** | 12 steps winding round a centre column, 1 m tall. |
| **Quarter Pipe** | A curve sweeping up from the floor to a flat deck: 1 m wide and deep, 0.8 m tall. |
| **Arch** | A rounded doorway. |
| **Doorway** | A 1 m square wall, 10 cm thick, with a door cut through it to the floor. |
| **Window Wall** | A 1 m square wall, 10 cm thick, with a window through its middle. |
| **Curved Wall** | A quarter of a round wall, 1 m tall, curving 1 m along each side. |
| **Column** | A round pillar 1 m tall on a square plinth, under a square capital. |
| **Hollow Box** | A 1 m box with walls but no inside: a room to block out. |
| **Tube** | A hollow cylinder: a pipe, a tunnel, a well. |
| **Pipe Bend** | A pipe turning a corner, a quarter of a ring. |
| **Ladder** | Two rails and six rungs, 1 m tall. |
| **Railing** | Three posts under a top rail, 1 m long and 1 m tall. |
| **Spring** | A coil of four turns, 1 m tall. |
| **Torus Knot** | A tube that loops through itself, a trefoil about 1 m across. |
| **Gear** | A gear wheel 1 m across with twelve teeth and an axle hole. |
| **Star** | A five-pointed star 1 m across, 20 cm thick. |

### Environment

The world around the level: the sky, its light and clouds, the terrain, and the volumes that tune how
the scene is lit and culled. The wind, the weather and water are in [Simulation](#simulation).

| Entry | What you get |
|---|---|
| **Skybox** | A sky drawn from six images, the faces of a cube round the world, or from one 2:1 panorama (its card's **Panorama**: a texture of the project, which the renderer wraps onto the cube and the scene saves by id; a Poly Haven HDRI brought in makes one beside its faces). A Sky Light lights the scene from either. Scene-wide, so it is not placed. **Removes any Sky Atmosphere.** **Add ▸ Data ▸ Skybox (Data Binding)** makes one whose panorama a record names while the application runs ([Assets from data](data.md#assets-from-data)). |
| **Sky Atmosphere** | A physically based sky that follows the sun, with air and fog presets. Scene-wide, so it is not placed. **Removes any Skybox.** |
| **Light Probe** | Captures the light and reflections round it for what is inside its `10 × 10 × 10` box: a room's own reflections. See [Light Probe](node-inspector.md#light-probe). |
| **Exposure Volume** | A `10 × 10 × 10` box with its own exposure while the camera is inside. Overrides nothing until a field or preset is picked. |
| **GI Volume** | A `10 × 4 × 10` box of probes that light what is inside with the light bounced off the scene: a room lit through its door. See [GI Volume](node-inspector.md#gi-volume). |
| **Volumetric Fog** | A `20 × 6 × 20` box of mist the sun, torches and sky light scatter into. Size it with the face handles; the presets set the medium. |
| **Clouds** | Clouds that the sun lights and shadows, drifting over the whole sky. Scene-wide, so it is not placed. See [Volumetric Clouds](node-inspector.md#volumetric-clouds). |
| **Landscape** | A terrain to sculpt and paint: 200 m across, 129 × 129 heights, drawn in chunks. Scene-wide, so it is not placed. |
| **Occlusion Volume** | A `4 × 3 × 4` box whose contents are skipped while you cannot see it. Fit it inside a room's walls. |

Skybox and Sky Atmosphere are mutually exclusive: they are two answers to the same question.

### Effects

Things that are drawn on top of the world rather than being part of it: projected decals, particle
effects, and the force fields that push particles around.

| Entry | What you get |
|---|---|
| **Decal** | A material projected straight down onto what is under it, inside a `2 × 1 × 2` box: a stain, a crack, a painted line. |
| **Particle System** | Starts with the default effect (soft rising puffs) so it is visibly doing something; **Create asset** on its slot turns that into a reusable `.vfx`. |
| **Sprite Effect** | Plays a [sprite effect](sprite-effects.md) where it stands: pick one in its slot, or drag one from the Assets panel onto the viewport instead. |
| **Force Field** | A spherical vortex that pushes the particles of emitters with the Force Fields module. |
| **Trail** | A ribbon left behind by the node it is under, or the surface a blade sweeps, with presets for engines, swords, smoke and more. See [Trail](lines-trails-shapes.md#trail). |

> **Decals land on PBR surfaces.** A decal's colour, normal and roughness only reach deferred-shaded
> surfaces: PBR meshes (every freshly added primitive and complex geometry among them), landscapes,
> foliage and deferred custom materials. A Blinn-Phong or Cel material is shaded forward and takes
> only the decal's emissive. The full list of limits is in
> [Node types](../reference/node-types.md#decalnode--decal).

### Simulation

What the physics, the wind and the weather move: the bodies and sensors of a 3D scene, and the volumes and
cloth they act on. A 2D scene's are in [2D](#2d).

| Entry | What you get |
|---|---|
| **Collider** | A [rigid body](physics.md#collider): a static 1 m box until you give it mass and fit its shapes. What you put under it moves with it, so a crate's model is its child, and a [Character](physics.md#character-setup) stands in one holding its capsule. |
| **Trigger** | A sensor: a 1 m sphere in a 3D scene, a 1 × 1 box in a 2D one. The same node acts as either, by the scene it is in. See [Trigger](physics.md#trigger). |
| **Water Volume** | One body of [water](water.md), experimental: an oval lake, 24 × 16 m, to start with. Its **Water body** card makes it a river, an ocean or a pool, and a river's **Flows into** runs it into another Water node. What is inside floats, and what moves through it ripples the surface. |
| **Wind** | The wind for the whole scene, which plants sway in where their material asks for it. Scene-wide, so it is not placed. |
| **Weather** | A `40 × 20 × 40` box of rain or snow on the landscape and the plants inside it, and falling through it if you ask (**Falling**). Size it with the face handles; the presets set the weather. |
| **Cloth** | A cloth that hangs, swings and blows in the wind, experimental: a 0.9 × 1.2 m banner held along its top edge. Under a character, set **Ride On** to make it a cape. |
| **Vehicle** | A 1200 kg box [chassis](vehicles.md) (a Collider, no mesh) holding an empty Vehicle. Add its wheels and choose its drive from the Vehicle's Properties; the meshes are yours. |
| **Joint** | A [joint](joints.md): a Hinge holding the selected Collider to the world, where the node is, its axis the node's X. Choose its Type, and **Connected to** another Collider to join the two. |

### Data

What brings the world outside the application into it: readings from sensors, machines and services
([Live data](data.md)).

| Entry | What you get |
|---|---|
| **Point Cloud** | A scanned site or survey: pick its point cloud asset in its card, or drop the asset from the Assets panel instead. Its points stream in as the camera needs them ([Point clouds](point-clouds.md)). |
| **Gaussian Splats** | A place or object captured from photographs: pick its splat asset in its card, or drop the asset from the Assets panel instead ([Gaussian splats](splats.md)). |
| **Volume Scan** | A CT, MRI or other 3D scan, with its labels: pick its volume scan asset in its card, or drop the asset from the Assets panel instead ([Volume scans](volume-scans.md)). |
| **Map Tiles** | A real place, up to 50 km round a latitude and longitude: satellite or aerial pictures on its relief, read as the camera needs them ([Map tiles](map-tiles.md)). |
| **Model (Data Binding)** | An empty model with a Data Binding under it: a live record names the `.glb` (or template) it shows while the application runs ([Models from data](models-and-materials.md#models-from-data)). |
| **Element Model (Data Binding)** | An empty Element Model with a Data Binding under it: a live record names the BIM model it shows while the application runs, an element file, an IFC file, a template or one of the project's Element Models ([Models from live data](elements.md#models-from-live-data)). |
| **Skybox (Data Binding)** | A Skybox with a Data Binding under it: a live record names the panorama it shows while the application runs, a texture of the project or an image at an address ([Assets from data](data.md#assets-from-data)). **Removes any Sky Atmosphere.** |
| **Data Binding** | Under the selected node: it writes a field of a live data source into one of the node's properties each time a reading arrives (a colour, a level, a light, a text). Pick its **Source**, **Field** and **Property** in its card; **Writes to** ▸ Matching nodes colours a whole floor of rooms, each by its own sensor. |

### UI — Layout

The roots and containers a UI is laid out with.

| Entry | What you get |
|---|---|
| **Canvas** | The root of a screen-space UI: the HUD and menus drawn over the application. Not placed. |
| **World UI** | The root of a UI that stands in the world, pivoted at its bottom centre: a name over a head, a sign. |
| **Column** | Lays its children out one under another. See [Column and Row](ui.md#column-and-row). |
| **Row** | Lays its children out side by side. See [Column and Row](ui.md#column-and-row). |
| **Spacer** | Empty room that pushes its neighbours apart in a Column or Row. See [Spacer](ui.md#spacer). |
| **Grid** | Lays its children out in cells of one size, row by row: an inventory. See [Grid](ui.md#grid). |
| **Scroll** | A view of more than fits, scrolled by the wheel and the focus: a list. See [Scroll](ui.md#scroll). |
| **List** | A scrolling list of entries a script fills from data, each a copy of a template: an inventory, saves, a shop. See [List](ui.md#list). |

### UI — Elements

The visible pieces of a UI.

| Entry | What you get |
|---|---|
| **Panel** | A plain box that holds other elements; its colour, border and corners are in [Appearance](ui.md#appearance). |
| **Text** | A line or block of text. See [Text](ui.md#text). |
| **Image** | A picture. See [Image](ui.md#image). |
| **Button** | A control to press, which calls its node's `onPress`. See [Button](ui.md#button). |
| **Video** | A video playing in a `320 × 180` box: a menu's moving background, a clip in a tutorial. See [Video](ui.md#video). |

### UI — Widgets

Interactive controls with a value.

| Entry | What you get |
|---|---|
| **Progress** | A bar that fills to show a value: health, loading. See [Progress](ui.md#progress). |
| **Slider** | A bar with a handle the player drags to pick a value. See [Slider](ui.md#slider). |
| **Toggle** | A switch that is on or off. See [Toggle](ui.md#toggle). |
| **Text Input** | A box the player types into. See [Text Input](ui.md#text-input). |
| **Key Capture** | A controls menu's "press a key" row: shows an action's key and rebinds it. See [Key Capture](ui.md#key-capture). |

### UI — Presets

Small trees of the pieces above, laid out and named, to start a screen from.

| Entry | What you get |
|---|---|
| **Menu Screen** | A Canvas set up as a [screen](ui.md#screen-stack) that pauses the application and closes on Cancel, hidden until a script opens it with `UI.screens.push`: a dimmed backdrop and a centred panel with a title and Resume, Options and Quit buttons in a Column. |
| **Dialog** | A centred panel with a message and Cancel and OK buttons in a Row. |
| **Labelled Slider** | A Row with a label and a slider filling the rest: a settings line. |
| **Labelled Toggle** | A Row with a label and a toggle. |
| **Labelled Bar** | A progress bar with its label over it: health, stamina, loading. |

A UI element added from the palette, a menu or a drop outside any UI root goes into the first screen
Canvas of the scene or template being edited (never a World UI, a nested Canvas or one inside a locked
placed copy), or a new Canvas made at the top of the document. Add child under a UI element offers only
UI elements. Dragging an element in the Scene tree, or pasting it, can still put it under a node that is
not UI, where it does not lay out.

## Selecting and moving

**Camera:** left-drag orbits, right-drag and middle-drag pan, wheel zooms (in Landscape mode, where the left
button paints, middle-drag orbits instead). The wheel zooms toward what the pointer is over, easing there, and slows
as it closes in, so it never flies past a small thing close to the camera (Options ▸ Studio ▸ Viewport ▸ Zoom to the
cursor turns this off). The pointer is only captured past a small threshold, so a click still selects. Hold
**Shift** to fly, pan and zoom faster (Options ▸ Studio ▸ Viewport ▸ Shift speed-up).

**Scale bar:** bottom-right of the view in the scene and a template, a ruler shows how long a length on screen is in
metres, at the depth of what the middle of the view shows. It changes as you zoom, so something made at the wrong
scale shows itself even with the grid hidden. In a split view it sits in the pane being edited.

**Selection:** click to select, click empty space (the sky included) to deselect. Template instances
select as one object (unless their [Editable children](#editable-children) is on), and the outline goes round all of it: every model and sprite in the instance, so
a template made of two models is outlined as one shape. Click a selected instance again to select the part under the
pointer, and then any other part of it with one click; the hover card names the parts too while the instance or one
of its parts is selected. A part selected this way can be looked at, not changed: its properties are read-only, it
gets no move gizmo, and the Scene panel opens the instance down to it, its insides greyed (they cannot be renamed,
dragged or dropped onto). A click outside the instance selects instances whole again. Terrain and tilemaps use analytic pickers — a
tilemap only registers a hit where a tile is actually painted — and a sprite is picked only where its image
is drawn, so a click on its empty corners goes through to what is behind it.

**Hover cards:** rest the pointer still on something in the scene or a template for 1 s, and what a click there would
select is outlined thin, with a card beside the cursor. The card shows:

- its name, with its type in the colour of its icon;
- for a placed template copy, the template it is a copy of (and the template that one is a variant of), how many of
  its nodes the copy changed, whether its Editable children is on, and the values of the properties its template
  exposes;
- for a node inside a copy, which copy it is in;
- its script, when it has one;
- its parent (unless it hangs from the top of the tree) and how many children it has.

Moving the pointer, a click, the wheel or a key closes it. Options ▸ Studio ▸ Viewport ▸ Hover cards turns the cards
off or changes how long the pointer rests first.

**Several nodes:** **Ctrl+click** (⌘ on a Mac) adds a node to the selection or takes it out, and **Shift+click**
adds it, in the viewport as in the Scene tree and graph; with either held, a click on empty space leaves the
selection alone. **Ctrl+drag** draws a box: everything inside it (by the middle of what it draws, or by its icon)
joins the selection. **Ctrl+A** selects everything at the top level, and **Esc** in the viewport deselects all.
The three stay in step: a node added in the viewport is selected in the Scene panel too. Every selected node is
outlined; the last one clicked, the one Properties shows and the gizmo hangs on, in the brighter orange, the
others in a darker one. The menus, Delete and the Ctrl shortcuts act on the whole selection.

**Keys in the viewport** (while the pointer is over it or you last clicked in it, and nothing else has the
keyboard):

| Key | Does |
|---|---|
| **Delete** | Deletes the selected nodes, as one undo step. With a collision shape picked, deletes that shape instead. |
| **H**, **Alt+H** | Hides the selection, or shows it again when all of it is hidden; Alt+H shows again everything H hid since the scene opened. |
| **Shift+H** | Isolates the selection: only it is drawn, with the scene's lights and sky, until Shift+H again (or the chip at the top of the view, or another scene, or Play). Like H, it is Studio's view only: nothing of it is saved. |
| **End** | Drops each selected node straight down onto what is below it: the bottom of its bounds comes to rest on the first mesh, landscape or map under it (or rises out of one it is sunk into). One undo step. |
| **Home** | Frames everything in the scene, keeping the way the camera looks (View ▸ Frame All). |
| **=**, **-**, **Alt+0** | In an orthographic view (the [2D view](tilemap-2d.md#the-2d-view), a Top or Front pane): zoom in and out a step about the pointer, and show the art 1:1. |
| **Ctrl+1** … **Ctrl+9** | Keeps the camera's view under that digit, for this scene or template. |
| **1** … **9** | Takes the camera back to that view, with a short glide (at once with Animations off). The camera comes back level, so dragging to look round afterwards turns the way it always does. |
| **Alt+←**, **Alt+→** | The previous selection and the next one, like a browser's back and forward (also in the Scene panel, and Edit ▸ Previous Selection). |
| **Arrows**, **Shift+Arrows** | In the [2D view](tilemap-2d.md#moving-things-in-2d): nudge the selection one art pixel, or one cell, onto the grid. Holding an arrow is one undo step. |

All of these but the digits and the arrows, and the gizmo letters, Ctrl shortcuts and the command palette, can be changed in
**Options ▸ Studio ▸ Keyboard**.

**Saved views:** **View ▸ Saved Views** lists the views kept for the open scene or template (choose one to go
back to it), keeps the current one under a digit (**Save Current View**, where a digit already in use is marked)
and forgets them all (**Clear Saved Views**). It does what the digits do, from the menu or the command palette.

**View axes:** the gizmo in the bottom-left corner of a 3D view shows which way the world's X (red), Y (green) and
Z (blue) point from the camera; the filled discs are the positive ends. Click an end to glide the camera round to
look along that axis from that side (**Y** looks from above), round the selection at the distance the camera is from
it, or round the point 10 m ahead when nothing is selected. In a split view it shows in the pane being edited, and an
orthographic pane (Top, Front...) only shows it.

**Command palette:** **Ctrl+Shift+P** (or View ▸ Command Palette…) opens a box that finds, as you type, any menu
row, any action on the selection (the right-click menu's, More options included), any node the Add catalog makes
(added under the selection, or at the top level), the gizmo modes and switches, the modes and the Keyboard
options. Enter runs the highlighted one, the arrow keys move, Esc closes.

**Icons:** a node that has nothing of its own to click is picked by its icon, and only by it. That
covers the volumes (light probes, GI, exposure, occlusion and fog volumes, water, fluids, navmeshes,
decals, 3D triggers), the environment (sky atmosphere, skybox, sky light, volumetric clouds, wind,
weather) and the lights, sounds, particle systems and force fields. A click inside a GI volume or a fog
volume picks what you clicked, never the volume around it. Each icon is that node's own Scene tree
picture on a round badge, coloured by kind: a light's badge in the light's colour; probes and GI in
cyans; water blue; the sky and weather pale blue; sounds green; effects orange; navmeshes and
triggers lime. Icons draw over the scene, between 28 and 64 pixels tall, so a probe inside a house or
the sky at the origin can be seen and clicked from anywhere. A badge stays round however its node is scaled:
a volume stretched long and flat, or mirrored, keeps the same badge. Two icons on the same spot sit side by
side. Three or more (the environment nodes usually all sit at the origin, and a village's lamps seen
from across the map land on one spot) fold into one dark **+n** badge that counts them, up to 99+.
Point at the badge and its icons glide out of it into a row, or a small block for a big crowd, where
each icon can be clicked. They glide back into the badge once the pointer leaves the block. With
**Animations** off in Options ▸ Studio ▸ Interface, they jump instead. A selected icon is outlined by a
ring round its badge; when it is folded into a **+n** badge, that badge carries the ring. The parts of a
placed template instance show no icons: the instance is one object, picked by what it draws, so a
village of lamp templates does not wear a badge per light and per ember. The icon on the instance's
root stays, so a template that draws nothing, such as a lone sound, can still be clicked. The parts'
icons show in the template's own tab, where those parts are what you edit. With **Studio icons** off
in the eye menu, these nodes are picked from the Scene tree.

Selection is disabled in the modes where it would not mean anything: landscape, tilemap,
renderer, input, material, terrain material, animation and blend space. UI mode selects the UI
elements themselves (see [UI](ui.md#editing-in-the-viewport)); a click on empty space there clears the
selection.

**Gizmos:** the floating top-right chrome has **Move / Rotate / Scale**, the debug overlay eye menu, the
[split viewport](#split-viewport) layout,
and a **2D/3D view switch**. Selecting one of a node's collision shapes turns Move and Rotate onto that
shape and adds its size handles — see [Editing shapes in the viewport](physics.md#editing-shapes-in-the-viewport).

Rotate shows three **wheels**, one per axis. Each wheel's quarter facing you, between the points where the wheels
cross, is a see-through band, and its other three quarters are a thin ring. Like the Move and Scale plane handles,
the band jumps to another quarter as you orbit past an axis. A wheel turned toward you is a whole band. Hovering a
wheel or dragging it shows the whole band and fades the other two. A wheel can be grabbed anywhere across its band's
width, on the ring too, and still edge-on, where it is a line. While dragging any gizmo or handle, hold
**Ctrl** for a **fine** drag (it moves at a tenth of the pointer's speed, set in Options ▸ Studio ▸ Viewport ▸
Fine drag) and **Alt** to **snap** to the steps set there; both can be pressed and let go mid-drag. UI mode's
grips snap with Alt too, to the parent's edges and centre; they have no fine drag yet.

**Typing a value:** while dragging an axis of the Move or Rotate gizmo, or any Scale handle, type a number (keep
the button down): the drag goes exactly that far, in metres, degrees or a scale factor (`-1.5`, `90`, `2`), and the
readout shows it with a keyboard mark. Backspace edits it, and back to nothing hands the drag to the pointer again;
letting go of the button, or Enter, keeps it.

**Vertex snap:** hold **V** while moving: the node's pivot jumps onto the mesh corner nearest it on screen (within
a short distance), so pieces meet exactly. **Surface snap** (the button beside the gizmo
modes): dragging the Move gizmo's centre drops what it drags onto the surface under the pointer (a mesh, a landscape or a
[map](map-tiles.md)), its bottom resting on it. The 2D view has **Grid snap** and **Pixel snap** in its place (see [Moving things in 2D](tilemap-2d.md#moving-things-in-2d)).

With several nodes selected, the gizmo moves them all: by default it hangs on the last one clicked, and the others
keep where they stand relative to it. A rotation turns them about that node, a scale scales their distances from it
and their own size. The **pivot switch** beside the gizmo modes, shown while two or more nodes are selected, puts the gizmo at the
middle of the selection instead, so they all turn and scale about their centre. The whole drag is one undo step. **Ctrl+drag** on the Move
gizmo (Ctrl held as the drag starts) duplicates the selection first and moves the copies, leaving the originals where
they were; the copies end up selected. That Ctrl does not slow the drag: let go of it and press it again for a fine drag.

**Directional lights:** a selected directional light shows an arrow and rays the way its light travels, drawn over
everything and kept the same size on screen. Whenever a directional light's direction changes, however it is
changed (the Rotate gizmo, its Rotation in Properties, an exposed rotation on a placed template's copy, a parent
turned, undo), a small sphere in the top-left of the view shows where it shines from: the horizon and world axes
as the camera sees them, the sun with an arrow the way its light travels, the path it has just moved along, and
its **elevation** above the horizon and **heading** (0° toward +Z, 90° toward +X). It fades a moment after the
last change. While a directional light is selected the sphere stays, and its sun can be **dragged** across the
sphere to aim the light (one undo step per drag); a light inside a placed template copy is aimed in its template.

### Volume handles

A selected light probe (with a bounded box), exposure volume, fog volume or weather volume shows its box as a wireframe, with the
same square handles as a collision shape on all six faces. Dragging one moves that face alone: the
opposite face stays put and the node moves by half the change. Hold **Shift** to grow both sides about
the centre, **Alt** to snap the size to the translate step, and **Ctrl** for a fine drag. **Escape** during a drag puts the box
back. The node's own Move, Rotate and Scale gizmo stays up alongside, and each drag is one undo step. In the 2D view
the 2D world's rectangles (rooms, 2D colliders, bodies and triggers, a Camera 2D's frame) have
[rect grips](tilemap-2d.md#rect-grips) of the same kind.

> The 2D/3D switch in the viewport is **view-only**. The scene's authored dimension is a different
> setting, in Scene settings, and it is the one that decides whether you get Landscape or Tilemap
> mode and what a build keeps.

### Split viewport

The layout button in the viewport's top-right chrome (beside 2D/3D) divides the viewport. Its icon shows
the current split; its menu holds the four: one view, two side by side, two stacked, or four (2 x 2), all
the same size. The split viewport's buttons are icons: hover one for its name.

- **One pane is edited at a time.** Clicking a pane, dragging in it or scrolling over it makes it the
  editing pane, outlined in the accent colour. Selection, the gizmos, drag-drop and camera navigation all
  work through that pane's camera; the others keep their view.
- **The other panes are previews** of the same scene through their own camera. They show the lighting,
  shadows, sky and the eye menu's overlays, but not the gizmos, and they skip what builds up over frames:
  TAA (they use FXAA), motion blur, volumetric clouds and fog, screen-space reflections and the bounce
  light's accumulation. They use the editing pane's exposure, level of detail and nearby foliage.
- **What a pane looks through:** each pane's header starts with its camera. The top-left pane is always
  the Studio camera (the one the 2D/3D switch, Simulate and the Sequencer use). Every other pane's camera
  button opens a menu: **Perspective** (a wireframe cube), a free camera navigated like the main view, or
  an orthographic **Top**, **Bottom**, **Front**, **Back**, **Left** or **Right** view, drawn as a cube with
  the face it looks at filled. In an orthographic pane, drag with either button to pan (the scene stays
  under the cursor) and scroll to zoom.
- **A scene camera:** the same menu lists the cameras authored into the scene. A pane set to one looks through
  it with everything that camera says: what it [renders and is lit by](#render-layers), its sun and shadows, its
  Baked and Sky Lighting and its post chain, so two panes show what two cameras of the application will. Such a pane
  is a preview only: clicking it leaves the editing pane where it was, since editing through it would move the
  application's camera. It shows its own camera while the scene camera is missing (another scene is open).
- **Realtime:** a preview redraws when the scene, the selection or its camera changes, and once a second
  regardless. The pulse button turns on **Realtime**, which redraws it every frame (animation, particles and
  wind keep moving there), at the cost of a full extra scene pass each frame.
- **Culling view:** the last button of a preview's header (a view frustum) shows the editing pane's
  culling in that pane; see below.

The layout, the editing pane, each pane's camera, its switches and where it was left are kept per project.
The viewport goes back to one view in Play and Simulate, in the 2D view, and in every mode but Scene and
[Landscape](terrain.md#the-layout), and splits again when you return.

#### Culling view

Shows, in a preview pane, what the camera of the pane being edited leaves out, so you can watch from above
or from the side what it skips drawing. Each switch leaves that kind of culling out of the preview and
draws what was culled as a tinted wireframe instead: amber for what is outside the edited camera's view,
violet for what something hid from it. The pane being edited has nothing to show (it is the one being
culled for), so its menu is off. The preview follows the edited camera as it moves, a pane at a time.

- **Frustum** — leaves out the models (landscape chunks included), decals and particle systems outside
  the edited camera's view, and outlines that camera's view frustum, out to a kilometre.
- **Occlusion** — leaves out the models the edited view's occlusion culling hid: behind a landscape,
  under a GPU occlusion query, or inside an occlusion volume it cannot see. Nothing shows with
  occlusion culling off in Render settings.
- **Foliage** — draws exactly the plants the edited view drew, rather than every plant in range of it, and
  outlines each foliage cell it left undrawn. WebGPU culls plants one by one and the preview shows that;
  the cells are outlined as boxes on either backend.
- **Lights** — leaves out the lights the edited view's light grid dropped (their whole reach hidden, or
  past the grid's depth), so they light nothing here either, and draws each one's reach: a sphere, or a
  spotlight's cone.

Draw distance and level of detail already follow the edited camera in every preview. A culled model is
outlined by its own wireframe; a landscape chunk, a skinned model or a very dense mesh by its box.

**Dropping into the viewport:** a dropped template, model or node is placed at the first thing it
hits — terrain, then the tilemap plane, then geometry, then the ground plane, and failing all of
that, ten units in front of the camera. A model dropped with **Alt** held goes down as an
[instance](#instanced-models) instead.

## Render layers

A camera can choose what it draws and which lights light what it sees. The project names up to 32 **render layers**
(Options ▸ Project ▸ Layers ▸ Render layers), apart from its collision layers: a collision layer says what a body
touches, a render layer what a camera shows. The first is **Default**, which every node is on unless it says
otherwise.

- **A node is on render layers:** Node Information ▸ **Render layers**. A node is on its parent's layers unless it
  sets its own, so putting a model's holder on a layer puts all its meshes there. A child that sets its own keeps it.
- **A camera renders some layers:** the Camera card's **Layers** ▸ **Renders**. A node is in the camera's view when
  it is on one of them; its shadow is too. A Shadow only node casts in every view.
- **A camera is lit by some layers:** **Lit by**. A light lights the camera's view when the light is on one of
  them. A point, spot or area light it is not lit by lights nothing in it, and casts no shadow there.
- **One sun per camera.** A camera shades with one directional light, its sun: of the directional lights it is lit
  by, the first in the scene tree with Cast Shadows on, else the first. Shading and shadows always follow the same
  light. The Light card says when a directional light is no camera's sun.
- **The sky is everyone's.** The sky atmosphere, the sky light, the clouds and their shadows, the night and the moon
  follow one light in every camera: the directional light with **Drives the Sky** on, else the Default layer's sun.
  God rays show only in a camera whose sun is that light.
- **Only Default bakes.** Light probes and GI Volumes are shared by every camera, so only lights on the Default layer
  go into them. A camera lit by other layers turns **Baked Lighting** down to see less of the visible light the bakes
  hold, and **Sky Lighting** for the sky light and the ambient fill.

Everything is on Default and every camera renders and is lit by every layer until you say otherwise, so a project that
never names a layer draws as it always has. Studio's own view renders and is lit by every layer: a pane set to a scene
camera ([split viewport](#split-viewport)) shows what that camera sees.

**Night vision.** Name a render layer *IR*. Put the visible lights (a moon with Drives the Sky) on Default, and an IR
flood light, a directional light with Cast Shadows, on IR alone: it does not bake. Split the illuminator: its housing
on Default, a glowing beam or lens mesh on IR. The player's camera renders Default and is lit by Default. The
night-vision camera renders Default and IR, is lit by IR, and turns Baked Lighting and Sky Lighting down (0.1 and 0.2,
starlight through the tube); a green-phosphor screen material, bloom, film grain and a vignette in its post chain give
the look. The crate is lit by the moon in one camera and by the IR flood, with the flood's shadows, in the other; only
the night-vision camera sees the beam. As goggles, a script switches the player's camera between the two settings:
the picture's history is reset when it does, so nothing ghosts.

## Instanced Models

An Instanced Model is many copies of one model, placed by hand: rocks along a path, crates in a warehouse,
fence posts, pillars, a forest of props. Each copy is an *instance*: where it stands, how it is turned and its
size. The model is drawn for all of them at once (the way a landscape's plants are), with its LOD levels and
impostor, so a few thousand cost a few draws, and the model is held once. Moving the node moves them all.

An instance is not a node: it has no script, children or events of its own. A prop that needs one is a placed
copy of the model; **Break out** turns instances into copies, and **Merge into Instanced Model** copies into
instances.

**Making one:**

- **Add** an **Instanced Model** (Complex Geometries) and pick its model in its card, or drop a model from the
  Assets panel on the card.
- Drop a model from the Assets panel into the viewport with **Alt** held: a new Instanced Model of it stands
  there with one instance. With an Instanced Model of that model selected, the drop adds an instance to it
  instead. A model's right-click menu in the Assets panel has **Place as Instanced Model**, which does the same
  at the middle of the view.
- Select placed copies of one model and right-click: **Merge into Instanced Model** (**Convert to Instanced
  Model** for one) puts one Instanced Model in their place, an instance where each copy stood.

**Placing instances:** the card's tools, one at a time (click it again, or **Esc**, to put it down):

- **Place**: click a surface (a mesh or a landscape) to put one instance there. A box shows where it will stand.
- **Paint**: drag over surfaces to scatter instances round the pointer: **Density** a square metre, none closer
  than **Spacing**. Hold **Shift** to erase.
- **Erase**: drag to take away the instances whose pivot is inside the brush.

New instances take a size between the two **Size** values (times the model's own), a **Random turn** about their
up, and with **Align to surface** their up along the surface's. Each click or drag is one undo step.

**Its badge:** an Instanced Model shows an icon at its own origin, like a light's: a handle on the whole set (an
empty one has nothing else to click), hidden with the other Studio icons. Its instances are picked where they are
drawn as well.

**Moving instances:** with the Instanced Model selected, click one of its instances to select it (**Shift**+click
adds one, **Ctrl**+click adds or takes one away); a box marks each one selected. The transform gizmo then moves,
turns and scales them (evenly: an instance has one size), and **Ctrl** as a move begins drags copies. **Esc** goes
back to the whole node. With no instance selected, a box round all of them shows the node is.

#### Instanced Model keys

| Key | Does |
|---|---|
| **Click** | Place: put an instance on the surface. With the node selected and no tool on, select the instance clicked. |
| **Shift+click**, **Ctrl+click** | Add an instance to the selection; add or take one away. |
| **Shift** (while painting) | Erase instead of paint. |
| **[**, **]** | Make the Paint or Erase brush smaller or larger. |
| **Ctrl+wheel** | Size the brush. |
| **Del** | Delete the selected instances. |
| **Ctrl+D** | Duplicate the selected instances in place; the copies are selected. |
| **Esc** | Put the tool down, or let go of the selected instances. |

**What draws differently:** an Instanced Model draws through the foliage renderer, so its model's transparent
materials draw opaque, unlit (Basic) ones lit, custom materials as plain lit surfaces, and material extras are left
out; its card says which of these apply. It casts shadows from its coarsest LOD level. It is meant for props that
stand still: a moving Instanced Model re-places every instance each frame it moves, and smears under TAA and
motion blur.

**Collision:** one shape for every instance (a box, cylinder or sphere, shaped with **Edit…** as a foliage plant's
is). Every instance collides when there are 256 or fewer; past that, those within 40 m of the camera. A ray or
overlap that hits one reports the Instanced Model; `instanceOfBody` names the instance. The navigation mesh bakes
round them.

## Templates

A template is a saved node subtree — a prefab.

**Creating one:** drag a node from the hierarchy onto the Assets panel and confirm.

**Placing one:** drag it from Assets into the viewport or the tree. A tilemap inside a template lays its tiles onto
the scene's own tilemap where the copy is placed: see [Tilemaps in templates](tilemap-2d.md#tilemaps-in-templates).

**In the tree** a placed instance is one row, drawn with the template icon rather than its root's type; hover
the icon for the template's name and what its root is. The row's ✎ opens the template. With
[Editable children](#editable-children) on, it opens like any node, its template's nodes in italics.

**Editing one:** open the template asset, which opens [Template mode](modes.md) — a throwaway scene
rooted at the template's root. Its tab has a Scene mode and a UI mode, like the scene tab: in UI mode the
template's own UI (a HUD, a menu, a widget) is clicked, moved and resized in the viewport. A template whose
root is a UI node opens in UI mode; see [Template mode](modes.md#notes-on-particular-modes).

> The **inside** of a placed instance is read-only in the scene by default: its children, meshes, materials,
> colliders and attached scripts all come from the template, so open the template to change them, or turn on
> [Editable children](#editable-children) for that one copy.

**Overrides — what each instance keeps of its own.** Besides its transform, an instance may differ
from its template in:
- the **name of its root** (rename it in the tree or the inspector; the children keep the template's names);
- the **value of a public script attribute**, on its root or on any node inside it (edit it in the
  Behaviors panel).

- the **value of an exposed property**: a built-in property its template exposes, on its root or on any node
  inside it (see **Exposed properties** below).

A value that differs from the template's is the instance's **own** (an override), and it survives every edit of the
template: saving a template rebuilds each copy of it from what the copy changes, laid over the new template. An
instance's own value shows a **revert** marker that writes the template's value back (one undo step); **Revert all** in
the template-instance banner, or **Revert to template** in the tree's menu, drops everything the copy changed. A value
the instance did not change follows the template: change its default in the template and every instance that kept the
default changes too. The banner's template icon says, when pointed at, how many nodes the copy changed.

**Public attributes** — which script attributes a placement may set is the script's call, made by each
field's own accessor. A `public` attribute (or one with no modifier) belongs to the **character**: every
placement sets its own, like a Player's walk speed or its camera's arm length. A `private` or `protected`
one belongs to the **behavior**: it is set once, in the template, for every placement, like how the stick
feels or how long a camera switch takes. On an instance the private rows are shown but disabled.

```ts
@attribute('Framing') public shoulderArm: number = 1.9     // each Player sets its own
@attribute('Switch') private switchSeconds: number = 0.35  // set in the template
```

Selecting an instance's **root** shows, in the Behaviors panel after the root's own behavior, a section
for every node inside it whose behavior has public attributes, headed with that node's path and its
script (`Player/Camera Rig · SandboxCamera`). So a character's whole per-placement set is edited in one
place, without selecting the nodes that carry it; each value is an override like any other, with its
revert marker. A template instance nested inside another is left out: select it to set its own.

**Exposed properties** — which built-in properties (a light's intensity, a sound's volume, a child's position) a
placement may set is the template's call. In the template's tab every row of the Properties panel that can be
written has an eye at its end: open, each placed copy sets its own value; shut (the default), it is set in the
template for every copy. A row that sets more than one property has one eye for all of them: a sprite's **Flip** row
exposes its Flip X and Flip Y together. A copy placed inside the template has the eye on its own rows too, but not
on the nodes inside it, which its own template decides.

Selecting a placed instance's **root** then shows, in Properties after the root's own cards, a section for every
node of it with exposed properties, headed with the node's path and type (`Lamp/Bulb · Light`), holding just
those rows. So one template can be placed many times and each copy tuned from its root, without opening the
template. Each value set there is the copy's own, with its revert marker. A copy keeps a value it set when the
template stops exposing that property (its row leaves the panel; turn on Editable children to see and revert it). A
variant inherits what its base exposes, and can expose more.

Placed instances are rebuilt when the template changes, and each comes back with the ids it had: its root keeps its
own, and every node inside it takes the id its place in the copy gives it. So undo steps, the selection and references
into a copy from elsewhere (a camera rig following a character inside a copy) survive the rebuild; references inside
the template point at the copy's own parts.

### Editable children

**Editable children** (in the tree's right-click menu on a placed copy, and in the template-instance banner) opens one
copy's inside for editing in the scene:

- every node inside it shows in the tree and can be selected in the viewport;
- their properties, transforms, materials, colliders and scripts can be edited;
- nodes can be added under them (from the Add catalog, by dragging, by pasting), and those added nodes are the copy's
  own: renamed, moved and deleted freely.

The template's own nodes keep their **names and places**: they cannot be renamed, moved or deleted in the copy (their
names are how the copy is matched to its template); they show in italics. **Private and protected script attributes**
stay the template's either way. Everything the copy changes is kept with it through every edit of the template, and
the revert markers show what differs from the template. **Lock children** locks the inside again and keeps what was
changed.

### Adding a node to a template

Drag a node in the scene onto a placed copy of a template, in the tree or the graph view, to make it part of the
template. Studio asks first, since it changes every copy: the copies in this scene get the node at once, and
those in other scenes when they open. The node stands in each copy where it stood relative to the one you dropped
it on, as the template root's last child, renamed if one of the root's children has its name. It leaves the scene
as a node of its own. Drop several selected nodes to add them all. A placed copy of another template stays one.

One undo puts it all back: the template loses the node, and the node is back in the scene where it was.

On a copy of a [variant](#template-variants), the node joins the variant, not its base. Studio refuses a node
that holds the copy, one inside a placed template, and a copy that would put the template inside itself (a copy of
the template, of a variant of it, or of a template that holds one). A template open in its own tab with unsaved
edits takes nothing until they are saved.

### Ejecting a node

In a template's tab, right-click a node and choose **Eject from template** to take it out of the template: every
placed copy loses it, and it is placed in the open scene (the scene tab's) at its origin, as it stands in the
template, with the values it has there. A copy of another template placed in this one comes out as a copy.
Studio asks first; the template is saved without the node, and the scene is marked as changed.

Eject waits for the template to be saved: with unsaved edits in the tab, the row is off until you save. The root
cannot be ejected, nor a node inside a placed copy, which comes from that copy's own template. Undo in the tab puts
the node back in the template (save to apply it); the one placed in the scene stays.

### Template variants

A **variant** is a template based on another template. It inherits the base's whole tree and records
only what it changes, so when the base is edited every variant follows — except where the variant
changed that value itself. Typical use: one **Weapon** base, and a variant per weapon; one **Enemy**
base, and a variant per enemy type.

**Creating one:** right-click a template in Assets ▸ **Create Variant**. It opens in its own tab.

**What a variant can change** — anything, on any node:
- a value (a field, a script field, a transform, a material, a light) on an inherited node;
- the **script** attached to a node — typically a script that `extends` the base's script;
- **added** nodes (a sword's blade, its moves) and **removed** ones (a boss without a health bar).

In a variant's tab a banner names its base, and an overridden **script field** shows a **revert** marker
that takes the base's value back. Saving records the differences against the base as it was when the
tab opened, so an edit made to the base meanwhile is not mistaken for the variant's own.

Nodes are matched to the base **by name path**: renaming an inherited child, or reordering children,
reads as removing it and adding a new one (it stops following the base). A variant can be the base of
another variant. Placed copies of a variant work like any template's, overrides included.

**Deleting a base** keeps its variants: each becomes a standalone template with the content it had.

**Going back to the base.** In a variant's tab, **Revert node** drops everything the variant changed on
the selected node — any value, its collider, its script — and **Revert all** does it for every node (the
variant keeps its name; added and removed nodes stay). Both save first.

**Based on** in the same banner moves the variant onto another template: what it looks like now is kept,
and from then on it follows the new base. A template based on the variant itself cannot be chosen.

**From a placed copy.** A copy whose changes you want to keep as an asset: select it, and press **Make
variant** in the template-instance banner. What it changed becomes the new variant's own changes, and the
copy is relinked to it.

## Undo and redo

**Ctrl+Z** / **Ctrl+Shift+Z**. There is **one history per tab**: undoing in a material tab cannot
reach into the scene graph.

Structural changes (add, remove, re-parent, spawn, despawn) get an exact inverse. Everything else is
recorded as a snapshot diffed across an *interaction*, which closes after a short idle — so dragging
a slider is one undo step rather than sixty.

The undo button's tooltip names the change kind: Transform, Rename, Visibility, Variable, Physics,
Script, Material, Texture, Light, Camera, Environment, Component.

Colliders and Triggers are nodes, so their edits, in the inspector or with the viewport's collision
handles, are steps like any other node's: one per edit, per drag of a field, or per handle drag.

A tilemap stroke is pushed as one entry, so **Ctrl+Z undoes a whole stroke**.

The animator tab records its own edits, its graph's included: see [Animation ▸ Undo](animation.md#undo).

## Debug overlays

The eye menu in the viewport toggles helpers, each with **two independent switches: Studio and
Runtime**. That separation is the point — you can leave collision wireframes on while authoring and
off in Play, or turn the animation cards on *during* Play to see what each character is playing.

- **Overlay** — the helper the row switches.
- **Studio** — whether it draws while you author, and while you Simulate (Simulate is watched through
  Studio's eyes).
- **Runtime** — whether it draws in Play. Greyed out for the rows that mean nothing in a running application.

A selected Nav Mesh or GI Volume shows its own overlays whatever the menu says, and only then: its bake and
what a bake would keep now ([Navigation meshes](ai-agents.md#the-preview)), or its probes. Selecting the node
is how you see them.

The menu lists only the rows that mean something for the scene on screen. A 2D scene has no skeletons,
animation cards, foliage or wind, so it shows none of those rows, and they
draw nothing there whatever they were set to in a 3D scene (which gets its settings back). **Tile collision**
and **Light occluders** are the other way round: a 2D scene's rows only. A 2D scene on the
**Full 3D** pipeline (**Renderer › 2D Scenes**) draws 3D content, so it shows every row, as do the model,
animation and template tabs.

| Category | Default (editor) |
|---|---|
| Collision wireframes | on — in 2D, the boxes of Character Body 2Ds and the outlines of Collider 2Ds; the selected Collider's shows anyway |
| Trigger volumes | on — in 2D, the boxes of Triggers; the selected 3D Trigger's shows anyway |
| Studio icons | on — the markers of nodes that draw nothing of their own, and what those nodes are picked by: lights, sounds, the volumes (light probes, GI, exposure, occlusion and fog volumes, water, fluids, navmeshes, decals, 3D triggers), the environment (sky atmosphere, skybox, sky light, clouds, wind, weather), particle systems, force fields and cameras, and a 2D world's rooms and Camera 2D frames |
| Bounding boxes | off |
| Skeletons | off |
| Animation cards | off — Runtime only: animations play only while the application runs |
| Camera preview | on — a card beside the selected camera (in the view's corner for a Camera 2D) showing what it sees, as the application will draw it (see [Camera preview](node-inspector.md#camera)); its Runtime switch shows it in Simulate |
| Foliage colliders | on |
| Wind field | off — listed only in a scene with a Wind node: the scene's wind: arrows of the air round the camera, streaks it carries and the Force Fields that move it; shown anyway while the Wind node or such a field is selected |
| Tile collision | off — 2D only: each tilemap as the 2D physics reads it, the outline of its solid regions in red, one-way platforms' tops in amber and slopes' floor lines in cyan; it follows the brush as you paint |
| Light occluders | on — 2D only: the outline of each [Light Occluder 2D](tilemap-2d.md#light-occluder-2d), in lilac; they draw nothing in the application, so this is how they are seen and picked |
| Preview particles | on — whether particle effects simulate while you author; editor only, since a running application always simulates them |
| UI | off — always shown in UI mode and in Play |
| Reference grid | on |

An icon grows as the camera nears it until it is 64 pixels tall, then stays that size, so it is never
a blurred close-up of its picture, and it never shrinks below 28 pixels, so it can be found across the
whole scene; the same holds when zooming in 2D.

**Animation cards** puts a small card over each model that plays an animation, the six nearest on screen,
following it as it moves, in Play and Simulate. Animations play only while the application runs, so the row has no
Studio switch; turn its **Runtime** switch on before Play or during it. A card says only what applies to the
model now:

- the state it is in and the seconds in it (or, with no state machine, the clip and how far through it is),
  the clip the state plays when it is named otherwise, and **blending** while it cross-fades;
- while a blend space plays, the parameters on its axes with their values, and the clips that weigh something,
  heaviest first, each with a bar;
- the layers over the base that play something, with their state, and the actions playing in their slots;
- **Ragdoll** or **Getting up** during a physical reaction;
- a warning, only while it is true: a state machine switching back and forth between two states (more than one
  change in the last second, naming the pair), or a state whose blend space is missing.

A character playing a motion-matching state also draws its trails on the ground: where it has been, the path it
wants with its predicted position a second on, and where the frames playing would take it (see
[Seeing what it picks](motion-matching.md#seeing-what-it-picks)).

Every parameter and how much each value moved is the State Machine inspector's readout, in the animation tab.

**Wind field** samples the wind itself every frame, on the clock the foliage sways by, so it shows the
air the grass is in. The arrows sit on a grid round the camera, spaced to its height and fixed in the
world as you move; each points the way the air goes, and its length and colour — blue calm, green, yellow,
red at 14 m/s, a storm's gust — follow the gusts as they roll through. The streaks are carried by the air, so a whirlwind
draws a ring, a blast bursts outward and the lee of a shelter goes quiet. Each Force Field that affects
the wind draws its outline and a glyph of what it does.

Every helper is an editor-only node: never serialized, never lit, and structurally absent from a
published build.

## Scene settings

Selecting the scene root shows the settings of the scene asset itself rather than of a node, in two
sections.

### Scene

The scene asset: its name, what kind of scene it is, and whether a published application starts in it.

| Setting | Meaning |
|---|---|
| **Name** | The scene's name in the project. |
| **ID**, **Saved** | Read-only: the scene's id, and when it was last saved. |
| **Type** | **2D** or **3D**. Decides Landscape versus Tilemap mode, and what a build keeps. |
| **Set as main scene** | The scene a published application starts in. |

> Switching a scene's 2D/3D type warns first when it would strand authoring work — a landscape in a
> scene about to become 2D, or a tilemap in one about to become 3D. A published build **discards**
> the data for the dimension it is not using, so the warning is about real loss, not tidiness.

### Environment (scene settings)

The scene's background and its baseline lighting: what it is cleared to, its flat ambient fill and
its reflections.

| Setting | Meaning |
|---|---|
| **Clear color** | Background where nothing is drawn. |
| **Ambient** and **Ambient (lx)** | Scene-wide ambient fill: its colour, and its strength in lux. It lights every shadow evenly and does not darken with the sky; a [Sky Light](node-inspector.md#sky-light) scales it. A scene with a sky light or a light probe wants it near zero; one with neither needs it, or unlit surfaces go black. |
| **Reflections** | The environment map PBR and Blinn-Phong materials reflect. **Use skybox** takes it from the scene's Skybox node's six faces, **Clear** removes it. It is saved inside the scene, so a scene with one is much bigger. A Skybox showing a panorama has no faces to take: a Sky Light lights the scene from it and reflects it instead. |

## See also

[Node inspector](node-inspector.md) · [Modes](modes.md) · [Physics](physics.md) · [Node types](../reference/node-types.md)
