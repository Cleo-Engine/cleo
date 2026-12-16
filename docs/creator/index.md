# Cleo Creator

Cleo Creator is the procedural asset tool that ships beside the Editor. It runs the same engine as the
Editor and a published application, so a preview looks the way the asset will in play, and it is built from the
same app-kit (`applications/app-kit`): the same panels, docking, console, tooltips and renderer
settings.

It opens on its **home page**, which lists four tools as cards, the way the Editor's project launcher lists
projects. Click one to open it. While a tool is open, the menu bar shows its name, and the Cleo logo at its
left end goes back to the home page. A reload keeps the tool that was open; a new window starts at home.

| Tool | Makes | Exports |
|---|---|---|
| **[World Creator](world.md)** | Landscapes from a node graph of shapes, rivers and erosion, textured by rule-placed surfaces, with the sea and lakes | A 16-bit heightmap (PNG, RAW, optional EXR), RGBA splatmaps and per-surface weight maps, data masks, and a JSON manifest |
| **FX Creator** | Fire, smoke and explosions from a volumetric fluid simulation, or liquids (splashes, pours) from a particle one | A tileset flipbook (RGBA atlas PNG), a `.tileset` asset, and a JSON sidecar with the particle flipbook settings; for a liquid, its floor decal (an animated colour, normal and ORM atlas) |
| **Foliage Creator** | Grass clumps, bushes, trees and rocks from parameters, each with an LOD ladder and its materials | One `.glb` per level (textures embedded), impostor atlases for trees, and a JSON sidecar with the LOD distances |
| **[Motion Creator](motion.md)** | Character animation posed like an action figure, over a reference video if you have one: any rigged model (or a static one, rigged there), a few key poses, eased in-betweens, overlapping action, pinned hands and feet | An `.anim.json` clip with its skeleton, and a JSON sidecar |

Open it from the Editor's menu bar (**Creator**). On the web it has a site of its own,
`creator.cleoengine.com`, beside the Editor's `studio.cleoengine.com`; the desktop app opens it as a second
window. Either way the two share one asset library (see [Saved assets](#saved-assets)): on the web the
Creator reaches the Editor's library through a hidden page of the Editor's site, which works because the two
subdomains are one site. If the Editor's site cannot be reached, the Creator says **Not syncing with
Studio** and keeps what you save in its own browser storage.

In development, run `npm run dev:all` at the repository root and go to `http://localhost:8080/creator/`: the
Creator is served on the Editor's origin, under `/creator/`. `npm run desktop:dev` starts the Creator's server too,
so the desktop window opens it from its menu (one already running on port 8081 is used instead). `npm run
creator:dev` still runs it alone, on port 8081. `npm run studio:dev` starts the Editor alone; to open the Creator
from it, run `npm run creator:serve` alongside.

## Menu bar

Laid out like the Editor's: the Cleo logo (**home**; pointing at it runs a pixel scan across it),
then the menus, the graphics backend in use, the open tool's name, and the **Settings** gear at the right
(see [Settings](#settings)). In the desktop app on Windows and
Linux it is also the window's title bar, with **Minimize**, **Maximize** and **Close** at its right end, as
in the [Studio](../studio/interface.md#menu-bar).

| Menu | Holds |
|---|---|
| **File** | **New…** (a new project in a tab of its own); **Save as Asset…** on a draft, or **Rename Asset…** on a saved one; **Close Tab**; **Studio Projects for This Asset…** (the [projects it goes to](#one-asset-some-projects)); the tool's output: **Generate & export**, **Export flipbook**, **Download .glb** or **Download .anim**; **Settings…** (**Ctrl+,**). See [Saved assets](#saved-assets). |
| **Edit** | **Undo** and **Redo** (**Ctrl+Z**, **Ctrl+Shift+Z**): the World and the Motion Creator keep a history of their edits; elsewhere they are greyed. |
| **View** | **Frame** (**F**), **Reset Layout** (the tool's default panels), and the graphics backend: **WebGL 2** or **WebGPU**. Switching reloads; every tool keeps its document, so nothing is lost. WebGPU runs erosion and the fluid solver on the GPU. |
| **Project** | **Open Cleo Studio**: the Studio window that opened this one, or a new one; **Linked Studio Projects…**: [Settings ▸ Studio projects](#studio-projects). |
| **Help** | **Documentation** (F1): these docs in a floating window; **What's This?** (Shift+F1): click any part of the Creator to open its docs; **Keyboard Shortcuts…** (the table below) and **About Cleo Creator…**. They work as in the Editor: see [Help and the docs](../studio/interface.md#help-and-the-docs). |

### Keyboard shortcuts

| Shortcut | Does |
|---|---|
| **F** | Frame the asset, in every tool |
| **Space** | FX: play or pause the simulation. Motion: play or pause the clip |
| **,** / **.** or **←** / **→** | Motion: a frame back or on |
| **Wheel** over a timeline | Motion: zoom it about the pointer; a right-drag (or **Shift** + wheel) pans it |
| **Ctrl**+click a key | Motion: add it to the picked keys, or take it out; dragging one moves them all, **Delete** deletes them all |
| **P** | Motion: pin the picked hand or foot, or let it go |
| **Alt** + drag | Motion: turn only the bone above the joint dragged (with **Rotate** on, pull the joint instead) |
| **Ctrl+Z** / **Ctrl+Shift+Z** or **Ctrl+Y** | World and Motion: undo / redo |
| **W** / **E** / **R** | FX: move / rotate / scale gizmo. Motion: **W** and **E** switch the viewport between [Move and Rotate](motion.md#move-and-rotate) |
| **M** | Motion: [Map mode](motion.md#map), the figure and its video side by side |
| **B** | Motion: [Rig mode](motion.md#rig), for a character whose model came in without a skeleton |
| **Delete** in Rig mode | Motion: remove the picked bone; **Shift**-drag a joint moves what hangs from it, **Ctrl**-drag grows a bone |
| **V** in Rig mode | Motion: switch between the skeleton and [painting the weights](motion.md#brush); **[** / **]** size the brush, **Ctrl**-drag removes, **Shift**-drag smooths, **Alt**-click picks the bone |
| **X** | FX: switch the gizmo between local and world axes |
| **Delete** or **Backspace** | FX: remove the selected body |
| **Esc** | FX: clear the selection. Motion: put a dragged pose back while dragging; else clear the picked joint; with none picked, end Map mode |
| **Ctrl+,** | Open [Settings](#settings), from any tool or the home page |
| **F1** | Open the docs for what the pointer is over |
| **Shift + F1** | What's This?: click any part of the Creator to open its docs |

None of them fire while a text field has the keyboard.

## Layout

Every tool is laid out the same way, so what you learn in one carries to the others:

- **Tabs** — the tool's open [projects](#projects-and-tabs), one tab each, and **+** for a new one.
- **Toolbar** — the tool's own controls on the left (kind, seed, the subject), then what is running. The
  tool's output action is **File**'s last item.
- **Left dock** — what is being built: the World's layers, the FX scene. Foliage and Motion have none
  (Motion poses the figure in the viewport, its keys on the Timeline).
- **Viewport** — the live preview. Numbers top-left; the **Stage** menu, the tool's controls and
  **Frame** top-right. **F** frames the asset in every tool. Left-drag turns the view, right- or
  middle-drag pans it, the wheel zooms toward what the pointer is over, easing there and slowing as it closes in,
  so a leaf or a finger can be looked at close up without flying past it. In the World a scale bar bottom-right
  shows how long a length on screen is, in metres. As in the Editor, a drag captures the mouse once it has moved a
  few pixels (the cursor hides and the drag runs past the panel's edge) and lets it go when the button
  comes up; a right-click never opens the browser's menu over the view.
- **Right dock** — **Parameters** first, with the preset name, **Reset** and **Presets ▾** at its top,
  then the tool's other tabs: Materials, LOD, Bake, Export, Parts.
- **Bottom** — **Assets** and the **Console**, with the World's **Map** and the Motion's **Timeline** beside
  them. Assets is Studio's own asset explorer, browsing the [saved assets](#saved-assets) of every tool
  under `/Foliage`, `/FX`, `/World`, `/Motion`, `/Characters`, `/Poses`, `/Video` and `/Materials`: double-click one to open it in
  its tool; rename, duplicate, move into folders or delete it there. **+ Add ▸ Character…**, or
  **Import** beside it, uploads a model as a [character](motion.md#characters) (a static one to [rig](motion.md#rig)); **Import** also takes
  a `.motion.json` (the Motion Creator's sidecar) as a new motion. The toolbar is the Editor's: the same
  **+ Add** menu, opening upward, and the same **Import** button. Cards show a picture of the stage taken
  when the asset last changed.
- **Progress** — a job that takes more than a moment (a bake, an export, the World's preview or its save to the
  library, reading a clip in the Motion Creator) gets a card in the [progress window](../studio/interface.md#progress-and-notifications)
  at the bottom right, as in Studio: its bar, what it is doing and **Cancel**. A finished card goes on its own; a
  failed or cancelled one stays until you close it. **Minimize** puts a card away into the status bar, whose
  **Tasks** item shows how far it is and brings it back.
- **Status bar** — along the bottom, as in the [Studio](../studio/interface.md#status-bar): the console's errors and
  warnings (a click shows the Console), the open asset's state (*Draft*: no Studio project has it until
  **Save as Asset…**; *Unbaked*: edits its last bake does not have; *Saved*), the progress cards' **Tasks** and the
  notices raised lately under the bell.

Panels dock as in the Editor: drag a tab to move it, and the [docking guides](../studio/interface.md#the-dockable-workspace)
show where it can land, a floating window's included.

### Stage

The **Stage** menu top-right of every viewport is the preview's stage, never part of the asset: **Show**
switches what the viewport draws (the grid, the floor, and the tool's own: the skeleton, the wind, the
FX region), **Sun** turns the sun (**Direction**) and raises it (**Elevation**), and a tool adds its own
sections below (Foliage's light, wind and weather).

## Projects and tabs

Each tool keeps its projects in **tabs**, above its toolbar: a grass and a tree, two effects, several worlds
or motions, each open in a tab of its own, each with its own undo. Click a tab to work on it; nothing one tab
does reaches another.

| In the tab strip | What it does |
|---|---|
| **+** | A new project in a new tab, from a start: Foliage's presets for each kind (Grass, Tree, Bush, Rock), the FX presets, the World presets, a new motion; or **Copy of** the project shown. **File ▸ New…** opens the same menu. |
| A tab | Shows the project. Its dot is green once its last change is saved, amber while saving; in Foliage, FX and World it is amber while the asset has **unbaked changes** (see [Bake](#bake)). A hollow dot and an italic name mark a **draft**. Double-click renames it. |
| **×** (or middle-click) | Closes the tab. A saved asset stays in the library (the **Assets** tab opens it again); an edited draft asks first: **Save as Asset…** or **Discard**. Closing the last tab opens a fresh one. |

A new project is a **draft**: kept here, reopened as it was after a reload, but not in the Editor and not in
the Assets tab. **File ▸ Save as Asset…** names it and shares it.

**Recovering unsaved work** — every edit is also written down as you make it, before it is saved to the
library. If the Creator closes without warning (a crash, a reload, a closed window), the project opens again
with that edit, and a notice says so; **Discard** puts it back as the library had it. A world's painted strokes
come back too. Undo starts over, and a bake that was running has to be started again. Switching the graphics
backend reloads the Creator the same way, without the notice. In the desktop app a crashed Creator window loads
again by itself.

## Saved assets

A saved asset is shared with the Editor: it appears in each **linked** project
(see [Settings ▸ Studio projects](#studio-projects)) under `/Creator/<Foliage|FX|World|Motion|Poses>/<name>`,
and from then on it follows the Creator: a Motion reaches the Editor by itself within a second or two of an edit,
and a Foliage, FX or World asset each time you [Bake](#bake) it. Nothing to export or import. The asset's name is the one name
there is: it is what the Editor calls the asset, and it names the files a Foliage or Motion download
writes (a draft's name until it is saved).

| Tool | Published when | Becomes, in the Editor |
|---|---|---|
| **Foliage** | Each **Bake**: the model built from the plant as it is, and a tree's impostor baked with it. | A model with its LOD levels and cull distance, a material per part (Bark, Leaves…), and for a tree the octahedral impostor, which a foliage rule made from the model starts with. |
| **FX** | Each **Bake** (the toolbar's, or **Bake flipbook** in the Bake tab). | The flipbook (and six-way, surface and motion maps) as textures, and a [Sprite Effect](../studio/sprite-effects.md) playing it, set up from the bake: its size and foot, its views, its lighting, its shadow, and a liquid's floor decal as its stain. A liquid's floor decal also comes as two decal materials: the settled pool, and its animated atlases; a decal using them stands at the sidecar's `outputs.decal.offset` from the effect's floor centre, `size` across. A particle system an earlier sync made keeps following the bake. |
| **World** | Each **Bake**, at full resolution. A bake after an edit to the looks only (a surface's material) reuses the terrain this session already generated. | The data masks as textures. A landscape imports the world, heights and surfaces, with **Import world ▸ From Creator**: each surface maps onto a slot of the landscape's material. It offers **Re-apply** when the world's files change. |
| **Motion** | Each re-bake (about a second after an edit), and when a library pose it uses changes. | An animation asset on its subject's rig. See [the Motion Creator](motion.md#in-the-editor). |
| **Pose** | As it is saved or updated from the Motion Creator's Library tab. | A Pose asset on its subject's rig. |

### Bake

A plant, an effect or a world takes seconds, sometimes minutes, to bake, so Foliage, FX and World never bake
on their own. An edit is kept with the asset (reopening it, after a reload or in another window, shows it as
you left it) and marks it **unbaked**: an amber dot on its tab, and the toolbar's **Bake** button lit. The
Editor keeps the last bake until you press **Bake**, which builds the files and sends them. A draft bakes the
same way; saving it keeps its last bake, and its unbaked changes stay unbaked until the next.

| Control | What it does |
|---|---|
| **Bake** | Builds the project shown and writes it to the library, where every linked project picks it up. Lit while the project has unbaked changes. |

**File ▸ Rename Asset…** renames the asset shown, and **File ▸ Close Tab** closes its tab (it stays in the
library). Everything else is the **Assets** tab's: open an asset there to edit it (in its tab, or a new one),
and duplicate, move or delete it there. A Foliage asset also keeps the texture images
you loaded in its Materials tab, so reopening it restores them.

In the Editor, `/Creator` is a root of its own beside the project's, and read-only: renaming, moving or
deleting there is refused, because the next change from the Creator would undo it. An asset can be moved
out into the project's folders, where it stays and still follows your changes here. Placed models, foliage
rules and particle nodes that use a synced asset update in place. To change one in the Editor, duplicate
it into another folder. An asset deleted in the Creator disappears from every linked project that does not
use it; a project that does keeps it, in `/Creator/Removed` (or wherever it was moved to). A project that is
not linked keeps what it has, as it is.

## Settings

**File ▸ Settings…**, **Ctrl+,** or the gear at the right end of the menu bar opens the Creator's settings,
over whichever tool is open (the home page too). The sections are listed down the left. A change applies at
once: there is nothing to save.

### Studio projects

Which of Studio's projects receive what you save here. A saved asset goes to the **linked** projects, in their
`/Creator` folder, and follows every change; a project that is not linked receives nothing. Nothing is linked
until you choose, with one exception: the first Studio to start after this setting arrived linked every project
that already held Creator assets, so nothing that synced before stopped.

- **Linked** — a project's switch. On, the project receives every saved asset (or the ones [limited](#one-asset-some-projects)
  to it): at once if it is open in Studio, otherwise the next time it opens. Off, it keeps the Creator assets it
  has as they are, frozen: they stop changing and stay read-only (duplicate one to edit it). Switching off a
  project that holds Creator assets asks first. Switching it back on brings them up to date, deletions included.
- **Link all** — links every project listed.
- **Unlink all** — unlinks every project; each keeps what it has, as it is.
- **Search projects** — narrows the list by name (shown from seven projects on).
- **Limited assets** — the assets set to go only to some projects, each with the projects it goes to and
  **Change…**.

Each row shows the project's picture, whether it is a **Folder** project (the desktop app's) or kept in the
**Browser**, when it was last edited and how many Creator assets it holds. **All**, **Linked** and **Not
linked** filter the list. Rows keep their order while Settings is open, so a row does not move when switched.

New projects made in Studio are not linked. Link one here, or in Studio: **Options ▸ Project ▸ General ▸
Cleo Creator**, or **Receive Creator Assets** on the `/Creator` folder's menu in its Assets panel. Studio's
**Creator** button shows a broken link while the open project is not linked.

The Creator lists the projects Studio last told it about: Studio updates the list when it starts, when a
project is created, renamed, deleted or given a cover, and after it syncs. Until any Studio has, Settings asks
you to open Cleo Studio once. On its own site the Creator says so here when it cannot reach Studio.

#### One asset, some projects

An asset's menu in the **Assets** tab has **Studio Projects…**, as does **File ▸ Studio Projects for This
Asset…**: **Every linked project** (the default, which takes in projects linked later) or **Only these
projects**, ticked from the linked ones. A project left out keeps the copy it has, frozen, as an unlinked one
does; putting it back brings it up to date. A project ticked and later unlinked stays on the list, marked
**not linked**. A reference video stays in the Creator, so it has no such choice.

### Graphics

- **Renderer** — **WebGL 2** or **WebGPU**, as the **View** menu has it. Switching reloads the Creator; every
  tool keeps its document. WebGPU runs erosion and the fluid solver on the GPU.

## Determinism

Every asset is a pure function of its parameters and its seed. The sidecar written beside each export
records both, so the same file regenerates bit-for-bit on the CPU paths. The GPU paths agree with the
CPU to float rounding.

## GPU and CPU

The heavy passes (virtual-pipe erosion, the fluid solver) run as WebGPU compute on the engine's own
device when the renderer runs on WebGPU. On WebGL 2, which has no compute, the CPU reference
implementation runs instead: same method, same results within rounding, slower. Pick the graphics API
in **View** (WebGPU until you pick otherwise; Studio shares the choice); FX's **GPU solver** switch also turns
WebGPU on.

## Using the outputs in the Editor

[Saved assets](#saved-assets) need none of this. For files downloaded with the output action:

- **World:** in a landscape's inspector, **Import world** takes the heightmap, the splat or weight
  maps and the `.json` manifest (or the zip): it sets the height range and size from the manifest and
  maps each surface onto a slot of the landscape's material. See
  [Import world](../studio/terrain.md#import-world). A plain heightmap imports in Landscape mode with the
  **Min** and **Max** heights from the manifest (`minHeight`, `maxHeight`); any other engine reads the
  same files (see [World Creator ▸ Export](world.md#export)).
- **Flipbook:** import `fx_flipbook.png` as a texture, then the `.tileset`; in a particle system's
  **Render** module set the texture to the tileset and copy `particleFlipbook` from `fx.json` into its
  flipbook settings (columns, rows, frames, FPS).
- **Foliage:** import every `*_LODn.glb` as a model (the materials arrive with their cutout,
  double-siding, translucency and wind already set), then on the LOD 0 model add LOD 1 and LOD 2 as
  its levels with the distances in `*.foliage.json`. Use the model in a foliage rule; bake its impostor
  there. See [Foliage Creator](foliage.md).
