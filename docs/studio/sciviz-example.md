# Scientific Visualization (the data viewer example)

Three kinds of measured data, each in a scene of its own: twenty heart MRI scans with the left atrium labelled, an
airborne lidar survey of a stadium, and two Gaussian splat captures. Each scene has the same tools at the top (Probe,
Measure, Label) and a panel at the right for how its data is drawn. Open it from the example gallery (**Scientific
Visualization**) and press Play.

It is edited in desktop Studio, as the project folder `examples/sciviz` ([examples/README.md](../../examples/README.md)).
Its own scripts are under `Assets/Viewer`, `Assets/Start`, `Assets/Heart`, `Assets/Point Cloud` and `Assets/Gaussian
Splats`; the cameras, the bar along the bottom and the Measure tool are the [Common Controls](../prefabs/common-controls.md)
prefab.

The heart scans are in the project: the example is a 333 MB download and about 1 GB once installed. The point cloud
and the captures are not: each scene loads its file from the address it lives at as the scene opens, and the
browser builds it, so those two scenes need a network and take a minute the first time (the browser keeps the build,
so the next visit is quick).

## Playing

| Action | Mouse | Touch screen |
|---|---|---|
| Turn the view | drag (the cursor hides while you drag) | drag |
| Zoom | scroll | pinch |
| Pan | right- or middle-drag | two-finger drag |
| Fit everything in view | the bar's Fit button, or F | the Fit button |
| Back to where the scene started | the bar's Home button, or H | the Home button |
| Measure on or off | M, or Measure at the top | Measure at the top |

**Start** has a card for each scene. Each data scene has **Back to the start** at the top left, with what the scene
shows, where its data came from, and how its loading is going.

## The tools

The strip at the top of each data scene switches the pointer between three tools. One is on at a time, and the line
under the strip says what it does.

- **Probe**, the tool a scene starts with: point at the data and a card beside the pointer says what is there. On a
  scan it is the value where the view stops (where the tissue turns half opaque, the surface, or a slice), its label,
  and where that is in millimetres from the scan's middle. On the point cloud it is the point's class, intensity, colour
  and position. On a capture it is where the pointer meets it.
- **Measure**: the buttons above the bar (or N) pick what: a distance between two points, a height, the angle at a
  point from three, or an area clicked round (a double click or Enter closes it). Lengths are in millimetres on the
  heart and metres elsewhere, with a ruler along a distance or a height in the same unit. A click after a reading starts again; Escape clears it, and a second Escape goes back to
  the probe.
- **Label**: click the data to pin a numbered label there, and name it (Enter keeps the name). The **Labels** list at
  the bottom left holds every label of the scene: **Go** flies the view to one, **Edit** names it again, **Remove**
  takes it away, and **Clear all** takes them all. A label stays where it was pinned however the view turns, the same
  size on the screen. Labels last while the scene is open.

## The scenes

### Heart MRI

One Volume Scan node, life size, showing one of twenty MRI scans of the heart (the left atrium segmentation set of
the Medical Segmentation Decathlon). Each scan carries its left atrium as a label. The panel:

- **Case**: **Prev** and **Next** step through the twenty; **Play through the twenty cases** shows them in turn, two a
  second.
- **Drawn as**: **Tissue** (see-through, by a colour map over the window of values), **Brightest** (the brightest value
  along each view, in grey) or **Surface** (where the values reach a level, lit). The colour maps are MRI, Grey, Hot
  iron and Spectrum.
- **Window**: the values that span dark to bright. **The scan's own window** uses the one its file suggested; **Centre**
  and **Width** set one of your own. **Density** is how much tissue hides what is behind it; **Surface level** is the
  value Surface draws at.
- **Slices**: axial, coronal and sagittal planes, each with where it cuts; **Show the scan itself** off leaves only them.
- **Clip**: cuts the scan away from the front, as deep as the slider says.
- **Labels**: show the left atrium, show only what is labelled, its opacity and its colour.

### Lidar Point Cloud

An empty Point Cloud node that loads a LAZ survey of Autzen Stadium (Eugene, Oregon) from the address it lives at:
10.7 million points, classed as ground, vegetation, buildings and more, read in feet and shown in metres. **Ground
removed** swaps in the same survey without its ground points. The panel colours the points by their own colour,
intensity, elevation or class; sizes them (fixed, or adaptive to how close the points are); sets how many are drawn
and how strongly eye-dome shading brings out their shape; shows or hides each class; and cuts away everything above a
height.

### Gaussian Splats

An empty Gaussian Splats node that loads a capture (a raccoon family carved in a tree stump, or a horned lizard) from
the address it lives at. A capture holds its subject among splats that reach hundreds of metres out, so as one arrives
the panel crops it to where its splats are dense, and the view frames that; **Box size** grows the crop out to the whole
capture. The panel also switches between the colours as captured and in the scene's light, how much view-dependent
colour the splats keep, their size and brightness, the faintest splat drawn, and how many are drawn.

## How it is built

- **Data from an address.** The Point Cloud and Gaussian Splats nodes each have a Data Binding under them, set to
  **Binds ▸ An asset its parent shows**, following the project's **Datasets** source (Options ▸ Project ▸ Data, a
  source fed by the page). The scene's panel picks a dataset by handing the source a record, `Data.push('Datasets', {
  id, url, name })` (`Viewer/Scripts/Datasets.ts`), and the binding's script (`Remote Content.ts`) has its parent load
  the address progressively. See [Assets from data](data.md#assets-from-data). The addresses are listed in
  `Datasets.ts`: put your own files there, or point a source at a feed of your own.
- **The tools** are templates of the project under `Assets/Viewer`: **Tool Strip** (the buttons, which send
  `viewer:Tool`), **Probe**, **Annotations** with its **Label Pin** and **Label Entry** templates, and **Scene Bar**.
  Every data scene places the same ones, with the Common Controls' Orbit Camera, Viewpoints Bar (its own Measure
  button hidden: the strip has one) and Measure Tool.
- **The panels** are a UI canvas each, with a script that writes the node's properties (`Heart Panel.ts`, `Cloud
  Panel.ts`, `Splat Panel.ts`): every control is a property a script of your own can set too.
- **Events**: the probe sends `probe:Reading` with each new reading; labels send `label:Added`, `label:Changed` and
  `label:Removed`; Measure sends `measure:Done`.

## Data and credits

- The heart scans: the Medical Segmentation Decathlon, task 2 (left atrium), King's College London, CC BY-SA 4.0. The
  scans in the project are converted from its NIfTI files, with their labels, and share its licence.
- The point cloud: Autzen Stadium lidar, PDAL sample data, CC BY 4.0, read from `s3.amazonaws.com/hobu-lidar`.
- The captures: Niantic's spz samples (`nianticlabs/spz`), MIT, read from GitHub.

See [ATTRIBUTIONS.md](../../ATTRIBUTIONS.md).

## Tests

`npm test` in `examples/sciviz`: the checks every example is held to, the start screen and the heart played headless,
every control of the heart panel used as a click uses it, the probe and labels, and the two remote scenes played
offline (their datasets asked for, their load shown in the bar).
