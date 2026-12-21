{
  "id": "e70db16c95738883ad6a60e5221059ea",
  "name": "Walkthrough Visitor",
  "nodeJson": {
    "id": "93ce7bce1a1b01cb47d81f9a1d4f2529",
    "name": "Walkthrough Visitor",
    "type": "collider",
    "position": [0, 0.05000000074505806, -6],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "1bff4f747ba09e09f702736e55fd15db",
        "name": "Character",
        "type": "character",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [
          {
            "id": "356537bc70a1a61b75c875966d6dda85",
            "name": "View",
            "type": "cameraRig",
            "position": [0, 1.600000023841858, 0],
            "rotation": [0, 0, 0],
            "scale": [1, 1, 1],
            "children": [
              {
                "id": "8b20c9c2f0a73d2b9e77908cabae166d",
                "name": "camera",
                "type": "camera",
                "position": [0, 0, 0],
                "rotation": [0, 0, 0],
                "scale": [1, 1, 1],
                "children": [],
                "variables": {},
                "spawnOnStart": true,
                "camera": {
                  "type": "perspective",
                  "fov": 70,
                  "near": 0.1,
                  "far": 100,
                  "left": -1,
                  "right": 1,
                  "bottom": -1,
                  "top": 1
                },
                "active": true,
                "screenMaterials": []
              }
            ],
            "variables": {
              "__scriptId": {
                "type": "string",
                "value": "8dfdb825c6329b297f18d63d14d1ed44",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "followId": null,
            "lookAtId": null,
            "cameraNodeId": null,
            "followOffset": [0, 1.600000023841858, 0],
            "followSpace": "world",
            "followDamping": [0, 0, 0],
            "followDampingSpace": "world",
            "aimMode": "orbit",
            "lookAtOffset": [0, 1.600000023841858, 0],
            "aimDamping": 0.1,
            "yaw": 0,
            "pitch": 0,
            "yawSensitivity": 0.2,
            "pitchSensitivity": 0.2,
            "invertPitch": false,
            "yawMin": null,
            "yawMax": null,
            "pitchMin": -85,
            "pitchMax": 85,
            "armLength": 0,
            "socketOffset": [0, 0, 0],
            "fovEnabled": true,
            "fov": 70,
            "fovDamping": 0.2,
            "cameraFov": 60,
            "collisionEnabled": false,
            "collisionRadius": 0.2,
            "collisionMinRatio": 0.05,
            "collisionPullTime": 0,
            "collisionReturnTime": 0.35,
            "collisionIgnoreIds": [],
            "collisionLayers": -13,
            "seeThroughLayers": 4,
            "ditherRadius": 1,
            "ditherStrength": 0.85,
            "shakePositionAmplitude": [0.15000000596046448, 0.15000000596046448, 0.05000000074505806],
            "shakeRotationAmplitude": [1.5, 1.5, 2.5],
            "shakeFrequency": 22,
            "shakeDecay": 1.4,
            "scriptVars": {
              "label": "Walk",
              "liveOnStart": false
            }
          },
          {
            "id": "f57847a5be0874eaf7ba2c5f1c79ae0c",
            "name": "Controller",
            "type": "controller",
            "position": [0, 0, 0],
            "rotation": [0, 0, 0],
            "scale": [1, 1, 1],
            "children": [],
            "variables": {
              "__scriptId": {
                "type": "string",
                "value": "591d2ad8dc226d2910e62aadc30d220b",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "controlledId": "1bff4f747ba09e09f702736e55fd15db",
            "aimSourceId": null,
            "navMeshId": null,
            "controlSource": "player",
            "moveAction": "Move",
            "lookAction": "Look",
            "jumpAction": "Jump",
            "sprintAction": "Sprint",
            "crouchAction": "",
            "aimSource": "controlled",
            "driveAimTarget": true,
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
            "brain": "machine",
            "scriptVars": {
              "walkOnClick": true,
              "floorSlope": 40,
              "arriveWithin": 0.35,
              "homeAction": "View Home",
              "tapAction": "View Select"
            }
          }
        ],
        "variables": {},
        "spawnOnStart": true,
        "walkSpeed": 1.5,
        "runSpeed": 4,
        "jumpSpeed": 4,
        "turnSpeed": 540,
        "turnThreshold": 90,
        "turnReleaseAngle": 10,
        "turnSettleSeconds": 0.12,
        "turnSettleFarSeconds": 0,
        "directionSmoothing": 0.12,
        "acceleration": 0,
        "turnFriction": 0,
        "moveDirSource": "input",
        "slopeLimit": 45,
        "airControl": 1,
        "coyoteSeconds": 0.12,
        "jumpBufferSeconds": 0.15,
        "jumpLockoutSeconds": 0.15,
        "facingMode": "aim",
        "driveWithoutController": false
      }
    ],
    "variables": {},
    "spawnOnStart": true,
    "groups": [
      "player"
    ],
    "collider": {
      "mass": 1,
      "linearDamping": 0,
      "angularDamping": 0.25,
      "linearConstraints": [1, 1, 1],
      "angularConstraints": [0, 0, 0],
      "friction": 0,
      "restitution": 0,
      "simulatePhysics": true,
      "groundProbeDistance": 0.12,
      "motionSmoothing": 0,
      "simulationMode": "always",
      "simulationRange": 0,
      "canSleep": false,
      "layer": 1,
      "mask": -1,
      "shapes": [
        {
          "type": "capsule",
          "radius": 0.3,
          "height": 1.8,
          "numSegments": 16,
          "offset": [0, 0.9, 0],
          "rotation": [0, 0, 0]
        }
      ]
    }
  },
  "textureIds": [],
  "scripts": {
    "356537bc70a1a61b75c875966d6dda85": "import { CameraRigNode, Input, type Node } from 'cleo'\nimport { attribute, onEvent } from 'cleo/decorators'\nimport { VIEWER_CAMERA_GROUP, keepMouseFree } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'\n\n/**\n * The visitor's eyes: the first-person camera rig on the Walkthrough Visitor, taking part with the viewer cameras. A\n * viewpoints bar gives it a button, and the view switches to it there (Viewer Events `use`). While the view is looked\n * through another camera, the visitor stands still and its keys are the other camera's.\n */\nexport default class WalkViewNode extends CameraRigNode {\n  /** The name its button shows. */\n  @attribute label = 'Walk'\n  /** Look through it when the scene starts. Off: a viewer camera stays the view until this is chosen. */\n  @attribute liveOnStart = false\n\n  /** Its kind, for its button. */\n  viewerKind = 'walk'\n\n  /** The name its button shows. */\n  get viewerLabel(): string { return this.label || this.name }\n\n  /** Whether the view is looked through it now. */\n  get isLive(): boolean {\n    const cam = this.camera\n    return !!cam && this.scene?.activeCamera?.id === cam.id\n  }\n\n  onStart() {\n    this.addToGroup(VIEWER_CAMERA_GROUP)\n    if (this.liveOnStart) this.use()\n  }\n\n  onUpdate() {\n    // Drag to look, as in a viewer: a click never takes the mouse away (every frame: the host may arm it again).\n    if (this.isLive) keepMouseFree()\n  }\n\n  /** Look through it. */\n  use(): void {\n    const cam = this.camera\n    if (!cam || !this.scene) return\n    cam.active = true\n    this.scene.setActiveCamera(cam)\n  }\n\n  @onEvent('viewer:Use') private _walkOnUse(camera: Node | null) {\n    if (camera && camera.id === this.id) this.use()\n  }\n}\n",
    "f57847a5be0874eaf7ba2c5f1c79ae0c": "import { ControllerNode, Input, type ActionName, type Node } from 'cleo'\nimport { attribute, onEvent } from 'cleo/decorators'\nimport { PointerGesture } from '@/Prefabs/Common Controls/Core/Scripts/Pointer Gesture'\nimport type WalkViewNode from '@/Prefabs/Common Controls/Walkthrough/Scripts/Walk View'\n\ntype V3 = [number, number, number]\n\n/**\n * The visitor's controller: the player walks with the project's Move and Look (drag to look), and a click on the floor\n * walks there by itself, round what is in the way when the scene has a navigation mesh. Any move key, or a drag, takes\n * the walk back. While the view is looked through another camera, the visitor stands still. Home (View Home) puts it\n * back where it started.\n */\nexport default class WalkthroughNode extends ControllerNode {\n  /** A click (or a tap) on the floor walks there. */\n  @attribute('Walk') walkOnClick = true\n  /** How steep a surface may be and still be floor to walk to, in degrees from flat. */\n  @attribute('Walk', { min: 0, max: 89 }) floorSlope = 40\n  /** How close to the point a walk ends, in metres. */\n  @attribute('Walk', { min: 0.05, max: 3 }) arriveWithin = 0.35\n  /** Back where it started. */\n  @attribute('Input') homeAction: ActionName = 'View Home'\n  /** A tap on the floor walks there. */\n  @attribute('Input') tapAction: ActionName = 'View Select'\n\n  private _walkPointer: PointerGesture | null = null\n  private _walkTo: V3 | null = null\n  private _walkStart: { position: V3; yaw: number } | null = null\n\n  onStart() {\n    this._walkPointer = new PointerGesture()\n    const body = this.controlled as Node | null\n    if (body) {\n      const p = body.worldPosition\n      const f = body.worldForward\n      this._walkStart = { position: [p[0], p[1], p[2]], yaw: (Math.atan2(f[0], f[2]) * 180) / Math.PI }\n    }\n  }\n\n  onUpdate() {\n    const view = this.walkView()\n    if (!view?.isLive) {\n      this.controlSource = 'none'\n      this._walkTo = null\n      return\n    }\n    const pointer = this._walkPointer!\n    pointer.update()\n\n    if (Input.started(this.homeAction)) this.goHome()\n\n    if (this._walkTo) {\n      const move = Input.vector(this.moveAction)\n      const look = Input.vector(this.lookAction)\n      if (move[0] || move[1] || look[0] || look[1] || this.arrived()) this.stopWalking()\n    } else if (this.controlSource !== 'player') {\n      this.controlSource = 'player'\n    }\n\n    if (this.walkOnClick && (pointer.clicked === 'left' || Input.started(this.tapAction))) {\n      const point = this.floorUnderCursor()\n      if (point) this.walkTo(point)\n    }\n  }\n\n  /** Walk to `point` by itself, until there or until the player moves. */\n  walkTo(point: readonly number[]): void {\n    this._walkTo = [point[0], point[1], point[2]]\n    this.autoAcquire = false\n    // The goal's target is a place, not a node: the controller then walks to goalPoint.\n    this.targetKey = 'point'\n    this.goalPoint = [point[0], point[1], point[2]]\n    this.goal = 'path'\n    this.controlSource = 'ai'\n  }\n\n  /** Stop a walk where it is; the player has the keys again. */\n  stopWalking(): void {\n    this._walkTo = null\n    this.goal = 'idle'\n    this.controlSource = 'player'\n  }\n\n  /** Back where it started. */\n  goHome(): void {\n    const body = this.controlled as (Node & { teleport?(p: ArrayLike<number>, yaw?: number): unknown }) | null\n    if (!body || !this._walkStart) return\n    this.stopWalking()\n    body.teleport?.(this._walkStart.position, this._walkStart.yaw)\n  }\n\n  @onEvent('viewer:Home') private _walkOnHome() {\n    if (this.walkView()?.isLive) this.goHome()\n  }\n\n  /** Whether the walk has reached its point (on the ground: height is the floor's business). */\n  private arrived(): boolean {\n    const to = this._walkTo\n    const body = this.controlled as Node | null\n    if (!to || !body) return true\n    const p = body.worldPosition\n    return Math.hypot(to[0] - p[0], to[2] - p[2]) <= this.arriveWithin\n  }\n\n  /** The floor under the pointer: a surface facing up, not part of the visitor. Null for a wall, a ceiling, nothing. */\n  private floorUnderCursor(): V3 | null {\n    // Not the visitor itself (its Character, or the Collider round it): the eye is inside its own capsule.\n    const body = this.controlled as Node | null\n    const own = new Set([body?.id, body?.parent?.id, this.id])\n    const isOwn = (owner: Node | null) => { for (let n = owner; n; n = n.parent) if (own.has(n.id)) return true; return false }\n    const hit = Input.mouse.pickPhysics({ reject: owner => isOwn(owner) })\n    if (!hit) return null\n    const flat = Math.cos((this.floorSlope * Math.PI) / 180)\n    if (hit.normal[1] < flat) return null\n    return [hit.point[0], hit.point[1], hit.point[2]]\n  }\n\n  /** The visitor's eyes: the Walk View rig under the character it controls. */\n  private walkView(): WalkViewNode | null {\n    const body = this.controlled as Node | null\n    const find = (n: Node): WalkViewNode | null => {\n      for (const child of n.children) {\n        if ((child as unknown as WalkViewNode).viewerKind === 'walk') return child as unknown as WalkViewNode\n        const deeper = find(child)\n        if (deeper) return deeper\n      }\n      return null\n    }\n    return body ? find(body) : null\n  }\n}\n"
  },
  "prefab": {
    "id": "cleo.common-controls",
    "name": "Common Controls",
    "version": "1.0.0",
    "key": "e70db16c95738883ad6a60e5221059ea",
    "path": "/Prefabs/Common Controls/Walkthrough/Walkthrough Visitor.tpl",
    "hash": "14f02697",
    "installed": "14f02697"
  }
}
