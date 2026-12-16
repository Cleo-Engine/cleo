# Prefabs

A prefab is ready-made gameplay: a template, or a few templates, packed with everything they need. That covers the
scripts they run and every script those import, the models, clips, materials and sounds they use, and the input
actions they read. Drag one into a scene and it works, so you can press Play at once. Then you make it your own: the
files are in your project, and you edit them like anything you made.

The **Cleo Prefabs** addon brings Cleo's own prefabs into Studio as an [asset source](asset-sources.md) of prefabs.
Its **Prefabs** dock tab is the place to find them. The addon is a Studio addon, on for every new project. An older
project turns it on in Project ▸ Addons.

A typical first hour:

1. Build a level: floors, walls and ramps with colliders (see [Physics](physics.md)).
2. Open the **Prefabs** tab and drag **First Person** onto the floor.
3. Press **Play**. You walk the level in first person, look around, jump and crouch.
4. Add to it: an [interactable](../prefabs/first-person.md#interacting) door or note, or a weapon from the shooter
   prefabs.

## The Prefabs tab

The tab is the asset-source browser (see [The browser](asset-sources.md#the-browser)), with prefabs as its cards.

- **Category** — Players, Cameras, Tools, Logic, AI, UI, Effects, and Kits (what other prefabs build on).
- **Order** — Featured (Cleo's own order), by name, or newest first.
- A card with a tick is in the project. A card with a download arrow is in the project at an older version: dropping it
  updates the project's copy (see [Updating](#updating)).

Clicking a card opens its details: its picture, who made it, its license, its version and size, and the sections below.
The book button opens its docs page, which shows its node tree, its controls and how to extend it.

### Contents

The templates the prefab offers, each a row you can drag onto the viewport by itself. The first row is what a drop of
the card places. The others are **companions**: templates that go with it, which a drop of the card does not place.
A game manager that respawns the player is one, a target to shoot is another. Each says why it is there, and the
prefab's docs page says when to drag it in.

A row's icon says what dropping it does:

| Placement | What a drop does |
|---|---|
| **Player** | Places a [Start Point](../scripting/characters-and-controllers.md#spawning-the-player) where it is dropped, naming the prefab's player template. When the scene starts, the player is made there. If the scene has a Start Point already, Studio asks before pointing that spawn at the new player instead, because a scene starts with one player. |
| **Copy** | Places a copy of the template where it is dropped, as dragging a template from the Assets explorer does. |
| **Autoload** | Adds the template to the application's autoloads (Options ▸ Project ▸ Published application): the application makes it once when it starts and keeps it in every scene. |

A player is placed only in a scene tab. Dropped in a template tab, its files are added but nothing is placed.

### Kits

**Builds on** names the kits the prefab needs. A kit is a prefab of shared pieces, such as the Interactable base
class or the Health script. The shooter prefabs share the Shooter Core kit, for example, so a project with both a
first-person and a third-person shooter has one copy of the weapons. The kits come with the prefab, and a kit the
project already has is not downloaded again.

### Controls

The input actions the prefab reads, with the keys and buttons it ships with. See [Input actions](#input-actions) for
what installing does to your input map.

### Credits

**Contains N scripts** lists the prefab's scripts by name and length. Scripts are code, and they run when the application
does. A prefab from any source but Cleo's own lists them again and asks before it installs.

**Art by** names the artists whose models, clips or sounds the prefab carries, and under which licenses. A published
application credits them in its CREDITS.txt like any downloaded asset (see [Credits](publishing.md#credits)).

## What installing does

Dropping a prefab, or its **Add to the project** button, installs it: Studio downloads it and the kits it needs, then
adds their assets to the project. Nothing reloads, and the scene you are editing stays as it is.

- **The files go in `/Prefabs/<name>/`** in the Assets explorer: `/Prefabs/First Person`, `/Prefabs/Gameplay Core`.
  They are the project's own files. You may edit, rename, move or delete them like anything you made. If
  `/Prefabs/<name>` already holds files that are not this prefab's, it goes in `/Prefabs/<name> (2)` instead, and its
  scripts' imports follow it.
- **A template whose name the project already uses** is renamed `<Name> (<Prefab>)`. Scripts find templates by name
  (a `TemplateName` field, `scene.instantiate`), so the prefab's own fields are renamed with it.
- **An asset whose id the project already uses** gets an id of its own. A second install of the same prefab adds
  nothing: Studio sees it is there.
- **Features** the prefab's nodes need are turned back on if the project had turned them off (Project ▸ Features).
- **Installing is not a step of Undo**, any more than a download is. Placing the prefab is: Ctrl+Z takes the Player
  Spawn (or the copy) out again and leaves the files. To take the files out, delete `/Prefabs/<name>` in the Assets
  explorer.

### Input actions

Each action the prefab reads that your input map lacks is added to it, with the prefab's bindings. An action your map
already has is left exactly as you bound it: the prefab uses your keys. If two actions now share a key, the Logger
says so, and you can rebind one in Options ▸ Project ▸ Input.

### Updating

Every asset a prefab installs remembers which prefab and which version it came from. When a newer version is out, its
card shows a download arrow. Dropping it updates the project:

- an asset you have not edited is replaced by the new version's;
- an asset you edited is **kept as you left it**. A notice names it, so you can compare it with the new version.
  Clips you linked to a prefab's skeleton are no edit of it: the skeleton is updated and keeps them;
- assets the new version adds are added; none is ever removed.

The easiest edits to keep through updates are the ones that do not touch the prefab's own files. Make a **variant** of
its template, or a script that **extends** its script, in a folder of your own. Each prefab's docs page shows how.

## Prefabs and the agent

An AI agent working through the [agent link](ai-agent-link.md#asset-sources) starts a game mode from a prefab when one
fits: it searches the Prefabs source (it sees what each prefab places, its controls, the kits it brings and its docs
page, and which ones the project has), installs the one it picks with its kits, and places it as a drop of its card
does. Placing is one step of Undo. The agent never points the scene's Start Point at a new player unless you asked
for that; a prefab not made by Cleo still asks you before it installs, because its scripts are code.

## Prefab files

A prefab travels as one `.cleoprefab` file: a ZIP holding the prefab's assets at the paths they install at, in the same
layout as an exported project. Beside them are `prefab.json`, which names the prefab, its version, its templates and
how each is placed, the kits it builds on, the input actions it reads and the art it credits; its docs page as
`README.md`; and its picture as `thumbnail.png`. Studio checks every file a pack holds before it reads it, and checks
the download of a Cleo prefab against the checksum its catalogue lists.

## Viewers

The **Cameras** and **Tools** prefabs make an application for looking at something rather than playing it: a product
shown from every side, a building walked through, a site seen from above. A camera moves the view; tools work in it;
they share the [Viewer Core](../prefabs/viewer-core.md) kit, so any of them goes with any other. What each kind of
viewer usually puts together:

| Viewer | Camera | Tools |
|---|---|---|
| A product, a configurator | [Orbit Camera](../prefabs/orbit-camera.md), turning by itself when left alone, panning off | [Hotspots](../prefabs/hotspots.md), [Viewpoints](../prefabs/viewpoints.md) for its best views |
| A building, a machine, a model to inspect | [Orbit Camera](../prefabs/orbit-camera.md), with a [Walkthrough](../prefabs/walkthrough.md) to go inside | [Inspector](../prefabs/inspector.md), [Measure](../prefabs/measure.md), [Viewpoints](../prefabs/viewpoints.md) |
| An interior to walk through | [Walkthrough](../prefabs/walkthrough.md), with an [Orbit Camera](../prefabs/orbit-camera.md) for an overview | [Viewpoints](../prefabs/viewpoints.md) as a tour, [Hotspots](../prefabs/hotspots.md) |
| A site, a plan, a city | [Map Camera](../prefabs/map-camera.md) | [Inspector](../prefabs/inspector.md), [Viewpoints](../prefabs/viewpoints.md) |
| A large scan or level | [Fly Camera](../prefabs/fly-camera.md) | [Measure](../prefabs/measure.md), [Viewpoints](../prefabs/viewpoints.md) |

Drop one camera, then the tools; with two cameras or more, the viewpoints bar switches between them. Every camera fits
what the scene draws when it starts, goes home, flies to a viewpoint, and answers the same touch gestures: one finger
turns, a pinch zooms, two fingers slide.

## Network

The tab reads Cleo's prefab catalogue: in the desktop app through its own connection to Cleo's releases, on the web
through Cleo's examples server. A prefab is downloaded once per computer and kept, so a second project installs it
without the network.

A Studio run from the engine's own repository (its dev server) lists that checkout's prefab folders instead, packed as
the server starts: see `prefabs/README.md` there.

## See also

- [First Person](../prefabs/first-person.md), [First Person Shooter](../prefabs/first-person-shooter.md),
  [Third Person](../prefabs/third-person.md), [Third Person Shooter](../prefabs/third-person-shooter.md),
  [Third Person Fine Motion](../prefabs/third-person-fine-motion.md)
- [Orbit Camera](../prefabs/orbit-camera.md), [Fly Camera](../prefabs/fly-camera.md), [Map Camera](../prefabs/map-camera.md),
  [Walkthrough](../prefabs/walkthrough.md)
- [Inspector](../prefabs/inspector.md), [Viewpoints](../prefabs/viewpoints.md), [Hotspots](../prefabs/hotspots.md),
  [Measure](../prefabs/measure.md)
- The kits: [Gameplay Core](../prefabs/gameplay-core.md), [Shooter Core](../prefabs/shooter-core.md),
  [Viewer Core](../prefabs/viewer-core.md)
- [Asset sources](asset-sources.md), [Addons](addons.md), [Templates](scene-authoring.md)
