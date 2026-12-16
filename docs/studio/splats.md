# Gaussian splats

A place or an object captured from photographs comes into Studio as **Gaussian splats**: millions of small, soft,
see-through blobs of colour that together look like the photographs from any angle, with the light, the reflections
and the fine detail they had. A **Gaussian Splats** node draws a capture in the scene, together with your models.

Each splat's colour changes with the direction it is seen from (its **spherical harmonics**). Studio keeps every one the
file has, up to the third degree, and works the colours out again on the graphics card whenever the view moves. The
splats are drawn farthest first, sorted in a background thread as the camera moves, and hidden behind what is solid.

It is the **Gaussian splats** feature (Project ▸ Features ▸ Data).

1. **Import the capture**: drop a `.ply`, `.splat` or `.spz` file on the Assets panel, or Import. The import modal
   checks it with you (below), then Studio builds it into a splat asset (`.splats`) in the folder you are in.
2. **Drag the asset into the scene**, or add a Gaussian Splats node from the Add palette (Data) and pick its asset.

A capture's parts are read one after the other when its node first shows it, and each part appears as it arrives.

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

## The Gaussian Splats card

What a Gaussian Splats node shows, and how it draws it.

**Gaussian Splats** — the node's card: the capture it shows, then its look and its crop.

**Look** — how bright, how large and how faithful to the view the splats are drawn.

| Setting | What it does |
|---|---|
| **Asset** | The splat asset it shows. The line under it says how many splats it holds and, while it reads, how many have arrived. |
| **Brightness** | A multiplier on every colour. |
| **Splat scale** | A multiplier on every splat's size: below 1, the capture looks sharper and gappier. |
| **View-dependent colour** | The highest harmonic degree drawn, 0 to 3 (the asset's own at most): 0 is one colour per splat whatever the angle, and the cheapest. |
| **Least opacity** | Splats fainter than this are not drawn. |
| **Crop** | Draw only what is inside a box. |
| **Crop from** | The box's lower corner, in the capture's own metres. |
| **Crop to** | Its upper corner. |

## Memory

A splat takes about 36 bytes on the graphics card, and 48 more with all three harmonic degrees: two million splats come to
about 170 MB. A device whose textures cannot hold every splat draws as many as they can (the log says how many).

## Picking and scripts

A raycast hits the nearest splat centre a ray passes; `instance` is the splat's number. `SplatNode` has every setting of
the card as a property, and `splatCount` and `loadedSplats` say how far its reading has come.

Splats are unlit (their colour is the light they were captured in), cast no shadows, and are not seen by light probes
or GI volumes.
