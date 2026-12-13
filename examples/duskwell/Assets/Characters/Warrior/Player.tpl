{
  "id": "ea6e6d96f3c9483a66a43a641e8709af",
  "name": "Player",
  "nodeJson": {
    "id": "c03ebb72fe7a868849eaf9721d5f5c35",
    "name": "Player",
    "type": "characterBody2D",
    "position": [4.5, 4, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "6a5fc341247a735a7a306ac7455c94f8",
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
          "tilesetId": "9a8bc653fa28cf67cc2b78a1cb5eeb6f",
          "tileset": {
            "id": "9a8bc653fa28cf67cc2b78a1cb5eeb6f",
            "textureId": "warrior.png",
            "imageWidth": 945,
            "imageHeight": 945,
            "tileWidth": 135,
            "tileHeight": 135,
            "margin": 0,
            "spacing": 0,
            "columns": 7,
            "rows": 7,
            "pixelsPerUnit": 16,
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
          "lit": true,
          "sortingOrder": 2,
          "pivot": [0.49, 0.362962962962963]
        },
        "animation": {
          "frames": [],
          "frameSource": "node",
          "fps": 10,
          "loop": true
        },
        "animationSet": {
          "id": "f1df93edd952b7979dd22aa2704aca33",
          "name": "Warrior",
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
                },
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
                }
              ],
              "fps": 10,
              "loop": "loop"
            },
            {
              "name": "run",
              "frames": [
                {
                  "tile": 10
                },
                {
                  "tile": 11
                },
                {
                  "tile": 12,
                  "events": [
                    "step"
                  ]
                },
                {
                  "tile": 13
                },
                {
                  "tile": 14
                },
                {
                  "tile": 15,
                  "events": [
                    "step"
                  ]
                }
              ],
              "fps": 12,
              "loop": "loop"
            },
            {
              "name": "jump",
              "frames": [
                {
                  "tile": 16
                },
                {
                  "tile": 17
                }
              ],
              "fps": 8,
              "loop": "once"
            },
            {
              "name": "fall",
              "frames": [
                {
                  "tile": 18
                },
                {
                  "tile": 19
                }
              ],
              "fps": 8,
              "loop": "loop"
            },
            {
              "name": "attack1",
              "frames": [
                {
                  "tile": 20
                },
                {
                  "tile": 21
                },
                {
                  "tile": 22,
                  "events": [
                    "swing"
                  ],
                  "hitboxes": [
                    {
                      "area": "Sword",
                      "rect": [1.6, 1.3, 2.8, 2]
                    }
                  ]
                },
                {
                  "tile": 23
                }
              ],
              "fps": 14,
              "loop": "once"
            },
            {
              "name": "attack2",
              "frames": [
                {
                  "tile": 24
                },
                {
                  "tile": 25
                },
                {
                  "tile": 26,
                  "events": [
                    "swing"
                  ],
                  "hitboxes": [
                    {
                      "area": "Sword",
                      "rect": [1.6, 1.3, 2.8, 2]
                    }
                  ]
                },
                {
                  "tile": 27
                }
              ],
              "fps": 14,
              "loop": "once"
            },
            {
              "name": "attack3",
              "frames": [
                {
                  "tile": 28
                },
                {
                  "tile": 29
                },
                {
                  "tile": 30
                },
                {
                  "tile": 31,
                  "events": [
                    "swing"
                  ],
                  "hitboxes": [
                    {
                      "area": "Sword",
                      "rect": [1.9, 1.9, 3.6, 3.4]
                    }
                  ]
                },
                {
                  "tile": 32
                }
              ],
              "fps": 12,
              "loop": "once"
            },
            {
              "name": "hurt",
              "frames": [
                {
                  "tile": 33
                },
                {
                  "tile": 34
                },
                {
                  "tile": 35
                }
              ],
              "fps": 12,
              "loop": "once"
            },
            {
              "name": "death",
              "frames": [
                {
                  "tile": 36
                },
                {
                  "tile": 37
                },
                {
                  "tile": 38
                },
                {
                  "tile": 39
                },
                {
                  "tile": 40
                },
                {
                  "tile": 41
                },
                {
                  "tile": 42
                },
                {
                  "tile": 43
                },
                {
                  "tile": 44
                }
              ],
              "fps": 10,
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
                "name": "attack1",
                "clip": "attack1"
              },
              {
                "name": "attack2",
                "clip": "attack2"
              },
              {
                "name": "attack3",
                "clip": "attack3"
              },
              {
                "name": "hurt",
                "clip": "hurt"
              },
              {
                "name": "death",
                "clip": "death"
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
                      "value": 0.6,
                      "hysteresis": 0.4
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
                  "value": 0.6,
                  "hysteresis": 0.4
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
                "from": "jump",
                "to": "idle",
                "condition": {
                  "param": "landed",
                  "op": "trigger"
                }
              },
              {
                "from": "fall",
                "to": "idle",
                "condition": {
                  "param": "grounded",
                  "op": "true"
                }
              },
              {
                "from": "attack1",
                "to": "idle",
                "exitTime": 1
              },
              {
                "from": "attack2",
                "to": "idle",
                "exitTime": 1
              },
              {
                "from": "attack3",
                "to": "idle",
                "exitTime": 1
              },
              {
                "from": "hurt",
                "to": "idle",
                "exitTime": 1
              }
            ]
          }
        },
        "animationSetId": "f1df93edd952b7979dd22aa2704aca33"
      },
      {
        "id": "f00dc3a1f779f5c0704330d352b39f02",
        "name": "Sword",
        "type": "trigger",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "sensor": {
          "shapes": [],
          "size": [2.8, 2],
          "offset": [0, 0],
          "layer": 64,
          "mask": 32,
          "detectTriggers": false,
          "continuous": false,
          "enabled": false
        }
      },
      {
        "id": "361c03fbd199a9266c83bfb97bc11964",
        "name": "Player Controller",
        "type": "controller",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "controlledId": "c03ebb72fe7a868849eaf9721d5f5c35",
        "aimSourceId": null,
        "navMeshId": null,
        "controlSource": "player",
        "moveAction": "Move",
        "lookAction": "",
        "jumpAction": "Jump",
        "sprintAction": "",
        "crouchAction": "",
        "aimSource": "world",
        "driveAimTarget": false,
        "goal": "idle",
        "targetKey": "target",
        "goalPoint": [0, 0, 0],
        "steering": {
          "maxSpeed": 3,
          "arriveRadius": 0.4,
          "slowRadius": 2.5,
          "standoff": 2,
          "wanderRadius": 1.2,
          "wanderDistance": 2.5,
          "wanderJitter": 90,
          "separationRadius": 1.5,
          "avoidDistance": 0,
          "avoidStrength": 1.5
        },
        "routeName": "",
        "flockRadius": 6,
        "separationWeight": 1.5,
        "alignmentWeight": 1,
        "cohesionWeight": 0.8,
        "perception": {
          "fieldOfView": 120,
          "range": 20,
          "memorySpan": 5,
          "reactionTime": 0.25
        },
        "eyeHeight": 1.6,
        "autoAcquire": true,
        "repath": {
          "interval": 0.5,
          "targetDrift": 1.5
        },
        "waypointRadius": 0.5,
        "whiskerCount": 3,
        "whiskerSpread": 60,
        "brain": "machine"
      },
      {
        "id": "d25dbbc5-7001-4846-8b68-a0418fbce4de",
        "name": "Light",
        "type": "light",
        "position": [0, 1, 3],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "lightType": "point",
        "light": {
          "unit": "photometric",
          "color": [1, 1, 1],
          "intensity": 1200,
          "range": 10,
          "sourceRadius": 0.1,
          "legacyFalloff": false
        },
        "castShadows": true,
        "bake": true
      }
    ],
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "295122bc3e341caaf8810047f94917cc",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "characterBody2D": {
      "size": [1, 2.2],
      "layer": 16,
      "movement": "walk",
      "walkSpeed": 8,
      "runSpeed": 12,
      "acceleration": 80,
      "deceleration": 100,
      "airControl": 0.7,
      "jumpHeight": 3.4,
      "jumpTimeToApex": 0.36,
      "fallGravityMultiplier": 1.7,
      "maxFallSpeed": 24,
      "coyoteSeconds": 0.1,
      "jumpBufferSeconds": 0.12,
      "stepHeight": 0.45,
      "flipSprites": true
    },
    "scriptVars": {
      "maxHealth": 5,
      "health": 5,
      "diamonds": 0,
      "invulnerableSeconds": 1.1,
      "hurtSeconds": 0.3,
      "knockback": 9,
      "knockup": 7,
      "attackRunSpeed": 1.5,
      "comboWindow": 0.35,
      "killY": -4,
      "deathSeconds": 1.8,
      "hasDoubleJump": false,
      "hasDash": false,
      "hasWallJump": false,
      "airJumps": 1,
      "airJumpHeight": 0.85,
      "jumpCut": 0.45,
      "dashSpeed": 22,
      "dashTime": 0.2,
      "dashCooldown": 0.35,
      "airDashes": 1,
      "wallSlideSpeed": 3,
      "wallJumpX": 9,
      "wallJumpY": 12,
      "wallJumpLock": 0.16
    }
  },
  "textureIds": [],
  "scripts": {
    "c03ebb72fe7a868849eaf9721d5f5c35": "import { AnimatedSpriteNode, CharacterBody2DNode, Game, Input, Node } from 'cleo'\nimport type { Camera2DNode } from 'cleo'\nimport { save, child, find, attribute, animAction, animParam, animTrigger, eventDispatch, observable, onAction, onEnter, onExit } from 'cleo/decorators'\n\n/**\n * Duskwell -- the player: the warrior of the Medieval Warrior pack. Attach to the `Player` Character Body 2D;\n * its children are `Sprite` (the animation set, whose state machine plays idle / run / jump / fall on its\n * own), `Sword` (the Area 2D the attack frames switch on) and, last, the `Player Controller` that reads Move\n * and Jump into the body's intent -- so the engine runs and jumps it, as a 3D Character's controller does.\n *\n * Everything that makes it THIS game's warrior is here, the way the 3D examples add a roll or a sprint over\n * the engine's walking:\n *   * the moves a metroidvania hands out -- a double jump, a dash, a wall slide and wall jump -- each off\n *     until its pickup (`hasDoubleJump`, `hasDash`, `hasWallJump`), and a jump cut (let go early for a hop).\n *     They run in `onMove2D`, every physics substep, so a dash covers the same distance at any frame rate.\n *   * a three-hit combo on Attack -- press again during a swing, or just after it, for the next.\n *   * health, a hurt knock-back with a moment of invulnerability, death, and a respawn at the last lamp.\n * Pickups call `collect(kind)`; checkpoints call `setRespawn(x, y)`.\n *\n * It shows nothing itself. What the HUD shows it hears as events: `dusk:PlayerReady` once as the game starts\n * (health, the most, diamonds), `dusk:HealthChanged` and `dusk:DiamondsChanged` as they change, and\n * `dusk:Collected` with each pickup's `{ kind, amount }`.\n *\n * Anything that hurts on touch has an Area 2D that sees the player's layer, under a node with a\n * `contactDamage` field (a bat's `Bite`, a guard's `Blade`). Falling below `killY` costs the whole health.\n */\nexport default class DuskPlayer extends CharacterBody2DNode {\n  @attribute\n  public maxHealth: number = 5\n  @observable('dusk:HealthChanged')\n  @attribute\n  public health: number = 5\n  @save\n  @observable('dusk:DiamondsChanged')\n  @attribute\n  public diamonds: number = 0\n  /** Seconds of invulnerability after a hit, the sprite flickering. */\n  @attribute\n  public invulnerableSeconds: number = 1.1\n  /** Seconds the controls are taken away by a hit. */\n  @attribute\n  public hurtSeconds: number = 0.3\n  /** The knock-back of a hit: away, and up. */\n  @attribute\n  public knockback: number = 9\n  @attribute\n  public knockup: number = 7\n  /** Running speed while a swing is on: a swing commits. */\n  @attribute\n  public attackRunSpeed: number = 1.5\n  /** Seconds after a swing ends in which a press still chains the next one. */\n  @attribute\n  public comboWindow: number = 0.35\n  /** Below this the player has fallen out of the world (the map's bottom edge is y = 0). */\n  @attribute\n  public killY: number = -4\n  /** Seconds the death plays before the respawn. */\n  @attribute\n  public deathSeconds: number = 1.8\n\n  // --- the moves, found over the game (kept by a save) ---------------------------------------------------\n  @save\n  @attribute('Moves')\n  public hasDoubleJump: boolean = false\n  @save\n  @attribute('Moves')\n  public hasDash: boolean = false\n  @save\n  @attribute('Moves')\n  public hasWallJump: boolean = false\n  /** Jumps in the air before landing again, with the double jump, and their height as a share of a jump's. */\n  @attribute('Moves')\n  public airJumps: number = 1\n  @attribute('Moves')\n  public airJumpHeight: number = 0.85\n  /** Letting go of jump while still rising keeps this share of the speed: a tap is a hop. */\n  @attribute('Moves')\n  public jumpCut: number = 0.45\n  /** The dash: speed, seconds, seconds before the next, and dashes in the air before landing. */\n  @attribute('Moves')\n  public dashSpeed: number = 22\n  @attribute('Moves')\n  public dashTime: number = 0.2\n  @attribute('Moves')\n  public dashCooldown: number = 0.35\n  @attribute('Moves')\n  public airDashes: number = 1\n  /** The fastest slide down a wall pressed into; a wall jump's push away and up; seconds the push holds. */\n  @attribute('Moves')\n  public wallSlideSpeed: number = 3\n  @attribute('Moves')\n  public wallJumpX: number = 9\n  @attribute('Moves')\n  public wallJumpY: number = 12\n  @attribute('Moves')\n  public wallJumpLock: number = 0.16\n\n  @child('Sprite')\n  private _sprite: AnimatedSpriteNode = null\n  /** The camera that follows the player: snapped to it after a respawn, shaken by a hit. */\n  @find('Camera')\n  private _camera?: Camera2DNode\n  private _baseWalk: number = 8\n  private _baseMaxFall: number = 24\n  /** The swing of the combo on now or last (1..3), 0 when the combo is over. */\n  private _combo: number = 0\n  private _swinging: boolean = false\n  private _queued: boolean = false\n  private _graceLeft: number = 0\n  private _hurtLeft: number = 0\n  private _invulnLeft: number = 0\n  private _dead: boolean = false\n  private _deathLeft: number = 0\n  /** The last lamp's spot: where a death, and a loaded game, put the player. */\n  @save\n  private _respawn: [number, number] = [0, 0]\n  private _touching: Node[] = []\n  // The moves' memory, kept per substep in onMove2D.\n  private _jumpHeld: boolean = false\n  private _dashPress: number = 0\n  private _airJumpsLeft: number = 0\n  private _airDashesLeft: number = 0\n  private _dashLeft: number = 0\n  private _dashDir: number = 1\n  private _dashCooldownLeft: number = 0\n  private _wallLockLeft: number = 0\n  private _wallLockDir: number = 0\n  private _rising: boolean = false\n  private _engineJumpSeen: boolean = false\n  private _wallSliding: boolean = false\n\n  onStart() {\n    this._baseWalk = this.walkSpeed\n    this._baseMaxFall = this.maxFallSpeed\n    // A loaded game starts at the last lamp the save knew (`_respawn` is @save); a new one where the\n    // player stands, which is then the first respawn point.\n    if (this.wasRestored) {\n      this.teleport(this._respawn[0], this._respawn[1])\n      this._camera?.snapToTarget()\n    } else {\n      this._respawn = [this.position[0], this.position[1]]\n    }\n    this.health = this.maxHealth\n    this._ready()\n  }\n\n  /** How the player starts (`dusk:PlayerReady`): what the HUD shows first. Every listener is bound by now. */\n  @eventDispatch('dusk:PlayerReady')\n  private _ready() {\n    return { health: this.health, maxHealth: this.maxHealth, diamonds: this.diamonds }\n  }\n\n  public get isDead(): boolean { return this._dead }\n  public get isDashing(): boolean { return this._dashLeft > 0 }\n  public get isWallSliding(): boolean { return this._wallSliding }\n\n  /** Dash: kept a moment, so a press just before the dash is ready still dashes (onMove2D spends it). */\n  @onAction('Dash')\n  private _dashPressed() { this._dashPress = 0.12 }\n\n  /** Attack: a swing, or the next of the combo. Not while hurt or dead: the controls are taken away. */\n  @onAction('Attack')\n  private _attackPressed() {\n    if (!this._dead && this._hurtLeft <= 0) this._attack()\n  }\n\n  /**\n   * Once a frame, after the Player Controller wrote this frame's intent and before the 2D physics moves the\n   * body: whether Jump is held (the jump cut), and the controls taken away while hurt or dead.\n   */\n  onUpdate(delta: number) {\n    this._jumpHeld = Input.pressed('Jump')\n    if (this._dead) {\n      this._deathLeft -= delta\n      this._lockControls()\n      if (this._deathLeft <= 0) this.respawn()\n      return\n    }\n    this._invulnLeft = Math.max(0, this._invulnLeft - delta)\n    if (this._hurtLeft > 0) {\n      this._hurtLeft -= delta\n      this._lockControls()\n    }\n    if (this._sprite) this._sprite.opacity = this._invulnLeft > 0 && Math.floor(this._invulnLeft * 16) % 2 === 0 ? 0.35 : 1\n\n    if (this._graceLeft > 0) {\n      this._graceLeft -= delta\n      if (this._graceLeft <= 0) this._combo = 0\n    }\n    this.walkSpeed = this._swinging && this.isGrounded ? this.attackRunSpeed : this._baseWalk\n\n    // Whatever hurts on touch, while it still touches (a hit does nothing while invulnerable).\n    for (const n of this._touching) {\n      const owner = (n.parent as any) ?? null\n      const damage = (owner?.contactDamage ?? (n as any).contactDamage ?? 0) as number\n      if (damage > 0 && !owner?.isDead) this.takeHit(damage, n)\n    }\n    if (this.position[1] < this.killY) this.takeHit(this.maxHealth, null)\n  }\n\n  /** No steering and no jumps: the knock-back or the fall plays out. */\n  private _lockControls() {\n    const intent = this.drive()\n    intent.move[0] = 0\n    intent.move[1] = 0\n    intent.requests.jump = 0\n    this._dashPress = 0\n  }\n\n  /**\n   * Every physics substep, before the engine steers: this game's moves. Returning true owns the substep --\n   * the engine's running and jumping skip it -- which is what a dash, a knock-back and a death do.\n   */\n  onMove2D(dt: number, _substep: number): boolean {\n    const v = this.velocity2D\n    const grounded = this.isGrounded\n    // Landing refills what the air spends.\n    if (grounded) {\n      this._airJumpsLeft = this.hasDoubleJump ? Math.max(0, Math.floor(this.airJumps)) : 0\n      this._airDashesLeft = Math.max(0, Math.floor(this.airDashes))\n      this._rising = false\n    }\n    this._dashCooldownLeft = Math.max(0, this._dashCooldownLeft - dt)\n    this._wallLockLeft = Math.max(0, this._wallLockLeft - dt)\n    this._dashPress = Math.max(0, this._dashPress - dt)\n\n    // Hurt or dead: the knock-back's arc, slowed along the ground.\n    if (this._dead || this._hurtLeft > 0) {\n      if (grounded) v[0] = this._toward(v[0], 0, this.deceleration * dt)\n      return true\n    }\n\n    const steer = this.intent.move[0]\n    // --- the dash: a straight burst that holds its height and ends early on a wall ------------------------\n    if (this._dashPress > 0 && this.hasDash && this._dashLeft <= 0 && this._dashCooldownLeft <= 0\n        && (grounded || this._airDashesLeft > 0)) {\n      if (!grounded) this._airDashesLeft--\n      this._dashPress = 0\n      this._dashLeft = this.dashTime\n      this._dashDir = steer > 0.2 ? 1 : steer < -0.2 ? -1 : this.facing\n      this.facing = this._dashDir\n      this._dashCooldownLeft = this.dashCooldown\n      this._rising = false\n      this.gravityScale = 0\n      this._dashed()\n    }\n    if (this._dashLeft > 0) {\n      this._dashLeft = Math.max(0, this._dashLeft - dt)\n      if (this._dashDir > 0 ? this.contacts.wallRight : this.contacts.wallLeft) this._dashLeft = 0\n      v[0] = this._dashLeft > 0 ? this._dashDir * this.dashSpeed : this._dashDir * this._baseWalk\n      v[1] = 0\n      if (this._dashLeft <= 0) this.gravityScale = 1\n      this._dashing = this._dashLeft > 0\n      return true\n    }\n\n    // Just after a wall jump, steering back into that wall is ignored: the push away has to land first.\n    if (this._wallLockLeft > 0 && Math.sign(steer) === this._wallLockDir) this.drive().move[0] = 0\n\n    // --- the wall slide: pressing into a wall while falling ------------------------------------------\n    const pressing = (steer > 0.2 && this.contacts.wallRight) || (steer < -0.2 && this.contacts.wallLeft)\n    this._wallSliding = this.hasWallJump && !grounded && pressing && v[1] <= 0\n    this.maxFallSpeed = this._wallSliding ? this.wallSlideSpeed : this._baseMaxFall\n    this._slidingParam = this._wallSliding\n\n    // --- the jumps the engine does not make: off a wall, and in the air --------------------------------\n    if (this.jumpRequested && !this.canJump) {\n      const wall = this.onWall\n      if (this.hasWallJump && wall !== 0) {\n        this.consumeJump()\n        const away = -wall\n        v[0] = away * this.wallJumpX\n        v[1] = this.wallJumpY\n        this.facing = away\n        this._wallLockLeft = this.wallJumpLock\n        this._wallLockDir = -away\n        this._rising = true\n        this._wallSliding = false\n        this.drive().move[0] = 0\n        this._jumped()\n      } else if (this._airJumpsLeft > 0) {\n        this.consumeJump()\n        this._airJumpsLeft--\n        v[1] = this.jumpSpeed * Math.sqrt(Math.max(0, this.airJumpHeight))\n        this._rising = true\n        this._jumped()\n      }\n    }\n    // The engine's own jump, from the ground, is a rise too (seen once: the flag holds for the frame).\n    if (this.justJumped) {\n      if (!this._engineJumpSeen && v[1] > 0) this._rising = true\n      this._engineJumpSeen = true\n    } else this._engineJumpSeen = false\n\n    // Letting go while rising cuts the jump: the height follows how long it is held.\n    if (this._rising && !this._jumpHeld && v[1] > 0) {\n      v[1] *= this.jumpCut\n      this._rising = false\n    }\n    if (v[1] <= 0) this._rising = false\n    return false\n  }\n\n  private _toward(current: number, target: number, step: number): number {\n    return current < target ? Math.min(target, current + step) : Math.max(target, current - step)\n  }\n\n  private _attack() {\n    if (!this._sprite) return\n    // A press during a swing chains the next one when this one ends.\n    if (this._swinging) {\n      if (this._combo < 3) this._queued = true\n      return\n    }\n    // Just after one, it chains at once; otherwise the combo starts over.\n    this._swing(this._graceLeft > 0 && this._combo < 3 ? this._combo + 1 : 1)\n  }\n\n  private _swing(n: number) {\n    this._combo = n\n    this._swinging = true\n    this._queued = false\n    this._graceLeft = 0\n    this._swingClip(n)\n  }\n\n  // ----- the sprite: commands sent down to it (animator:*), never a call on it ------------------------\n\n  /** The sprite machine's `dashed` trigger. */\n  @animTrigger('dashed')\n  private _dashed(): void {}\n\n  /** The sprite machine's `jumped` trigger: a wall jump, an air jump. */\n  @animTrigger('jumped')\n  private _jumped(): void {}\n\n  /** The sprite machine's `dashing` and `wallSliding`: only a change is sent, however often they are set. */\n  @animParam('dashing')\n  private _dashing: boolean = false\n  @animParam('wallSliding')\n  private _slidingParam: boolean = false\n\n  /** Swing `n` of the combo: its clip, played from the start. */\n  @animAction()\n  private _swingClip(n: number) {\n    return { clip: 'attack' + n, restart: true }\n  }\n\n  @animAction('hurt', { restart: true })\n  private _hurtClip(): void {}\n\n  @animAction('death', { restart: true })\n  private _deathClip(): void {}\n\n  /** Back on its state machine after a clip it was told to play. */\n  private _resume(): void {\n    this.dispatchDown('animator:Resume')\n  }\n\n  private _endCombo() {\n    this._combo = 0\n    this._swinging = false\n    this._queued = false\n    this._graceLeft = 0\n  }\n\n  onAnimationFinished(clip: string) {\n    if (clip === 'hurt' && !this._dead) this._resume()\n    if (!clip.startsWith('attack') || !this._swinging) return\n    this._swinging = false\n    if (this._queued && this._combo < 3) this._swing(this._combo + 1)\n    else if (this._combo < 3) this._graceLeft = this.comboWindow\n    else this._endCombo()\n  }\n\n  /** Whatever the body overlaps, kept while it does: onUpdate asks each for its contact damage. */\n  @onEnter()\n  private _touched(other: Node) {\n    if (!this._touching.includes(other)) this._touching.push(other)\n  }\n\n  @onExit()\n  private _untouched(other: Node) {\n    const i = this._touching.indexOf(other)\n    if (i >= 0) this._touching.splice(i, 1)\n  }\n\n  /** A hit for `damage` from `from` (or the world): knock-back, invulnerability, or death. */\n  public takeHit(damage: number, from: Node | null) {\n    if (this._dead || this._invulnLeft > 0) return\n    this.health = Math.max(0, this.health - damage)\n    this._camera?.shake(0.25, 0.25)\n    Game.hitStop(0.06)\n    this._endCombo()\n    this._dashLeft = 0\n    this.gravityScale = 1\n    if (this.health <= 0) { this._die(); return }\n    this._invulnLeft = this.invulnerableSeconds\n    this._hurtLeft = this.hurtSeconds\n    const away = from ? Math.sign(this.worldPosition[0] - from.worldPosition[0]) || -this.facing : -this.facing\n    this.velocity2D[0] = away * this.knockback\n    this.velocity2D[1] = this.knockup\n    this._hurtClip()\n  }\n\n  private _die() {\n    this._dead = true\n    this._deathLeft = this.deathSeconds\n    this._deathClip()\n  }\n\n  /** Back at the last checkpoint, whole. */\n  public respawn() {\n    this._dead = false\n    this._hurtLeft = 0\n    this.health = this.maxHealth\n    this._invulnLeft = this.invulnerableSeconds\n    this.teleport(this._respawn[0], this._respawn[1])\n    this._resume()\n    this._camera?.snapToTarget()\n  }\n\n  public setRespawn(x: number, y: number) {\n    this._respawn = [x, y]\n  }\n\n  public heal(amount: number) {\n    this.health = Math.min(this.maxHealth, this.health + amount)\n  }\n\n  /** A pickup: a diamond, a heart, or one of the movement abilities. `dusk:Collected` tells the HUD which. */\n  @eventDispatch('dusk:Collected')\n  public collect(kind: string, amount: number = 1) {\n    if (kind === 'diamond') this.diamonds += amount\n    else if (kind === 'heart') this.heal(amount)\n    else if (kind === 'dash') this.hasDash = true\n    else if (kind === 'doubleJump') this.hasDoubleJump = true\n    else if (kind === 'wallJump') this.hasWallJump = true\n    return { kind, amount }\n  }\n}\n"
  }
}
