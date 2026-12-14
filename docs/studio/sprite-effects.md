# Sprite Effects

A **sprite effect** is one baked flipbook played in place: a campfire, a smoke plume, a burst of steam, a blood spray
with the stain it leaves. Each is a `.spritefx` asset in the **Effects** category, beside particle systems. A
**Sprite Effect node** plays one where it stands, and a script plays one where something happens.

Most sprite effects come from [Cleo Creator's FX workspace](../creator/fx.md): every bake of an FX asset linked to the
project becomes a sprite effect under `/Creator/FX/<name>`, set up from what the bake holds, with nothing to set by hand:

- a bake with **six-way lightmaps** is lit by the scene's lights from every side, darkened by the sun's shadow and by the
  shadows of point and spot lights, and casts a soft shadow of its own (unless it glows, like a fire);
- a liquid's **surface maps** shade it as a lit, glossy surface, and its **floor decal** becomes its stain;
- a **multi-view** bake is drawn as an octahedral impostor is: on a card facing the camera, the views nearest the camera
  blended, so a plume seen from above is not its side turned flat. A bake with **Views from every angle** turns
  smoothly through every yaw and elevation;
- a one-view bake stands on its foot on a card facing the camera, and leans back from it as the camera rises;
- the effect stands at the size it was simulated at, its foot where the region's floor was.

A new bake replaces the atlas and keeps whatever you changed in Studio. **+ Add ▸ Sprite Effect** in the Assets panel
makes an empty one.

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
| **Lighting** | **Unlit**: the colours as baked, glowing. **Lit**: flat, lit by the scene. **Six-way lightmaps**: relit from the light's direction, from the bake's six lightmaps. **Surface maps**: shaded as a surface, with its normal and ORM maps. |
| **Colour** | Six-way: the smoke's own colour. Otherwise a tint. |
| **Opacity** | How much of what is behind it hides. |
| **Brightness** | Luminance multiplier on the colour. |
| **Glow** | Multiplies what it draws: above 1 a fire burns brighter than white and blooms. |
| **Blend** | **Alpha** layers it over what is behind; **Additive** only adds light. |
| **Softness** | Metres over which it fades where it meets a surface. |
| **Cast shadow** | It casts a sun shadow from its silhouette: smoke shades the ground under it. The shadow is the playing frame on a card turned to the sun: where the frame is dense it casts, its thin haze does not, and the shadow's edge is as soft as the scene's shadows. A bake seen only from the side casts the outline a column of it would, long at sunset and short at noon; a bake with a view from above casts that view. The effect is never shadowed by its own card. |
| **Roughness** | Surface maps: multiplies the maps' roughness. |
| **Metallic** | Surface maps: multiplies the maps' metal. |

### Stain

A liquid's bake leaves a stain where it lands: a decal flipbook laid on the ground under the effect, at the place the
bake found, spreading as the spray falls. It is laid in the game; the edit view shows the spray only.

| Setting | Meaning |
|---|---|
| **Spray** | Draw the flipbook in the air. Off leaves the stain alone. |
| **Lay stain** | Lay the stain at all. |
| **Stays for** | Seconds the stain stays once it has spread, before it fades. 0 keeps it for good. |

## In a scene

Drag a sprite effect from the Assets panel onto the viewport, or add a **Sprite Effect** from the Add palette's Effects
group and pick its effect in the inspector. The node plays its own copy of the effect, so a published game needs no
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
