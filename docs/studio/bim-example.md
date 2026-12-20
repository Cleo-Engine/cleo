# BIM Viewer (the IFC model example)

Six IFC models, each in a scene of its own: a duplex apartment, an office building, an institute, a medical-dental
clinic, a digital hub and a bridge. Inspect them element by element, show or hide their levels and element types, find
elements, and measure on them. Open it from the example gallery (**BIM Viewer**) and press Play.

It is edited in desktop Studio, as the project folder `examples/bim` ([examples/README.md](../../examples/README.md)).
Its own scripts are under `Assets/BIM/Scripts`; the cameras, the bar along the bottom and the Measure tool are the
[Common Controls](../prefabs/common-controls.md) prefab. Each model is an [Element Model](elements.md) imported from its
IFC file.

## Playing

| Action | Mouse | Touch screen |
|---|---|---|
| Turn the view | drag (the cursor hides while you drag) | drag |
| Zoom | scroll | pinch |
| Pan | right- or middle-drag | two-finger drag |
| Select an element | click it | tap it |
| Let the selection go | Escape, or the card's Close | the card's Close |
| Fit the model in view | the bar's Fit button, or F | the Fit button |
| Back to where the scene started | the bar's Home button, or H | the Home button |
| Measure on or off | M, or the bar's Measure button | the Measure button |
| The next measuring mode | N, or the buttons above the bar | the buttons above the bar |

**The bar at the top left** names the model, the file it came from and what it holds, and has a button for each model:
it opens that model's scene.

## Inspecting

Point at the model and the element under the pointer lights up. Click it to select it, and its card at the right shows
its name, its IFC class and its type's name, then its level, its GlobalId, its materials, classifications and systems
where the file has them, and every property set with its values and units. The card scrolls.

| Button | What it does |
|---|---|
| **Focus** | Flies the view to the element. |
| **Hide** | Hides it. |
| **Isolate** | Shows it alone; **Show the rest** brings the rest back. |
| **X-ray** | Draws the rest of the model as a see-through ghost round it; **Solid** draws it as it was. |
| **Show all** | Shows everything again. |
| **Close** | Lets the selection go. |

While Measure is on, clicks measure instead of selecting. The buttons above the bar (or N) pick what: a **distance**
between two points, a **height** (how far one point is above another: a storey, a parapet), the **angle** at a corner
from three points, or an **area** clicked round (a floor, a façade), closed with a double click or Enter, with its
perimeter. Readings are in metres, and a distance or a height has a ruler along it: marks every tenth of a metre on
a short one, every half metre or metre as it grows, numbered where there is room.

## The browser

The panel at the left:

- **Levels**: each level (a storey, or a bridge's part) with how many elements it holds. Its switch shows or hides
  everything on it, and **Only** shows that level alone; **Only** again shows every level.
- **Element types**: each IFC class, most common first, with a switch that shows or hides every element of it.
- **Find**: type part of a name, an IFC class (`IfcDoor`) or a GlobalId, and the matches are listed; a match selects
  that element and flies to it, and Enter opens the first.
- **Drawn as**: **Shaded**, **Edges** (with a line along every edge), **Flat** (one plain colour, so the shapes read)
  or **X-ray**; **Hidden elements as ghosts** keeps what is hidden as a faint film, so what is left keeps its place.
- **Show everything** puts every level, type and element back.

The browser and the inspector share what is hidden: an element shows when no level, type, Hide or Isolate hides it.

## How it is built

- **Element Inspector** (`Element Inspector.ts`) picks with `Input.mouse.pick`, names the element a hit landed on with
  `elementOfHit`, lights it with `highlight`, and reads its card from `element(i)`, `elementGroups(i)`,
  `elementProperties(i)` and `elementPropertyUnit(i, path)`. **Focus** frames the element's own box,
  `elementBounds(i)`. It sends `bim:ElementSelected` with the model and the element's index.
- **Model Browser** (`Model Browser.ts`) lists the model's levels and types (UI Lists of the **Level Row** and **Type
  Row** templates) and its search results (**Result Row**), and sets `shading` and `ghostHidden`.
- **Element Views** (`Element Views.ts`) is what both share: which levels, types and elements are hidden, and what is
  shown alone, applied with `setVisible`.
- **Model Bar** (`Model Bar.ts`) opens a model's scene with `App.loadScene`.

See [CAD and BIM models](elements.md) for the Element Model itself, and [From scripts and the
page](elements.md#from-scripts-and-the-page) for everything a script can do with one.

## The models

| Scene | File | Source |
|---|---|---|
| Duplex | `duplex.ifc` (IFC2X3) | NIBS buildingSMART alliance, Common Building Information Model Files |
| Office | `Office_A_20110811.ifc` (IFC2X3) | NIBS buildingSMART alliance, Common Building Information Model Files |
| Institute | `C20-Institute-Var-2.ifc` (IFC4) | Karlsruhe Institute of Technology, IFC examples |
| Dental Clinic | `dental_clinic.ifc` (IFC2X3) | NIBS buildingSMART alliance, Common Building Information Model Files |
| Digital Hub | `FM_ARC_DigitalHub.ifc` (IFC4) | web-ifc's public test set |
| Bridge | `ifcbridge-model01.ifc` (IFC4X2) | IFC Tools Project, IFC Bridge example model |

See [ATTRIBUTIONS.md](../../ATTRIBUTIONS.md).

## Tests

`npm test` in `examples/bim`: the checks every example is held to, every model's scene played headless, and the
viewer's tools used as clicks use them: the card and its buttons, the levels, types and search, the shading, and the
bar opening each model.
