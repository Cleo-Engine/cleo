# CAD and BIM models

A building or a plant from a BIM tool comes into Studio from its **IFC** file as one **Element Model**: a model of
thousands of parts ("elements": walls, slabs, doors, pipes, pumps) that stays light because its parts are drawn
together in a few batches, and stays useful because each part keeps who it is. An element has its **GlobalId** (its id
in the file), its name, its type (`IfcWall`, `IfcPump`), its storey and its property sets, and can be coloured,
hidden or highlighted on its own: what a digital twin shows a reading, an alarm or a work order on.

It is the **CAD & BIM models** feature (Project ▸ Features ▸ Data).

1. **Import the .ifc file**: drop it on the Assets panel, or Import. Studio reads it in the background, merges parts of
   one colour into batches, and makes a model of it in the folder you are in.
2. **Place the model** in the scene like any other.
3. **Bind it to data**: a [Data Binding](data.md#data-binding) under it, **Writes to** ▸ Matching nodes, **Match in** ▸
   Elements of a model, matching each record's key to an element's GlobalId (**Element id**), type or a property
   (**Element property**, as `Pset_Pump.Tag`), writes a colour, a visibility, a highlight or a ghost per element.

The model is moved to the origin when it is read, so a site kilometres from its file's zero stays precise; the card
says where its origin was. Lengths are in metres, Y up.

## Element Model

The card shows what the model holds and lets you look into it while you work. What you set here is for looking: it is
not saved, and Play starts with every element as imported.

| Section | What it does |
|---|---|
| **Storeys** | Each storey, with a switch to show or hide everything on it, and how many elements it holds. |
| **Types** | Each element type, most common first, with a switch to show or hide every element of it. |
| **Find** | Search by name, type or GlobalId. Click an element to highlight it and see its properties. |
| **Properties** | The found element's GlobalId, type, storey and property sets. |
| **Colour by** | A property (`Pset_SpaceCommon.NetFloorArea`) to colour every element by, from blue (lowest) to red (highest). **Clear looks** puts every element back as imported. |

## Look

How the model is drawn, and what a hidden element becomes. Unlike the card's sections above, these are the node's own
settings: they are saved, and Play starts with them.

| Setting | What it does |
|---|---|
| **Shading** | **Shaded** (the default): each element in its own material. **Shaded with edges**: the same, with a thin line along every edge of every element (its outline, and the folds between its faces). **Flat**: every element in one plain colour, so the shapes read without the file's colours; an element coloured by data or a script keeps its colour. **X-ray**: every element as a ghost, except those coloured or highlighted, which stay solid: what stands out is what the data points at. |
| **Edge colour** | With Shaded with edges: the lines' colour. |
| **Flat colour** | With Flat: the one colour. |
| **Ghost hidden elements** | A hidden element is drawn as a ghost instead of not at all, so what is left keeps its place in the building. |
| **Ghost colour** | A ghost's colour; its edges are a darker shade of it. |
| **Ghost opacity** | How much of what is behind a ghost it hides: 0.12 by default, a faint film. |

**Ghosts** — a ghosted element is drawn as a faint see-through film with a thin outline of its shape: its edges where
it stands against what is behind it, steps in depth, and folds between its faces, never the triangles it is made of.
The outlines are found in the image rather than drawn as lines, so they stay one pixel wide on any screen. A ghost
behind a solid element is hidden by it, casts no shadow, and is never picked: a click goes through to what is behind
it. Two elements that meet flush in one plane show no line between them.

## From scripts and the page

A script reaches an element by its GlobalId or name: `findElement('2O2Fr$t4X7Zf8NOew3FLOH')`, then `setColor(i,
[1, 0, 0])`, `setVisible(i, false)`, `highlight(i)`, `setGhosted(i)`, `isolate([...])` or `clearLooks()`; `shading`,
`ghostHidden`, `ghostColor` and `ghostOpacity` set the look; `element(i)` and
`elementProperty(i, 'Pset_WallCommon.FireRating')` read it. A raycast hit on the model's batches names its element
with `elementOfHit(hit.node, hit.triangle)`.

A page that embeds the application gets the element in its picks (`hit.element`), and `player.elements.find`, `.properties`,
`.color`, `.setVisible`, `.highlight`, `.ghost`, `.isolate` and `.clear` ([Embedding](../scripting/embedding.md)).

## What is kept, and what is not

- Each element's triangles, with the colour the file gives it (a transparent colour makes a glass batch).
- Its GlobalId, name, type, storey, and its property and quantity sets (single values: text, numbers, on/off).
- Not kept: textures, the file's materials beyond their colour, openings' relations, and geometry an element draws as
  lines or points only.
