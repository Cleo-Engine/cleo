# Lines, trails and 2D shapes

Three nodes that draw without a model: a **Line** through points you place, a **Trail** left behind by whatever carries
it, and a **Shape 2D**, a flat shape for 2D scenes. They are the **Lines, trails and shapes** feature
(Project ▸ Features ▸ Effects).

## Line

A cable, a border, a path on a map, a graph. **Primitive Geometries ▸ Line** in the 3D view, **2D ▸ Line** in the 2D one.

Its points have handles in the viewport while it is selected:

- **Drag** a point to move it. In 3D it moves over the ground at its height; hold **Shift** to move it up and down.
- **Drag a +** to add a point: halfway along each part, and past each end.
- **Right-click** a point, or select it and press **Delete**, to remove it. A line keeps two.
- **Alt** snaps, **Ctrl** drags finely, **Escape** puts the drag back.

| Setting | Meaning |
|---|---|
| **Width** | How wide it is. The node's scale does not change it. |
| **Width in** | **World units**: thinner the farther it is. **Pixels**: as wide on the screen at any distance. |
| **Smooth** | A curve through its points, not straight parts. |
| **Closed** | Joins its last point to its first. |
| **Corners** | **Round**, **Sharp** (cut where a corner is very tight) or **Cut**. |
| **Ends** | **Flat** at the last point, **Square** (half a width past it) or **Round**. |
| **Facing** | **Camera**: always seen full on. **Flat**: lies in the node's XY plane, as paint on a floor does. |
| **Dash** | The length of a dash along the line, in world units; 0 draws it whole. |
| **Gap** | The length between dashes. |
| **Dash offset** | How far the dashes are moved along. A script that raises it makes them march. |

### Look

A Line and a Trail share these.

| Setting | Meaning |
|---|---|
| **Colour** | Its colour, over its gradient and texture. |
| **Opacity** | How see-through it is. |
| **Brightness** | Over 1 it glows, with Bloom on. |
| **Blending** | **Alpha** covers what is behind, **Additive** adds light to it. |
| **Soft edges** | How far in from its sides it fades. |
| **Texture** | A picture along it. |
| **Texture fit** | **Stretch** it over the whole length, or **Tile** it. |
| **Tile length** | The length one tile covers. |
| **Texture scroll** | Tiles, or lengths, a second it slides along. |
| **Sorting order** | Which is over which, higher on top: as a sprite's in a 2D scene. |
| **Draw on top** | Shows through what is in front of it. 3D scenes only. |
| **Width curve** | The width along it, as a part of Width. |
| **Gradient** | The colour and opacity along it. |

Lines and trails take no light and cast no shadow.

## Trail

A ribbon left in space by whatever moves it. **Effects ▸ Trail**, in the 2D view and the 3D one. Put it under the node
that moves: a ship's engine, a sword, an arrow.

**Presets**, at the top of its card, sets how it looks and how long it lasts; every setting can be changed after.

| Preset | What it looks like |
|---|---|
| **Plain** | A white ribbon that fades out. |
| **Engine** | A blue glow that narrows as it fades. |
| **Rocket** | A white-hot core that cools through orange. |
| **Smoke** | Grey, widening as it thins out. |
| **Contrail** | A long, thin, white line high in the sky. |
| **Light Wall** | A band of light between the blade's two points, that ends sharply. |
| **Blade** | The sheet of light behind a sword's edge. |
| **Dash** | A short streak behind a character. |
| **Projectile** | A thin, bright line behind a shot. |
| **Speed Streak** | Thin and pale, gone at once. |
| **Ghost** | Wide and faint, slow to fade. |
| **Comet** | A bright head and a long blue tail. |
| **Silk Ribbon** | A solid band of cloth. |
| **Rainbow** | Every colour along its length. |

A preset leaves alone what belongs to your scene: whether it is emitting, a blade's two points, its longest length, its
break distance, its texture and its sorting order.

A trail follows application time: it stops while the application is paused. In Studio, dragging the node shows its trail,
without Play. What a trail has left is never saved.

| Setting | Meaning |
|---|---|
| **Emitting** | Off, it leaves nothing new, and what it left fades. |
| **Shape** | **Ribbon** faces the camera. **Blade** is the surface swept between two points: a sword's hilt and tip. |
| **Width**, **Width in** | A ribbon's, as a [Line](#line)'s. In a turn tighter than half its width it folds over itself. |
| **Blade base**, **Blade tip** | A blade's two points, in the node's space. They have handles in the viewport. |
| **Lifetime** | Seconds each part of it lasts. Without a gradient it fades out over them. |
| **Max length** | The longest it gets; 0 leaves it to Lifetime. |
| **Point spacing** | How far it moves before it leaves another point. Smaller follows tighter turns. |
| **Smoothing** | Points added between two, along a curve. Raise it for a fast swing. |
| **Break distance** | A jump longer than this in one frame leaves a gap instead of a streak: a teleport. 0 never breaks. |

**Look**, **Width curve** and **Gradient** are the Line's ([Look](#look)); both run from the node to the far end.

### A sword's trail

1. Put the sword in the character's hand with a [socket](animation.md).
2. Add a **Trail** under the sword, pick its **Blade** preset, and drag its two handles to the hilt and the tip.
3. Turn **Emitting** off, and on only during the swing, from a script:

```ts
swing() {
  this.trail.breakTrail()       // not joined to the last swing
  this.trail.emitting = true
  this.after(0.3, () => { this.trail.emitting = false })
}
```

A script on the trail itself can bend, colour or widen it: see
[TrailNode](../reference/node-types.md#trailnode--trail).

## Shape 2D

A flat shape in a 2D scene: a rectangle, an ellipse, a star, or a polygon you draw corner by corner. The **2D** category
of the Add palette has an entry for each; they are one node, and **Shape** changes one into another.

Every shape but the free polygon is sized by the grips round it. A **Free Polygon**'s corners have grips of their own:
drag a corner, click the dot halfway along an edge to add one, right-click a corner to remove it. It may fold inward.
All of them turn and scale with the node.

| Setting | Meaning |
|---|---|
| **Shape** | Rectangle, Rounded Rectangle, Ellipse, Capsule, Ring, Star, Regular Polygon or Free Polygon. |
| **Size** | Its width and height. |
| **Corner radius** | A rounded rectangle's. |
| **Sides** | A regular polygon's sides, or a star's points. |
| **Inner size** | A ring's hole, or a star's inner corners, as a part of its size. |

### Fill and outline

How the shape is drawn.

| Setting | Meaning |
|---|---|
| **Fill** | Whether its inside is drawn. |
| **Colour** | The fill's, over its gradient and texture. |
| **Gradient** | The colour across the fill. |
| **Gradient type** | **Linear** from one side to the other, or **Radial** from the middle out. |
| **Gradient angle (°)** | Which way a linear one runs: 0 to the right, 90 up. |
| **Texture** | A picture in the fill. |
| **Texture fit** | **Stretch** it over the shape, or **Tile** it. |
| **Tile size** | The size one tile covers, for ground of any shape and size. |
| **Outline width** | 0 draws none. It is centred on the edge. |
| **Outline colour** | The outline's. |
| **Opacity**, **Brightness**, **Blending**, **Sorting order** | As a Line's ([Look](#look)). |
| **Lit** | Takes the scene's [2D lights](tilemap-2d.md#2d-lighting) and ambient light, as a lit sprite does. |
| **Shadow intensity** | How much 2D shadows darken it. |

### Collision

| Setting | Meaning |
|---|---|
| **Solid** | **No**, **Solid** on every side, or **One-way**: solid from above only. |
| **Collision layer** | The layer it is on. |
| **Collides with** | The layers it stops. |

A solid shape is ground: 2D bodies stand on it, and one a script moves carries them. It never falls. For a shape that
falls, use a [Collider 2D](tilemap-2d.md#collider-2d) with mass. A shape does not block light by itself: add a
[Light Occluder 2D](tilemap-2d.md#light-occluder-2d) over it.

## See also

- [Node types](../reference/node-types.md#linenode--line): the same nodes from scripts
- [2D scenes](tilemap-2d.md)
- [Particles](particles.md)
