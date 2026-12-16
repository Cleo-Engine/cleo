# Gaussian splats

A place or an object captured from photographs comes into Studio as **Gaussian splats**: millions of small, soft,
see-through blobs of colour that together look like the photographs from any angle, with the light, the reflections
and the fine detail they had. A **Gaussian Splats** node draws a capture in the scene, together with your models.

Each splat's colour changes with the direction it is seen from (its **spherical harmonics**). Studio keeps every one the
file has, up to the third degree, and works the colours out again on the graphics card whenever the view moves. The
splats are drawn farthest first, sorted on the graphics card every frame the camera moves (in a background thread on
WebGL 2), and hidden behind what is solid.

A capture is built into **detail levels** at import, like a point cloud's octree: its own splats in small regions, and
above them the same regions with their splats merged, coarser at each level, down to the whole capture in a few
thousand. The node draws each region at the level its view needs, finest where the camera is close, up to its
**Splat budget**, and reads only those levels: a city-sized capture draws and loads as much as one room's view of it.

It is the **Gaussian splats** feature (Project ▸ Features ▸ Data).

A splat PLY can store each splat's opacity as a logit (`opacity`) or as it is (`opacity_linear`); Studio reads either.
A capture made to be drawn antialiased (its PLY says `SplatRenderMode: mip`) is drawn that way, so its small splats
fade as they shrink on screen instead of shimmering.

1. **Import the capture**: drop a `.ply`, `.splat` or `.spz` file on the Assets panel, or Import. The import modal
   checks it with you (below), then Studio builds it into a splat asset (`.splats`) in the folder you are in.
2. **Drag the asset into the scene**, or add a Gaussian Splats node from the Add palette (Data) and pick its asset.

Its coarsest level is read first, and finer ones replace it as they arrive. A published application reads them from its
game.bin the same way, a region at a time, while the scene runs.

## The review modal

The same window as a [point cloud's](point-clouds.md#the-review-modal).

| Section | What it does |
|---|---|
| **Preview** | The splats' centres from the **Top**, the **Front** and the **Side**, in their colours. |
| **Import as** | For a PLY file: its splats, or only their centres, as a point cloud. |
| **Orientation** | Which of the file's axes is up: **Z up**, **Y up**, or **Y down** (where most captures from photographs start). |
| **Units** | What the file's numbers are in. |
| **Position** | **Centre on the origin**: the middle of the capture goes to the origin. |
| **Splats kept** | **Least opacity**: splats fainter than this are left out. |
| **Name** | The asset's name. |
| **Checks** | The memory the capture needs on the graphics card, splats larger than a tenth of the whole capture (often stray ones a capture leaves at its edges), coordinates far from zero. |

Building the detail levels takes about as long again as reading the file.

## The Gaussian Splats card

What a Gaussian Splats node shows, and how it draws it.

**Gaussian Splats** — the node's card: where its capture comes from, then its look, its detail and its crop.

**Source** — the capture the node shows: a splat asset of the project, or a file it reads from a URL while the
application runs ([Splats from a URL](#splats-from-a-url)).

| Setting | What it does |
|---|---|
| **Source** | **Asset**: a splat asset of the project, packed into the application when it is published. **URL**: a file read from a server while the application runs. |
| **Asset** | The splat asset it shows. The line under it says how many splats it holds, how many the view draws, and how many are read. |
| **URL** | The address of the file it reads: a Cleo-built splat file (**Export scan file**), or a capture file (`.ply`, `.splat`, `.spz`). Typing is committed on Enter or on leaving the field. |
| **Sign-in** | **None**: the request carries nothing. **The page's cookies**: it carries the page's cookies for that server, for a file only signed-in people may read. |
| **Up axis** | For a capture file: which way is up in it. **The file's own** is the one its format implies, as the import offers first; **Y up**, **Z up** or **Y down** otherwise. |
| **Centre on the origin** | For a capture file: move its centre to the node's origin (on by default, as at import). Off, it keeps the file's own coordinates. |
| **Show while streaming** | Off (the default): nothing is drawn until every splat the view needs is read, then the capture appears at once. On: what has arrived is drawn from the start, coarse levels first, and a capture file shows a thinned preview while it downloads. |

**Look** — how bright, how large and how faithful to the view the splats are drawn.

| Setting | What it does |
|---|---|
| **Brightness** | A multiplier on every colour. |
| **Splat scale** | A multiplier on every splat's size: below 1, the capture looks sharper and gappier. |
| **View-dependent colour** | The highest harmonic degree drawn, 0 to 3 (the asset's own at most): 0 is one colour per splat whatever the angle, and the cheapest. |
| **Least opacity** | Splats fainter than this are not drawn. |

**Detail** — how many splats are drawn, and where.

| Setting | What it does |
|---|---|
| **Splat budget** | The most splats drawn at once. Past it, the regions farthest away stay at a coarser level. The graphics card holds half as much again, so turning round finds most of it still there. |
| **Detail** | How soon finer levels come in: above 1, while a coarser level's merged splats are already small on screen; below 1, later. |

**Crop** — draw only part of the capture.

| Setting | What it does |
|---|---|
| **Crop** | Draw only what is inside a box. Switched on, the box starts round the whole capture, with handles on its six faces in the viewport: drag one to move that face. |
| **Crop from** | The box's lower corner, in the capture's own metres. |
| **Crop to** | Its upper corner. |

**Fit to the capture**, under the crop rows, puts the box round the whole capture again.

## Splats from a URL

A Gaussian Splats node can read its capture from a file on a server while the application runs, instead of from the
application's own files: the application stays small, and the file on the server can change without publishing again.

1. **Export the capture**: right-click its asset in the Assets panel ▸ **Export scan file**. It saves the asset's own
   file (`.cgspl`), the one Studio built when the capture was imported.
2. **Put the file on a server** the application's page may read (below).
3. **Set the node's Source to URL**, and type the file's address in **URL**.

The node reads the file's header first, then only the detail levels its view needs, a range of the file at a time, as
it reads them from the application's own files. A server that does not answer range requests sends the whole file,
which is read into memory first; the card shows the download.

**Show while streaming** — whether the capture is drawn as it arrives. Off (the default), the node draws nothing
until every splat its first view needs is read and ready to draw: the capture then appears at once, complete. After
that, finer levels still come in as the camera moves, since a large capture is never read whole. On, the node draws
what has arrived from the start, coarse levels first. This holds for an asset's capture as well as a URL's.

**The server** — it must let the application's page read the file: it answers with an `Access-Control-Allow-Origin`
header naming the page's origin, and exposes `Content-Range` (`Access-Control-Expose-Headers: Content-Range`) so the
file can be read by range. With **Sign-in** on **The page's cookies**, it must also send
`Access-Control-Allow-Credentials: true`, and name the origin rather than `*`. When the request cannot be made, the
card and the Logger say so.

A publish packs nothing for a node set to a URL: the application reads the address when it runs.

**Capture files** — a URL may also name a capture file as it came from the capture (`.ply`, `.splat`, `.spz`). The
application downloads it whole and builds its detail levels itself, in a worker, as the import does: the card shows the
download, then the build. With **Show while streaming** on, a thinned preview of the splats drawn so far appears while a
`.ply` or `.splat` downloads (an `.spz` is compressed as a whole, so it shows only its progress), and the built
capture replaces it at the end. Building a large capture takes a while and memory, so a Cleo-built file is the better
choice for an application that ships; the build is kept in the browser's cache, so loading the page again reads it from
there while the file on the server is unchanged.

**Content events** — fired at the node on the `content` channel, so a script on it or above it hears them, as does
`Events.on('content:ContentLoaded', …)`. Each carries `node`, `from` (the address, or the asset's id) and `progress`
(0 to 1).

| Event | When |
|---|---|
| **ContentProgress** | As the download and the first view's levels arrive, every twentieth of the way. |
| **ContentLoaded** | Once, when the content is first complete for a view. |
| **ContentFailed** | When the file cannot be read; `message` says why. |

## Memory

A splat takes about 44 bytes on the graphics card, and 48 more with all three harmonic degrees. A node keeps room for half
as much again as its **Splat budget**, or for the whole capture if that is less: at the default two million, about 280 MB
with every harmonic. A device whose textures cannot hold that much keeps as many as they can (the log says how many):
at most about 2.8 million splats with all three harmonic degrees.

## Picking and scripts

A raycast hits the nearest drawn splat centre a ray passes; `instance` is the detail level's region times 2^20 plus the
splat's number in it. `SplatNode` has every setting of the card as a property; `splatCount` is the capture's own splats,
`drawnSplats` what the view draws and `loadedSplats` what is read.

Splats are unlit (their colour is the light they were captured in), cast no shadows, and are not seen by light probes
or GI volumes.
