{
  "id": "758cba845047f6c580ccad09fafb13ad",
  "name": "Candle",
  "nodeJson": {
    "id": "217947629705c6e124eb5e2c8193e9db",
    "name": "Candle",
    "type": "node",
    "position": [0, 0, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "675a60ff9abc62fa5e78b79da1340ea7",
        "name": "Flame",
        "type": "animatedSprite",
        "position": [0, 0.28200000524520874, 0],
        "rotation": [0, 0, 0],
        "scale": [0.09749999642372131, 0.12999999523162842, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "sprite": {
          "constraints": "cylindrical",
          "tilesetId": "dc569058cefcfbceb03e9151eacf251f",
          "tileset": {
            "id": "dc569058cefcfbceb03e9151eacf251f",
            "textureId": "f396f5de922603d384c20f2204826fe0",
            "imageWidth": 1024,
            "imageHeight": 1024,
            "tileWidth": 128,
            "tileHeight": 256,
            "margin": 0,
            "spacing": 0,
            "columns": 8,
            "rows": 4,
            "overdrive": 0.5,
            "tiles": {},
            "terrains": [],
            "variantSets": []
          },
          "tileIndex": 0,
          "tint": [1, 1, 1],
          "opacity": 1,
          "transparent": true,
          "side": "double",
          "wireframe": false,
          "blend": "additive",
          "exposureWeight": 0.1,
          "softness": 0.03,
          "followLight": "Light"
        },
        "animation": {
          "frames": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31],
          "frameSource": "node",
          "fps": 61,
          "loop": true,
          "randomStart": true
        }
      },
      {
        "id": "5d8638db1c4e44cc006515f2b256ffc2",
        "name": "Light",
        "type": "light",
        "position": [0, 0.3199999928474426, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "lightType": "point",
        "light": {
          "unit": "photometric",
          "color": [1, 0.5799999833106995, 0.2800000011920929],
          "intensity": 60,
          "range": 3.5,
          "sourceRadius": 0.02,
          "legacyFalloff": false,
          "flicker": {
            "amount": 0.12,
            "speed": 7
          }
        },
        "castShadows": false,
        "bake": true
      },
      {
        "id": "c8890ed4b75a3df6374105ac61dac316",
        "name": "Wooden Candlestick",
        "type": "model",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {
          "__materialId": {
            "type": "string",
            "value": "56878eb0f8667966a8a428dee44dd78e",
            "access": "public"
          },
          "__modelId": {
            "type": "string",
            "value": "8c47e82356a8b5f5db06590ba2b86dce",
            "access": "public"
          },
          "__modelBaseTRS": {
            "type": "string",
            "value": "[0,0,0,0,0,0,1,1,1]",
            "access": "public"
          }
        },
        "spawnOnStart": true,
        "model": {
          "geometry": {
            "$geo": {
              "positions": {
                "h": "fb89c5701f2dc5a01c4cc4e7627acda5c1dd1983fbb5e1118969c781a2bf89eb",
                "l": 1358136
              },
              "normals": {
                "h": "5f743619153c0d9d8f2501dcff3f61937b56f7bfe12fcf5608098892c03d5193",
                "l": 1358136
              },
              "tangents": {
                "h": "18249b820c4012ea87c32825e5eefaecf23984ca8f982f9af5d5ab64bee4f1e3",
                "l": 1358136
              },
              "bitangents": {
                "h": "77ae3bce1e656b45dfc82eb34b719b525491b68a7a25b769188079361f4ccb1b",
                "l": 1358136
              },
              "texCoords": {
                "h": "9583b477859bf2d1905116ca35915af5d5f1c17fc63fa9b271f58605f3a8d641",
                "l": 905424
              },
              "indices": {
                "h": "132d93c03d9701b9f74609b5c7540785dc3d7a15083795e06d5d04e385490cc0",
                "l": 2555904,
                "bits": 32
              },
              "typed": true
            }
          },
          "material": {
            "type": "pbr",
            "baseColor": [1, 1, 1],
            "metallic": 0,
            "roughness": 1,
            "reflectance": 0.5,
            "opacity": 1,
            "alphaCutoff": 0,
            "emissiveFactor": [0, 0, 0],
            "emissiveIntensity": 1,
            "displacementScale": 0.05,
            "depthSpace": "world",
            "invertHeight": false,
            "clipSilhouette": false,
            "textures": {
              "baseColorTexture": "wooden_candlestick_diff_1k.jpg",
              "metallicMap": "wooden_candlestick_arm_1k.jpg",
              "roughnessMap": "wooden_candlestick_arm_1k.jpg",
              "normalMap": "wooden_candlestick_nor_gl_1k.jpg"
            },
            "config": {
              "side": "front",
              "wireframe": false,
              "transparent": false,
              "castShadow": true,
              "probeable": true
            }
          }
        },
        "animationMappings": null,
        "stateMachine": null,
        "ragdoll": null
      }
    ],
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "64c98090bd7ded3f71aa42e4ceca9229",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "drawDistance": 40
  },
  "textureIds": [
    "wooden_candlestick_diff_1k.jpg",
    "wooden_candlestick_arm_1k.jpg",
    "wooden_candlestick_nor_gl_1k.jpg"
  ],
  "scripts": {
    "217947629705c6e124eb5e2c8193e9db": "import { Node } from 'cleo'\nimport { attribute } from 'cleo/decorators'\n\n/**\n * Valley — a fire's light: torches, braziers, fire pits, candles, the bonfire. Attach to the fire's root;\n * it finds its parts by type, so any layout works:\n *\n *   Torch                 this script\n *   ├── Flame             animated sprite(s), following the Light\n *   ├── Ignition          optional: an animated sprite played ONCE as the fire is lit (the bonfire's)\n *   ├── Embers            particle system(s), following the Light\n *   └── Light             point light, flickering\n *\n * - FLICKER is the engine's, not this script's: the light's own Flicker (PunctualLight.flickerAmount)\n *   wanders its intensity, and the flames and embers burn on the same beat through their Follow Light.\n *   Intensity only, so a shadowed torch keeps its cached shadow map.\n * - NO DAY AND NIGHT. The light keeps its real lumens around the clock; the camera's auto exposure is what\n *   makes it vanish in sunlight and carry the road at night.\n *\n * `lit` puts the fire out and lights it again: flames hidden, embers stopped, light off. The bonfire's\n * script drives it (its `Fire` child is one of these), so an unlit bonfire is a cold one.\n *\n * LIGHTING IT, when the fire has an `Ignition` sprite (a non-looping flipbook of the fire catching, baked\n * with the FX Creator): the ignition plays from its first frame, the light flares up with it and settles,\n * the embers start at once, the smoke thickens over the whole of it, and the burning flames fade in over\n * its last `ignitionBlend` seconds while the ignition fades out, so the flare settles into the loop. A\n * fire that STARTS lit (a torch, a bonfire already lit when the scene opens) just burns.\n */\nexport default class ValleyFireLightNode extends Node {\n  /** Burning or not. */\n  @attribute\n  public lit: boolean = true\n  /** Seconds, at the end of the ignition, over which the burning flames take over from it. */\n  @attribute\n  public ignitionBlend: number = 0.5\n  /** The light's peak as the fire catches, over its full intensity. */\n  @attribute\n  public ignitionFlare: number = 1.4\n  /** Seconds into the ignition the flare peaks. */\n  @attribute\n  public ignitionFlareTime: number = 0.25\n\n  private _lights: { node: any, intensity: number }[] = []\n  private _visuals: any[] = []\n  private _sprites: { node: any, opacity: number, smoke: boolean }[] = []\n  private _ignition: any = null\n  private _shown: boolean = true\n  /** Seconds into the ignition, or -1 when none is playing. */\n  private _igniting: number = -1\n  private _ignitionLength: number = 0\n\n  onStart() {\n    const walk = (n: any) => {\n      const type = n.nodeType\n      if (type === 'light' && n.light) this._lights.push({ node: n, intensity: n.light.intensity })\n      else if (type === 'animatedSprite' && n.name === 'Ignition') this._ignition = n\n      else if (type === 'sprite' || type === 'animatedSprite' || type === 'particleSystem') {\n        this._visuals.push(n)\n        if (n.sprite) this._sprites.push({ node: n, opacity: n.sprite.opacity, smoke: n.name === 'Smoke' })\n      }\n      for (const c of n.children ?? []) walk(c)\n    }\n    for (const c of this.children) walk(c)\n    if (this._ignition) {\n      this._ignition.visible = false\n      const frames = this._ignition.frames?.length ?? 0\n      this._ignitionLength = frames > 0 ? frames / Math.max(1e-3, this._ignition.fps ?? 30) : 0\n    }\n  }\n\n  onUpdate(delta: number) {\n    if (this.lit !== this._shown) {\n      // Lit from out: the fire catches. Put out, or lit with no ignition sprite: it just changes.\n      const catches = this.lit && !this._shown && this._ignition && this._ignitionLength > 0\n      this._show(this.lit)\n      if (catches) this._ignite()\n      else this._endIgnition()\n    }\n    if (this._igniting >= 0) this._stepIgnition(delta)\n  }\n\n  private _show(lit: boolean): void {\n    this._shown = lit\n    for (const l of this._lights) l.node.light.intensity = lit ? l.intensity : 0\n    for (const node of this._visuals) {\n      if (node.nodeType === 'particleSystem') { if (lit) node.play?.(); else node.stop?.(true) }\n      else node.visible = lit\n    }\n  }\n\n  private _ignite(): void {\n    this._igniting = 0\n    const ignition = this._ignition\n    ignition.reset?.()\n    ignition.currentFrame = 0\n    ignition.sprite.opacity = 1\n    ignition.visible = true\n    this._stepIgnition(0)\n  }\n\n  private _stepIgnition(delta: number): void {\n    const t = (this._igniting += delta)\n    const length = this._ignitionLength\n    if (t >= length) { this._endIgnition(); return }\n    // The burning flames take over across the last `ignitionBlend` seconds; the smoke builds all along.\n    const blend = Math.min(Math.max(0.05, this.ignitionBlend), length)\n    const handover = Math.min(1, Math.max(0, (t - (length - blend)) / blend))\n    const build = t / length\n    for (const s of this._sprites) s.node.sprite.opacity = s.opacity * (s.smoke ? build : handover)\n    this._ignition.sprite.opacity = 1 - handover\n    // The light: up to the flare at `ignitionFlareTime`, then down to its full intensity by the end.\n    const peak = Math.max(1e-3, Math.min(this.ignitionFlareTime, length * 0.5))\n    const scale = t < peak\n      ? this.ignitionFlare * smooth(t / peak)\n      : 1 + (this.ignitionFlare - 1) * (1 - smooth((t - peak) / Math.max(1e-3, length - peak)))\n    for (const l of this._lights) l.node.light.intensity = l.intensity * scale\n  }\n\n  /** The ignition over (or cut short): the fire as it burns, the ignition hidden for next time. */\n  private _endIgnition(): void {\n    if (this._igniting < 0) return\n    this._igniting = -1\n    for (const s of this._sprites) s.node.sprite.opacity = s.opacity\n    if (this._ignition) this._ignition.visible = false\n    if (this._shown) for (const l of this._lights) l.node.light.intensity = l.intensity\n  }\n}\n\n/** Smoothstep on 0..1. */\nfunction smooth(x: number): number {\n  const t = Math.min(1, Math.max(0, x))\n  return t * t * (3 - 2 * t)\n}\n"
  }
}
