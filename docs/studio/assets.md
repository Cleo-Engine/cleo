# Assets

The **Assets** panel is one file manager over every library in the project, with real folders. All
19 asset kinds live in it.

## The panel

A single toolbar row:

| Control | Does |
|---|---|
| **+ Add ▾** | Material, Landscape Material, Template, Script, Tileset, **AI Brain (Machine)**, **AI Brain (Goals)**, **Particle System**, **Sequence**, **Animator**, Sound, Animation, Scene, Folder. The menu opens upward, over the viewport. |
| **Import** | Picks models, scans (point clouds, Gaussian splats and volume scans), textures, sounds and videos (with their `.vtt` or `.srt` captions) from disk and imports them, as dropping them on the panel does. Reads **Importing…** while it works. |
| **Creator** | Opens Cleo Creator in its own window. Assets you save there appear here under `/Creator` while the project is linked to the Creator, and follow your edits; a broken link on the button means it is not. See [Creator assets](#creator-assets). |
| **Search** | Filters by name. |
| **Audit** | Flags assets a library holds but the explorer is not showing, and orphan entries pointing at deleted assets. Carries a warning badge when either exists. |
| **Reference graph** | One asset in the middle, what uses it on the left and what it uses on the right, each followed one level, two, or all the way. Its badge counts references that point at an asset that no longer exists — the opposite question to **Audit**. |
| **Details** | Toggles the details pane. |
| **View** | Table, Cards, or Split. |

Drop OS files on the panel to import them. Drop a **scene node** on it to save that node as a
template. Right-click empty space for **New folder**, or a template for **Create Variant** (a template
that inherits it — see [Template variants](scene-authoring.md#template-variants)). Right-click any asset or folder,
or a selection of them, for **Duplicate** (Ctrl+D): see [Operations](#operations).

Folders are yours to arrange: assets name each other by id, so moving or renaming one breaks nothing. Scripts are
the one kind that name each other by path (`import { lerp } from '@/Shared/Math'`), so moving or renaming a
script, or a folder holding scripts, rewrites the imports of every script that named it, relative ones included.
Renaming a template renames its root node too (a template is named after its root). The tree's root is named
after the project, e.g. **Duskwell Files**.

### Roots

Assets that came from elsewhere sit beside the project's root rather than inside it, one root each:

| Root | Holds |
|---|---|
| **Duskwell Files** (named after the project) | The application's own assets |
| **Poly Haven** (one per [asset source](asset-sources.md)) | What was downloaded from that source and not yet moved |
| **Creator** | What [Cleo Creator](#creator-assets) saves |

It goes one way. Move or cut an asset (or a folder of them) out of **Poly Haven** or **Creator** into the
application's folders whenever you like, or Duplicate it there. Nothing goes into those roots by hand: moving, pasting
or making a folder there is refused with a note, and a new asset made while you browse one (**+ Add**, Import,
a dropped file) lands at the top of the application's root instead. The roots themselves stay put under their names.
Downloads in **Poly Haven** can still be renamed and deleted where they are.

In **Split** view, or when the panel is too narrow for the folder tree, a root picker in the toolbar switches
between them. Search covers the root you are browsing.

## The kinds

| Kind | Ext | Created by | Edited in | Used by |
|---|---|---|---|---|
| **Image** | real | Import / drop / model import | *no editor* — raw bytes, filed under `Source/`, hidden while a texture is made from it | backs Textures |
| **Texture** | `.tex` | Derived automatically from whatever registers as a texture | [Texture mode](#textures) | material slots, tileset atlases, LUTs, lens dirt |
| **Material** | `.mat` | **+ Add**, or model import | [Material mode](models-and-materials.md#the-material-editor) | model nodes, through their instances |
| **Material Instance** | `.mati` | Linking a material to a model, **Create Instance** on a material, or model import | [Material mode](models-and-materials.md#material-instances), or **Edit here** in the model's material slot | model nodes |
| **Landscape Material** | `.tmat` | **+ Add** | Landscape Material mode | a landscape — each has exactly one, and its slots are the surfaces you paint |
| **Landscape Geometry** | `.landscape` | **Save geometry as asset** on a landscape, or [Cleo Creator ▸ World](../creator/world.md) | *no editor*: sculpt and paint a landscape that follows it, then **Save edits to asset** | dropped in a scene as a landscape, which follows it ([Landscape Geometry](terrain.md#landscape-geometry)) |
| **Template** | `.tpl` | **+ Add**, or dragging a scene node onto this panel | Template mode | placed instances, runtime spawning |
| **Model** | `.model` | Model import, or adopting a node subtree | Model mode | placed in scenes |
| **Scene** | `.scene` | **+ Add ▸ 3D Scene** or **2D Scene** | The scene tab | one is the main scene |
| **Script** | `.script` | **+ Add** | [Script mode](scripting-workflow.md) | attached to nodes |
| **Animation** | `.anim` | **+ Add** (pick a `.fbx`/`.glb`/`.gltf`), or [Cleo Creator](../creator/motion.md) | The [clip player](animation.md#the-clip-player) — clips stay in source-rig space | rig clip lists, state machines |
| **Rig** | `.rig` | Model or animation import — one per distinct skeleton | [Rig mode](animation.md): clips, retargeting, IK, sockets, bone masks, poses | models built on that skeleton |
| **Animator** | `.animator` | **+ Add**, the workspace's **Animator ▾ → + New Animator**, or **Share…** in the Animator | [Character Animation workspace](animation.md#shared-animators), previewed on a character on its skeleton | characters' **Animator** row (their Skeleton section) |
| **Bone Mask** | `.mask` | The rig editor's **Bone Masks** tab | Rig mode, **Bone Masks** tab | controller layers and action slots |
| **Pose Asset** | `.pose` | [Cleo Creator ▸ Motion](../creator/motion.md#saved-poses), synced into `/Creator/Poses` | Rig mode, **Poses** section | controller pose states |
| **Blend Space** | `.blendspace` | The workspace's **Blend Spaces ▾ → + New Blend Space** | The Character Animation workspace | a state in an animator |
| **Motion Database** | `.motiondb` | The workspace's **Motion Matching ▾ → + New motion database** | The Character Animation workspace ([Motion matching](motion-matching.md)) | a motion state in an animator |
| **AI Brain** | `.brain` | **+ Add ▸ AI Brain (Machine \| Goals)** | [AI Brain mode](ai-brains.md) | linked from a Controller |
| **Particle System** | `.vfx` | **+ Add ▸ Particle System**, or **Create asset from this effect** on a Particle System node | [Particle System mode](modes.md) | linked from a Particle System node, which embeds a copy |
| **Sprite Effect** | `.spritefx` | **+ Add ▸ Sprite Effect**, or a bake from the [FX Creator](../creator/fx.md) | [Its tab](sprite-effects.md): the effect playing on a stage, its playback, placement, lighting and stain | linked from a Sprite Effect node, which embeds a copy; a script field of type `SpriteEffect` |
| **Dialogue** | `.dialogue` | **+ Add ▸ Dialogue**, or the pencil on a Dialogue node | Its tab: the lines, each voice with its timed caption | linked from a Dialogue node, which embeds a copy |
| **Music** | `.music` | **+ Add ▸ Music**, or the pencil on a Music node | Its tab: the music's arrangement, heard as you shape it | linked from a Music node, which embeds a copy |
| **Surface** | `.surface` | **+ Add ▸ Surface** | Its tab: the footstep and impact sounds, heard on pads | named by id from colliders, landscape surfaces, water and Footsteps nodes |
| **Sequence** | `.sequence` | **+ Add ▸ Sequence**, or **Edit in Sequencer** on a Sequence node | [Sequencer mode](sequencer.md#sequencer-mode), over the open scene | linked from a Sequence node, which embeds a copy |
| **Sprite Animation** | `.spriteanim` | **+ Add ▸ Sprite Animation**, or the pencil (or save button) in an Animated Sprite's **Clips** | [Its tab](sprite-animation.md): clips on a frame strip, the state machine on a graph | linked from an Animated Sprite, which embeds a copy and shows its tileset |
| **Tileset** | `.tileset` | **+ Add** (empty: its atlas is any image, picked in its tab), or importing an image as a sprite or a sheet in the 2D view | Tileset mode | tilemap layers, sprites |
| **Point Cloud** | `.pointcloud` | Import / drop of a `.las`, `.laz` or `.ply` file | *no editor*: its look is each node's own | [Point Cloud nodes](point-clouds.md) |
| **Gaussian Splats** | `.splats` | Import / drop of a splat `.ply`, `.splat` or `.spz` file | *no editor*: its look is each node's own | [Gaussian Splats nodes](splats.md) |
| **Volume Scan** | `.volumescan` | Import / drop of NIfTI, NRRD or DICOM files (a series' folder), with their labels | *no editor*: its look is each node's own | [Volume Scan nodes](volume-scans.md) |
| **Video** | `.video` | Import / drop of an `.mp4`, `.m4v`, `.mov`, `.mkv` or `.webm` file (a `.webm` with only sound is audio); a `.vtt` or `.srt` file of the same name becomes its captions | Opening it shows the video playing, what the file holds (size, length, frame rate, codecs, sound) and its captions, which can be added from a `.vtt` or `.srt` file, replaced or removed | [Video Screens, Video and UI Video nodes](video.md); a material slot, as the texture `video:<id>` |
| **Audio source** | real | Import / drop | *no editor* | backs Sound samples |
| **Sound sample** | `.sound` | **+ Add**, or derived | [Sound mode](audio.md) | sound nodes |

Extensions in full are in [File formats](../reference/file-formats.md). Each kind's icon is coloured by its category,
the same colour as the nodes that use it: audio pink, the environment blue, models and materials mint (see
[Icon colours](scene-authoring.md#icon-colours)).

> **Make bone masks and pose assets from the rig editor.** Both are edited inside the rig editor of
> the skeleton they belong to, and double-clicking one opens that rig on the tab that edits it, with
> the mask or pose expanded. One created from **+ Add**
> starts with no rig, so it has nowhere to open — the log says so.

## Operations

Every kind supports rename, delete and duplicate; the details differ.

**Rename** (right-click, or F2 on the selected asset or folder) asks for the new name, sets it and re-applies the
asset's extension, so a rename can never reclassify an asset.

**Delete** (right-click, or the Delete key on the selection) asks first, naming what goes; a folder goes with
everything in it. An asset something still uses is asked about again with a consequence line saying what will
actually happen — for example, deleting
a brain says *"controllers keep the brain they copied, but stop tracking this asset"*. An animation
controller works the same way: characters keep the machine they copied, and so does a particle
system: nodes keep playing the effect they copied. A bone mask or a pose does
not — a layer whose mask is deleted stops affecting anything, and a state holding a deleted pose
holds nothing.

**Duplicate** (right-click, or Ctrl+D in the explorer) copies the record and puts the copy beside the original,
named with the first free number: **Rock.mat** becomes **Rock (2).mat**, a copy of **Rock (2)** becomes **Rock (3)**.
A selection duplicates every asset in it; a folder duplicates whole, as **Props (2)** with a copy of everything
inside. A copy of something in **Poly Haven** or **Creator** lands in the folder you are browsing, or the application's root,
since nothing is made inside those roots. A scene copies with fresh node ids. Copy then Paste does the same into
another folder.

A copy is the original's twin, not a deep copy: it uses the same assets the original does. A duplicated model wears
the same materials, a duplicated material reads the same textures. Textures and sound samples share the underlying
bytes with their original (two textures with different sampling over one image); images and audio sources copy the
bytes.

**Thumbnails** are generated for materials, terrain materials and models — the kinds that have
something to point a camera at. A brain, a particle system, a script or a tileset shows its kind icon
instead.

## Textures

A texture is **not** its image file: it is an image plus sampling settings, so one image can back
several textures.

Texture mode shows the image in the viewport — with a mip-level stepper while mipmaps are on — and
its settings in Properties. Wrapping, filters and mipmaps take effect in the viewport as you change
them; **Flip Y** and **Precision** change how the bytes are uploaded, so they apply on the next load.

### Source

Where the texture's pixels come from: an image, shown with its file size, or a **channel pack**
gathered from the channels of other textures. A texture the engine provides itself has no stored
image, but its sampling is still yours to set.

### Render Textures

A texture with no image: a camera draws it. **New ▸ Render Texture** makes one, and so does **New Render Texture** in a
camera's **Output**. Pick it as the camera's **Render To**, then use it like any texture: on a material, a sprite, a 2D
shape or a UI Image. Its tab shows the picture as the camera draws it.

A screen that glows by itself wants a **Basic** (unlit) material, or the texture as **Emissive**. A UI Image shows it
about 15 times a second, fitted by **Fill**, **Contain** or **Cover** and by its UV rect; **Tile** and nine-slices do
not apply.

### Size

A Render Texture's size in pixels, from 16 to 4096. It is the shape of the camera's picture as well as its sharpness
and its cost.

- **Width**, **Height** — give it the shape of the screen that shows it, or the picture stretches.

### Wrapping

What a lookup past the edge of the image returns, per axis.

- **U**, **V** — **Repeat** tiles the image, **Clamp** stretches the edge texel, and **Mirror** tiles
  it flipping every other repeat.

### Filtering

How the texels are sampled when the texture is not drawn at exactly its own size.

- **Magnify** — drawn larger than its texels. **Nearest** snaps to the nearest texel, which is what
  keeps pixel art sharp; **Linear** blends between texels.
- **Minify** — drawn smaller than its texels.

### Mipmaps

Prefiltered smaller copies of the image, sampled as a surface recedes. Without them a minified
texture shimmers.

- **Generate** — build the chain. Off, the GPU samples level 0 at every distance.
- **Between levels** — **Linear** blends neighbouring levels, **Nearest** snaps to one.
- **Anisotropy** — off to 16×: extra samples along the view direction, for surfaces seen at a grazing
  angle. Ignored while any filter is Nearest: WebGPU refuses such a sampler outright, so it is forced
  off on both backends.

### Interpretation

How the shaders read the bytes.

- **Contents** — **Colour** (albedo, emissive) is decoded to linear when lit; **Data** (normals,
  roughness, masks) is read as numbers and must not be. The **data-slot audit** checks it against the
  materials: a texture bound as a normal, metallic, roughness, occlusion, displacement or mask map
  must be Data, any other slot wants Colour, and the panel names the materials where that disagrees.
  Nothing is changed for you — which side is wrong depends on the map.
- **Flip Y** — images are top-left origin and the GPU samples bottom-left, so this is on for almost
  everything.
- **Precision** — **8-bit**, or **Float**, a wider format for maps whose values exceed 0..1.

That audit catches the single most common material bug — a normal map imported as sRGB, which makes
lighting subtly and inexplicably wrong.

### Compression

How a published application ships the image. Studio always keeps and shows the original; this decides only
what publishing makes of it. A compressed texture is a KTX2 file (Basis Universal), which the player
converts on load to the block format the GPU has: BC on desktops, ASTC or ETC2 on phones and Macs.
On the GPU it takes a quarter to an eighth of the memory of the image.

- **When published** — **Small** (ETC1S) is the smallest download, with softer detail: background
  colour, foliage, decals. **Quality** (UASTC) stays close to the original at a larger download:
  normal and data maps, and colour seen up close. **Off** ships the image as it is. **Auto** picks
  Quality for a texture bound as a normal or data map and Small for colour, and keeps the image for
  pixel art (Nearest without mipmaps), images under 16 pixels and Float precision.

The line below says what it will be, and roughly what it costs on the GPU and to download. Images
whose sides are not multiples of 4 are padded when they are encoded. A `.ktx2` file you import is
kept as a PNG of its full-size level, and so is a glTF image stored as KTX2 (`KHR_texture_basisu`).

Some images always ship as they are, whatever the setting: those a UI image shows, the splash's
pictures, and colour-grading LUT strips, which the page or the CPU reads as pixels. A game with any
compressed texture also ships the converter (about 1.5 MB, loaded before the first scene); one with
none does not.

Encoding is slow: a 2048 x 2048 texture takes several seconds, so the first publish of a project
with many textures can take minutes. Each result is remembered in the browser, and a later publish
encodes only the textures that changed. Play and Play in window never encode: they use the images.

## Missing assets

The **Audit** button opens the explorer audit, which reports two problems and repairs both:

- **Missing** — assets a library holds that the explorer is not showing: they exist but have no folder
  entry. **Restore all** gives them one, in the folder you are browsing.
- **Orphaned entries** — folder entries pointing at assets that no longer exist. Removing them frees
  their names for re-import.

Both are repairable from the popover. A project that has been merged from a bundle is the usual way
to acquire either.

## Drag and drop

| Drag | Onto | Result |
|---|---|---|
| A model | Viewport or tree | Places it |
| A template | Viewport or tree | Places an instance |
| A point cloud, Gaussian splats or a volume scan | Viewport or tree | Adds a node showing it |
| A video | Viewport or tree | Adds a Video Screen as wide as the video is, playing it, where it was dropped; in UI mode, or on a UI element in the tree, a UI Video |
| A video | A texture slot | Shows the video's picture there (the slot names `video:<id>`) |
| A material | A model node's material slot | Assigns it |
| A material | A model in the viewport | Assigns it to the material slot under the cursor |
| A texture | A texture slot | Assigns it |
| A script | A node in the tree | Attaches it |
| A tileset | A sprite node's slot | Assigns it |
| A tileset | The viewport | Places a sprite of its first tile: flat in the 2D view, facing the camera in the 3D one |
| A texture | The 2D view | Places a sprite of the whole image, through a tileset cutting it whole (made at the scene's pixels per unit if there is none) |
| Image files from the desktop | The 2D view, or the Assets panel in the 2D view | Asks what each becomes (texture, sprite, sheet), then makes it; on the view, places the sprites. See [Importing images](tilemap-2d.md#importing-images) |
| A brain | A Controller's Brain slot | Links it |
| A particle system | A Particle System node's **Effect** slot | Copies the effect onto the node and links it |
| A sprite effect | The viewport | Places a Sprite Effect node playing it, at the point under the pointer |
| A sprite effect | A Sprite Effect node's slot | Copies the effect onto the node and links it |
| A sequence | The viewport | Adds a Sequence node playing it |
| A sequence | A Sequence node's **Timeline** slot | Copies the sequence onto the node and links it |
| An animation controller | A character's **Animator** row (its Skeleton section) | Runs it on that character |
| A bone mask | A controller layer's or action slot's **Mask** row | Sets the mask |
| A pose asset | A state's **Plays** row | Makes the state hold that asset's first pose |
| A scene node | The Assets panel | Saves it as a template |
| An asset-source card (Poly Haven) | The Assets panel, or a folder in it | Downloads and imports it into that folder. See [Asset sources](asset-sources.md) |
| An asset-source card | The viewport | Downloads, imports and places it |

Hovering a script card highlights every node using it, which is the quickest way to answer "what is
this script attached to".

## Creator assets

Assets saved in [Cleo Creator](../creator/index.md#saved-assets) appear in each project linked to it (its
[Settings ▸ Studio projects](../creator/index.md#studio-projects), or
[Options ▸ Project ▸ General ▸ Cleo Creator](options.md#general)) under `/Creator/<Foliage|FX|World>/<name>`: a Foliage asset as a model with its LOD levels, materials,
textures and impostor, wearing its own [instance](models-and-materials.md#material-instances) of each material; an
FX asset as a [Sprite Effect](sprite-effects.md) and its flipbook textures, set up from the bake (its size, views,
lighting, shadow and a liquid's stain); a World
as a [Landscape Geometry](terrain.md#landscape-geometry) and the landscape material of its surfaces, with its heightmap
and mask textures. Drag any of them into a scene. They follow every change made in the Creator, live.

Motion assets, Characters and Poses arrive the same way: as animations on their skeleton's rig in
`/Creator/Motion` and `/Creator/Characters`, and as pose assets in `/Creator/Poses`. A character brings its model
too, on that rig, ready to place and animate: the files it was added to the Creator with, or the model the Creator
rigged. Its parts wear the [Material assets](../creator/motion.md#materials) the Creator dresses it in (each a
read-only material in `/Creator/Materials`, worn through the model's own instance), the rest materials made from
its file. A character with [wrinkles](../creator/motion.md#wrinkles) brings them as a face: the standard face plus
its wrinkle maps, made the default face of its skeleton unless the project already gave it one.

**Creator** is a [root](#roots) of its own, and read-only: renaming, moving or deleting inside it is
refused with a note, because the next sync would undo it. You can move a Creator asset out into the
application's folders: it stays where you put it and still follows the Creator's changes, so it still cannot
be renamed or deleted in Studio. Duplicate an asset to make a copy of your own that the Creator no
longer changes. The one exception is a clip's [events](animation.md#events-on-the-clip): the Creator
does not author them, so they are placed in Studio and kept across every sync. When an asset is
deleted in the Creator, a project that uses it keeps it (in `/Creator/Removed`, unless you moved it
out); otherwise it is removed.

**Linking.** New projects are not linked. Right-click the `/Creator` folder for **Receive Creator Assets**, or
**Stop Receiving Creator Assets…** on a linked one. A project that stops receiving them -- unlinked, or left out
of an asset's own list in the Creator -- keeps its Creator assets as they are: frozen, still read-only (a
material says so above its editor), neither updated nor removed. Linking it again brings them up to date,
deletions included.

## Storage

In the desktop app the Assets panel is the project folder's `Assets/` folder: every asset is a file there,
with a `.meta` beside it ([Project folders](project-folders.md)). In the browser assets live in the browser's
storage; export the project (**Project ▸ Export ▸ Project (.zip)**) to get them out.

## See also

[Models and materials](models-and-materials.md) · [Projects](projects.md) · [File formats](../reference/file-formats.md)
