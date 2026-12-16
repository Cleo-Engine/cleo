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
    "356537bc70a1a61b75c875966d6dda85": "import { CameraRigNode, Input, type Node } from 'cleo'\r\nimport { attribute, onEvent } from 'cleo/decorators'\r\nimport { VIEWER_CAMERA_GROUP } from '@/Prefabs/Viewer Core/Core/Scripts/Viewer Events'\r\n\r\n/**\r\n * The visitor's eyes: the first-person camera rig on the Walkthrough Visitor, taking part with the viewer cameras. A\r\n * viewpoints bar gives it a button, and the view switches to it there (Viewer Events `use`). While the view is looked\r\n * through another camera, the visitor stands still and its keys are the other camera's.\r\n */\r\nexport default class WalkViewNode extends CameraRigNode {\r\n  /** The name its button shows. */\r\n  @attribute label = 'Walk'\r\n  /** Look through it when the scene starts. Off: a viewer camera stays the view until this is chosen. */\r\n  @attribute liveOnStart = false\r\n\r\n  /** Its kind, for its button. */\r\n  viewerKind = 'walk'\r\n\r\n  /** The name its button shows. */\r\n  get viewerLabel(): string { return this.label || this.name }\r\n\r\n  /** Whether the view is looked through it now. */\r\n  get isLive(): boolean {\r\n    const cam = this.camera\r\n    return !!cam && this.scene?.activeCamera?.id === cam.id\r\n  }\r\n\r\n  onStart() {\r\n    this.addToGroup(VIEWER_CAMERA_GROUP)\r\n    if (this.liveOnStart) this.use()\r\n  }\r\n\r\n  onUpdate() {\r\n    // Drag to look, as in a viewer: a click never takes the mouse away (every frame: the host may arm it again).\r\n    if (this.isLive) Input.releaseMouse()\r\n  }\r\n\r\n  /** Look through it. */\r\n  use(): void {\r\n    const cam = this.camera\r\n    if (!cam || !this.scene) return\r\n    cam.active = true\r\n    this.scene.setActiveCamera(cam)\r\n  }\r\n\r\n  @onEvent('viewer:Use') private _walkOnUse(camera: Node | null) {\r\n    if (camera && camera.id === this.id) this.use()\r\n  }\r\n}\r\n",
    "f57847a5be0874eaf7ba2c5f1c79ae0c": "import { ControllerNode, Input, type ActionName, type Node } from 'cleo'\r\nimport { attribute, onEvent } from 'cleo/decorators'\r\nimport { PointerGesture } from '@/Prefabs/Viewer Core/Input/Scripts/Pointer Gesture'\r\nimport type WalkViewNode from '@/Prefabs/Walkthrough/Scripts/Walk View'\r\n\r\ntype V3 = [number, number, number]\r\n\r\n/**\r\n * The visitor's controller: the player walks with the project's Move and Look (drag to look), and a click on the floor\r\n * walks there by itself, round what is in the way when the scene has a navigation mesh. Any move key, or a drag, takes\r\n * the walk back. While the view is looked through another camera, the visitor stands still. Home (View Home) puts it\r\n * back where it started.\r\n */\r\nexport default class WalkthroughNode extends ControllerNode {\r\n  /** A click (or a tap) on the floor walks there. */\r\n  @attribute('Walk') walkOnClick = true\r\n  /** How steep a surface may be and still be floor to walk to, in degrees from flat. */\r\n  @attribute('Walk', { min: 0, max: 89 }) floorSlope = 40\r\n  /** How close to the point a walk ends, in metres. */\r\n  @attribute('Walk', { min: 0.05, max: 3 }) arriveWithin = 0.35\r\n  /** Back where it started. */\r\n  @attribute('Input') homeAction: ActionName = 'View Home'\r\n  /** A tap on the floor walks there. */\r\n  @attribute('Input') tapAction: ActionName = 'View Select'\r\n\r\n  private _walkPointer: PointerGesture | null = null\r\n  private _walkTo: V3 | null = null\r\n  private _walkStart: { position: V3; yaw: number } | null = null\r\n\r\n  onStart() {\r\n    this._walkPointer = new PointerGesture()\r\n    const body = this.controlled as Node | null\r\n    if (body) {\r\n      const p = body.worldPosition\r\n      const f = body.worldForward\r\n      this._walkStart = { position: [p[0], p[1], p[2]], yaw: (Math.atan2(f[0], f[2]) * 180) / Math.PI }\r\n    }\r\n  }\r\n\r\n  onUpdate() {\r\n    const view = this.walkView()\r\n    if (!view?.isLive) {\r\n      this.controlSource = 'none'\r\n      this._walkTo = null\r\n      return\r\n    }\r\n    const pointer = this._walkPointer!\r\n    pointer.update()\r\n\r\n    if (Input.started(this.homeAction)) this.goHome()\r\n\r\n    if (this._walkTo) {\r\n      const move = Input.vector(this.moveAction)\r\n      const look = Input.vector(this.lookAction)\r\n      if (move[0] || move[1] || look[0] || look[1] || this.arrived()) this.stopWalking()\r\n    } else if (this.controlSource !== 'player') {\r\n      this.controlSource = 'player'\r\n    }\r\n\r\n    if (this.walkOnClick && (pointer.clicked === 'left' || Input.started(this.tapAction))) {\r\n      const point = this.floorUnderCursor()\r\n      if (point) this.walkTo(point)\r\n    }\r\n  }\r\n\r\n  /** Walk to `point` by itself, until there or until the player moves. */\r\n  walkTo(point: readonly number[]): void {\r\n    this._walkTo = [point[0], point[1], point[2]]\r\n    this.autoAcquire = false\r\n    // The goal's target is a place, not a node: the controller then walks to goalPoint.\r\n    this.targetKey = 'point'\r\n    this.goalPoint = [point[0], point[1], point[2]]\r\n    this.goal = 'path'\r\n    this.controlSource = 'ai'\r\n  }\r\n\r\n  /** Stop a walk where it is; the player has the keys again. */\r\n  stopWalking(): void {\r\n    this._walkTo = null\r\n    this.goal = 'idle'\r\n    this.controlSource = 'player'\r\n  }\r\n\r\n  /** Back where it started. */\r\n  goHome(): void {\r\n    const body = this.controlled as (Node & { teleport?(p: ArrayLike<number>, yaw?: number): unknown }) | null\r\n    if (!body || !this._walkStart) return\r\n    this.stopWalking()\r\n    body.teleport?.(this._walkStart.position, this._walkStart.yaw)\r\n  }\r\n\r\n  @onEvent('viewer:Home') private _walkOnHome() {\r\n    if (this.walkView()?.isLive) this.goHome()\r\n  }\r\n\r\n  /** Whether the walk has reached its point (on the ground: height is the floor's business). */\r\n  private arrived(): boolean {\r\n    const to = this._walkTo\r\n    const body = this.controlled as Node | null\r\n    if (!to || !body) return true\r\n    const p = body.worldPosition\r\n    return Math.hypot(to[0] - p[0], to[2] - p[2]) <= this.arriveWithin\r\n  }\r\n\r\n  /** The floor under the pointer: a surface facing up, not part of the visitor. Null for a wall, a ceiling, nothing. */\r\n  private floorUnderCursor(): V3 | null {\r\n    // Not the visitor itself (its Character, or the Collider round it): the eye is inside its own capsule.\r\n    const body = this.controlled as Node | null\r\n    const own = new Set([body?.id, body?.parent?.id, this.id])\r\n    const isOwn = (owner: Node | null) => { for (let n = owner; n; n = n.parent) if (own.has(n.id)) return true; return false }\r\n    const hit = Input.mouse.pickPhysics({ reject: owner => isOwn(owner) })\r\n    if (!hit) return null\r\n    const flat = Math.cos((this.floorSlope * Math.PI) / 180)\r\n    if (hit.normal[1] < flat) return null\r\n    return [hit.point[0], hit.point[1], hit.point[2]]\r\n  }\r\n\r\n  /** The visitor's eyes: the Walk View rig under the character it controls. */\r\n  private walkView(): WalkViewNode | null {\r\n    const body = this.controlled as Node | null\r\n    const find = (n: Node): WalkViewNode | null => {\r\n      for (const child of n.children) {\r\n        if ((child as unknown as WalkViewNode).viewerKind === 'walk') return child as unknown as WalkViewNode\r\n        const deeper = find(child)\r\n        if (deeper) return deeper\r\n      }\r\n      return null\r\n    }\r\n    return body ? find(body) : null\r\n  }\r\n}\r\n"
  }
}
