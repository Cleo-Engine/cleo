# Tilemaps and 2D

A 2D application in Cleo is a scene authored as **2D**: you get the Tilemap editor instead of Landscape, a
unified Y-sorted 2D draw pass, and sprites instead of meshes.

Make one with **+ Add ▸ 2D Scene** in the Assets panel or **File ▸ New 2D Scene**: it starts with a
[Camera 2D](#camera-2d) at the project's pixels per unit (**Project ▸ 2D**), no sun, and opens in the 2D view. An
existing scene switches in [Scene settings](scene-authoring.md#scene-settings). The
[Duskwell example](duskwell-example.md) is a small 2D action platformer made with everything on this page.

## Tilesets

A **tileset** (`.tileset`) is a sliced atlas plus per-tile metadata. **+ Add ▸ Tileset** makes an empty one in the
open folder and opens it: give it any image as its atlas in the **Atlas** card's **Image** slot (drop a texture on it,
pick one, or upload an image), and the first atlas is cut by the grid read from the image (see **Guess** below). In
the 2D view, [importing an image](#importing-images) as a sprite or a sheet makes one too.

Tileset mode shows the atlas with its slicing grid in the main area, and the tileset's settings in the
Properties panel, card by card. Every edit is undoable (**Ctrl+Z**), and dragging a value is one step.
**Save** (or **Ctrl+S**) writes the tileset and updates every tilemap and sprite using it. Unsaved edits
survive switching to another tab and back.

Numbers scrub: drag a field's label (**W**, **px**, **rows**…) sideways to change it, click the box to
type, step it with the ‹ › arrows at its ends, double-click the label to reset it. Sliders take a typed value past their end: click the readout.

### Atlas

The image and how it is sliced into tiles. The grid is drawn over the atlas as you change it, and
whatever the slicing leaves over (the margin, and any strip at the right or bottom that no whole tile
fits in) is dimmed, so a wrong tile size shows at once.

| Field | What it does |
|---|---|
| **Image** | The atlas texture, in the same slot as a material's: hover it for **Select** (search the project's textures), upload, or drop an image file or a texture from the Assets explorer on it. A new image keeps the slicing you set; only a tileset with no atlas yet guesses its tile size. Beside it: how many tiles the grid (or the regions) makes, and a warning when the slicing does not divide the image. |
| **Cut** | How the image is cut into tiles. **Grid**: equal tiles in rows, by the fields below. **Regions**: one rectangle per picture, for a sheet whose pieces are not on a grid (props of different sizes, a packed character). Choosing Regions finds the pictures on the sheet (each group of touching opaque pixels, in reading order); a sheet with no transparency to read is cut into its grid's cells instead. A tileset cut into regions draws sprites; a tilemap layer needs a grid. |
| **Regions** | With **Regions**: **Detect** finds the pictures again, replacing the regions, and **gap** joins pictures closer than that many pixels into one (a sword apart from its hilt). The regions are edited on the atlas: see [Working on the atlas](#working-on-the-atlas). |
| **Tile size** | Width and height of one tile, in pixels. The link button keeps them equal (square tiles). The chips set a common size in one click, and **Guess** reads the grid from the image's pixels: tiles drawn edge to edge, or a sheet's frames floating in their cells with transparency between them, non-square cells included. An image with no transparency to read takes the largest of 64, 32, 16 and 8 that divides it into at least 4 × 4 tiles, or 16 when none does. |
| **Margin** | A border around the whole atlas, in pixels, before the first tile. |
| **Spacing** | The gap between adjacent tiles, in pixels. |
| **Pixels per unit** | Art pixels in a world unit. Sprites drawn from the tileset take their size from it: a tile's pixel size over this, times the node's scale, so a 16 px tile at 16 is one unit and a 135 px character frame 8.4, and everything drawn from tilesets at the same value shares one pixel grid. **= tile** sets it to the tile width (one tile, one unit: the tilemap's default 1 × 1 cells). Off (0): the old rule, a sprite is a unit square sized by its scale. |
| **Overdrive** | Brightness past white, in linear light (default 1). A tint can only darken a tile; overdrive makes it brighter than its texture, so fire, lava or magic crosses the bloom threshold and glows. Every sprite and tilemap tile drawn from the tileset gets it, unless a tile has its own. Around 3–4 is a strong glow at the default bloom settings; the slider runs to 8, and a typed value can go to 32. |

With **Regions** the tile size, margin and spacing are hidden: each region is its own size.

**Re-slicing.** A tile's number is its place on the atlas, so a new tile size, margin, spacing, image size or set
of regions renumbers the tiles. Nothing is lost to that: each tile's metadata, its terrain bits, the variant sets
and animation frames naming it move to where its picture now is (the tile with the same rectangle, else the one
starting at the same corner; a region dragged to a new place keeps its number), and only what belonged to a
picture the new cut no longer has goes. Dragging a size back and forth is one step that starts from where it began, so passing through a small size loses nothing. Until
you save, the card says how many tiles move and how many are gone; saving moves the tilemaps' cells (keeping
their turns and tints), the sprites' tiles and the animated sprites' frames to the new numbers too: at once in the
open scenes, and in other scenes and templates using the tileset when each is next opened. A cell showing a tile
that is gone is cleared.

### Selected tiles

What the tiles selected on the atlas mean. The card shows the first selected tile as it will draw —
animated, tinted, faded and brightened — with its position. With several tiles selected the fields show
the first one's values, a **mixed** tag marks a field the others disagree on, and every change applies to
all of them as one undo step. **Copy** and **Paste** carry a tile's collision, shadows, sorting, look, tags and
properties to other tiles (not its animation or auto-tile membership); **Clear** removes everything a tile
carries.

| Field | What it does |
|---|---|
| **Collision** | What a body meets on this tile, on any tilemap layer with parallax 1: **None**; **Solid**; **One-way platform** (stood on from above, passed from below and the sides, dropped through with down + jump); a **slope** (45°, or either half of a 26° slope, rising or falling), solid below its line; a **half block**; or a **Custom shape**, an outline drawn over the tile (below). [2D character bodies](#2d-physics) read every kind, a custom shape by its outline (a ramp of any steepness walked like a slope, a half block stood on at its top); 3D bodies the solid ones, a slope or custom shape by its outline. A slope flipped on X mirrors. |
| **Receive shadows** | On a [lit](#layers) layer, the [2D shadows](#2d-shadows) of Light Occluder 2Ds darken the tile where a light that Casts Shadows does not reach it. On by default; off, light reaches the tile through every occluder (a glowing gem, a lit window). |
| **Shadow intensity** | How dark those shadows are, 0 to 1. At **1** (the default) a spot no light reaches shows exactly the scene's [2D ambient](#2d-lighting); at **0.5** half the blocked light still reaches it. Shown while Receive shadows is on. |
| **Anchor row** | Rows down from this tile that it depth-sorts at: a two-tall tree anchors at its trunk. |
| **Z bias** | A world-space nudge to the tile's depth sort, for when anchoring alone gets it wrong. |
| **Span** | The tile's footprint in cells, for a prop larger than one tile. |
| **Tint** | Multiplied into the tile's colour wherever it is placed. The reset button goes back to white. |
| **Opacity** | How opaque the tile draws. |
| **Overdrive** | This tile's own overdrive, for example a flare frame brighter than the rest of the flame, or an unlit tile in a glowing set. A tile that has none follows the tileset's, and the slider says **tileset**; moving it gives the tile its own value, and the reset button makes it follow the tileset again. An animated sprite uses the overdrive of the frame on screen; an animated tilemap tile keeps its base tile's. |
| **Animated** | The tile plays an animation. Turning it on narrows the selection to one tile and goes straight into frame picking (below). |
| **FPS** | How fast the animation plays, in frames per second. The slider runs to 30; a typed value can go to 120. |

**Custom shapes** — with **Collision** set to **Custom shape**, the card draws the tile with its outline over
it. Drag a corner to move it (it lands on the tile's pixels; hold **Ctrl** to place it between them), click the
dot halfway along an edge to add a corner there and drag it into place, and right-click a corner to remove it
(an outline keeps at least three). The buttons beside it replace the whole outline: a box, the four halves, the
two ramps, a box with cut corners, a diamond, and **From alpha**, the outline around the tile's opaque pixels cut
down to at most eight corners. A body meets an outline as one convex piece, so an outline that folds inward is
drawn in the warning colour with the hull bodies will meet dashed around it. A turned or mirrored cell turns its
outline with it.

**Tags and properties** — under the fields, free data a script reads off a placed tile with
`tilemap.tileAt(...)`. **Tags** are labels a script tests for (`spikes`, `water`, `breakable`): type one and press
Enter to add it to every selected tile, and × takes it off them all. A tag only some of the selected tiles have is
shown faded. **Properties** are named values (a hazard's damage, a ladder's speed): **+ Property** adds one,
the name and value commit on Enter or when you leave the field, and the kind (**Text**, **Number** or **Yes / no**)
converts the value. Each edit applies to every selected tile on its own, so tiles that differ keep the rest.

**Animated tiles** — select a tile, turn on **Animated** and Studio goes straight into frame
picking: click tiles on the atlas in the order they play (drag a rectangle to add a row at once),
right-click a tile to remove its last use, **Done** to keep the frames, or **Cancel** (or Esc) to put the
tile back exactly as it was before picking — including turning Animated off again if picking started from
the toggle. The atlas numbers each tile with its place in the sequence (a tile used twice shows both,
e.g. `2,4`), and the frame chips under **Selected tiles** show each frame's tile, reorder it (‹ ›) or
remove it (×). The anchor tile is outlined while picking.

### Lighting maps

The atlases a **lit** sprite (**Appearance ▸ Lit**) or a [lit layer](#layers) shades with instead of drawing
the atlas as it is, cut into the same cells. Every sprite and layer drawn from the tileset uses them. Each is
a texture slot like the atlas's, and the card's badge says how lit sprites from the tileset shade:
**Six-way**, **Surface** or **Flat**.

- **Six-way +** and **Six-way −** — six-way lightmaps, for smoke, steam, dust: anything soft and
  see-through. The FX Creator bakes them (**Bake ▸ Six-way lightmaps**, the Six-way + and Six-way −
  outputs): the effect rendered six more times, lit from its right, top and back, and from its left,
  bottom and front. A lit sprite blends them by each light's direction, so the side facing the sun is
  bright, the far side dark, a back-lit edge glows and a fire below lights the underside: the effect is
  relit by the scene's own lights, its self-shadowing baked in. This is six-way lighting, and the maps
  follow its common layout.
- **Normal** and **ORM** — a surface, for liquids and anything solid: a tangent-space normal map (OpenGL
  convention: R right, G up, B toward the viewer) and an optional ORM map (R occlusion, G roughness,
  B metallic). The atlas is then the base colour. The FX Creator bakes all three for a liquid (**Bake ▸
  Surface maps**: the albedo, normal and ORM outputs; the albedo goes in the atlas slot).

Six-way wins when both six-way maps are set. With no maps a lit sprite is shaded flat. A lit tilemap
layer reads the normal map only.

The button under the **Normal** slot makes a normal map from the atlas itself and sets it: each tile on its
own, with a bevel rising a few pixels in from its transparent edge (a crate or a ledge stands out of what is
behind it) and relief from its paint's brightness (dark mortar sinks between bright bricks). A fully opaque
tile gets no bevel, so a floor of tiles meets flat at every seam. The map is a texture of its own, named after
the tileset, with the atlas's filtering, so a pixel-art map stays sharp. Paint over it, or set your own, for
more control.

### Variants

Variant sets: several tiles that mean the same thing, which the **Random** brush picks from at random,
by weight. This is what stops a large area of ground looking obviously repeated. **+ Variant set** adds
one; select tiles on the atlas and **Add** them to it. Each tile in a set shows its weight and the share
of picks that weight gives it, and × takes it out of the set. **Select on atlas** selects the set's tiles.

### Auto-tiling

Terrains (Wang sets), where the engine picks the right tile from the neighbours: paint a shape with the
**Terrain** tool and the edges and corners resolve themselves. A terrain is **Edge** (its tiles care about the
four sides), **Corner** (the four corners) or **Blob** (all eight, the 47-tile sets); changing the kind keeps the
sides and corners both kinds have.

A terrain is authored on its tiles. Turn on **Paint bits** (the square split three by
three) and the atlas shows each tile split the same way, in the terrain's colour: click a tile's **middle** to add
it to the terrain or take it out, and click its **sides and corners** to mark which of its neighbours are the
same terrain. A tile of another terrain clicked this way joins this one. **Esc**, or the button again, stops.
The rules the brush reads follow from the tiles: every tile under the shape its bits make. The card counts the
tiles and how many of the kind's shapes they cover (16 for Edge and Corner, 47 for Blob); where a shape has no
tile the brush lays the nearest one, the fewest sides and then corners away, so a partial set still joins up.
Several tiles with the same bits are picked between at random, stable per cell. Click a tile under the card to
select it on the atlas, or **Select on atlas** for all of them. **+ Terrain** adds one and starts painting its
bits; × deletes it and takes its bits off its tiles.

### Working on the atlas

The atlas takes the keyboard when you click it, so these keys act on the tiles and never reach the scene.
The status bar names the tile under the pointer and what it carries, and explains the corner marks:
red for solid, yellow for animated, green for any other metadata.

| Control | Does |
|---|---|
| **Click / drag** | Selects a tile, or a rectangle of tiles. |
| **Shift + drag** | Adds the rectangle to the selection. |
| **Ctrl + click** | Toggles tiles in or out of the selection. |
| **Arrow keys** | Move the selection one tile; with **Shift**, extend it. |
| **Ctrl+A** | Selects every tile. |
| **Esc** | Clears the selection (or cancels frame picking). |
| **Delete** | Clears the selected tiles' metadata. |
| **Ctrl+C / Ctrl+V** | Copies the first selected tile's metadata, and pastes it onto the selection. |
| **Wheel** | Zooms about the pointer, as the viewport does. |
| **Right-drag** | Pans, as everywhere in Studio (the middle button pans too). A right click that does not move is still a click. |
| **Fit / 1:1** | Fit the whole atlas in view, or show it at one atlas pixel per screen pixel. A tileset opens fitted. |
| **Hide empty** | The toolbar's struck-through square covers the tiles with not one visible pixel and leaves them out of selections, so a sparse sheet reads as the tiles it has. The same toggle is on the tile palette in Tilemap mode, and Studio remembers it. |
| **Edit regions** | With the tileset cut into regions, the toolbar's region button edits them on the atlas: drag on empty atlas to draw one, drag a region to move it and its corner to size it. **Delete** removes the selected regions, and the arrow keys step through them in order. Each change is one undo step, and the tiles' metadata follows the regions it belongs to. |

> Sprites reference a **tileset and a tile index**, not a raw texture. That is what lets one atlas
> back a whole set of sprites and animations.

## Importing images

In the 2D view an image brought in (the Assets panel's **Import**, a drop on Assets, or a drop on the view)
is asked about first, as a model is: what it becomes, how it is cut and how big its pixels are. The image
shows with the grid it was read as drawn over it, one image at a time. In the 3D view an image comes in as a
texture.

| Field | What it does |
|---|---|
| **Makes** | **Texture**: the image only, for a backdrop, a material or a tileset made later. **Sprite**: the whole image as one sprite (a tileset of one tile). **Sheet**: cut into a grid, a tileset's tiles or a character's frames. It starts on what the image reads as; a picture over 1024 × 1024 with no transparency starts as a texture. |
| **Cell size** | A sheet's cell, in pixels, read from the image: tiles drawn edge to edge, or frames floating in their cells with transparency between them, non-square cells included. **Guess** goes back to what was read. |
| **Animations: a clip a row** | For a sheet of a character's frames (on by default when the cells hold floating pictures): also make a [sprite animation](sprite-animation.md) on the new tileset, each row a clip named after it (`row 1`, `row 2`...) running from the row's first cell to its last with a picture, at 10 frames a second. Rename the clips and add the state machine in its tab. |
| **Pixels per unit** | Art pixels in a world unit, from **Project ▸ 2D**: a 16 px cell at 16 is one unit. |
| **Pixel art** | Unfiltered with no mipmaps, so every pixel stays a crisp square. From **Project ▸ 2D**. |
| **The same for the other images** | With several images, the rest go the same way, each cut by the grid read from its own pixels: one that reads as a single sprite stays one. |

**Import** adds the texture, and for a sprite or a sheet its tileset, to Assets. Dropped on the view, each
sprite or sheet also becomes a sprite there (its first cell), side by side from where it was dropped and
selected together.

Assets dragged onto the view make sprites too. A **tileset** makes a sprite of its first tile, flat in the
2D view and facing the camera in the 3D one. In the 2D view a **texture** makes a sprite of the whole image,
through the tileset that already cuts it whole or a new one at the scene's pixels per unit.

## Tilemaps

Add one from **2D ▸ Tilemap** — orthogonal, 1×1 cells, one "Ground" layer. In a 2D scene it builds no 3D
colliders (only 2D bodies walk on it) and its sprite order is the project's (**Project ▸ 2D ▸ Sprite order**):
**Side view** draws sprites on top of the tiles, **Top-down** sorts them by their feet.

**Tilemap** — the node's inspector section: the grid kind — **orthogonal, isometric or hexagonal**,
with an orientation, offset and side length for hexagons — the cell width and height, the
[entity layer](#layers) sprites sort against, the **sprite order** on it, and the
[collision depth](#collision). Painting and the layer stack are in [Tilemap mode](#tilemap-mode).

- **Sprite order** — **By Y** (the default) suits a top-down map: a sprite sorts by the height of its base,
  so a character lower on screen draws in front, and against a Y-sorted layer's tile rows. **Side view**
  suits a platformer: sprites draw over the entity layer's tiles, by [sorting order](#sprites) and then
  scene order, never by height, so a character jumping past another never slips behind it.

Tilemaps are chunked and effectively infinite: you can paint outward as far as you like without
declaring a size up front.

### Tilemap

The Tilemap node's own section: its grid, how its sprites sort, and the colliders it builds.

| Field | Meaning |
|---|---|
| **Grid** | How a cell coordinate is laid out: **orthogonal**, **isometric** (a screen-space diamond on the XY plane, not a 3D projection) or **hexagonal**. |
| **Cell size** | The world size of one cell's bounding box, width and height. |
| **Orientation** | A hexagon's **pointy top** or **flat top**. |
| **Offset** | Which line of hexagons gets the half-cell shove: odd or even rows (pointy), columns (flat). |
| **Side length** | The length of the hexagon's two axis-aligned sides. |
| **Sprite order** | **By Y** for a top-down map, **Side view** for a platformer (above). |
| **3D colliders** | Build 3D physics boxes from the solid tiles, for 3D bodies on the XY plane. Off for a map only 2D character bodies walk on: they read its tiles directly. |
| **Collision depth** | The half-depth along Z of the generated colliders. Square grids merge their solid cells into large boxes; isometric and hexagonal maps emit one prism per solid cell. |
| **Stamp onto scene map** | Inside a template: lay its tiles onto the scene's own tilemap where a copy is placed (see [Tilemaps in templates](#tilemaps-in-templates)). On by default. |
| **Entity layer** | The layer sprites join the draw band of when they depth-sort. |
| **Layers** | How many layers the map has; they are edited in Tilemap mode. |

## Tilemaps in templates

A tilemap inside a [template](scene-authoring.md#templates) is a **stamp**. Where a copy of the template is placed
in a scene that has its own tilemap, the copy's tiles replace the map's tiles under them. So a house, with its floor,
walls, collision tiles, Light Occluder 2Ds and torches, is built once as a template and placed on a large map as
many times as needed, instead of being painted tile by tile each time.

- **Which map.** The scene's own tilemap is the first one not inside a placed copy. A scene with no tilemap of its
  own leaves its templates' tilemaps as maps of their own.
- **Which layers.** Each layer of the template's tilemap writes onto the scene map's layer with the same name (case
  and spaces at the ends ignored): the template's **Walls** onto the map's **Walls**, **Collision** onto
  **Collision**. A cell the template leaves empty keeps the map's tile. A layer whose name the map has not got is
  added to the map, with the template layer's settings. A layer the map has, but which paints from another
  tileset, clears the map's tiles under it and is drawn on a layer of its own, in the same draw band right above it.
- **Where.** Cell for cell, like a block of tiles laid by the brush: the template's cell (0, 0) lands on the map's
  cell under its centre, and its other cells on the cells beside it. The template's own cell size and grid kind do
  not matter. Moving the copy moves the tiles a whole cell at a time.
- **In Studio** the map shows the copy's tiles in place, exactly as the application will. The map's own cells
  stay as they were painted: move or delete the copy and they come back. A click on the copy's tiles selects the
  copy. Tilemap mode paints the map, not the copy, and the copy's tiles stay on top of what is painted under them.
  The copy's **Tilemap** section names the map it is stamped onto and the layers it writes, marking the ones it adds.
- **When the application runs**, a build (Play, Play in window, Publish) writes every placed copy's tiles into the
  map for good: each scene ships one tilemap, and the copies' tilemaps become empty nodes holding the copies' other
  nodes. A copy a script spawns (`scene.instantiate`) writes its tiles onto the map as it appears; removing it does
  not put the old tiles back ([Stamps](../scripting/terrain-tilemap.md#stamps)).
- **Several copies** that overlap are laid in scene order (breadth first): the later one wins.
- **Stamp onto scene map**, in the Tilemap section, is on by default. Off, the template's tilemap is a map of its
  own wherever it is placed. Expose it with its eye to choose per copy.

Collision comes with the tiles: a tile its tileset makes solid, or any tile on a collision layer, collides where the
copy lays it. Light Occluder 2Ds, Collider 2Ds, lights and sprites in the template stay ordinary nodes of the copy.

## Tilemap mode

Switch to **Tilemap mode** (2D scenes only) from the mode switch, or press **Tab** with the pointer over the
view; **Tab** again goes back to Scene mode. **Tilemap Tools** opens beside Properties with **Tilemap Layers**
the tab next to it, and a toolbar runs along the bottom of the view. It paints the
selected tilemap, or the one the selected node is under; otherwise the one it painted last, and
selecting another tilemap while in the mode paints that one.

| Tool | Key | Does |
|---|---|---|
| **Brush** | **1** | Paint the tiles picked in the palette. A block of tiles is laid as a block, repeated edge to edge from where the stroke began, so a drag lays it as a pattern. |
| **Eraser** | **2** | Clear cells on the layer being painted. Where a [terrain](#auto-tiling) loses a tile, the tiles around it join up again. |
| **Line** | **3** | Drag a straight line; it is laid when you let go. |
| **Rect** | **4** | Drag a rectangle and fill it with the picked tiles (a block fills it as a pattern). |
| **Bucket** | **5** | Fill the joined cells that match the one clicked. It fills once per click, however far you drag. |
| **Select** | **6** | Drag to select cells; see [Selecting tiles](#selecting-tiles). |
| **Pick** | **7** | Take the tile under the pointer, turned as it is, and go back to the Brush. Drag over several cells to take them as a block. |
| **Random** | **8** | Paint tiles drawn from a [variant set](#variants) of the tileset, or, with no set chosen, from the tiles picked in the palette. |
| **Terrain** | **9** | Paint a [terrain](#auto-tiling); its edges and corners join on their own. |
| **Room** | **0** | Drag out a [Room](#room) on the grid, as wide and tall as the cells covered. It is added beside the scene's other rooms and selected. |

A fast drag leaves no gaps: the brush fills in every cell between two pointer positions, and paints
each cell once per stroke. Hold **Shift** with a tool that lays tiles to clear them instead, and **Alt**
to pick with any tool (a click takes one tile, a drag a block) and carry on with it. **Ctrl+Z undoes a
whole stroke**, not one tile; every layer edit (add, remove, reorder, lock, rename, a setting, the
layer's tileset) is a step of its own.

**Turn** — **Flip X** (**X**) mirrors what the brush places left to right, **Flip Y** (**Y**) mirrors it
top to bottom and **Turn** (**Z**) turns it a quarter clockwise; each acts on the turn already there, so
any of the eight ways to turn and mirror a tile is a few presses away. A block turns as a whole: mirrored
across, its columns swap too, and turned a quarter, a row of tiles stands up. The **F** beside the buttons
shows the turn as it is now, and **Reset turn** puts the tiles back as the tileset draws them.

**The palette** at the bottom of the tools panel shows the painted layer's tileset: pick a tile, or drag
across several for a block. The wheel zooms it and a right drag pans it, as on the atlas. Choose the layer's
tileset from its list, or drop one on it from Assets.

**The cursor** outlines in yellow the cells the tool would touch under the pointer, and the grid's lines round the
hovered cell take the same colour, fading out over the three cells around it, so you can see where you are at any
zoom; the tiles themselves are left as they are. The glow follows a drag's end too, and goes when the pointer leaves
the map or the mode.

**The toolbar** repeats the tools and the turns, and names the layer being painted, with a list to
change it. When the brush cannot paint that layer it says why instead: **Locked**, **Hidden** (hidden
in the view, or another layer soloed) or **No tileset**; a stroke there only repeats the reason.

**Right mouse** — dragging pans the view, as it does everywhere. A click without moving opens a menu for
the cell under the pointer: **Pick this tile**, **Select all of this tile** (every cell of its layer
holding the same tile), **Paint its layer** (choose among the layers that have a tile there), **Fill
here** and **Erase here** on the layer being painted.

### Tilemap keys

The keys of Tilemap mode, which **Help ▸ Keyboard Shortcuts** lists while it is on.

| Key | Does |
|---|---|
| **1** … **0** | Brush, Eraser, Line, Rect, Bucket, Select, Pick, Random, Terrain, Room |
| **X** / **Y** / **Z** | Flip X / Flip Y / Turn what the brush places |
| **Shift** with a tool that lays tiles | Clear them instead |
| **Alt** with any tool | Pick: a click takes one tile, a drag a block |
| **Ctrl+Z** | Undo the whole stroke |
| **Tab** | Back to Scene mode (with the pointer over the view) |

Every key can be changed in **Options ▸ Studio ▸ Keyboard** (the Tilemap group), where they show as they are
now. They only work in Tilemap mode, so they can be the same as keys used elsewhere.

### Selecting tiles

The **Select** tool works on the cells of one layer. Drag a rectangle to select it, hold **Shift** to add
another, and click without dragging to let go of the selection; **Escape** lets go too, and **Ctrl+A**
selects every painted cell of the layer. The selection is outlined in violet.

| Key | Does |
|---|---|
| **Ctrl+C** | Copy the selected tiles. |
| **Ctrl+X** | Copy them and clear the cells. |
| **Ctrl+V** | Put the copy on the Brush, to lay wherever you click. |
| **Delete** | Clear the selected cells. |

Drag from inside the selection to move its tiles: they are lifted and put down where you let go, as one
step to undo. While the Select tool is out these keys act on tiles only, never on the scene's nodes, so
**Delete** cannot remove the map itself.

## Layers

Each layer has its own tileset and its own place in the draw order. Use them to separate ground,
detail, props and anything the player walks behind. The brush paints the layer highlighted in
**Tilemap Layers** (or chosen in the toolbar); **Add layer** adds one over it, in the same draw band,
with the same tileset.

The list is in draw order, the layer drawn on top first: drag a row to move it. Each row has:

- **Eye** — hide the layer in Studio's view only; the application still draws it (that is **Visible in application**).
- **Solo** — show this layer alone in Studio's view.
- **Lock** — the brush leaves a locked layer alone, so it cannot be painted over by mistake.

**Dim other layers** draws every layer but the one being painted faded, while in Tilemap mode. Hiding,
solo and dimming are never saved with the scene.

One layer is the map's **entity layer**: the draw band sprites and particle systems join. Layers below it
draw behind them and layers above it in front, and on it they order by the map's
[sprite order](#tilemaps).

The selected layer's settings are under the list:

| Field | Meaning |
|---|---|
| **Name** | What the layer is called in the list and the toolbar. |
| **Visible in application** | Whether the application draws the layer at all. |
| **Opacity** | How opaque the whole layer is drawn, 0 to 1. |
| **Draw band** | The layer's place among the map's draw bands: a higher band draws over a lower one. |
| **Z offset** | A small nudge along Z, so two layers in the same draw band do not flicker over each other. |
| **Parallax** | How the layer scrolls with the camera, X and Y: 1 moves with the world, 0 stays pinned to the camera, between them reads as far away. A layer that is not at 1, 1 does not collide. |
| **Y-sorted** | Sorts the layer's tiles by their rows against sprites, for a top-down map's walls and trees. |
| **Lit** | The layer takes the scene's lights and its [2D ambient](#2d-lighting) instead of showing its tiles as painted, bent by its tileset's normal map when it has one. Off, the layer draws as painted whatever lights are near. |
| **Collision layer** | Every tile painted on this layer is solid, whatever its tileset says: paint the collision on a layer of its own. |
| **Entity layer** | Make this layer the one sprites join. |

## Collision

Give tiles a **collision** in the tileset — solid, a one-way platform, a slope, a shape of its own — and the tilemap collides:
nothing is placed per tile.

- **2D character bodies** ([2D physics](#2d-physics)) read the painted tiles directly, every kind of
  collision, the moment a tile is painted or erased.
- **3D bodies** on the XY plane collide with colliders the map builds from its solid tiles, merged into as
  few boxes as possible, so a hand-painted floor becomes a handful of colliders rather than hundreds.
  **Collision depth** on the node controls how thick they are in the third axis. A map only 2D bodies
  walk on turns **3D colliders** off and builds none.

## 2D physics

2D applications move their characters with the 2D physics, which reads tilemaps' tiles (solid, one-way, slopes,
custom shapes) and 2D colliders, every frame the application plays. Character Body 2Ds, Collider 2Ds and Triggers are in the Add
catalog's [2D](scene-authoring.md#2d) category, which the 2D view shows first.

### Character Body 2D

A **Character Body 2D** (**2D ▸ Character Body 2D**) is a character's body, the 2D twin of a
[Character](ai-agents.md): a box standing on its feet at the node's position — give its sprite a pivot at the
feet and the two line up. It slides along walls, lands on floors and one-way platforms, walks up and down
slopes and steps (up to its **step height**), and keeps its sprite children facing the way it faces
(**flip sprites**).

It walks or flies, runs and jumps because something drives it: a **Controller** controls it, as a 3D
Character's does, reading the player's input actions or deciding as an AI. Undriven it falls and keeps
whatever velocity a script gives it.

Its presets (the menu in the card's title) set how it moves: **Platformer**, the default, runs and jumps
under gravity; **Top-Down** walks in every direction with no gravity and no jump; **Flyer** floats in every
direction, easing in and out. Its box, layer and driver stay yours.

- **Size** — the box's width and height.
- **Layer** — the [collision layer](physics.md#layers) it is on, one of the project's, named for 2D and 3D
  alike; a [Trigger](#trigger-2d) sees it if the trigger looks for that layer, an AI if its **Sees layers** do.
- **One-way platforms** — on, one-way platforms hold it up; off, it passes through them both ways, as a bat
  or a ghost does.
- **Driven by** — the controller controlling it, or **Add Player Controller** (reads **Move** and **Jump**)
  and **Add AI Controller**, which add one as its last child.
- **Movement** — **Walk**, on the ground under gravity, or **Fly**, on both axes with no gravity; its
  **walk speed**, **run speed** (while the controller sprints), **acceleration**, and for a walker its
  **deceleration** and **air control** (the share of steering it keeps in the air).
- **Jump** — **jump height** and **time to apex**, the way a designer thinks, rather than a gravity and a
  launch speed (both are shown); **fall gravity** above 1 falls faster than it rose, which reads as weight;
  **coyote time** still jumps just after walking off a ledge, and a press within **jump buffer** before
  landing jumps on landing. Down and jump on a one-way platform drops through it.
- **Advanced** — **gravity scale**, which scripts change at run time, and **drive without a controller**.

| Field | Meaning |
|---|---|
| **Size** | The box's width and height, standing on the node's position (its feet). |
| **Layer** | The collision layer it is on. |
| **Step height** | The most it climbs walking, in world units: a step, the rise of a slope. |
| **Flip sprites** | Mirror its sprite children to face the way it faces. |
| **One-way platforms** | One-way platforms hold it up. Off: it passes through them both ways. |
| **Movement** | **Walk**, on the ground under gravity, or **Fly**, on both axes with no gravity. |
| **Walk speed** | Units per second with the stick fully over. |
| **Run speed** | While the controller sprints. |
| **Acceleration** | Getting up to speed, in units per second squared. |
| **Deceleration** | Slowing to a stop on the ground. |
| **Air control** | The share of acceleration steering has in the air: low commits a jump. |
| **Jump height** | The apex of a jump, in units above the take-off. |
| **Time to apex** | Seconds to the apex: gravity and the launch speed follow from the two. |
| **Fall gravity** | Gravity on the way down, times the rise's: above 1 reads as weight. |
| **Max fall speed** | The fastest it falls. |
| **Coyote time** | Seconds after walking off a ledge a jump still counts as from the ground. |
| **Jump buffer** | Seconds a press before landing is remembered for. |
| **Gravity scale** | A multiplier on gravity, which scripts change at run time: 0 holds the height through a dash. |
| **Drive without a controller** | Run its locomotion every frame even with no controller or script driving it. |

### Driving a 2D body

The body owns walking and jumping; an application's own moves are its script's, the way the 3D examples add a roll
or a lunge over a Character's walking. A dash, a double jump, a wall slide and wall jump, a jump that is
shorter when the button is let go — Duskwell's warrior has all of them, in `examples/duskwell/Assets/Characters/Warrior/Scripts/DuskPlayer.ts`.

They go in the script's `onMove2D(dt, substep)`, which runs every physics substep (1/120 s or shorter),
before the engine steers, so a move comes out the same at any frame rate. The script reads the body
(`isGrounded`, `onWall`, `canJump`, `jumpRequested`) and writes `velocity2D`; `consumeJump()` takes a jump
press for its own jump. Return `true` to own the substep: the engine's steering and jump skip it while
gravity (times **gravity scale**) and collision still run — a dash returns `true` with gravity scale 0.
See [Characters and controllers](../scripting/characters-and-controllers.md).

### Collider 2D

A **Collider 2D** (**2D ▸ Collider 2D**) is a box, a circle, a capsule or a convex polygon, centred on the
node, that bodies collide with like tiles: **solid**, or a **one-way platform**. **Enabled** off and nothing collides with it (a door that
opened). Everything under it moves with it. Its presets set what it is: a **Platform** (a static ledge 4
units wide), a **One-Way** ledge, or a **Crate** (a 1-unit box with mass); its layers stay yours.

- **Mass** `0` (the default): it stays where it is put. Move the node (a script, a sequence) and it is a
  moving platform: a body standing on it rides along.
- **Mass** above `0`: it falls, **gravity scale** times the 2D world's gravity, and lands on the tilemaps'
  solid and one-way tiles and on other Collider 2Ds — a crate knocked off a ledge, a boulder. It slides to
  a stop on the ground. A script can give it a velocity (`velocity2D`) to throw it; `grounded` says
  whether it rests on something.
- **Shape** other than **Box**: bodies meet its outline. A character stands on its top, walks up and down a
  side no steeper than 50° as it walks a slope, is stopped by a steeper one, steps over a low one as it steps
  over a low ledge, and bumps its head on its underside: a boulder, a rounded hill, a tilted plank, a ramp.
  It turns and scales with its node (a box keeps square to the world and is sized by **Size**), and it stays
  where it is put: only a box falls. A one-way shape is stood on along its top and passed everywhere else.
- **Layer** and **Collides with** — the [collision layer](physics.md#layers) it is on and the layers it lands
  on. Two Collider 2Ds collide when each one's **Collides with** holds the other's **Layer**. Tilemaps are on
  **Default**: leave it out and the collider falls through the tiles.

| Field | Meaning |
|---|---|
| **Shape** | **Box**, **Circle**, **Capsule** or **Polygon**. Choosing a polygon starts it on the box's corners; a circle starts as wide as the box. |
| **Size** | Width and height, in world units, centred on the node: a box's, or a capsule's (its round ends span the narrower side). |
| **Radius** | A circle's radius, in the node's units. |
| **Kind** | **Solid**, a block; or a **One-way platform**, stood on from above and passed from below. |
| **Mass** | A box only. 0: it stays where it is put, or where a script moves it. Above 0 it falls onto the tilemaps and other colliders. |
| **Gravity scale** | How strongly gravity pulls it, times the 2D world's. |
| **Layer** | The collision layer it is on. |
| **Collides with** | The layers it lands on and stops at. Tilemaps are on Default. |
| **Enabled** | Off, nothing collides with it (a door that opened). |

A **Polygon**'s corners are dragged in the view ([rect grips](#rect-grips)). Its **From sprite** button (under the
fields) sets them to the outline around the opaque pixels of a sprite the collider carries, sits on or sits beside,
cut down to at most ten corners on the picture's pixels: a rock or a crate drawn with rounded corners gets a collider
that fits it. Bodies meet a polygon as one convex piece: corners that fold inward are drawn in the warning colour,
the hint under the fields says so, and bodies meet the shape around them. A circle and a capsule are drawn and met
as twelve-sided outlines, flat on top, so a body stands still on them.

### Trigger 2D

A **Trigger** (**2D ▸ Trigger**) in a 2D scene is a trigger box, centred on the node and moved by its
**offset**, that tells scripts what comes in and goes out — `onTriggerEnter(other)` and
`onTriggerExit(other)`, on the trigger and on what came in. It sees Character Body 2Ds and Collider 2Ds on
the layers it **detects**, and with **detect triggers**, other triggers (a sword's hitbox seeing an enemy's
hurtbox). As the child of a character body it moves with it, its offset mirrored when the character faces
left. A pickup, a checkpoint, a hazard, a hitbox, a pressure plate a crate lands on.

The same node in a 3D scene is a 3D [Trigger](physics.md#trigger) of shapes. A scene saved with Area 2Ds
loads them as Triggers.

## Sprites

A sprite's inspector has three sections: the **Tileset** it draws from, its own section (**Sprite**
or **Animated Sprite**), and **Appearance**.

**Tileset** — which tileset the sprite draws from, with ✎ to edit it. **+ Tileset from image…**
imports an image and slices it into a new tileset, cut by the grid read from it, and leaves you on the
sprite; **Use existing…** picks one, or drag a tileset from the Assets panel onto the slot. Unlinked, the
sprite draws nothing.

### Sprite

A static sprite: a tileset plus one tile index, picked on the tile grid.

| Field | Meaning |
|---|---|
| **Constraints** | How the sprite turns to the camera (below): **Free**, **Spherical** or **Cylindrical**. One added in the 2D view starts **Free**, flat in the plane; one added in the 3D view **Spherical**. |

### Animated Sprite

An ordered list of tiles with fps and loop. **Frames from** chooses where the
list comes from: the node itself, or the tile's own animation metadata in the tileset, which is the
better choice when the same animation is used in several places.

- **Frames** — the sprite's own list: drag a rectangle over the atlas to set the frames in reading
  order, or type the order (`0,1,2,3,2,1`) for anything a rectangle cannot say.
- **Tile** — the tile whose animation this sprite plays. **Edit in tileset…** opens the tileset to
  give a tile one; a tile without one holds still.
- **Playback** — the **Frames per second** either way. For its own frame list it is the sprite's
  rate, with **Loop** and the loop length under it; for a tile's animation it shows the tile's rate
  from the tileset, and typing another value speeds up or slows down this sprite only (↺ follows the
  tile again).
- **Random start** — each copy starts on a random frame of its own list, so a row of the same sprite
  (torches along a wall) does not flicker in step. It applies when the sprite spawns.

| Field | Meaning |
|---|---|
| **Frames per second** | How fast its own frame list plays. |
| **Loop** | Start the list over at its end; off, the last frame holds. |
| **Random start** | Each copy starts on a random frame of its own list. |

### Appearance

Tint, opacity, blending, sorting order, pivot, flip, lit, exposure weight, follow light, soft fade, transparency, which sides draw, and wireframe. A tileset with
**overdrive** makes its sprites glow through bloom; the value belongs to the tileset, and the section
only reports it.

- **Blending** — **Alpha** draws the sprite over what is behind it. **Additive** adds it as light, for
  fire and glows: black parts vanish and overlapping sprites brighten each other.
- **Sorting order** — a whole number; higher draws later, on top, whatever the distances say. In a 3D
  scene sprites draw by sorting order first and back to front within one, so a muzzle flash at 1 stays
  over the smoke around it. In a 2D scene it offsets the sprite's band from the
  [entity layer](#layers), as a particle emitter's sorting order does: 1 draws over the next layer up.
  0, the default, leaves the order to depth.
- **Pivot** — the point of the image that sits at the node's position: 0, 0 its bottom-left corner, 1, 1
  its top-right, 0.5, 0.5 (the default) its centre. The nine points before its numbers put it on a corner, an
  edge's middle or the centre in one click; the bottom middle is the base. A character
  pivots at its feet: its position is then where it stands, and it turns about its own body. For a sheet
  with empty space under the feet, the pivot's height is that space over the frame's height.
- **Flip**, **Flip X**, **Flip Y** — the row under the pivot, two toggles: **Flip X** mirrors the image left to
  right, **Flip Y** top to bottom, both about the pivot; a character facing the other way. In a template's tab one eye
  exposes both, so each placed copy can face its own way.
- **Lit** — the sprite takes the scene's light instead of showing its texture as it is: the key light
  (the sun, or the moon) and the shadows it casts on the sprite, the sky and ambient light, and every
  point and spot light that reaches it, per pixel, so smoke over a fire is lit from below by the fire and
  from the side by a torch beside it. Its tileset's **Lighting maps** decide how: relit from each light's
  direction with six-way lightmaps (smoke), shaded as a surface with a normal map (a liquid's splash),
  or flat with neither. The **Tint** is then the colour of what scatters the light: a grey for smoke.
  A lit sprite takes the camera's whole exposure, like a model; **Exposure weight** applies only to what
  it emits (the fire a six-way negative map marks).
- **Receive shadows** and **Shadow intensity** — a lit sprite in a 2D scene darkens where a
  [Light Occluder 2D](#light-occluder-2d) blocks a light that Casts Shadows ([2D shadows](#2d-shadows)): a character
  walking behind a wall goes dark. At intensity **1** (the default) a sprite no light reaches shows the 2D ambient; at
  **0.5** half the blocked light still reaches it. Off, light reaches it through every occluder (a ghost, a glow).
- **Exposure weight** — how much the camera's exposure brightens the sprite. A sprite is unlit, so at 1
  (the default) it is multiplied by the exposure like everything lit, and a flame that reads right in
  daylight turns to a white smear at night or in a dark interior, where the exposure is hundreds of times
  higher. At 0 it keeps the same brightness under any exposure; fire usually wants a little (0.1), so it
  still glows brighter in the dark.
- **Follow Light** — a point or spot light nearby, by name, whose flicker the sprite's brightness follows,
  with **Follow Amount** for how much of it: a flame swelling on the beat of its torch's light (the light's
  own **Flicker**). Lights are found under the sprite's parent and a couple of levels above.
- **Soft fade** — in metres: the sprite fades out over that distance as it nears the opaque surface behind
  it, as soft particles do. At 0 a sprite is cut along a hard line wherever it goes into a surface, so a
  flame set into its torch shows a straight edge at the torch head. Above 0 the edge melts away. The sprite
  is still hidden by whatever stands in front of it, so the torch head seen from below hides the flame. A
  flame wants a few centimetres to a little over a decimetre.

| Field | Meaning |
|---|---|
| **Tint** | A colour the image is multiplied by; a lit sprite's is the colour of what scatters the light. |
| **Opacity** | How much of the sprite shows. |
| **Transparent** | Draw it blended over what is behind it, in the transparent pass. |
| **Sides** | Which faces draw: **Double**, **Front** or **Back**. |
| **Wireframe** | Draw its quad's edges only. |

Both support **billboarding** (**Constraints**: `free`, `spherical`, `cylindrical`), which matters in
3D scenes where sprites are used for effects.

- **Free** — the sprite keeps its own rotation.
- **Spherical** — the sprite lies in the screen's plane, the usual choice for particles and icons.
- **Cylindrical** — the sprite keeps its own upright axis and turns about it to face the camera's
  position. A flame, a tree card or a smoke column at the edge of a wide view faces the eye, rather than
  lying parallel to the screen, squashed and leaning. With an orthographic camera it faces the view
  direction.

### Clips

An animated sprite can carry an **animation set** instead of one frame list: a character's named **clips** —
idle, run, jump, fall, attack, hurt, death — each a list of the tileset's frames with its own frames per
second, playing **loop**, **once** or **ping-pong**. A frame can stay on screen for its own time, fire
**events** (a footstep, the moment a sword connects: scripts hear `onAnimationEvent(event, clip)` on the
sprite and on its parent) and switch **hitboxes** on — a Trigger of the character, by name, resized for that
frame; every hitbox the set names is off on the frames that do not list it. A clip can set its own pivot,
and a once-clip can name the clip that follows it (an attack's recovery into idle).

A set can also carry a **state machine** that picks the clip: states that each play a clip, and transitions
between them on conditions over parameters (an AND/OR tree, as the 3D animation machine's), after an
**exit time** if given, from one state or from any. A sprite inside a Character Body 2D gets the body's state
as parameters every frame — `grounded`, `velocityX`, `velocityY`, `speedX`, `onWall`, `facing`, `isJumping`,
and the one-frame triggers `jumped`, `landed` — and scripts add their own (`setParam('dashing', true)`,
`fireTrigger('attack')`).

A set is a [sprite animation](sprite-animation.md), a `.spriteanim` asset made and edited in its own tab. The **Clips**
section picks the one the sprite plays (or drop one from the Assets panel); the sprite keeps a copy, takes the
animation's tileset, and is updated when the animation is saved. The pencil opens it, or makes one. A sprite whose clips
are its own saves them to the library with the button beside the picker, linking the other sprites that play the same
clips too. The section also shows what is playing (and the state that chose it), and previews any clip in the
viewport.

### Draw order and batching

Sprites draw in the order above: by sorting order, then by depth — back to front in 3D; on a tilemap's
entity layer, by the base's Y or in scene order, as its [sprite order](#tilemaps) says; in a 2D scene
without a tilemap, by Z and then scene order. They do not cost a draw call each: sprites that share a **tileset**, a **blending**, the same
**sides** and **wireframe** setting, and whether they are **Lit**, go out together as one draw, and so do
Studio's icons. Everything else (tint, opacity, the tile or animation frame, exposure weight, follow
light, soft fade, a lit sprite's light) is the sprite's own and never splits a draw.

The order is kept exactly. A sprite joins an earlier draw only where that cannot change a pixel: two
additive sprites can trade places (adding light is order-free), and so can two that do not overlap on
screen. Packing the sprites a scene uses into one tileset is what lets thousands of them draw in a handful
of calls; mixing alpha and additive sprites that overlap splits more of them. The Performance panel's
**Scene** section shows the sprites drawn and the draws they went out in.

## Picking in the viewport

A tilemap uses an analytic picker and **only registers a hit where a tile is actually painted**, so
clicking a gap selects what is behind it rather than the map. A sprite, likewise, is picked only where its image is
drawn: a click on its transparent corners selects what is behind it.

## The 2D view

In Studio a 2D scene is viewed through an orthographic camera of Studio's own, which the application never sees. The
viewport's 2D/3D switch changes the view without changing the scene's authored dimension. A template opens in the
view it is made for: one holding a 2D node (a tilemap, a 2D body, a Camera 2D, a Room) or only flat sprites opens
in 2D, framed on its content.

- **Drag** with the left, right or middle button to pan: the scene stays under the pointer at any zoom. In
  Tilemap mode, where the left button paints, the right and middle buttons pan.
- **The wheel** zooms about the point under the pointer. In a pixel-art project (Options ▸ Project ▸ General ▸
  2D) each notch steps between whole-pixel zooms, so art pixels stay square; otherwise the zoom is smooth.
- **=** and **-** zoom in and out a step about the pointer, **Alt+0** shows the art 1:1 (one art pixel on one
  screen pixel), and **Home** frames everything in the scene (also **View ▸ Frame All**, in 3D too).
- **The chip** in the bottom-right corner reads the zoom (100% is 1:1) and the point under the pointer: in world
  units, in art pixels, and the cell of the tilemap under it. Click it to show the art 1:1.
- **The grid** lies on the cells of the tilemap being painted (else the selected one, else the scene's first),
  starting at its origin, so its lines sit on the tile edges, in the cells' own shape: squares on an orthogonal map,
  diamonds on an isometric one, hexagons on a hexagonal one (pointy- or flat-topped, shifted rows or columns as the
  map's Grid fields lay them). Every tenth line is stronger far out, except on hexagons; close up, finer square lines
  mark single art pixels. A scene with no tilemap gets 1 unit squares.

The art pixel is the scene's Camera 2D's pixels per unit, or the project's where the scene has none.

### Moving things in 2D

The 2D view's gizmo is the 3D one kept to the XY plane: Move and Scale along X, along Y, in the plane and from the
centre, and Rotate about Z only. Dragging the centre moves in the plane. Scaling from the centre leaves Z alone, so a
sprite keeps its depth. The 2D world's boxes, a Tilemap, a Room, a Camera 2D, a box Collider 2D or Light Occluder 2D,
a Character Body 2D and a 2D scene's Trigger, stand square to the world and are sized by their own fields, which their
[rect grips](#rect-grips) drag. For them the gizmo moves only: Rotate and Scale are greyed out, with the reason on the
button, and the gizmo shows Move while one of them is selected. A circle, capsule or polygon Collider 2D (or Light
Occluder 2D) turns and scales with its node, so the whole gizmo works on it.

A move keeps to the grid on screen, landing in its cells rather than moving by steps, so a node that starts
anywhere lands in one:

- **Alt** held: in the grid's cells (the tilemap's, from its origin; 1 unit cells with no tilemap).
- **Grid snap** (the grid button beside the gizmo modes): in the cells always, Alt or not.
- **Pixel snap** (the button beside it, on by default): on whole art pixels otherwise, so nothing ends up between
  two pixels.

On an isometric or hexagonal map a move lands on the centre of the cell under it, **Shift** with an arrow steps to
the next cell over in that direction, and a rect grip keeps to the art pixel (those cells have no straight lines an
edge could follow). On an orthogonal map:

A node lands centred in its cells, not on their lines. One that shows a box in the view (a sprite's image, a Collider
2D, a Room, a Character Body 2D) lands with the box in the cells: a box a whole number of cells across fills them
exactly, its edges on the lines, wherever its pivot is (a one-tile torch pivoting at its base fills its tile), and a
smaller or odd-sized one sits centred in its cell. A group, or a template whose root shows nothing, lands by the box
round what its nodes show, so each keeps its place in its cell. Something placed by its origin stays on the lines: a
tilemap (its cells are its lines), a parallax layer, a Camera 2D, or a group holding one. An empty node, and a
selection of several, lands on the middle of a cell. A dragged [rect grip](#rect-grips) puts its edge on a line. Moving
the tilemap the grid lies on keeps it on the lines of the world's grid of its own cells, since its lines move with it.
Both switches are Studio preferences, kept for every project.

The **arrow keys** nudge the selection an art pixel at a time, and **Shift** with an arrow nudges it a whole
cell, from cell to cell; something off them lands in the next one first. Holding an arrow keeps moving, as one undo
step.

**Ctrl+drag** draws a selection box, which takes the 2D world's boxes by their middle as it takes sprites.
Something dropped into the 2D view (a template, an Add entry) lands on the tilemap's plane under the pointer,
snapped the same way, unless it is dropped on a model.

### Rect grips

The 2D twin of the 3D [volume handles](scene-authoring.md#volume-handles), and UI mode's box grips put on the world:
the selected Room, Collider 2D, Light Occluder 2D, Character Body 2D, 2D Trigger and 2D Nav Mesh box show their rectangle with a grip on
each corner and edge, beside the Move gizmo. Dragging a grip moves its edges and keeps the opposite ones; each kind
turns the rectangle into its own fields:

- a **Room**, a box **Collider 2D** or **Light Occluder 2D** and a **Nav Mesh** box: their **size**, the node following
  the rectangle's centre;
- a circle **Collider 2D** or **Light Occluder 2D** (the two share their shapes): its **radius**, the square round it keeping its shape about the node; a capsule: its
  **size**, along the node's turn; a polygon, in **Scale** mode: its corners stretched with the rectangle. A polygon
  also shows a grip on every corner, in any mode: drag one to move it, click the dot halfway along an edge to add a
  corner there and drag it into place, and right-click a corner to remove it (a polygon keeps at least three);
- a **Character Body 2D**: its **size**, standing on its feet, so dragging the top makes it taller where it stands;
- a **Trigger**: its **size** and **offset**, the node staying where it is (a hitbox drawn out in front of a character);
- a **Camera 2D**: its frame, whose grips **zoom** it (about its centre, keeping the reference shape), and its
  **dead zone**, dashed inside the frame, sized about its centre too. With **look ahead**, faint frames either side
  show where the view goes when the target runs;
- a **Sprite**, in **Scale** mode: its picture, whose grips **scale** the node. The corners keep the picture's shape
  and the edges stretch it; the pivot keeps its place in the picture, so it grows from the grip's opposite side.

**Shift** grows both sides about the centre, **Ctrl** drags finely, and **Escape** puts the rectangle back. A dragged
edge lands on the grid as a move does (Alt or Grid snap: the cells; Pixel snap: whole art pixels), and while
snapping it also lines up with the edges and centres of the other rooms, colliders, bodies, triggers and sprites in
the scene, a dashed guide showing the line it took. The size reads beside the grip as it changes, and each drag is
one undo step.

## 2D cameras and rooms

The application's view of a 2D scene is a Camera 2D's, and a Room says where it may go.

### Camera 2D

The application sees through a **Camera 2D** (**2D ▸ Camera 2D**, made at the project's pixels per unit), which
takes over in Play. Its presets set how it follows: **Platformer Follow** a little above the feet, looking
ahead the way the target runs; **Top-Down** centred, the same in every direction; **Fixed Room** holding each
room still and sliding to the next, one screen at a time. Its target, pixels and resolution stay yours. It is
orthographic and sized in art pixels:

- **Pixels per unit** — art pixels in a world unit; match the tilesets'.
- **Reference resolution** — the view in art pixels at **zoom** 1, at least: a 480 × 270 reference on a
  1920 × 1080 screen is drawn four times over. On a screen between whole multiples the view shows more of
  the world rather than less.
- **Pixel perfect** — every art pixel is the same whole number of screen pixels: the 2D frame is drawn at
  the art resolution and scaled up unfiltered, keeping the part of a pixel the camera has moved, so a
  slow pan glides instead of stepping a whole art pixel at a time. Off: drawn at the screen's
  resolution at whatever scale the window gives.
- **Follow** — the name of the node it follows, with a **follow offset**, a **dead zone** (the box round
  the view's centre the target moves in before the camera moves), **damping** (about how long the camera
  takes to catch up) and **look ahead** (how far it leads a moving target).
- **Confine to rooms** — keep the view inside the room the target stands in, and slide into the next one
  over **room transition** seconds when it crosses over.

Its frame (the reference resolution at its zoom) is drawn in the Studio where it stands; selected, its grips zoom it
and size its dead zone (see [Rect grips](#rect-grips)).

| Field | Meaning |
|---|---|
| **Active** | The camera the application sees through in Play. |
| **Zoom** | How far in the view is: 2 shows half the reference resolution's world, twice as big. |
| **Follow offset** | Where the camera looks from the followed node, in world units. |
| **Dead zone** | The box round the view's centre the target moves in before the camera does, in world units. |
| **Damping** | About how long the camera takes to catch up, in seconds. 0 locks it on. |
| **Look ahead** | How far ahead of a moving target the camera looks, in world units. |
| **Room transition** | How long the slide into the next room takes, in seconds. 0 cuts. |

**Output** — the screen, or a [Render Texture](assets.md#render-textures) the camera draws into: a minimap on a UI Image.
See [any camera's Output](node-inspector.md#camera).

| Field | Meaning |
|---|---|
| **Render To** | The Render Texture it draws into. Empty: the screen. |
| **Update** | While its picture is seen, every frame, every few frames, or only from a script (`camera.capture()`). |
| **Every (frames)** | How many frames from one picture to the next. |

Selected, the camera shows what it sees, effects included, on a card in the view's corner: see
[Camera preview](node-inspector.md#camera).

### Post-processing

A Camera 2D has its own chain of effects, in its **Post-Processing** section: run top to bottom, each switched on or
off and moved up or down. **Add effect…** adds a pass of your own:

- **a ready-made effect** from the table below. It is made as an ordinary
  [Screen material](models-and-materials.md#custom-materials) in the project's Materials folder, so its values and its
  code are yours to change, and any camera can use it;
- **a Screen material** the project already has, under **This project**;
- **New shader…**, which makes one and opens its tab.

Each pass of your own runs at one of two sizes, chosen on its row:

| Size | Runs on | For |
|---|---|---|
| **Art pixels** | The picture as it was drawn, one pixel for each pixel of the art, before it is scaled up to the screen. | What should line up with the art: a palette, a dither, a one-pixel outline, a wave. |
| **Screen** | The full-size picture, after the scaling. | What belongs to the glass in front of it: a television's curve, scanlines. |

Art-pixel passes always run first, since the scaling lies between the two groups. The built-in effects (bloom, lens
flare, chromatic aberration, vignette, film grain) run at the screen's size. With **Pixel perfect** off, and in the
Full 3D pipeline, nothing is scaled up: art-pixel passes run at full size, still first, and their `u_resolution` still
counts art pixels, so a shader that sizes its dots by it looks the same.

How strong the built-in effects are is the scene's, in its [Renderer settings](rendering.md), and every camera shares
it; the values of a pass of your own are its material's. **Reset to default order** keeps your passes and their sizes.
Depth of Field and God Rays are not listed: the [2D frame](#the-2d-frame) never runs them. With the Pipeline set to
Full 3D it does, and they are.

| Effect | Size | What it does | Main values |
|---|---|---|---|
| **CRT** | Screen | An old television: curved glass, scanlines, a colour mask, darker corners. | `curvature`, `lines`, `scanlines`, `mask`, `corners`, `brightness` |
| **Scanlines** | Screen | Dark lines across the picture, still or rolling. | `lines`, `strength`, `speed` |
| **LCD** | Screen | A handheld's screen: a grid between the pixels, in two shades. | `rows`, `grid`, `tint`, `dark`, `light`, `contrast` |
| **Palette** | Art pixels | Every pixel in the nearest of up to 8 colours, or of a palette texture's first row (at most 64). | `count`, `color1` to `color8`, `dither`, `fromTexture`, `colors` |
| **Dither** | Art pixels | A few levels of each colour, the shades between them drawn as dots. | `levels`, `pattern`, `amount` |
| **Posterize** | Art pixels | A few flat levels of each colour. | `levels`, `amount` |
| **Heat Haze** | Art pixels | Air shimmering between two heights of the screen. | `strength`, `scale`, `speed`, `bottom`, `top` |
| **Underwater** | Art pixels | A sway in a tinted light, darker towards the bottom. | `wave`, `scale`, `speed`, `tint`, `amount`, `darkening` |
| **Shockwave** | Art pixels | A ring that spreads from a point of the world and bends what it passes. | `center`, `progress`, `repeat`, `radius`, `width`, `strength` |
| **Glitch** | Art pixels | Rows thrown sideways and colours pulled apart, in bursts. | `amount`, `block`, `shift`, `split`, `speed` |

CRT, Scanlines and LCD draw rows of whole screen pixels. They are made with one row for each row of the camera's
reference resolution, so they sit on the art at every whole scale. **Palette** first turns the picture into the colours
the screen shows, so what comes out is exactly the palette's; a bloom, a vignette or film grain after it adds shades of
its own.

A script changes a pass by its material's name. A **Shockwave** repeats by itself every `repeat` seconds; at 0 it
waits for `progress`, from 0 (not yet) to 1 (gone):

```ts
const camera = this.findNode('Camera') as CameraNode
const wave = camera.screenMaterial('Shockwave')
wave?.properties.set('repeat', 0)
wave?.properties.set('center', [this.worldPosition[0], this.worldPosition[1]])
wave?.properties.set('progress', t)      // 0 to 1 over the wave's life
```

The values a script sets are that camera's alone. See
[Rendering (scripting)](../scripting/rendering.md#post-processing-chain).

### Room

A **Room** (**2D ▸ Room**) is one screen of a 2D world: a rectangle, **size** wide and high, centred
on the node, outlined in Studio. While the followed node stands in a room, the camera keeps its view
inside it, centring the view on a room smaller than the screen. Rooms may touch: walking out of one
slides the camera into the next, and scripts on the followed node and on the room hear `onRoomEnter` and
`onRoomExit`. Out of every room — falling down a pit, jumping past a room's top — the view stays in the
last one; only a jump far away (a teleport) frees it. **Zone** is a free label (an area of the world) for a
map or a script.

A room can also size the view: with **Set camera zoom** on, the camera takes the room's **Camera zoom** while the
followed node is in it (a cramped corridor zoomed in, a great hall zoomed out) and gives the camera's own zoom back
in a room that sets none. **Zoom change** says how it gets there: **Instant** cuts, **Linear** changes at an even
pace (even in scale: from 1 to 4 it passes 2 halfway), **Ease in** starts slow, **Ease out** ends slow and **Ease in
and out** does both, over **Zoom time** seconds. Leaving the room for one that sets no zoom changes back the same
way; between two rooms that both set one, the room entered decides. The change runs beside the slide into the room,
and the view stays inside the room at every step of it. A pixel-perfect camera glides too: while the zoom changes,
its art is scaled by the fractions between whole pixel scales (an art pixel a screen pixel wider or narrower here and
there), from the scale on screen to the whole pixel scale the new zoom rounds to, where it is pixel-perfect again.
The camera's own **Zoom** is left as it is (scripts read the zoom on screen as `viewZoom`), and rooms need
**Confine to rooms** on the camera.

In the 2D view each room's name (and zone) sits at its top-left corner, where a click selects it, while the Studio
icons are shown; a room too small on screen to hold it goes unlabelled. Selected, its grips size it. A room that sets
a camera zoom also shows, in the camera's colour, the view the Camera 2D's reference resolution covers at that zoom,
centred in the room.

| Field | Meaning |
|---|---|
| **Size** | Width and height, in world units, centred on the node. |
| **Zone** | A free label for the area the room belongs to: for a map, an ambience or a script. |
| **Set camera zoom** | The camera takes this room's zoom while the followed node is in it. |
| **Camera zoom** | The camera's zoom in this room, as the Camera 2D's **Zoom**: 2 shows half as much, twice as big. |
| **Zoom change** | How the zoom changes into this room, and back out of it: Instant, Linear, Ease in, Ease out, or Ease in and out. |
| **Zoom time** | How long the zoom takes to change, in seconds. |

### Parallax Layer

A **Parallax Layer** (**2D ▸ Parallax Layer**) is a backdrop sprite that moves with only part of the
camera's travel: **parallax** 1 moves with the world, 0 stays on screen (a sky), 0.2 is a far range. With
**repeat X** (and **repeat Y**) it fills the view however far the camera goes; repeating needs a tileset
whose one tile is the whole image, as a background imported on its own is. **Scroll** drifts it by itself
(clouds). It sorts like any sprite (negative sorting orders behind the tilemap's layers) and is selected
from the scene tree, never by a viewport click.

| Field | Meaning |
|---|---|
| **Parallax** | How much of the camera's travel the layer moves with, across and up: 1 with the world, 0 not at all (a sky). |
| **Repeat X** | Fill the view across, however far the camera goes. |
| **Repeat Y** | Fill the view up and down. |
| **Scroll** | A drift of its own, in world units a second (clouds). |

## The 2D frame

A 2D scene draws through the renderer's **flat 2D frame**: the background, then one sorted and batched
pass of tilemap layers, sprites and particles, then bloom and the rest of the camera's
[post chain](#post-processing). None of the 3D
frame runs — no shadow maps ([2D shadows](#2d-shadows) are its own), lighting pass, sky, fog, ambient occlusion, reflections, temporal antialiasing,
motion blur or exposure meter — so a 2D application spends its frame on its own art. The exposure is fixed at
1, so a pixel shows as it was drawn.

Two things follow from that:

- **3D content is not drawn** in a 2D scene: models and the sky. A scene that mixes them in (2.5D) sets
  [Renderer › 2D Scenes › Pipeline](rendering.md#2d-scenes) to **Full 3D**, which draws the whole 3D frame
  under the 2D content, as every 2D scene drew before.
- **Lights light only what is lit**: [lit sprites and lit layers](#2d-lighting). Everything else shows as
  drawn.

Switching a scene to 2D also gives it the **2D look**: no tone curve (Renderer › Tone and post ›
Tone mapper **None**), and bloom only from what is driven past white — a tileset's or sprite's
[overdrive](#atlas) — rather than the soft share of everything a 3D image gets. Switching back to 3D
restores the 3D look, unless the 2D one was retuned.

## 2D lighting

A 2D scene is lit by the same **Light** nodes as a 3D one: add a **Point Light**, a **Spotlight** or a
**Directional** light from the Add menu. What they light is opted in: a sprite with **Appearance ▸ Lit**, and
a tilemap layer with **Lit** on (in [Layers](#layers)). Everything else shows as drawn, so a lit room can sit
in an unlit scene.

Lit art is the art times the light reaching it. Where no light reaches, that is the scene's **2D ambient**
([Renderer › 2D Scenes › Ambient](rendering.md#2d-scenes)): white shows lit art as drawn, and a dark blue makes
a night that torches cut pools of light into. The lights add on top.

- **Brightness** — lights keep their real units (lumens, lux), seen at a fixed light exposure that the flat
  frame uses for every 2D scene, so a light means the same thing in every room. The light's **Presets** offer
  2D ones: **Torch** (400 lm, warm, a few tiles round it), **Lamp** (800 lm, a room), **Glow** (40 lm, cyan, a
  gem or a window), and **Moon** for a directional light (cold, over the whole scene). A light added in a 2D
  view starts from the first of them.
- **Height** — a point or spot light hangs in front of the art, by its **2D › Height** in the light's card
  (its Z). Low, it rakes across a normal map's bumps and reaches a small circle; high, it lights a wider
  circle more evenly.
- **Normal maps** — a tileset's [Normal map](#lighting-maps) bends each pixel's light, so bricks and ledges
  catch it on the side facing the light. A flipped or turned tile turns its map with it. The **Normal** slot
  can make one from the atlas. Without a map, lit art takes its light softly from every side, as a flat
  card facing the camera.
- **Shadows** — a light with **Cast Shadows** on is blocked by [Light Occluder 2Ds](#light-occluder-2d)
  ([2D shadows](#2d-shadows)).
- **What 2D does not use** — light probes and baking, so the light's card hides them in a 2D scene.

The flat frame only: a scene on the **Full 3D** pipeline lights its sprites through the 3D frame instead.

### 2D shadows

A light with **Shadows › Cast Shadows** on is stopped by the scene's [Light Occluder 2Ds](#light-occluder-2d): shapes
placed over the walls, pillars and ledges that should block light. Where an occluder stands between a lit pixel and
the light, the light does not reach that pixel, on lit layers and lit sprites alike: a torch throws the shadows of the
pillars round it across the floor, and a character walking behind a wall goes dark.

- **Hard edges** — a shadow runs straight from the corners of the occluder that casts it, crisp at any zoom, the look
  of pixel art. It has no softness and no height: it is the shape of the occluder, however high the light hangs.
- **What takes them** — lit tiles and lit sprites, each by its own **Shadow intensity**: a tile's in the tileset's
  [Selected tiles](#selected-tiles) card, a sprite's in [Appearance](#appearance). At 1 (the default) a spot no light
  reaches shows exactly the scene's 2D ambient; at 0 the tile or sprite ignores shadows. Unlit art never darkens:
  a character, an enemy or a prop takes shadows only with **Lit** on in its Appearance (which also lights it by the
  scene's lights and 2D ambient), and its Appearance says so while the scene has occluders.
- **The occluder's own area** — with **Lit inside** on (the default), the shadow starts at the occluder's far side,
  so the wall it covers takes the light along its face. Off, the occluder's own area is in its shadow too. An
  occluder that holds a light does not block it: a torch hung in a wall still lights.
- **Which lights** — point and spot lights with Cast Shadows on, out to their range. A directional light with it on
  casts along its direction across the plane; one shining straight into the screen casts none. A directional light
  added in a 2D view starts with it off. Lights without it go through every occluder, as before.

Each light tests the edges of the occluders within its range, so the cost grows with how many occluders a light
reaches: keep Cast Shadows to the lights that need it, and cover a long wall with one occluder rather than many.

### Light Occluder 2D

A **Light Occluder 2D** (**2D ▸ Light Occluder 2D**) is a shape that blocks the light of lights that Cast Shadows
([2D shadows](#2d-shadows)). It draws nothing in the application; the viewport outlines it in lilac (eye menu **Light
occluders**, on by default), and it is placed, sized and turned as a [Collider 2D](#collider-2d) is: the same shapes,
the same [rect grips](#rect-grips) and corner grips, and a **Polygon**'s **From sprite** button, which fits it to the
outline of a sprite it carries, sits on or sits beside. Put one over each wall, floor or platform that should cast,
or make it a child of a moving sprite so its shadow follows it.

| Field | Meaning |
|---|---|
| **Shape** | **Box**, **Circle**, **Capsule** or **Polygon**, as a Collider 2D's. A box keeps square to the world; the others turn and scale with the node. |
| **Size** | Width and height, in world units, centred on the node: a box's, or a capsule's. |
| **Radius** | A circle's radius, in the node's units. |
| **Lit inside** | On: the shadow starts at its far side, and what it covers takes the light. Off: its own area is in its shadow too. |
| **Enabled** | Off, it blocks no light (a door that opened). Hidden, likewise. |

## Switching dimension

Changing a scene between 2D and 3D warns when it would strand authoring work — a landscape in a
scene about to become 2D, or a tilemap in one about to become 3D.

The warning is about real loss: a published build **discards** the authoring data for the dimension
it is not using.

## Runtime

Tilemaps can be read and written at runtime — `getTile`, `setTile`, `fillRect`, `bucketFill`,
`applyAutoTile`, batched edits, and collision queries. See
[Terrain and tilemaps (scripting)](../scripting/terrain-tilemap.md#tilemaps).

## See also

[Scene authoring](scene-authoring.md) · [Assets](assets.md) · [Terrain and tilemaps (scripting)](../scripting/terrain-tilemap.md)
