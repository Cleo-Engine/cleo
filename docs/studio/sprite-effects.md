# Sprite Effects

A **sprite effect** is one baked flipbook played in place: a campfire, a smoke plume, a burst of steam, a blood spray
with the stain it leaves. Each is a `.spritefx` asset in the **Effects** category, beside particle systems. A
**Sprite Effect node** plays one where it stands, and a script plays one where something happens.

Most sprite effects come from [Cleo Creator's FX workspace](../creator/fx.md): every bake of an FX asset linked to the
project becomes a sprite effect under `/Creator/FX/<name>`, set up from what the bake holds, with nothing to set by hand:

- a bake with **six-way lightmaps** is lit by the scene's lights from every side, darkened by the sun's shadow and by the
  shadows of point and spot lights, and casts a soft shadow of its own (unless it glows, like a fire). A model's shadow
  falls through the smoke softly, as through a volume, up to the effect itself;
- a liquid's **surface maps** shade it as a lit, glossy surface, and its **floor decal** becomes its stain;
- a bake from **every angle** is drawn as an octahedral impostor is: one card facing the camera, showing the views
  nearest the camera blended, so the effect turns smoothly through every yaw and elevation, and from below shows
  its side. The views are lined up on where the effect's body sits (the bake finds it), so where they blend they
  show one plume, not two;
- a one-view bake stands on its foot on a card facing the camera, and leans back from it as the camera rises;
- the effect stands at the size it was simulated at, its foot where the region's floor was.

A new bake replaces the atlas and keeps whatever you changed in Studio. **+ Add ▸ Sprite Effect** in the Assets panel
makes an empty one: give it an atlas under **Atlas**, and maps under **Lighting** and **Stain**, from any texture in the
project or an image you upload.

## The sprite effect tab

Double-click a sprite effect to open it. The effect plays over a ground plane under the preview lights; orbit round it to
see a multi-view bake turn. Its settings are in Properties; every change is an undo step and plays at once, and
**Ctrl+S** saves it into every node playing it.

### Effect

| Setting | Meaning |
|---|---|
| **Name** | What it is called everywhere it is picked. |
| **Restart / Play / Pause** | The preview's playback. |
| **New particle system from it** | A particle system that emits this flipbook as many puffs: a fire of many flames, a cloud of many plumes. |

### Atlas

| Setting | Meaning |
|---|---|
| **Flipbook** | The atlas of frames, left to right then top to bottom: drop a texture on it, pick one, or upload an image. |
| **Columns** | Frames across the atlas. |
| **Rows** | Frames down the atlas. |
| **Frames** | Frames the flipbook plays (per view, for an effect from every angle), at most the atlas's cells. |
| **Views** | **Single view**: one picture of the effect. **Every angle** (4 × 4, 6 × 6, 8 × 8): the atlas holds that many views from the horizon to straight above, view after view, as the FX Creator bakes them; the effect is drawn on one card facing the camera, the nearest views blended. |

### Playback

| Setting | Meaning |
|---|---|
| **Frame rate** | Frames a second. The bake's own rate plays it at the speed it was simulated. |
| **Loop** | Play it round and round (a fire); off plays it once (a splash). |
| **Cross-fade** | Blend each frame into the next, so a few frames play smoothly. |
| **Random start** | A looping effect starts on a random frame, so a row of torches does not flicker as one. |

### Placement

| Setting | Meaning |
|---|---|
| **Size** | Metres: the tile's longer side. |
| **Aspect** | The tile's width over its height. |
| **Foot height** | Where the effect's foot (the node's position) is in the tile, from its bottom. |
| **Facing** | One view only. **Camera** faces the camera fully, leaning back from the effect's foot as the camera rises. **Upright** turns about the vertical only, for a flame that must never lean. A multi-view bake always faces the camera: its views are what turn. |

### Lighting

| Setting | Meaning |
|---|---|
| **Lighting** | **Unlit**: the colours as baked, glowing. **Lit**: flat, lit by the scene. **Six-way lightmaps**: relit from the light's direction, from the bake's six lightmaps. **Surface maps**: shaded as a surface, with its normal and ORM maps. Without its maps, either draws lit flat. |
| **Six-way +** | Six-way: the lightmap lit from the effect's right, top and back (RGB), its coverage in alpha, cut like the atlas. |
| **Six-way −** | Six-way: the lightmap lit from its left, bottom and front (RGB), its emission (a fire inside the smoke) in alpha. |
| **Albedo** | Surface maps: the unlit base colour, coverage in alpha, drawn in place of the flipbook. |
| **Normal** | Surface maps: a tangent-space normal map (OpenGL: green up), cut like the atlas. |
| **ORM** | Surface maps: occlusion, roughness and metallic in R, G and B. |
| **Colour** | Six-way: the smoke's own colour. Otherwise a tint. |
| **Opacity** | How much of what is behind it hides. |
| **Brightness** | Luminance multiplier on the colour. |
| **Glow** | Multiplies what it draws: above 1 a fire burns brighter than white and blooms. |
| **Blend** | **Alpha** layers it over what is behind; **Additive** only adds light. |
| **Softness** | Metres over which it fades where it meets a surface. |
| **Cast shadow** | It casts a sun shadow from its silhouette: smoke shades the ground under it. The shadow is the playing frame on a card turned to the sun: where the frame is dense it casts, its thin haze does not, and the shadow's edge is as soft as the scene's shadows. A bake seen only from the side casts the outline a column of it would, long at sunset and short at noon; a bake with a view from above casts that view. The effect is never shadowed by its own card, while a model between it and the sun still shades it. |
| **Roughness** | Surface maps: multiplies the maps' roughness. |
| **Metallic** | Surface maps: multiplies the maps' metal. |

### Stain

A liquid's bake leaves a stain where it lands: a decal flipbook laid on the ground under the effect, at the place the
bake found, spreading as the spray falls. It is laid in the application; the edit view shows the spray only. An effect without
one gets one by picking its **Stain colour**.

| Setting | Meaning |
|---|---|
| **Spray** | Draw the flipbook in the air. Off leaves the stain alone. |
| **Lay stain** | Lay the stain at all. |
| **Stays for** | Seconds the stain stays once it has spread, before it fades. 0 keeps it for good. |
| **Stain colour** | The stain's colour atlas, coverage in alpha. |
| **Stain normal** | Its relief: a tangent-space normal map cut like its atlas. |
| **Stain ORM** | Occlusion, roughness and metallic, cut like its atlas: wet and glossy, or soaked in. |
| **Stain columns** | Frames across the stain's atlas. |
| **Stain rows** | Frames down the stain's atlas. |
| **Stain frames** | Frames it spreads through, played once and held on the last. |
| **Stain rate** | Its frames a second. |
| **Stain width** | Metres it covers across (X). |
| **Stain depth** | Metres it covers along Z. |
| **Stain offset X** | Where its middle lies from the effect's foot, metres along X. |
| **Stain offset Z** | The same along Z. |
| **Remove stain** | The effect lays no stain. |

## In a scene

Drag a sprite effect from the Assets panel onto the viewport, or add a **Sprite Effect** from the Add palette's Effects
group and pick its effect in the inspector. The node plays its own copy of the effect, so a published application needs no
library; saving the asset updates every copy.

| Setting | Meaning |
|---|---|
| **Effect** | The sprite effect it plays. **✎** opens it; **✕** unlinks it, keeping what it plays. |
| **Autoplay** | Play when the scene starts. |
| **Speed** | Playback speed of this copy. |
| **Lay stain** | This copy lays the effect's stain. |
| **Remove when done** | The node goes once a one-shot has played and its stain has faded. |

## From a script

A field typed `SpriteEffect` names one, and `SpriteEffectNode.spawn` plays it once where something happened, turned to
the surface it hit; it removes itself when it is done. See the [cookbook](../scripting/cookbook.md#blood-on-hit).

```ts
import { Node, SpriteEffect, SpriteEffectNode } from 'cleo'
import { attribute } from 'cleo/decorators'

export default class HitEffectNode extends Node {
  @attribute blood: SpriteEffect | null = null

  showHit(point: [number, number, number], normal: [number, number, number]) {
    if (this.blood && this.scene) SpriteEffectNode.spawn(this.blood, this.scene.root, point, { normal })
  }
}
```

A one-shot sends `spriteEffect:finished` at its node when it has played (`@eventListener('spriteEffect:finished')`).
