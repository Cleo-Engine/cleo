# Models and materials

Getting geometry in, and making it look right.

## Importing a model

Accepted: `.gltf`, `.glb`, `.fbx`, `.obj` (with `.mtl`), and a `.ply` that has faces (a scanned object, often with
the image its `TextureFile` comment names). Drop files on the Assets panel, or use **+ Add ▸ Import Files…**. A `.ply`
of points or Gaussian splats imports as a [point cloud](point-clouds.md) or [splats](splats.md) instead: Studio reads
which one a file is from its header.

A multi-file model — a `.gltf` beside its `.bin` and a `textures/` folder — must be dropped
**together**, and is grouped by relative path. Dropping a folder works.

`.fbx` and `.glb` are converted to glTF2 first and then read by the same reader as a `.gltf`, so all
three routes end up in the same place. Every format's materials come in as **PBR**, and through the same
import rules, so a model looks the same whichever format it came in: see
[How materials are imported](#how-materials-are-imported).

A skinned model's skeleton can have up to 1,024 bones (a production character can have a few hundred).
Each vertex follows at most four bones: a file that gives a vertex more (a glTF's second set of joints, which
faces and hands often have) keeps its four strongest, their weights scaled back up to a whole.

### The review modal

Import stops once per model and asks before it commits: which textures are missing, how the file's
parts become assets, and what size it comes in at. **Accept & Import** commits it; **Cancel** skips
that model. A scan gets a review of its own in the same window: see [Point clouds](point-clouds.md#the-review-modal)
and [Gaussian splats](splats.md#the-review-modal).

| Control | Does |
|---|---|
| **Missing textures** | Textures the model references that were not in the drop, listed under **Textures** with **Select missing textures…** to pick replacements. A picked file is aliased to the expected name and the model re-parsed. |
| **Unloadable references** | Textures embedded in the model in a format the browser cannot read. There is no file to pick: re-export the model with its textures as separate `.png` / `.jpg` files and import them together. |
| **Materials** | What the import made of each material that it read differently from the file, and why: glass recognised, a lost opacity map restored, a see-through setting that hid nothing dropped, a map baked. Nothing about how an import looks is a silent guess. See [How materials are imported](#how-materials-are-imported). |
| **Contents** | Shown when the file holds more than one part: whether they become one asset or several, merged into one mesh or kept as separate nodes. |
| **Separate** | One asset per sub-model, each centred on its own origin. |
| **Merge** | Collapse sub-meshes into one mesh with one submesh per material. Parts that use different material types, or mix opaque and transparent, stay separate, and the log says why. |
| **Groups** | With both Separate and Merge on, each group becomes one model asset, its parts merged into a single mesh. It starts with one group per material; drag a part to another group (or pick the group's number beside it), and **+ Add group** for another. |
| **Size** / **Normalize size** | Rescales to a target bounding diameter (**Fit to**, in units). Use it — imported models disagree wildly about what one unit means. |
| **Position** / **Centre on the origin** | Moves the model so the middle of everything it draws sits on the origin: the box around every vertex (a skinned part as its skeleton holds it at rest), all parts moved together so their layout survives. Off, only a model the file places away from the origin is moved, and one standing on its own origin (a character on its feet) stays as authored. Separate assets are each centred on their own parts either way. |

Progress runs queued → parsing → **review** → reparsing → scaling → textures → materials → saving.
The review step shows as *paused*, which is how you tell "waiting on you" from "still working".

Import creates **material assets** automatically, one per material the file declares, named as the file names
them (a tool's bare default, like `Material.001`, gets the model's name in front).

### Where an import puts things

Every model gets a folder of its own: imported while you browse **Props**, `Chair.fbx` makes **Props/Chair**.
A model from an [asset source](asset-sources.md#where-the-files-go) lands in that source's folder for it, or in a
new folder named after it where you drop it. Inside, each material has a folder named after it, holding the
material, the textures only it reads, and its instances:

```
Props/Chair/
  Chair.model
  Oak Wood/
    Oak Wood.mat
    Textures/            oak_diff.tex, oak_rough.tex (their images in Textures/Source)
    MaterialInstances/   Oak Wood · Chair.mati
  Brass/
    Brass.mat
    Textures/
    MaterialInstances/
  Shared/
    Textures/            textures two or more of the materials read, or none does
```

Two materials with one name get **Wood** and **Wood (2)**. A character's new clips and skeleton sit beside the
model; clips and a skeleton the project already had stay where they are. All of it is yours to move afterwards.

### How materials are imported

Each format's materials are read the way the format's own standard, and the importers of other engines,
read them, into the same PBR material:

| From | Becomes |
|---|---|
| **glTF base colour** | Base colour; its texture's alpha is the coverage of an `alphaMode: BLEND` material (**Use texture alpha**), a cutout for `MASK`, ignored for `OPAQUE`. |
| **glTF metallic / roughness** | Their factors **multiply** their map (**Sliders scale maps**), as glTF defines them. |
| **`KHR_materials_transmission`** | [Refraction](#refraction), tinted by the base colour as glTF tints transmission. Its texture is baked into an opacity map: clear where it transmits, solid where it does not. With `_volume`, `_ior` and `_dispersion`: thickness (a thickness map averaged), index and dispersion. A metal does not transmit: transmission on one is dropped. Not BLEND, it writes depth (**Write depth**). |
| **`KHR_materials_specular`** / **`_ior`** | **Reflectance**; their maps are baked into a **Specular** map. |
| **`KHR_materials_pbrSpecularGlossiness`** | Converted to metal / roughness texel by texel, its maps baked into a base colour and a metallic / roughness map. |
| **`KHR_materials_unlit`** | A Basic material. |
| **FBX transparency** | Opacity = 1 − `TransparencyFactor`; where that says fully clear or fully opaque, the `Opacity` property, else 1 − `TransparentColor`. Its `TransparentColor` map is the opacity map. A specular map is a **Specular** map. |
| **FBX transmission** | From 3ds Max Physical, Maya Standard Surface and Arnold materials: refracting glass in its own transmission colour. |
| **OBJ / `.mtl`** | `Kd` base colour, `Ns` roughness (1 − √(Ns ⁄ 1000)), or `Pr` / `Pm` and their maps; `d` opacity (else 1 − `Tr`), `map_d` the opacity map, `Ke` emission. `illum` 4, 6, 7 or 9 is glass, at the `Ni` index, in its own `Tf` colour. |

Then, for what files get wrong:

- **Lost transparency.** A see-through material whose texture lost its alpha (Poly Haven converts its
  glTF textures to JPEG, say) gets its opacity map back from a file beside it: the alpha half of a
  merged colour-and-opacity image's name (`…_diff-…_opacity`), or the colour texture's name with `diff` / `albedo`
  / `basecolor` turned into `opacity` or `alpha`. A base colour texture named like an opacity map is used as one.
- **Glass by name.** A see-through material named like glass (glass, window, windshield, lens, crystal,
  bottle, jar, vial, pane; not frame, wood, metal, handle, label…) becomes thin refracting glass with its
  highlights kept, clear rather than tinted by its texture. With nothing left to say how clear, Opacity 0.1.
- **See-through that is not.** `BLEND` with nothing see-through in it imports opaque; with an
  all-or-nothing alpha, as a cutout. Both are depth-tested and cast proper shadows.
- **Glass finishing.** Every see-through material gets a [Translucent shadow](#translucent-shadows), and
  a two-sided one draws its [back faces first](#back-faces-first).

The **Materials** list of the review says which of these applied. A model imported before these rules
keeps its materials; import it again to have them.

The import reads only what the file's images show where each material uses them (an atlas shared by glass
and metal is judged per material). A dielectric specular colour is kept as its strength alone, as in a
scalar specular input; clearcoat, iridescence and anisotropy textures and `KHR_materials_sheen` are not read.

### Lightmap uvs

A model's second uv set (glTF's `TEXCOORD_1`, an FBX or OBJ's second UV channel) is read as its **lightmap
uvs**: a layout where every triangle has its own place in the texture and none overlap, which a GI Volume's
[occlusion maps](rendering.md#baked-occlusion-maps) are baked in. A model without one, or with one that overlaps
or leaves the texture, is given one by [xatlas](https://github.com/jpcy/xatlas) when a bake needs it. That
splits its vertices along the new seams, and the bake carries the result, so the model asset is not rewritten.
xatlas unwraps meshes of up to 65,535 vertices; a bigger one is skipped and listed when you bake. Lightmap uvs
are kept through LOD generation, splitting and merging.

### Merge or separate?

**Merge** when the parts are one object and share a transform — a chair, a rifle. One node, one
draw call per material.

**Separate** when the parts move independently, or when you want to place them individually.

Merging is constrained: submeshes must share a material *type* and transparency setting, which is
why a model with both opaque and transparent parts cannot fully merge.

## Export as glTF

What Studio made goes back out as glTF binary (`.glb`), the format every 3D package, viewer and engine reads:

- **A model**: the Assets panel's menu on a model ▸ **Export as glTF**. Its parts, its skeleton and skin, its morphs,
  its materials and the clips on its rig.
- **Some nodes**: the scene tree's menu ▸ More ▸ **Export as glTF…**. The selected nodes and everything under them.
- **The scene**: Project ▸ **Export ▸ Scene as glTF…**.

A node keeps its place in the hierarchy, its name and its transform. A model is a mesh with its materials (base colour,
metal and roughness, normal, occlusion and emissive maps, the images embedded); an Instanced Model is its model once,
drawn at every copy (`EXT_mesh_gpu_instancing`); a light is a punctual light, a camera a glTF camera. A node's
variables and groups travel in its `extras`: an asset id that ties a part to its live data comes back as a variable
when the file is imported here again, so a [Data Binding](data.md) can match on it. In a scene export a skinned model
is written as it stands in its bind pose, without its skeleton: export the model itself to keep it.

## Models from data

A Model node can show a `.glb` (or a `.gltf` with the files it names beside it) read from a server while the
application runs, instead of carrying it: a [Data Binding](data.md#assets-from-data) under it names the file from a
live record, and its script may choose how the model's materials and textures are treated. Add one from the Add
palette (Data ▸ **Model (Data Binding)**).

The file downloads whole, is read off the page's thread, and each of its meshes becomes a part under the node, placed
as the file places it. The parts are the data's, not the scene's: they are not listed in the scene tree, never saved,
and a click on one selects the node. A publish packs nothing for an address. A file compressed with Draco is refused
with a message; a meshopt-compressed one is read. The binding can also name a template of the project, which is made
under the node instead.

The node fires the content events on the `content` channel (**ContentProgress**, **ContentLoaded** once the model is
in, **ContentFailed** with `message`), and an error in the Logger when the file cannot be read.

Scenes saved before this kept a URL on the Model node itself (`contentSource`, `contentUrl`): those fields are ignored
now. Add a Data Binding under the node, and a data source whose records name the address.

## Animation import and retargeting

Clips are shared assets (`.anim`), stored in their **source rig's space** and retargeted when used.
One walk cycle can therefore drive several different characters.

**+ Add ▸ Animation**, pick one or more `.fbx`/`.glb`/`.gltf` or `.bvh` motion-capture files, then:

1. **Character picker**: which character are these clips for? Asked once for the whole selection. Its
   skeleton is what the clips are matched and linked to, so every character built on it plays them.
2. **One review for every file.** The files are grouped by the skeleton they were exported from: files
   from the same character are one group even when each export numbers its bones differently (the same
   bone names, under the same parents, at the same rest). Each group has:
   - **Skeleton**: a one-line summary of the bone match, and **Map bones…**, which opens the
     [bone mapper](#the-bone-mapper). Whatever you change there is saved on the character's skeleton,
     so every later clip from the same source skeleton is matched the same way.
   - **Store on**: where the group's clips are kept.
     - **A skeleton already in the project** that has the same bones (the character's own first): the
       clips go onto it, and no skeleton asset is added. This is the choice whenever there is one.
     - **The character's skeleton, retargeted now**: the clips are converted to the character's bones,
       your bone mapping included, and no skeleton asset is added. Other characters then play them
       through the character's skeleton. This is the choice when no skeleton in the project has the
       group's bones.
     - **A new skeleton** (when there is none), named in the box beside it: one for the whole group, not
       one per file. The clips stay in their own skeleton's space, so they can be linked to other
       characters later and retargeted afresh for each.
   - **Clip list**: check the clips you want (**All** / **None**) and rename them. Mixamo's
     `mixamo.com` and glTF's `Animation` are auto-named from the filename, because those names are
     useless. Groups with bones that match nothing on the character come first.

**Add** stores each file as one `.anim` asset. A file whose clips are already in the project links the
existing asset instead of storing a copy.

A `.bvh` dropped on Assets goes straight to this import. It holds one take and the skeleton it was captured on; its
rest is the file's zero pose (every bone's offset with no rotation), and its clip is named after the file. A skeleton
that names its clavicle *Collar* and its upper arm *Shoulder* is read that way, so the arms are matched by
themselves. Units stay as captured: the hips' travel is scaled to the character's size by the retarget.

> **A model with no bone names cannot be mapped by name**, only by index, and the import warns
> about it. Fix the export if you can.

### The bone mapper

**Map bones…** (in the import dialog, or in a skeleton's **Retargeting** section after picking *Clips
from…*) shows both skeletons side by side in a front view of their bind pose: the clips' skeleton on the
left, the character's on the right.

- **Drag** a bone from the left onto a bone on the right to make it drive that bone, or click one and then
  the other. The searchable lists at the sides do the same for bones that overlap in the drawing.
- **Right-click** a left bone: *Don't animate this bone*, or *Back to automatic*.
- **Scroll** to zoom (fingers), drag the background to pan. **Mirror left → right** copies your left-side
  changes to the right side; **Auto-match all** forgets every change.

Every bone is coloured by what the retarget will actually do with it:

| Clip bone | Meaning |
|---|---|
| green | matched automatically |
| blue | matched by hand |
| purple | merged into the matched bone below it |
| red | animated, but its motion is lost: map it |
| grey (dashed) | turned off on purpose |
| grey | no clip animates it |

| Character bone | Meaning |
|---|---|
| green | driven by one bone |
| purple | driven by several bones, combined |
| teal | shares the bend of the bone below it |
| grey | holds its rest pose |

#### When the two skeletons do not match bone for bone

Three rules keep the posture right when the bone counts differ:

1. **Merge.** Several clip bones mapped to one character bone are combined: their rotations add up, so a
   3-bone spine onto a 2-bone spine bends just as far. A clip bone with no counterpart that sits between
   matched bones (a clavicle the character lacks, an extra spine bone) is merged into the matched bone
   below it automatically: its motion is not lost.
2. **Share.** A character bone that nothing drives, sitting in a single chain between two driven bones (a
   3-bone spine played from a 2-bone one, a clavicle the clips lack), takes an even share of the bend
   below it instead of staying rigid. Twist, roll and helper bones never share.
3. **Leftovers are fine.** A clip bone with nothing to drive at the end of a chain (finger tips, helper
   bones) is dropped; a character bone outside any driven chain (twist, props, face) holds its rest pose.
   The colours show both, so nothing goes missing silently.

## Parts

The panel in the Scene panel's place while a model is open lists the model's parts: pick them, hide the ones in
the way, and save any of them as models of their own. A part is a mesh of the model, or one material sub-mesh
of a mesh drawn with several materials (a merged import).

The panel lists every mesh of the model, the meshes under another one indented below it, and under a mesh
drawn with several materials one row per sub-mesh, with its material's picture and name. Each row shows its
triangles and an eye that hides it. Selecting a row selects that part in the view, and the other way round;
pointing at a row outlines its part in the view. The buttons above the list show every part again and
isolate the selection; the ones below it act on the selection.

**Picking parts in the view:**

- **Pointing** at the model outlines the part under the pointer thinly, with a faint fill: what a click
  would select.
- **Click** selects the finest part under the pointer: the sub-mesh of a mesh drawn with several materials,
  else the mesh. **Ctrl+click** adds it to the selection or takes it out, **Shift+click** adds it, and a
  click on empty space selects nothing (the model itself).
- **Double-click** a sub-mesh to select its whole mesh.
- **Ctrl+drag** draws a box: every part shown whose middle falls inside it is added to the selection, as box
  select does in a scene. A Ctrl+click without a drag still adds or removes the one part.
- **Right-click** a part for its menu: new model from the selection, extract, select the same material,
  select the whole mesh, hide, isolate, show all, frame and delete.
- In the Parts panel, **Shift+click** selects every row between the last one clicked and this one
  (**Ctrl+Shift+click** adds them), and the arrow keys walk the rows.

A hidden part is not drawn, casts no shadow and cannot be clicked, so a click reaches what is behind it:
hide the head to pick the eyes inside it. Hiding is for Studio alone: it is not saved, and the application shows
the whole model.

**What Properties shows:** the model's own settings, then what is selected. With nothing selected that is
the model itself; a selected mesh is inspected as any node is, its materials and transform included, and
the gizmo moves it inside the model. A sub-mesh cannot move apart from its mesh, so with a sub-mesh
selected the gizmo is off and Properties shows its card:

**Sub-mesh** — the selected sub-mesh, the mesh it belongs to and its triangles, with buttons to select the
whole mesh, frame it and hide it, and its **Material** below, linked and edited as in any material slot.

### New model from parts

The window that saves the selected parts as a new model. Open it from the Parts panel's buttons or the part
menu: New model from selection keeps this model as it is, Extract starts with Remove from this model on.

- **Name** — the new model's name: the model's name and the parts' names, until you change it.
- **Remove from this model** — also takes the parts out of the open model (Extract). One **Ctrl+Z** puts
  them back; **Save** the model to keep the change. The last part cannot be taken out.
- **One model per part** — saves each part as a model of its own, named after it, instead of one model of
  them all (more than one part selected).
- **Open it** — opens the new model in a tab of its own.

The new model is filed beside the model it came from. Its parts keep their orientation, size and layout
inside the original, the whole centred on its bounds, and link the same materials. Sub-meshes of one mesh
stay one mesh with their materials; a selected mesh takes the meshes under it along. A piece of a skinned
character keeps the rig, its animations and its cloth.

**Delete** takes the selected parts out of the model without saving them anywhere: one undo step, like
Extract.

Picking on a skinned character reads its mesh as it is drawn at rest, which is how the model tab shows it.

### Parts keys

| Key | What it does |
|---|---|
| **Click** | Select the part under the pointer (its sub-mesh, or the mesh) |
| **Ctrl+click** | Add the part to the selection, or take it out |
| **Shift+click** | Add the part (in the Parts panel: every row up to it) |
| **Double-click** | Select the whole mesh of a sub-mesh |
| **Ctrl+drag** | Box select: add every part whose middle is inside the box |
| **H** | Hide the selection, or show it when all of it is hidden |
| **Alt+H** | Show every part of the model again |
| **Shift+H** | Isolate: draw the selection alone; again to end it |
| **F** | Frame the selection |
| **Ctrl+A** | Select every part |
| **Esc** | Select nothing (the model itself) |
| **Delete** | Take the selection out of the model |

## The model inspector

Open a model asset (double-click it in Assets) and Properties shows the **Model inspector** above the
usual node inspector: the model's name, the blend spaces on its skeleton, its morphs, and its cloth and its
LOD levels. What is selected in the model comes below it, and its parts are in the [Parts](#parts) panel.

**Blend spaces** — on a skinned model, the blend spaces of the skeleton it is built on, shared by every
character on that skeleton: click one to open it, or **+ New Blend Space** to make one from this
model. A blend space mixes clips by one or two parameters and stands in an animator as a state of its
own instead of a single clip — see [Blend spaces](animation.md#blend-spaces).

### Morphs

**Morphs** (also called morph targets, blend shapes or shape keys) are named shapes a mesh can move
toward: a face's `jawOpen`, `mouthSmileLeft`, `eyeBlinkRight`, a body's `muscular`. Each has a weight,
0 at rest and 1 at the full shape; several add up. They import with the model:

- **glTF / GLB** — every primitive's morph targets, sparse or not, named from the file's
  `targetNames` (else `<mesh>_<n>`), with the mesh's (or node's) default weights. A clip's morph
  animation becomes [morph curves](animation.md#morph-curves) on that clip. Some glTF downloads
  carry no target names, so theirs import numbered, and a character that gives each part (head, teeth,
  lashes) its own copy of every expression can list hundreds.
- **FBX** — blend shapes, named after their channels (a `blendShape1.` prefix is dropped), with their
  default weights and their animation in each take. Only a **binary** FBX gives names and animation;
  an ASCII one imports the shapes with generic names, and says so.
- A mesh with morphs but no skeleton gets a one-bone stand-in, so it plays morph clips like a
  character. It has no Skeleton section.

On a model with morphs the inspector lists them, one slider per name — a head, its teeth and its
lashes that share `jawOpen` share the row. Past eight, a search box finds them by any words of the
name. A long list shows its first rows and adds more as you scroll.

- **Preview** — moves the sliders without changing the model: a look at each shape. Nothing of it is
  saved, and leaving the model ends it.
- **Default** — the weight the model rests at, saved with it: a character's own look (a resting
  smile, a body shape). Placed copies take a new default when the model is saved, and animation and
  per-copy values still go over it.
- **Reset** — clears the preview, or (in Default) sets every default back to 0.

Double-click a slider to put it back to 0. Morphs are added before skinning, on every pass: shadows,
reflections and motion blur all see them.

**In-between shapes.** An FBX blend shape can pass through shapes on its way to the full one (a lip curling
before it smiles). They import as morphs named `name@50` (the percent where each is reached) and follow their
morph's weight: as `name` goes from 0 to 1, its shape moves through each in-between in turn. They have no
slider of their own.

**Detail by distance.** Farther than 20 m from the camera, a character's morphs are written every second
frame (every eighth past 50 m), and a morph whose largest move would cover less than a pixel there is left out.
Off screen and far, a change waits until the character is seen. A character whose animator is exempt from
level of detail (`animator.lodExempt`) keeps full detail; `MORPH_LOD` holds the distances.

> Morphs move the vertices of a mesh drawn with the built-in materials. A **custom material** on a
> skinned mesh draws its bind pose and no morphs; **cloth** vertices are left to the cloth.

### Face

A model with morphs or a skeleton has a **Face** section: the [face](faces.md#models-and-skeletons) its morphs
follow, shared by every head made with the same morph names. An import links one for you. **New face from its
morphs** makes one and opens it in the [Face tab](faces.md#the-face-tab).

### Cloth

On a skinned model: paint which parts of the mesh are cloth, and how freely each part moves — see
[Cloth on a character](physics.md#cloth-on-a-character). A painted vertex follows the skin with slack
instead of exactly; the more weight, the more slack, up to **Max Distance**.

- **Mesh** — which of the model's skinned meshes is painted, when it has more than one.
- **Paint** — left-drag in the viewport paints instead of selecting. The painted parts are shown over the
  model as a heat map: blue for a little weight, through green, to red for fully free; unpainted parts are
  left bare. **Shift** erases (or paints, with Erase chosen), **Ctrl** smooths, `[` / `]` and
  **Ctrl+wheel** size the brush, **Esc** stops painting. Each stroke is one undo step.
- **Preview** — simulates the cloth in the tab, swinging the model from side to side so it moves. Turn
  it off to put the cloth back on the skin.
- **Paint tools** — **Paint** moves the weights toward **Value**, **Erase** toward 0, **Smooth**
  evens them out with their neighbours, and **Fill** sets the whole connected piece under the cursor
  (within its material) to Value in one click. A vertex is always painted with the other vertices at
  its position, so seams never split.
- **Value** — the weight Paint and Fill lay down: 0 stays on the skin, 1 is fully free.
- **Radius** — the brush size.
- **Strength** — how quickly a stroke reaches its goal.
- **Falloff** — 0 a hard edge, 1 fully feathered toward the rim.
- **Fill material** — sets every vertex of one material to Value: the quickest start for a tunic.
- **Clear** — removes all the cloth from the mesh.
- **Max Distance** — how far, in metres, a fully free vertex may stray from where the skin puts it.
- **Stiffness** — how much the cloth resists stretching.
- **Bend** — how much it resists folding; low hangs in soft folds.
- **Damping** — how quickly a swing dies down.
- **Mass** — heavier cloth is moved less by the wind.
- **Gravity Scale** — above 1 the cloth falls and settles harder.
- **Wind Response** — how much the scene's wind blows it.
- **Thickness** — how far the cloth keeps off the body's collision capsules.
- **Backstop** — how far it may sink behind its skinned place, which keeps it out of the body or armour
  under it.

### LOD levels

Each level takes over at its distance. Only LOD0 is edited here; selecting another level just
previews it. Generated levels are part of this model — deleted with it, moved with it — and a level
added from another model updates when that model is edited. A skinned model has no LOD levels.

- **From** / **From distance** — where a level takes over. With a cull distance set it is a share of
  it (50% of a 200 m cull starts the level at 100 m), kept when the cull changes; without one it is a
  distance in metres.
- **Cull distance** — copies disappear beyond this camera distance, and foliage dissolves out rather
  than popping. 0 is automatic: a placed copy never culls, and foliage draws on past its last LOD or
  impostor band, at least to the scene foliage distance. A level whose band starts at or past the
  cull distance is never drawn, and the panel says so.
- **Generate LOD levels…** — decimates this model into a ladder, each level a ratio and a takeover
  distance, defaulting to `0.5 / 0.25 / 0.1` at distances derived from the model's diameter.
  **Halve texture resolution per level** gives each level smaller textures too: levels landing on the
  same size share one image, small maps stop at 64 px, and maps whose alpha carries data are left at
  full size. From LOD2 on, only the colour, normal and alpha-mask textures are kept. Regenerating
  replaces the levels a previous generate made, and keeps the ones added by hand.
- **Add LOD level from model…** — uses another, lower-poly model asset as a level.
- **Impostor from** — shown for a model that came with an octahedral impostor (a tree from Cleo Creator).
  Past this distance a placed copy hides every level and draws the impostor, lit, shadowed and weathered
  like the mesh. Copies of one model share a single draw. An application published without the Landscape
  feature has no impostor drawing, so its copies keep their last level instead.

A model with LOD levels, a cull distance or an impostor instantiates as a LOD group node.

> LOD generation is static-only: skinned models are excluded.

## The material editor

Reached from a model node's material slot, or by opening a `.mat`. In Material mode it renders on a
preview sphere under a neutral studio rig, so a material you tune is not being judged through your
scene's grading.

### Shader modes

| Mode | Use for |
|---|---|
| **Basic** | Unlit. UI-ish things, effects, anything that should not react to light. |
| **Blinn-Phong** | Cheap classical shading. Specular is genuine `pow(NdotH, shininess)`. |
| **PBR** | The default choice. Metallic-roughness. |
| **Cel (toon)** | Banded shading. **Forward only.** |
| **Custom (shader)** | Your own GLSL/WGSL fragment shader with declared uniforms. |

Foliage used to be a shader mode of its own. It is now one of the [Extras](#extras), switched on over a
PBR material; existing foliage materials open with it on.

### Sections

**Colors** — Blinn-Phong and Cel: diffuse, specular, ambient, emission and opacity, plus shininess
(Blinn-Phong) or the rim colour (Cel).

**Properties** — Basic and PBR. Basic has a colour and an opacity. PBR has base colour, metallic,
roughness, reflectance, opacity, an emissive colour and **Emissive power**: the colour is the hue and
the power how hot, and above about 2 an emissive surface starts to bloom. **Exposure weight** is how
much of the camera's exposure the glow takes: 1 (the default) is physical, faint in daylight and
fierce in the dark like any other light; lower values hold it closer to one look in every exposure,
for a rune or a magic effect that must read the same at noon and in a cave. The base colour multiplies a
base-colour texture, and the section warns when a texture sits under a non-white colour.
**Translucency** (PBR) is how much light passes through a thin surface: a leaf or a grass blade with
the sun behind it glows in its own colour instead of going dark. Like a real leaf it scatters that light
forward, so the glow is something you see through it: bright looking through the leaves toward the sun
or a light, faint from the side, gone with the light at your back; a little of the sky shows through
the back as well. 0 (the default) is opaque; 0.3–0.6 suits foliage. A translucent surface is always shaded as a non-metal. glTF files carry it as
`KHR_materials_diffuse_transmission`, which the importer reads. A foliage layer's far impostor carries
the translucency of its coarsest level's leaves, so a back-lit tree keeps its glow at any distance.
**Translucency colour** and **Colour blend** tint the light that comes through: real back-lit leaves
lose their blues and glow yellow-green, autumn ones orange. The glow blends toward the colour by the
blend amount; only its hue counts, matched to the surface's own brightness, so Translucency stays the
intensity. Blend 0 (the default) glows in the surface's own colour. glTF carries it as the extension's
`diffuseTransmissionColorFactor`, and Cleo's own exports carry the exact value. The far impostor of a
foliage layer glows untinted.

**Textures** — one slot per map. Drop a texture on a slot, or pick one. PBR's **Specular** slot is a
specular level map (red): it multiplies Reflectance where it is painted.

| Field | What it does |
|---|---|
| **Sliders scale maps** | PBR, with a metallic, roughness or specular map: the **Metallic** and **Roughness** sliders multiply their maps (1 shows a map as painted), as glTF defines them, and their rows read "× map". Off, a bound map replaces its slider, the rule materials made before it keep. New materials and imports have it on. |
| **Mask use** | On a Transparent material with a Mask: **Cutout** cuts where the mask is dark; **Opacity** reads it as an opacity map instead, see-through where it is dark. With Opacity, a cutout reads the base colour's alpha. |

**Cutout** — **Alpha cutoff**, with the **Mask** texture beside it (Blinn-Phong and Cel keep the mask
with their other textures). **`0` disables cutout entirely**; above zero it tests the mask texture's
red channel (PBR also falls back to base-colour alpha). Cutout casts correct shadows, which blended
transparency does not on its own — so prefer it for foliage, fences and grates, or give a see-through
surface a [Translucent shadow](#translucent-shadows).

**Toon** — Cel only: the number of bands (or a **Ramp** texture in their place), edge softness, the
highlight's shininess and cut, and the rim's power and strength.

**UV Mapping** — Blinn-Phong, Cel and PBR: how the textures are laid on the surface. **Mesh UV** uses
the model's own texture coordinates; **Box** projects along each face's axis in metres, so a scaled
wall or floor keeps its texel size; **Triplanar** blends all three axes for rocks and organic shapes.
See [UV mapping](#uv-mapping-textures-that-dont-stretch).

**Height** — a height map turned into parallax relief on PBR, with its depth in world units, an
invert for depth maps and clipping at the UV border. See [Height and parallax](#height-and-parallax).

**Wind**, **Interaction**, **Variation**, **Weather**, **Gusts** — inside **Extras › Foliage**; see
[Foliage materials](#foliage-materials).

**Options** — side (front / back / both), transparency, shadow casting, probe participation, decals,
wireframe.

| Option | What it does |
|---|---|
| **Wireframe** | Draws the surface as its triangles' edges. |
| **Transparent** | Blends the surface over what is behind it instead of drawing it opaque. For glass and water-like surfaces; prefer an alpha cutout for leaves and fences. |
| **Cast Shadow** | The surface casts shadows. |
| **Translucent shadow** | The shadow lets light through instead of going black: lighter by the Opacity, coloured by the Translucency, tinted by Refraction, and focused into caustics by a refracting solid. From the sun and spot lights. Offered on a Transparent material, or a PBR one with Translucency. See [Translucent shadows](#translucent-shadows). |
| **Use texture alpha** | Transparent only: the base colour texture's alpha joins the Opacity, as glTF's `alphaMode: BLEND` reads it. Off, the surface is see-through by its Opacity alone, whatever its texture's alpha holds. |
| **Write depth** | Transparent only: the surface writes depth, so its own parts hide each other the way an opaque surface's do. For a refracting surface that replaces what is behind it (glTF transmission that is not BLEND); particles and transparent surfaces behind it are then hidden by it. |
| **Probeable** | Light probes and GI volumes see the surface when they capture the scene. Turn it off for something that moves or should not tint the light around it. |
| **Receive decals** | Decals land on the surface. Off, no decal does, on any route: bullet holes, blood and the like stay on the ground and walls around it. A character's skin is the usual case. It costs one depth pass over the surfaces with it off that a visible decal's box reaches; a frame with none pays nothing. |
| **Side** | Which faces draw: the front, the back, or both. |

### Translucent shadows

A see-through surface casts a black shadow like anything else unless its material has **Translucent
shadow** on. Then light gets through its shadow from the sun and from spot lights:

- **Opacity** sets how dark it is. A Transparent material at Opacity 0.3 lets 70% of the light through, in
  a grey shadow. Fresnel opacity darkens it where the surface turns edge-on to the light.
- **Translucency** (PBR) colours it: the covered part of the surface lets that much light through in its
  own colour, blended toward the Translucency colour. Stained glass, a sail, leaves with the sun behind them.
  A material that is not Transparent but has Translucency casts only that coloured light.
- **Refraction** tints what gets through by the base colour and the Refraction Tint over its Thickness, as
  the view through it is tinted, less the light the surface reflects. A refracting **solid** (Thickness
  above 0) also focuses that light: a glass ball throws a dark shadow with a bright spot where it brings the
  light together, a lens a ring, a ripple a moving net of light (still with Static ripple), and Dispersion
  splits it into colours. A thin sheet (Thickness 0, a window) bends nothing and tints straight through.

Point lights, and the far cascade past the sun's shadow distance, still take the plain black shadow. Light
through these shadows tints surfaces and the volumetric fog; the water surface, lit particles, lit
sprites, god rays, light probes and GI see such a caster as not there. The focusing follows the mesh: a
smooth, well-divided ball focuses cleanly, a low-poly one in facets. The focused light lands on surfaces
that cast shadows themselves; a floor with Cast Shadow off catches none of it. Each light view that sees a
caster with the option costs a layer of the tint atlas, 12 MB at the default resolution (see
[render settings](../reference/render-settings.md)); a scene without one pays nothing.

### Extras

The Extras card, under the Material card, holds optional parts of a material's shaders that you switch
on one at a time: Foliage, Subsurface, Clearcoat, Anisotropy, Iridescence, Wetness, Cover, Rim glow and
Dissolve, and for a transparent material Refraction, Depth fade, Fresnel opacity, Distance fade and Back
faces first.

Each category has a switch in its header. Switching one on builds that part into the material's shaders
and opens its settings, and **Presets ▾** beside the switch fills them in with one click. A material with
every extra off draws exactly as it did before and pays nothing for them. They work on PBR, Blinn-Phong
and Cel materials alike. Basic (unlit) materials take the transparency extras that need no surface
normal: Refraction, Depth fade, Distance fade and Back faces first. Custom (shader) and landscape materials
have none. A [material instance](#material-instances) can switch extras on or off over its parent's,
except Foliage, which stays the parent's like the shader.

**Simulation** — what moves the surface: Foliage.

**Lighting** — how light meets the surface: Subsurface, Clearcoat, Anisotropy and Iridescence. A deferred
material carries them to the lighting pass in the G-buffer's extras target, so they keep SSAO, decals and
screen-space reflections, and the **Extras** [debug channel](rendering.md#channels) shows a colour on every
pixel that has them. Up to 99 materials with lighting extras can be on screen at once in the deferred
pass (materials with identical settings share one); past that the rest shade without them. A glTF file's
`KHR_materials_clearcoat`, `KHR_materials_anisotropy` and `KHR_materials_iridescence` switch on Clearcoat,
Anisotropy and Iridescence on import, with their factors; their textures are not read.

**Surface** — what lies on the surface or happens to it: Wetness, Cover, Rim glow and Dissolve.

**Transparency** — how a transparent surface shows what is behind it: Refraction, Depth fade, Fresnel
opacity, Distance fade and Back faces first. They act only while the material's **Transparent** option is
on; switching the first one on turns it on for you. A glTF file's `KHR_materials_transmission` switches on
Refraction on import and makes the material transparent, with `KHR_materials_volume`, `KHR_materials_ior`
and `KHR_materials_dispersion` read into its settings; their textures are not read.

#### Foliage

Foliage makes a material sway, part and weather on plants scattered by a landscape's foliage rules. See
[Foliage materials](#foliage-materials).

#### Subsurface

Subsurface lets light enter the surface and come out somewhere else: shadow edges, the line between lit
and unlit and a normal map's fine detail soften and take the scatter colour, and thin parts glow when a
light is behind them. Use it for skin, wax, marble, jade, milk and soap.

| Setting | What it does |
|---|---|
| **Scatter colour** | The colour light takes inside the material, and how far each colour travels: the strongest channel scatters furthest. Skin scatters red, jade green. |
| **Radius** | How far light travels under the surface before it comes out: 1 is 3 cm for the colour that travels furthest, up to 4. The Skin preset's 0.55 suits a life-size head; scale it with your model, and raise it for a stronger look. 0 keeps every edge hard. |
| **Transmission** | How much light from behind shines through thin parts. |
| **Distortion** | How much the surface's normal bends the light that comes through. Higher spreads the glow. |
| **Falloff** | How tightly the glow gathers around a light seen through the surface. Higher is smaller and sharper. |
| **Thickness** | How thick the material is: thicker passes less light through, and only the scatter colour's strongest channel (red, on skin) gets far. |

On a deferred PBR material the scattering happens on screen, after the lighting: each pixel's diffuse
light is spread over the surface around it by the material's own profile, the red furthest on skin,
while reflections and highlights stay sharp. It needs the renderer's
[Subsurface Scattering](rendering.md#subsurface-scattering) setting, on from the Medium preset up.
Transparent and forward materials, and every material while that setting is off, scatter in their own
shader instead: the light wraps past the shadow line in the scatter colour, and shadow edges soften
more in the colours that travel further. Either way the sun's shadow on a Subsurface surface is filtered
as wide as it scatters, so a coarse shadow map does not draw stair steps across a face.

The presets are **Skin**, **Wax**, **Marble**, **Jade**, **Milk**, **Soap** and **Cream**. Their scatter
colours follow measured albedos of real materials; tune Radius to your model's size. On Blinn-Phong and
Cel materials Radius wraps the light past the shadow line, at most fully at 1, and on Cel the scatter
colour tints the band nearest the shadow line.

#### Clearcoat

Clearcoat adds a second, clear and glossy layer of reflection on top of the surface. Use it for car
paint, lacquer, varnish, glaze and polished plastic.

| Setting | What it does |
|---|---|
| **Amount** | How much of the coat there is. |
| **Roughness** | How blurred the coat's reflection is, independent of the surface below. |
| **Tint** | A colour the coat filters the surface below through, like an amber varnish. White is clear. |
| **Follows normal map** | The coat takes the bumps of the normal map. Off, it is a smooth shell over them, as on car paint. A material drawn through the deferred pass (an opaque PBR one) keeps one normal, so its coat always follows the map. |

The presets are **Car paint**, **Lacquer**, **Varnished wood**, **Glazed ceramic** and **Polished plastic**.
A Blinn-Phong material gets a second sharp highlight and a Cel material a second hard-edged one.

#### Anisotropy

Anisotropy stretches highlights along a direction, as on brushed metal, hair and satin.

| Setting | What it does |
|---|---|
| **Strength** | How far highlights stretch. Negative values stretch them the other way. |
| **Rotation** | The direction they stretch in, in degrees from the texture's u direction. |
| **Radial** | Highlights run round the centre of the texture instead, as on a record or a spun disc. |

The presets are **Brushed metal**, **Hair**, **Satin**, **Vinyl** and **Brushed disc**. It follows the
model's tangents, so a mesh imported without them shows no stretch. On a Cel material it draws the bright
band of anime-style hair.

#### Iridescence

Iridescence is the colour a thin film makes, shifting as you turn the surface: soap bubbles, oil on
water, beetle shells, pearl and anodized metal.

| Setting | What it does |
|---|---|
| **Strength** | How much of the reflection takes the film's colour. |
| **Film IOR** | The film's index of refraction. Higher gives stronger, more saturated colour. |
| **Thinnest (nm)** | The film's thickness where you look straight at it, in nanometres. |
| **Thickest (nm)** | The film's thickness at grazing angles. The colours cycle as the thickness runs between the two. |

The presets are **Soap bubble**, **Oil slick**, **Beetle shell**, **Pearl** and **Anodized titanium**.

#### Wetness

Wetness makes the surface look wet: darker where it soaks the water in, and glossier.

| Setting | What it does |
|---|---|
| **Amount** | How wet it is. |
| **Porosity** | How much the surface soaks water in and darkens. Stone and earth are porous, metal and glazed tiles are not. |
| **Follows weather** | The amount is taken from the [Weather](node-inspector.md#weather) volumes the model stands in, times Amount. |

The presets are **Damp**, **Rain-soaked** and **Glossy**. A model placed by hand does not get the weather's
shelter map, so it stays wet under a roof.

#### Cover

Cover settles a layer on what faces up — snow, frost, dust, sand, moss or ash — in world space, so it
stays on top however the model is turned.

| Setting | What it does |
|---|---|
| **Colour** | The colour of the layer. |
| **Amount** | How much of the surface it covers, from the flattest tops down to the sides. |
| **Sharpness** | How hard the layer's edge is. |
| **Roughness** | How rough the layer is. Snow and moss are rough; frost glitters a little. |
| **Breakup** | How much noise breaks the edge up into patches. |
| **Breakup size** | The size of those patches, in metres. |
| **Follows weather** | The amount is taken from the snow of the [Weather](node-inspector.md#weather) volumes the model stands in, times Amount. |

The presets are **Snow**, **Frost**, **Dust**, **Sand**, **Moss** and **Ash**.

#### Rim glow

Rim glow lights the edges of the surface as seen from the camera, in its own colour: ghosts, pickups,
shields and holograms. It is emissive, so it blooms and glows in the dark.

| Setting | What it does |
|---|---|
| **Colour** | The glow's colour. |
| **Tightness** | How close to the silhouette the glow stays. Higher is a thinner rim. |
| **Intensity** | How bright the glow is, in the same units as Emissive power. |

The presets are **Ghost**, **Pickup**, **Shield** and **Holo**.

#### Dissolve

Dissolve burns the surface away through noise, leaving a glowing edge: for deaths, teleports and
spawning in. Its shadow dissolves with it.

| Setting | What it does |
|---|---|
| **Amount** | How much is gone: 0 is whole, 1 is gone. Animate it from a script. |
| **Noise size** | The size of the holes as they open, in metres. |
| **Edge width** | How wide the glowing band at the edge of each hole is. |
| **Edge colour** | The band's colour. |
| **Edge intensity** | How bright the band glows. 0 crumbles away with no glow. |

The presets are **Burn**, **Teleport** and **Ash away**. A script sets it like any material value:
`material.properties.set('dissolveAmount', t)`.

#### Refraction

Refraction bends, blurs and tints what is seen through a transparent surface: glass, water, ice, gems, and
the shimmer of hot air. The surface's own colour covers what is behind it by its **Opacity**, and its
highlights and reflections stay at full strength however clear it is. On a Basic material, which has no
surface to bend light by, the ripple and the texture bend it instead.

| Setting | What it does |
|---|---|
| **Index of refraction** | How strongly the surface bends light, as the real material's index: 1 bends nothing, water 1.33, glass 1.52, diamond 2.42. |
| **Thickness (m)** | How far light travels inside before it comes out. 0 is a thin sheet, like a window or a bubble, which barely shifts the view; a lens or a block bends it more. |
| **Frost** | Blurs what is seen through it, as frosted glass. A rough PBR surface blurs it too, by its Roughness value: a roughness map shades the surface texel by texel but does not vary the blur. |
| **Dispersion** | Splits the light into colours at the edges of what is seen through it, as a prism or a diamond does. |
| **Tint** | The colour light keeps after travelling one Tint distance through the material. White tints nothing. |
| **Tint distance (m)** | How far light travels inside before it takes the full Tint: shorter makes a deeper colour. |
| **Ripple** | Bends the view with ripples, as water or heat haze. 0 is none. |
| **Ripple size** | How many ripples there are per metre (per texture repeat on a Basic material). |
| **Ripple speed** | How fast the ripples move. |
| **Static ripple** | Holds the ripples still, as in rippled glass or a frozen pond: the view stays bent in the same pattern, and Ripple speed waits until it is off again. |
| **Texture bend** | Basic only: how far the texture's red and green channels push what is seen through it, a hand-painted distortion map. |
| **Tint by base colour** | How much the base colour tints what is seen through it. 1 (the default) is glTF's transmission, where the base colour is the glass's colour; 0 leaves the glass its own colour, the Tint, and the base colour only the surface's, as OpenPBR and an OBJ's `Tf` have it. Imported glass whose colour is its own comes in at 0. |

The presets are **Window glass**, **Thick glass**, **Frosted glass**, **Water**, **Ice**, **Diamond**,
**Crystal**, **Bottle glass** and **Heat haze**. What it sees through is the scene drawn behind it,
including other transparent surfaces and smoke farther away; past four refracting surfaces in view at
once, the farthest ones see each other as they were when the fourth was drawn.

#### Depth fade

Depth fade fades the surface out where it meets the geometry behind it, so it has no hard line where it
cuts the ground or a wall: soft water edges, cards of mist, light beams. A glow can light the line where it
touches instead, for shields and force fields.

| Setting | What it does |
|---|---|
| **Fade distance (m)** | How far from what is behind it the surface fades in. 0 turns the fade off. |
| **Glow colour** | The colour of the line where it touches something. |
| **Glow width (m)** | How wide that line is. |
| **Glow intensity** | How bright the line glows. 0 shows no line. |

The presets are **Soft water edge**, **Fog card**, **Shield** and **Light beam**.

#### Fresnel opacity

Fresnel opacity makes the surface more opaque where it is seen at a grazing angle, toward its silhouette:
bubbles, the rims of glasses, ghosts, X-ray shells. Not on Basic materials, which have no surface normal.

| Setting | What it does |
|---|---|
| **Edge opacity** | How opaque the surface is at its silhouette. Its Opacity still applies where it faces you. |
| **Tightness** | How close to the silhouette the change happens. Higher keeps it to a thin rim. |

The presets are **Bubble**, **Glass rim**, **Ghost** and **X-ray**.

#### Distance fade

Distance fade fades the surface by its distance from the camera: out as the camera comes close, so the
camera never cuts through it, or out far away, or both.

| Setting | What it does |
|---|---|
| **Near: hidden within (m)** | Closer to the camera than this, the surface is not seen. |
| **Near: whole from (m)** | From this far away the surface is whole. Equal to the setting above turns the near fade off. |
| **Far: fading from (m)** | From this far away the surface starts to fade. |
| **Far: gone at (m)** | From this far away the surface is not seen. 0 turns the far fade off. |

The presets are **Camera guard**, **Far fade** and **Both**.

#### Back faces first

Back faces first draws a closed mesh's inside before its outside, so a glass sphere, a bottle or a bubble
shows its far wall behind its near one instead of in front of it. It has no settings. With Refraction, the
outside also bends the inside as it is seen through.

### Foliage materials

A **Foliage** material is a PBR, Blinn-Phong or Cel material that also moves and weathers. Make one with
**Add ▸ Foliage Material** in the asset explorer, or switch on **Foliage** in a material's
[Extras](#extras). A Cel foliage material draws in the forward pass, like every Cel material, so its plants
keep their bands; a layer's far billboard or impostor is lit as PBR whatever the material. It does all of this only on plants scattered by a landscape's foliage rules; on
a model placed by hand it renders without them. No other material runs any of it: the work lives in
shader variants only foliage materials draw with, so a rock or a wall pays nothing.

![A foliage material's Wind, Interaction, Variation, Weather and Gusts sections](../media/foliage-material.jpg)

![Grass parting around a walker and springing back (the Foliage Creator's Walk-through)](../media/foliage-walkthrough.gif)

**Wind** — how a plant wearing this material sways in the scene's [Wind](node-inspector.md#wind):
**Strength** (the lean at full gust, as a fraction of the plant's height), **Stiffness**, and **Moves
as** — **Whole plant** rides the sway rigidly, like a trunk; **Leaves** follows it and adds its own
sprig sway and **Flutter**, more toward the outside of the canopy. A tree's materials bend as one, the
strongest setting the lean.

**Interaction** — how a plant wearing this material gives way to what moves through it — characters,
moving physics bodies and radial force fields such as a blast — and springs back after: **Bend** (0 is
rigid; tall grass ~0.8, a bush ~0.6, a tree ~0.05) and **Recovery**, the seconds it takes to stand up
again. The grass a character walked through stays parted along its path for a moment. Works with or
without a Wind node; a plant bends by the strongest of its materials. Scripts can add their own
pushers with `scene.addFoliageInteractor({ position, radius, strength })`.

**Variation** — so a field of one asset does not read as copies. Each plant, by where it stands,
turns its **Hue** a little either way, is a little lighter or darker (**Brightness**), and a **Dry
share** of them turn toward the **Dry colour**.

**Weather** — how the plant answers the [Weather](node-inspector.md#weather) volumes it stands in, per
plant: **Wet response** darkens it and makes it glossy in rain, **Snow cover** is how much snow settles
on its up-facing surfaces (in the weather's snow colour, and how much less light then comes through), and
**Weight droop** is how far rain or snow bows it down, as a fraction of its height. A plant under a roof
stays dry where the volume keeps **Shelter**. A far octahedral impostor shows the weather too, with its
coarsest mesh level's **Wet response** and **Snow cover** (no droop, and no shelter that far out);
crossed billboard cards show none.

**Gusts** — what the wind's gusts do to the surface. **Ripple sheen** brightens a plant as a gust
passes over it, so gusts show as waves rolling across a meadow. On a **Leaves** material, **Leaf
flip** turns leaves over in the gusts to show their paler **Underside colour**.

A PBR material from before Foliage materials existed may still carry wind or bend settings; they do
nothing on PBR, and the material editor offers **switch on Foliage**, which brings them back as they
were.

**More foliage behaviour to come.** Ideas researched for later: a persistent trample map, so walked
grass stays flat for minutes and mown or burnt areas stay that way; burning and charring with regrowth;
branch-by-branch sway from pivot data baked by the Creator; plants growing in when they spawn; a
seasonal cycle of leaf colour and leaf fall; kelp and reeds swaying with water currents; flowers that
turn to the sun and close at night; saplings that snap under heavy bodies; and fireflies, pollen and
falling leaves emitted from foliage rules.

### UV mapping: textures that don't stretch

A primitive's texture coordinates run 0..1 across each face whatever its size, so a texture on a wall
made from a cube scaled to 10 × 3 m shows one repeat stretched across the whole face. **UV Mapping**
fixes that with tiling and offset, or with box and triplanar projections measured against the object or
the world.

| Projection | Use it for |
|---|---|
| **Mesh UV** | Imported, UV-unwrapped models. **Tiling** repeats the texture, **Offset** slides it. |
| **Box** | Walls, floors, crates, level blocks. Each face is textured along its own axis at **Size** metres per repeat, so any scale keeps the same texel size. |
| **Triplanar** | Rocks, cliffs, organic shapes. All three axes, blended by the surface direction (**Blend**: higher = sharper seams, cheaper look). |

**Space** decides what the projection is measured against:
- **Object** follows the object, including its scale, and keeps the texture still when the object moves.
- **World** lines neighbouring pieces up into one continuous pattern, which suits modular walls.

**Anti-tiling** — Box and Triplanar: hides the grid a repeated texture shows across a large surface.
The surface is split into patches a few repeats wide, each reading the texture at an offset of its own,
blended into its neighbours across a soft band. 0 is off; higher shifts the patches further apart in the
texture. It suits natural textures (rock, concrete, plaster, ground); on bricks or tiles the blend bands
show doubled joints. Where patches blend, each map is read twice instead of once, and identical copies of
the model are drawn one by one instead of batched. Its shaders are built the first time a project uses it,
so a surface can show plain for a moment the first time. Instanced Model nodes and landscape foliage do
not anti-tile.

Tiling and Offset still apply on top of a projection. Projections ignore the model's UVs entirely, and
normal maps keep working (their tangent frame is rebuilt per face). Parallax relief runs in Mesh UV and
Box modes, but not in Triplanar and not while Anti-tiling is on. Cutout shadows still use the model's UVs.
The material preview's **Box** shape (a stretched 2 × 1 × 0.5 m block) is the quickest way to compare modes.

### Height and parallax

A **Height** map turns into parallax occlusion mapping, on every PBR material that has one: there is
no separate switch, the map being there is the request.

| Control | Meaning |
|---|---|
| **Height map** | Read from the red channel, white = high. Available on every material type (Basic and Blinn-Phong carry it for terrain layers; only PBR marches it). |
| **Depth** | How deep the relief is, in **world units**. |
| **Invert** | The map is a *depth* map (white = deep), as most downloaded `*_disp.png` files are. |
| **Clip at UV border** | Also bite the relief into the edges of flat faces mapped `0..1` (cube faces, quads). Leave it off on tiled surfaces. |

What the march does, per pixel:
- **Offsets every texture fetch** to where the view ray meets the height field, and self-shadows the
  relief from the sun.
- **Carves curved silhouettes.** The ray bends with the surface's curvature, which is measured from
  the mesh's own normals, so the outline of a sphere, a cylinder or an organic model is bitten into
  by the relief instead of staying smooth. Nothing to set up and no import step; skinned models work
  too. A flat face has no curvature to bend with, which is what **Clip at UV border** is for.
- **Writes the relief's depth**, so other objects intersect the bumps rather than the flat polygon,
  and lighting and SSAO see it too. This costs early depth rejection for those draws only — materials
  without a height map never pay for it.

Limits: shadow casters still use the flat polygon, and the relief cannot bulge *outward* past the
mesh — it carves inward from the surface. Triplanar mapping does not march.

Depth is in **world units** for materials authored since that changed. Older materials keep UV
units, because converting the stored number needs the mesh's chart scale, and one material can sit
on both a cube and a photogrammetry scan. The panel shows what one UV unit is worth on the mesh in
front of you and converts when you switch the unit.

> The reason this changed: `displacementScale` used to be a fraction of one texture repeat, which
> means nothing until you know what a repeat is worth. Measured on a scanned branch, one UV unit was
> 47.97 world units — so a default of `0.05` asked for 2.4 units of relief on a branch 12.7 units
> thick.

Compute-shader tessellation (turning the height map into real geometry) was tried and removed; a
`displaceLevel` stored in an older material is ignored and dropped on the next save.

## Textures

Opening a texture asset gives wrap, filter, mipmaps, anisotropy and colour space, with a **data-slot
audit** — see [Assets → Textures](assets.md#textures). That audit catches the most common material
bug there is: a normal map imported as sRGB.

An 8-bit normal map cannot store an exactly flat surface: flat falls between 127 and 128, which a map
rounds either way, and JPEG flips texels between the two in blocks. Studio reads both as flat, so a
mirror whose normal map is a compressed image does not break its reflection up into patches. For a
perfect mirror a lossless (PNG) normal map is still the best source.

## Custom materials

**Custom (shader)** mode gives you a fragment-shader source editor with syntax highlighting, a
uniform list (name, type, default), and a forward / deferred / screen render mode.

Uniform types: `float`, `vec2`, `vec3`, `vec4`, `int`, `bool`, `sampler2D`, `samplerCube`.

**Uniforms** — the material's declared uniforms, each a name, a type and a value. A uniform is
`u_<name>` in the shader, and a scalar or vector uploads its value every frame. Adding, removing or
retyping one recompiles the shader.

A texture (`sampler2D`) or cubemap (`samplerCube`) uniform shows the same texture slot as a
material's maps: **Select** from the project's textures, upload one, drop one from Assets, or ✕ to
clear it. Picking a texture is a value change and does not recompile.

A **cubemap** uniform takes a **2 : 1 equirectangular panorama**. The engine wraps it onto a cube the
first frame the material draws:

- Each face is a quarter of the image's width, rounded up to a power of two, at most 1024.
- The middle of the image faces −Z, its top is straight up, and its left and right edges meet behind,
  at +Z.
- The cube has a full mip chain, so `textureLod(u_sky, R, roughness * 4.0)` reads a blurrier
  reflection.
- Replacing or re-importing the image rebuilds the cube.

The slot's caption turns into a warning when the bound image is not 2 : 1. Another shape still wraps,
but stretched.

**Screen** mode makes the material a fullscreen post-processing pass, ordered within a camera's
post chain. Screen materials run for the **active camera only**. In its material tab a screen material is previewed
over a plain grey stand-in of the preview shape (sphere, plane or box), as the preview camera's only post effect: the
pass has the shape's depth, normals and shading to work on, and none of the project's own effects run with it.

Ready-made Screen materials (a CRT, a palette, a dither, a shockwave and more) come from a Camera 2D's **Add effect…**:
see [2D post-processing](tilemap-2d.md#post-processing).

Set uniforms from script through the material's properties — see
[Rendering (scripting)](../scripting/rendering.md#custom-materials).

## Shader Graph

The **Shader Graph** panel, between the preview and Material in a material tab, draws a custom material's shader as a
tree of nodes. It is a second way to write the same shader, not a separate kind of material: the
graph is read from the code in the inspector, and every change you make in the graph is written back into that
code. Type in the code and the graph redraws; wire a node and the code changes. A material that uses a built-in
shading model has no graph, so the panel is closed and the preview takes its room; choosing **Custom (shader)** as
the material's shader in Material brings the graph back beside the preview.

The graph draws the body of the shader's entry point: `surface(inout Surface s)` in Deferred mode, `fragment()` in
Forward and Screen modes.

| Code | In the graph |
|---|---|
| **A local** | `vec3 tint = …;` is the node that makes its value, named after it. A plain number (`float k = 0.5;`) is a **Value** node. |
| **A call or an operator** | A node with an input per argument. `+`, `-`, `*`, `/`, `pow`, `sin` and the rest are one **Math** node whose operation you can change; `dot`, `normalize` and the vector functions are **Vector Math**. A function the graph has no node for is a node named after it. |
| **A number in an argument** | The input's own field, edited in place. |
| **A uniform** | A **Parameter** node (`u_<name>`), one per uniform, with its value on the node. |
| **A built-in** | An **Input** node: UV, Position, Normal, Time, Camera Position and, in Screen mode, Screen Color, Depth and the sun. |
| **The result** | The **Surface Output** (Deferred: albedo, normal, metallic, roughness, emission, ambient occlusion) or the **Color Output** (Forward and Screen). A Surface field the code never sets shows the value it starts at. |
| **Anything else** | An `if`, a loop, `+=`, an array: a **Code** node holding the text as written, wired to the values it reads and writes. Edit it in the code. |

Nothing in the code is lost to the graph: comments and formatting stay where they are, and an edit in the graph
rewrites only the text it changes.

**Adding a node** — Shift+A or a right-click on the canvas opens the Add menu, with a search box. A new node is a
new local in the code, unused until you wire it. A **Normal Map** or **Fresnel** node also writes its helper
function (`sg_normalMap`, `sg_fresnel`) above the entry point, once. An **Image Texture** samples the first texture
parameter, and makes one when there is none.

**Wiring** — Drag from an output to an input. Wiring a value into a second place gives it a name of its own in the
code (an inline expression becomes a local), and a local computed below the code that now reads it is moved up.
A connection the graph can't write without changing what other code computes is refused, with the reason. An
input of a fixed size (a Surface field, a texture's UV) converts what you wire into it: a float becomes
`vec3(x)`, a `vec4` its `.xyz`.

**Deleting** — A deleted node's readers fall back to a default value; values wired into it are kept as locals.
Something a Code node reads can't be deleted from the graph: change the code first.

**Renaming** — Double-click a local's or a parameter's name. Everything that reads it is renamed too.

**Make parameter** — Right-click a node to turn one of its numbers into a new uniform. Compiling is explicit, so a
parameter is how to tweak a value live: its field on the Parameter node changes the preview without recompiling,
and material instances can override it.

**Compiling** — A graph edit, like typing, changes the code without compiling it: **unapplied edits** shows until
you press Compile (the bolt) or Ctrl+Enter. A compile error marks the nodes on the lines it names.

**While the code doesn't parse** — The graph keeps the last version that did, dimmed and read-only, with the line
of the problem, until the code parses again.

Clicking a node selects its code; moving the caret in the code lights the node it is in. A material instance's
graph is its parent's shader and can't be rewired, but its parameters' values are the instance's own. Node
positions are saved with the material; the graph itself is the code, and nothing else is stored.

### Shader Graph keys

With the pointer over the graph:

| Key | What it does |
|---|---|
| **Shift+A** | Open the Add menu at the pointer |
| **Right-click** | On the canvas: the Add menu. On a node: show it in the code, make one of its numbers a parameter, delete it |
| **Delete** | Delete the selected nodes, or the selected wire |
| **F** | Frame the whole graph |
| **Ctrl+Enter** | Compile the unapplied edits |
| **Double-click a name** | Rename the local or parameter |

## Material instances

A material instance is a material that takes everything from another material, its **parent**, except the
properties it changes. It is how one model gets its own look without changing the material every other model
uses: a red crate and a blue crate are two instances of one crate material. Every model that uses an instance
changes with it, and every instance changes with its parent wherever it has not changed that property itself.

An instance is an asset of its own, `.mati`, with a material sphere in front of a faded one as its icon. A new
one goes in a **MaterialInstances** folder beside its parent in the explorer: an instance of **Props/Oak Wood.mat**
lands in **Props/MaterialInstances**. A parent in **Poly Haven** or **Creator** keeps its folder as it came, so
instances made for it later go in **Material Instances** at the top of the application's files instead (the ones a model
import makes stay with the model, in its material's folder: see
[Where an import puts things](#where-an-import-puts-things)). An instance you have moved stays where you put it.

**Every model wears an instance.** Linking a material to a model — picking it in the model's material slot,
dropping it on the slot or on the model in the viewport, **+ Create Material** in the slot, or importing a
model — makes an instance of it for that model, named after both ("Bricks · Crate"), and links the instance.
Linking an instance links it as it is, so several models can share one. A decal, a camera's screen pass, a
landscape surface, water and snow still take the material itself.

**Opening a project** converts the links it already has: each model asset and template gets one instance
per material it uses, and each scene, as it opens, gives its loose models one instance per material. A
model placed from a model asset wears that model's instances. A scene that changed this way opens unsaved:
save it to keep the links.

**Models from Cleo Creator** come with both. The Creator's own material for each part (Bark, Leaves, Blades...)
stays in the asset's **Creator** folder, read-only (its editor offers **Duplicate to edit**, a project copy you can
change), and each new revision from the Creator replaces it. The model wears
its own instance of each one, named "Fir Bark Instance" and kept in **Material Instances**, under a folder named after
the model. Change a Creator tree's look on its instance: the next revision from the Creator updates the parent and keeps
what you changed. A placed copy that a scene gave an instance of its own before the model had one goes back to the
model's instance, as long as you never changed it.

### In the material slot

**Instance of** — under the slot's material name: which material the instance comes from.

**New instance** — the copy button: an instance for this model alone, a copy of the one it wears, so
editing it changes no other model. On a slot still wearing a plain material it reads **Make instance**.
On a model placed from a model asset, the new instance is that copy's own and survives every rebuild of
the copy when the model asset changes.

**Open parent** — the link button: opens the material the instance comes from.

**Edit here** — edits the instance on this model, in the model's own inspector. A change shows on the model
at once and reaches every other model wearing the instance a moment later; each such change is one undo
step. While the instance has unsaved changes in its own tab, it can be edited only there. The pen opens the
same instance in the material editor, on its preview sphere.

### Locks

**Lock** — the padlock beside each property in a material's editor. Every property is the instance's to
change until you lock it: a locked property is the parent's in every instance, and an instance that had
changed it uses the parent's value again (its own is kept, for when the lock is lifted). The locks are saved
with the material.

In an instance's editor a locked property is greyed out with a closed padlock, and so is what no instance can
change: the shading model, **Transparent**, and a custom material's shader and uniform list (its uniform
values are the instance's to change). A property the instance changes has a **revert** mark beside it that
puts the parent's value back. **Open parent**, at the top, opens the parent.

Deleting a parent turns its instances into plain materials: each keeps its look, its links and its folder,
and its `.mati` becomes a `.mat`. A published application sees only materials.

## See also

[Assets](assets.md) · [Animation](animation.md) · [Rendering](rendering.md) · [Terrain](terrain.md)
