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
   (**Element property**, as `Pset_Pump.Tag`), writes a colour, a visibility or a highlight per element.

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

## From scripts and the page

A script reaches an element by its GlobalId or name: `findElement('2O2Fr$t4X7Zf8NOew3FLOH')`, then `setColor(i,
[1, 0, 0])`, `setVisible(i, false)`, `highlight(i)`, `isolate([...])` or `clearLooks()`; `element(i)` and
`elementProperty(i, 'Pset_WallCommon.FireRating')` read it. A raycast hit on the model's batches names its element
with `elementOfHit(hit.node, hit.triangle)`.

A page that embeds the application gets the element in its picks (`hit.element`), and `player.elements.find`, `.properties`,
`.color`, `.setVisible`, `.highlight`, `.isolate` and `.clear` ([Embedding](../scripting/embedding.md)).

## What is kept, and what is not

- Each element's triangles, with the colour the file gives it (a transparent colour makes a glass batch).
- Its GlobalId, name, type, storey, and its property and quantity sets (single values: text, numbers, on/off).
- Not kept: textures, the file's materials beyond their colour, openings' relations, and geometry an element draws as
  lines or points only.
