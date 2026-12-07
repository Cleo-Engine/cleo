{
  "id": "961dabef6de71099915c26951bb3b783",
  "name": "Ruin Guard",
  "nodeJson": {
    "id": "90d9ac2ad007e4d2123ca759b4832f2b",
    "name": "Ruin Guard",
    "type": "characterBody2D",
    "position": [45.15158462524414, 2, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "b3ab71684f344003a7b308f2f1d666d5",
        "name": "Sprite",
        "type": "animatedSprite",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "sprite": {
          "constraints": "free",
          "tilesetId": "fc75e180fc86673378dc6669184563b7",
          "tileset": {
            "id": "fc75e180fc86673378dc6669184563b7",
            "textureId": "knight.png",
            "imageWidth": 960,
            "imageHeight": 32,
            "tileWidth": 32,
            "tileHeight": 32,
            "margin": 0,
            "spacing": 0,
            "columns": 30,
            "rows": 1,
            "pixelsPerUnit": 16,
            "tiles": {},
            "terrains": [],
            "variantSets": []
          },
          "tileIndex": 0,
          "tint": [0.5, 0.45, 0.6],
          "opacity": 1,
          "transparent": true,
          "side": "double",
          "wireframe": false,
          "lit": true,
          "sortingOrder": 1,
          "pivot": [0.3671875, 0.015625],
          "flipX": true
        },
        "animation": {
          "frames": [],
          "frameSource": "node",
          "fps": 10,
          "loop": true
        },
        "animationSet": {
          "id": "018864fd768be071cd42a9eebf858a6f",
          "name": "Ruin Guard",
          "clips": [
            {
              "name": "idle",
              "frames": [
                {
                  "tile": 0
                },
                {
                  "tile": 1
                },
                {
                  "tile": 2
                },
                {
                  "tile": 3
                },
                {
                  "tile": 4
                },
                {
                  "tile": 5
                }
              ],
              "fps": 8,
              "loop": "loop"
            },
            {
              "name": "run",
              "frames": [
                {
                  "tile": 6
                },
                {
                  "tile": 7
                },
                {
                  "tile": 8
                },
                {
                  "tile": 9
                },
                {
                  "tile": 10
                },
                {
                  "tile": 11
                },
                {
                  "tile": 12
                }
              ],
              "fps": 12,
              "loop": "loop"
            },
            {
              "name": "jump",
              "frames": [
                {
                  "tile": 13
                }
              ],
              "fps": 8,
              "loop": "once"
            },
            {
              "name": "fall",
              "frames": [
                {
                  "tile": 14
                }
              ],
              "fps": 8,
              "loop": "loop"
            },
            {
              "name": "land",
              "frames": [
                {
                  "tile": 15
                },
                {
                  "tile": 16
                },
                {
                  "tile": 17
                }
              ],
              "fps": 16,
              "loop": "once"
            },
            {
              "name": "attack",
              "frames": [
                {
                  "tile": 18
                },
                {
                  "tile": 19
                },
                {
                  "tile": 20,
                  "events": [
                    "swing"
                  ],
                  "hitboxes": [
                    {
                      "area": "Blade",
                      "rect": [0.95, 0.9, 1.4, 1.2]
                    }
                  ]
                },
                {
                  "tile": 21,
                  "hitboxes": [
                    {
                      "area": "Blade",
                      "rect": [0.95, 0.9, 1.4, 1.2]
                    }
                  ]
                },
                {
                  "tile": 22
                },
                {
                  "tile": 23
                },
                {
                  "tile": 24
                },
                {
                  "tile": 25
                }
              ],
              "fps": 12,
              "loop": "once"
            },
            {
              "name": "dead",
              "frames": [
                {
                  "tile": 26
                },
                {
                  "tile": 27
                },
                {
                  "tile": 28
                },
                {
                  "tile": 29
                }
              ],
              "fps": 8,
              "loop": "once"
            }
          ],
          "defaultClip": "idle",
          "machine": {
            "entry": "idle",
            "states": [
              {
                "name": "idle",
                "clip": "idle"
              },
              {
                "name": "run",
                "clip": "run"
              },
              {
                "name": "jump",
                "clip": "jump"
              },
              {
                "name": "fall",
                "clip": "fall"
              },
              {
                "name": "land",
                "clip": "land"
              },
              {
                "name": "attack",
                "clip": "attack"
              },
              {
                "name": "dead",
                "clip": "dead"
              }
            ],
            "transitions": [
              {
                "from": "idle",
                "to": "run",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "true"
                    },
                    {
                      "param": "speedX",
                      "op": "gt",
                      "value": 0.5,
                      "hysteresis": 0.3
                    }
                  ]
                }
              },
              {
                "from": "run",
                "to": "idle",
                "condition": {
                  "param": "speedX",
                  "op": "lt",
                  "value": 0.5,
                  "hysteresis": 0.3
                }
              },
              {
                "from": "idle",
                "to": "jump",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "false"
                    },
                    {
                      "param": "velocityY",
                      "op": "gt",
                      "value": 0
                    }
                  ]
                }
              },
              {
                "from": "run",
                "to": "jump",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "false"
                    },
                    {
                      "param": "velocityY",
                      "op": "gt",
                      "value": 0
                    }
                  ]
                }
              },
              {
                "from": "land",
                "to": "jump",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "false"
                    },
                    {
                      "param": "velocityY",
                      "op": "gt",
                      "value": 0
                    }
                  ]
                }
              },
              {
                "from": "idle",
                "to": "fall",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "false"
                    },
                    {
                      "param": "velocityY",
                      "op": "lt",
                      "value": -0.5
                    }
                  ]
                }
              },
              {
                "from": "run",
                "to": "fall",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "false"
                    },
                    {
                      "param": "velocityY",
                      "op": "lt",
                      "value": -0.5
                    }
                  ]
                }
              },
              {
                "from": "jump",
                "to": "fall",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "false"
                    },
                    {
                      "param": "velocityY",
                      "op": "lt",
                      "value": -0.5
                    }
                  ]
                }
              },
              {
                "from": "land",
                "to": "fall",
                "condition": {
                  "op": "and",
                  "children": [
                    {
                      "param": "grounded",
                      "op": "false"
                    },
                    {
                      "param": "velocityY",
                      "op": "lt",
                      "value": -0.5
                    }
                  ]
                }
              },
              {
                "from": "jump",
                "to": "land",
                "condition": {
                  "param": "landed",
                  "op": "trigger"
                }
              },
              {
                "from": "fall",
                "to": "land",
                "condition": {
                  "param": "grounded",
                  "op": "true"
                }
              },
              {
                "from": "land",
                "to": "idle",
                "exitTime": 1
              },
              {
                "from": "attack",
                "to": "idle",
                "exitTime": 1
              }
            ]
          }
        },
        "animationSetId": "018864fd768be071cd42a9eebf858a6f"
      },
      {
        "id": "a9159a8dcf3709dc09bbd24799c8c756",
        "name": "Blade",
        "type": "trigger",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "sensor": {
          "shapes": [],
          "size": [1.4, 1.2],
          "offset": [0, 0],
          "layer": 128,
          "mask": 16,
          "detectTriggers": false,
          "continuous": false,
          "enabled": false
        }
      },
      {
        "id": "576a4d0a57861e8faefce29403b68ee9",
        "name": "Guard Brain",
        "type": "controller",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "controlledId": "90d9ac2ad007e4d2123ca759b4832f2b",
        "aimSourceId": null,
        "navMeshId": null,
        "controlSource": "ai",
        "moveAction": "Move",
        "lookAction": "Look",
        "jumpAction": "Jump",
        "sprintAction": "Sprint",
        "crouchAction": "",
        "aimSource": "world",
        "driveAimTarget": false,
        "goal": "idle",
        "targetKey": "target",
        "goalPoint": [0, 0, 0],
        "steering": {
          "maxSpeed": 4.2,
          "arriveRadius": 0.4,
          "slowRadius": 1,
          "standoff": 2,
          "wanderRadius": 1.2,
          "wanderDistance": 2.5,
          "wanderJitter": 90,
          "separationRadius": 1.5,
          "avoidDistance": 0.8,
          "avoidStrength": 1.5
        },
        "routeName": "Hall Watch",
        "flockRadius": 6,
        "separationWeight": 1.5,
        "alignmentWeight": 1,
        "cohesionWeight": 0.8,
        "perception": {
          "fieldOfView": 120,
          "range": 14,
          "memorySpan": 6,
          "reactionTime": 0.3
        },
        "eyeHeight": 1.5,
        "autoAcquire": true,
        "perceptionLayers": 16,
        "repath": {
          "interval": 0.5,
          "targetDrift": 1.5
        },
        "waypointRadius": 0.4,
        "whiskerCount": 3,
        "whiskerSpread": 60,
        "behavior": {
          "parameters": [
            {
              "name": "Dead",
              "type": "boolean",
              "default": false,
              "source": {
                "kind": "builtin",
                "name": "isDead"
              }
            },
            {
              "name": "Hurt",
              "type": "boolean",
              "default": false,
              "source": {
                "kind": "builtin",
                "name": "isHurt"
              }
            },
            {
              "name": "In Sight",
              "type": "boolean",
              "default": false,
              "source": {
                "kind": "sense",
                "name": "targetInSight"
              }
            },
            {
              "name": "Since Seen",
              "type": "number",
              "default": 0,
              "source": {
                "kind": "sense",
                "name": "timeSinceSeen"
              }
            },
            {
              "name": "Distance",
              "type": "number",
              "default": 99,
              "source": {
                "kind": "sense",
                "name": "planarDistanceToTarget"
              }
            },
            {
              "name": "Height",
              "type": "number",
              "default": 0,
              "source": {
                "kind": "sense",
                "name": "heightToTarget"
              }
            },
            {
              "name": "State Time",
              "type": "number",
              "default": 0,
              "source": {
                "kind": "sense",
                "name": "stateTime"
              }
            },
            {
              "name": "Attack Ready",
              "type": "boolean",
              "default": false,
              "source": {
                "kind": "builtin",
                "name": "attackReady"
              }
            },
            {
              "name": "Attacking",
              "type": "boolean",
              "default": false,
              "source": {
                "kind": "builtin",
                "name": "isAttacking"
              }
            },
            {
              "name": "Target Dead",
              "type": "boolean",
              "default": false,
              "source": {
                "kind": "builtin",
                "name": "targetDead"
              }
            },
            {
              "name": "From Home",
              "type": "number",
              "default": 0,
              "source": {
                "kind": "builtin",
                "name": "distanceFromHome"
              }
            }
          ],
          "states": [
            {
              "name": "Patrol",
              "goal": "patrol",
              "speedScale": 0.45,
              "isEntry": true,
              "x": 40,
              "y": 160
            },
            {
              "name": "Chase",
              "goal": "path",
              "x": 280,
              "y": 160
            },
            {
              "name": "Attack",
              "goal": "script",
              "x": 520,
              "y": 60
            },
            {
              "name": "Hurt",
              "goal": "script",
              "speedScale": 0,
              "x": 520,
              "y": 260
            },
            {
              "name": "Search",
              "goal": "investigate",
              "speedScale": 0.7,
              "x": 280,
              "y": 20
            },
            {
              "name": "Return",
              "goal": "path",
              "targetKey": "point",
              "speedScale": 0.6,
              "x": 280,
              "y": 320
            },
            {
              "name": "Dead",
              "goal": "idle",
              "speedScale": 0,
              "x": 40,
              "y": 320
            }
          ],
          "transitions": [
            {
              "from": "*",
              "to": "Dead",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Dead",
                    "op": "true"
                  }
                ]
              }
            },
            {
              "from": "Patrol",
              "to": "Hurt",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Hurt",
                    "op": "true"
                  }
                ]
              }
            },
            {
              "from": "Chase",
              "to": "Hurt",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Hurt",
                    "op": "true"
                  }
                ]
              }
            },
            {
              "from": "Attack",
              "to": "Hurt",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Hurt",
                    "op": "true"
                  }
                ]
              }
            },
            {
              "from": "Search",
              "to": "Hurt",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Hurt",
                    "op": "true"
                  }
                ]
              }
            },
            {
              "from": "Return",
              "to": "Hurt",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Hurt",
                    "op": "true"
                  }
                ]
              }
            },
            {
              "from": "Hurt",
              "to": "Chase",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Hurt",
                    "op": "false"
                  }
                ]
              },
              "minDwell": 0.1
            },
            {
              "from": "Patrol",
              "to": "Chase",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "In Sight",
                    "op": "true"
                  },
                  {
                    "param": "Target Dead",
                    "op": "false"
                  }
                ]
              }
            },
            {
              "from": "Search",
              "to": "Chase",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "In Sight",
                    "op": "true"
                  },
                  {
                    "param": "Target Dead",
                    "op": "false"
                  }
                ]
              }
            },
            {
              "from": "Return",
              "to": "Chase",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "In Sight",
                    "op": "true"
                  },
                  {
                    "param": "Target Dead",
                    "op": "false"
                  }
                ]
              }
            },
            {
              "from": "Chase",
              "to": "Attack",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Distance",
                    "op": "lt",
                    "value": 1.6
                  },
                  {
                    "param": "Height",
                    "op": "lt",
                    "value": 1
                  },
                  {
                    "param": "Height",
                    "op": "gt",
                    "value": -1
                  },
                  {
                    "param": "Attack Ready",
                    "op": "true"
                  }
                ]
              }
            },
            {
              "from": "Attack",
              "to": "Chase",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "Attacking",
                    "op": "false"
                  }
                ]
              },
              "minDwell": 0.2
            },
            {
              "from": "Chase",
              "to": "Return",
              "condition": {
                "op": "or",
                "children": [
                  {
                    "param": "Target Dead",
                    "op": "true"
                  },
                  {
                    "param": "From Home",
                    "op": "gt",
                    "value": 24
                  }
                ]
              }
            },
            {
              "from": "Chase",
              "to": "Search",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "In Sight",
                    "op": "false"
                  },
                  {
                    "param": "Since Seen",
                    "op": "gt",
                    "value": 1
                  }
                ]
              },
              "minDwell": 0.5
            },
            {
              "from": "Search",
              "to": "Return",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "State Time",
                    "op": "gt",
                    "value": 4
                  }
                ]
              }
            },
            {
              "from": "Return",
              "to": "Patrol",
              "condition": {
                "op": "and",
                "children": [
                  {
                    "param": "From Home",
                    "op": "lt",
                    "value": 1
                  }
                ]
              }
            }
          ]
        },
        "brain": "machine",
        "brainId": "0f8ca6d08a25dabb8f45c7cd482c6333"
      }
    ],
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "255923d251c6cb5c818802af7ebda4da",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "characterBody2D": {
      "size": [0.8, 1.8],
      "layer": 32,
      "movement": "walk",
      "walkSpeed": 4.2,
      "runSpeed": 4.2,
      "acceleration": 80,
      "deceleration": 100,
      "airControl": 0.7,
      "jumpHeight": 3.6,
      "jumpTimeToApex": 0.4,
      "fallGravityMultiplier": 1.7,
      "maxFallSpeed": 24,
      "coyoteSeconds": 0.1,
      "jumpBufferSeconds": 0.12,
      "stepHeight": 0.45,
      "flipSprites": true
    },
    "scriptVars": {
      "maxHealth": 3,
      "health": 3,
      "contactDamage": 1,
      "attackCooldown": 1.1,
      "knockback": 7,
      "knockup": 4,
      "hurtSeconds": 0.35,
      "reward": 2
    }
  },
  "textureIds": [],
  "scripts": {
    "90d9ac2ad007e4d2123ca759b4832f2b": "import { AnimatedSpriteNode, CharacterBody2DNode, ControllerNode, Node, TriggerNode } from 'cleo'\nimport type { Camera2DNode } from 'cleo'\nimport { find, child, attribute, animAction, onEnter } from 'cleo/decorators'\nimport type DuskPlayer from '@/Characters/Warrior/Scripts/DuskPlayer'\n\n/**\n * Duskwell -- a Ruin Guard: the knight of the Pixel Platformer set, gone dark. Attach to a walking\n * Character Body 2D whose children are `Sprite` (the knight's clips, its state machine playing idle / run /\n * jump / fall / land from the body), `Blade` (an Area 2D the attack frames switch on) and, last, its `Guard\n * Brain` AI Controller.\n *\n * The brain decides what the guard does (the Guard Brain asset): walk its route, chase the player it sees\n * across the 2D navigation -- jumping between platforms where the path says --, attack when close and\n * level, search where it lost the player, walk home. This script does what a goal cannot: the swing, the\n * hurt and the death, and it publishes the facts the brain reads, as fields: `attackReady`, `isAttacking`,\n * `isHurt`, `isDead`, `targetDead`, `distanceFromHome`.\n *\n * The player's script reads `contactDamage` from the Blade's owner, so the Blade hurts the player while\n * the swing has it switched on.\n */\nexport default class DuskGuard extends CharacterBody2DNode {\n  @attribute\n  public maxHealth: number = 3\n  @attribute\n  public health: number = 3\n  @attribute\n  public contactDamage: number = 1\n  /** Seconds between swings. */\n  @attribute\n  public attackCooldown: number = 1.1\n  /** A sword hit's push away, and up. */\n  @attribute\n  public knockback: number = 7\n  @attribute\n  public knockup: number = 4\n  /** Seconds a hit staggers it. */\n  @attribute\n  public hurtSeconds: number = 0.35\n  /** Diamonds it drops. */\n  @attribute\n  public reward: number = 2\n\n  @child('Sprite')\n  private _sprite: AnimatedSpriteNode = null\n  @child('Blade')\n  private _blade: TriggerNode = null\n  @child('Guard Brain')\n  private _brain?: ControllerNode\n  @find('Player')\n  private _player?: DuskPlayer\n  @find('Camera')\n  private _camera?: Camera2DNode\n  private _home: [number, number] = [0, 0]\n  private _attacking: boolean = false\n  private _attackLeft: number = 0\n  private _cooldownLeft: number = 0\n  private _hurtLeft: number = 0\n  private _dead: boolean = false\n  private _deadLeft: number = 0\n\n  onStart() {\n    this._home = [this.position[0], this.position[1]]\n    // Where Return walks back to: the brain's goal point, read when a state targets 'point'.\n    if (this._brain) this._brain.goalPoint = [this._home[0], this._home[1], 0]\n    this.health = this.maxHealth\n  }\n\n  public get attackReady(): boolean { return !this._attacking && this._cooldownLeft <= 0 && this.isGrounded && !this._dead }\n  public get isAttacking(): boolean { return this._attacking }\n  public get isHurt(): boolean { return this._hurtLeft > 0 }\n  public get isDead(): boolean { return this._dead }\n  public get targetDead(): boolean { return this._player?.isDead === true }\n  public get distanceFromHome(): number {\n    return Math.hypot(this.position[0] - this._home[0], this.position[1] - this._home[1])\n  }\n\n  onUpdate(delta: number) {\n    this._cooldownLeft = Math.max(0, this._cooldownLeft - delta)\n    this._hurtLeft = Math.max(0, this._hurtLeft - delta)\n    if (this._sprite) this._sprite.opacity = this._hurtLeft > 0 && Math.floor(this._hurtLeft * 20) % 2 === 0 ? 0.4 : 1\n    if (this._dead) {\n      this._deadLeft -= delta\n      if (this._deadLeft <= 0) this.remove()\n      return\n    }\n    if (this._attacking) {\n      this._attackLeft -= delta\n      if (this._attackLeft <= 0) this._attacking = false\n    }\n    // The brain's Attack state is the cue; the swing is ours.\n    if (this._brain?.behaviorState === 'Attack' && this.attackReady) this._swing()\n  }\n\n  private _swing() {\n    const p = this._player\n    if (p) this.facing = p.worldPosition[0] - this.worldPosition[0]\n    this._attacking = true\n    this._attackLeft = 0.75\n    this._cooldownLeft = this.attackCooldown\n    this._attackClip()\n  }\n\n  // ----- the sprite: commands sent down to it (animator:*), never a call on it ------------------------\n\n  @animAction('attack', { restart: true })\n  private _attackClip(): void {}\n\n  @animAction('dead', { restart: true })\n  private _deadClip(): void {}\n\n  onAnimationFinished(clip: string) {\n    if (clip === 'attack') {\n      this._attacking = false\n      // Back on the sprite's state machine (idle, run).\n      this.dispatchDown('animator:Resume')\n    }\n  }\n\n  /** A hurt or dead guard's motion is its own: the knock-back's arc, slowed along the ground. */\n  onMove2D(dt: number): boolean {\n    if (this._hurtLeft <= 0 && !this._dead) return false\n    if (this.isGrounded) {\n      const v = this.velocity2D\n      const step = this.deceleration * dt\n      v[0] = v[0] > 0 ? Math.max(0, v[0] - step) : Math.min(0, v[0] + step)\n    }\n    return true\n  }\n\n  /** The player's sword, while a swing has it switched on. */\n  @onEnter('Sword')\n  private _struck(sword: Node) {\n    if (!this._dead) this.takeHit(1, sword)\n  }\n\n  public takeHit(damage: number, from: Node | null) {\n    if (this._dead) return\n    this.health -= damage\n    const away = from ? Math.sign(this.worldPosition[0] - from.worldPosition[0]) || 1 : 1\n    this.velocity2D[0] = away * this.knockback\n    this.velocity2D[1] = this.knockup\n    this._attacking = false\n    this._hurtLeft = this.hurtSeconds\n    this._camera?.shake(0.12, 0.15)\n    if (this.health > 0) return\n    this._dead = true\n    this._deadLeft = 1.6\n    this._deadClip()\n    if (this._blade) this._blade.enabled = false\n    this._player?.collect('diamond', this.reward)\n  }\n}\n"
  }
}
