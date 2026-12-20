# The Studio interface

The shell: a menu bar, a strip of document tabs, a dockable workspace of panels, and a status bar along the bottom.

![Studio with a landscape scene open: scene tree, viewport, inspector and asset explorer](../media/editor-overview.jpg)

```
┌──────────────────────────────────────────────────────────────────────┐
│ (logo) File Edit View Project Help   ▶ ▾ ◎ ❚❚ ■   [ Scene | Landscape │
│                                                   | UI | Options ] Claude │
├──────────────────────────────────────────────────────────────────────┤
│ Main Scene ● │ Rock.model │ Stone.mat │ Player.script │ ✕            │
├───────────────┬──────────────────────────────────┬───────────────────┤
│ Scene         │                                  │ Properties        │
│ Elements      │            Viewport              │ Behaviors         │
│ UI Elements   │                                  │                   │
│───────────────│                                  │                   │
│ Scene tree    │                                  │                   │
├───────────────┴──────────────────────────────────┴───────────────────┤
│ Logger │ Assets                                                      │
├──────────────────────────────────────────────────────────────────────┤
│ (x)0 (!)2  Playing  Crate    Agent  Claude  1 unsaved  Import 40% (o)│
└──────────────────────────────────────────────────────────────────────┘
```

## Menu bar

**Left** — the Cleo logo, then the menus.

The **Cleo logo** opens the project browser ([Projects](projects.md)); pointing at it runs the splash
screen's pixel scan across it, and its tooltip names the open project.

| Menu | Holds |
|---|---|
| **File** | **Save** (Ctrl+S) the active tab, **Save All** (Ctrl+Shift+S) every tab with unsaved changes, **New 3D Scene** (a sun, the free-fly view) and **New 2D Scene** (a [Camera 2D](tilemap-2d.md#camera-2d), the 2D view). |
| **Edit** | **Undo** and **Redo** (named after what they undo), **Delete** the selected node. |
| **View** | **Frame Selected** (F), **Saved Views** (the camera views kept with Ctrl+1…9: go to one, save the current one, clear them; see [Saved views](scene-authoring.md#selecting-and-moving)), **High-Fidelity Screenshot** and its **Screenshot Size** (see [High-fidelity screenshots](#high-fidelity-screenshots)), **Reset Layout** and, in the desktop app, **Reload Studio** (unsaved changes come back with it, still unsaved: see [Recovering unsaved work](projects.md#recovering-unsaved-work); the desktop app has no Ctrl+R). |
| **Project** | **Import ▸** Project (.zip)…, **Export ▸** Project (.zip) (the whole project) or Scene as glTF… (the open scene as a `.glb`), **Features…** (the engine features the applications ship, see [Project features](project-features.md)), **Addons…** (editor addons: the MCP server and Claude Code, see [Addons](addons.md)), and **Publish ▸** Web (HTML), Desktop (Electron) or Desktop installer. See [Projects](projects.md) and [Publishing](publishing.md). |
| **Help** | **Documentation** (F1), **What's This?** (Shift+F1), **Keyboard Shortcuts…** (the keys of what is open, see [Keyboard shortcuts](#keyboard-shortcuts)), **Check for Updates…** (desktop, see [Updates](#updates)) and **About Cleo Engine…** (the version and what changed in it). See [Help and the docs](#help-and-the-docs). |

Click a menu to open it; while one is open, pointing at another opens that one instead. The arrow keys move
through the menus and their items, Enter chooses, Esc closes.

**Frame Selected** brings the selected node to the middle of the view being edited (in a
[split viewport](scene-authoring.md#split-viewport), the pane being edited). The camera keeps the way it
looks and moves along it until the node fills the view; an orthographic view slides across and zooms
instead. A node picked by its icon (a volume, the sky, a light, a sound) is framed at its own position, a
few metres off, not across everything it reaches: framing the sky atmosphere brings its icon to the
middle instead of backing away to take in the whole sky. It moves the Studio camera only, so it does
nothing during Play.

**Frame All** (**Home** in the viewport) does the same for everything in the scene, leaving out Studio's own
nodes, hidden ones and those picked by their icon (the sky, a volume, a light), whose reach is not where they are.

### High-fidelity screenshots

**High-Fidelity Screenshot** renders the view being edited as one picture at the highest quality the renderer
has, and saves it as a PNG where you choose. It is offered in Scene mode only, a scene's or a template's. The save
dialog comes first; cancelling it takes nothing. In a [split viewport](scene-authoring.md#split-viewport) it is
the pane being edited, through its camera and in its shape. Nothing of Studio is in it: no grid, gizmos, icons,
helpers or selection outline.

**Screenshot Size** picks how large: 1080p, 1440p, 4K (the default) or 8K, by height, the width following the
view's shape. A size larger than the GPU can render in one picture is not offered. The size is kept for the next
screenshot.

The picture is rendered the way a [movie](sequencer.md) frame is, with everything that only costs time at its
ceiling:

- every resolution scale at 1;
- the volumetric fog's grid as fine as the GPU holds at that size;
- the screen-space reflection march at 128 steps and ambient occlusion at 64 samples;
- the sun, spot, point and translucent shadow maps at their largest;
- the volumetric clouds at 192 steps with 12 light steps, at full resolution;
- the god rays at 128 samples, and the fluid volumes in finer steps;
- particle and terrain detail out to four times as far, and grass never thinned.

The light settles for 48 renders, then 64 jittered renders are averaged, which anti-aliases the picture and
smooths every effect that samples. A 4K screenshot takes seconds; an 8K one of a heavy scene can take a minute
or more. Its progress shows in the progress panel, where it can be cancelled.

What the picture looks like stays the scene's: which effects are on, exposure, grading, fog distance, the
shadows' softness and draw distances. The scene and its render settings are not changed; the raised settings
apply only while the screenshot renders. It is unavailable during Play, while a movie renders, and while the
open tab shows something other than the viewport.

After the menus come, when there is something to say:

| Item | Shows |
|---|---|
| **Folder chip** | Desktop. Appears only when the [project folder](project-folders.md#changes-outside-cleo) needs attention: files changed on disk (**Reload from disk**), files Cleo cannot read, a write the folder refused, deletions waiting for a yes, or a folder gone missing. |

**Centre** — the transport.

| Control | Does |
|---|---|
| **Play** | Runs the application, where the Play target says. While an application runs in its window, Play brings that window forward (or resumes it when paused). |
| **Play target** | The ▾ beside Play: **Play in Studio** (in the viewport) or **Play in window** (a window of its own). Remembered on this machine. See [Play in window](#play-in-window). |
| **Simulate** | Runs physics, AI and scripts on a copy of the scene, watched through the Studio camera. Always in Studio. |
| **Pause** | Freezes the application, in Studio or in its window. |
| **Stop** | Ends the application. An application window closes. |
| **Restart** | Only while an application runs in its window: rebuilds it from what Studio holds now and reloads the window. |

Play, Simulate and Restart wait while a project, a scene or an import is still opening: until then
Studio's scene is not the project's yet. Their tooltips say what they are waiting for. An application that is
already running is never held.

**Right** — the [mode selector](modes.md), then the **Agent window**'s button (the mark and name of the agent it shows: **Claude** or **Codex**), which opens and closes the [Agent window](ai-agent-link.md#ai-agents-in-studio). It is there while an agent addon (Claude Code, Codex) is on. Last, in the desktop app, the **Update** button, when there is a newer version (see [Updates](#updates)).

In the desktop app on Windows and Linux the menu bar is also the window's title bar, and **Minimize**,
**Maximize** (**Restore** while maximized) and **Close** come last.
- *Move the window* by dragging the bar anywhere but its buttons and menus. Let go at the top of the screen
  to maximize; drag a maximized window to restore it under the pointer.
- *Double-click* the bar to maximize or restore.
- *Close* asks about unsaved work, as closing the window always has. **Discard and continue** throws it away for
  good; if Studio stops responding instead, the work is recovered when it opens again.

On macOS the window keeps its own title bar.

### Installing

The Windows installer (`Cleo-Studio-Setup-<version>.exe`, from Cleo's releases on GitHub) asks:

1. **Who it is for**: only you (no administrator rights needed), or every user of the computer (installed in
   Program Files; updates then ask for administrator rights).
2. **Where it goes**: by default `AppData\Local\Programs\Cleo Studio` for you, `Program Files\Cleo Studio` for
   everyone. The folder's path can be at most 100 characters long, or Windows could not update it later.
3. **Its data folder, and shortcuts**: where Studio keeps your data, by default a `Data` folder inside the install
   folder, and whether to make a desktop and a Start Menu shortcut.

The data folder holds:

| Folder | What is in it |
|---|---|
| `Projects` | Where new projects and installed examples go, unless you choose another place when making one. |
| `User Data` | Studio's own storage: settings, the projects list, the Creator library and the caches of your projects. |

Updates keep the data folder and the shortcuts you chose. Uninstalling asks whether to delete the data folder's
`Projects` and `User Data` too; the answer is No unless you choose Yes. A project you made somewhere else is never
touched.

An install from before v1.2.1 has no data folder: Studio keeps using `%APPDATA%\cleo-desktop` and
`Documents\Cleo Projects`, updates included. Running the new installer by hand gives it one; on its first start
Studio copies its earlier settings, projects list and Creator library into it (once, and leaving the old copy where
it was). Choosing another data folder on a later install starts it empty: move the old folder's contents yourself.

### Updates

The desktop app updates itself from Cleo's releases on GitHub. A little after it starts, and every few hours
while it runs, it looks for a newer version; when there is one it downloads it in the background, and the
**Update** button appears at the right end of the menu bar.

| Update button | Means |
|---|---|
| **Download arrow**, a line filling under it | A newer version is downloading. |
| **Restart arrow** and the new version's number | It is downloaded. Click for its release notes and **Restart now**, which saves nothing for you: it keeps the unsaved edits for the new version to bring back (see [Recovering unsaved work](projects.md#recovering-unsaved-work)), waits for a save that is running and for the project's files to be written, then restarts into the new version. **Later** leaves it; quitting the app installs it too. |
| **Warning colour** | The download failed, or a check you asked for did. **Retry**, or open the release page. |

**Help ▸ Check for Updates…** looks right away, and says so when you are up to date. **Help ▸ About Cleo
Engine…** shows what changed in the version you are running. A development build does not update itself, and
neither does a Linux build that is not the AppImage. Web Studio needs none of this: it is always the
latest.

## Help and the docs

These pages are built into Studio: the hover cards, the docs window and What's This? all read them,
so what you read here is what Studio says.

Pointing at a title, a tab or a field for a moment shows its **hover card**: the name, the first sentence
of its description here, and where it sits in the docs. **F1** while a card shows opens the whole entry.

### Documentation

**Help ▸ Documentation** (F1) opens these docs in a window that floats over Studio without blocking
it, so a page can stay open beside the panel it describes.

| Part | Does |
|---|---|
| **Contents** | The sidebar: every page, grouped as the [docs index](../README.md) lists them, and the open page's sections under it. The sidebar button hides it. |
| **Search** | The box at the top of the sidebar finds page titles, sections and every documented term; ↑ / ↓ and Enter pick a result. Ctrl+F jumps to it. |
| **Back / Forward** | Step through the pages and entries you opened (Alt+← / Alt+→). |
| **Start page** | The docs index. |
| **Links** | A link to another page opens it here; a web link opens in your browser. Images show as their caption. |

Drag the header to move the window and an edge to resize it; it reopens where you left it. Esc closes it.

**F1** opens the docs for whatever the pointer is over: the hover card's entry when one shows, otherwise
the entry, section or panel page that What's This? would pick. Over nothing documented it reopens the
last page.

### What's This?

**Help ▸ What's This?** (Shift+F1) turns the pointer into a help cursor: whatever it is over is outlined
with the docs entry it would open, and a click opens that entry in the docs window.

The click only picks: it does not press the button or select the node under it. A solid outline is the
element's own entry; a dashed one is the section or panel it sits in, when it has none of its own. Esc
or a right-click leaves without opening anything.

## Document tabs

A browser-style strip. One fixed **scene tab** — unclosable, movable, titled with the open scene —
plus one tab per opened asset.

- Drag to reorder.
- `✕` closes.
- A `●` marks unsaved changes.
- Each tab carries its asset kind's icon.
- Right-click a tab for **Close**, **Close Others**, **Close All**, **Close to the Right**, **Close Saved** and, for a
  tab that edits an asset, **Reveal in Asset Explorer** (the scene tab reveals the open scene). The scene tab
  never closes. Tabs with unsaved changes are asked about once, all together. Close Saved leaves them open, and
  any new asset that was never saved too.

Opening an asset both opens a tab and switches Studio into that asset's mode. Closing it
returns you to whatever the scene tab was doing.

## Keyboard shortcuts

**Help ▸ Keyboard Shortcuts** shows the keys of what you have open: the tab or mode in front first (the scene, the
Sequencer, Landscape or Tilemap mode, a music tab), then the keys that work everywhere. Each list is the table on the
page that describes it, so the dialog and these docs always agree.

### Everywhere

| Shortcut | Does |
|---|---|
| **Ctrl/Cmd + S** | Save the active tab |
| **Ctrl/Cmd + Shift + S** | Save all |
| **Ctrl/Cmd + Z** | Undo |
| **Ctrl + Shift + Z** or **Ctrl + Y** | Redo |
| **Ctrl + Shift + P** | Command palette: find any command, action or node to add by name |
| **F1** | Open the docs for what the pointer is over (see [Documentation](#documentation)) |
| **Shift + F1** | What's This?: click any part of Studio to open its docs |
| **F8** / **F10** / **F11** / **Shift + F11** | Continue or pause, step over, step into, step out, while an application is being debugged (see [Debugging scripts](debugging.md)) |

Save is captured before anything else sees it, so it works while you are typing in the code editor.
Undo is *not*, so text fields and the code editor keep their own undo history — which is what you
want when you are editing a script.

### In a scene

The scene tree and the viewport, in Scene, Template, UI, Landscape, Tilemap and Sequencer modes.

| Shortcut | Does |
|---|---|
| **W** / **E** / **R** | Move / Rotate / Scale gizmo |
| **X** | Switch the gizmo between local and world axes (the viewport's globe and box buttons) |
| **Ctrl** / **Alt** while dragging a gizmo | Fine drag (a fraction of the pointer's speed) / snap to the steps in Options |
| **Ctrl/Cmd** as you start dragging the Move gizmo | Duplicate the selection and move the copies. That Ctrl does not slow the drag; let go of it and press it again for a fine drag |
| **Shift** while moving the camera | Fly, pan and zoom faster (Options ▸ Studio ▸ Viewport ▸ Shift speed-up) |
| **Ctrl/Cmd + click**, **Shift + click** | In the viewport: add a node to the selection or take it out, add it |
| **Ctrl/Cmd + drag** | In the viewport: box select, adding what the box takes to the selection |
| **Ctrl/Cmd + A** | Select everything at the top level of the Scene panel |
| **Esc** | In the viewport: deselect everything |
| **F** | Frame the selection in the view being edited |
| **Del** | Delete the selected nodes (in the Scene panel or the viewport) |
| **H** / **Alt + H** | In the viewport: hide the selection (show it again when all of it is hidden) / show what H hid |
| **End** | In the viewport: drop the selection onto what is below it |
| **Ctrl + 1…9** / **1…9** | In the viewport: keep the camera's view under a digit / go back to it |
| **Shift + H** | In the viewport: isolate the selection (only it is drawn) / end isolation |
| **Alt + ←** / **Alt + →** | Previous selection / next selection |
| **Ctrl + Shift + C** / **V** | Copy the selected node's transform / paste it onto the selection |
| **V** while moving | Snap the moved node's pivot onto the nearest mesh corner |
| A number while dragging | Move, turn or scale by exactly that much (metres, degrees, a factor) |
| **Tab** | In the viewport: Scene mode to Tilemap mode (a 2D scene) or Landscape mode (a 3D one), and back |
| **Ctrl/Cmd + D** | Duplicate the selected nodes (in the Scene panel or the viewport) |
| **Ctrl/Cmd + C** / **X** / **V** | Copy, cut, paste nodes (see [Context menu](scene-authoring.md#context-menu)) |
| **Ctrl/Cmd + G** | Group the selected nodes under a new node |

Every shortcut in these two tables but Save, Undo/Redo, F1, the debugger's keys and the bookmark digits can be changed in
**Options ▸ Studio ▸ Keyboard**; the tables show the defaults.

The letter shortcuts never fire while a text field, a dropdown or the code editor has the keyboard —
the letter is typed instead — nor while a mouse button is held, since **W**, **E** and **Q** also fly
the camera. A checkbox or slider does not count as typing, so the letters work right after you click one.

Tilemap mode adds its tool keys (**1** to **0**) and **X** / **Y** / **Z** to flip and turn what the brush places; see
[Tilemaps](tilemap-2d.md#tilemap-mode). Landscape mode has **Q** / **W** / **E** and its own digits; see
[Terrain](terrain.md). Both sets can be changed in Options ▸ Studio ▸ Keyboard too.

## The dockable workspace

Panels are dockview panels: drag a tab to move a panel, drop it on an edge to split, stack panels
into one group.

**Moves glide.** The drop preview slides from target to target as you drag; on the drop, the panel settles out of
the preview into its place while its neighbours slide and resize to make room. A tab dragged over a tab strip opens
a gap and glides into it, and a tab you switch to fades in. Shift+drag a tab to float it in its own window: it lifts
out of the group it left. **Options ▸ Studio ▸ Interface ▸ Animations** turns all of this off.

**Docking guides.** While a panel is on the move (a tab or a group's header dragged, or a floating window moved by its
title) drop targets appear. Four sit at the middle of the workspace's edges and dock the panel along that whole side;
a compass of five on the panel group under the pointer puts it beside that group (left, right, above, below) or in it
as a tab (the middle one). Hovering one draws the area the panel will take, and letting go on it docks it there.
Letting go anywhere else works as before: the usual drop zones still answer around the guides, and a floating window
stays where you put it. A floating window docks back this way with a plain drag of its title; no Shift needed.

**The viewport is anchored.** Its group is locked and headerless: nothing can be dropped into it, only beside it
(its compass has no middle), so you cannot accidentally bury it under something else.

**Layouts are saved per mode.** The arrangement you build in Animation mode is remembered separately
from the one in Scene mode. Play mode is never persisted, so hiding everything to play does not
disturb your layout.

**View ▸ Reset Layout** rebuilds the default arrangement of the mode the open tab is in, and forgets the one
stored for it. Every other mode keeps its own.

### The default layout

| Region | Contents |
|---|---|
| Centre | **Viewport** (locked) |
| Left rail (20%) | The *Scene Elements* or *UI Elements* palette (both in a template), with *Saves* the tab after it, above the *Scene* tree |
| Right rail (25%) | *Properties*, *Behaviors*, plus any mode-specific panels |
| Bottom strip (30%) | *Logger*, *Assets*, the *Debugger* (while an application plays in a window or a script is open), the *Mixer*, the *Sequencer* (Sequencer mode), and in animation-field mode the *Blend Space* plot |

### Sections

The inspector and most panels are made of sections that open and close from their header, and each remembers
whether it was open. **Alt+click** a header to open or close every section in the panel to match it. While you scroll
through a long open section its header stays at the top of the panel, a nested section's under its parent's, so you
can always see, and close, what you are in.

### Every panel

| Panel | What it is |
|---|---|
| **Viewport** | The 3D or 2D view, plus every overlay and full-panel editor. |
| **Scene** | The node hierarchy. Becomes **Skeleton** in a character's Skeleton part, and **Parts** while you edit a model. |
| **Scene Elements** | The Add catalog for scene nodes: a category rail beside one list, with search, Recent and Favourites. Scene, landscape and tilemap modes, and in a template. |
| **UI Elements** | The Add catalog for UI nodes, laid out as Scene Elements. UI mode, and in a template. |
| **Properties** | The selected node's inspector. When an asset tab is open it edits that asset instead, and its tab is retitled to match: *Material*, *Landscape Material*, *Tileset*, *Sprite Animation*, *Brain*, *Particle System*, *Texture*, *Sound* or *Skeleton*. In a character's Animator, Clips and Blend Space parts it is that part's own: the selected state or transition, the clip on screen, the blend space and its selected sample. |
| **Material** | Properties while a material tab is open: the material editor, on a preview sphere. |
| **Shader Graph** | A custom material's shader as nodes, between the preview and Material while a material tab with a custom material is open (a built-in shading model has none, and the panel closes). It edits the same code as the inspector's source editor, kept in step both ways. See [Shader Graph](models-and-materials.md#shader-graph). |
| **Landscape Material** | Properties while a landscape material tab is open: its ground, slots and blend rules. |
| **Tileset** | Properties while a tileset tab is open: the atlas, tile selection, auto-tiling and variants. |
| **Sprite Animation** | Properties while a sprite animation is open: the selected clip and frames, or the selected state and transition, and the parameters that drive its preview. |
| **Brain** | Properties while an AI brain tab is open: the detail behind its canvas — conditions, desirability curves, fuzzy sets, and the parameters and variables the canvas does not show. |
| **Particle System** | Properties while a particle effect is open: its emitters and their module stacks. |
| **Texture** | Properties while a texture tab is open: how the image is sampled and imported. |
| **Sound** | Properties while a sound sample is open: loudness, loop points, fades, bus and effects. |
| **Dialogue** | Properties while a dialogue is open: how its lines play, its speakers and the selected line. |
| **Music** | Properties while a piece of music is open: its clock (the tempo or meter selected in the tempo lane), event tracks, stems, the selected section and stingers. |
| **Transitions** | The rules for moving between a piece of music's sections, the tab beside Music (music tab only). See [Transitions](music.md#transitions). |
| **Surface** | Properties while a surface is open: its name and colour, and the footstep and impact sounds it makes. |
| **Skeleton** | The bone tree in place of the Scene tree in a character's Skeleton part; Properties there too, where the skeleton's preview character, sockets, poses and retargeting live. |
| **Parts** | The model's meshes and material sub-meshes in place of the Scene tree while you edit a model: pick, hide and save them as models of their own. See [Parts](models-and-materials.md#parts). |
| **Behaviors** | Script slot, and the node's values for the script's attributes. |
| **Logger** | The console. |
| **Assets** | The asset explorer. |
| **Debugger** | Stop, step and continue an application playing in a window; its call stack, variables and every breakpoint. Shown while an application plays in a window or a script is open in a tab. Desktop app. See [Debugging scripts](debugging.md). |
| **Saves** | The saves the application wrote while it played in Studio, newest first: inspect one, play from it, export, import or delete. The tab after the Add palettes, and shown where they are. See [Saves](saves.md). |
| **Mixer** | The project's buses as channel strips: inserts, sends, output, mute, solo, fader and a live meter each, Master on the right. See [Audio](audio.md#mixer). |
| **ambientCG** | ambientCG's free CC0 materials, HDRI skies and models, to drag onto the viewport or the Assets explorer. In the desktop app only. Shown while the project has the ambientCG addon on. See [ambientCG](ambientcg.md). |
| **Poly Haven** | Poly Haven's free models, materials and HDRI skies, to drag onto the viewport or the Assets explorer. Shown while the project has the Poly Haven addon on. See [Poly Haven](poly-haven.md). |
| **Prefabs** | Cleo's ready-made gameplay: a first-person or third-person player, a shooter, the kits they build on. Drag one onto the viewport to install it and place it. Shown while the project has the Cleo Prefabs addon on. See [Prefabs](prefabs.md). |
| **Sketchfab** | Sketchfab's downloadable models, each under its own license, to drag onto the viewport or the Assets explorer. Shown while the project has the Sketchfab addon on. See [Sketchfab](sketchfab.md). |
| **Sequencer** | The timeline of the sequence asset the tab edits: tracks, sections and keys, a scrubbable preview over the open scene. Sequencer mode only. See [Sequencer](sequencer.md). |
| **Agent** | The AI agents of the agent addons, at work on the project: Claude Code or Codex, in a terminal, picked at its top left. Opened by its button in the menu bar; it stays up in every mode and during Play. See [AI agents in Studio](ai-agent-link.md#ai-agents-in-studio). |
| **Overview** | A character's animation at a glance: its clips, animators and blend spaces, its setup checklist and the next thing to do (the Character Animation workspace's Overview). See [Animation](animation.md#the-overview). |
| **Clips** | Every clip the skeleton owns, to play, drag onto a graph or a plot, or open in the clip player (the Clips, Animator and Blend Space parts). |
| **Parameters** | The animator's parameters, action slots and event actions; while it is tested, the controls that drive it (Animator part). |
| **Graph** | The animator's state graph, beside the character it runs on (Animator part). |
| **Blend Space** | The blend-space plot, its transport and its axis sliders, beside the character (Blend Space part). |
| **Motion Database** | The motion database the tab edits: its clips with their tags, ranges and mirroring, how it matches, and Drive, which steers the character with the keys to watch what it picks (Motion Matching part). See [Motion matching](motion-matching.md). |
| **Timeline** | The clip's transport, scrubber, Events track and foot-lock rows. It drives the preview, so it keeps running while another tab of its group is shown. In a motion database's tab, the selected clip's transport and the stretches the search uses (see [Motion matching](motion-matching.md#timeline)). |
| **Particle Preview** | Play, pause and restart for the particle effect being edited. |
| **Tilemap Tools** | The brush's tools, how it turns what it places, and the tile palette (tilemap mode). See [Tilemap mode](tilemap-2d.md#tilemap-mode). |
| **Tilemap Layers** | The tilemap's layer stack and the painted layer's settings (tilemap mode). See [Layers](tilemap-2d.md#layers). |
| **Landscape Tools** | The brush, its tools and their settings (landscape mode). |
| **Landscape Layers** | The landscape's base and paint layer stack (landscape mode). |
| **Foot Placement** | The skeleton's foot placement: its legs, their tuning, foot locking and how a lock blends in and out (rig tab, beside Skeleton). See [Foot placement](animation.md#foot-placement). |
| **Ragdoll** | The skeleton's ragdoll — its parts, their joints, and a Test drop (rig tab, beside Skeleton). See [The Ragdoll panel](physics.md#the-ragdoll-panel-rig-editor). |
| **Reactions** | The skeleton's reaction sets — how its characters take hits, stagger, fall, protect themselves and get up — and a test bench to try them on (rig tab, beside Skeleton). See [Reactions](reactions.md). |
| **Bone Masks** | The skeleton's bone masks, which animator layers and action slots pick from (rig tab, beside Skeleton). See [Bone masks](animation.md#bone-masks). |
| **Engine** | Its Renderer, Performance and Runtime sections, docked inside it (options mode). See [Options](options.md#sections). |
| **Studio** | Its Scripts, Viewport, Keyboard and Interface sections, docked inside it (options mode). |
| **Project** | Its General, Publishing, Credits, NetSync, Data, Input, Layers, Audio, UI theme and Text sections, docked inside it (options mode). |

Which panels appear in which mode is in [Editor modes](modes.md).

## The console

Level chips filter the stream: **Logs** (log and debug), **Info**, **Warnings**, **Errors**. There
is a text filter, it sticks to the bottom as new entries arrive, and the buffer is capped.

Messages carry a category. Script output uses `'Script'`:

```ts
Logger.warn('no GameManager found', 'Script')
```

**Check the console first** when something is not working. The engine warns about the setups that
otherwise fail silently — a character with no rigid body, a locked movement axis, a missing camera
pivot, a state machine that is ping-ponging between two states.

`Logger.debug` also raises a short-lived toast in the bottom-left of the viewport, for things you
want to see without watching the console.

## Status bar

A thin bar along the bottom of Studio, in every mode and during Play. It says what is going on now and gives a
way to it. An item with nothing to say is not shown.

**Left:**

| Item | Shows | A click |
|---|---|---|
| **Errors and warnings** | How many errors and warnings the [console](#the-console) holds (its last 500 entries). Dimmed at zero, so it stays in place. | Shows the Console. |
| **Application** | *Playing*, *Simulating* or *Paused* in the viewport, with the time scale when the application's scripts slow or speed time (*Playing ×0.5*). For an application in its own window: *In window · Duskwell*, *Paused in window*, *Building the application…*, *Stopped at a breakpoint*. | At a breakpoint, shows the line. |
| **Selection** | The selected node's name, or *3 selected · Crate* (Crate is the one the inspector shows). The tooltip lists them. | — |

**Right:**

| Item | Shows | A click |
|---|---|---|
| **Agent** | The agent link, while the MCP server addon is on. See [The AI agent link](ai-agent-link.md). | Opens its card: what the link is doing, Connect, Disconnect. |
| **Claude**, **Codex** | Each agent whose session runs: *Claude* while it waits for you, *Claude working* while it works on a turn, even with the Agent window closed. | Shows that agent in the [Agent window](ai-agent-link.md#ai-agents-in-studio). |
| **Save** | *Saving…*, then *Saved* or *Save failed*; otherwise how many tabs hold unsaved changes (*2 unsaved*). | Lists the unsaved tabs: click one to go to it, or **Save all**. |
| **Tasks** | The work in the [progress window](#progress-and-notifications): one task's name and how far it is, or *3 tasks*. Red when a minimized card failed. | Brings back the minimized cards, or minimizes every card when all of them show. |
| **Notices** | A bell, with how many notices came since you last looked. | Lists the last 30 notices, newest first, and how long ago each came. **Clear** empties it. |

A publish under way shows as its card in the progress window.

## Progress and notifications

Long operations — importing, publishing, exporting, saving, refreshing thumbnails, bakes — report into a
single floating progress window as a stack of step cards (running, paused, done, failed). An import
that is waiting on you shows as **paused**, which is how you tell "stalled on a decision" from
"still working". Shorter notices appear as toasts, and stay listed under the status bar's bell after they go.

Every card has a **Minimize** button. A minimized card leaves the window and goes on working; the status bar's
**Tasks** item shows how far it is, and a click there brings it back. Finished, it goes away as it would have;
failed or cancelled, it stays, and the Tasks item turns red until you look. The work Studio does on its own
(**Compiling shaders**, **Capturing GI**, **Baking light probes**) remembers it: minimize its card once and the next
ones start minimized too, until you bring one back. Work you start (an import, a bake, a publish) opens its card
each time.

The bakes there:

- **Baking water flow**: the flow bake of a water and the waters joined to it. It keeps running when you
  select something else; cancel it from its card.
- **Capturing GI**: each GI Volume still capturing its probes, with how many are done. A volume loading its saved
  capture is not listed: it captures nothing.
- **Baking light probes**: the probe capturing its scene. A relight (a light changed, the sun moved) takes a few
  frames and is not listed. Play starts from the probes Studio captured, so it only relights them.
- **Baking nav mesh**, **Baking impostor**, **Saving GI bake**: one card each, while they run.

**Compiling shaders** lists the shaders being built in the background:
- a material, the water, a particle effect or a screen effect seen for the first time, which shows up once
  its shader is ready;
- an effect switched on in the render settings for the first time, such as bloom or depth of field, which
  appears a moment later.

Work over in under half a second shows no card.

Opening a project, or a scene in it, holds its loading screen on **Compiling shaders** until every shader
the scene can draw with is built, wherever the camera is. Only what the project uses is built:
- every material and its level-of-detail meshes, the water and the particles, including what is off
  screen or past a draw distance;
- custom materials;
- the screen materials of every camera, including the application camera that only Play looks through;
- **what the scene can spawn**: every template it does not place (a muzzle flash, an impact, a bullet hole a
  script instantiates), drawn with it in front of the camera, its particles emitting, then taken away;
- the effects that are on in the render settings, and those the project's scripts can switch on in play (a
  script that names any setting of the effect, such as `dofEnabled` or `bloomIntensity`): depth of field when
  aiming, bloom, FXAA, motion blur and the lens effects run once; reflections, indirect light, TAA, auto
  exposure and the other shadow filter, which keep buffers of their own, have their shaders built without
  running. Fog and clouds are built when the scene has them;
- at startup, the shaders every project needs first (the lighting, the sky, the grid and gizmos), in the same
  count.

An effect that is neither on nor named by a script is built the first time it is switched on, and appears a
moment later. A kind of node the scene did not have, added while you edit, is built the first time it is drawn.

The copies of what the scene can spawn run no scripts, make no physics, are never saved and never mark the
scene unsaved. A template added or edited after the scene opened is built when Play starts, under a short
**Starting the application** step. Play in window and a published application do the same before their scene starts, under
their own loading screen.

Nothing should then pop in late or stall the first time it comes into view. A cold start on Windows can
take a minute or more on this step. Its row counts the builds and shows how long the slowest one has been
running. The step gives up after five minutes and leaves anything unfinished to build as it is drawn.
While the loading screen counts the shaders, the **Compiling shaders** card stays out of the progress
window, since the step is already counting the same builds.

## Play mode

**Play** switches to the scene tab and runs a live copy of the scene. **Pause** freezes it. **Stop**
throws the copy away and returns you to the tab you pressed Play from.

While playing, all chrome panels are hidden — viewport only — and tabs, mode switching and Reset
Layout are disabled. The debug overlay menu stays available, so you can flip runtime overlays on
mid-application.

Changes made while playing are **not kept**.

### Play in window

With the Play target set to **Play in window**, Play opens the application in a window of its own, which runs
in its **own process**, apart from Studio's. A script that stops at a breakpoint, a long hang, or a
crash stays in that window, and Studio keeps working.

- The window opens at once and shows its loading screen while Studio builds the application. The build is
  the one [Publish](publishing.md) makes: every scene, the open one first, with the textures, sounds,
  clips and templates they use. Scripts are not packed into a separate file; the window compiles them
  from source, as Play in Studio does.
- **Studio stays editable.** Nothing locks, the Console stays up, and the application's log lines arrive in
  it under `Game/…` scopes. A saved script reaches the running application at once (see
  [Hot reload](../scripting/lifecycle.md#hot-reload)); other edits do not. Press **Restart** to rebuild from
  what Studio holds now. The old application keeps running until the new one is ready, then the window reloads.
- **Stop**, or closing the window, ends the application. Closing or reloading Studio closes its application window.
- In-Studio Play, Simulate and Render Movie wait until the window's application has ended.
- In the desktop app the window is created by the app itself and has no access to Studio's files.
  In a browser it is a pop-up: allow pop-ups for Studio's site, and click inside the window once
  before its sound can start.
- The Scene panel's **Application tree** button lists the running application's nodes, live, and the Properties panel
  shows and changes the one you pick in it. See [Application tree](debugging.md#application-tree). The window has no
  Performance panel.
- In the desktop app its scripts can be debugged from Studio: breakpoints, stepping and variables.
  See [Debugging scripts](debugging.md).

## See also

[Editor modes](modes.md) · [Scene authoring](scene-authoring.md) · [Assets](assets.md)
