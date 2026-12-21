# CAD and BIM models

A building or a plant from a BIM tool comes into Studio from its **IFC** file as one **Element Model**: a model of
thousands of parts ("elements": walls, slabs, doors, pipes, pumps) that stays light because its parts are drawn
together in a few batches, and stays useful because each part keeps who it is. An element has its **GlobalId** (its id
in the file), its name, its type (`IfcWall`, `IfcPump`), its storey and its property sets, and can be coloured,
hidden or highlighted on its own: what a digital twin shows a reading, an alarm or a work order on.

It is the **CAD & BIM models** feature (Project ▸ Features ▸ Data).

1. **Import the .ifc file** (or an `.ifczip`, the file compressed as BIM tools export it): drop it on the Assets panel, or Import. Studio reads it in the background, merges nearby
   parts into batches (each part keeping its own colour), and makes a model of it in the folder you are in. A file
   over 300 MB is read with coarser curves, and Studio warns first; a file over 1 GB is better converted on a server
   (`applications/studio/tools/elementConvert.ts`) and shown from its element file. Cancel on the import's progress
   stops the read. Studio reads with web-ifc; when web-ifc cannot read a file, or makes no geometry for a fifth of its
   elements, it reads it again with IFClite and keeps the better, and the import report says which read it and why
   (IFClite does not read systems or type names yet). A published application reads IFC with web-ifc alone.
2. **Place the model** in the scene like any other.
3. **Bind it to data**: a [Data Binding](data.md#data-binding) under it, **Writes to** ▸ Matching nodes, **Match in** ▸
   Elements of a model, matching each record's key to an element's GlobalId (**Element id**), type, type name, material,
   classification, system (an element in two is matched by either) or a property
   (**Element property**, as `Pset_Pump.Tag`), writes a colour, a visibility, a highlight or a ghost per element, or a
   live value each element then holds as a property (**Property** `properties.Work.Status`).

The model is moved to the origin when it is read, so a site kilometres from its file's zero stays precise; the card
says where its origin was, and where the file says it stands on a map when it does. Lengths are in metres, Y up.

## Models from separate files

A building often comes as several IFC files: its architecture, its structure, its services. Each is read to its own
origin, so they line up again by where their files put them:

- **Placed into a scene that already has an Element Model**, a model goes where it stands relative to the first one
  placed, not where it was dropped (the log says which way it was placed).
- **Align with** on the card places it relative to the Element Model you choose, after you have moved either.

Two files that each carry a map conversion (IFC4's `IfcMapConversion`) naming the same map line up by the map: each
file's zero on the map, and how far its axes are turned from grid north. Otherwise they line up by the project
coordinates the files share, which is right for files exported from one project. A map conversion's scale is kept but
not applied (the report says so): both sides are taken in metres. A script does the same with
`model.alignTo(otherModel)`.

## Element Model

The card shows what the model holds and lets you look into it while you work. What you set here is for looking: it is
not saved, and Play starts with every element as imported.

| Section | What it does |
|---|---|
| **Import report** | How many elements the file held and how many are drawn, then what was not kept or could not be read, warnings first: lines the reader could not parse, elements whose geometry failed, elements with no geometry of their own, property kinds not kept. Each kind is counted once, with a few examples; click one that is an element to find it. Kept with the model, and in an element file. |
| **Levels** | Each level, with a switch to show or hide everything on it, and how many elements it holds. A level is a building's storey, or an IFC4X3 facility's part (a bridge's deck, a road's carriageway); a facility with no parts is its own level. With several buildings or facilities, each level is named after its own (`Tower B › Level 1`). |
| **Types** | Each element type, most common first, with a switch to show or hide every element of it. |
| **Systems** | When the file has them: each system (a distribution system, a circuit, a zone), most common first, with a switch to show or hide everything in it. |
| **Materials** | When the file has them: each material, most common first, with a switch to show or hide everything made of it. |
| **Classifications** | When the file has them: each classification (`Uniclass 2015:Pr_65_53_60`), most common first, with a switch to show or hide everything classified so. |
| **Find** | Search by name, type or GlobalId. Click an element to highlight it and see its properties. |
| **Properties** | The found element's GlobalId, type, type name, storey and property sets, numbers with their units. |
| **Check against IDS** | Choose an IDS file (buildingSMART's Information Delivery Specification: what a project requires of its model) to check the model against. Each specification passes, fails (with a few of the failing elements and why) or is **not checked**: an IDS asks some things an Element Model does not keep (a predefined type, attributes other than Name and GlobalId, `partOf`), and those are never counted as passed. **Show** colours what fails red and what passes green. |
| **Colour by** | A property (`Pset_SpaceCommon.NetFloorArea`) to colour every element by, from blue (lowest) to red (highest). **Clear looks** puts every element back as imported. |

## Look

How the model is drawn, and what a hidden element becomes. Unlike the card's sections above, these are the node's own
settings: they are saved, and Play starts with them.

| Setting | What it does |
|---|---|
| **Shading** | **Flat with edges** (a new Element Model's): every element in one plain colour, with a thin line along every edge of every element (its outline, and the folds between its faces), so the shapes and how they meet read plainly. **Shaded**: each element in its own material; a model saved without a shading of its own, by an earlier version, keeps Shaded. **Flat**: the plain colour alone. In both plain looks an element coloured by data or a script keeps its colour. **X-ray**: every element as a ghost, except those coloured or highlighted, which stay solid: what stands out is what the data points at. |
| **Edge colour** | With Flat with edges: the lines' colour. |
| **Flat colour** | With Flat or Flat with edges: the one colour. |
| **Ghost hidden elements** | A hidden element is drawn as a ghost instead of not at all, so what is left keeps its place in the building. |
| **Ghost colour** | A ghost's colour; its edges are a darker shade of it. |
| **Ghost opacity** | How much of what is behind a ghost it hides: 0.12 by default, a faint film. |
| **Material per type** | With Shaded: under each of the **Types**, the material its elements are drawn with instead of the file's colours (concrete slabs, plastered walls, wooden doors). Pick a library material, or **+ New material**; the type gets an instance of it of its own (`Concrete · Model IfcSlab`), which ✎ edits, so changing it changes no other model. It must be a PBR material. As an Element Model has no texture coordinates, a material that maps by them is projected onto each face in metres instead (**Box**), and it is drawn from both sides, with no cutout. A see-through material draws a type's see-through parts (a window's panes) and an opaque one the rest, so a window can take a frame material and keep its glass. A colour from data or a script still wins; Flat, Flat with edges and X-ray draw no materials. ✕ gives the type the file's colours back. |

**Ghosts** — a ghosted element is drawn as a faint see-through film with a thin outline of its shape: its edges where
it stands against what is behind it, steps in depth, and folds between its faces, never the triangles it is made of.
The outlines are found in the image rather than drawn as lines, so they stay one pixel wide on any screen. A ghost
behind a solid element is hidden by it, casts no shadow, and is never picked: a click goes through to what is behind
it. Two elements that meet flush in one plane show no line between them.

## Models from live data

The model itself can come from data, so the application shows the building's current revision, the plant a work order
is about, or the floor a sensor reports from, without it being imported into the project. **Add ▸ Data ▸ Element Model
(Data Binding)** makes an Element Model with no model of its own and a Data Binding in asset mode under it
([Assets from data](data.md#assets-from-data)): the record's field names what it shows.

- **An element file** (`.cleoelements`): **Export element file…** on an Element Model's card saves one, and
  `applications/studio/tools/elementConvert.ts` makes one from an IFC file on a server, without Studio. It is read part
  by part: the element table first, then each batch on its own, largest first, then the property sets. With the
  binding's script asking for `reveal: 'progressive'`, each batch shows as it arrives; by default the model showing
  stays until the new one is read whole.
- **An IFC file** (`.ifc`, or `.ifczip`): read whole and parsed in the background. A published application downloads the IFC reader
  (about 6 MB) only when it first reads one.
- **A template** of the project holding an Element Model.
- **An Element Model of the project** (an imported IFC file), by its name or id: one scene can show any of a project's
  models, each read only when a record first names it. A published application ships every Element Model of the
  project when one of its scenes binds an Element Model's content, each apart from the scenes, so none is downloaded
  before a record asks for it.

A new model keeps what the data did to the old one: colours, hidden, highlighted and ghosted elements, and live values,
carried over by GlobalId, so a binding colouring elements goes on with the new revision. What a binding shows is never
saved: the node saves its own model (or none), and shows it again when the binding goes.

## At scale

An Element Model draws each batch in one draw, whatever its elements look like: every vertex carries its element's look
(colour, hidden, ghost, highlight), so colouring one element rewrites that element's vertices and nothing else, and a
heat map over a hundred thousand elements still draws a batch at a time. Batches are made by place, about a quarter of a
million vertices each, so the camera leaves out the parts of a building it does not see. A Data Binding matching
elements writes only those whose readings arrived. The numbers, and how they were measured, are in
[Element Models at scale](../design/element-models-at-scale.md).

## From scripts and the page

A script reaches an element by its GlobalId or name: `findElement('2O2Fr$t4X7Zf8NOew3FLOH')`, then `setColor(i,
[1, 0, 0])`, `setVisible(i, false)`, `highlight(i)`, `setGhosted(i)`, `isolate([...])` or `clearLooks()`; `shading`,
`ghostHidden`, `ghostColor` and `ghostOpacity` set the look, and `setTypeMaterial('IfcSlab', concrete)` draws a type
with a material while Shaded (`null` gives it its colours back, `typeMaterial(type)` reads it); `element(i)` and
`elementProperty(i, 'Pset_WallCommon.FireRating')` read it (`elementPropertyUnit(i, path)` its unit, `element(i).typeName` its type's name, `elementGroups(i)` its materials,
classifications and systems). `setElementProperty(i, 'Work.Status', 'open')` gives it a
live value (never saved), read like its own properties; `clearLiveProperties()` takes them all away. A raycast hit on the model's batches names its element
with `elementOfHit(hit.node, hit.triangle)`. `elementVersion` moves when the model shows other elements (another file, a
binding's), and `propertiesVersion` when the same elements' property sets arrive after them (an element file's, read
after its geometry): a script that keeps a selection keeps it then, and reads the sets again.

A page that embeds the application gets the element in its picks (`hit.element`), and `player.elements.find`, `.properties`,
`.color`, `.setVisible`, `.highlight`, `.ghost`, `.isolate` and `.clear` ([Embedding](../scripting/embedding.md)).

## What is kept, and what is not

- Each element's triangles, with the colour the file gives it (a transparent colour makes a glass batch), drawn from
  both sides: many files face both sides of a ceiling or a covering the same way, and a slab is seen from above and
  below. A triangle wound against its normals (what a mirrored placement leaves) is turned round as the model is read,
  so it lights from the side it faces.
- Elements with no geometry of their own (an assembly whose parts are drawn, a sensor, a space without a body) and
  elements whose geometry the reader could not make: in the table, found, matched and coloured like any other, never
  drawn. Openings are not elements.
- Its GlobalId, name, type, its type's name (`Basic Wall:Exterior 300`), storey, and its property and quantity sets,
  each distinct set saved once however many elements have it (most elements share their type's and a standard's):
  - its type's sets first (where BIM tools put the manufacturer, the model and most shared values), then its own,
    which win property by property; two sets of one name are merged;
  - single values (text, numbers, on/off; an unknown logical reads `UNKNOWN`), enumerations and lists (one value as
    itself, several joined with `, `), a bounded value as `Name.Upper`, `Name.Lower` and `Name.SetPoint`, a complex
    property's parts as `Name.Part`, and every quantity;
  - each value's unit, where the file names one (`mm`, `m²`, `kW·m⁻²·K⁻¹`): values stay in the file's units (a length in
    a millimetre model is in millimetres), only the geometry is in metres.
- Its materials (however the file nests them: layers, profiles, constituents), its classifications as `System:Code`,
  each its type's when it has none of its own, and the systems it belongs to.
- A GlobalId held twice, or not written as IFC writes them, is reported; finding or binding by it reaches the first.
- Not kept: textures, the file's materials beyond their colour, openings' relations, geometry an element draws as
  lines or points only, table and reference properties, and predefined property sets (door linings, window panels).
- Colours are kept to 8 bits a channel; an element file keeps positions to 1/65535 of its batch's box (under a
  millimetre for a batch 60 m across).
