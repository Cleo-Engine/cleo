# Hotspots

Numbered pins on the points that matter: the features of a product, the rooms of a building, the parts of a machine.
A pin floats over its point and hides behind what is in front of it; a click opens its card and flies the view to look
at it, and **Previous** and **Next** step through them all as a tour. Drag **Hotspot Card** into a scene once, and a
**Hotspot** onto each point, from the **Tools** category of the [Prefabs](../studio/prefabs.md) tab. It builds on the
[Viewer Core](viewer-core.md) kit.

```
Hotspot             script Hotspot
└── Marker          Canvas (world): billboarded, hidden behind what is in front
    └── Pin         a round button
        └── Number

Hotspot Card        Canvas (screen), script Hotspot Tour
└── Card
    ├── Title, Text, Count
    └── Previous, Next, Close
```

## A hotspot

| Attribute | What it does |
|---|---|
| **Title**, **Text** | What its card says. |
| **Order** | Its place in the tour, and the number on its pin. 0: numbered by the scene's order. |
| **View** | The view it opens with: a [Viewpoint](viewpoints.md#a-viewpoint) in the scene. |
| **View distance** | How close the view comes when the hotspot has no Viewpoint of its own. |
| **Seconds** | How long the flight to it takes. |

Give a hotspot a **View** to choose the view it opens with: place a Viewpoint where that view should be, and pick it.
Without one, the view turns to the hotspot from where it is, coming within **View distance**.

## The card

| Input | Does |
|---|---|
| **Next**, **Previous**, the arrow keys (**Hotspot Next**, **Hotspot Previous**) | The next hotspot, or the one before, round the ends. |
| **Close**, Escape | Puts the card away. |

| Attribute | What it does |
|---|---|
| **Fly to hotspot** | Fly the view to each hotspot as it opens. |
| **Count words** | How the count reads: `{n} of {total}`. |

A script opens a hotspot with `hotspot.open()`, and hears one open with `@onEvent('hotspot:Open')`.
