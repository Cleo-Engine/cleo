# Reference — node types

Every node class, the `nodeType` string it serializes as, and its own API. The base `Node` API that
all of them inherit is documented in [Node API](../scripting/node-api.md) and is not repeated here.

The `nodeType` strings are persisted in saved scenes. Adding one is safe; renaming one breaks
existing saves — which is why some names look dated.

```ts
type NodeType =
  | 'node' | 'model' | 'instancedModel' | 'light' | 'lightProbe' | 'skybox' | 'camera' | 'sprite' | 'animatedSprite'
  | 'landscape' | 'tilemap' | 'volumetricClouds' | 'skyAtmosphere' | 'skyLight' | 'wind' | 'weather' | 'lodGroup'
  | 'cameraRig' | 'sound' | 'character' | 'controller' | 'navMesh' | 'decal'
  | 'particleSystem' | 'spriteEffect' | 'forceField' | 'line' | 'trail' | 'shape2D' | 'waterVolume' | 'occlusionVolume' | 'exposureVolume' | 'volumetricFog'
  | 'fluidVolume' | 'cloth' | 'giVolume' | 'reverbZone' | 'listener' | 'footsteps' | 'music' | 'dialogue' | 'sequence'
  | 'camera2D' | 'room2D' | 'parallaxLayer' | 'lightOccluder2D' | 'characterBody2D' | 'body2D' | 'area2D'
  | 'collider' | 'trigger' | 'vehicle' | 'wheel' | 'joint' | 'startPoint' | 'video'
  | 'uiRoot' | 'uiPanel' | 'uiText' | 'uiImage' | 'uiButton' | 'uiStack' | 'uiSpacer'
  | 'uiProgressBar' | 'uiSlider' | 'uiToggle' | 'uiTextInput' | 'uiVideo';
```

`isUINodeType(type: string): boolean` tells you whether a type belongs to the UI family — the
eleven types whose layout is resolved by the scene's UI pass.

---

## Node — `'node'`

The base class, shown as **Empty** in Studio. A transform, children, variables and a script
(and, given by a script at run time, a body or a trigger of its own). Everything else on this page
extends it.

---

## Physics

### ColliderNode — `'collider'`

A rigid body. Everything under it moves with it; a Character stands in one, which holds its capsule.

```ts
mass: number                     // 0 = static
linearDamping: number ; angularDamping: number
linearConstraints: [x, y, z] ; angularConstraints: [x, y, z]   // 1 free, 0 locked
friction: number ; restitution: number
simulatePhysics: boolean
groundProbeDistance: number ; motionSmoothing: number
simulationMode: 'project' | 'always' | 'custom' ; simulationRange: number ; canSleep: boolean
layer: number ; mask: number     // layer: one bit; mask -1 = every layer
shapes: ColliderShape[]          // in the node's own units, scaled by its world scale
surface: string | null           // a sound surface's id (audio/surfaces.ts): what a step on it and a hit sound like
impactSounds: boolean            // moving, it plays its surface's impact when it strikes something (default true)
get body: RigidBody | null       // built when the scene runs, never while authoring
physicsEnabled: boolean          // runtime only: false takes the body out of the world for now
```

Two Colliders collide when each one's `mask` holds the other's `layer`. Camera rigs, foot IK and raycasts
choose what they react to by layer as well (see [collision layers](../studio/physics.md#layers)), and a
camera rig that sees through the layer cuts the meshes the Collider holds. `onCollision(other)` fires on
the Collider.

### TriggerNode — `'trigger'`

A sensor. In a 3D scene, its `shapes`; in a 2D scene, a box (`size`, `offset`).

```ts
shapes: ColliderShape[]                        // 3D
size: [number, number] ; offset: [number, number]   // 2D
layer: number ; mask: number                   // what it is on, what it detects
detectTriggers: boolean ; continuous: boolean
get/set enabled: boolean
get is2D: boolean                              // the scene it is in is 2D
get trigger: Trigger | null                    // the 3D sensor, built when the scene runs
touching: Set<Node>                            // 2D: what is inside
```

`onTriggerEnter(other)` / `onTriggerExit(other)` fire on the Trigger and on what came in. `Area2DNode` is a
deprecated alias of it: an Area 2D loads as a Trigger.

### VehicleNode — `'vehicle'`

A vehicle. It stands in its chassis Collider, and the WheelNodes under it are its wheels. It faces its +Z.
Feature `vehicles`. See [Vehicles](../studio/vehicles.md).

```ts
drivetrain: 'none' | 'engine' | 'motors'           // 'drive' before 2026-11-19, still read
wheelMode: 'virtual' | 'physical'                   // physical: each wheel a body on a joint
parked: boolean                                      // brakes on, nothing drives it
maxTorque: number ; minRpm: number ; maxRpm: number ; clutchStrength: number
gearRatios: number[] ; reverseRatio: number ; finalDrive: number
shiftUpRpm: number ; shiftDownRpm: number ; shiftTime: number
limitedSlip: boolean ; antiRoll: number ; maxPitchRoll: number   // degrees
cast: 'ray' | 'sphere' | 'cylinder'
autoReverse: boolean ; playerInput: boolean
throttle: number ; steer: number ; brake: number ; handBrake: number   // the driver, each frame (not saved)
get speed: number ; get rpm: number ; get gear: number
get braking: number              // 0..1: the brake, Parked, or a throttle held against its travel
get reversing: boolean           // in reverse gear
get vehicle: Vehicle | null      // built when the scene runs
get wheels: WheelNode[]
rebuild(): void                  // after changing wheels or settings in Play
addWheel(): WheelNode            // at the chassis's next free corner, no mesh
lean: boolean ; maxLean: number ; leanSpring: number ; leanDamping: number   // maxLean in degrees
hitchTarget: string | null ; hitchPoint: [x, y, z]   // what tows it (a vehicle's id), where
get towedBy: Node | null
applyPreset(id): boolean         // 'car' 'sportsCar' 'kart' 'truck' 'bus' 'offRoad' 'bike' 'trailer'
```

### WheelNode — `'wheel'`

One wheel of a Vehicle, placed at its centre with the suspension fully extended. Its mesh goes under it.

```ts
radius: number ; width: number ; grip: number
suspensionTravel: number ; suspensionLength: number
suspensionFrequency: number ; suspensionDamping: number
steerAngle: number               // degrees; 0 does not steer
driven: boolean ; brakeTorque: number ; handBrakeTorque: number   // driven: the Engine drive
motorTorque: number ; motorTopSpeed: number                         // the Motors drive; top speed in m/s at the rim
mass: number                     // kg, with physical wheels
```

### JointNode — `'joint'`

A joint holding the body of the Collider it is under (A) to another Collider's (`connectedId`) or to the world. Where
it is when the scene starts is the joint; its +X the main axis, +Y the second. Feature `joints`. See
[Joints](../studio/joints.md).

```ts
jointType: 'fixed' | 'hinge' | 'slider' | 'ball' | 'coneTwist' | 'distance' | 'wheel' | 'sixDof'
connectedId: string | null       // the node whose Collider is B; null: the world
collideConnected: boolean ; enabled: boolean ; channel: string     // channel: '' = 'joint'
limited: boolean ; minAngle: number ; maxAngle: number             // hinge, degrees
minPosition: number ; maxPosition: number                          // slider, metres
swingLimit: number ; twistLimit: number                            // cone-twist, degrees
minLength: number ; maxLength: number ; otherEnd: [x, y, z]        // distance (otherEnd in its own frame)
axisModes: ('locked' | 'free' | 'limited')[] ; axisMin: number[] ; axisMax: number[]   // 6-DOF
springFrequency: number ; springDamping: number                    // soft sliding limits
suspensionTravel: number ; suspensionFrequency: number ; suspensionDamping: number ; sprungMass: number ; steerAngle: number   // wheel
motorMode: 'off' | 'speed' | 'position' ; motorTarget: number ; motorMaxForce: number
motorFrequency: number ; motorDamping: number ; motorAxis: number ; friction: number
breakForce: number ; breakTorque: number                           // N, N·m; 0 never
get angle: number ; get displacement: number ; get speed: number ; get force: number ; get torque: number
get broken: boolean ; get joint: PhysicsJoint | null ; get connected: Node | null
positionOf(axis): number ; setMotorTarget(v): void ; setSteer(degrees): void
rebuild(): void ; reconnect(): void
```

Full API: [Node API](../scripting/node-api.md), [Lifecycle](../scripting/lifecycle.md),
[Motion and physics](../scripting/motion-and-physics.md).

---

## Geometry and models

### ModelNode — `'model'`

A drawable mesh. Created by importing a model, or by adding a primitive from the Add catalog.

```ts
get model: Model | AnimatedModel
get animator: Animator | null          // present for a skinned model
get initialized: boolean
initializeModel(): void
dispose(): void
get/set ragdollConfig: RagdollOptions | null
get/set movementDirection: vec3
get boundsMargin: number

get shape: MeshShape | null              // an engine shape's kind and parameters; null for a mesh of its own
setShape(patch: MeshShapeParams): void   // change some of them, and make the mesh again
```

A shape the engine makes (Studio's Primitive and Complex Geometries) keeps the parameters it was made from. Lengths are
metres and angles degrees; [Shape](../studio/node-inspector.md#shape) says what each does. `setShape` keeps the node's
material, place and children, holds each value to its range, and does nothing on a mesh of its own.

```ts
stairs.setShape({ steps: 12, height: 3, underside: 'sloped' })

const gear = new ModelNode('Gear', Model.fromShape(meshShape('gear', { teeth: 20 })))
this.scene.addNode(gear)
```

`MESH_SHAPES` lists every kind, and `meshShape(kind)` gives its parameters at their defaults. Each `setShape` builds a new
mesh, so change a shape on events, and use `scale` for one that grows every frame. A Collider does not follow.

Overrides `getBoundingBox()`, `getBoundingSphere()` and `getBVH()`. A skinned mesh inflates its
bounds by **1.75×** (an animated pose leaves the bind-pose box) and returns `null` from `getBVH()` —
you cannot raycast a skinned mesh per-triangle.

Its `update()` drives the animator, unless `scene.animationsEnabled === false`.

The free function `disposeModelSubtree(root)` releases GPU meshes for a whole branch.

### LodGroupNode — `'lodGroup'`

Wraps several detail levels of the same model. Created automatically when you place a model asset
that has LOD levels.

```ts
distances: number[] = [0]     // takeover distance per level
cullDistance: number = 0      // 0 = never culled
get activeLod: number
get distanceCulled: boolean
updateLod(camPos: vec3): void
```

> LOD switching uses an internal `_lodVisible` flag, **not** the `visible` property. A script that
> sets `visible` on a LOD child fights the LOD system.

---

### InstancedModelNode — `'instancedModel'`

Many copies of one model, placed by hand and drawn GPU-instanced through the foliage renderer, with the model's LOD
levels and impostor. The node holds the model flattened (`prototype`, made by Studio from a Model asset, so an application
needs no model library) and a list of instances: each a position, a rotation and an even scale in the node's own
space, about the model's pivot (where a placed copy of it would stand). Moving the node moves them all. Part of the
**Foliage & instancing** feature, which a landscape's foliage draws through too.

```ts
modelId: string                          // the Model asset it was made from (Studio's link)
get prototype: InstancedModelPrototype | null
setPrototype(p: InstancedModelPrototype | null): void   // the instances stay where they are
castShadows: boolean = true
cullDistance: number = 0                 // metres; 0 = never culled. drawDistance is the same value
collision: FoliageCollision | null       // one box, cylinder or sphere for every instance
colliderRadius: number = 40              // past 256 instances, only those this near the camera collide

get instanceCount: number
getInstance(i: number): { position: vec3; rotation: quat; scale: number } | null
setInstance(i: number, position: ArrayLike<number>, rotation?: ArrayLike<number>, scale?: number): void
addInstance(position: ArrayLike<number>, rotation?: ArrayLike<number>, scale?: number): number
removeInstance(i: number): void          // the ones after it move down one
clearInstances(): void
getRecords(): Float32Array               // stride 8: x, y, z, qx, qy, qz, qw, scale
setRecords(records: ArrayLike<number>): void
instancesNear(worldPoint: ArrayLike<number>, radius: number): number[]
instanceFrame(i: number, out: mat4): boolean        // where it stands in the world (its pivot)
instanceWorldMatrix(i: number, out: mat4): boolean  // what its prototype is drawn with
instanceOfBody(body: PhysicsBody): number           // the instance a raycast's or overlap's body stands for, or -1
```

A ray from `Raycaster.raycast` (and a script's mouse pick) hits an instance, not the node's bounds, and its hit
carries `instance`. Instances are meant to stand still: moving the node re-places every instance that frame, and a
moving Instanced Model smears under TAA and motion blur.

### PointCloudNode — `'pointCloud'`

A scanned site or survey from a point cloud asset (`.pointcloud`), its octree read a node at a time as the view needs
it, within a point budget, and drawn unlit with eye-dome lighting. Part of the **Point clouds** feature. See
[Point clouds](../studio/point-clouds.md).

```ts
pointCloudId: string
colorMode: 'rgb' | 'intensity' | 'elevation' | 'classification' = 'rgb'
elevationGradient: Gradient;  intensityGradient: Gradient
elevationAuto: boolean = true;  elevationMin: number;  elevationMax: number
classColors: string[]            // 32 sRGB hex colours, by class code
hiddenClasses: number[]
pointSize: number = 2.2;  sizeMode: 'fixed' | 'adaptive' = 'adaptive';  minPointSize = 1.5;  maxPointSize = 32
shape: 'square' | 'round' = 'round'
pointBudget: number = 2_000_000;  detail: number = 1
edlStrength: number = 0.4;  edlRadius: number = 1.4;  brightness: number = 1
cropEnabled: boolean;  cropMin: [x, y, z];  cropMax: [x, y, z]
get drawnPoints / loadedPoints / pendingNodes: number
pointInfo(instance: number): { position, color, intensity, classification, world } | null
```

A ray hits the nearest drawn point within a few pixels; the hit's `instance` names it for `pointInfo`.

### SplatNode — `'splats'`

A Gaussian splat capture from a splat asset (`.splats`), its parts read as the scene starts, sorted far to near in a
worker and drawn among the transparents. Part of the **Gaussian splats** feature. See [Gaussian splats](../studio/splats.md).

```ts
splatsId: string
brightness: number = 1;  splatScale: number = 1
shDegree: number = 3             // the highest harmonic degree drawn (the asset's own at most)
minOpacity: number = 0
cropEnabled: boolean;  cropMin: [x, y, z];  cropMax: [x, y, z]
get splatCount / loadedSplats: number
```

### MapTilesNode — `'mapTiles'`

A real place: satellite or aerial pictures of the ground laid on its relief, up to 50 km round a latitude and longitude,
read from map sources as the camera needs them. The origin is the place: east +X, up +Y, north -Z, in metres. Part of the
**Map tiles** feature. See [Map tiles](../studio/map-tiles.md).

```ts
latitude: number;  longitude: number            // degrees
onGround: boolean = true;  height: number = 0   // off the ground: what the origin stands for, metres above sea level
radius: number = 10000                          // metres, 50000 at most
imagery: MapImageryName;  overlay: MapImageryName;  overlayOpacity: number = 1    // map source ids, '' for none
date: string = ''                               // YYYY-MM-DD or a timestamp, for sources that keep a day; '' for yesterday
terrain: MapTerrainName;  exaggeration: number = 1
colours: 'exact' | 'scene';  brightness: number = 1;  relief: number = 0
detail: number = 1;  maxZoom: number = 20;  memoryBudget: number = 256;  showCredits: boolean = true
get drawnTiles / pendingTiles: number;  get problem: string | null;  get credits: { text, url }[]
toScene(latitude, longitude, height?): vec3 | null       // on the ground without a height
toMap(point): { latitude, longitude, height } | null
heightAt(latitude, longitude): number | null             // metres above sea level
```

### VolumeScanNode — `'volumeScan'`

A 3D scan (a CT, an MRI, any grid of values) from a volume scan asset (`.volumescan`), with its labels, read slab by
slab and raymarched among the transparents. Part of the **Volume scans** feature. See [Volume scans](../studio/volume-scans.md).

```ts
volumeId: string
mode: 'tissue' | 'brightest' | 'surface';  colours: 'exact' | 'scene';  volumeShown: boolean
windowFromAsset: boolean;  windowCentre: number;  windowWidth: number      // in the scan's unit
transfer: Gradient               // colour and opacity per millimetre over the window
density: number = 1;  brightness: number = 1;  shading: boolean;  quality: number = 1
isoFromAsset: boolean;  isoValue: number;  isoColour: [r, g, b]
labelsShown: boolean;  labelOpacity: number;  unlabelledShown: boolean
labelLooks: Record<string, { shown?: boolean; colour?: [r, g, b] }>    // by label value
sagittalShown / coronalShown / axialShown: boolean;  sagittal / coronal / axial: number (0..1);  sliceOpacity: number
cropEnabled: boolean;  cropMin: [x, y, z];  cropMax: [x, y, z]
sampleAt(world: Vec3): { value, unit, label, labelName } | null
labelViews(): { value, name, colour, shown }[]
resolvedWindow(): { centre, width }
```

A ray hits what the node draws (the tissue where it turns half opaque, the brightest value, the surface, or a slice plane).

---

## Cameras

### CameraNode — `'camera'`

```ts
get camera: Camera
get/set active: boolean
get/set postChain: readonly PostChainEntry[] | null    // per-camera post-processing
get/set screenMaterials: CustomMaterial[]
screenMaterial(name: string): CustomMaterial | null     // one of them, by the name of its material asset
get/set focusTarget: Node | null
focusTargetId: string | null                            // depth of field focuses on this node
get/set output: string | null                           // the Render Texture it draws into; null, the screen
get/set outputUpdate: 'seen' | 'always' | 'interval' | 'manual'   // when it does ('seen')
get/set outputInterval: number                          // frames between pictures, for 'interval' (2)
capture(): void                                         // draw one picture this frame, whatever the update
```

The camera looks down its own **+Z**. One with an `output` is never picked as the camera the screen shows. See
[Drawing into a texture](../scripting/rendering.md#drawing-into-a-texture).

### PhysicalCameraNode — `'physicalCamera'`

A `CameraNode` authored as a real camera: a sensor and a lens in millimetres, an aperture, a shutter speed, an ISO,
an ND filter and a white balance. Its angle of view, manual exposure, depth of field and bokeh, motion blur,
vignetting, sensor noise and white balance follow from them. See
[Physical Camera](../studio/node-inspector.md#physical-camera).

```ts
// Sensor
sensorWidth, sensorHeight: number        // mm (36 x 24, full frame)
sensorFormat: string                     // a SENSOR_FORMATS id ('fullFrame', 'apsC', 'super35', ...) or 'custom'
gateFit: 'fill' | 'overscan' | 'horizontal' | 'vertical'
// Lens
focalLength: number                      // mm (35)
apertureWidest, apertureNarrowest: number  // the lens's f-number range (1.4 .. 22)
minimumFocusDistance: number             // m (0.3)
bladeCount: number; roundedBlades: boolean // the iris (9, true)
squeeze: number                          // anamorphic squeeze, 1..2 (1)
shiftX, shiftY: number                   // lens shift, mm (0)
// Focus: focusDistance (m, 10), or the inherited focusTarget
// Exposure (manual): EV100 = log2(N^2 / t) - log2(ISO / 100) + ndFilter
aperture: number                         // f-number (8)
shutterSpeed: number                     // seconds (1/500)
iso: number                              // (100)
ndFilter: number                         // stops (0)
// Processing
whiteBalance: number                     // K, 2500..10000 (6500 leaves colour as it is)
vignettingCorrection: boolean            // (false: the lens's cos^4 fall-off shows)
noiseReduction: 'off' | 'low' | 'standard' | 'high'
// Readouts
get ev100: number
get fieldOfView: [number, number]        // horizontal, vertical, degrees
get hyperfocalDistance: number           // m
get depthOfField: { near: number; far: number }   // m, far may be Infinity
get meteredEv100: number                 // the light meter's reading, NaN until drawn through
get exposureLevel: number                // stops brighter (+) than the meter asks
```

Its `camera.lens` frames the projection: writing `camera.fov`, as a camera rig or a sequence does, zooms the lens.
While it is the camera drawn through, the scene's auto exposure, exposure volumes, Vignette and Film Grain give way
to the camera's own, and depth of field runs whatever `dofEnabled` says; `motionBlurEnabled` still switches motion
blur, whose length is the shutter's. A script can expose by the meter:

```ts
const cam = this.scene.activeCamera as PhysicalCameraNode
if (Number.isFinite(cam.meteredEv100)) cam.iso *= Math.pow(2, -cam.exposureLevel)   // auto ISO, in a line
```

### WideCameraNode — `'wideCamera'`

A `CameraNode` whose picture is a fisheye, a panorama or the whole 360 degrees, joined from up to six views of 90
degrees. 3D scenes only. See [Wide Camera](../studio/node-inspector.md#wide-camera).

```ts
projection: 'fisheye' | 'panoramic' | 'spherical'           // ('fisheye')
mapping: 'equidistant' | 'equalArea' | 'stereographic'      // a fisheye's ('equidistant')
frame: 'circle' | 'full'                                    // a fisheye's ('circle')
angle: number                    // degrees across, 10..360 (180)
verticalAngle: number            // a panorama's, 0..170; 0 keeps the proportions ahead (0)
faceSize: number                 // pixels on a side of each view, 64..4096 (1024)
background: [r, g, b]            // round a whole circle, linear ([0, 0, 0])
```

Its `camera.fov` and `camera.projectionMatrix` are only the view ahead. `Raycaster.screenToRay` and the mouse follow the
real picture; to do it yourself, `wideDirection(wideShape(cam.camera.wide, aspect), x, y, out)` gives the view-space
direction at a point of the picture (-1 to 1, y up) and `wideProject` the point a direction is drawn at.

### CameraRigNode — `'cameraRig'`

A spring arm: it sits above a `CameraNode` child and **overwrites that child's local position and
rotation every frame**. Driven by the scene's late pass, after every `onUpdate`, so a rig-driven
camera never trails its target.

```ts
get/set follow: Node | null ;  followId: string | null
get/set lookAt: Node | null ;  lookAtId: string | null
get/set yaw: number     // a WORLD yaw — the rig cancels its parent's rotation each frame
get/set pitch: number
addYaw(raw: number): void ; addPitch(raw: number): void
setOrbit(yaw: number, pitch: number): void
shake(amount: number): void ; stopShake(): void ; get trauma: number
snapToTarget(): void
flyTo(eye: Vec3, target: Vec3, seconds = 1): Promise<void> ; stopFlight(): void ; get flying: boolean
get camera: CameraNode | null
get pivotPosition: vec3 ; get currentArmLength: number
```

Fields: `followOffset`, `followSpace` (`'world' | 'targetYaw' | 'targetFull'`), `followDamping`,
`followDampingSpace`, `aimMode` (`'orbit' | 'lookAt' | 'none'`), `lookAtOffset`, `aimDamping`,
`yawSensitivity`, `pitchSensitivity`, `invertPitch`, `yawMin` / `yawMax`, `pitchMin = -80` /
`pitchMax = 80`, `armLength = 4`, `socketOffset`, `fovEnabled` / `fov` / `fovDamping`,
`collisionEnabled` / `collisionRadius` / `collisionMinRatio` / `collisionPullTime` /
`collisionReturnTime` / `collisionIgnoreIds`, `collisionLayers` (Blocked by: a layer mask, default every
layer but See Through and No Camera) / `seeThroughLayers` (See through, default See Through) /
`ditherRadius = 1` / `ditherStrength = 0.85`, `shakePositionAmplitude`, `shakeRotationAmplitude`,
`shakeFrequency`, `shakeDecay`, `shakeSustained`, `cameraNodeId`.

`flyTo` eases the rig so its camera ends at `eye` looking at `target`: the pivot moves onto `target` (with nothing
followed), the arm becomes the distance between them and the aim turns the short way round. A rig that follows a
node keeps following it, and only its aim and arm fly. It resolves on landing, or when `stopFlight` or another
flight ends it. A camera under a rig is moved this way, never by moving the camera: the rig would put it back.

> Put a shoulder offset on **`socketOffset`**, never on the Camera child — the rig rewrites the
> child's whole local position every frame and would overwrite it.
>
> Because the rig publishes a *world* yaw and cancels its parent's rotation, the camera is not
> dragged around when the body underneath it turns. This is why a third-person pivot must be a
> Camera Rig and not a plain Empty.

---

## Logic

### CharacterNode — `'character'`

The body a controller drives: it turns a control intent into velocity and facing. It does not read input — a
[Controller](#controllernode--controller) controls it and writes the intent.

**Animator outputs** (plain fields, deliberately not getters — the animator's variable binding uses
`hasOwnProperty`, which a prototype getter fails):

| Field | Meaning |
|---|---|
| `moveDir: number` | Strafe angle in degrees relative to facing. `0` ahead, **`-90` right**, **`+90` left**, `±180` back. |
| `isJumping: boolean` | True from take-off until the feet land, and through a jump's wind-up before it (`jumpWindup`). |
| `takeOffIn: number` | Seconds until it leaves the ground on the jump it winds up for; `0` when none. An animation may set it, shorter only. A getter, not bindable. |
| `turnRequest: number` | Turn-in-place clip selector: `0` none, `±1` 90°, `±2` 180°. **Opposite sign to `moveDir`** — it is a selector, not an angle. |
| `crouched: boolean` | True while it crouches: its capsule is `crouchCapsuleHeight` tall. |

**Tuning:** `walkSpeed = 1.5`, `runSpeed = 4`, `jumpSpeed = 4`, `turnSpeed = 540`,
`turnThreshold = 90`, `turnReleaseAngle = 10`, `directionSmoothing = 0.12`, `acceleration = 0`,
`turnFriction = 0`, `moveDirSource` (`'input' | 'velocity'`, default `'input'`), `airControl = 1`, `slopeLimit = 45` (degrees: the steepest ground it stands on without sliding; `0` off), `coyoteSeconds = 0.12`, `jumpBufferSeconds = 0.15`, `jumpLockoutSeconds = 0.15`, `jumpWindup = 0` (seconds from a jump asked for to leaving the ground),
`facingMode` (`'aim' | 'velocity' | 'none'`), `crouchCapsuleHeight = 0` (metres: the capsule's height while crouching; `0` never crouches), `crouchSpeed = 0.5`, `driveWithoutController = false`.

```ts
get intent: Readonly<ControlIntent>
drive(): ControlIntent          // mutable intent; marks it fresh this frame
get controller: ControllerNode | null
get isControlled: boolean
get tuning: LocomotionTuning
get locomotionState: LocomotionState
```

> **Never write `this.velocity` from a script on a Character.** Locomotion writes it every frame; a
> second writer produces a character that stutters. Influence it through the inspector or the
> intent — `this.drive().speedScale = 0.5`.

### ControllerNode — `'controller'`

The driver. It controls a Character and writes its intent in the scene's control pass, before any
`onUpdate`. Full API and semantics: [AI (scripting)](../scripting/ai.md).

```ts
control(node: Controllable | null): this    // last-control-wins, warns when stealing
release(): this
think(delta: number): void                  // called by the scene, not by you
perceive(delta: number): void
getBlackboard(key: string): BlackboardValue | undefined
setBlackboard(key: string, value: BlackboardValue | undefined): void   // undefined deletes
clearBlackboard(): void
fuzzyValue(name: string): number
```

Key properties: `controlledId` (the node it controls), `controlSource` (`'player' | 'ai' | 'none' | 'remote'`), the action names
`moveAction = 'Move'` / `lookAction = 'Look'` / `jumpAction = 'Jump'` / `sprintAction = 'Sprint'` /
`crouchAction = ''`, `crouchToggle = false` (a press crouches, the next stands), `aimSource` (`'controlled' | 'node' | 'world'`), `driveAimTarget = true`,
`goal` (an `AiGoal`), `targetKey = 'target'`, `goalPoint`, `behavior`, `goals`, `fuzzy`,
`brain` (`'machine' | 'goal' | 'none'`), `brainId`, `perception`, `eyeHeight = 1.6`,
`autoAcquire = true`, `steering`, `whiskerCount = 3`, `whiskerSpread = 60`, `flockRadius = 6`,
`separationWeight = 1.5`, `alignmentWeight = 1`, `cohesionWeight = 0.8`, `navMeshId`,
`routeName`, `repath`, `waypointRadius = 0.5`.

Read-only: `controlled`, `path`, `pathRemaining`, `aimRig`, `sightings`, `lastKnownPosition`,
`blackboardKeys`, `goalTarget`, `behaviorState`, `goalState`, `goalPlan`, `neighborCount`.

> `pathRemaining` and `neighborCount` **compute on read**. Do not call them in a tight loop.

Before player contract 58 a controller saved `possessedId` and the aim source `'possessed'`, and a Character
`driveWhenUnpossessed`: they still load, as `controlledId`, `'controlled'` and `driveWithoutController`.

### StartPointNode — `'startPoint'`

Where the player starts: an Empty that names a template, and makes a copy of it when the scene starts, the
template's root at the spawn's position and turned its way about world up (never tilted; its scale is not
applied). The template must be one a player can be made from: a Controller with Source **Player** controlling a
Character, a Character Body 2D or a Vehicle inside it (`isPlayerTemplate`). Studio lists only those, and
marks the spot in the viewport (see the [inspector](../studio/node-inspector.md#start-point)).

```ts
templateId: string | null        // the template, by id (a rename keeps it)
get player(): Node | null        // the copy it made or adopted, while it is in the scene
spawnPlayer(): Node | null       // another copy now, on fresh ids: a respawn
get spawnYaw(): number           // its facing about world up, degrees
```

Serialized as `"startPoint": { "templateId": "<id>" | null }`. A node saved as the Player Spawn it used to be
(type `'playerSpawn'`, payload `"playerSpawn"`) loads as a Start Point and saves under the new names.

- **When.** `Scene.start` makes every awake spawn's copy after dormant nodes are settled and before any
  `onConstruct`, so the copies run every handler in the same passes as placed nodes, and `@find` sees them.
  A spawn that starts dormant makes its copy when it is woken (`spawn()`), unless its player is still there.
  A scene being edited never spawns, and neither does a spawn added to a running scene.
- **Ids.** A start (or wake) copy's ids are derived from the spawn's id and the template's, so every load of
  the scene, on every machine, makes the same ones.
- **Camera.** The copy's first active Camera becomes the scene's (`setActiveCamera`) unless one is pinned.
- **Saves.** A Saved copy a load brought back (same root id) is adopted instead of a second one being made.
- **NetSync.** The host hands the copy to the first peer like a placed player; later peers get the application's
  Player template, else a copy of a Start Point's template at that spawn.
- A missing template, or one no player can drive, logs one warning and makes nothing. One that would start
  inside a collider logs a warning and spawns anyway.

### NavMeshNode — `'navMesh'`

A baked navigation mesh. Its transform picks the **bake bounds**, not the data — contours are
stored in world space, so moving the node cannot invalidate an existing path, only make the bake
stale.

```ts
bake: NavBakeSettings
agentRadius: number = 0.4
routes: NavRoute[] ; links: OffMeshLink[]
get/set size: [number, number, number]   // full extents at scale 1; [0,0,0] = whole scene
bakedVolume: [number,number,number,number,number,number] | null
get bounded: boolean                     // true only when all three extents > 0
get invVolumeMatrix: mat4 | null         // world -> unit cube; null when unbounded
volumeBounds(): [...6] | null
get bakeIsStale: boolean                 // false when never baked
get data: NavMeshData ; setData(d): this ; get isBaked: boolean
get mesh: CleoNavMesh | null
route(name: string): NavRoute | null
routePoints(name: string): vec3[]

// 2D space: a platform graph or an air grid instead of a navmesh
space: '3D' | '2D'
agent2D: NavAgent2D                      // the profile the 2D graph is baked for
bakedSource2D: string | null             // the fingerprint of what the 2D bake read
setGraph2D(data, source?): this ; get graph2DData ; get graph2D: NavGraph2D | null
get movement2D: 'walk' | 'fly' ; bounds2D(): [minX, minY, maxX, maxY]
```

`getBoundingBox()` is overridden to return the world AABB of the **oriented** box. In 2D space, `mesh`
is null and `bounded` needs only a width and a height.

---

## Lighting and environment

### LightNode — `'light'`

```ts
get light: DirectionalLight | PointLight | Spotlight | AreaLight
get type: 'directional' | 'point' | 'spotlight' | 'area'
get/set castShadows: boolean
get/set bake: boolean      // captured into the light probes (default true); off = live only
bakeSnapshot(): LightBakeSnapshot   // what a probe's bake of it depends on (probeBakeState.ts)
get/set index: number      // record slot; -1 once past MAX_LIGHTS (1024)
get/set height2D: number   // in a 2D scene: how far in front of the art it hangs (its position's Z)
```

In a 2D scene's flat frame a light lights only lit sprites and lit tilemap layers (`TilemapLayerConfig.lit`), at the
frame's fixed light exposure (`FLAT_2D_LIGHT_SCALE`, EV100 1) over `RenderSettings.ambient2D`; baking does not
apply, and `castShadows` casts 2D shadows: the [LightOccluder2DNode](#lightoccluder2dnode--lightoccluder2d)s block the
light, through the frame's occluder edges (`render/occluders2D.ts`), darkening lit tiles and sprites by their
`shadowIntensity` (`TileMeta.shadowIntensity`, `Sprite.shadowIntensity`). `POINT_LIGHT_PRESETS_2D` and `DIRECTIONAL_LIGHT_PRESETS_2D` (`lightPresetsFor(light, '2D')`) are the 2D
presets. See [2D lighting](../studio/tilemap-2d.md#2d-lighting).

`probeBakeStaleness(probes, lights)` (core/scene/probeBakeState.ts) lists the baked probes whose bake no
longer matches the lights set to bake that reach them, and what changed (`moved`, `turned`, `colour`,
`intensity`, `range`, `size`, `cone`, `shadows`, `shown`, `added`, `removed`). Studio shows it.

Intensities are photometric: directional in **lux** (default 100000), point, spot and area in **lumens**
(default 1500; 2000 for an area light). See [Rendering (scripting)](../scripting/rendering.md#lights).

An **area light** (`AreaLight`, `lightType: 'area'`) is a glowing rectangle or disk in the light's local XY
plane, emitting along its forward (local +Z, the way a spot points):

```ts
shape: 'rect' | 'disk'      // a disk's diameter is its width
width: number ; height: number   // metres, min 0.01; a disk's height is its width
twoSided: boolean           // both faces, half the lumens each
intensity: number           // lumens out of the whole emitter: radiance = lm / (pi x area x faces)
range: number               // where the window falloff reaches zero, from the centre
area: number ; equivalentRadius: number ; internalRadiance: number   // read-only
```

It is shaded exactly, by linearly transformed cosines (Heitz et al. 2016): the specular highlight is a
picture of the panel and the diffuse is its exact form factor. A one-sided light casts through a spot map
facing its emitting side (75 degrees each way), a two-sided one through a point light's cube; both share
those lights' caps. Deferred, forward PBR, terrain and the GI relight shade it as an area; Blinn-Phong,
cel, lit sprites, lit particles, volumetric fog and custom materials shade it as the spot (one-sided) or
point (two-sided) of the same lumens its record also is. Saved scenes with one need player contract 27.

### LightProbeNode — `'lightProbe'`

Captures local reflections and lighting (irradiance) inside a bounded volume.

```ts
resolution: number ; mode: 'baked' | 'realtime' ; updateFrequency: number
intensity: number ; size: vec3 ; blendDistance: number
affectsLighting: boolean ; affectsReflections: boolean   // both true by default
boxProjection: boolean                 // parallax-correct the reflections against the box (bounded)
captureShadows: boolean ; captureOcclusion: boolean ; captureIndirect: boolean
                                       // what lights the capture; true by default, each a relight
get bounded: boolean ; get invVolumeMatrix: mat4 ; get volumeBlend: number
probeWeight(p: vec3): number
distanceToVolume(p: vec3): number      // 0 inside the box (or unbounded)
get volumeSize: number                 // cubic metres; Infinity unbounded
bake(): void                           // a full capture (the scene as a G-buffer), then a relight
relight(): void                        // the captured scene lit again; a probe never captured bakes
get needsBake / needsRelight ; takeBakeRequests(): void ; markBaked(t: number): void
setBakedMaps(source): void ; get bakeVersion: number
get hasBakedMaps / envMap / lastBakeTime
reflectionLayer: number                // its layer of the reflection atlas, -1 while it has none
bakedLights: Map<string, LightBakeSnapshot> | null   // the lights its bake saw (probeBakeState.ts)
get irradianceSH: Float32Array | null   // 9 L2 SH coefficients (rgb, 4 floats apart), radiance form
get shStale: boolean ; setIrradianceSH(sh: Float32Array): void
```

Probes saved before volumes existed deserialize as unbounded.

A capture is lit only by the lights whose `bake` is on. With `captureShadows` it is shadowed by the key
light through a map of its own, fit round the probe (`ShadowPasses.renderProbeShadows`), and by the spot
and point lights that reach the probe through a small atlas of its own (`renderProbePunctualShadows`,
nearest first, up to four of each), whatever the main camera sees. With `captureOcclusion` (and the view's
SSAO on) each face is traced for ambient occlusion (`SsilPasses.probeOcclusion`). With `captureIndirect`
the GI Volumes are resolved on each face (`GiSystem.resolveProbeFace`) and claim the sky and ambient fill
there as they do on screen; the probe relights when the light of the volumes in its box changes
(`GiSystem.lightSignature`, `probeGiReach`), once they have settled (`GiSystem.lightSettled`) or every five
seconds while they keep changing (`probesToRelightForGi`). One probe job runs at
a time (`nextProbeJob`: never baked, then a reflection lost to a regrown atlas, then a bake asked for, then
a relight, then a realtime refresh, nearest first).

Both lobes apply per pixel, whatever the camera does:
- **Lighting.** After a capture, `SkyPasses.updateProbeLighting` projects the capture's ~16-texel mip onto
  radiance spherical harmonics (`irradianceSH`, a frame or two later; the old ones light until then); the
  evaluation's cosine-lobe constants are the diffuse convolution, so no irradiance cube is made. Every
  lighting probe in view, up to 16, is applied per pixel by the deferred pass, the smallest box first and
  unbounded probes last (`render/probeLighting.ts`), the same wherever the camera is. Forward PBR,
  Blinn-Phong and cel draws take the same blend at their bounds' centre; lit particles and lit sprites
  take its mean as their ambient. Never during a capture.
- **Reflections.** A bake GGX-prefilters the capture into one layer of the octahedral reflection atlas
  (`render/reflectionAtlas.ts`, a 2D array; mips are roughness). The deferred pass loops over every
  reflecting probe in view the same way as over the lighting ones, sampling its layer with a dynamic index,
  box-projected when `boxProjection` is on. Forward draws and lit particles take `Scene.probeForPoint`'s
  sharp capture.
- **Bakes** are time-sliced and relightable (`render/probeBaker.ts`, `render/probeJobs.ts`): a bake draws
  the probe's six G-buffer faces through the frame's geometry programs, a draw budget a frame, culled to
  each face; a relight draws the probe's sun shadow, then lights the faces with the deferred pass into the
  source cube; three filter steps prefilter into a free atlas layer and swap it and the
  lights it saw in. One step a frame, one probe at a time. `Renderer.probeBakeProgress` says which.

### WindNode — `'wind'`

The scene's wind, as a vector field: air velocity in m/s at any point and time, the same function on the
CPU (`core/wind/windField.ts`) and the GPU (`chunks/windField.wgsl`). Scene singleton, `scene.wind`. It
follows Ghost of Tsushima: one authored vector (`direction`, `strength`) whose magnitude rides 2D Perlin
noise scrolled along it at `gustSpeed`, `gustScale` metres between crests, so gusts roll across a field;
`gustiness` is how much of the air the gusts carry; a broader noise turns the direction by up to `veer`
degrees either way. Force Fields with `affectsWind` add local wind on top (GoT's "vorticles"), at most 8
at once (`MAX_WIND_SOURCES`).

Foliage samples the field once per plant at its root and leans along the air there; Scene-wind particles
sample it per particle; cloth takes its gusts; volumetric clouds drift with its direction and strength.
Strength 1 is about 7 m/s in a full gust (`WIND_REFERENCE_SPEED`), what wind-enabled materials are
authored for. A scene saved before `gustiness` and `veer` loads with their defaults.

```ts
direction: number                    // degrees the wind blows TOWARD, CCW from +X in XZ (30)
strength: number                     // 0 calm .. 1 authored .. 2 storm (1)
gustScale: number ; gustSpeed: number   // metres between crests (18), m/s they travel (4)
gustiness: number                    // 0..1: 0 a steady stream, 1 still air between gusts (0.8)
veer: number                         // 0..90 degrees the direction wanders either way (20)
fadeStart: number ; fadeEnd: number  // camera distance the foliage motion fades over (40, 70)
get directionXZ: [number, number]    // unit direction in world XZ
sampleAt(position, out?, time?): number[]   // air velocity (m/s) here, Force Field sources included
applyPreset(idOrPreset): boolean     // WIND_PRESETS: calm, lightBreeze, breezy, rollingFields, windy, gale, storm
```

`scene.windAt(position, out?, time?)` is the same reading without a WindNode (the local wind alone).
`time` defaults to `windFieldClock.time`, the renderer's wind clock, so a script reads the gust the plants
are showing. For many samples a frame, capture a `WindFieldSnapshot` once and call its `sample`.

### WeatherNode — `'weather'`

A box of weather (render/weather.ts): wetness, puddles and snow on the landscape
(`chunks/terrainWeather.wgsl`) and on foliage materials, per plant (`chunks/instancedVertex.wgsl`).
Overlapping volumes composite in ascending `priority` (`mix` by each one's weight); at most 4 near the
camera draw a frame. `size` [0, 0, 0] is unbounded, the whole scene (what JSON from before volumes reads
as). With `shelter`, a top-down depth map of the static, solid shadow casters round the camera keeps what
is under them dry (`ShadowPasses.renderShelter`). `scene.weather` is the highest-priority one;
`scene.weatherVolumes` all of them.

**Precipitation.** `precipitation` `'rain'` or `'snow'` makes it fall, through the particle system:
`scene.precipitation` (`PrecipitationRig`) runs ONE system per kind round the camera, built by
`precipitationSystem()` (particles/precipitation.ts) from the ordinary module catalogue, spawning at the
highest `precipitationRate` in reach. Its `weather` module keeps each particle only where the volumes make
that kind fall, as thinly as they do there, and kills it under the shelter map, so overlapping volumes
never double it, a nested dry box carves it out and rain stops at a roof. What falls comes from the sky
above a box: its top face is open (`columnWeightAt`). Rain falls straight at about 8.5 m/s and snow
flutters down at about 1 m/s, both slanted by the scene's WindNode times `precipitationWind`. The
look is the highest-priority such volume's: `precipitationSprite` is a sprite sheet (a tileset's atlas, or
a texture cut `columns` x `rows`), each particle taking a random cell or playing them at `fps`; null is the
engine's own streaks and flakes (`BUILTIN_RAIN_SPRITE`, `BUILTIN_SNOW_SPRITE`, generated, never assets).
While rain falls, the landscape's wet ground stirs: rings run across its puddles and drops hit the ground
round them, by the rain times the wetness, so sheltered ground stays still. The systems are not in the
tree; the renderer draws them beside the scene's own, never in a thumbnail or a probe capture.

```ts
size: [number, number, number]       // [0,0,0] = unbounded ; min 0.01 a side otherwise
blendDistance: number ; priority: number ; enabled: boolean
wetness: number ; snow: number ; puddles: number        // 0..1
snowMaterial: Material | null ; snowMaterialId: string | null   // embedded copy + asset link
snowTiling: number                   // metres per repeat
snowSlope: number                    // degrees
snowBreakup: number                  // 0..1
shelter: boolean
precipitation: 'none' | 'rain' | 'snow'
precipitationRate: number            // 0..1 (0.6)
precipitationSize: number ; precipitationSpeed: number   // multipliers, 0.25..3 (1)
precipitationWind: number            // 0..1: how much scene wind slants it (0.5)
precipitationTrailMin: number ; precipitationTrailMax: number   // rain streak length multipliers, 0.1..4 (0.7, 1.3); min <= max
precipitationSprite: { textureId, tilesetId?, columns, rows, frames, fps } | null   // null = built-in
get bounded: boolean ; get active: boolean ; get precipitating: boolean
get rainRate: number ; get snowfallRate: number          // the rate when it is that kind, else 0
weightAt(p): number ; columnWeightAt(p): number           // columnWeightAt: the top face open
applyPreset(idOrPreset): boolean     // WEATHER_PRESETS: dry, drizzle, rain, storm, lightSnow, snowedIn, blizzard
```

### VolumetricFogNode — `'volumetricFog'`

A box of participating medium drawn by the renderer's froxel fog (`render/volumetricFog.ts`): density
(extinction per metre), albedo, emission, Henyey-Greenstein anisotropy, a height falloff from the box's
bottom face and drifting noise. Lit by the key light (sun or moon, with its cascaded shadow), the clustered
point and spot lights, the sky's ambient, and particle systems' `fogGlow`. Overlapping volumes add; at most
16 draw a frame, by `priority` then distance.

```ts
size: [number, number, number]       // full extents, before the node transform; min 0.01
blendDistance: number ; priority: number ; enabled: boolean
density: number ; albedo: vec3 ; emissiveColor: vec3 ; emissiveIntensity: number   // nits
anisotropy: number                   // -0.9..0.9
heightFalloff: number ; noiseStrength: number ; noiseScale: number ; windVelocity: vec3
sunScattering: number ; localLightScattering: number ; ambientScattering: number
get visibilityDistance: number       // 3.9 / density
weightAt(p): number ; applyPreset(idOrPreset): boolean   // VOLUMETRIC_FOG_PRESETS
```

### GIVolumeNode — `'giVolume'`

A box filled corner to corner with a grid of irradiance probes. The renderer captures what each probe's
rays hit in the static scene (render/gi/), relights those hits as the light changes and applies the
volumes' irradiance per pixel as the most specific indirect diffuse, ahead of the light probes and the sky
light. Forward materials, lit particles and lit sprites take it at their centre.

```ts
size: [number, number, number]           // full extents, before the node transform; min 0.01
probeCounts: [number, number, number]    // probes along each axis, 2..128
probeInset: number                       // 0..0.5 of the spacing the outer probes stand in from the faces (0 = on them)
rays: 64 | 256 ; maxRayDistance: number ; captureResolution: 16 | 32 ; includeGrass: boolean
blendDistance: number ; intensity: number ; normalBias: number ; viewBias: number   // biases: fractions of the smallest spacing
multiBounce: boolean ; enabled: boolean ; bakeId: string | null
additive: boolean                        // added to the light probes' / ambient's / sky light's fill instead of replacing it
requestCapture(): void                   // capture every probe again (the static geometry changed)
gridToWorld(out: mat4): mat4 ; worldToGrid(out: mat4): mat4 ; probeWorldPosition(out, i, j, k)
worldSpacing: [number, number, number] ; minSpacing: number ; probeCount: number
weightAt(p: vec3): number                // 0..1, 0 when disabled
```

Changing the grid (`size`, `probeCounts`, `probeInset`, `rays`, `maxRayDistance`, `captureResolution`) or
the node's transform captures it again; the other fields apply at once. `rays` takes 64 or 256 only; any
other number snaps to the nearer one, with a warning. A volume saved without `probeInset` keeps 0; one added
in Studio starts at 0.5. `renderer.gi` exposes the volumes' state
(`describe()`), the CPU twin (`lightingAt`, `ambientAt`) and `resetLighting()`.

### ExposureVolumeNode — `'exposureVolume'`

A box with its own exposure. While the active camera is inside, the fields in `overrides` replace the
scene's exposure settings (the same names as in `RenderSettings`), blended in by `weightAt(camera)`
over `blendDistance` at the faces. The renderer blends a per-frame copy and never writes it back, so
`getRenderSettings()` and a saved scene keep the scene's own values.

```ts
size: [number, number, number]       // full extents, before the node transform; min 0.01
blendDistance: number ; priority: number ; enabled: boolean
overrides: ExposureOverrides         // a copy; absent fields inherit the scene
setOverride(key, value | undefined) ; hasOverride(key): boolean
applyPreset(idOrPreset): boolean     // AUTO_EXPOSURE_PRESETS: overrides every field the preset sets
weightAt(p: vec3): number            // 0..1, 0 when disabled
```

`ExposureOverrides` fields: `autoExposureEnabled`, `ev100` (manual), `exposureCompensation`,
`exposureCompensationCurve`, `exposureMinEV`, `exposureMaxEV`, `exposureSpeedUp`, `exposureSpeedDown`.
Overlapping volumes apply lowest `priority` first, each blended over the result so far; at equal
priority the smaller box applies last. Scalars blend linearly (the manual exposure in EV); the curve
blends by its output at the metered EV; `autoExposureEnabled` switches at half weight. What is in force
is readable as `renderer.effectiveExposureSettings`.

`affectsLighting` off keeps the probe out of the diffuse lighting inside its volume: surfaces there are
lit by whatever else covers them (another probe, the sky light, the scene ambient) and still take
their reflections from this probe. `affectsReflections` is the converse. Neither needs a re-bake. The
forward-shaded materials only ever take reflections from a probe, so `affectsLighting` changes the
deferred path alone.

### OcclusionVolumeNode — `'occlusionVolume'`

A box whose contents are not rendered while the active camera cannot see the box. Anything whose
world bounds lie wholly inside it belongs to it, found automatically (a light by its position; a
directional light never). The box cannot be seen when it is outside the frustum, behind the landscape,
or found hidden behind what was drawn by a GPU occlusion query; with the camera inside, it is always
seen. A box fitted to a room — its faces halfway into the walls, floor and ceiling, so what rests on
them is inside — therefore skips the room's furniture, lights and effects whenever you cannot see into
it. Only deferred-shaded geometry hides the box from the query; forward-shaded and transparent
surfaces do not. Acts only with `occlusionCulling: 'all'`.

```ts
size: [number, number, number]       // full extents, before the node transform
enabled: boolean
cull: OcclusionVolumeCull            // a copy: models, sprites, particles, lights, decals, fluids, shadows
setCull(key, on) ; culls(key): boolean
renderer.occlusionVolumeStatus(volume): { inside: number, hidden: boolean } | null   // last frame
```

Every `cull` switch is on by default. `shadows` is separate from `models`: with it off, the volume's
models are not drawn but keep casting shadows (a shadow can fall out of the box into view). A hidden
light lights nothing and renders no shadow map; a hidden looping particle system also pauses. Scenes
saved with the old `'occluder'` type load as occlusion volumes of the same size.

### SkyboxNode — `'skybox'`

Six cube faces. `get skybox: Skybox`, `initializeSkybox()`. Mutually exclusive with Sky Atmosphere —
adding one removes the other.

### SkyAtmosphereNode — `'skyAtmosphere'`

Physically-based sky, baked to a cubemap whenever the sun moves.

Option groups: **sun** (`useSceneSun`, `sunDirection`, `sunColor`, `sunIntensity`, `physicalUnits`), **atmosphere**
(`rayleighScatter`, `rayleighHeight`, `mieScatter`, `mieHeight`, `mieG`, `planetRadius`,
`atmosphereRadius`, `sunDiskSize`, `exposure`, `groundColor`), **quality** (`resolution`,
`viewSteps`, `lightSteps`), **fog** (`fogEnabled`, `fogDensity`, `fogStart`, `fogHeight`,
`fogHeightFalloff`, `fogMaxOpacity`, `fogColor`, `fogColorBlend`), **god rays** (`godRaysEnabled`,
`godRaySamples`, `godRayDensity`, `godRayExposure`, `godRayTint`, `godRayAnisotropy`,
`godRayMaxDistance`), **moon** (`moonEnabled`, `moonPhase`, `moonSize`, `moonOffsetYaw`,
`moonOffsetPitch`, `moonColor`, `moonIntensity`, `moonIlluminance`).

`moonIlluminance` is the moon's light in lux (default `DEFAULT_MOON_LUX`, 1), independent of the sun's:
the key light becomes the moon at that illuminance once the sun has set. A payload saved before it
carries the legacy `moonlightIntensity`, a fraction of the sun's lux, and keeps it until
`moonIlluminance` is set; `moonLux(sunLux)` returns whichever is in force.

`physicalUnits` (new skies: true; saved skies without it: false) lights the sky with the scene sun's
own lux, divided by `REFERENCE_ILLUMINANCE`, instead of `sunIntensity`, times
`SkyPasses.PHYSICAL_SKY_CALIBRATION` (3): the single-scattering march, calibrated to measured clear-sky
light. Its march converges — it stops 12 scale heights up and steps quadratically — so `planetRadius` and
`atmosphereRadius` shape the horizon without starving the integral; an artistic sky keeps the even march
its `sunIntensity` was tuned against. The sun and moon discs then take the radiance their illuminance spreads over their
size, and `exposure` is a trim on top. It
needs `useSceneSun` and a directional light.

> Writing `sunDirection`, `sunColor`, `sunIntensity`, `exposure` or `groundColor` sets the re-bake
> flag **unconditionally**, ahead of the ~0.3° angular throttle. Touch any of them every frame and
> you bake six cube faces plus a mip chain every frame. To animate a sun, rotate the directional
> light and let `useSceneSun` read it — on a timer, not per frame.

### SkyLightNode — `'skyLight'`

Ambient light projected from the sky.

```ts
intensity: number ; tint: vec3 ; cloudResponse: number   // 0..1
ambient: number        // x the scene's flat ambient (Scene settings), default 1
nightAmbient: number   // 0..1, share of that ambient kept after sunset; new: DEFAULT_NIGHT_AMBIENT (1e-4), saved without it: 1
ambientScale(sunElevationSin: number | null): number
get needsProjection: boolean
markDirty(): void ; markProjected(): void
```

The scene's flat ambient (`Scene.ambientLight`, lux) is added to every shaded pixel and does not
darken with the sky. With a sky light in the scene, the renderer scales it by `ambientScale`: `ambient`
always, and `nightAmbient` faded in by `nightFactor` of the sun's elevation (full from about 8° below
the horizon). The sun is the Sky Atmosphere's baked sun, or else the sky sun (the directional light that Drives the
Sky, else the first on the Default render layer, one with Cast Shadows first). Set
`nightAmbient` near 0 and a moonless night goes almost black while the day keeps its fill. A scene with
a Sky Atmosphere but no sky light fades the flat ambient the same way, by `DEFAULT_NIGHT_AMBIENT`; a
scene with no sky at all (a dungeon) keeps it.

> The spherical-harmonic projection decides it is stale by comparing cubemap **object identity**,
> and a sky re-bake renders into the same texture. So indirect light freezes at the first sun
> position unless something calls `markDirty()`. If you animate the sun, call it periodically.

### VolumetricCloudsNode — `'volumetricClouds'`

Raymarched clouds. Option groups: **shape** (`coverage`, `density`, `cloudType`, `baseAltitude`,
`thickness`, `baseScale`, `detailScale`, `detailStrength`, `curlStrength`, `anvilBias`),
**lighting** (`useSceneSun`, `sunDirection`, `sunColor`, `sunIntensity`, `ambientColor`,
`ambientIntensity`, `groundColor`, `sunsetColor`, `phaseG`, `silverIntensity`, `silverSpread`,
`powderStrength`, `absorption`), **animation** (`windDirection`, `windSpeed`, `detailWindFactor`),
**quality** (`steps`, `lightSteps`, `maxDistance`, `jitter`, `resolutionScale`, `temporalUpscale`),
**render** (`enabled`, `opacity`).

### DecalNode — `'decal'`

A decal volume: an oriented box that
projects a material onto every surface inside it. A decal has no geometry of its own. It takes the
shape of whatever it overlaps, so a scorch mark wraps over a kerb and a painted line follows the
terrain.

**The box.** `size` is the full extent at scale 1, so the volume is `worldTransform × scale(size)`
over the unit cube `|xyz| ≤ 0.5`, the same convention as the [light probe](#lightprobenode--lightprobe)'s
box. The decal projects along local **−Y**, so an unrotated decal lands on the ground beneath it.
The image lies in local XZ, with `u = 0.5 + x` and `v = 0.5 − z`. Seen from above, +X runs right and
−Z runs up the image, so a texture reads the right way round on a floor. A surface is touched only
where it lies inside the box **and** faces the projector.

| Field | Default | Meaning |
|---|---|---|
| `size` | `[1, 1, 1]` | Full extents. Each axis is made positive and kept at `0.001` or more, since a flat box has no inverse. To mirror a decal, use the node's scale. |
| `material` | `null` | The projected material. **PBR only**: anything else logs a warning and is stored as `null`. `null` projects plain white. |
| `opacity` | `1` | Coverage multiplier, `0..1`. |
| `sortOrder` | `0` | Integer. Where decals overlap, higher lands on top. Ties break by id, never by distance. |
| `angleFade` | `0.3` | Fade on surfaces turned away from the projector: the weight is `smoothstep(0, angleFade, dot(N, boxY))`, where `boxY` is the box's own +Y axis. `0` disables the test, and the decal then lands on walls and back faces inside the box too. |
| `depthFade` | `0.2` | Feather toward the box's top and bottom faces, as a fraction of its half-height. `0` is a hard cut. |
| `affects` | all `true` | `{ albedo, normal, surface, emissive }`. `surface` is roughness, metallic and AO under **one** coverage. |
| `receivers` | `'all'` | `'terrain'` keeps the decal off everything but landscapes. Either way it keeps off a surface whose material has `receiveDecals: false`. See below. |
| `pattern` | `'material'` | `'radial'` draws the procedural gradient in `radial` instead of the material. |
| `radial` | see below | The gradient's parameters. The setter accepts a `Partial`. |
| `albedoOpacity` | `1` | The albedo's share of the coverage, `0..1`. Roughness, metallic, AO and the normal keep the full coverage, so a near-black base colour at `0.3`–`0.5` darkens the ground under it while its roughness turns wet: a film of clear liquid. |
| `flipbook` | `null` | `{ columns, rows, frames, fps, loop, blend }`: play the material's maps as an atlas, every map from the same cell, left to right from the top row. See below. |

`affects` and `radial` return live objects, so you can mutate them in place. From the material, a
decal reads the base colour, whose alpha times the material's `opacity` is the coverage. It also
reads the normal map, the ORM maps or the roughness/metallic scalars, the emissive colour and map,
and the mask map's red channel, which scales coverage. Height, parallax and cutout settings do not
apply.

```ts
get volumeMatrix: mat4 ; get invVolumeMatrix: mat4   // unit cube <-> world; live scratch, copy to keep
get mirrored: boolean        // det(worldTransform) < 0: the renderer culls the other face set
get writesSurface: boolean   // albedo, surface, or a normal map to write
get emits: boolean           // affects.emissive, and something non-zero to emit
```

**Flipbooks.** The clock is the decal's own: `flipbookTime` starts at 0 on its first update in play and
runs on scaled application time (slow motion and hit-stop slow it too); `playFlipbook()` restarts it. Before it
has ever played (`flipbookTime` is `Infinity`: Studio, a thumbnail) the last frame shows, so a
one-shot is seen as it ends. Without `loop` the last frame holds; `blend` cross-fades each frame into the
next. The FX Creator's liquid floor decals are such atlases, with the block to play them in their sidecar.
`decalFlipbookFrame(flipbook, time)` is the cell maths as a pure function.

`getBoundingBox()` and `getBoundingSphere()` are overridden to use the box's eight corners, so
changing `size` moves the bounds and frustum culling follows. `scene.decals` is the scene's typed
set. A decal serializes under one nested `decal` key, material included, and a missing or malformed
key reads back as its default. `decalLocalToUV(local)`, `radialDecalT(local, shape)` and
`radialDecalWeight(t, exponent, curve, falloff)` are the shader's projection and gradient maths as pure
functions.

**How it renders.** Every route draws the box's back faces with no depth test and rebuilds the
surface position from the depth buffer. That is what lets the camera stand inside the box.

| Route | When | Lands on |
|---|---|---|
| **Surface**: albedo, normal, roughness/metallic/AO | After the geometry pass, before SSAO and lighting. Written into a three-target DBuffer, then resolved into the G-buffer, so the decal is **lit** like the surface underneath. | **Deferred receivers only**: PBR meshes, landscapes, foliage and deferred custom materials. |
| **Emissive** | After lighting, added to the image before fog. As bright as a mesh wearing the same material. It blooms wherever the surface underneath would, because the bloom mask is left untouched. | **Every opaque surface**, including forward-shaded ones. |
| **Overlay** | Used **instead of** the other two routes for an editor-only decal (`markEditorOnly`). Drawn as unlit chrome in the Studio overlay layer after the post chain, using the un-jittered camera so it does not shimmer under TAA. The landscape brush is drawn this way. | Every opaque surface. Never in a build. |

The passes are labelled `decals.receivers` (with `decalExclusions`), `decals` and `decals.resolve`,
`decals.emissive`, and `overlay.decals`. You can switch `decals` and `decals.emissive` off from the profiler.

**`receivers: 'terrain'`** keeps a rock or a grass blade standing inside the box clean, on every
route. It costs one depth-only pass over the landscape chunks in any frame where such a decal is
visible. A pixel counts as terrain when its depth matches the terrain-only depth to within
`0.02 + 0.002·d` world units, where `d` is the distance from the camera. That is 4 cm at 10 m and
22 cm at 100 m. Anything within that margin of the ground, like the foot of a rock, still takes the
decal.

**The radial pattern** is a procedural gradient for ground indicators: an area-of-effect ring, a
selection circle, Studio's terrain brush. `t` is the distance from the box's vertical axis as a
fraction of its half-width, which makes an ellipse when the box is not square; with `shape: 'square'`
it is the Chebyshev distance instead, and the pattern fills the box's footprint. Nothing lands past
`t = 1`:

```ts
w     = radialDecalWeight(t, exponent, curve, falloff)   // 'power': exponent <= 0 ? 1 : pow(1 - t, exponent)
color = mix(outerColor, innerColor, w)
```

| Field | Default | Meaning |
|---|---|---|
| `innerColor` | `[1, 1, 1, 1]` | Colour and coverage at the centre (`w = 1`). |
| `outerColor` | `[1, 1, 1, 0]` | Colour and coverage at the rim (`w = 0`). |
| `curve` | `'power'` | `'power'` is `pow(1 − t, exponent)`. `'smooth'`, `'linear'`, `'sphere'` and `'tip'` hold full weight over the inner `1 − falloff` of the radius, then fall to `0` at the rim with that profile. |
| `exponent` | `1` | The `power` curve's exponent. `0` is a flat, uniform disc. |
| `falloff` | `0.5` | The other curves' falloff: the fraction of the radius the weight falls over. `0` is a hard edge. |
| `shape` | `'circle'` | `'circle'` or `'square'`. Rotate the node to turn a square. |
| `ringColor` | `[1, 1, 1, 0]` | An outline just inside `t = 1`. Alpha `0` disables it. |
| `ringWidthPx` | `1.5` | Ring width in screen **pixels**, so it stays crisp at any distance. |
| `emissive` | `0` | Multiplier on the pattern colour for the emissive route. `0` means not emissive. |

Colours are RGBA `0..1` and **sRGB-authored**, like every picker colour. The curves are the terrain
brush's own: `radialDecalWeight(t, brushFalloffExponent(f))` equals `curveWeight(t, f, 'soft')`, and each
band curve equals `curveWeight` of the same name, so the brush cursor shows exactly what the next stroke
will do.

> **Known limits.**
>
> - **No surface decals on forward-shaded surfaces.** Blinn-Phong (`Material.BlinnPhong`; the
>   Add-catalog primitives start with PBR, `Material.Default`, and take them), Cel and forward custom materials are lit straight into the
>   image after the G-buffer is resolved, so there is nothing for the decal to write into. They
>   still receive the emissive route. Unlit Basic surfaces are skipped by the surface route as
>   well: zero albedo is how the G-buffer marks a pixel unlit, and a decal giving it albedo would
>   light it. A PBR surface whose base colour is exactly black shares that marker and is skipped too.
> - **Transparent surfaces receive nothing.** The decal lands on the opaque surface behind them.
> - **No surface decals in the forward pipeline** (`graphics.deferred: false`), which has no
>   G-buffer. Emissive and overlay decals still work there. **No decals at all in light-probe
>   captures**, so a decal never shows up in a probe's reflections.
> - **The opt-out is per material.** A material with `config.receiveDecals: false` (**Receive decals**
>   in the material editor) takes no decal on any route. There is no stencil buffer to carry the flag,
>   so it works as `receivers: 'terrain'` does, the other way round: in a frame with a decal on every
>   surface in view, the surfaces with the flag off that such a decal's box reaches are drawn into a
>   depth of their own (`decalExclusions`), and a pixel matching it to within the same margin is left
>   alone. A cut-out surface opts out as its whole card, not its cutout.
> - **The image is shown once, never tiled.** Decal textures are sampled at least half a texel inside
>   their edges, so a repeat-wrapped texture cannot bleed its opposite edge in along the box border.
>   A texture's wrap mode has no effect on a decal.

---

## Terrain and 2D

### LandscapeNode — `'landscape'`

```ts
get terrain: Terrain
setTerrain(t: Terrain): void
updateLod(camPos: vec3, settings: TerrainLodSettings): void
```

Its generated chunk children are excluded from serialization. Runtime API:
[Terrain and tilemaps](../scripting/terrain-tilemap.md).

### TilemapNode — `'tilemap'`

```ts
get tilemap: Tilemap
setTilemap(t: Tilemap): void
```

### SpriteNode — `'sprite'`

```ts
get sprite: Sprite
get/set constraints: 'free' | 'spherical' | 'cylindrical'    // billboarding (render/billboard.ts)
tileset: string ; tileIndex: number ; tint: vec3 ; opacity: number
sprite.blend: 'alpha' | 'additive'                           // additive adds light: fire, glows
sortingOrder: number                                         // higher draws on top; 0 = by depth
pivot: [number, number]                                      // the image point at the origin: 0,0 bottom-left
flipX: boolean ; flipY: boolean                              // mirror the image about the pivot
quadMatrixInto(out: mat4, camera: Camera): mat4              // the quad as drawn: billboarded, sized, pivoted
uvRect(): [number, number, number, number]
initializeSprite(): void
```

A sprite whose tileset has **pixels per unit** is its tile's pixel size over that many pixels per unit,
times its scale; without it, a unit quad sized by its scale.

### ParallaxLayerNode — `'parallaxLayer'`

Extends `SpriteNode`: a 2D backdrop that moves with part of the camera's travel and tiles to fill the view.

```ts
parallax: [number, number]      // share of the camera's travel it moves with: 1 the world, 0 the screen
repeatX: boolean ; repeatY: boolean   // tile along the axis (the tileset must be the one whole image)
scroll: [number, number]        // a drift of its own, units per second
```

Never picked in the viewport.

### Camera2DNode — `'camera2D'`

Extends `CameraNode`: the 2D camera. Orthographic, sized in art pixels, following a node through rooms.

```ts
pixelsPerUnit: number                      // art pixels per world unit (16)
referenceResolution: [number, number]      // the view in art pixels, at least, at zoom 1 (480 x 270)
zoom: number ; pixelPerfect: boolean       // pixel-perfect: whole screen pixels per art pixel
followTarget: string                       // the NAME of the node to follow
followOffset: [number, number] ; deadzone: [number, number]
damping: number ; lookAhead: number
confineToRooms: boolean ; roomTransitionSeconds: number
get room: Room2DNode | null ; get inRoomTransition: boolean
get viewZoom: number ; get inZoomTransition: boolean   // the zoom on screen: `zoom`, or a room's (never written to `zoom`)
get layout: { scale, virtualWidth, virtualHeight }   // the last frame's fit
shake(amplitude: number, seconds?: number, frequency?: number): void
snapToTarget(): void                        // jump to the target, no damping or slide (after a respawn)
fitView(width: number, height: number)      // called by the renderer each frame
```

It moves in the scene's late pass, only while the application plays. A `postChain` entry of one of its own passes may
carry `resolution: 'art'`: see [Post-processing chain](../scripting/rendering.md#post-processing-chain).

### CharacterBody2DNode — `'characterBody2D'`

A 2D character's body: a box standing on its feet at the node, moved by the 2D physics.

```ts
size: [number, number] ; layer: number ; stepHeight: number ; flipSprites: boolean
oneWayPlatforms: boolean                           // off: passes through one-way platforms (a flier)
movement: 'walk' | 'fly'
walkSpeed ; runSpeed ; acceleration ; deceleration ; airControl: number
jumpHeight ; jumpTimeToApex ; fallGravityMultiplier ; maxFallSpeed: number
coyoteSeconds ; jumpBufferSeconds ; gravityScale: number ; driveWithoutController: boolean
velocity2D: [number, number] ; isJumping: boolean
drive(): ControlIntent                             // world axes: move[0] +x, move[1] +y
get controller: ControllerNode | null              // the one controlling it
get isGrounded ; onWall ; onCeiling ; onSlope ; facing ; canJump ; jumpRequested
get justJumped ; justLanded ; justDroppedThrough ; gravity ; jumpSpeed
consumeJump(): boolean ; teleport(x, y)
onMove2D(dt, substep): boolean | void              // a script's moves, every physics substep
```

### Body2DNode — `'body2D'`

```ts
size: [number, number] ; kind: 'solid' | 'oneWay' ; enabled: boolean
shape: 'box' | 'circle' | 'capsule' | 'polygon'
radius: number                             // a circle's
points: number[]                           // a polygon's corners [x0, y0, x1, y1, ...], its own units (its hull is met)
mass: number ; gravityScale: number        // mass > 0 on a box: it falls and lands
layer: number ; mask: number               // tilemaps are on layer 1
velocity2D: [number, number] ; grounded: boolean ; get isDynamic: boolean ; get isShaped: boolean
outline(out?): number[]                    // the shape's corners in its own units, counter-clockwise
worldOutline(): { verts, count, version }  // turned, scaled and moved with the node
bounds(out?): [minX, minY, maxX, maxY]
```

A box stands square to the world, sized by `size`; a circle, capsule (12-sided, flat on top) or polygon turns and
scales with its node, and only a box falls. The shape fields and methods are `Shape2DNode`'s, which it shares with the
Light Occluder 2D.

### LightOccluder2DNode — `'lightOccluder2D'`

```ts
size, shape, radius, points               // a Shape2DNode: the Collider 2D's shapes
insideLit: boolean                        // default true: the shadow starts at its far side, its own area is lit
enabled: boolean
outline(out?) ; worldOutline() ; bounds(out?)
worldPolygon(out?): number[]              // world corners, counter-clockwise (a box: its bounds)
```

A shape that blocks 2D lights that Cast Shadows in the flat 2D frame (`scene.lightOccluders2D`): each such light
tests the edges of the occluders within its range, per pixel. An occluder holding a light does not block it; hidden or
not `enabled`, it blocks nothing. It draws nothing in the application. Feature `world2d`. See
[2D shadows](../studio/tilemap-2d.md#2d-shadows).

A 2D trigger is a [TriggerNode](#triggernode--trigger) in a 2D scene.

### Room2DNode — `'room2D'`

```ts
size: [number, number]          // the whole rectangle, world units, centred on the node
zone: string                    // a free label
cameraZoomEnabled: boolean      // the camera takes cameraZoom while the followed node is in the room
cameraZoom: number              // as Camera2DNode.zoom (at least 0.05)
cameraZoomEasing: 'instant' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut'   // how the zoom changes, in and out
cameraZoomSeconds: number       // how long it takes
bounds(out?): [minX, minY, maxX, maxY]
contains(x: number, y: number): boolean
```

The followed node and the room hear `onRoomEnter(other)` / `onRoomExit(other)` when the node crosses
into or out of it ([Lifecycle](../scripting/lifecycle.md)).

### AnimatedSpriteNode — `'animatedSprite'`

Extends `SpriteNode`.

```ts
frames: number[] ; frameSource: 'node' | 'tile'
fps: number ; loop: boolean ; randomStart: boolean   // randomStart: each copy begins on a random frame
get currentTile: number ; get/set currentFrame: number
reset(): void
animationSet: SpriteAnimationSet | null ; animationSetId: string | null   // clips + optional state machine
play(name, restart?) ; resumeMachine() ; setParam(name, value) ; fireTrigger(name)
get clip ; state ; isFinished ; normalizedTime ; clipFrame ; clipNames
speed: number ; paused: boolean
```

---

## Audio

### SoundNode — `'sound'`

```ts
play(options?: { offset?: number; restart?: boolean; vary?: boolean; slice?: string; volume?: number }): void
audition(options?): void        // play whatever the scene's sound setting, heard from up close (an editor's preview)
stop(): void ; pause(): void ; resume(): void          // every voice
fadeTo(volume: number, seconds: number): void
get isPlaying: boolean ; get activeVoices: number
get level: number               // 0..1, how loud it is where the listener is (its loudest voice through its falloff or area)
get listenerDistance: number    // metres
get occluded: number            // 0 clear, 1 blocked, as the last occlusion test found
areaWeightAt(p: vec3): number   // ambient: 0..1, how much of it is heard at a point (1 for the whole scene, or spatial)
get areaWeight: number          // ambient: 0..1, how much of it the listener hears now (eased toward areaWeightAt)
get bounded: boolean            // ambient within an area (not the whole scene)
syncSpatial(): void ; syncArea(): void                 // run by the scene's audio pass
```

Properties: `mode` (`'ambient' | 'spatial'`), `sampleId`, `volume`, `loopMode`
(`'inherit' | 'on' | 'off'`), `playOnStart`, `spatial`, plus the shortcuts `distanceModel`,
`refDistance`, `maxDistance`, `rolloffFactor`. Overlap: `voices` (1..32; 1 restarts), `whenFull`
(`'oldest' | 'quietest' | 'farthest' | 'skip'`), `voicesStayPut`, `pitchVariation` (semitones),
`volumeVariation`, `retrigger` (seconds). Occlusion (spatial only): `occlusion`, `occlusionLayers` (a collision
layer mask), `occludedCutoff` (Hz), `occludedVolume` (dB); the scene's audio pass tests it with a ray from the
listener within the frame's ray budget and eases its voices to the result. Area (ambient only): `wholeScene`,
`areaSize` (full extents under the node transform, min 0.01), `areaBlendDistance`; saved as
`area: { size, blendDistance, wholeScene? }`, and a Sound node saved without `area` is the whole scene's.

> `play()` is a silent no-op when `scene.soundsEnabled === false`; `audition()` is not.

### VideoNode — `'video'` *(experimental)*

A video asset playing in the scene (the `video` feature, [Video](../studio/video.md)). Its picture is the texture
`video:<videoId>` (`textureId`), which a material slot names to show it; with `showIn` set it shows itself in its parent
Model's or Decal's material.

```ts
play(options?: { offset?: number }): void   // from offset seconds, else where it is (the start once ended)
audition(options?): void        // play whatever the scene's sound setting (Studio's Preview)
stop(): void ; pause(): void ; resume(): void ; seek(seconds: number): void
get playhead: number ; get duration: number ; get isPlaying: boolean ; get ready: boolean
get videoSize: [number, number] ; get textureId: string | null
onEnded(fn: () => void): () => void   // each time it plays to its end (not when it loops); returns the unsubscribe
gain: number                    // runtime multiplier on volume (a sequence's fades); not saved
```

Properties: `videoId`, `playOnStart`, `loop`, `muted`, `volume` (0..1), `playbackRate` (0.0625..16), `bus`
(default `'sfx'`), `spatial`, plus `distanceModel`, `refDistance`, `maxDistance`, `rolloffFactor`; `showIn`
(`'none' | 'emission' | 'baseColor'`), `pauseWhenUnseen`, `captions`. Saved as `video: { videoId, … }`, only what
differs from the defaults. It pauses with the application unless its `processMode` keeps it running. One node writes a
video's picture at a time: the one that last started playing it.

> `play()` is a silent no-op when `scene.soundsEnabled === false`; `audition()` is not.

### ReverbZoneNode — `'reverbZone'`

A box with a sound of its own: while the LISTENER is inside, the place's reverb (the environment aux) becomes the
zone's, blended in by `weightAt(listener)` over `blendDistance` at the faces, and its mixer snapshot is laid over the
mix at that weight. Overlapping zones apply lowest `priority` first, each blended over the result so far (the larger
box first at equal priority), over the project's environment (`AudioProjectSettings.environment`).

```ts
size: [number, number, number]       // full extents, before the node transform; min 0.01
blendDistance: number ; priority: number ; enabled: boolean
preset: string                       // REVERB_PRESETS id ('room', 'hall', 'corridor', 'cave', 'cathedral', 'forest',
                                     // 'underwater', 'none') or 'custom'; picking a preset copies its params
decay: number ; preDelay: number     // seconds; setting any param makes the zone 'custom'
damping: number                      // Hz
wet: number                          // dB
snapshot: string                     // a mixer snapshot by name or id, '' for none
get environment: EnvironmentParams   // what it plays
weightAt(p: vec3): number            // 0..1, 0 when disabled
```

### ListenerNode — `'listener'`

Ears in the scene: while one is active, spatial sounds, reverb zones and occlusion are heard from where it stands
instead of from the camera. `scene.audioListener` is the one heard from: the one a script chose
(`Audio.listener`), else the first active one in the tree, else null (the camera).

```ts
active: boolean                 // true; off, it is never heard from
facing: 'node' | 'camera'       // what turns the ears: the node, or the active camera
get isCurrent: boolean
makeCurrent()                   // Audio.listener = this
```

### DialogueNode — `'dialogue'`

Dialogue (audio/dialogue): plays its lines (`dialogue`, an embedded copy; `dialogueId` the `.dialogue` asset) one at a
time — each voice a one-shot at its speaker's node (by name) or this node, its caption following the voice's segments —
or, in random mode, one bark a play. Fires DialogueStart, Line, each line's event, LineEnd, DialogueEnd at itself on
its channel (`dialogue` unless `channel` names another; a line's event can name one itself, `'fx:Reveal'`).

```ts
dialogue: DialogueData ; dialogueId: string | null ; dialogueName: string
playOnStart: boolean ; spatial: boolean ; captions: boolean ; volume: number
channel: string ; get eventChannel: string   // as typed; the one it fires on ('dialogue' when channel names none)
play(from?: string | number) ; playLine(which) ; skip() ; stop(announce?) ; audition(from?)
get isPlaying ; get finished ; get currentLine: DialogueLine | null
frame(appPaused)               // run by the scene's audio pass
```

### MusicNode — `'music'`

Adaptive music (audio/music): plays its music (`music`, an embedded copy; `musicId` the `.music` asset it came from) on
the audio clock, each stem a buffer source into its sample's rack, and fires its events at itself on its channel
(`music` unless `channel` names another).

```ts
music: MusicData ; musicId: string | null ; musicName: string
playOnStart: boolean ; volume: number ; intensity: number ; pausesWithApp: boolean
channel: string ; get eventChannel: string   // as typed; the one it fires on ('music' when channel names none)
play(section?) ; audition(section?) ; stop(fade?) ; pause() ; resume()
goTo(section, { at?: 'now' | 'beat' | 'bar' | 'end', fade? }) ; stinger(name): boolean ; setLayer(stem, dB, seconds?)
get isPlaying ; get isPaused ; get section: string ; get bar: number ; get beat: number ; get sectionTime: number
get heardTime ; get musicTime ; get musicBeat ; get beatPhase   // on the audio clock as heard
timeline(from?, to?): MusicSpan[] ; timeOfPress(press): number ; offBeat(press): number | null
frame(appPaused)               // run by the scene's audio pass
```

### FootstepsNode — `'footsteps'`

Steps that sound like the ground: listens at its parent for the character's clip marker (`event`, `footstep` by
default; counted, so the animator fires it) and plays the footstep of the surface under it (a ray down, through
`resolveSurfaceId`: water, the collider stood on, the landscape, the default) as loud as the pace.

```ts
event: string ; fallbackSurface: string | null ; enabled: boolean
volume: number ; quietVolume: number    // 0..1: every step's level, and a step's at a standstill
fullSpeed: number ; rayLength: number   // m/s for full level; metres below it the ground is looked for
step(options?: FootstepOptions): SurfaceData | null
get lastSurface: SurfaceData | null ; get measuredSpeed: number
```

`scene.reverbZonesAt(p)` lists the zones reaching a point with their weights, in the order they apply;
`AudioManager.Instance.place` is the reverb the listener hears now.

### ParticleSystemNode — `'particleSystem'`

Plays an embedded particle system definition (see [Particles](../studio/particles.md)). The node owns
the clock and spawn ring; the renderer owns the GPU state and drains the node's queued steps each
frame. Nothing is read back, so `isAlive` comes from the clock, not a particle count.

```ts
play(): void ; pause(): void ; resume(): void ; restart(): void
stop(clear?: boolean): void          // clear: remove every particle at once
burst(count: number, emitterName?: string): void
setSystem(def: ParticleSystemDef, restart?: boolean): void
get isPlaying: boolean ; get isPaused: boolean ; get isAlive: boolean
```

Properties: `system` (read-only; replace through `setSystem`), `particleSystemId` (the `.vfx` it
mirrors, or null), `playOnStart`, `simulationSpeed`, `spawnRateScale`, `tint` (linear RGBA).
`setSystem` keeps live particles when every pool keeps its shape and rebuilds otherwise.

> While Studio is authoring, a system neither simulates nor draws when
> `scene.particlePreview === false`.

### SpriteEffectNode — `'spriteEffect'`

Plays an embedded sprite effect (see [Sprite Effects](../studio/sprite-effects.md)): one baked flipbook in place, drawn
by the particle renderer as one still particle, so it is lit as its bake allows and turns through a multi-view bake's
views. A liquid's effect lays its stain, a decal flipbook, under it in the application (never saved, never in Studio's edit
view). With `castShadow` on, it casts the sun's shadow: its frame on a card turned to the sun.

```ts
static spawn(effect: SpriteEffect | SpriteEffectDef, parent: Node, position: ArrayLike<number>,
             options?: { normal?: ArrayLike<number>; scale?: number; name?: string }): SpriteEffectNode
setEffect(effect: SpriteEffectDef): void   // plays the new effect from its start
play(): void ; restart(): void ; stop(clear?: boolean): void
get age: number                             // seconds since it started, scaled by its speed; -1 before
```

Properties: `effect` (read-only; replace through `setEffect`), `spriteEffectId` (the `.spritefx` it mirrors, or null),
`speed`, `stain` (lay the stain), `removeWhenDone` (what `spawn` sets: gone once a one-shot has played and its stain
faded), `castsShadow`, and a Particle System node's `tint` and `playOnStart`. A one-shot dispatches
`spriteEffect:finished` (`SPRITE_EFFECT_FINISHED`) at itself when it has played. `spawn` turns the effect's up to
`normal`, so a stain is laid on the surface hit.

### ForceFieldNode — `'forceField'`

A volume that pushes particles of emitters with the Force Fields module. Up to 16 act at once.

Properties: `kind` (`'directional' | 'radial' | 'vortex' | 'turbulence' | 'drag'`), `shape`
(`'global' | 'sphere' | 'box'`), `strength`, `radius`, `extents` (box half extents), `falloff`
(0..1), `frequency` (turbulence), `enabled`, `affectsWind`. Direction and vortex axis are the node's
local +Y; a box is axis-aligned in the world.

With `affectsWind` the field is also local WIND: it joins the WindNode's field, so foliage bends to it,
Scene-wind particles ride it and `windAt` reads it. In wind terms strength is air speed in m/s —
directional along +Y, radial toward the centre (negative is a blast), vortex round +Y with a calm eye a
fifth of the size, turbulence the speed of divergence-free eddies carried by the wind — and for drag the
fraction of the wind it blocks (a shelter). The first 8 such fields count; particle passes list them
first, so foliage, particles and the CPU see the same ones. The Wind presets (`gustCorridor`,
`whirlwind`, `windBlast`, `windEddies`, `windShelter`) set it.

### LineNode — `'line'`

A line through points, in a 2D or a 3D scene. See [Line](../studio/lines-trails-shapes.md#line) for what each setting
does.

```ts
points: [x, y, z][]              // copies, in the node's space: assign the list, or use the methods
setPoint(index, point)  addPoint(point, index?)  removePoint(index)
get pointCount: number  get length: number
pointAt(t)  worldPointAt(t)      // t from 0 (its start) to 1, by distance along it
closed  smooth  join: 'round' | 'miter' | 'bevel'  cap: 'butt' | 'square' | 'round'
dash  gap  dashOffset            // dash 0 draws it whole
```

What a Line and a Trail share: `width`, `widthUnits` (`'world' | 'pixels'`), `widthCurve`, `color`, `opacity`,
`gradient`, `textureId`, `textureMode` (`'stretch' | 'tile'`), `tileLength`, `textureScroll`, `blend`
(`'alpha' | 'additive'`), `intensity`, `softness`, `facing` (`'camera' | 'flat'`), `sortingOrder`, `onTop`. A curve and
a gradient are replaced, not changed in place.

```ts
const cable = new LineNode('cable', { points: [[0, 3, 0], [2, 2.2, 0], [4, 3, 0]], smooth: true, width: 0.03 })
this.scene.addNode(cable)
```

### TrailNode — `'trail'`

A ribbon left in the world by what carries it, or the surface a blade sweeps. See
[Trail](../studio/lines-trails-shapes.md#trail). Everything a Line and a Trail share, and:

```ts
emitting: boolean                // off, it leaves nothing new
shape: 'ribbon' | 'blade'  base  tip      // a blade's two points, in the node's space
lifetime  maxLength  minDistance  smoothing  breakDistance
clear()                          // remove what it left
breakTrail()                     // the next point is not joined to the last
applyPreset(idOrPreset)          // one of TRAIL_PRESETS: 'engine', 'smoke', 'blade', ...
get points: readonly TrailPoint[]         // oldest first
```

Two methods to override, in a script on the trail or a class that extends it. `onTrailPoint(point)` runs as each point
is left; `onTrailUpdate(points, delta)` runs every frame before the trail is drawn. A `TrailPoint` has `position` and
`tip` (a blade's other side), in the world, `age` in seconds, and `width`, `color` and `alpha`, which multiply the
trail's own.

```ts
import { TrailNode, type TrailPoint } from 'cleo'

export default class SmokeNode extends TrailNode {
  onTrailUpdate(points: readonly TrailPoint[], delta: number) {
    for (const p of points) { p.position[1] += 0.6 * delta; p.width = 1 + p.age * 2 }
  }
}
```

### DrawnShape2DNode — `'shape2D'`

A flat shape in a 2D scene (**Shape 2D** in Studio). See [Shape 2D](../studio/lines-trails-shapes.md#shape-2d).

```ts
form: 'rectangle' | 'roundedRectangle' | 'ellipse' | 'capsule' | 'ring' | 'star' | 'regular' | 'polygon'
size: [w, h]  cornerRadius  sides  innerRadius
points: number[]                 // a polygon's corners, flat xy pairs; it may fold inward
fill  color  gradient  gradientType: 'linear' | 'radial'  gradientAngle
textureId  textureMode: 'stretch' | 'tile'  tileSize
outlineWidth  outlineColor  opacity  intensity  blend  sortingOrder  lit  shadowIntensity
solid: 'none' | 'solid' | 'oneWay'  layer  mask
bounds()  worldOutline()
```

### ClothNode — `'cloth'` *(experimental)*

A rectangular cloth panel simulated on the CPU (XPBD): a cape, a banner, a flag. A `ModelNode` underneath,
so it draws, shadows and takes a material like one; its mesh is rebuilt from its options and never saved.
It simulates while the scene plays and shows its rest shape while authoring. The panel lies in the node's
local XY plane, hanging down −Y.

Options (`node.options`, changed with `node.setOptions({...})`): `width`, `height` (metres),
`columns`, `rows` (particles, 2..64), `pinEdge` (`'top' | 'left' | 'none'`), `stiffness`, `bend`,
`damping` (0..1), `mass` (kg), `thickness` (metres kept off colliders), `windResponse` (multiplier on
the scene's `WindNode`), `collideWithOwner` (the ragdoll capsules of the character it hangs from),
`bone` (a humanoid slot such as `'chest'`, or a bone name: the held edge rides that bone instead of the
node), `enabled`. `particlePositions` is the simulated world positions, or null at rest.

### WaterVolumeNode — `'waterVolume'` *(experimental)*

One body of water (`water/waterShapes.ts`), of one `waterType`: `river` (a spline through `points`, each
`{ pos, width, depth, flowSpeed }`), `lake` (a level surface at the node's height inside the smooth closed
outline through its `points`), `ocean` (a level surface at the node's height `extent` metres each way, 0 =
endless) and `pool` (a level block `size` big centred on the node, its top face the surface). The body is
in the node's units (position and scale apply, rotation is ignored). A river's surface never rises on the
way down. Its `flowsFrom` / `flowsInto` name the Water nodes it flows from and into (by id): it never stands
above the one or runs below the other, so the two meet, and where they overlap the other node's water is the
water there (`handOver()`; an endless ocean only where its water stands over the ground). A legacy node's
`size` loads as a pool; an older node holding a list of `shapes` loads as one node per shape.

Every dynamic physics body inside is buoyed by Archimedes' principle: its colliders are sampled, and each
submerged sample is pushed by the weight of the water it displaces, at that point and along the water's
slope (down a wave's face, down a river's gradient), so whether a body floats follows from its **mass**
against its collider volume and a tipped body rights itself. Drag pulls each sample toward the water's own
velocity there (the current with `currents`, plus the waves' orbits), for the water displaced, so what
floats rides the waves that are drawn (they share a clock in Play, `physics/water/waterClock.ts`). Where
two Water nodes overlap, each sample is in one of them. Character bodies are skipped unless `affectCharacters`.

`soundSurface` (a sound surface's id, or null) is what a step more than 3 cm deep in it and a hit in it sound like
(audio/surfaces.ts).

The surface carries a swell (`waveAmplitude`, `waveFrequency`) and up to forty sharp-crested waves (afl_ext's
exp(sin) waves, MIT) shaped by `windSpeed` over `fetch` metres of open water (0: the body's own), the longest
travelling toward `waveDirection` degrees, scaled by `waveScale`, the short ones crowded onto the long ones'
crests by `choppiness`, and dying down within `shoreFade` metres of a shore. A river's waves are raised by
its current instead (`wavesForCurrent`, for the speed `flowReference()` gives: the baked current's, else the
fastest drawn `flowSpeed`), scaled along it by the water's speed and carried downstream with it. The same
sum (`physics/water/waves.ts`) floats the bodies and draws the surface.

A flow bake (`bakeId`, `water/bake/`) is one shallow-water simulation of every water joined through
`flowsFrom` / `flowsInto`, run over the landscape and the static colliders until it settles: each node then
draws and floats bodies on its share of the settled heights, currents and foam. `bakeSignature()` is what the
bake depends on (the system's bodies, placements and `bedRoughness`, the ground and the colliders in reach);
a bake whose signature no longer matches is dropped for the water as drawn.

Properties: `waterType`, `points`, `size`, `depth`, `extent`, `carve`, `flowsFrom`, `flowsInto`,
`waterBody` (all of them at once, as plain data), `density` (kg/m³, default 1000), `linearDrag`, `angularDrag` (per second at full
submersion), `waveAmplitude`, `waveFrequency`, `windSpeed`, `fetch`, `waveDirection`, `waveScale`, `choppiness`,
`waveSpeed`, `shoreFade`, `currents`, `waterMaterial`, `waterMaterialId`, `bakeId`, `bedRoughness`, `affectCharacters`,
`reactsTo` (the collision layers it reacts to, a mask, -1 every layer: bodies on them ripple and splash it, static
colliders on them shape its flow and its bake), `spray` (0..2, default 1: the droplets, foam and mist its running
water throws), `surfaceNodeId`, `splashTemplate`, `wadeSplashTemplate`, `enabled`.
`disturbances` lists what crossed its surface at the last update in Play (each body's waterline centre and radius,
how much of it the surface cuts, its velocity against the water's), what the live waves round the camera are
raised by. Helpers: `resolved()` (the body in world space), `joinedNodes()`,
`handOver()`, `waves()`, `flowReference()`, `bakeSignature()`, `columnAt(x, z, time?)` (resting or waved surface, floor, flow and distance to
shore, or null), `worldBox()`, `surfaceHeightAt(x, z, t)`, `contains(p)`, `depthAt(p)`, `version` (bumped
by every body or wave edit) and `resolveKey()` (which also changes when the water a river joins moves).

In play it also disturbs its surface: if the `surfaceNodeId` model's custom material declares vec4
uniforms `ripple0`..`ripple11`, they are filled each frame with expanding rings (`[x, z, startTime,
strength]`, startTime on `u_time`'s clock) from characters wading and bodies floating or splashing in;
and `splashTemplate`, when set, is instantiated at the surface where something enters or wades,
`wadeSplashTemplate`, when set, for the steps of a character wading (every 0.45 s while it moves).

---

## UI

Fifteen types. Screen-space UI **ignores `Node.position` / `rotation` / `scale` entirely** — layout
is an anchor pair plus two offsets. Only a world-space `UIRootNode`
uses the node transform. UI is also the only node family that persists `visible`.

Authored properties shared by every UI node: `anchorMin`, `anchorMax`, `offsetMin`, `offsetMax`,
`pivot`, `rotationDeg`, `scale2d`, `opacity`, `tint` (**sRGB 0..1 RGBA**, not linear), `zOrder`,
`interactive`, `clip`, `sizing` (`'fixed' | 'content'`), `padding`, `borderRadius`, `borderWidth`,
`borderColor`. Helpers: `setRect(x, y, w, h)`, `setAnchor(x, y)`, `stretch(l, t, r, b)`.

Resolved, read-only, and **live objects rewritten in place**: `rect`, `localRect`, `screenRect`,
`clipRect`, `resolvedOpacity`, `resolvedVisible`, `onScreen`, `layoutVersion`, `revision`,
`measuredContentSize`, `uiChildren`. While the application runs, `hovered` and `held` say whether the pointer
is over an interactive element and pressed down on it.

Focus, on every UI node: `focusMode: 'auto' | 'always' | 'never'` and the named neighbours `focusUp`,
`focusDown`, `focusLeft`, `focusRight`, `focusNext`, `focusPrevious` (authored); `acceptsFocus`, `focused`,
`focusVisible` (read-only); `focus()`, `blur()`, `moveFocus(direction)`, `activate()` (what Submit does to the
focused element: a button presses, a toggle flips, a text field starts editing). Sends `ui:Focused`,
`ui:Blurred` and `ui:Cancel`. The screen stack itself is `UI.screens` (`push`, `pop`, `remove`, `clear`, `has`,
`top`, `list`), and `UI.focused` is the element holding the focus: see
[UI → Screens](../scripting/ui.md#screens). `UI.scale` is the player's UI size.

In a Column, Row or Grid, on every UI node: `grow`, `shrink`, `basis` (`-1`: its own size), `minSize`, `maxSize`,
`margin`, `alignSelf: 'auto' | 'start' | 'center' | 'end' | 'stretch'`, `ignoreLayout`; `preferredSize` (read-only)
is the size it asks for. `visible` is the element's own flag: hiding a panel leaves its children's flags as they were,
and `resolvedVisible` says what shows.

Looks, on every UI node: `gradientColor`, `gradientAngle`, `cornerRadii`, `shadowColor`, `shadowOffset`, `shadowBlur`,
`shadowSpread`; `style` (a theme style's name), `styleOverrides`, `isStyleOverridden(key)`, `resetStyleOverride(key?)`,
`look(state?)`, `lookState`, `effectivePadding`, `effectiveBorderWidth`, `styleBehaviour`; `animate(target, seconds?,
easing?)`, `stopAnimations(land?)`, `animating`. A styled value's getter
reads what shows. The theme itself: `setUITheme`, `uiTheme`, `resolveUIStyle`, `uiStyleNames`.

| Type | `nodeType` | Own API |
|---|---|---|
| `UIRootNode` | `uiRoot` | `space: 'screen' \| 'world'`, `referenceResolution = [1920, 1080]`, `scaleMode: 'constantPixel' \| 'scaleWithScreen' \| 'constantPhysical'`, `matchWidthOrHeight`, `referenceDpr`; world-space: `uiTargetId`, `referenceDistance`, `minScale`, `maxScale`, `billboard`, `clampToScreen`, `hideBehindCamera`, `depthComposite` (drawn into the frame, hidden by what is in front; readouts `wantsComposite`, `composited`); readouts `scaleFactor`, `origin`, `offscreen`, `edgeAngleDeg`, `planeMatrix`; focus: `focusWrap`; `respectSafeArea`; screen stack: `pausesApp`, `blocksAppInput`, `freesCursor`, `blocksBelow`, `closeOnCancel`, `initialFocus`, readouts `screenOptions`, `screenOrder` (0 when not open), `blocksPointer`; sends `ui:ScreenOpened`, `ui:ScreenClosed` |
| `UIPanelNode` | `uiPanel` | A rectangle. Container and background. |
| `UIStackNode` | `uiStack` | `direction: 'row' \| 'column'`, `gap`, `justify`, `align: 'start' \| 'center' \| 'end' \| 'stretch'`, `reverse`, `wrap` |
| `UISpacerNode` | `uiSpacer` | `flex` |
| `UIGridNode` | `uiGrid` | `columns` (`0`: as many as fit), `cellSize`, `spacing` |
| `UIListNode` | `uiList` | a Scroll: `itemTemplate`, `direction`, `gap`; `setItems(items, bind?)`, `items`, `entries`, `entryAt(i)`, `selectedIndex`, `select(i)`; sends `ui:Selected` |
| `UIScrollNode` | `uiScroll` | `vertical`, `horizontal`; `scroll` (runtime), `scrollBy(dx, dy)`, `scrollIntoView(node)`, readouts `maxScroll`, `contentSize` |
| `UITextNode` | `uiText` | `text`, `fontSize`, `fontFamily`, `fontWeight`, `align`, `vAlign`, `wrap`, `lineHeight`, `letterSpacing` (em); `textKey` (a key of the project's strings) and `displayText` (what shows); `richText`; `overflow` (`'visible'`, `'clip'`, `'ellipsis'`), `maxLines`, `shrinkToFit`, `minFontSize`; `announce` (a live region) |
| `UIImageNode` | `uiImage` | `textureId`, `fit: 'fill' \| 'contain' \| 'cover' \| 'tile'`, `uvRect` (the region shown), `slice` (nine-slice borders) |
| `UIVideoNode` | `uiVideo` | *(experimental, the `video` feature)* `videoId`, `fit: 'contain' \| 'cover' \| 'fill'`, `playOnStart`, `loop`, `muted`, `volume`, `playbackRate`, `bus` (default `'ui'`), `captions`; `play({ offset? })`, `audition()`, `pause()`, `resume()`, `stop()`, `seek(seconds)`, `playhead`, `duration`, `isPlaying`, `ready`, `onEnded(fn)`, `gain` |
| `UIButtonNode` | `uiButton` | `label`, `disabled`, `disabledTint`, `hoverTint` and `pressedTint` (laid over `tint` while hovered or held); handler **`onPress()`**; `press()`; sends `ui:Pressed` |
| `UIProgressBarNode` | `uiProgressBar` | `min`, `max`, `value`, `fillTint`, `direction: 'ltr' \| 'rtl' \| 'btt' \| 'ttb'`, `smoothing`, `get fraction` |
| `UISliderNode` | `uiSlider` | `min`, `max`, `step`, `value`, `fillTint`, `handleTint`, `vertical`, `get fraction`; handler **`onValueChanged(value)`**; `setValueFromFraction(f)`, `nudge(steps)` (what Navigate left/right does while it holds the focus); sends `ui:ValueChanged` |
| `UIToggleNode` | `uiToggle` | `checked`, `label`, `onTint`, `offTint`; handler **`onValueChanged(checked)`**; `toggle()`; sends `ui:ValueChanged` |
| `UIKeyCaptureNode` | `uiKeyCapture` | `action`, `part`, `device` (`'keyboard'`, `'gamepad'`), `slot`, `prompt`, `fontSize`; `binding`, `displayText`, `capturing`; `capture()` (resolves whether it bound), `cancel()`; sends `ui:Rebound` |
| `UITextInputNode` | `uiTextInput` | `value`, `placeholder`, `maxLength`, `password`, `readOnly`, `fontSize`; handlers **`onValueChanged(value)`**, **`onSubmit(value)`**; `setValueFromInput(next)`, `submit()`; `editing`, `setEditing(on)` (while editing, the keys type rather than navigate); sends `ui:ValueChanged`, `ui:Submitted` |

> Assigning `value` on a slider or toggle **does not** fire `onValueChanged` — only user input
> does. That is what stops a script that mirrors a value into a widget from re-entering itself.

## See also

[Node API](../scripting/node-api.md) · [API index](api-index.md) · [Add catalog](../studio/scene-authoring.md#the-add-catalog)
