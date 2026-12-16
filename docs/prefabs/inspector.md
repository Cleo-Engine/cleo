# Inspector

Point at something in the view to see what it is: it is outlined, and after a moment a tooltip names it. Click it, or
tap it, to select it: the outline holds and a card shows its name, its type, where it sits and its public
variables, with buttons to frame it, hide it, show it alone, and show everything again. Drag it into a scene from the
**Tools** category of the [Prefabs](../studio/prefabs.md) tab. It builds on the [Viewer Core](viewer-core.md) kit,
and works with any camera (a viewer camera frames the selection with **Focus**).

```
Inspector           Canvas (screen), script Inspector
├── Tooltip         the name, beside the pointer
│   └── Tooltip Text
└── Card            the selection, top right
    ├── Title, Kind, Details
    └── Focus, Hide, Isolate, Show All, Close
```

## Using it

| Input | Does |
|---|---|
| Pointing | Outlines what a click would select; the tooltip names it after **Hover delay**. |
| A click, a tap | Selects it. A click on nothing, or Escape, lets it go. |
| **Focus** | Fits the selection in the view. |
| **Hide** | Hides it. **Show All** brings back everything hidden. |
| **Isolate** | Hides everything else drawn; pressed again (**Show all**), shows it again. |

A click selects the whole object a surface belongs to: the nearest [template copy](../studio/scene-authoring.md#templates) round it
(a chair, a pump), or the surface's own node when it is in none. While the view is looked through a
[Walkthrough](walkthrough.md), a click on the floor walks rather than selects. While the [Measure](measure.md) tool is
on, clicks measure.

## Attributes

| Attribute | What it does |
|---|---|
| **Hover delay** | Seconds the pointer rests before the tooltip names what it is on. |
| **Show tooltip**, **Outline hover** | The tooltip, and the thin outline round what the pointer is on. |
| **Select whole** | Off: a click selects the surface's own node, not its template copy. |
| **Only group** | Only nodes in this group (or under one in it) can be picked. Empty: anything drawn. |
| **Skip group** | Nodes in this group (or under one) are never picked: a floor, a sky dome. `not inspectable` by default. |
| **Outline color** | The outline's colour. |
| **Show variables**, **Max variables** | The node's public [variables](../scripting/node-api.md) on the card, and how many. |

## In your application

The Inspector sends `inspector:Selected` with the node selected (or null), so your scripts can react: show a panel of
their own, read a live value, open a document.

```ts
// @/Plant/Scripts/Pump Panel
import { Node, UITextNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/** A panel of its own for the pump selected: its live pressure. */
export default class PumpPanelNode extends Node {
  @attribute readout: UITextNode = null
  private pump: Node | null = null

  @onEvent('inspector:Selected') selected(node: Node | null) {
    this.pump = node && node.isInGroup('pumps') ? node : null
  }

  onUpdate() {
    if (this.readout) this.readout.text = this.pump ? `${this.pump.getVariable('pressure') ?? '?'} bar` : ''
  }
}
```

The outline is the scene's own (`scene.setHighlight`, see [Rendering](../scripting/rendering.md#outlining-nodes)): a
script of yours can outline nodes the same way.
