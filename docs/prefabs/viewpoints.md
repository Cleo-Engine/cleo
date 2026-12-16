# Viewpoints

Saved views, and the bar that flies the view to them. Place a **Viewpoint** where a view should be, as you would place
a camera (its frustum shows what it frames), and the **Viewpoints Bar** gives it a button. Drag both from the **Tools**
category of the [Prefabs](../studio/prefabs.md) tab: the bar once, viewpoints as many as you want. It builds on the
[Viewer Core](viewer-core.md) kit, which holds the Viewpoint template.

```
Viewpoints Bar      Canvas (screen), script Viewpoints Bar
├── Hint            names the button under the pointer
├── Bar
│   ├── Home, Fit
│   ├── Views       a button for each Viewpoint (list of Viewpoint Button)
│   ├── Cameras     a button for each viewer camera (list of Camera Button)
│   └── Projection, Measure, Fullscreen
└── Icons           hidden: the pictures the buttons show

Viewpoint           Camera (never looked through), script Viewpoint
```

## The bar

| Button | Does |
|---|---|
| **Home** | Flies the view back to where it started. |
| **Fit** | Fits everything drawn in the view. |
| A viewpoint | Flies the view there, in its **Seconds**. |
| A camera | Looks through that viewer camera: an [Orbit](orbit-camera.md), a [Fly](fly-camera.md) or a [Map](map-camera.md) camera, or a [Walkthrough](walkthrough.md)'s visitor. Shown with two or more. |
| **Projection** | Perspective or orthographic. An orthographic view keeps its size where the camera turns about. |
| **Measure** | Turns the [Measure](measure.md) tool on and off. Shown when the scene has one. |
| **Fullscreen** | Fills the screen with the application, and back (`App.setFullscreen`). |

Each button names itself above the bar while the pointer is on it. Every word it shows is an attribute (**Words**), so
it can be put in another language.

## A Viewpoint

| Attribute | What it does |
|---|---|
| **Label** | The name its button shows. Empty: the node's name. |
| **Order** | Its place in the bar, lowest first. Equal ones keep the scene's order. |
| **Seconds** | How long the flight there takes. |
| **Focus distance** | How far ahead of it lies the point the camera turns about once there. |

A script flies there too: `viewpoint.go()`, or `ViewerEvents.flyTo(eye, target, seconds)` for any view.

## Making it yours

- **Other pictures:** give the images under **Icons** other textures; every button showing one follows.
- **Fewer buttons:** **Show viewpoints**, **Show cameras**, **Show projection** and **Show fullscreen** on the bar.
- **Another look:** the bar, its buttons and the two button templates are UI nodes of the project's
  [UI theme](../studio/ui.md): restyle them in UI mode.
