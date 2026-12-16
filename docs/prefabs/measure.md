# Measure

Measure a distance in the view: turn the tool on, click a surface, then another, and a line joins them with its
length. Drag **Measure Tool** into a scene from the **Tools** category of the [Prefabs](../studio/prefabs.md) tab.
It builds on the [Viewer Core](viewer-core.md) kit; a [viewpoints bar](viewpoints.md) gives it a button.

```
Measure Tool        script Measure Tool
├── Start, End      the two ends: small spheres, unlit
├── Line            a thin cylinder between them
└── Label           Canvas (world) at the middle
    └── Length
```

## Using it

| Input | Does |
|---|---|
| **View Measure** (M), the bar's Measure | Turns the tool on and off. While it is on, clicks measure rather than select. |
| A click, a tap | The first end; then the second, and the line shows the length. A third click starts again. |
| Escape | Clears the measurement; a second Escape turns the tool off. |

Between the two clicks the line follows the pointer, so you see the length before you click. An end lands on what is
drawn (a model, a sprite, a scan) or on a collider (terrain too), whichever is nearer. The ends and the line keep their
size on screen however far they are.

## Attributes

| Attribute | What it does |
|---|---|
| **Unit** | `m`, `cm`, `mm` or `ft`. |
| **Decimals** | Decimal places shown. |
| **Screen size** | The ends' and the line's size on screen, as a share of their distance to the camera. |

A script hears each measurement with `@onEvent('measure:Done')`: the length in metres, and both ends.
