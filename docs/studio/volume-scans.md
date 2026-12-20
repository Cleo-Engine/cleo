# Volume scans

A **volume scan** is a 3D grid of values: a CT or an MRI scan, an industrial CT of a part, any field sampled on a
grid. A **Volume Scan** node shows one where it sits in the scene, life size, together with your models: see-through
tissue, the brightest value along each view, or the surface where the values reach a level, with three slice planes
and a clip box. A scan can carry **labels**: its voxels marked as the structures they belong to (organs, vessels,
parts), each shown or hidden, in a colour of its own.

It is the **Volume scans** feature (Project ▸ Features ▸ Data).

Volume scans are for showing and explaining: teaching, planning, presenting a case. Studio is not a medical device, and
nothing it draws is meant for diagnosis.

1. **Import the scan**: drop its files or its folder on the Assets panel, or Import. Studio reads:
   - **NIfTI** (`.nii`, `.nii.gz`);
   - **NRRD** (`.nrrd`, or a `.nhdr` header with the file its voxels are in);
   - **DICOM**: a folder of a series' slices (with or without the `.dcm` extension), uncompressed or compressed
     (RLE, lossless JPEG, JPEG-LS, JPEG 2000, and 8-bit JPEG). A folder holding several series imports each.
2. **Its labels come with it**, from the same drop:
   - a label file on the same grid, its name or folder saying label, seg or mask (`labelsTr/case_01.nii.gz` goes with
     `imagesTr/case_01.nii.gz`), named by a `dataset.json` beside it when there is one;
   - a segmentation saved as NRRD, with its segments' names and colours;
   - a folder named `segmentations` or `masks` holding one file per structure (0 and 1): merged into one set of labels,
     each named after its file.
3. The import modal checks each scan with you (below), then Studio builds it into a volume scan asset (`.volumescan`)
   in the folder you are in.
4. **Drag the asset into the scene**, or add a Volume Scan node from the Add palette (Data) and pick its asset.

The scan appears slab by slab as it loads. A published application reads it from its data (game.bin's packs) the same way.

A label file dropped on its own has no scan to go with, so it is imported as a scan of its own. Labels for a scan
that is already imported go in from its asset instead.

## Labels for a scan already imported

Right-click a volume scan asset in the Assets panel and choose **Add Labels…** (**Replace Labels…** when it has
some), then pick the files:

- a label file (NIfTI or NRRD), with the `dataset.json` that names its labels when there is one;
- a segmentation saved as NRRD, with its segments' names and colours;
- several masks, one structure a file (0 and 1): merged into one set of labels, each named after its file.

The labels must be on the scan's grid: the same voxels in the same place, as the file the scan was imported from.
When the scan was made smaller at its import (**Size**), its labels are made smaller the same way. Labels on another
grid are refused, and the message says both grids. The new labels take the place of any the scan had. The scan's
values are not imported again, and every Volume Scan node showing it reloads with the new labels.

## Patient privacy

Studio reads only what a scan needs from its files: the images, their geometry (size, spacing, position, orientation),
how to scale their values, and the windows they suggest. A DICOM file's patient, study and institution details are
stepped over without being read, so they are never in the asset, the project or a published application. Some images
carry text burned into their pixels; the review says so when a file declares it. Head scans show a face: use scans
with the face removed when you share them.

## The review modal

The same window as a [point cloud's](point-clouds.md#the-review-modal), one scan at a time.

| Section | What it does |
|---|---|
| **Preview** | The brightest value along each view: from the **Front**, the **Side** and the **Top**. |
| **Labels** | The labels found with the scan, and where from. **Keep its labels** imports them with it. |
| **Precision** | **16-bit** keeps the values to within a few units (a CT's Hounsfield units in steps of 2 at most); **8-bit** keeps 256 levels over the scan's range, in half the memory. |
| **Size** | **Auto** keeps the scan as read when this device's 3D textures hold it and it takes at most 512 MB of graphics memory, else makes it smaller until it does; **As read**, **Half**, **A third**, **A quarter** merge that many voxels into one along each axis. The line under it says the voxels kept and the memory they take. |
| **Name** | The asset's name. |
| **Checks** | Slices unevenly spaced or repeated, a tilted gantry (the scan is shown slanted, as it was taken), text burned into the images, a scan too large for this device. |

## The Volume Scan card

What a Volume Scan node shows, and how it draws it.

**Volume Scan** — the node's card: the scan it shows, then its look, its surface, its labels, its slices and its clip
box. **Presets ▾** gives a look in one click: CT bone, soft tissue, lungs, vessels and skin, a bone surface, MRI, and
the brightest value for a whole scan or a CT angiography. A preset never changes which scan, its clip box, its slices or
its labels.

Above the rows:

- **Asset**: the volume scan it shows. The line under it says its voxels, their spacing, what made the scan, its labels
  and its size, and how much has loaded.
- **Animate**: show a sequence of scans in turn instead (a beating heart, a breathing chest, a series over time).
  Switched on, it starts from the scan it shows.
- **Scans, in order**: the scans it animates through. Pick each one, move it earlier or later, or take it out. **Add a
  scan** adds one; **All, by name** lists every scan of the project in name order (`beat_1`, `beat_2`, ... `beat_10`).
- **Under the pointer**: the scan's value under the mouse in the viewport, in its unit, and the label there.
- **Window**: a window to read the scan by (the scan's own, or for a CT the usual ones: brain, lung, bone...), over the
  scan's histogram with the window shaded on it.
- **Transfer function** (Tissue): the colour and the opacity of each value, from the window's low end (left) to its
  high end (right). Opacity is per millimetre: how much of what is behind one millimetre of that tissue hides. Its
  editor offers curves to start from: **Bone**, **Soft tissue**, **Lungs**, **Vessels**, **Skin** and **MRI** (the
  presets' own), and **Greyscale**, **Hot iron** and **Spectrum**, colour maps that read any scan. A curve changes
  only the transfer function: the window and the rest of the look stay as they are.
- **Labels**: each label's colour and an eye to show or hide it; **Show all** and **Hide all**.

**Sequence** — an animated scan.

| Setting | What it does |
|---|---|
| **Scans a second** | How many scans it shows each second of scene time: it pauses with the application, and follows its time scale. |
| **Loop** | Start again after the last scan. Off: it stays on the last. |

Each scan shows whole: the one showing stays until the next has been read, then the next replaces it in one frame, so a
slow read holds a scan longer rather than showing half of one. Only the next scan is read ahead, so a sequence takes the
memory of two scans whatever its length. Scans are not blended. A scan that cannot be read is left out, with a warning
in the console. A Data Binding can give a Volume Scan its scans while the application runs ([Live data](data.md)).

**Look** — how the scan is drawn.

| Setting | What it does |
|---|---|
| **Draw as** | **Tissue**: see-through, each value coloured and as opaque as the transfer function says. **Brightest**: the brightest value along each view ray, in grey over the window (bright is solid, dark is see-through). **Surface**: where the values first reach the surface level, solid and lit. |
| **Colours** | **Exact**: drawn after the tone mapping, so a window's greys and the transfer function's colours are exactly as set; opaque models in front still hide it, but fog, bloom and see-through objects in front do not change it. **In the scene's light**: lit by the scene's sun and sky like a model, through its exposure, fog and tone mapping. |
| **Show the scan** | Off: only the slice planes are drawn. |
| **Window from the scan** | Use the window the scan's file suggests (or, with none, one fitted to its values; a soft-tissue window for a CT). |
| **Window centre** | The value the window centres on, in the scan's unit. |
| **Window width** | How wide the window is: values from centre less half the width (black) to centre plus half (white). |
| **Density** | A multiplier on how much each millimetre hides (Tissue). |
| **Brightness** | A multiplier on the colours. |
| **Shading** | Light the scan by the shape of its values (Tissue and Surface): Exact colours by a light at the camera, the scene's light otherwise. |
| **Quality** | Samples along each ray: above 1 finer and slower, below 1 coarser and faster. |

**Surface** — the surface Surface draws.

| Setting | What it does |
|---|---|
| **Level from the scan** | Use the scan's own surface level (300 HU, bone, for a CT). |
| **Surface level** | The value the surface is drawn at, in the scan's unit. |
| **Surface colour** | Its colour where no label colours it. |

**Labels** — a scan with labels.

| Setting | What it does |
|---|---|
| **Show labels** | Hidden labels cut their voxels away, and shown ones take their colours. Off: the labels change nothing. |
| **Label colour** | How strongly labelled voxels take their label's colour. Up to the middle the colour only tints what the transfer function shows; past it the structures turn solid too, and at 1 each is a solid region of its colour, whatever the transfer function says of its values. |
| **Show unlabelled** | Show the voxels no label marks: off shows the labelled structures alone. |

**Slices** — planes through the scan that show its values in grey (tinted by their labels) where they cut.

| Setting | What it does |
|---|---|
| **Sagittal** | A plane from the patient's front to their back, left to right across the scan. |
| **Sagittal at** | Where it cuts, across the scan. |
| **Coronal** | A plane from side to side, front to back across the scan. |
| **Coronal at** | Where it cuts. |
| **Axial** | A plane across the body, head to foot across the scan. |
| **Axial at** | Where it cuts. |
| **Slice opacity** | How much of what is behind a plane it hides: 1 is solid. |

**Clip box** — draw only part of the scan.

| Setting | What it does |
|---|---|
| **Clip** | Draw only what is inside a box. Switched on, the box starts round the whole scan, with handles on its six faces in the viewport: drag one to move that face. The node is then as large as what the box leaves: framing it frames that. |
| **Clip from** | The box's lower corner, in the scan's own metres. |
| **Clip to** | Its upper corner. |

**Fit to the scan**, under the clip rows, puts the box round the whole scan again.

## Where a scan sits

A scan is life size, its middle at the node's origin. The patient's head is up (+Y), their face toward +Z and their left
toward +X, so a front view shows them as a radiologist reads them: their left on the viewer's right.

## Memory

A scan takes two bytes a voxel on the graphics card at 16-bit, one at 8-bit, and one more for its labels: a 512 × 512 ×
400 CT takes 200 MB, 300 MB with labels. A device's 3D textures hold 2048 voxels a side on most computers; the review
makes a scan smaller when it would not fit.

## Picking and scripts

A raycast hits what the node draws: the first place the see-through tissue becomes half opaque, the brightest value, the
surface, or a slice plane. It reads a copy of the scan at most 256 voxels a side, so on a larger scan it is as precise
as that copy. `VolumeScanNode.sampleAt(point)` gives the value, its unit and the label at a world point;
`labelViews()` the scan's labels as the node shows them; `resolvedWindow()` the window in force. Every setting of the
card is a property.

An embedding page's picks on a volume scan carry `volumePoint`: the value, its unit and the label where the pick hit.

Volume scans cast no shadows, and are not seen by light probes or GI volumes.
