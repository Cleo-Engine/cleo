{
  "id": "4a4434c4ed3e9dad6735ef01c2e1246f",
  "name": "Dash Relic",
  "nodeJson": {
    "id": "fab2437e23933ab1bd65d2c01584fbd3",
    "name": "Dash Relic",
    "type": "trigger",
    "position": [0, 0, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "19c6ad358c1ccc983634dcb750e09f82",
        "name": "Gem",
        "type": "animatedSprite",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [2.4000000953674316, 2.4000000953674316, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "sprite": {
          "constraints": "free",
          "tilesetId": "b2a3da3627db44801d729ee2599a91cd",
          "tileset": {
            "id": "b2a3da3627db44801d729ee2599a91cd",
            "textureId": "diamond.png",
            "imageWidth": 40,
            "imageHeight": 9,
            "tileWidth": 8,
            "tileHeight": 9,
            "margin": 0,
            "spacing": 0,
            "columns": 5,
            "rows": 1,
            "overdrive": 1.6,
            "pixelsPerUnit": 16,
            "tiles": {},
            "terrains": [],
            "variantSets": []
          },
          "tileIndex": 0,
          "tint": [1.9, 0.8, 1.5],
          "opacity": 1,
          "transparent": true,
          "side": "double",
          "wireframe": false,
          "pivot": [0.5, 0.388889]
        },
        "animation": {
          "frames": [],
          "frameSource": "node",
          "fps": 10,
          "loop": true,
          "randomStart": true
        },
        "animationSet": {
          "id": "fa127a93e1afcc7583aca22d05fe6133",
          "name": "Diamond",
          "clips": [
            {
              "name": "spin",
              "frames": [
                {
                  "tile": 0,
                  "pivot": [0.5, 0.5]
                },
                {
                  "tile": 1,
                  "pivot": [0.5, 0.5]
                },
                {
                  "tile": 2,
                  "pivot": [0.5, 0.388889]
                },
                {
                  "tile": 3,
                  "pivot": [0.5, 0.388889]
                },
                {
                  "tile": 4,
                  "pivot": [0.5, 0.388889]
                },
                {
                  "tile": 0,
                  "pivot": [0.5, 0.277778]
                },
                {
                  "tile": 1,
                  "pivot": [0.5, 0.388889]
                },
                {
                  "tile": 2,
                  "pivot": [0.5, 0.388889]
                },
                {
                  "tile": 3,
                  "pivot": [0.5, 0.388889]
                },
                {
                  "tile": 4,
                  "pivot": [0.5, 0.5]
                },
                {
                  "tile": 0,
                  "pivot": [0.5, 0.5]
                },
                {
                  "tile": 1,
                  "pivot": [0.5, 0.5]
                },
                {
                  "tile": 2,
                  "pivot": [0.5, 0.611111]
                },
                {
                  "tile": 3,
                  "pivot": [0.5, 0.611111]
                },
                {
                  "tile": 4,
                  "pivot": [0.5, 0.611111]
                },
                {
                  "tile": 0,
                  "pivot": [0.5, 0.611111]
                },
                {
                  "tile": 1,
                  "pivot": [0.5, 0.611111]
                },
                {
                  "tile": 2,
                  "pivot": [0.5, 0.611111]
                },
                {
                  "tile": 3,
                  "pivot": [0.5, 0.611111]
                },
                {
                  "tile": 4,
                  "pivot": [0.5, 0.5]
                }
              ],
              "fps": 10,
              "loop": "loop"
            }
          ],
          "defaultClip": "spin"
        },
        "animationSetId": "fa127a93e1afcc7583aca22d05fe6133"
      }
    ],
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "1aed05f92f0cc5b980c5abf1be50ee9a",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "sensor": {
      "shapes": [],
      "size": [0.9, 0.9],
      "offset": [0, 0],
      "layer": 256,
      "mask": 16,
      "detectTriggers": false,
      "continuous": false,
      "enabled": true
    },
    "scriptVars": {
      "kind": "dash",
      "amount": 1
    }
  },
  "scripts": {
    "fab2437e23933ab1bd65d2c01584fbd3": "import { Node, TriggerNode } from 'cleo'\nimport { attribute, find, onEnter } from 'cleo/decorators'\nimport type DuskPlayer from '@/Characters/Warrior/Scripts/DuskPlayer'\n\n/**\n * Duskwell -- something lying in the world for the player to take. Attach to an Area 2D that sees the\n * player's layer; its children are the visuals (a sprite), which bob.\n *\n *   kind = 'diamond'     +`amount` diamonds\n *   kind = 'heart'       heals `amount`\n *   kind = 'dash' | 'doubleJump' | 'wallJump'   a movement ability, for good\n *\n * The player decides what a kind does (DuskPlayer.collect); this only hands it over and goes.\n */\nexport default class DuskPickup extends TriggerNode {\n  @attribute\n  public kind: string = 'diamond'\n  @attribute\n  public amount: number = 1\n  @attribute\n  public bobHeight: number = 0.12\n  @attribute\n  public bobSpeed: number = 3\n\n  @find('Player')\n  private _player?: DuskPlayer\n  private _time: number = 0\n  private _taken: boolean = false\n  private _base: number[] = []\n\n  onStart() {\n    this._time = (this.worldPosition[0] * 0.37) % 6.28\n    this._base = this.children.map(c => c.position[1])\n  }\n\n  onUpdate(delta: number) {\n    this._time += delta * this.bobSpeed\n    const y = Math.sin(this._time) * this.bobHeight\n    this.children.forEach((c, i) => {\n      if (this._base[i] === undefined) return\n      const p = c.position\n      c.setPosition([p[0], this._base[i] + y, p[2]])\n    })\n  }\n\n  /** The player walks in. The filter lets its Sword through too (it is under Player): only the body takes it. */\n  @onEnter('Player')\n  private _touched(other: Node) {\n    if (this._taken || !this._player || other !== this._player) return\n    this._taken = true\n    this._player.collect(this.kind, this.amount)\n    this.enabled = false\n    this.remove()\n  }\n}\n"
  },
  "textureIds": [],
  "variant": {
    "baseTemplateId": "75f8b84e950a3a7a354569f95b170e4f",
    "diff": {
      "version": 2,
      "nodes": {
        "": {
          "merge": {
            "name": "Dash Relic",
            "scriptVars": {
              "kind": "dash"
            }
          }
        },
        "Gem": {
          "merge": {
            "scale": [2.4000000953674316, 2.4000000953674316, 1],
            "sprite": {
              "tint": [1.9, 0.8, 1.5]
            }
          }
        }
      },
      "added": [],
      "removed": [],
      "scripts": {}
    }
  }
}
