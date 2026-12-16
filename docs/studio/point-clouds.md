# Point clouds

A scanned site, a building's survey or a lidar sweep comes into Studio as a **point cloud**: millions of measured
points, each with its position and, when the scanner gave them, a colour, an intensity and a class (ground, building,
vegetation). A **Point Cloud** node draws one in the scene, unlit, as it was measured, together with your models.

A cloud is never in memory whole. Studio builds it into an **octree** at import: the whole site thinned out at the top,
more detail in each smaller box below. The node reads only the boxes its view needs, nearest and largest on screen
first, up to its **Point budget**, and lets go of the ones it has not drawn for a while. A published application reads
them from its game.bin the same way, a box at a time, while the scene runs.

It is the **Point clouds** feature (Project ▸ Features ▸ Data).

1. **Import the file**: drop a `.ply`, `.las` or `.laz` file on the Assets panel, or Import. The import modal
   checks it with you (below), then Studio builds it in the background into a point cloud asset (`.pointcloud`) in
   the folder you are in. A `.ply` with faces is a mesh, and [imports as a model](models-and-materials.md#importing-a-model).
2. **Drag the asset into the scene**, or add a Point Cloud from the Add palette (Data) and pick its asset.

Lengths are in metres, Y up. The cloud is moved to the origin at import, so a site kilometres from its file's zero stays
precise; the asset keeps where its origin was, shown at the bottom of the node's card.

## The review modal

Before anything is built, the import modal shows what the file holds. Each file is reviewed on its own; **The same
for the other files** imports the rest the same way.

| Section | What it does |
|---|---|
| **Preview** | The file seen from the **Top**, the **Front** and the **Side**, coloured as it will be. A wrong up axis shows here: the front lies on its side or stands on its head. |
| **Import as** | For a PLY file holding Gaussian splats: import its splats ([Gaussian splats](splats.md)), or only their centres, as a point cloud. |
| **Contents** | What each point carries besides its position: **Colour**, **Intensity**, **Classification**, and how many points of each class there are. |
| **Orientation** | Which of the file's axes is up: **Z up** (survey and lidar files: LAS and LAZ always), **Y up**, or **Y down**. |
| **Units** | What the file's numbers are in: metres, centimetres, millimetres, feet or US survey feet. The size it comes to, in metres, is shown beside it. A LAS file that names its units starts with them. |
| **Position** | **Centre on the origin**: the middle of the cloud goes to the origin, and where it was is kept on the asset. Off, the file's coordinates are kept as they are, which loses precision far from zero. |
| **Points kept** | **Every point**, or at most so many million, picked evenly across the cloud. The size the asset will take is shown. |
| **Name** | The asset's name. |
| **Checks** | What is worth knowing before you go on: no colour (it is drawn by height), units the file does not name, coordinates far from zero, a point count that differs from what the file says, a very large cloud. |

## The Point Cloud card

What a Point Cloud node shows, and how it draws it.

**Point Cloud** — the node's card: where its points come from, then its look, its detail and its crop.

**Source** — the points the node shows: a point cloud asset of the project, or a file it reads from a URL while the
application runs ([Point clouds from a URL](#point-clouds-from-a-url)).

| Setting | What it does |
|---|---|
| **Source** | **Asset**: a point cloud asset of the project, packed into the application when it is published. **URL**: a file read from a server while the application runs. |
| **Asset** | The point cloud asset it shows. The line under it says how many points the asset holds, how many are drawn now and how many have been read. |
| **URL** | The address of the file it reads: a Cleo-built point cloud file (**Export scan file**), or a scan file (`.ply`, `.las`, `.laz`, or a splat file's centres). Typing is committed on Enter or on leaving the field. |
| **Sign-in** | **None**: the request carries nothing. **The page's cookies**: it carries the page's cookies for that server, for a file only signed-in people may read. |
| **Up axis** | For a scan file: which way is up in it. **The file's own** is the one its format implies (Z for LAS and LAZ), as the import offers first; **Y up**, **Z up** or **Y down** otherwise. |
| **Centre on the origin** | For a scan file: move its centre to the node's origin (on by default, as at import). Off, it keeps the file's own coordinates. |
| **Show while streaming** | Off (the default): nothing is drawn until every node the view needs is read and uploaded, then the cloud appears at once. On: what has arrived is drawn from the start, coarse first, and a scan file shows a thinned preview while it downloads. |

**Look** — how the points are coloured, sized and shaded.

| Setting | What it does |
|---|---|
| **Colour by** | **Scan colour** (the colour each point was scanned with), **Intensity** (how strongly it returned the scanner's light), **Height**, or **Class**. |
| **Height range from bounds** | Height colours run from the cloud's lowest point to its highest. Off, from **Height from (m)** to **Height to (m)**. |
| **Height from (m)** | Where the height colours start, in the cloud's own metres. |
| **Height to (m)** | Where they end. |
| **Brightness** | A multiplier on every colour. |
| **Shape** | **Round** or **Square** points. |
| **Size** | **Adaptive**: each point as large as the points drawn around it are far apart on screen, so surfaces close up as finer ones arrive; **Fixed**: a set number of pixels. |
| **Point size (px)** | A fixed point's size. |
| **Size scale** | An adaptive point's size, as a multiple of that distance. Raise it where a thin scan leaves gaps. |
| **Smallest (px)** | The smallest an adaptive point is drawn. |
| **Largest (px)** | The largest. |
| **Eye-dome lighting** | How dark the edges of shapes get: shading from depth alone, so a cloud's shapes read with no light in the scene. 0 turns it off. |
| **Eye-dome radius (px)** | How far around each point it looks. |
| **Point budget** | The most points drawn at once. More is more detail and more work for the graphics card. |
| **Detail** | How fine to go: above 1, more points come in while they are already close on screen; below 1, fewer. |
| **Crop** | Draw only what is inside a box. Switched on, the box starts round the whole cloud, with handles on its six faces in the viewport: drag one to move that face. **Fit to the cloud**, under the crop rows, puts it round the whole cloud again. |
| **Crop from** | The box's lower corner, in the cloud's own metres. |
| **Crop to** | Its upper corner. |
| **Gradient** | The colours of the Height and Intensity modes, low to high. |
| **Classes** | Each class the cloud's points carry, with its colour in the Class mode and an eye to hide every point of it. |

Eye-dome lighting needs the deferred renderer: in the forward one, points are drawn without it.

## Point clouds from a URL

A Point Cloud node can read its points from a file on a server while the application runs, instead of from the
application's own files.

1. **Export the cloud**: right-click its asset in the Assets panel ▸ **Export scan file**. It saves the asset's own
   file (`.cgpts`).
2. **Put the file on a server** the application's page may read: the same rules as for
   [splats from a URL](splats.md#splats-from-a-url).
3. **Set the node's Source to URL**, and type the file's address in **URL**.

A URL may also name a scan file as it came from the scanner (`.ply`, `.las`, `.laz`): the application downloads it
and builds its octree itself, in a worker, and keeps the build in the browser's cache. With **Show while streaming** on,
a thinned preview of the points read so far appears while a `.ply` or `.las` downloads (a `.laz` is compressed, so it
shows only its progress), and the built cloud replaces it at the end.

The node reads the octree's header first, then only the nodes its view needs, a range of the file at a time. With
**Show while streaming** off (the default), the cloud appears once every node its first view needs is read and
uploaded; from then on, finer nodes come in as the camera moves. A publish packs nothing for a node set to a URL.
The node fires the same content events as a Gaussian Splats node: `ContentProgress`, `ContentLoaded` and
`ContentFailed`, on the `content` channel.

## Picking and scripts

A click on a cloud in the viewport selects its node; a raycast in a script or a pick from a page that embeds the
application hits the nearest point drawn. `node.pointInfo(hit.instance)` tells what that point is: its position in the world, its
colour, its intensity and its class.

`PointCloudNode` has every setting of the card as a property (`colorMode`, `pointBudget`, `edlStrength`,
`hiddenClasses`, …), and `drawnPoints`, `loadedPoints` and `pendingNodes` say how its streaming is going.

## What is kept, and what is not

- Each point's position, to a 65535th of its octree box, and its colour, intensity and class.
- The coordinate reference system the file names, kept on the asset as it was written, for placing the cloud on a map
  later.
- Not kept: normals, return numbers, GPS time and any other field.

Point clouds cast no shadows and are not seen by light probes or GI volumes.
