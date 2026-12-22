# Rendering from script

Materials, lights, cameras and post-processing at runtime. Most of this is authored rather than
scripted; come here when an application needs to *change* the look — a damage flash, a night falling, a
scope overlay.

## Render settings

```ts
App.getRenderSettings(): RenderSettings | undefined
App.updateRenderSettings(settings: Partial<RenderSettings>): void
```

Partial-safe, so you write only what you are changing:

```ts
App.updateRenderSettings({ saturation: 0.4, vignetteStrength: 0.6 })
```

Every field is in [Render settings](../reference/render-settings.md).

A change lasts until the next scene switch, which applies the new scene's own settings, and **Stop**
undoes it in Studio.

### Ramping the look over time

```ts
onUpdate(delta: number) {
  const t = this.progress                       // 0 at dusk, 1 at dawn
  App.updateRenderSettings({
    saturation:       lerp(0.7, 1.0, t),
    vignetteStrength: lerp(0.55, 0.15, t),
  })
}
```

Saturation and vignette are cheap and safe to write every frame.

> **Don't ramp the exposure or the lamps for a day/night cycle.** Lights keep their real values and
> auto exposure follows them, as an eye does; how dark the night may look is the
> `exposureCompensationCurve` (`[ev100, stops]` keys on the metered EV), set once:
>
> ```ts
> App.updateRenderSettings({ exposureCompensationCurve: [[-2, -2.5], [4, -1.75], [9, -0.5], [12, 0]] })
> ```
>
> With auto-exposure on, the renderer ignores `exposure` entirely. And `exposureMinEV` is a
> **ceiling on brightness**, not a floor; lowering it is what makes a scene blow out.

## Materials

```ts
Material.Basic(props, config?)      // unlit
Material.Default(props?, config?)   // the default: PBR, roughness 0.5 unless given
Material.PBR(props?, config?)
Material.BlinnPhong(props?, config?) // forward only
Material.Cel(props?, config?)       // forward only
Material.Terrain(props?, config?)
```

`Material.Default` is what Studio's primitives start with and what a model given no material gets. It takes
every PBR property, and also the Blinn-Phong names: `diffuse` is read as `baseColor`, `emissive` as
`emissiveFactor`, `shininess` becomes roughness (shininess 32 is about 0.82), and the `base`, `normal`,
`emissive` and `specular` maps land in the PBR slots. `ambient`, the `specular` colour and `reflectivity` have
no PBR counterpart and are ignored; for those, use `Material.BlinnPhong`.

```ts
class Material {
  type: MaterialType
  properties: Map<string, any>
  textures: Map<string, string>     // slot -> TextureManager id
  config: {
    side?: 'front' | 'back' | 'double'
    transparent?: boolean
    castShadow?: boolean
    probeable?: boolean
    receiveDecals?: boolean         // false keeps every decal off it; stored only when false
    wireframe?: boolean
  }
}
```

Reaching a material from a node:

```ts
const mesh = this.findNode('Body') as ModelNode
const material = mesh.model.material          // or model.materials[i] for a submesh
material.properties.set('emissiveFactor', [1, 0.3, 0])   // PBR; a Blinn-Phong material's is 'emissive'
```

Per-instance changes affect that instance only — which is what lets one burning enemy glow without
the rest of them glowing too.

### Alpha

`alphaCutoff` of `0` **disables** cutout. Above zero it tests the `mask` texture's red channel (PBR
also falls back to base-colour alpha). Cutout casts correct shadows; blended transparency does not,
so prefer cutout for foliage and fences.

### Height and parallax

These live on the **material**, not in render settings: a height map (`textures.displacementMap`), a
depth in **world units** (`displacementScale`), `invertHeight` for depth maps, and `clipSilhouette`
to also clip flat `0..1`-mapped faces at their uv border.

A PBR material with a height map always runs parallax occlusion mapping — there is no on/off flag.
The march carves curved silhouettes (the ray bends with the surface's measured curvature and is
discarded where it leaves the relief) and writes the relief's depth, so intersections follow it.

> Depth is in world units for materials authored since that changed; older materials keep UV units,
> because converting the stored number needs the mesh's chart scale and one material can sit on both
> a cube and a photogrammetry scan. Studio shows what one UV unit is worth on the mesh in front
> of you and converts when you switch.

## Custom materials

```ts
CustomMaterial.Create(baseType: CustomBaseType,
                      renderMode: 'forward' | 'deferred' | 'screen' = 'forward',
                      config?)

fragmentSource: string
uniforms: CustomUniform[]      // 'float' | 'vec2' | 'vec3' | 'vec4' | 'int' | 'bool'
                               // | 'sampler2D' | 'samplerCube'
refreshType(): void
get wgslIsCurrent: boolean
```

Setting a uniform from script is how you animate a custom shader. Values are stored under the uniform's
**bare** name (the shader sees it as `u_dissolve`):

```ts
const custom = mesh.model.material as CustomMaterial
custom.properties.set('dissolve', this.dissolveAmount)
```

A texture or cubemap uniform takes a texture id in `textures`, under the same bare name. A `samplerCube`
names a 2 : 1 equirectangular **panorama**, which the engine wraps onto a mipmapped cube the first frame
it draws, and rebuilds when that texture changes:

```ts
custom.textures.set('noise', noiseTextureId)   // sampler2D u_noise
custom.textures.set('sky', panoramaTextureId)  // samplerCube u_sky
```

### Seeing the scene behind a transparent material

A **transparent forward** material (`config.transparent: true`) can read the opaque scene behind it,
which is what refraction, water depth and soft intersections need:

```glsl
vec2  cleoScreenUV()               // this fragment's uv in the screen-sized scene buffers
bool  cleoHasScene()               // true while the buffers below hold this frame's scene
float cleoSceneViewDepth(vec2 uv)  // view depth of the opaque scene there (the sky reads as far)
float cleoFragViewDepth()          // view depth of this fragment — subtract for the thickness between
vec3  cleoSceneColor(vec2 uv)      // the opaque scene's colour there, linear HDR
```

The colour is copied only on frames where a visible transparent material's source names
`cleoSceneColor` / `u_sceneColor`. An opaque material has no such snapshot (`cleoHasScene()` is
false). [`samples/water.glsl`](samples/water.glsl) is a complete example, with its uniforms in
[`samples/water.mjs`](samples/water.mjs).

A transparent surface can also reflect what is on screen:

```glsl
vec4 cleoScreenReflection(vec3 worldPos, vec3 R)  // rgb = the opaque scene where R lands, a = how far to trust it
```

It marches the world-space direction `R` from `worldPos` through the opaque depth, with the renderer's
[Screen-Space Reflections](../studio/rendering.md#screen-space-reflections) settings (off there, off
here). `a` is 0 where the ray leaves the screen, runs behind something or reaches the sky, so blend
your own reflection under it:

```glsl
vec3 R = reflect(-V, N);
vec3 reflection = u_useEnvMap ? textureLod(u_envMap, R, roughness * 4.0).rgb : skyColor;
vec4 ssr = cleoScreenReflection(fragPos, R);
reflection = mix(reflection, ssr.rgb, ssr.a);
```

Only a material whose source names `cleoScreenReflection` gets the helper and its two uniforms
(`u_ssrProjection`, `u_ssrParams`); every other material's prelude, and so its saved WGSL, is unchanged.

The frame stores light **pre-exposed** — multiplied by a power of two near the camera's exposure, so a
dark scene keeps the half-float buffers' precision (see
[Rendering](../studio/rendering.md#tone-and-post)). The engine's light inputs (`u_dirLight`,
`u_sceneAmbient`, the clustered lights, the sky light) and `cleoSceneColor` already carry it. Light your
material makes or reads raw does not, so multiply it by:

```glsl
float cleoPreExposure()   // the frame's pre-exposure; 1 by day, larger the darker the scene
```

```glsl
vec3 reflection = textureLod(u_envMap, R, roughness * 4.0).rgb * cleoPreExposure();
vec3 glow = u_glowColor * u_glowStrength * cleoPreExposure();
```

Without it such a term reads darker the darker the scene, by whole stops. Like the reflection helper,
it is opt-in: only a material that names it gets it, so no saved material's WGSL changes.

### The sun's shadow in a screen material

A **screen** material can ask where the sun's shadow falls:

```glsl
float cleoSunShadow(vec3 worldPos, vec3 N)   // 1 lit, 0 in the sun's shadow
```

It reads the engine's own cascaded shadow map, so it is exact at any distance and for casters that are
off screen, which nothing worked out from the depth buffer can be. It is a lighter read than the
lighting's: one cascade with four filtered taps (a soft edge about four shadow-map texels wide), no blend
between cascades and no cloud shadows. A screen shader is large already, and the lighting's full lookup
made one take over a minute to compile in desktop Studio, long enough for the GPU to give up.
Rebuild the point from the depth and give it the surface's normal (any normal works; the right one
keeps the lookup off the surface):

```glsl
float d = texture(u_depth, fragTexCoord).r;
vec3 p = reconstructWorldPos(fragTexCoord, d);
float lit = d < 0.9999 ? cleoSunShadow(p, normal) : 1.0;
```

It is 1 everywhere when no sun casts shadows. Opt-in like the helpers above: only a screen material
whose source names `cleoSunShadow` gets the shadow library and `u_view`.

### Motion in a screen material

A **screen** material can read the engine's velocity buffer, the one TAA and motion blur use:

```glsl
vec2  cleoVelocity(vec2 uv)        // how far the surface there moved across the screen since last frame, uv units
vec2  cleoObjectVelocity(vec2 uv)  // the same with the camera's part taken out: how the thing itself moved
float cleoVelocityDt()             // seconds between the two frames: divide by it for a speed
```

Skinned models move bone by bone in it, so a running figure's arms and legs each have their own
motion. `cleoObjectVelocity` is what a follow camera needs: the figure barely moves on screen, but it
reads as moving, and the world sliding past as still. Both are zero on the first frame. A material
naming either helper makes the renderer draw the buffer even with TAA and motion blur off; only such a
material gets it, so no other material's WGSL changes.

On WebGPU, a published application has no GLSL translator: a custom material renders from the WGSL saved
with it (`compiledWgsl`), which the material inspector writes when it compiles the shader, and which is
ignored if the source or the engine prelude changed since (`compiledWgslHash`). Play in Studio
translates a camera's screen materials afresh, so they draw there either way; open the material once to
save a current translation before publishing.

A screen material's shader is built when a camera first shows it, which for an application camera is Play. On
WebGPU that build happens in the background: the application starts at once, and the effect appears when its
shader is ready (a few seconds for a large one, longer the first time on an older GPU driver).

> A custom material's `type` is a **content hash of its shader source**, so it changes on every
> edit. That is why post-chain entries reference screen materials **by index**
> (`material:<n>` into `CameraNode.screenMaterials`) rather than by type.

## Lights

Intensities are photometric.

| Light | Unit | Default |
|---|---|---|
| `DirectionalLight` | lux | `100000` |
| `PointLight` | lumens | `1500` |
| `Spotlight` | lumens | `1500` |

Other fields: `range` (default `10`), `sourceRadius` (`0.05`), directional `angularRadius`
(`0.00465`), spot `cutOff` / `outerCutOff` / `coneScaleOffset`. `resetToPhysicalDefaults()` puts a
light back to plausible values. These defaults need `unit: LIGHT_UNIT` (or an `intensity`): a light
constructed with neither is read as a pre-photometric light and migrated from its colour.

The real-world presets (`POINT_LIGHT_PRESETS`, `SPOT_LIGHT_PRESETS`, `DIRECTIONAL_LIGHT_PRESETS`,
or `lightPresetsFor(light)`) hold real values — a candle is 12 lm, the noon sun 100,000 lx — and
`applyPreset(light, table, preset)` applies them as stored, in every scene. `newLightOptions('point')`
gives the defaults a freshly added light starts with. In a daylit scene a real lamp barely registers,
which is physics: the exposure, not the light, decides how bright it reads.

An emissive material, a sprite or a particle system can take less than the whole exposure with its
**exposure weight** (0..1, default 1): `setEmissiveExposureWeight(material, 0.1)`,
`sprite.exposureWeight`, `particles.exposureWeight`. At 1 a glow is physical, faint by day and fierce
in the dark; lower values hold it closer to one look at every exposure. Particles want 1: an emissive
emitter's colour is a luminance (`particleLuminanceNits(intensity, brightness)`, 1 = 78,643 nits), and a
lit one is shaded by the scene ambient, the sky light, the key light and the nearest point or spot light.

```ts
const lamp = this.findNode('Lamp') as LightNode
lamp.light.intensity = 3000
lamp.castShadows = false
```

Scene ambient is scene-level, in lux:

```ts
this.scene.ambientLight = [0.02, 0.03, 0.05]
```

`MAX_LIGHTS = 1024`. A light past the cap gets `index = -1` and is dropped from shadow passes.

> A flickering light is best done with `intensity` and shadows **off** — shadow updates are the
> expensive half.

## Sun and sky

To animate a day/night cycle, rotate the **directional light** and let the sky's `useSceneSun` read
it. Do it on a timer, not every frame.

> Writing `sunDirection`, `sunColor`, `sunIntensity`, `exposure` or `groundColor` on a
> `SkyAtmosphereNode` sets the re-bake flag **unconditionally**, ahead of the ~0.3° angular
> throttle. Touch any of them per frame and you bake six cube faces plus a mip chain per frame.
>
> And call `skyLight.markDirty()` periodically if the sun moves: the ambient projection decides it
> is stale by comparing cubemap object identity, and the re-bake renders into the *same* texture, so
> indirect light otherwise freezes at the first sun position.

Rotating the light every 0.25 s and marking the sky light dirty every 2 s is enough for a smooth
cycle at a fraction of the cost.

## Cameras

```ts
const cam = this.findNode('Camera') as CameraNode
cam.active = true
cam.focusTarget = this.findNode('Player')     // depth of field focuses here
cam.postChain = [...]
```

A camera that names a focus target measures the distance to that node and ignores
`dofFocusDistance`.

### Drawing into a texture

Every kind of camera can draw into a [Render Texture](../studio/assets.md#render-textures) instead of the screen, and
anything that takes a texture shows the picture:

```ts
@property({ type: Texture }) feed!: Texture      // a Render Texture

const cam = this.findNode('Security Camera') as CameraNode
cam.output = this.feed.id          // null: back to the screen
cam.outputUpdate = 'interval'      // 'seen' (while its picture is on screen), 'always', 'interval', 'manual'
cam.outputInterval = 4
```

`'manual'` draws only when asked, once per call, for a photograph or a map that seldom changes:

```ts
cam.outputUpdate = 'manual'
cam.capture()
```

A script can make the texture too: `TextureManager.Instance.addRenderTexture(width, height, config?, id?)` returns its
id, and `await TextureManager.Instance.readRenderTexture(id)` gives the picture's pixels as an `ImageData`. At most
`cameraOutputsPerFrame` pictures (two) are drawn in a frame.

### Physical cameras

A [`PhysicalCameraNode`](../reference/node-types.md#physicalcameranode--physicalcamera) is set as a real camera is.
Its picture follows from its settings: the angle of view, the exposure, the depth of field and its bokeh, the
motion blur, the vignetting, the noise and the white balance.

```ts
const cam = this.findNode('Camera') as PhysicalCameraNode
cam.focalLength = 85            // mm
cam.aperture = 1.8              // f/1.8: shallow focus, and more light
cam.shutterSpeed = 1 / 50       // seconds: more light, longer motion blur
cam.iso = 400
cam.ndFilter = 3                // ND8, to shoot wide open in sunlight
cam.focusDistance = 2.5         // m, unless cam.focusTarget is set
cam.whiteBalance = 3200         // K: tungsten white, daylight blue
```

The exposure is manual, so the camera never adapts by itself. Its light meter still reads the scene. Expose by it
by moving ISO, the shutter or the aperture:

```ts
if (Number.isFinite(cam.meteredEv100)) cam.iso *= Math.pow(2, -cam.exposureLevel)
```

### Wide cameras

A [`WideCameraNode`](../reference/node-types.md#widecameranode--widecamera) sees as a fisheye, a panorama or all round:

```ts
const cam = this.findNode('Dome Camera') as WideCameraNode
cam.projection = 'fisheye'
cam.angle = 220
```

A 360° photograph is one drawn into a texture twice as wide as it is high:

```ts
cam.projection = 'spherical'
cam.output = TextureManager.Instance.addRenderTexture(4096, 2048)
cam.outputUpdate = 'manual'
cam.faceSize = 2048
cam.capture()
// a frame later
const picture = await TextureManager.Instance.readRenderTexture(cam.output!)
```

### Post-processing chain

The chain is the **middle** of the pipeline only — `compose`, `exposure` and `present` are fixed
anchors and are not entries.

```ts
type BuiltinEffectId = 'depthOfField' | 'godRays' | 'bloom' | 'lensFlare'
                     | 'chromatic' | 'vignette' | 'filmGrain'
type MaterialEffectId = `material:${number}`      // index into CameraNode.screenMaterials

interface PostChainEntry {
  readonly effect: PostEffectId
  readonly enabled: boolean
  readonly resolution?: 'art'      // a Camera 2D's own pass, on the art's pixels; left out, the screen's
}
```

```ts
DEFAULT_POST_CHAIN
resolvePostChain(...) ; isDefaultChain(...) ; isBuiltinEffect(id) ; materialIndexOf(id)
```

`enabled: false` means "present, in this position, not running" — not removed. That distinction
matters because the position is authored data you do not want to lose by toggling an effect.

Screen materials run in the chain's order, each for its own camera only.

On a Camera 2D, an entry of a screen material with `resolution: 'art'` runs at the art's resolution, before a
pixel-perfect frame is scaled up, and ahead of every other entry; `u_resolution` is then the art's size. On a built-in
effect or a 3D camera it means nothing. See [2D post-processing](../studio/tilemap-2d.md#post-processing).

`screenMaterial(name)` finds one of a camera's own passes by the name of its material asset, or gives null. Its
properties are that camera's alone, so changing them while the application runs touches no other camera:

```ts
const cam = this.findNode('Camera') as CameraNode
cam.screenMaterial('Glitch')?.properties.set('amount', hurt ? 0.8 : 0)
```

## Outlining nodes

A script outlines nodes with the outline Studio draws round its selection: a full border round what is selected, a
thin one with a faint fill round what is pointed at. A node is outlined with everything it draws under it, so a
template copy of two models is outlined as one shape, and an outline shows through what stands in front of it.

```ts
scene.setHighlight(selected: Node | Node[] | null, hovered?: Node | null): void   // replaces the last call's
scene.clearHighlight(): void
scene.highlighted: Node[]                 // the selected ones still in the scene, the brightest first
scene.highlightedHover: Node | null
scene.highlightColor: [r, g, b] | null    // as shown on screen, 0..1; null for the standard colour
```

```ts
onUpdate() {
  const hit = Input.mouse.pick()
  this.scene.setHighlight(this.picked ? [this.picked] : [], hit?.node ?? null)
}
```

The first node selected is drawn brightest, the others a shade darker. A node that leaves the scene stops being
outlined. In Studio's Play, a node Studio has selected keeps its own outline beside the script's.

## Textures

```ts
TextureManager.Instance.addTextureFromPath / Data / Base64 / Bytes / File
TextureManager.Instance.getTexture(id: string): Texture | undefined
TextureManager.Instance.removeTexture(id: string): void
```

Channel-packed maps (metallic/roughness/occlusion combined) are **engine-owned**: their ids are
identified by `isDerivedTextureId` and they are never assignable or serializable.

### Compressed and streamed textures

A published application's textures are KTX2 files (Basis Universal), converted on load to the GPU's own block format and
streamed a mip level at a time ([Publishing](../studio/publishing.md)). A script can load one of its own:

```ts
// A KTX2 file in memory, or its bytes still on the way (then `index` says what it is).
TextureManager.Instance.addCompressedTexture(bytes, config?, id?, index?): { id: string; loaded: Promise<boolean> }
// A KTX2 file read a range at a time: its small levels first, then as large as it is drawn on screen.
TextureManager.Instance.addStreamedTexture(index, { read(offset, length) }, config?, id?, { maxSize? }?)
TextureManager.Instance.streamer.stats()   // what streamed textures hold, want and are reading
```

`index` is the file's level index, read from its first bytes with `readKtx2Index` (`cleo/graphics/ktx2/ktx2Index`).
Both need the transcoder a published application installs; in Studio it is installed too. A compressed texture keeps no
pixels: it has no `data`, and a loading screen or splash showing it as an image gets a PNG of its largest level. To show a texture from an address
in a material, a [Data Binding](../studio/data.md#textures-from-data) is simpler: it reads images and KTX2 files alike.

## Screenshots

```ts
renderer.screenshot(scene, size = 256): Promise<string>
```

Returns a data URL. Useful for a save-slot thumbnail.

## Statistics

```ts
frameStats ; sceneStats ; sceneStatsDetail ; physicsStats ; aiStats
gpuProfiler ; frameHistory ; cpuProfiler
```

The same numbers Studio's performance HUD shows — see
[Rendering (editor)](../studio/rendering.md#performance-hud).

## See also

[Render settings](../reference/render-settings.md) · [Rendering (editor)](../studio/rendering.md) · [Models and materials (editor)](../studio/models-and-materials.md)
