# Cleo renderer audit: render targets (extra camera views into textures, capture passes, paint-into-texture)

Every path is relative to the repo root `d:/Users/ariel/Projects/VGameDev/Cleo/Engine`. Line numbers come from the working tree on 2026-12-03 (branch `development`). renderer.ts is about 3.9k lines and changes often, so re-check its line numbers before quoting them. "Source" links point at files. Anything under "Inferences" is my reading of the code, not something the code states. Where a project-memory note (`~/.claude/projects/.../memory/*.md`) disagrees with the code, the finding says so. The material, asset, UI, script and editor side belongs to the other researcher and is only touched where the renderer forces it.

## 1. RHI: render-target, framebuffer and texture abstractions, formats, usage, mips, MSAA, cube and array targets, WebGL2 vs WebGPU

### Takeaway
The RHI has everything a basic render target needs.
- A `RenderTarget` is N colour views plus an optional depth view.
- Colour targets are always created both attachable and sampleable.
- Mip generation records into the caller's encoder.
- You can render into one cube face or mip, one array layer, or one 3D slice.
- 8-bit and half-float formats work, and readback is asynchronous.

What it lacks:
- **No MSAA at all**: no sample count, no resolve target.
- **No stencil formats.**
- `depth32float` and `rgba8unorm-srgb` are mapped in both backends, but nothing allocates them, and `Texture` always resolves depth to `depth24plus`.
- `Framebuffer` reallocates new `Texture` objects on every resize, so a long-lived "render target asset" needs a stable wrapper.

### Cited Findings
**Formats and usage**
- `TextureFormat` is exactly `r8unorm | r16float | rgba8unorm | rgba8unorm-srgb | bgra8unorm | rgba16float | rgba32float | depth24plus | depth32float`. `TextureDimension` is `'2d' | '2d-array' | '3d' | 'cube'`. `rgba16float` is listed as `filterable: false`, because the table marks filtering that may need an optional feature — [src/graphics/rhi/types.ts:14-56](src/graphics/rhi/types.ts)
- `TextureUsage` mirrors `GPUTextureUsage`: COPY_SRC, COPY_DST, TEXTURE_BINDING, STORAGE_BINDING, RENDER_ATTACHMENT — [src/graphics/rhi/types.ts:172-180](src/graphics/rhi/types.ts)
- Every engine `Texture` picks its usage in its constructor:
  - depth: `RENDER_ATTACHMENT | TEXTURE_BINDING | COPY_SRC | COPY_DST`
  - an ordinary colour texture: `TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT | COPY_SRC`, with the comment "a colour target can be read back (thumbnails, probe preview, depth blit)"
  - `loadOnly`: only `TEXTURE_BINDING | COPY_DST`
  - `storage`: STORAGE_BINDING *replaces* attachment usage

  So any `Framebuffer` colour attachment can be rendered into AND sampled AND copied — [src/graphics/texture.ts:191-212](src/graphics/texture.ts)
- Format policy:
  - `precision: 'high'` gives `rgba16float` (or `r16float`); the default gives `rgba8unorm`.
  - Depth always resolves to `depth24plus`, whatever is asked.
  - Float formats fall back to `rgba8unorm` unless the device can both render and filter floats.
  - An explicit `format` bypasses the inference.

  — [src/graphics/rhi/textureFormat.ts:50-85](src/graphics/rhi/textureFormat.ts)
- The renderer refuses to start without float-renderable targets ("Rendering to floating point textures is not supported") — [src/graphics/renderer.ts:833-841](src/graphics/renderer.ts)
- `rgba8unorm-srgb` and `depth32float` have backend mappings (`SRGB8_ALPHA8`, `DEPTH_COMPONENT32F`; and their WebGPU names) — [src/graphics/rhi/webgl2/glEnums.ts:167-171](src/graphics/rhi/webgl2/glEnums.ts), [src/graphics/rhi/webgpu/webgpuEnums.ts:22-27](src/graphics/rhi/webgpu/webgpuEnums.ts). A grep of `src` found no engine code that allocates either one, and no stencil format in the `TextureFormat` union.

**Render target objects**
- `RenderTarget` = `colorViews: TextureView[]`, optional `depthView`, `width`, `height` — [src/graphics/rhi/resources.ts:192-198](src/graphics/rhi/resources.ts)
- `RenderTargetDescriptor` = `{ label?, colorViews, depthView? }` — [src/graphics/rhi/device.ts:185-189](src/graphics/rhi/device.ts)
- `TextureView` is "one mip, one array layer, one cube face", with a `generation` stamp that marks it stale once the texture's storage is replaced — [src/graphics/rhi/resources.ts:99-109](src/graphics/rhi/resources.ts)
- `Device` offers `createTexture`, `createTextureView(texture, baseMip, baseLayer)` and `createWholeTextureView` (for sampling cubes and arrays) — [src/graphics/rhi/device.ts:281-288](src/graphics/rhi/device.ts)
- WebGL2 `createRenderTarget` is **deduped** by attachment set. It checks completeness once per attachment *shape* (a synchronous `checkFramebufferStatus` "measured a 121 ms frame" once), and `_releaseTexture` evicts every target attached to a destroyed texture — [src/graphics/rhi/webgl2/webgl2Device.ts:158-230](src/graphics/rhi/webgl2/webgl2Device.ts)
- WebGPU `createRenderTarget` builds a new lightweight wrapper on every call, with width and height taken from the view's mip level — [src/graphics/rhi/webgpu/webgpuDevice.ts:1621-1633](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `Framebuffer` (engine level) owns N colour `Texture`s and an optional depth `Texture`. `create(w,h)` **deletes and re-creates every attachment as new `Texture` objects**, and `renderTarget` asks the device for a target on every call ("Deduped by the device, so calling it per pass is free") — [src/graphics/framebuffer.ts:18-98](src/graphics/framebuffer.ts)
- Trap: `Texture` defaults `mipMap` to true. The scene buffers all pass `mipMap: false`. A comment records that bloom read unwritten mip 1 for as long as the pyramid existed, because one target missed the flag — [src/graphics/renderer.ts:699-708](src/graphics/renderer.ts), [src/graphics/texture.ts:159](src/graphics/texture.ts)

**Mips**
- `Texture.generateMipmaps(encoder?)` passes the call through to the device ("Pass the encoder the level-0 work was recorded into") — [src/graphics/texture.ts:475-481](src/graphics/texture.ts), [src/graphics/rhi/resources.ts:81-85](src/graphics/rhi/resources.ts)
- WebGPU has its own `WebGPUMipGenerator`:
  - It runs a fullscreen-triangle blit per level and per layer (cube faces count as layers), with one pipeline per format and a linear sampler.
  - It needs RENDER_ATTACHMENT usage.
  - It records into the caller's encoder when given one. Otherwise it submits its own: "a private encoder submits immediately, ahead of the caller's unsubmitted work".

  — [src/graphics/rhi/webgpu/webgpuDevice.ts:96-219](src/graphics/rhi/webgpu/webgpuDevice.ts), [src/graphics/rhi/webgpu/webgpuDevice.ts:365-370](src/graphics/rhi/webgpu/webgpuDevice.ts)
- WebGL2 calls `gl.generateMipmap` immediately and ignores the encoder — [src/graphics/rhi/webgl2/webgl2Device.ts:1127-1131](src/graphics/rhi/webgl2/webgl2Device.ts)
- The renderer helper `PassEncoder.generateMipsAfterRender(texture)` passes `frameEncoder` — [src/graphics/render/passEncoder.ts:235-244](src/graphics/render/passEncoder.ts)
- Mip count is a full chain over the larger side whenever `mipMap` is set — [src/graphics/texture.ts:669-678](src/graphics/texture.ts)

**MSAA**
- No `sampleCount` exists in `TextureDescriptor`, `RenderPipelineDescriptor` or the attachment descriptors, and there is no resolve target — [src/graphics/rhi/device.ts:132-174](src/graphics/rhi/device.ts), [src/graphics/rhi/types.ts:399-432](src/graphics/rhi/types.ts). A grep of `src/graphics` for `sampleCount|multisample|MSAA` finds only unrelated shader uniforms. Antialiasing is TAA or FXAA (the post graph).

**Cube, array and 3D targets**
- Cube colour targets: `Texture.createCubemapTarget(size, levels)` — [src/graphics/texture.ts:372-383](src/graphics/texture.ts). `CubeFramebuffer.targetFor(cube, face, mip, withDepth, size)` makes a per-face, per-mip target with a scratch depth kept per size — [src/graphics/cubeFramebuffer.ts:9-53](src/graphics/cubeFramebuffer.ts)
- Colour 2D arrays: `createColorArray(w,h,layers,mipMap)` plus `layerView(layer)` — [src/graphics/texture.ts:431-472](src/graphics/texture.ts)
- Depth arrays (cascades, spot atlas, point cubes as `MAX_POINT_SHADOWS*6` layers): `LayeredDepthFramebuffer` — [src/graphics/layeredDepthFramebuffer.ts:9-30](src/graphics/layeredDepthFramebuffer.ts), [src/graphics/renderer.ts:866-868](src/graphics/renderer.ts)
- 3D z-slice rendering through `ColorAttachmentDescriptor.depthSlice`, and depth layer selection through `baseArrayLayer` — [src/graphics/rhi/types.ts:399-420](src/graphics/rhi/types.ts)

**Copies and readback**
- `CommandEncoder.copyTextureToTexture(src, dst, w, h)`: a native copy on WebGPU — [src/graphics/rhi/webgpu/webgpuDevice.ts:1212-1221](src/graphics/rhi/webgpu/webgpuDevice.ts). On WebGL2 it is a `blitFramebuffer` over two scratch FBOs — [src/graphics/rhi/webgl2/webgl2Commands.ts:409-412](src/graphics/rhi/webgl2/webgl2Commands.ts), [src/graphics/rhi/webgl2/webgl2Device.ts:574-604](src/graphics/rhi/webgl2/webgl2Device.ts).
  - **The class doc comment is stale**: it still says "`CommandEncoder.copyTextureToTexture` throws" — [src/graphics/rhi/webgl2/webgl2Device.ts:50-53](src/graphics/rhi/webgl2/webgl2Device.ts)
- `readPixels(view, …, {immediate?})` is asynchronous on both backends: a buffer map on WebGPU, a PBO plus fence on WebGL2 — [src/graphics/rhi/device.ts:350-361](src/graphics/rhi/device.ts). WebGL2 readback refuses depth formats and anything other than 4 bytes per texel, which is why the thumbnail, metering and probe-projection targets are 8-bit — [src/graphics/rhi/webgl2/webgl2Device.ts:606-612](src/graphics/rhi/webgl2/webgl2Device.ts), [src/graphics/render/capture.ts:62-66](src/graphics/render/capture.ts), [src/graphics/renderer.ts:719-730](src/graphics/renderer.ts)

**Lifetime**
- WebGPU `_releaseTexture` **defers** `GPUTexture.destroy()` while any encoder is still recording ("WebGPU refuses that buffer's submit … and drops the frame") — [src/graphics/rhi/webgpu/webgpuDevice.ts:247-252](src/graphics/rhi/webgpu/webgpuDevice.ts), [src/graphics/rhi/webgpu/webgpuDevice.ts:1817-1825](src/graphics/rhi/webgpu/webgpuDevice.ts). The memory note `webgpu-encoder-ordering.md` gives the rule "never `delete()` a GPU resource inside a frame". The RHI now defers the destroy and largely enforces this itself. `CubeFramebuffer`'s per-size depth map is the older fix, still in place — [src/graphics/cubeFramebuffer.ts:10-17](src/graphics/cubeFramebuffer.ts)

**Orientation, which differs by backend**
- `conventions.originTopLeft`: row 0 is the TOP on WebGPU and the bottom on WebGL2. `readbackRowsTopDown` follows the same split — [src/graphics/rhi/device.ts:29-36](src/graphics/rhi/device.ts)
- The screen quad's V pairing is settled once, per backend, in `_createTargets` — [src/graphics/renderer.ts:880-886](src/graphics/renderer.ts)
- Image uploads on WebGPU use `copyExternalImageToTexture(... flipY: config.flipY ?? true)` — [src/graphics/rhi/webgpu/webgpuDevice.ts:404-405](src/graphics/rhi/webgpu/webgpuDevice.ts)

**Surface**
- One swap chain per device, reacquired every frame (`getCurrentSurfaceTarget`). On WebGPU it is a wrapper over `context.getCurrentTexture()` with `usage: 0` — [src/graphics/rhi/webgpu/webgpuDevice.ts:1686-1705](src/graphics/rhi/webgpu/webgpuDevice.ts), [src/graphics/rhi/device.ts:324-331](src/graphics/rhi/device.ts)

### Inferences
- A per-camera colour+depth target is already one line: `new Framebuffer({ colorTextureOptions: { mipMap, precision }, depth })` plus `.create(w,h)`. Sampling it needs nothing more, because colour usage always includes TEXTURE_BINDING. Mips for minified sampling (a far-away monitor) work through `generateMipsAfterRender` after the capture's last pass.
- Because `Framebuffer.create` makes new `Texture` objects, anything that holds the old `Texture` keeps a dead one after a resize: a `TextureManager` id, or a material's bind group. A render-target feature should either never resize a target, or own a stable `Texture` and resize its storage through `rhiTexture.setSize`, which bumps `generation`, and generation is what the bind-group cache keys on (section 4).
- Mirrors and monitors at low resolution get no hardware AA. They would rely on FXAA in the capture's post chain, or on supersampling plus mips. Adding MSAA means a `sampleCount` in texture and pipeline descriptors, resolve targets in `ColorAttachmentDescriptor`, pipeline-cache keys, and a WebGL2 path (renderbuffer storage plus `blitFramebuffer` resolve). That is an RHI change touching both backends.
- **V orientation trap (inferred from the conventions above):**
  - An uploaded image is stored row 0 = image bottom on both backends (`flipY` defaults to true).
  - A rendered target is stored row 0 = frame bottom on WebGL2 but frame TOP on WebGPU.
  - So a mesh material that samples a render target with its own UVs would show it upside down on one backend.
  - The engine already solves the same problem for cube faces by rendering with `FLIP_SCREEN_Y` on WebGPU, plus a winding flip ([src/graphics/render/viewProjection.ts:36-46](src/graphics/render/viewProjection.ts), [src/graphics/render/pipelineCache.ts:242](src/graphics/render/pipelineCache.ts), [src/graphics/render/pipelineCache.ts:730](src/graphics/render/pipelineCache.ts)). A capture view needs the same treatment, or a sampling-side flip.

### Gaps
- I did not check whether `gl.generateMipmap` on an `RGBA16F` target behaves on every WebGL2 driver the engine supports, nor whether WebGPU `rgba16float` linear mip blits need a feature. In WebGPU core, `rgba16float` is filterable, but the engine's table marks it `filterable: false` conservatively.
- I did not read `WebGL2Framebuffer.attachColor` to confirm that cube-face and array-layer attachments work for every format.

## 2. Frame structure: per-view vs global state, FrameView, and whether the main pipeline can run twice per frame

### Takeaway
`FrameView` is one shared, mutable "current view" record, swapped in place, and there is no per-view object. The full 3D pipeline already runs more than once per frame for split-viewport preview panes (`_renderPreviews` → `_withPreviewState` → `_renderPreviewView`). That is the best existing model for a secondary camera. It works only because:
- previews render at the **same size** as the main view, into the **same shared screen-sized targets**;
- they **skip every temporal effect** (TAA, motion blur, SSR, SSIL accumulation, clouds, volumetric fog, fluids, metering);
- they **inherit the main view's** LOD, foliage, exposure and animation LOD;
- they **refit the single cascade set** (forcing a full cascade redraw on the main view's next frame);
- each is preceded by `flushFrameEncoder(true)`.

Running `_renderFrame` itself twice with two cameras would invalidate every temporal history every frame, because the temporal-cut detector keys on camera identity.

### Cited Findings
**FrameView: the single "current view" record**
- `FrameView` fields:
  - `camera`, `frameIndex`
  - mode flags: `capturing`, `preview`, `previewCulling`, `cubeFace`, `taaJitterActive`, `movieJitter`, `flat2D`
  - `lodEye`
  - matrices: `viewProj` (unjittered), `invViewProj` (jittered, uv-flipped), `invViewProjStable`, `prevViewProj`, `prevView`, `hasPrevViewProj`
  - exposure: `exposure`, `preExposure`, `drawPreExposure`
  - `sunDirection`, wind clock (`windTime/Prev/Delta`), `scene`

  It is "one object shared by reference between `Renderer` and the subsystems … the frame writes it, every pass reads it" — [src/graphics/render/frameView.ts:6-122](src/graphics/render/frameView.ts)
- `FrameTargets` is ALSO shared and singular: `scene` (HDR + depth), `sceneDepth` (snapshot), `refraction` (lazy), `gBuffer` (3 float colour + depth), `velocity`, `overlay`. "a target only one subsystem uses lives in that subsystem instead" — [src/graphics/render/frameTargets.ts:3-32](src/graphics/render/frameTargets.ts)
- Every subsystem gets the same `_view`, `_targets`, `_passes` and caches by constructor injection (Renderer fields) — [src/graphics/renderer.ts:249-330](src/graphics/renderer.ts). The subsystems read `_view.camera` everywhere (my count: ~200 reads across render/*.ts and renderer.ts). By property: `.position` ×50, `.viewMatrix` ×31, `.projectionMatrix` ×15, `.far` ×8, `.near` ×5. Heaviest users: renderer.ts 24, visibility.ts 17, editorOverlays.ts 14, sprites2d.ts 12 (grep of `_view\.camera`).

**Per-frame path**
- `render(scene)`:
  1. returns without an active camera or with an empty viewport (an offscreen capture or a movie still renders);
  2. creates ONE frame encoder;
  3. runs `_renderFrame` or `_renderFrame2D`;
  4. `flushFrameEncoder()` in `finally`.

  — [src/graphics/renderer.ts:897-969](src/graphics/renderer.ts)
- `_renderFrame` order:
  1. `_view.camera = scene.activeCamera.camera` and `camera.resize(renderW, renderH)`, then `_updateLodEye`
  2. pre-exposure `beginFrame`, wind clock, foliage interaction
  3. custom shaders and packed textures
  4. `_detectTemporalCut`, TAA jitter phase
  5. `viewProj` + frustum, `stampAnimationView`, jittered inverse matrices
  6. terrain and model LOD, CPU occlusion build + GPU occlusion begin, occlusion volumes
  7. `detectObjectMotion`, motion-blur gate
  8. key light, sky bake, cloud sky, sky light, sky reflection, IBL / probe jobs, probe lighting
  9. `gi.update`
  10. `resetFrameStats`
  11. shadow caster selection, cloud shadow, weather, foliage upload
  12. cascades / spot / point shadows, weather shelter
  13. particle simulation
  14. `buildLightGrid`, decals collect and receiver pass
  15. `_renderDeferred` or `_renderForward`
  16. `_applyPostProcessing`
  17. copy prevViewProj / prevView, particle collision camera, `capturePrevTransforms`
  18. **`_renderPreviews`**
  19. `frameEnd` scope, exposure readback, profiler `endFrame`, `frameIndex++`

  — [src/graphics/renderer.ts:1144-1407](src/graphics/renderer.ts)
- `_renderDeferred`: geometry → surface decals → SSIL → SSR (perspective only, `!this._view.preview`) → `gi.resolve` → `deferredLightingPass` → `renderForwardOverlay` — [src/graphics/renderer.ts:1614-1653](src/graphics/renderer.ts)
- Forward overlay: sky → volumetric clouds (not thumbnail, not preview) → forwardOpaque → `copySceneDepth` → emissive decals → water (+ depth copy) → skyFog → volumetric fog → **temporal boundary** (`produceVelocity`, `taaResolvePass`, `endJitterPhase`, `_radiance.capture`, `meterScene`) → fluids (not preview) → transparents (scene-colour snapshot first) → particles → 2D → additive particles → editor overlay → selection mask — [src/graphics/render/forwardPass.ts:172-280](src/graphics/render/forwardPass.ts)
- Render size is singular. `_renderWidth/_renderHeight` returns, in priority order: `capture.presentTarget` size, movie size, pane size (`_panesLive`), canvas × `renderScale` — [src/graphics/renderer.ts:1820-1835](src/graphics/renderer.ts)

**Implicitly singular state (verified sites)**
- **Screen-sized targets** resized together by `_resizeBuffers`:
  - scene, sceneDepth, gBuffer
  - SSIL ao + blur (scaled)
  - bloom mips, outline mask, overlay
  - the four decal FBOs, refraction
  - velocity + tile + neighbour

  It also calls `invalidateTemporalHistory()` and destroys both post pools — [src/graphics/renderer.ts:2289-2324](src/graphics/renderer.ts)
- Lazily sized targets that reallocate whenever the requested size changes: `sizedTarget` (decals, forward refraction, water, feature subsystems) — [src/graphics/render/featureSubsystems.ts:19-23](src/graphics/render/featureSubsystems.ts). `TemporalHistory.ensure` also drops `valid` on reallocation — [src/graphics/render/temporalHistory.ts:8-33](src/graphics/render/temporalHistory.ts). Framebuffer allocations in subsystems (grep of `new Framebuffer|new TemporalHistory|new SceneRadianceCopy`) are in ssr.ts (63, 102-103), ssil.ts:54, sceneRadiance.ts:86, clouds.ts (59, 80, 82), volumetricFog.ts (284-285), fluids.ts (208, 218), localExposure.ts:96, decals.ts, gi/giSystem.ts, temporal.ts (91, 161), postEffects.ts:344, debugViews.ts:89, frame2d.ts:180.
- **Temporal histories**, all invalidated together by `invalidateTemporalHistory()`: `cloudHistory`, `taaHistory`, `fluidHistory`, SSIL history frame, SSR, radiance copy, fog; plus `hasPrevViewProj` and `_cutEpoch++` — [src/graphics/renderer.ts:1669-1681](src/graphics/renderer.ts)
- **Temporal cut detection keys on camera identity**: `if (this._view.camera !== this._lastTemporalCamera) { … invalidateTemporalHistory() }` — [src/graphics/renderer.ts:2214-2221](src/graphics/renderer.ts)
- **Motion vectors**: `prevViewProj` and `prevView` are copied once at the end of the frame — [src/graphics/renderer.ts:1373-1376](src/graphics/renderer.ts). Per-node previous transforms come from `capturePrevTransforms` — [src/graphics/renderer.ts:1387](src/graphics/renderer.ts). TAA resolve runs only `if (this._view.taaJitterActive && velocityProducedThisFrame)` — [src/graphics/render/temporal.ts:388-389](src/graphics/render/temporal.ts)
- **Pre-exposure and exposure**: `beginFrame(preview)` sets `preExposure` = 1 for thumbnails, captures, or when metering is off; otherwise a quantized k from the last scene exposure — [src/graphics/render/autoExposure.ts:135-143](src/graphics/render/autoExposure.ts), called at [src/graphics/renderer.ts:1156-1157](src/graphics/renderer.ts). Metering is skipped for thumbnail, capture and preview — [src/graphics/renderer.ts:3199-3205](src/graphics/renderer.ts)
- **Shadow cascades**: one `LayeredDepthFramebuffer` fit to `this._view.camera` with per-cascade staggering keyed on `frameIndex` — [src/graphics/render/shadows.ts:1850-1892](src/graphics/render/shadows.ts). `requestFullUpdate()` forces every layer to redraw — [src/graphics/render/shadows.ts:794-806](src/graphics/render/shadows.ts). The shader picks a cascade by view depth (`cleoCascadeFor(viewDepth)`) and walks outward when the pixel is outside that layer's footprint (`cleoCascadeCovering`) — [src/graphics/shaders/wgsl/chunks/shadows.wgsl:196-227](src/graphics/shaders/wgsl/chunks/shadows.wgsl)
- **Light grid**: one clustered `LightGrid` texture built from the current camera's frustum. There is a second, separate `bakeLightGrid` because "on WebGPU both `writeTexture`s land before the frame's single submit, so one shared texture handed the bake's draws the FRAME's records" — [src/graphics/render/lighting.ts:96-110](src/graphics/render/lighting.ts)
- **Occlusion**: the CPU occlusion buffer (256×144) and the GPU queries each remember the camera they were built for and apply only when `this._view.camera === this._occlusionCamera` / `_gpuOcclusionCamera`. The memo `_occludedMemo` is per frame — [src/graphics/render/visibility.ts:85-147](src/graphics/render/visibility.ts), [src/graphics/render/visibility.ts:254-280](src/graphics/render/visibility.ts). GPU occlusion is off in thumbnail, capture and cube-face modes — [src/graphics/render/visibility.ts:326-330](src/graphics/render/visibility.ts). No Hi-Z pyramid was found.
- **LOD and draw distance are written into the scene graph**, keyed on `_view.lodEye`: `landscape.updateLod`, `group.updateLod`, `node.updateDrawCull` — [src/graphics/render/visibility.ts:667-696](src/graphics/render/visibility.ts)
- **Animation LOD**: `stampAnimationView` writes `node.cameraVisible` / `cameraDistance` from the main frustum — [src/graphics/render/visibility.ts:157-173](src/graphics/render/visibility.ts). `Animator.setLod` then poses at stride 2-4 with IK off when not visible — [src/animation/animator.ts:2661-2690](src/animation/animator.ts), [src/core/scene/nodes/modelNode.ts:365](src/core/scene/nodes/modelNode.ts)
- GI capture swaps `_view.camera` and sets `mesh.activeLod = 0` on terrain, restoring both afterward — [src/graphics/render/gi/giSystem.ts:965-995](src/graphics/render/gi/giSystem.ts)
- **Per-object table**: append-only within a submission and reset when `submissionEpoch` moves, so several views per submission are safe ("a sprite billboarded per pass camera, a capture posing a node gets a new record") — [src/graphics/objectTable.ts:31-45](src/graphics/objectTable.ts)
- **Geometry instance buffers**: one per mesh+material group ("on a recorded backend, nothing has executed until submit"). Probe capture uses its own per-face buffers for the same reason — [src/graphics/render/geometryPass.ts:69-73](src/graphics/render/geometryPass.ts), [src/graphics/render/geometryPass.ts:235-246](src/graphics/render/geometryPass.ts)
- **Uniforms** on WebGPU are arenas of slots ("a write following a draw must land in a fresh slot") — [src/graphics/rhi/uniformSet.ts:2](src/graphics/rhi/uniformSet.ts). So re-setting a uniform for a second view in the same submission is safe. But values persist on the program between binds, which is the `u_alphaFromDepth` trap (section 3).

**The preview-pane path: the second run of the pipeline that already exists**
- Gating: `_renderPreviews` returns unless `_panesLive && layout`, and not thumbnail, movie or capturing. Previews run only in Studio's split layout — [src/graphics/renderer.ts:1954-1956](src/graphics/renderer.ts)
- Scheduling: realtime panes redraw every frame; of the on-change panes, at most ONE redraws per frame, round-robin by age, with a 1 s trickle — [src/graphics/renderer.ts:1971-1997](src/graphics/renderer.ts)
- Before each preview: `this._passes.flushFrameEncoder(true)`, because "`writeBuffer`/`writeTexture` land on the queue when called … the preview's light grid, instance buffers and overlay instances would replace the editing view's under its own recorded draws" — [src/graphics/renderer.ts:2002-2009](src/graphics/renderer.ts)
- `_withPreviewState` saves and restores: `camera`, the matrices, `hasPrevViewProj` (set false), `taaJitterActive` (set false); and sets `preview = true` and `_previewTarget` — [src/graphics/renderer.ts:2039-2070](src/graphics/renderer.ts)
- `_renderPreviewView` re-runs:
  - matrices + frustum, camera hole
  - `foliage.preparePreview`
  - **cascade refit (`requestFullUpdate` + `renderCascades`)**
  - `buildLightGrid`
  - decals
  - `_renderDeferred` / `_renderForward`
  - `_applyPostProcessing`

  — [src/graphics/renderer.ts:2073-2111](src/graphics/renderer.ts). After the previews, `this._shadows.requestFullUpdate()` makes the main view redraw every cascade next frame — [src/graphics/renderer.ts:2013-2016](src/graphics/renderer.ts)
- In a preview the post chain is reduced to compose → (forced) FXAA → local exposure → present into the pane target. Screen materials and every user post effect are skipped ("the chain is the ACTIVE camera's") — [src/graphics/renderer.ts:2537-2543](src/graphics/renderer.ts), [src/graphics/renderer.ts:2697-2705](src/graphics/renderer.ts), [src/graphics/renderer.ts:2720-2742](src/graphics/renderer.ts). It runs from its own `_previewPostPool` — [src/graphics/renderer.ts:2452-2458](src/graphics/renderer.ts)
- Pane targets are 8-bit, depthless `Framebuffer`s at pane size, blitted to the canvas every frame by `_blitPanes` — [src/graphics/renderer.ts:1928-1940](src/graphics/renderer.ts), [src/graphics/renderer.ts:2118-2135](src/graphics/renderer.ts)
- Per-subsystem preview gates (verified):
  - SSIL temporal off — [src/graphics/render/ssil.ts:216-217](src/graphics/render/ssil.ts)
  - radiance capture off — [src/graphics/render/sceneRadiance.ts:114-116](src/graphics/render/sceneRadiance.ts)
  - volumetric fog off — [src/graphics/renderer.ts:549-551](src/graphics/renderer.ts)
  - clouds and fluids off — [src/graphics/render/forwardPass.ts:189](src/graphics/render/forwardPass.ts), [src/graphics/render/forwardPass.ts:244](src/graphics/render/forwardPass.ts)
  - SSR off — [src/graphics/renderer.ts:1638-1641](src/graphics/renderer.ts)
  - exposure resolve off — [src/graphics/renderer.ts:2421](src/graphics/renderer.ts)
  - camera hole off — [src/graphics/render/materialBinder.ts:244-247](src/graphics/render/materialBinder.ts)
  - particle LOD measure off — [src/graphics/render/particlePasses.ts:235-238](src/graphics/render/particlePasses.ts)
  - foliage uses the editing view's admitted cells — [src/graphics/render/foliage.ts:380-388](src/graphics/render/foliage.ts), [src/graphics/render/foliage.ts:1480-1489](src/graphics/render/foliage.ts)
- Memory note `viewport-panes.md` ("previews have no volumetric clouds or fog, SSR or TAA … Foliage and LOD follow the editing view") **agrees with the code**. Two additions from the code: fluid volumes are also skipped, and SSIL still traces in a preview but does not accumulate.
- Memory note `pre-exposure-traps.md` says "Previews, thumbnails … render at k = 1". In code that holds for thumbnails, offscreen captures and probe captures. **Split-pane previews keep the editing view's k**, because `_withPreviewState` does not touch `preExposure` — [src/graphics/renderer.ts:2039-2070](src/graphics/renderer.ts). The note's "previews" seems to mean Studio's non-scene preview tabs; FrameView's own comment uses the word the same way — [src/graphics/render/frameView.ts:79-85](src/graphics/render/frameView.ts)

### Inferences
- The pipeline **can** run twice per frame for different cameras; the preview path is the proof. The minimum for a generic capture view is to lift the preview path out of the split-layout gating. That gives a "render camera C into target T" entry point that reuses `_withPreviewState` and `_renderPreviewView` and resolves into T rather than a pane. That alone gives a 1-frame-latency monitor or minimap at main-view size, with no temporal effects.
- **The one big structural limit is size.** Previews work only because every pane shares the main view's render size (`_renderWidth` returns the pane size), so the shared targets fit. A capture at, say, 512×512 while the main view is 1920×1080 cannot reuse `_targets.scene` and `gBuffer`. Resizing them per view would reallocate everything twice per frame and invalidate every history (`_resizeBuffers`, `sizedTarget`, `TemporalHistory.ensure`). Options:
  - **(a) A per-view target set.** A second `FrameTargets` plus a second set of subsystem-owned screen targets (SSIL ao/blur, bloom mips, outline, decal FBOs, refraction, velocity, post pool). They can be swapped into the shared objects for the duration, the way `_withPreviewState` swaps the camera. Subsystems hold `_targets` by reference, so swapping the *fields* of the shared `FrameTargets` instance works. Subsystem-private targets need each subsystem to accept an alternate set, or to be skipped in capture views.
  - **(b) Render into a sub-rectangle of the main targets** with viewport + UV scale. No fullscreen pass has a UV scale/bias today (`beginFullscreenPass` applies a viewport only to the swap-chain pane rect, [src/graphics/render/passEncoder.ts:95-141](src/graphics/render/passEncoder.ts)), so this means touching every fullscreen shader.
  - Option (a) is the realistic one.
- A capture's camera must be `resize()`d to the TARGET's aspect, not `_renderWidth`. `_renderPreviewView` calls `camera.resize(this._renderWidth, this._renderHeight)` — [src/graphics/renderer.ts:2075](src/graphics/renderer.ts).
- Remote-location views (security cameras, portals to elsewhere) inherit the main view's LOD, draw-distance culls, terrain LOD, foliage admission and animation LOD. So distant geometry shows at coarse LOD, draw-distance-culled props are missing, and characters only the monitor sees animate at stride 2-4 with no IK. Mirrors and minimaps near the player mostly get away with it. A per-view LOD pass that restores afterward is possible (GI capture does exactly that for terrain LOD), but the animation stride is decided before the frame from last frame's stamp.

### Gaps
- I did not measure what one preview costs in milliseconds; the memory note says perf was "NOT measured". The cost of a capture view is unknown beyond "roughly a second non-temporal frame plus a cascade refit".
- I did not trace every frameIndex-keyed memo, for example `_castersFrame` in [src/graphics/render/shadows.ts:924-925](src/graphics/render/shadows.ts) and `_shadowCutoutMemo` in [src/graphics/render/shadows.ts:1194-1197](src/graphics/render/shadows.ts). They would hand a capture view the main view's results, which may or may not be right per memo.

## 3. Existing secondary-view and offscreen renders: what each re-runs and what it had to work around

### Takeaway
There are four kinds of offscreen render:
- **Full-pipeline retargets of the main view**, run between frames:
  - `screenshotOffscreen` for thumbnails, the impostor bake (the CPU `octahedralBake.ts` path also exists) and the Creator stage capture;
  - movie mode.

  Both reallocate every screen buffer to the target size and run one `render()`.
- **A full-pipeline second view inside the frame**: split-viewport previews (section 2).
- **Reduced, purpose-built captures inside the frame**: light-probe G-buffer + relight cube faces, GI Volume six-face G-buffer captures, sky atmosphere, sky reflection and IBL cube bakes.
- **Fullscreen-only bakes**: the probe preview, the BRDF LUT and the projection targets.

None of these is a per-frame "render camera X into texture Y that a material samples". The retarget path is unusable per frame: it reallocates every target twice per call and resets temporal history.

### Cited Findings
**Thumbnail and offscreen screenshot**
- `Capture.screenshotOffscreen(scene, size)`:
  1. makes an 8-bit square `_offscreenFBO`;
  2. sets `presentTarget`;
  3. `resizeBuffers(size,size)`;
  4. `render(scene)`;
  5. in `finally`, clears `presentTarget` and `resizeBuffers` back to the render size;
  6. awaits `readPixels` and encodes a PNG.

  — [src/graphics/render/capture.ts:90-118](src/graphics/render/capture.ts). `_resizeBuffers` always calls `invalidateTemporalHistory()` — [src/graphics/renderer.ts:2312-2316](src/graphics/renderer.ts). And `render(scene)` renders `scene.activeCamera` — [src/graphics/renderer.ts:907](src/graphics/renderer.ts), [src/graphics/renderer.ts:1148](src/graphics/renderer.ts)
- Thumbnail mode (`_thumbnailMode = capture.presentTarget !== null`, [src/graphics/renderer.ts:2164](src/graphics/renderer.ts)):
  - clears the scene to transparent black and skips sky, clouds, water and sky fog;
  - writes transparent depth;
  - skips the post chain and calls `copySceneDepth()` then `presentThumbnail()`.

  — [src/graphics/render/forwardPass.ts:177-218](src/graphics/render/forwardPass.ts), [src/graphics/render/forwardPass.ts:254](src/graphics/render/forwardPass.ts), [src/graphics/renderer.ts:2423-2440](src/graphics/renderer.ts)
- `presentThumbnail` shares the on-screen `present` pipeline and re-sets every uniform it changes: `u_localExposure`, `u_exposure`, `u_purkinjeStrength`, `u_saturation`, `u_toneMapper`, `u_lutIntensity`, `u_lutSize`, `u_alphaFromDepth = 1.0`. The comment: "uniforms persist across binds and this pass shares present's pipeline" — [src/graphics/render/capture.ts:152-192](src/graphics/render/capture.ts)
- `offscreen-capture-traps.md` lists four bugs: +Z camera aim, the shared `u_alphaFromDepth`, sampling a live depth attachment, and a depth copy submitted before the frame. All four fixes are in the current code:
  - `u_alphaFromDepth` — [src/graphics/render/capture.ts:184-190](src/graphics/render/capture.ts)
  - the depth snapshot inside the thumbnail branch — [src/graphics/renderer.ts:2425-2438](src/graphics/renderer.ts)
  - `copyDepth` via `acquireEncoder` — [src/graphics/render/passEncoder.ts:184-211](src/graphics/render/passEncoder.ts)

  The note's method names predate the renderer split: `_presentThumbnail` → `Capture.presentThumbnail`, `_copyDepth` → `PassEncoder.copyDepth`, `_acquireEncoder` → `PassEncoder.acquireEncoder`, `_frameEncoder` → `PassEncoder.frameEncoder`.
- The probe preview (equirect unwrap): one fullscreen pass into a private 2:1 8-bit FBO, outside any frame, then readback — [src/graphics/render/capture.ts:120-150](src/graphics/render/capture.ts)
- Thumbnail callers: Studio `utils/modelThumbnails.ts` and `utils/particleThumbnails.ts`; Creator `core/stageCapture.ts` (grep of `screenshotOffscreen(` in applications/).

**Movie mode**
- `beginMovie(w,h)` pins the render size (`_renderWidth` returns the movie size), sets the exposure read interval to 1 and foliage admission to instant, drains compiles, then `_resizeBuffers`. Each frame's present folds into an HDR running mean and resolves into an 8-bit target — [src/graphics/renderer.ts:1707-1729](src/graphics/renderer.ts), [src/graphics/render/movieCapture.ts:18-60](src/graphics/render/movieCapture.ts), [src/graphics/renderer.ts:2727-2728](src/graphics/renderer.ts)
- `FrameView.movieJitter` jitters the whole frame through `ViewProjection.updateJitter` — [src/graphics/render/viewProjection.ts:60-72](src/graphics/render/viewProjection.ts)
- So movie mode retargets the MAIN view. It is not a secondary view.

**Light-probe bake (cube capture through the frame's own programs)**
- `_withCaptureState(res, body)` swaps `_view.camera` to `sky.captureCamera` (fov 90), sets `capturing = true`, `preExposure = 1`, `drawPreExposure = 1`, `cubeFace = true`, and restores all of them — [src/graphics/render/probeBaker.ts:324-350](src/graphics/render/probeBaker.ts)
- `_aimFace` sets position, eye and up per `SkyPasses.CUBE_FACES` and builds a private frustum — [src/graphics/render/probeBaker.ts:352-363](src/graphics/render/probeBaker.ts)
- G-buffer faces: `GeometryPass.captureInto`, time-sliced at `GBUFFER_DRAWS_PER_FRAME` — [src/graphics/render/probeBaker.ts:365-396](src/graphics/render/probeBaker.ts)
- Relight per face: sky → `relightProbeFace` (deferred lighting with the bake light grid and the probe's own sun shadow, "the frame's own cascades are fit to the main camera") → forward-only models — [src/graphics/render/probeBaker.ts:398-434](src/graphics/render/probeBaker.ts)
- Then mips via `generateMipsAfterRender` and filtering into the octahedral reflection atlas — [src/graphics/render/probeBaker.ts:306-319](src/graphics/render/probeBaker.ts)

**GI Volumes**: a six-face capture through `captureInto` into atlas tiles, swapping `_view.camera` and `capturing`, and forcing terrain `activeLod = 0` — [src/graphics/render/gi/giSystem.ts:965-995](src/graphics/render/gi/giSystem.ts)

**Sky reflection**: returns early in capture or thumbnail mode. It is a cube bake from the sky source with no scene geometry — [src/graphics/render/sky.ts:294-305](src/graphics/render/sky.ts)

**Winding and orientation for cube faces**: `cubeFace` makes WebGPU flip Y through `FLIP_SCREEN_Y` — [src/graphics/render/viewProjection.ts:36-46](src/graphics/render/viewProjection.ts). The pipeline cache then uses `frontFace: 'cw'` — [src/graphics/render/pipelineCache.ts:242](src/graphics/render/pipelineCache.ts), [src/graphics/render/pipelineCache.ts:730](src/graphics/render/pipelineCache.ts). TAA jitter is refused for cube faces and captures — [src/graphics/render/viewProjection.ts:105-110](src/graphics/render/viewProjection.ts)

**Studio material/model preview tabs**: the renderer draws exactly one `Scene` per `render()` call, from the engine loop — [src/core/engine.ts:315](src/core/engine.ts), [src/core/engine.ts:394](src/core/engine.ts). That scene's `activeCamera` is the view — [src/core/scene/scene.ts:1626-1642](src/core/scene/scene.ts). The renderer has no multi-scene or multi-canvas output: one swap chain per device ([src/graphics/rhi/webgpu/webgpuDevice.ts:1686-1690](src/graphics/rhi/webgpu/webgpuDevice.ts)).

**Planar reflections, portals, mirrors**: none. A case-insensitive grep of `src/graphics` for `planar|portal|mirror` turns up only triplanar UVs, "mirror-repeat" and comments.

### Inferences
- What carries over to a render-target feature:
  - **Probe bake**: the `_withCaptureState` swap pattern, `captureInto` with private instance buffers, and the separate `bakeLightGrid`. It is the template for a lean, non-temporal, G-buffer-only capture (a cheap dynamic cube or a minimap).
  - **Preview path**: the template for a full-quality second view.
  - **Thumbnail path**: shows what a capture must reset: shared-program uniforms, the depth snapshot point, and the encoder ownership rule.
- A realtime dynamic cube capture with the full pipeline would be six preview-style views at cube-face size. Six full deferred passes plus cascade refits per frame is likely prohibitive (inferred). The probe baker's time slicing and G-buffer-relight approach is what makes cubes affordable today.

### Gaps
- I did not read Studio's preview-tab code (applications/studio) to confirm how material and model tabs pick a scene and camera. That is the other researcher's area.
- I did not read `Creator stageCapture.ts` to see whether it does anything beyond `screenshotOffscreen`.

## 4. Screen materials, and textures produced by passes and consumed by materials

### Takeaway
Materials consume renderer-produced textures only through hard-coded, name-matched slots:
- `u_sceneDepth` and `u_sceneColor` for transparent and forward custom materials;
- `u_screenTexture`, `u_depth` and the sun built-ins for screen-mode materials;
- SSR, SSIL and GI read the internal radiance copy and histories directly.

There is no generic "texture handle produced by pass P, bound by name into material M" mechanism. But material texture slots resolve by **id through `TextureManager` at bind time**, and the bind-group cache is generation-aware. So registering a capture target's `Texture` under an id (`TextureManager.addTexture(texture, id)`) would let any existing material slot sample it with no renderer change, apart from orientation and lifetime.

### Cited Findings
- Screen-mode custom materials are entries in the camera's reorderable post chain. `materials = scene.activeCamera?.screenMaterials`, and the chain comes from `resolvePostChain(scene.activeCamera?.postChain, materials.length)`. Each material is a graph pass reading `from` and writing `to` (ping-pong transient `compose.a`/`compose.b`, rgba16float). It is skipped in previews, when the profiler switch is off, or when its pipeline is not ready — [src/graphics/renderer.ts:2486-2578](src/graphics/renderer.ts)
- `PostEffects.screenMaterialPass`:
  - binds group 0 = engine samplers + user samplers resolved by `userSamplerTexture(type, mat.textures.get(name))`;
  - sets `u_resolution`, `u_invViewProj`, `u_sunDir/UV/Visible`, `u_exposure`;
  - optionally binds the frame lighting group 3.

  — [src/graphics/render/postEffects.ts:403-435](src/graphics/render/postEffects.ts)
- The memory note `screen-materials-feature.md` ("`_screenMaterialsPass` runs after chromatic aberration, before present … ping-ponging `_compose_FBOs`, guaranteeing the image ends in `[1]`") is **stale**. Screen materials are now render-graph nodes positioned by the camera's `postChain`, over pooled transient resources — [src/graphics/renderer.ts:2550-2578](src/graphics/renderer.ts). Its "only the ACTIVE camera's passes show" still holds: `scene.activeCamera?.screenMaterials` — [src/graphics/renderer.ts:2541](src/graphics/renderer.ts)
- Scene colour for refraction: `ForwardPass._snapshotSceneColor` copies `_targets.scene` colour into the lazily allocated `_targets.refraction` before the transparent queue, but only when a visible transparent custom material's source mentions `u_sceneColor|cleoSceneColor|cleoScreenReflection` (a regex over the fragment source) — [src/graphics/render/forwardPass.ts:282-315](src/graphics/render/forwardPass.ts). Water makes its own copy into the same target — [src/graphics/render/water.ts:154-158](src/graphics/render/water.ts), [src/graphics/render/water.ts:286-287](src/graphics/render/water.ts)
- The custom material group-0 binder special-cases names:
  - `u_envMap` → env cube
  - `u_sceneDepth` → `_targets.sceneDepth.depth`
  - `u_sceneColor` → `_targets.refraction?.colors[0] ?? fallback`
  - anything else → `userSamplerTexture(type, material.textures.get(name))`

  — [src/graphics/render/bindGroups.ts:322-347](src/graphics/render/bindGroups.ts). The prelude declarations are `u_sceneDepth` ("opaque scene depth (transparent materials)") and `u_sceneColor` ("opaque scene colour, linear HDR") — [src/graphics/systems/customShaders.ts:126-127](src/graphics/systems/customShaders.ts)
- Material textures resolve by id at bind time: `TextureManager.Instance.getTexture(id)`, for standard material slots ([src/graphics/render/bindGroups.ts:252-271](src/graphics/render/bindGroups.ts)), custom user samplers ([src/graphics/render/bindGroups.ts:356-359](src/graphics/render/bindGroups.ts)) and terrain layers ([src/graphics/render/bindGroups.ts:366-375](src/graphics/render/bindGroups.ts)). `TextureManager.addTexture(texture, id?)` registers an existing `Texture` — [src/graphics/systems/textureManager.ts:59](src/graphics/systems/textureManager.ts), [src/graphics/systems/textureManager.ts:360](src/graphics/systems/textureManager.ts)
- The bind-group cache keys on texture identity + `rhiTexture.generation` ("a recreated `GPUTexture` must invalidate the group naming it. WebGL2's `generation` is constant") — [src/graphics/render/bindGroups.ts:150-158](src/graphics/render/bindGroups.ts), [src/graphics/render/bindGroups.ts:205-243](src/graphics/render/bindGroups.ts)
- Previous-frame radiance for SSIL and SSR: `SceneRadianceCopy` is captured at the temporal boundary, not in thumbnails or previews, and stamps `preExposure` — [src/graphics/render/sceneRadiance.ts:110-134](src/graphics/render/sceneRadiance.ts), [src/graphics/render/forwardPass.ts:236-238](src/graphics/render/forwardPass.ts)
- WebGL2 sampler budget: the deferred lighting pass uses 14 of 16 units, enforced by a test — [tests/deferredLightingSamplers.test.ts:40-60](tests/deferredLightingSamplers.test.ts)

### Inferences
- The lowest-friction runtime binding is a capture target registered as a texture id, sampled through an ordinary slot (emissive or albedo of a PBR/unlit material, or a custom material's own sampler). The renderer side then needs:
  - a stable `Texture` object, so the id does not go stale when `Framebuffer.create` replaces textures;
  - a backend-correct V orientation (section 1);
  - an agreed colour space and scale. The preview path resolves to tonemapped 8-bit, which suits a monitor's emissive map. An HDR capture stored at pre-exposure k must be rescaled when sampled in a frame with a different k: "Histories rescale by `k_now / k_written`".
  - no extra sampler cost, because it reuses a slot the material already has.
- Mirrors and portals sampled in SCREEN space (projective texturing with the main view's `gl_FragCoord`) would need a custom material reading screen UV. The mechanism exists for `u_sceneColor` (`cleoSceneColor(uv)`), but it is hard-wired to `_targets.refraction`. A generic "named renderer texture → material slot" table in `customGroup` would be the change, plus a prelude declaration. The custom prelude is hashed: memory `custom-prelude-hash-trap.md` says never to add functions to `pbrLighting.wgsl`.

### Gaps
- I did not verify how standard (non-custom) PBR material slots handle a texture with `flipY` semantics different from image assets, or whether a `Texture` created by `Framebuffer` reports a `config.flipY` that the impostor-style flip logic could reuse.
- I did not check how the editor serializes material texture ids, which decides whether a runtime-registered id survives save/load. That is the other researcher's area.

## 5. Command encoding, submission and ordering rules a capture pass must follow

### Takeaway
There is one frame encoder per `render()`. On WebGPU, `finish()` **submits**, and passes record into the frame encoder through `acquireEncoder`. Queue writes (`writeBuffer`, `writeTexture`) execute at call time, ahead of everything still unsubmitted.

So, on WebGPU:
- **A capture that a material samples THIS frame** must be recorded into the same frame encoder BEFORE the consuming pass, and must not rewrite any buffer or texture that earlier-recorded draws in the same submission read. Where it must, call `flushFrameEncoder(true)` first, as previews do, or use its own buffer instance, as the bake light grid does.
- **A capture sampled NEXT frame** can be recorded anywhere, like previews after present.
- **Mips** go through `generateMipsAfterRender` (frame encoder).
- **Readback** only after a flush.

WebGL2 is immediate and forgiving, which is exactly why these bugs have shipped on WebGPU before.

### Cited Findings
- `PassEncoder.frameEncoder`: "ONE command encoder for the whole frame, and therefore one `queue.submit`" — [src/graphics/render/passEncoder.ts:32-35](src/graphics/render/passEncoder.ts). Created in `render()` — [src/graphics/renderer.ts:925](src/graphics/renderer.ts). Flushed in `finally` — [src/graphics/renderer.ts:965-967](src/graphics/renderer.ts)
- The encoder helpers:
  - `acquireEncoder(label)` returns the frame encoder or a fresh one
  - `finishIfOwned` never finishes the frame encoder
  - `beginFullscreenPass` / `endFullscreenPass` record into the acquired encoder and finish only what they own
  - `copyColors`, `copyDepth` and `copyDepthLayer` record into the frame encoder
  - `flushFrameEncoder(reopen)`: "Anything that must OBSERVE the frame's work has to call this first"

  — [src/graphics/render/passEncoder.ts:91-233](src/graphics/render/passEncoder.ts)
- WebGPU `CommandEncoder.finish()` = `resolveQuerySet` + `queue.submit([encoder.finish()])` + an `_onSubmit` that releases uniform slots — [src/graphics/rhi/webgpu/webgpuDevice.ts:1113-1128](src/graphics/rhi/webgpu/webgpuDevice.ts), [src/graphics/rhi/webgpu/webgpuDevice.ts:1235-1241](src/graphics/rhi/webgpu/webgpuDevice.ts). `Device.submissionEpoch` moves "on WebGPU when a submit leaves no encoder still recording … on WebGL2 at every encoder finish" — [src/graphics/rhi/device.ts:272-278](src/graphics/rhi/device.ts)
- WebGL2's `finish()` only closes a submission epoch ("WebGL2 issued everything as it was recorded") — [src/graphics/rhi/webgl2/webgl2Commands.ts:414-415](src/graphics/rhi/webgl2/webgl2Commands.ts)
- The doc on the encoder: "Callers must write for the DEFERRED model WebGPU uses — reading a result back mid-frame would deadlock there" — [src/graphics/rhi/device.ts:244-247](src/graphics/rhi/device.ts)
- The depth-copy ordering bug and its rule ("`_copyDepth` is the only helper in the renderer that **consumes** what the frame already drew … the cloud-noise bake, the mesh displacer … only PRODUCE, so their own encoders are fine") — memory `offscreen-capture-traps.md`. In code, the `PassEncoder.copyDepth` doc comment describes the same thing — [src/graphics/render/passEncoder.ts:184-211](src/graphics/render/passEncoder.ts)
- The mip ordering bug (a private encoder built mips from an unwritten level 0) and the `generateMipmaps(encoder)` fix — memory `webgpu-encoder-ordering.md`, and in code [src/graphics/rhi/webgpu/webgpuDevice.ts:169-219](src/graphics/rhi/webgpu/webgpuDevice.ts), [src/graphics/render/passEncoder.ts:235-244](src/graphics/render/passEncoder.ts)
- Queue-write hazards documented in code:
  - previews ("`writeBuffer`/`writeTexture` land on the queue when called, ahead of every draw still in the encoder") — [src/graphics/renderer.ts:2002-2007](src/graphics/renderer.ts)
  - the bake light grid — [src/graphics/render/lighting.ts:103-110](src/graphics/render/lighting.ts)
  - the per-object table (append-only per submission) — [src/graphics/objectTable.ts:33-45](src/graphics/objectTable.ts)
  - geometry instance buffers — [src/graphics/render/geometryPass.ts:69-73](src/graphics/render/geometryPass.ts)
- Readback is safe only from outside `_render` or after a flush (memory note). `screenshotOffscreen` and `renderProbePreview` call `readPixels` after `render` returns — [src/graphics/render/capture.ts:103-114](src/graphics/render/capture.ts), [src/graphics/render/capture.ts:141-146](src/graphics/render/capture.ts)
- Sampling a live attachment is a feedback loop: "sampling a texture that is still a live depth ATTACHMENT is the shape WebGL2 calls a feedback loop and leaves undefined". This is why depth consumers read the `sceneDepth` snapshot — [src/graphics/renderer.ts:2433-2437](src/graphics/renderer.ts), [src/graphics/render/forwardPass.ts:299-307](src/graphics/render/forwardPass.ts)

### Inferences
- **Mirror or portal (same-frame consumer):** the capture must run after the per-frame shared prep (shadows, particle simulation) and before the main view's geometry and forward passes that draw the mirror surface. Then:
  1. `flushFrameEncoder(true)` after the capture and before the main view re-uploads its light grid, instance buffers and overlay instances, or give the capture its own instances of those.
  2. Make sure the main view re-sets every per-view uniform. The capture leaves the last-written values on shared programs (section 3, the `u_alphaFromDepth` lesson).
  3. Never let the capture's target be both the attachment and the sampled texture of the mirror draw. A mirror that sees itself must hide itself (section 7), or render a copy.
- **Monitor, minimap or UI preview (next-frame consumer):** run after present like previews, with `flushFrameEncoder(true)` before. One frame of latency is invisible for these.
- Each flush is one more `queue.submit` per view. On WebGPU that also restarts the timestamp query budget per submission (128 queries = 64 passes per encoder; [src/graphics/rhi/webgpu/webgpuDevice.ts:899](src/graphics/rhi/webgpu/webgpuDevice.ts)), so per-view flushes help profiling.

### Gaps
- I did not measure what an extra `queue.submit` per frame costs on Dawn/Electron.
- I did not confirm whether `PipelineCache.memoized`'s `slot.target === target` identity check ([src/graphics/render/pipelineCache.ts:246-251](src/graphics/render/pipelineCache.ts)) misses on every call on WebGPU, where `createRenderTarget` returns a new wrapper each time. If it does, a capture adds memo misses, not correctness problems, assuming `get` keys on formats.

## 6. Camera: projection types, clip planes, custom matrices, culling masks, the active camera

### Takeaway
`Camera` supports only **perspective** (fov, near, far, aspect) and **orthographic** (l/r/b/t × aspect, near, far) projections. It builds them lazily from parameters, and its view is always `lookAt(position, eye, up)`. There is **no custom or oblique projection override, no reflection-matrix view, no culling mask, no render-target field and no priority/depth ordering**. The active camera is the pinned camera (Studio pins its editor camera), else the first active `CameraNode` in breadth-first order. Every other camera is inert unless Studio puts it in a preview pane.

### Cited Findings
- `Camera` fields: `_type`, `_position`, `_eye`, `_up`, `_fov`, `_near`, `_far`, `_ratio`, `_left/_right/_bottom/_top`, cached `_view/_projection` with dirty flags; plus `viewmodelFov`, `detailDistance` (ortho LOD standoff), `viewmodelDepth` — [src/core/camera.ts:16-51](src/core/camera.ts)
- `resize(w,h)` sets only the aspect — [src/core/camera.ts:82-88](src/core/camera.ts)
- `viewMatrix` = `mat4.lookAt(position, eye, up)`. `projectionMatrix` = `mat4.perspective(fov, ratio, near, far)` or `mat4.ortho(left*ratio, right*ratio, bottom, top, near, far)` — [src/core/camera.ts:121-137](src/core/camera.ts)
- The camera's `_projection` is handed out by reference ("writing through it would poison `_projDirty` for every other reader in the frame") — [src/graphics/render/viewProjection.ts:101-103](src/graphics/render/viewProjection.ts)
- `CameraNode` holds `_camera`, `_active`, `_screenMaterials`, `_postChain`, `focusTarget`, and `seeThrough` (the camera-hole layers, a pivot and radius, NOT a render mask). `update()` sets `camera.position = worldPosition` and `camera.eye = worldPosition + worldForward` every update — [src/core/scene/nodes/cameraNode.ts:11-75](src/core/scene/nodes/cameraNode.ts), [src/core/scene/nodes/cameraNode.ts:141-144](src/core/scene/nodes/cameraNode.ts)
- `Scene.activeCamera` = pinned camera if it is active and still in the scene, else the first `camera.active` in `_cameras`. `setActiveCamera(node)`: "Studio uses it for its viewport camera so that cameras authored into the scene stay inert while editing" — [src/core/scene/scene.ts:1626-1653](src/core/scene/scene.ts)
- The renderer reads `camera.projectionMatrix` directly at 15 sites and `near`/`far` at 13 (grep of `_view.camera.*`). Depth linearization assumes a standard perspective near/far: `linearizeDepth(d, near, far)` — [src/graphics/shaders/wgsl/chunks/depthLinearize.wgsl:12-15](src/graphics/shaders/wgsl/chunks/depthLinearize.wgsl), included by 4 WGSL programs. Custom materials get `u_depthParams` (x near, y far) — [src/graphics/systems/customShaders.ts:239](src/graphics/systems/customShaders.ts)
- `Frustum.setFromViewProjection` extracts the planes from the combined matrix (Gribb-Hartmann) — [src/core/frustum.ts:15-27](src/core/frustum.ts)
- Winding flips only for WebGPU cube faces (`frontFace: s.cubeFace ? 'cw' : 'ccw'`) — [src/graphics/render/pipelineCache.ts:242](src/graphics/render/pipelineCache.ts), [src/graphics/render/pipelineCache.ts:730](src/graphics/render/pipelineCache.ts)

### Inferences
- **Mirrors and portals** need:
  - **(a) A projection override on `Camera`**: an optional user matrix returned by `projectionMatrix`, so all 15 direct readers see it. Lengyel-style oblique near-plane clipping goes there.
  - **(b) A view override**, because a reflected view has negative determinant and `lookAt` cannot express it. `CameraNode.update` would have to leave it alone.
  - **(c) A FrameView "flip winding" flag** honoured by the pipeline cache on BOTH backends. Today the flip is tied to `cubeFace` and only on WebGPU.
  - **(d) The near/far-based linearizers** (SSIL, SSR, fog and others via `depthLinearize.wgsl`, plus custom-material `u_depthParams`) are wrong under an oblique projection. The capture view should disable those passes, or reconstruct depth with the inverse projection instead.
- Gribb-Hartmann plane extraction works with an oblique matrix (the near plane becomes the clip plane), so frustum culling needs no change.
- Monitors and minimaps need only an ordinary second `CameraNode` (perspective or ortho) that is NOT the active one, plus a way to say "render me into target T". Today nothing renders a non-active camera outside Studio's pane layout.

### Gaps
- I did not check whether `Camera2D` / `fitView` ([src/graphics/renderer.ts:941-944](src/graphics/renderer.ts)) has anything that maps onto a 2D minimap view.
- I did not check `SkyPasses.renderSky`'s "temporary perspective override" for an orthographic camera, which a top-down ortho minimap would hit.

## 7. Visibility and culling: per-view include/exclude, frustum culling per camera

### Takeaway
Frustum culling is per current `_view.camera`, rebuilt from `viewProj` for each view, previews included. There is **no render-layer or culling-mask system**. The only per-node render switches are global:
- `visible`
- `shadowOnly` (casts, seen by no camera)
- `viewmodel` (own projection; probes never see it)
- `editorOnly` (overlay layer)
- draw distance and LOD

Physics collision layers exist and are reused only for the camera see-through hole. The split-viewport "culling view" added per-view hooks at the cull sites (`previewCulling`); a per-view mask could hang off the same sites.

### Cited Findings
- `Visibility.frustum` is "rebuilt each frame from `_view.viewProj`" — [src/graphics/render/visibility.ts:73-75](src/graphics/render/visibility.ts). The main frame sets it at [src/graphics/renderer.ts:1206-1207](src/graphics/renderer.ts); a preview resets it for its own camera at [src/graphics/renderer.ts:2080-2081](src/graphics/renderer.ts)
- `outsideFrustum(node)` is the documented single choke point: "Every per-view visibility test goes through here, which is what keeps the geometry pass, the forward overlay and the velocity pass in agreement". It skips viewmodels, tests the frustum, then the preview-culling mirror of the editing view's verdict, then occlusion volumes, then occlusion — [src/graphics/render/visibility.ts:175-201](src/graphics/render/visibility.ts). Callers: geometryPass.ts:157, forwardPass.ts:149/157/359, temporal.ts:529, plus the `culled()` counter at visibility.ts:417-424.
- Other draw families cull on their own paths, all with preview hooks:
  - decals (`previewDrops`, decals.ts:120/191/249)
  - particles (particlePasses.ts:233/253)
  - foliage (`_bucketsOf` / `colourChunks`, [src/graphics/render/foliage.ts:1480-1489](src/graphics/render/foliage.ts))
  - the light grid (`dropsEditing`, [src/graphics/render/lighting.ts:650-656](src/graphics/render/lighting.ts))
- `shadowOnly`: "drawn ONLY into shadow maps … no camera sees it, nor a reflection probe or a capture" — [src/core/scene/nodes/node.ts:1632-1638](src/core/scene/nodes/node.ts). It is skipped in forward and geometry — [src/graphics/render/forwardPass.ts:131-132](src/graphics/render/forwardPass.ts), [src/graphics/render/forwardPass.ts:347-348](src/graphics/render/forwardPass.ts), [src/graphics/render/geometryPass.ts:91](src/graphics/render/geometryPass.ts)
- `editorOnly` is drawn into the overlay layer, outside the G-buffer, shadows, probes and the depth snapshot — [src/core/scene/nodes/node.ts:230-243](src/core/scene/nodes/node.ts)
- Probe and GI captures exclude viewmodels: `if (node.viewmodel || !this.inGBuffer(node) || !include(node) || !inView(node)) continue;` — [src/graphics/render/geometryPass.ts:244-246](src/graphics/render/geometryPass.ts)
- Camera "layers" are physics collision layers, used for the see-through dither (`seeThrough.layers`), not render masks — [src/core/scene/nodes/cameraNode.ts:11-22](src/core/scene/nodes/cameraNode.ts), [src/core/scene/nodes/cameraLayersLegacy.ts:1-16](src/core/scene/nodes/cameraLayersLegacy.ts)
- Occlusion for non-main cameras: the CPU and GPU occlusion results apply only when the current camera is the one they were built for, so a secondary camera gets frustum culling only — [src/graphics/render/visibility.ts:254-258](src/graphics/render/visibility.ts)

### Inferences
- **"Hide the mirror itself", "show only some objects" and "exclude the player from the security feed"** need a per-view predicate. One option is a `FrameView.exclude: Set<Node>` or a render-layer bitmask on nodes plus a mask on the view. It would be checked in `outsideFrustum`, in `captureInto`'s include callback, and in the decal, particle, foliage, sprite and water paths that have their own culling. The `previewCulling` plumbing already reaches exactly these sites, so the change is a known, bounded list of sites (inferred: about 10-15).
- Not adding a mask is viable for monitors and minimaps but **not for mirrors and portals**. A mirror camera behind the mirror surface sees the back of that surface. Oblique clipping removes it geometrically, but a frame or bezel around the mirror would still be captured.

### Gaps
- I did not check whether `sprites2d`, `water` and the `landscape` chunks route through `outsideFrustum` or have their own frustum tests. Landscape chunks appear to be ModelNodes in `scene.models` (`isTerrainChunk`), but I did not confirm this for the 3D frame.

## 8. Cost and instrumentation: profiler hooks, GPU timestamps, resolution scaling

### Takeaway
A capture can report into the existing per-pass GPU profiler (timestamp queries on WebGPU, timer queries on WebGL2), the CPU scope profiler and the `frameStats` counters. Two caveats:
- A capture's passes would need their own labels and scopes. Previews currently reuse the main scopes, so their cost is folded invisibly into `geometry`, `lighting` and the rest.
- There is **no dynamic resolution**: `renderScale` reallocates every buffer and is documented as "not something to animate per frame". Per-capture resolution and update-rate budgeting would be new.

### Cited Findings
- `RENDER_PASSES` is the flat scope list, and `PASS_LABEL_TO_SCOPE` maps pass labels to scopes. An unmapped label reports as `pass:<label>` — [src/graphics/gpuProfiler.ts:25-60](src/graphics/gpuProfiler.ts), [src/graphics/gpuProfiler.ts:122-237](src/graphics/gpuProfiler.ts). The probe bake labels (`probeGBuffer`, `probeSky`, `probeRelight`, `probeForward`, `probeFilter`) file under `ibl.bake`, and `paneBlit` under `present` — [src/graphics/gpuProfiler.ts:192-198](src/graphics/gpuProfiler.ts), [src/graphics/gpuProfiler.ts:230-231](src/graphics/gpuProfiler.ts). A grep found no mapping for `presentThumbnail`, `probePreview` or the movie labels, so they report as `pass:<label>`.
- WebGPU timestamps attach only to render passes, two queries per pass, capacity 128 per encoder (64 passes) — [src/graphics/rhi/webgpu/webgpuDevice.ts:899](src/graphics/rhi/webgpu/webgpuDevice.ts), [src/graphics/rhi/webgpu/webgpuDevice.ts:1188-1210](src/graphics/rhi/webgpu/webgpuDevice.ts). Compute passes are not timestamped — [src/graphics/rhi/webgpu/webgpuDevice.ts:1223-1233](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `PassEncoder.beginPass(name)` respects the per-pass kill switch and opens a CPU scope — [src/graphics/render/passEncoder.ts:271-293](src/graphics/render/passEncoder.ts)
- `frameStats` resets after the IBL and GI bakes, "so bakes don't spike" the HUD. `_statsT0` starts after them, so work before that point lands in "Unattributed" — [src/graphics/renderer.ts:1169-1173](src/graphics/renderer.ts), [src/graphics/renderer.ts:1294-1301](src/graphics/renderer.ts), [src/graphics/renderStats.ts:118](src/graphics/renderStats.ts)
- `renderScale` is clamped 0.25-1 and calls `_resizeBuffers`: "Reallocates every screen-space buffer, so this is a settings-change operation, not something to animate per frame" — [src/graphics/renderer.ts:2837-2846](src/graphics/renderer.ts). A grep of `src` for dynamic-resolution names (`dynamicResolution|adaptiveScale|autoRenderScale|targetFrameMs`) found nothing.
- Existing budgeting patterns:
  - previews: at most one on-change pane per frame, round-robin, 1 s trickle — [src/graphics/renderer.ts:1971-1997](src/graphics/renderer.ts)
  - probe bakes: `GBUFFER_DRAWS_PER_FRAME` per frame — [src/graphics/render/probeBaker.ts:365-396](src/graphics/render/probeBaker.ts)
  - GI: a rays-per-frame budget (prior audit, [src/graphics/render/gi/giSettings.ts:1-12](src/graphics/render/gi/giSettings.ts))
  - cascades: staggered — [src/graphics/render/shadows.ts:1883-1892](src/graphics/render/shadows.ts)

### Inferences
- A capture system should give each capture its own scope (for example `capture` and `capture.post`) and its own pass labels mapped in `PASS_LABEL_TO_SCOPE`, or it will blur the HUD the way previews do. `tests/gpuProfilerLabels.test.ts` will demand the mapping.
- Per-capture budgeting (update every N frames, round-robin, a resolution per capture) can copy the preview scheduler and the probe-job time slicing. A capture's own resolution needs per-view targets (section 2), not `renderScale`.

### Gaps
- I did not measure what a preview or a capture costs. Only the code structure is known.

## 9. Per-pass gates and tests a render-target feature must keep green

### Takeaway
Most renderer gates are **source-scan tests**. They assert ordering and the presence of specific lines in specific method bodies (`methodBody('_renderPreviews')` and so on). Any refactor that generalizes the preview path, the capture path or the encoder helpers has to update their text assertions in the same commit, and keep the invariants they encode.

### Cited Findings
- `tests/viewLayout.test.ts`, "the preview path" ([tests/viewLayout.test.ts:56-111](tests/viewLayout.test.ts)) asserts that:
  - previews run after `capturePrevTransforms` and `hasPrevViewProj = true` and before `frameIndex++`;
  - `flushFrameEncoder(true)` precedes `_withPreviewState(`;
  - `requestFullUpdate()` follows it;
  - `_renderPreviewView` contains none of `invalidateTemporalHistory`, `_detectTemporalCut`, `capturePrevTransforms`, `detectObjectMotion`, `stampAnimationView`, `buildOcclusion`, `beginGpuOcclusion`, `advanceWindTime`, `simulateParticles`, `ensureFoliageUploaded`, `frameIndex++`;
  - `_withPreviewState` sets and restores `preview`, `hasPrevViewProj` and `taaJitterActive`;
  - the specific preview gates exist in `ssilPass`, `capture` (sceneRadiance), `_meterScene`, `_renderDeferred` (SSR), `renderForwardOverlay` (clouds) and `_applyPostProcessing`.
- `tests/depthCopyOrdering.test.ts`: `copyDepth` records into the frame encoder, finishes only an encoder it owns, and is what the capture path resolves coverage from — [tests/depthCopyOrdering.test.ts:41-58](tests/depthCopyOrdering.test.ts)
- `tests/thumbnailAlpha.test.ts`: thumbnail coverage comes from depth; the on-screen resolve is put back to opaque; and "writers === sharers of the present program" — [tests/thumbnailAlpha.test.ts:45-59](tests/thumbnailAlpha.test.ts)
- `tests/previewCulling.test.ts`: culling-view wiring (editing frustum and camera kept before previews; editing-culled models left out; foliage mirrors the editing batches) — [tests/previewCulling.test.ts:79-103](tests/previewCulling.test.ts)
- `tests/temporalHistory.test.ts`: allocation, reallocation and validity, swap — [tests/temporalHistory.test.ts:23-48](tests/temporalHistory.test.ts)
- `tests/preExposure.test.ts`: "every pre-exposure site … stamps each history it swaps … rescales every history resolve" — [tests/preExposure.test.ts:84-93](tests/preExposure.test.ts)
- `tests/rhiIsolation.test.ts`: no WebGL or WebGPU API outside `rhi/webgl2` and `rhi/webgpu` — [tests/rhiIsolation.test.ts:13-42](tests/rhiIsolation.test.ts)
- `tests/gpuProfilerLabels.test.ts`: every label maps to a real scope, with no stale keys — [tests/gpuProfilerLabels.test.ts:84-111](tests/gpuProfilerLabels.test.ts)
- `tests/deferredLightingSamplers.test.ts`: the 16-unit WebGL2 budget — [tests/deferredLightingSamplers.test.ts:40-60](tests/deferredLightingSamplers.test.ts)
- Other relevant suites present: `webgl2EncoderSafeguards`, `rhiUniformTargetBlend`, `rhiTypes`, `rhiMapping`, `pipelineCacheKey`, `pipelineDeferral`, `stillCapture`, `movieRender`, `renderClockIsolation` (wall-clock reads under `src/graphics` need a `// wall-clock:` tag), `rendererInitialize`, `probeJobs`, `reflectionAtlas`, `panoramaCubes`, `cubeEquirectMath`, `octahedralImpostor`, `webgl2AsyncReadback` (from the `tests/` listing). Studio has its own `impostorBake.test.ts`, per memory `offscreen-capture-traps.md`.
- Memory `renderer-split-refactor.md` and `per-pass-visual-gate.md` describe a visual render check kept OUT of the repo, under scratchpad `renderCheck/`. Two other memory notes say `harness:backenddiff` is a ratchet. I did not verify either in this pass.

### Inferences
- A render-target feature should add gates of the same kind:
  - the capture records into the frame encoder and flushes before it rewrites shared queue-written resources;
  - every program the capture shares with the main view has all its changed uniforms written by both callers (the `thumbnailAlpha` pattern);
  - capture views touch no temporal state (the `viewLayout` pattern);
  - every new label is mapped in the profiler.
- Plus a cross-backend orientation test, because the V flip is a backend convention, and section 1 says it will differ.

### Gaps
- I did not run the test suite. Memory notes list pre-existing failures (`programUsage`, `valleySouls`) and flaky suites under load. Those were not re-verified.

## 10. Overall difficulty and riskiest coupling points

### Takeaway
- **Monitors, minimaps and UI previews at main-view size, one frame late: low to moderate.** The preview path already renders an arbitrary camera through the full non-temporal pipeline into an 8-bit target inside the frame. It needs un-gating from Studio's pane layout, a public "camera → target" API, a stable texture-id binding, and scheduling.
- **Arbitrary capture resolutions: moderate to high**, because every screen-sized target and history is singular and size-coupled.
- **Mirrors and portals (same-frame, oblique projection, reflected view, winding flip, self-exclusion): high.** They touch `Camera`, the pipeline cache, the frame ordering and the culling hooks, and they break near/far-based depth linearization.
- **Realtime cube captures with the full pipeline: high cost.** The cheap path already exists in the probe baker's G-buffer-plus-relight jobs.
- **Paint-into-texture: low at the renderer level.** Persistent targets with `load`, blend states, fullscreen or stamp passes and mips are all there. The work is API and asset plumbing.

### Cited Findings
- Paint-into-texture building blocks already in use:
  - `TemporalHistory` ping-pong — [src/graphics/render/temporalHistory.ts:8-33](src/graphics/render/temporalHistory.ts)
  - GPU wave and flow simulations into persistent textures — [src/graphics/render/waterWaves.ts](src/graphics/render/waterWaves.ts), [src/graphics/render/localFlow.ts](src/graphics/render/localFlow.ts)
  - additive and premultiplied blend states — [src/graphics/rhi/types.ts:287-330](src/graphics/rhi/types.ts)
  - `loadOp: 'load'` passes — [src/graphics/rhi/types.ts:394-411](src/graphics/rhi/types.ts)
  - CPU-brush region uploads to array layers (`writeLayer`, terrain masks) — [src/graphics/texture.ts:450-456](src/graphics/texture.ts), [src/terrain/terrainLayerStack.ts:582-592](src/terrain/terrainLayerStack.ts)
- The coupling points, verified in sections 2-7:
  - the camera-identity temporal cut — [src/graphics/renderer.ts:2214-2221](src/graphics/renderer.ts)
  - the size-coupled shared targets — [src/graphics/renderer.ts:2289-2324](src/graphics/renderer.ts)
  - queue-write ordering — [src/graphics/renderer.ts:2002-2007](src/graphics/renderer.ts)
  - the single cascade set — [src/graphics/render/shadows.ts:1850-1892](src/graphics/render/shadows.ts)
  - scene-graph-written LOD and animation LOD — [src/graphics/render/visibility.ts:157-173](src/graphics/render/visibility.ts), [src/graphics/render/visibility.ts:667-696](src/graphics/render/visibility.ts)
  - persistent shared-program uniforms — [src/graphics/render/capture.ts:180-190](src/graphics/render/capture.ts)
  - cube-face-only winding flip — [src/graphics/render/pipelineCache.ts:242](src/graphics/render/pipelineCache.ts)
  - the near/far depth linearizer — [src/graphics/shaders/wgsl/chunks/depthLinearize.wgsl:12-15](src/graphics/shaders/wgsl/chunks/depthLinearize.wgsl)

### Inferences
**Riskiest coupling points, ranked:**
1. **WebGPU queue-write ordering.**
   - The light grid, instance buffers, overlay instances, foliage batches and particle LOD measurements all live in single resources written by `writeBuffer`/`writeTexture` at call time.
   - A capture view in the same submission silently hands one view the other's data, and only on WebGPU.
   - The mitigation is one `flushFrameEncoder(true)` per view boundary, or per-view instances (the `bakeLightGrid` pattern).
2. **Temporal state is per-renderer, not per-view.**
   - Reusing `_renderFrame` for a second camera trips `_detectTemporalCut` and resets TAA, SSR, SSIL, clouds and fog every frame.
   - Capture views must run under preview-style gating (no history at all), or get their own `TemporalHistory` set and `prevViewProj`. That second option is the "full per-view render state" design the user REJECTED for panes in favour of the "single editing frame" design, per memory `viewport-panes.md`.
3. **Size coupling.**
   - `_renderWidth/_renderHeight` is one value per frame, and some 25+ framebuffers follow it, several reallocating whenever the asked size changes (`sizedTarget`, `TemporalHistory.ensure`).
   - A capture at its own resolution needs a per-view target set swapped in for its duration. Without it, the targets thrash every frame and the main view's histories are destroyed.
4. **Shared cascades.**
   - Refitting per capture (the preview approach) doubles cascade cost and forfeits staggering, because `requestFullUpdate` fires every frame.
   - Reusing the main cascades works only for captures near the main camera. It depends on `cleoCascadeCovering`'s outward walk, with cascade selection by the capture camera's view depth (inferred acceptable for mirrors, poor for remote cameras).
5. **Main-view-owned LOD, draw distance, foliage admission and animation LOD.**
   - Remote cameras show coarse terrain, missing far props and characters animating at stride 2-4 with no IK.
6. **Uniform persistence on shared programs.**
   - Any pass variant a capture runs, for example a different present or exposure for an 8-bit monitor, must set every uniform both callers change. This is the thumbnail-alpha lesson.
7. **Backend V-orientation and winding.**
   - Rendered targets are top-row-first on WebGPU, image assets bottom-row-first on both backends.
   - A reflected view needs a winding flip on both backends. The existing flip is WebGPU cube-face only.
8. **Profiler attribution.**
   - Previews reuse the main scopes. Captures should not.

**Suggested shape (inferred):** a `RenderView` descriptor (camera, target, size, flags: temporal off, post chain subset, exposure source, include/exclude predicate, winding flip, projection override). Run it through a generalized `_withPreviewState`/`_renderPreviewView`. Phase it as follows:
1. **Phase 1:** next-frame captures at main-view size into stable `Texture`s registered with `TextureManager`.
2. **Phase 2:** a per-view target set for arbitrary sizes.
3. **Phase 3:** same-frame mirror and portal views with a `Camera` projection/view override and a culling mask.

### Gaps
- No cost measurement exists for a preview or capture view. Any per-frame budget estimate (ms per capture) is unknown without profiling a running build on both backends.
- I did not audit the 2D frame (`_renderFrame2D`, `sprites2d.ts`, `frame2d.ts`) for minimap-style ortho captures of 2D scenes.
