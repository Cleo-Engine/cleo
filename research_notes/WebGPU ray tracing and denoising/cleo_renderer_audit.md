# Cleo renderer audit: what a compute ray tracer and spatiotemporal denoiser would build on

All paths are relative to the repo root `d:/Users/ariel/Projects/VGameDev/Cleo/Engine`. Line numbers are from the working tree on 2026-12-03 (branch `development`). renderer.ts is ~3.9k lines and changes often, so re-check renderer line numbers before quoting them. "Source" links point to files. Statements under "Inferences" are my reading, not something the code states.

## 1. RHI and WebGPU backend: compute, indirect, storage, timestamps, bind groups, pipelines, shaders

### Takeaway
The RHI (`src/graphics/rhi/`) already has compute pipelines (sync and async), compute passes in the frame's single command encoder, storage buffers, write-only storage textures, indirect *draws* and timestamp queries. It does **not** expose indirect *dispatch*, dynamic offsets on compute, timestamps on compute passes, or buffer-to-buffer copies/clears on the public `CommandEncoder`. Every pipeline uses `layout: 'auto'`, with at most 4 bind groups numbered by role. Shaders are WGSL with `#include` and `@variant`, reflected at build time and translated to GLSL ES 3.00 by naga for WebGL2. A deferral and warm-up system already covers render pipelines.

### Cited Findings
**Where the RHI lives and the isolation rule**
- The device is "the one object that knows which graphics API is running"; resources are created through it and nothing above the RHI learns which API it has — [src/graphics/rhi/device.ts:1-3](src/graphics/rhi/device.ts)
- Backends: `rhi/webgpu/` (webgpuDevice.ts 2043 lines, webgpuEnums.ts, webgpuShaderProgram.ts, wgslBindings.ts, naga/), `rhi/webgl2/`, `rhi/null/`. Shared files: device.ts, resources.ts, types.ts, shaderProgram.ts, uniformSet.ts, textureFormat.ts, vertexLayouts.ts, wgslReflect.ts, createDevice.ts, backendSelect.ts — [src/graphics/rhi/](src/graphics/rhi/)
- `backendSelect.ts` says "Nothing above the RHI is WebGL2-only any more (tests/rhiIsolation guards that)" — [src/graphics/rhi/backendSelect.ts](src/graphics/rhi/backendSelect.ts)
- `BackendKind = 'webgl2' | 'webgpu'` — [src/graphics/rhi/device.ts:17](src/graphics/rhi/device.ts)

**Capabilities a feature gates on**
- `DeviceCapabilities` has `hasCompute`, `hasStorageBuffers` ("False on WebGL2, always"), `hasIndirectDraw` ("WebGPU only"), `hasOcclusionQuery`, `hasTimestampQuery`, `floatRenderable`, `floatFilterable`, `maxColorAttachments` ("The G-buffer needs 3"), `maxSamplersPerStage`, `maxUniformBufferBindingSize`, and `adapterInfo` (vendor/architecture/device/description) — [src/graphics/rhi/device.ts:54-104](src/graphics/rhi/device.ts)
- On WebGPU these are set to `hasCompute: true, hasStorageBuffers: true, hasIndirectDraw: true, hasOcclusionQuery: true`, `hasTimestampQuery: device.features.has('timestamp-query')`, `floatFilterable: device.features.has('float32-filterable')`, `floatRenderable: true` — [src/graphics/rhi/webgpu/webgpuDevice.ts:1998-2026](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `DeviceConventions` record clip depth [0,1] vs [-1,1], top-left origin, readback row order, and `pipelineCreationCompiles` ("building one mid-frame is a stall worth recording, and recorded pipelines are worth warming") — [src/graphics/rhi/device.ts:23-52](src/graphics/rhi/device.ts)
- The capabilities carry **no storage-limit fields**: no `maxStorageBuffersPerShaderStage`, `maxStorageTexturesPerShaderStage`, `maxStorageBufferBindingSize`, `maxBufferSize`, `maxComputeWorkgroupStorageSize` or `maxComputeInvocationsPerWorkgroup` — [src/graphics/rhi/device.ts:54-104](src/graphics/rhi/device.ts)

**Compute in the RHI**
- `ComputePipelineDescriptor` is `{ label?, compute: ShaderModule }`. Bind-group layouts come from the module's own `@group/@binding` declarations — [src/graphics/rhi/device.ts:176-183](src/graphics/rhi/device.ts)
- `ComputePassEncoder` has only `setPipeline`, `setBindGroup(group, bindGroup)` (no dynamic offsets), `dispatchWorkgroups(x, y?, z?)` and `end`. The doc comment says: "No indirect dispatch, dynamic offsets or timestamps" — [src/graphics/rhi/device.ts:248-255](src/graphics/rhi/device.ts)
- `CommandEncoder` has only `beginRenderPass`, `beginComputePass(label?)` ("Throws on WebGL2 — gate the call on `capabilities.hasCompute`"), `copyTextureToTexture` and `finish`. It has no `copyBufferToBuffer`, `clearBuffer`, `copyBufferToTexture` or `resolveQuerySet` — [src/graphics/rhi/device.ts:257-263](src/graphics/rhi/device.ts)
- `copyBufferToBuffer` does appear in the WebGPU backend, but only internally: for occlusion resolve, timestamp staging and `readBuffer` — [src/graphics/rhi/webgpu/webgpuDevice.ts:954, 1057, 1847](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `dispatchWorkgroupsIndirect` appears nowhere in `src/` (grep, 2026-12-03).
- `Device.createComputePipeline` (throws on WebGL2) and the optional `createComputePipelineAsync` ("the particle simulation defers its first build") — [src/graphics/rhi/device.ts:314-320](src/graphics/rhi/device.ts)
- The WebGPU compute pipeline uses `layout: 'auto'`. Layouts are fetched per declared group with `handle.getBindGroupLayout(g)`. Creation runs inside a validation error scope that logs the failure against the label. The async variant awaits `createComputePipelineAsync` — [src/graphics/rhi/webgpu/webgpuDevice.ts:666-685, 1587-1617](src/graphics/rhi/webgpu/webgpuDevice.ts)
- A class comment says "the one compute module uses group 0 and nothing else". That is **stale**: particleSimCompute binds groups 0, 1 and 2 — [src/graphics/rhi/webgpu/webgpuDevice.ts:667-668](src/graphics/rhi/webgpu/webgpuDevice.ts), [src/graphics/particles/particleRenderer.ts:778-782](src/graphics/particles/particleRenderer.ts)
- `WebGPUComputePassEncoder.dispatchWorkgroups` passes straight through to `GPUComputePassEncoder.dispatchWorkgroups` — [src/graphics/rhi/webgpu/webgpuDevice.ts:871-894](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `beginComputePass` records into the same encoder as the render passes: "A dispatch is recorded work like any other, so it shares this encoder's submission and orders against the passes around it. Not timestamped." — [src/graphics/rhi/webgpu/webgpuDevice.ts:1223-1231](src/graphics/rhi/webgpu/webgpuDevice.ts)

**Existing compute users (the patterns to copy)**
- GPU foliage culling, the closest template for a BVH or ray pass:
  - Module made with `device.createShaderModule({ stage: ShaderStage.COMPUTE, source: program.wgsl, entryPoints, resources })`.
  - Pipelines built lazily.
  - Bind groups made from `cull.bindGroupLayouts[0]` with 5 buffer entries.
  - `dispatchWorkgroups(x, ceil(groups/x))`, with x capped at 65535.
  - A second one-workgroup "args" dispatch writes indirect draw args and zeroes the counters.
  - Gated on `hasCompute && hasIndirectDraw`.
  — [src/graphics/foliageGpuCulling.ts:122-190](src/graphics/foliageGpuCulling.ts)
- foliageCull.wgsl uses `var<storage, read>` mat4 instance arrays, `var<storage, read_write>` output plus `array<atomic<u32>>` counters, and `@workgroup_size(64)`. foliageCullArgs.wgsl uses `storageBarrier()` and `@workgroup_size(256)` — [src/graphics/shaders/wgsl/foliageCull.wgsl:36-43](src/graphics/shaders/wgsl/foliageCull.wgsl), [src/graphics/shaders/wgsl/foliageCullArgs.wgsl:22-36](src/graphics/shaders/wgsl/foliageCullArgs.wgsl)
- The particle simulation writes four `texture_storage_2d<rgba32float, write>` outputs in group 2 with `@workgroup_size(64,1,1)`. Its uniforms are bound as group 1 from a `UniformSet` arena slot (`buffer`, `byteOffset`, `layout.size`), with bind groups cached by key — [src/graphics/shaders/wgsl/particleSimCompute.wgsl:32-37](src/graphics/shaders/wgsl/particleSimCompute.wgsl), [src/graphics/particles/particleRenderer.ts:765-785, 935-943](src/graphics/particles/particleRenderer.ts)
- The particle sort is a compute pass (`particles.sort`) writing `texture_storage_2d<rgba32float, write>` — [src/graphics/shaders/wgsl/particleSortCompute.wgsl:5-7](src/graphics/shaders/wgsl/particleSortCompute.wgsl), [src/graphics/particles/particleRenderer.ts:1149](src/graphics/particles/particleRenderer.ts)
- The cloud noise bake writes `texture_storage_3d<rgba8unorm, write>` with `@workgroup_size(4,4,4)`. It is compute-only, "has no GLSL half and never enters the ShaderManager program table" — [src/graphics/shaders/wgsl/cloudNoiseBakeCompute.wgsl:34-38](src/graphics/shaders/wgsl/cloudNoiseBakeCompute.wgsl), [src/graphics/render/programs.ts:31-33](src/graphics/render/programs.ts), [src/graphics/render/clouds.ts:482-498](src/graphics/render/clouds.ts)
- Every WGSL storage declaration in the engine is write-only (`texture_storage_*<…, write>`) or a `var<storage>` buffer. No `read_write` or `read` storage textures, no `subgroup*` builtins and no `enable f16` appear anywhere in `src/graphics/shaders/wgsl/**` (grep, 2026-12-03).

**Storage textures and buffers**
- `BindGroupEntry` has a separate arm, `{ binding, storageTextureView }`, for a texture written by compute: "WebGPU validates it against STORAGE_BINDING" — [src/graphics/rhi/device.ts:191-200](src/graphics/rhi/device.ts), [src/graphics/rhi/webgpu/webgpuDevice.ts:1670-1672](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `BufferUsage` = VERTEX, INDEX, UNIFORM, STORAGE (0x8), INDIRECT (0x10), COPY_SRC, COPY_DST. `TextureUsage` includes STORAGE_BINDING (0x08) — [src/graphics/rhi/types.ts:158-180](src/graphics/rhi/types.ts)
- `ShaderResource.kind` is `'texture' | 'sampler' | 'uniform' | 'storage' | 'other'` — [src/graphics/rhi/types.ts:194-199](src/graphics/rhi/types.ts)
- The engine `Texture` takes `storage: true` to allocate for compute writes. That gives `TEXTURE_BINDING | COPY_DST | STORAGE_BINDING` and is "Exclusive with render-attachment usage, requires size, and is ignored on WebGL2" ("STORAGE_BINDING replaces attachment usage rather than joining it — asking for both narrows the formats WebGPU accepts") — [src/graphics/texture.ts:82-86, 196-210](src/graphics/texture.ts)
- `Device.readBuffer` reads back a `COPY_SRC` buffer asynchronously ("Compute devices only") — [src/graphics/rhi/device.ts:363-368](src/graphics/rhi/device.ts)

**Indirect**
- `RenderPassEncoder.drawIndexedIndirect(buffer, offset)`: five u32, `firstInstance` must be 0. Throws without `hasIndirectDraw` — [src/graphics/rhi/device.ts:232-237](src/graphics/rhi/device.ts), [src/graphics/rhi/webgpu/webgpuDevice.ts:844-846](src/graphics/rhi/webgpu/webgpuDevice.ts)
- The `indirect-first-instance` feature is not requested (see section 2), so foliage draws segments through the vertex-buffer offset instead — [src/graphics/rhi/webgpu/webgpuDevice.ts:1931-1937](src/graphics/rhi/webgpu/webgpuDevice.ts)

**Bind groups and pipelines**
- `MAX_BIND_GROUPS = 4`. This is the spec default and, per the comment, also Dawn's ceiling. "The engine numbers its groups by ROLE (0 textures, 1 uniforms, 2 probe cubes, 3 per-frame lighting), so a new role has to SHARE a group rather than take the next number" — [src/graphics/rhi/webgpu/wgslBindings.ts:4-13](src/graphics/rhi/webgpu/wgslBindings.ts)
- Render pipelines also use `layout: 'auto'`; their groups are the union of the two modules' declared groups — [src/graphics/rhi/webgpu/webgpuDevice.ts:1514-1541](src/graphics/rhi/webgpu/webgpuDevice.ts)
- A `@group` index at or above `maxBindGroups` is logged against the shader label before creation fails — [src/graphics/rhi/webgpu/webgpuDevice.ts:1574-1581](src/graphics/rhi/webgpu/webgpuDevice.ts)
- Pipeline creation runs in `pushErrorScope('validation')` so the error is reported against the label — [src/graphics/rhi/webgpu/webgpuDevice.ts:1545-1565](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `uncapturederror` and `device.lost` handlers log errors — [src/graphics/rhi/webgpu/webgpuDevice.ts:1292-1297](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `PipelineCache` (render/pipelineCache.ts, 741 lines) provides `get`, `getOrDefer`, `memoized` and `memoizedOrDefer` — [src/graphics/render/pipelineCache.ts:238-318](src/graphics/render/pipelineCache.ts)
- `BindGroupCache` lives in render/bindGroups.ts (481 lines) and is used by temporal passes — [src/graphics/render/temporal.ts:21](src/graphics/render/temporal.ts)

**Shader authoring, preprocessing and compilation**
- Shaders are authored in WGSL with `#include "./chunks/..."` and build-time variants declared as `// @variant <name> DEFINE=…` comments, e.g. geometryPBR has flat/pom/opaque variants — [src/graphics/shaders/wgsl/geometryPBR.wgsl:4-12](src/graphics/shaders/wgsl/geometryPBR.wgsl)
- `ShaderModuleDescriptor.source` is "WGSL source, `#include`s expanded; the WebGL2 GLSL is generated from it at build time". `resources` is "reflected from its WGSL at build time. Required for bind groups". `entryPoints` must be named (no `main` convention) — [src/graphics/rhi/device.ts:143-164](src/graphics/rhi/device.ts)
- Build-side WGSL to GLSL ES 300 through naga, because naga's GLSL frontend can't read the ES dialect. `findResources`/`findUniformBlocks` (wgslLayout.mjs) are shared with runtime reflection for custom materials — [tools/wgslTranslate.mjs:1-15](tools/wgslTranslate.mjs)
- Related build tools: tools/shaderIncludes.mjs, tools/wgslGlsl.mjs, tools/wgslLayout.mjs, tools/naga-wasm/, plus the runtime translator applications/app-kit/src/engine/wgslTranslator.ts — [tools/](tools/)
- Runtime WGSL reflection for modules that arrive without build-time reflection: `samplerBindingsOf`, `declaredGroupsOf` — [src/graphics/rhi/webgpu/wgslBindings.ts:1-58](src/graphics/rhi/webgpu/wgslBindings.ts)

**Pipeline deferral and warm-up**
- `PipelineCache.getOrDefer` and `memoizedOrDefer` — [src/graphics/render/pipelineCache.ts:263, 318](src/graphics/render/pipelineCache.ts)
- `EffectPrefetch` builds the pipelines of effects a script can switch on in play (SSR, SSIL, TAA, volumetric fog, clouds, auto exposure, the shadow filter) during `Renderer.prepareShaders`, "off the main thread on WebGPU, recorded as recipes" — [src/graphics/render/effectPrefetch.ts:1-6](src/graphics/render/effectPrefetch.ts)
- `shaderSweep.ts` polls until nothing the scene can draw is still building, drawing "sweep" frames with no culling — [src/graphics/render/shaderSweep.ts:1-4](src/graphics/render/shaderSweep.ts)
- `switchableEffects.ts` prepares effects that are on now or named in scripts — [src/graphics/render/switchableEffects.ts:1-10](src/graphics/render/switchableEffects.ts)
- The particle compute pipelines use `createComputePipelineAsync` when the device has it — [src/graphics/particles/particleRenderer.ts:962-964, 1044-1054](src/graphics/particles/particleRenderer.ts)
- Project memory (secondary, not code): on first use a WebGPU pipeline compiles synchronously on Chromium's GPU main thread. Before Electron 45 shipped dxcompiler.dll, big lit shaders (giRadiance, volumetricFogInject, water) took 14-30 s with FXC. `getOrDefer` exists because of this — memory notes `webgpu-pipeline-deferral.md`, `webgpu-fxc-cache-misses.md` (user's Claude memory folder, not in repo).

### Inferences
- A ray tracer can use the foliage-culling or particle pattern unchanged: a WGSL compute module via `createShaderModule({stage: COMPUTE})`, `createComputePipelineAsync`, bind groups from `pipeline.bindGroupLayouts`, and dispatch in `frame.encoder` / `PassEncoder.frameEncoder`.
- Inline traversal in one compute shader is fine. A **wavefront** design (ray queues with indirect dispatch sized by a GPU counter) needs a new RHI method `dispatchWorkgroupsIndirect`, plus `clearBuffer`/`copyBufferToBuffer` on `CommandEncoder` (or the foliage trick of zeroing counters in a follow-up dispatch).
- A denoiser that ping-pongs in place (e.g. à-trous iterations) needs either `read_write` storage textures, which are not used anywhere yet, or ping-pong between two write-only storage textures read back as sampled `texture_2d`. The second matches existing practice.
- Compute shaders have no WebGL2 path. Every existing compute feature either has a fragment-shader twin (particles: particleSim.wgsl / particleSort.wgsl; clouds: cloudNoiseBake.wgsl) or is gated off (foliage culling). An RT feature would need the same gate or a fallback to the current SSR/SSIL/GI Volumes.

### Gaps
- I did not read `uniformSet.ts` or `bindGroups.ts` in full, so I can't say whether dynamic uniform offsets are used on the render side. The compute encoder definitely has none.
- `wgslReflect.ts` and the `naga/` folder were not read. Whether runtime reflection classifies `texture_storage_*` and `var<storage>` correctly for a compute module created at runtime is unverified, but foliage culling passes build-time `program.resources`.

## 2. Device setup: requiredFeatures, requiredLimits, device tier, Electron/Dawn switches

### Takeaway
The adapter is requested with `powerPreference: 'high-performance'`. Only three optional features are requested (`float32-filterable`, `timestamp-query`, `depth32float-stencil8`), each only if the adapter has it. The only required limit is `maxBindGroups = 4`. There is **no** `subgroups`, `shader-f16`, `indirect-first-instance`, `bgra8unorm-storage` or `timestamp-query-inside-passes`, and no raised storage/buffer/workgroup limits. The Electron main process sets **no** WebGPU or Dawn command-line switches; DXC is used because Electron 45 ships dxcompiler.dll. The quality tier is a user/project preset (default `'high'`), not derived from the adapter.

### Cited Findings
- `OPTIONAL_FEATURES = ['float32-filterable', 'timestamp-query', 'depth32float-stencil8']`, intersected with `adapter.features` before `requestDevice` — [src/graphics/rhi/webgpu/webgpuDevice.ts:1931-1937, 1964](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `requiredLimits` only sets `maxBindGroups = REQUIRED_BIND_GROUPS (= MAX_BIND_GROUPS = 4)` when the adapter allows it, otherwise it warns. "Asked against the ADAPTER's ceiling, never as a constant" — [src/graphics/rhi/webgpu/webgpuDevice.ts:1939-1942, 1966-1974](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `navigator.gpu.requestAdapter({ powerPreference: options.powerPreference ?? 'high-performance' })` and `adapter.requestDevice({ label: 'cleo', requiredFeatures, requiredLimits })`. On failure it returns null and the caller falls back to WebGL2 — [src/graphics/rhi/webgpu/webgpuDevice.ts:1944-1982](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `adapterInfo` is copied into capabilities "for device tiering" — [src/graphics/rhi/device.ts:97-103](src/graphics/rhi/device.ts), [src/graphics/rhi/webgpu/webgpuDevice.ts:1996, 2027-2036](src/graphics/rhi/webgpu/webgpuDevice.ts). No code outside `rhi/` reads `adapterInfo` (grep `adapterInfo` in `src/`, excluding rhi: no hits).
- Quality presets are `'low' | 'medium' | 'high' | 'ultra' | 'custom'`. The renderer defaults to `'high'`, and `QUALITY_TIERS` is a static table — [src/graphics/render/settingsTypes.ts:23, 527-551](src/graphics/render/settingsTypes.ts), [src/graphics/renderer.ts:386, 3305-3312](src/graphics/renderer.ts)
- A grep for `appendSwitch|commandLine\.|enable-unsafe-webgpu|enable-dawn-features|use_dxc` over the repo (excluding node_modules/dist) finds only two kinds of hit:
  - `app.commandLine.hasSwitch('user-data-dir')` checks in the desktop shell: [applications/app-kit/desktop/dataLocation.js:98](applications/app-kit/desktop/dataLocation.js), [applications/app-kit/desktop/gameTemplates.js:31](applications/app-kit/desktop/gameTemplates.js)
  - `--enable-unsafe-webgpu` passed by the docs-media capture tool: [tools/docsMedia/run.cjs:319](tools/docsMedia/run.cjs)
- The desktop shell makes sure dxcompiler.dll sits beside the packaged exe. Per its comment, without it Dawn falls back to FXC: "154 s of shader compiles on a cold start against 11 s with DXC". "Electron 45's runtime ships the DLL (Electron 31's did not)" — [applications/app-kit/desktop/dxcompiler.js:1-8](applications/app-kit/desktop/dxcompiler.js), [applications/app-kit/desktop/main.js:21, 693-699](applications/app-kit/desktop/main.js)
- 16-bit float targets are treated as renderable and filterable in core; only 32-bit filtering is gated — [src/graphics/rhi/webgpu/webgpuDevice.ts:2007-2010](src/graphics/rhi/webgpu/webgpuDevice.ts)

### Inferences
- With no limits requested, the WebGPU spec defaults apply. From my knowledge of the spec, not the repo: 8 storage buffers and 4 storage textures per stage, 128 MiB `maxStorageBufferBindingSize`, 256 MiB `maxBufferSize`, 16 KiB workgroup storage, 256 invocations per workgroup. A scene-wide BVH plus triangle/vertex soup in one binding could hit the 128 MiB cap on large scenes (Valley-scale foliage). Raising `maxStorageBufferBindingSize`/`maxBufferSize` would follow the same "ask against the adapter's ceiling" pattern as `maxBindGroups`.
- Subgroup ops (useful for wavefront compaction and denoiser reductions) and `shader-f16` (half-precision denoiser buffers) would need adding to `OPTIONAL_FEATURES` and a capability flag. Every shader using them needs a fallback because availability is per-adapter.
- `timestamp-query` is requested, but compute passes are not timed (section 5), so per-dispatch GPU cost of an RT pass would currently be invisible.
- No `enable-unsafe-webgpu` switch is needed in the shipped app. Per the backendSelect comment, WebGPU works in a secure context (the `app://` scheme). Experimental Dawn toggles would mean adding `app.commandLine.appendSwitch` in applications/app-kit/desktop/main.js, which today has none.

### Gaps
- I did not find the code that decides WebGPU vs WebGL2 at boot (createDevice.ts was not read), or whether WebGPU is the default backend in shipped Studio and games.
- No automatic GPU tiering from `adapterInfo` exists, so there is no place yet to auto-disable RT on weak or integrated GPUs.

## 3. Existing screen-space and GI features (G-buffer, TAA, SSR, SSIL/AO, GI volumes, probes, shadows, volumetrics)

### Takeaway
The deferred path is:
1. Shadows (CSM, spot, point).
2. Particle compute.
3. Light grid.
4. G-buffer (3× rgba16float + depth24plus).
5. Surface decals.
6. SSIL (visibility-bitmask AO + one-bounce GI, half-res by default).
7. SSR (stochastic GGX, half-res on high).
8. GI Volumes resolve (DDGI-style probes, half-res on high).
9. Fullscreen deferred lighting.
10. Forward overlay: sky, clouds, forward opaques, water, fog, volumetric fog.
11. The "temporal boundary": velocity, TAA resolve, scene-radiance copy, then transparents, particles and sprites after TAA.
12. Post chain.

Everything is fragment-shader based (WebGL2 parity) except particles, foliage culling and the cloud-noise bake. Each temporal effect keeps its own `TemporalHistory` ping-pong in rgba16float.

### Cited Findings
**Frame order** (renderer `_renderFrame`)
- Sky/IBL/probe-lighting updates, then `gi.update` (GI capture and relight), then shadows: `shadows.cascades`, spot, point, weather shelter. Then particle simulation ("Collision still reads the PREVIOUS frame's depth"), `lightGrid`, decals, then `_renderDeferred` or `_renderForward`, then `_applyPostProcessing`. Then the prevViewProj/prevView copy, `capturePrevTransforms`, preview panes, a `frameEnd` scope and `gpuProfiler.endFrame()` — [src/graphics/renderer.ts:1266-1401](src/graphics/renderer.ts)
- `_renderDeferred`:
  1. geometry pass into the G-buffer
  2. 1a: surface decals into the G-buffer
  3. 1b: SSIL (`ssao` scope), "from the G-buffer and last frame's light"
  4. 1c: SSR, perspective only and not in preview panes
  5. 1d: `gi.resolve`
  6. 2: `deferredLightingPass`, "a single fullscreen pass into the scene FBO"
  7. 3: `renderForwardOverlay`
  — [src/graphics/renderer.ts:1608-1647](src/graphics/renderer.ts)
- Forward overlay order: sky, then volumetric clouds, forwardOpaque, emissive decals, water, skyFog, volumetric fog. Then the temporal boundary: `produceVelocity()`, `taaResolvePass()`, `endJitterPhase()`, `_radiance.capture()` ("as next frame's bounce light and reflections"), `meterScene()`. Then fluid volumes, transparents, particles, 2D, and particles (additive) — [src/graphics/render/forwardPass.ts:170-268](src/graphics/render/forwardPass.ts)
- The comment explains the boundary: everything above it "is full render resolution, linear HDR, pre-tonemap, and matched by the depth snapshot … the only point in the frame where all four are true at once". Everything below never enters history — [src/graphics/render/forwardPass.ts:222-233](src/graphics/render/forwardPass.ts)
- `invalidateTemporalHistory()` bumps `_cutEpoch` on camera cuts and scene changes — [src/graphics/renderer.ts:1657-1665](src/graphics/renderer.ts)

**G-buffer and frame targets**
- `FrameTargets`: `scene` (HDR float colour + depth), `sceneDepth` (snapshot after the opaque forward draw), `refraction`, `gBuffer` ("three float colour attachments plus depth"), `velocity` ("Full-res per-pixel velocity. RAW motion"), `overlay` — [src/graphics/render/frameTargets.ts:12-32](src/graphics/render/frameTargets.ts)
- Allocation: `gBuffer = new Framebuffer({ colorAttachments: 3, … precision: 'high' })` and `velocity = new Framebuffer({ … precision: 'high', depth: false })` — [src/graphics/renderer.ts:679-731](src/graphics/renderer.ts)
- `precision: 'high'` maps to `rgba16float` (or `r16float` single-channel); depth maps to `depth24plus` — [src/graphics/rhi/textureFormat.ts:67-68, 82-84](src/graphics/rhi/textureFormat.ts)
- G-buffer layout: `@location(0) gAlbedoMetallic` (rgb albedo, a metallic, or `-translucency` for translucent surfaces); `@location(1) gNormalRoughness` (rg octahedral normal, b reflectance, a roughness); `@location(2) gEmissiveAO` (rgb emissive, a AO) — [src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl:217-220, 477-501](src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl)
- Deferred lighting reads `u_gAlbedoMetallic`, `u_gNormalRoughness`, `u_gEmissiveAO`, `u_gDepth` (`texture_depth_2d`, non-linear), `u_ssao`, `u_ssr`, `u_gi` in group 0, and `u_reflectionAtlas` (2D array; layer = probe, mip = roughness), `u_brdfLUT`, `u_envMap` in group 2 — [src/graphics/shaders/wgsl/deferredLighting.wgsl:28-69](src/graphics/shaders/wgsl/deferredLighting.wgsl)
- Sampled-texture budget: the deferred lighting pass uses **14 of 16** units, a WebGL2/ANGLE limit enforced by a test. "Anything it needs past 16 has to make room first" — [tests/deferredLightingSamplers.test.ts:8-20, 51](tests/deferredLightingSamplers.test.ts)

**Velocity / motion vectors**
- The camera-velocity shader writes `vec4(curUV - prevUV, 0, 1)` (UV units). Per-object velocity programs exist: objectVelocity, objectVelocitySkinned, objectVelocityBasicSkinned. Uniforms `u_uvViewProj` / `u_uvPrevViewProj` and `u_trueMotion` ("0 in 'objectOnly'") — [src/graphics/shaders/wgsl/motionBlurVelocity.wgsl:55](src/graphics/shaders/wgsl/motionBlurVelocity.wgsl), [src/graphics/shaders/wgsl/objectVelocity.wgsl:15-19](src/graphics/shaders/wgsl/objectVelocity.wgsl), [src/graphics/shaders/wgsl/](src/graphics/shaders/wgsl/)
- `velocityProducedThisFrame` guards readers from stale velocity — [src/graphics/render/temporal.ts:68-71](src/graphics/render/temporal.ts)
- Velocity is produced at the temporal boundary (after opaque, before transparents), so it does **not** exist yet when SSIL, SSR, GI and lighting run — [src/graphics/render/forwardPass.ts:231](src/graphics/render/forwardPass.ts)

**TAA**
- `TemporalPasses` holds the velocity buffer, TAA resolve and history, and motion blur, plus a per-node previous-transform snapshot (WeakMap) — [src/graphics/render/temporal.ts:38-43, 108-110](src/graphics/render/temporal.ts)
- `taaEnabled = true` by default. `taaHistory = new TemporalHistory({ precision: 'high' })` ping-pong plus `_taaPrevDepthFBO` ("lets the resolve ask 'was this pixel the same surface last frame'"). Feedback 0.97 still / 0.88 in motion, `taaClipStrength` 1.0 standard deviations, `taaHistoryFilter: 'catmullRom'`, RCAS `taaSharpness = 0.25`, applied to the output copy and never the history — [src/graphics/render/temporal.ts:73-106](src/graphics/render/temporal.ts)
- taaResolve.wgsl binds velocity ("RAW screen motion, UV units"), this frame's depth and the previous depth. It does variance clipping (`u_varianceGamma`) in YCoCg, uses NaN-safe `select` instead of `clamp`, and filters history with 1-tap bilinear or 5-tap Catmull-Rom — [src/graphics/shaders/wgsl/taaResolve.wgsl:20-40, 63-122](src/graphics/shaders/wgsl/taaResolve.wgsl)
- `TemporalHistory`: two framebuffers, `read`/`write`, `swap(preExposure)`, and `readPreExposure` for rescaling history across exposure changes — [src/graphics/render/temporalHistory.ts:7-63](src/graphics/render/temporalHistory.ts)
- Jitter: `utils/taaJitter.ts` (`TAA_JITTER`). Jitter is ended with `projection.endJitterPhase()` after the resolve — [src/graphics/utils/taaJitter.ts:16](src/graphics/utils/taaJitter.ts), [src/graphics/render/forwardPass.ts:233](src/graphics/render/forwardPass.ts)

**SSIL (replaced SSAO)**
- Trace (`ssil.wgsl`) into `ssaoFBO`, then `ssilTemporal` (temporal accumulation "which also filters spatially") into `ssilHistory`, a `TemporalHistory` rgba16float at trace resolution. `ssaoResolutionScale` defaults to 0.5. Reads `_radiance` (last frame's light) rescaled by pre-exposure — [src/graphics/render/ssil.ts:47-58, 100-106, 146-214](src/graphics/render/ssil.ts)
- Tier table: ultra `ssaoResolutionScale 1.0, ssaoSamples 64`; high `0.5, 24` — [src/graphics/render/settingsTypes.ts:531, 543](src/graphics/render/settingsTypes.ts)

**SSR**
- `ssr.wgsl` traces into an MRT `traceFBO` (2 colour attachments, rgba16float). Then `ssrResolve.wgsl` into `resolveFBO`, then `ssrTemporal.wgsl` into `history` (`TemporalHistory`). History validity needs `_radiance.fresh` and a fresh `historyFrame` — [src/graphics/render/ssr.ts:49-63, 97-113, 135, 184-214](src/graphics/render/ssr.ts)
- Defaults `steps: 32, resolutionScale: 0.5` — [src/graphics/ssrSettings.ts:9-12](src/graphics/ssrSettings.ts). Tiers: ultra 1.0/64, high 0.5/32 — [src/graphics/render/settingsTypes.ts:532, 544](src/graphics/render/settingsTypes.ts)
- The shader set is ssr.wgsl, ssrResolve.wgsl, ssrTemporal.wgsl — [src/graphics/shaders/wgsl/](src/graphics/shaders/wgsl/)

**Scene radiance copy (shared by SSIL and SSR)**
- `SceneRadianceCopy` is an rgba16float framebuffer sized `render × radianceScale`, captured at the temporal boundary, with `preExposure` and `rescale(k)` — [src/graphics/render/sceneRadiance.ts:23, 67-69, 86, 104-137](src/graphics/render/sceneRadiance.ts)

**GI Volumes (DDGI-like probe grids)**
- CAPTURE: up to `GI_CAPTURE_SLOTS` probes draw "six cube faces through the frame's own G-buffer programs (`GeometryPass.captureInto`) into the tiles of one capture atlas". `giReduce` turns the faces into each probe's hit-cache tile, and `giVisibility` computes distance moments — [src/graphics/render/gi/giSystem.ts:58-61](src/graphics/render/gi/giSystem.ts)
- Textures, all 2D: a per-volume hit cache (8×8 octahedral per probe for 64 rays, 16×16 for 256: albedo, normal, distance, emissive), a shared irradiance atlas (8×8 per probe, 6×6 interior, E/π) and a shared visibility atlas (16×16 per probe, mean and mean² distance, Chebyshev as in DDGI) — [src/graphics/render/gi/giLayout.ts:1-14](src/graphics/render/gi/giLayout.ts)
- RELIGHT is spread over frames by a rays-per-frame budget, with hysteresis. The apply (`giResolve`) is a full-screen pass at full resolution on Ultra and half otherwise, upsampled in deferredLighting `giUpsample`; "0.54 -> 0.16 ms at 1904x929" — [src/graphics/render/gi/giSettings.ts:1-12](src/graphics/render/gi/giSettings.ts), [src/graphics/render/gi/giJobs.ts:1-14](src/graphics/render/gi/giJobs.ts)
- Tiers: `giRaysPerFrame` 262144 (ultra) / 131072 (high), `giResolutionScale` 1.0 / 0.5 — [src/graphics/render/settingsTypes.ts:533, 545](src/graphics/render/settingsTypes.ts)
- Probe classification uses DDGI's rule (more than 25% back-face hits disables the probe) — [src/graphics/render/gi/giClassify.ts:1-8](src/graphics/render/gi/giClassify.ts)
- Bakes are saved as `.cgib` (per-probe state plus hit-cache textures; irradiance is relit at load) — [src/graphics/render/gi/giBakeFormat.ts:1-12](src/graphics/render/gi/giBakeFormat.ts)
- Moving nodes are excluded from capture (scripts with `onUpdate`, dynamic colliders) — [src/graphics/render/gi/giMotion.ts:1-14](src/graphics/render/gi/giMotion.ts)
- The GI shader set is giRadiance, giIntegrate, giResolve, giReduce, giVisibility, giAmbientCube, giRescale, giStateStamp, giProbeOverlay — [src/graphics/shaders/wgsl/](src/graphics/shaders/wgsl/)

**Reflection probes**
- `ReflectionAtlas`: a GGX-prefiltered environment in octahedral layout, mips as roughness levels, 256 texels per layer at mip 0. `ProbeBaker` owns it — [src/graphics/render/reflectionAtlas.ts:8, 19, 111](src/graphics/render/reflectionAtlas.ts), [src/graphics/render/probeBaker.ts:93-96](src/graphics/render/probeBaker.ts)

**Shadows**
- Cascaded shadow maps in a layered depth array (`LayeredDepthFramebuffer`), up to `MAX_CASCADES`, `cascadeCount = 3` by default, plus spot-shadow atlas slots and point-shadow cubes (`MAX_POINT_SHADOWS`) — [src/graphics/render/shadows.ts:12, 24, 201](src/graphics/render/shadows.ts)
- Tiers: ultra 4096 / 4 cascades / 16-tap Poisson, high 2048 / 3 cascades / 3×3 grid — [src/graphics/render/settingsTypes.ts:536, 548](src/graphics/render/settingsTypes.ts)
- The shadow atlases and the clustered light grid share group 3 — [src/graphics/rhi/webgpu/webgpuDevice.ts:1939-1941](src/graphics/rhi/webgpu/webgpuDevice.ts)

**Volumetrics**
- Volumetric fog is a froxel grid stored as **2D atlases** (depth slices laid out across rows), with inject, integrate and apply passes and a blend with last frame "through the camera's motion". Tiers: tile 12 px / 96 slices (ultra), 16 / 64 (high) — [src/graphics/render/volumetricFog.ts:29, 57-63, 143, 276-293](src/graphics/render/volumetricFog.ts), [src/graphics/render/settingsTypes.ts:534, 546](src/graphics/render/settingsTypes.ts)
- Volumetric clouds: a reduced-resolution raymarch with "Bayer-interleaved temporal reconstruction" (trace at 1/4 per axis, 4×4 Bayer), `cloudHistory` ping-pong — [src/graphics/render/clouds.ts:39, 56-84](src/graphics/render/clouds.ts)

**Clustered lights (constraint example)**
- Light lists come in "ONE rgba32float TEXTURE, read with `textureLoad` … WebGL2 has no storage buffers at all, so a `var<storage>` light list would exist on one backend only" — [src/graphics/shaders/wgsl/chunks/clusteredLights.wgsl:10-18](src/graphics/shaders/wgsl/chunks/clusteredLights.wgsl)

**Render graph**
- `RenderGraphBuilder` validates a given order and assigns transient/persistent storage. It "does not derive the order — for a post chain the order is the user's". Passes declare `reads`/`writes`/`readWrites` and a profiler `scope` — [src/graphics/renderGraph/graph.ts:1-60](src/graphics/renderGraph/graph.ts)
- It is used for the post chain (working format `rgba16float`; god rays pass) — [src/graphics/renderer.ts:2460-2464, 2575](src/graphics/renderer.ts)

### Inferences
- A ray tracer's main competitors are SSR (specular), SSIL (diffuse AO and bounce) and GI Volumes (probe irradiance). All three are composited in deferredLighting through `u_ssr`, `u_ssao` and `u_gi`. The lowest-friction integration is for RT output to **replace the texture behind an existing binding**, e.g. RT reflections written into the SSR resolve/history target, or RT diffuse into the SSIL/GI slot. Adding a new sampled texture to deferredLighting is possible (2 units left), but it breaks the WebGL2 budget unless gated.
- GI Volumes already have a ray-hit-cache concept (albedo, normal, distance, emissive per probe ray) filled by rasterized cube faces. A compute BVH tracer could fill the same hit-cache layout instead and skip the six-face raster capture, keeping giReduce/giRadiance/giVisibility. That would make GI capture work for dynamic scenes.
- Shadows are pure shadow maps. RT shadows (sun soft shadows, contact shadows) would be a new mask texture feeding deferredLighting. No screen-space contact-shadow pass was found (the grep for "contact" in shadows.ts found nothing relevant).

### Gaps
- I did not read the deferredLighting composite math (how `u_ssr.a`, `u_ssao` and `u_gi` blend), only the bindings. A project-memory note says SSR composites as `mix(envSpec*specularAO, ssr.rgb*LUT-DFG*horizon, ssr.a)`, not verified in code.
- Whether the radiance copy stores view depth in `.a` (stated in project memory for SSIL's history) was not verified in code.
- Exact `MAX_CASCADES` and spot/point shadow resolutions were not read (they are in shadowMath.ts).
- I didn't check whether SSIL/SSR traces use Hi-Z depth mips. I saw no Hi-Z pyramid builder in file names.

## 4. Scene data on the GPU: meshes, skinning, instances, materials, per-object table, culling, BVH/SDF/voxels

### Takeaway
Meshes are interleaved float32 vertex buffers plus uint16/uint32 index buffers, created **without STORAGE usage**, so compute shaders can't read them today. Skinning happens in the vertex shader from a bone palette in the per-object table (an rgba32float **texture**, not a storage buffer), so no posed vertex buffer exists. There is one CPU BVH per geometry (`src/core/bvh.ts`, binary, median split, leaf ≤4 tris, flattenable into a Float32Array of 10 floats per node) used for picking. There is no GPU BVH, TLAS, SDF or voxel structure. Physics BVHs live inside the WASM engines (Jolt/Rapier) or cannon. GPU particles collide against the depth buffer.

### Cited Findings
**Meshes**
- `Mesh` holds "interleaved vertices, indices (with optional coarser LOD index sets…)". The vertex buffer is created with `BufferUsage.VERTEX | COPY_DST` and the index buffer with `INDEX | COPY_DST`. The index format is chosen per upload (`uint16`, or `uint32` over 65535 vertices) — [src/graphics/mesh.ts:17, 29-30, 41, 47, 64, 77](src/graphics/mesh.ts)
- Separate bone-index and bone-weight vertex buffers, also `VERTEX | COPY_DST` — [src/graphics/mesh.ts:118, 124](src/graphics/mesh.ts)
- Model attributes are `a_position` float32x3, `a_normal` float32x3, `a_texCoord` float32x2, `a_tangent` float32x3, `a_bitangent` float32x3. "The stride is not constant": a packed layout covers the attributes a program declares. Bone layouts are `sint32x4` ids and `float32x4` weights, stride 16 — [src/graphics/rhi/vertexLayouts.ts:22-27, 47, 75-105, 138-147](src/graphics/rhi/vertexLayouts.ts)
- Instanced draws (foliage) use an instance-rate mat4 layout (`arrayStride: 64`) — [src/graphics/rhi/vertexLayouts.ts:110-131](src/graphics/rhi/vertexLayouts.ts)

**Per-object table**
- One rgba32float 2D texture, `OBJECT_TABLE_WIDTH = 1024`, 8-texel records (t0-t3 world matrix; t4 dissolve / camera-hole / bone-palette texel; t5 UV…). Draws select a record with `@builtin(instance_index)` — [src/graphics/objectData.ts:2-38](src/graphics/objectData.ts)
- Rows are append-only within a submission and reset when `submissionEpoch` moves, because a `writeTexture` lands on the queue when called — [src/graphics/objectTable.ts:1-12](src/graphics/objectTable.ts), [src/graphics/rhi/device.ts:272-278](src/graphics/rhi/device.ts)

**Skinning**
- "Skinned meshes deform on the GPU, so an object-space BVH would not match the pose — those return `null` and pick by AABB" — [src/core/scene/nodes/modelNode.ts:296-303](src/core/scene/nodes/modelNode.ts)

**Culling**
- Occlusion stage one is a CPU software rasterizer of the terrain occluder (`OcclusionBuffer`, `TerrainOccluder`). Stage two is hardware occlusion queries of bounding boxes against the frame's depth after the geometry pass — [src/graphics/gpuOcclusion.ts:1-10](src/graphics/gpuOcclusion.ts), [src/graphics/occlusion/occlusionBuffer.ts:46](src/graphics/occlusion/occlusionBuffer.ts)
- GPU-driven foliage culling: per-instance band and frustum cull in compute, appending survivors to a STORAGE|VERTEX buffer, drawn with `drawIndexedIndirect` in segments — [src/graphics/foliageGpuCulling.ts:122-190](src/graphics/foliageGpuCulling.ts)

**BVH (CPU)**
- `BVH` is "for exact ray/triangle picking against a mesh", "built in the mesh's local (object) space and shared across every instance of that geometry" — [src/core/bvh.ts:7-11](src/core/bvh.ts)
- Node: AABB min/max, left/right child, start/count. `SerializedBVH` packs "10 floats per node — [minX,minY,minZ, maxX,maxY,maxZ, left, right, start, count] — as one Float32Array", plus `positions`, `indices` and `order` (the triangle permutation) — [src/core/bvh.ts:22-46, 78-95](src/core/bvh.ts)
- `LEAF_SIZE = 4`. The build splits "along the widest centroid extent", "Median split: sort this range by centroid on the chosen axis" — no SAH — [src/core/bvh.ts:46, 131-179](src/core/bvh.ts)
- The BVH is built lazily from `Geometry.bvh` over the geometry's flat positions/indices. Code warns that touching `bvh` force-builds it — [src/core/geometry.ts:148-156, 164-193, 218-228](src/core/geometry.ts)
- The raycaster refines AABB hits against the node's BVH in object space — [src/core/raycaster.ts:105-177](src/core/raycaster.ts)
- The comment says it can be built in a worker and adopted, but no caller of `serialize()`/`fromSerialized` was found outside `bvh.ts` (grep for `fromSerialized|SerializedBVH`).
- `BVH` is exported publicly from cleoCore — [src/cleoCore.ts:542-543](src/cleoCore.ts)

**Other spatial structures**
- Physics backends behind a PAL: `physics/pal/cannon`, `physics/pal/jolt`, `physics/pal/rapier`, with a physics worker (`physics/worker`) — [src/physics/pal/](src/physics/pal/)
- A ControllerNode comment names "cannon's broadphase and every Geometry's BVH" as the existing spatial structures — [src/core/scene/nodes/controllerNode.ts:1223](src/core/scene/nodes/controllerNode.ts)
- The navmesh bake is "Not Recast. There is no voxelisation" — [src/ai/navBake.ts:44](src/ai/navBake.ts)
- Yuka (navigation library) keeps its own `BVH` scratch — [src/ai/yuka.ts:34](src/ai/yuka.ts)
- The only SDF mention is a future option in the cloth README — [src/physics/cloth/README.md:51](src/physics/cloth/README.md)
- GPU particle collision reads the previous frame's depth snapshot (screen space) — [src/graphics/renderer.ts:1342-1346, 1372-1376](src/graphics/renderer.ts)

**Materials**
- Surface parameters reach lighting only through the G-buffer (albedo/metallic, normal/reflectance/roughness, emissive/AO). PBR material samplers are separate `u_material_<field>` globals per draw — [src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl:12-28, 217-220](src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl)

### Inferences
- **BLAS:** `core/bvh.ts` gives a ready per-geometry object-space BVH, and its 10-float node serialization can be uploaded directly as a storage buffer. Two changes are needed for GPU efficiency: (a) SAH or binned-SAH instead of median split for traversal quality, and (b) a GPU-friendly node layout (e.g. 32-byte nodes with child indices as u32, or a wide BVH). Both are new work.
- **TLAS:** nothing exists. A per-frame instance list (world matrix, inverse, BLAS offset, material id) has to be built. The per-object table already gathers world matrices per draw but is a texture with per-submission epochs, not a stable instance list.
- **Geometry access:** mesh buffers lack `STORAGE` usage. Either add `BufferUsage.STORAGE` to `mesh.vertices`/`mesh.indices` (WebGPU allows VERTEX|STORAGE), or keep a separate compact position/index soup per BLAS, which `SerializedBVH.positions/indices/order` already is. Interleaved variable stride means a shader reading the vertex buffer directly would need the per-mesh stride.
- **Skinned meshes:** a compute skinning pass writing posed positions to a storage buffer, plus BLAS refit, would be new. Skinned BVHs are explicitly null today.
- **Materials for hit shading:** there is no bindless material table. Hit shading needs a material buffer and texture atlases or arrays, because WebGPU has no bindless and the RHI has only 4 groups. Alternative: a hybrid design where the ray tracer returns hit position/normal and shading reads the radiance copy or GI probes for secondary bounces.
- **Foliage:** foliage instances are already in a STORAGE buffer as mat4s (`state.instances`), a candidate TLAS input for foliage. With hundreds of thousands of instances it needs LOD or exclusion.

### Gaps
- `geometryPass.ts` and `modelDraw.ts` weren't read for how materials and textures are bound per draw, so I can't describe a reusable material record format.
- Terrain/landscape GPU representation (heightmap textures) wasn't checked. A heightfield is a natural RT primitive and may already exist as a texture.
- Whether Jolt/Rapier expose their internal BVHs to JS was not checked. They are WASM modules, and I'd expect no direct reuse.

## 5. Frame-time instrumentation a new feature would report into

### Takeaway
There is a per-scope GPU profiler (`gpuProfiler`) that times **render passes** via WebGPU timestamp queries (up to 64 passes per submission) or WebGL2 timer queries, mapped to a flat list of renderer scopes. There is a CPU profiler, `renderStats.frameStats` counters, and a Studio Performance HUD. Compute passes are **not** timestamped, so a compute-only RT pass today would be either untimed or misattributed.

### Cited Findings
- "Both backends time render PASSES, through the device (`setTimestampCollection`): WebGPU with timestamp queries, WebGL2 with a timer query bracketing each pass. A pass's descriptor label reports under the renderer SCOPE that contains it" — [src/graphics/gpuProfiler.ts:1-6](src/graphics/gpuProfiler.ts)
- `RENDER_PASSES` is the flat list of scopes (e.g. `shadows.cascades`, `particles.sim`, `ssao.temporal`, `ssr.resolve`, `ssr.temporal`, `gi.update`, `clouds.resolve`); `type RenderPass = typeof RENDER_PASSES[number]`. `TOGGLEABLE_PASSES`, `PASS_LABEL_TO_SCOPE` ("an unmapped label reports as `pass:<label>`") and `scopeForPassLabel` — [src/graphics/gpuProfiler.ts:29-122, 235](src/graphics/gpuProfiler.ts)
- `'particles.sim'` is listed as "a compute pass on WebGPU, the ping-pong render pass on WebGL2 — the same span" — [src/graphics/gpuProfiler.ts:35-36, 175-176](src/graphics/gpuProfiler.ts)
- `tests/gpuProfilerLabels` checks that labels and scopes agree — [src/graphics/renderGraph/graph.ts:37-41](src/graphics/renderGraph/graph.ts)
- WebGPU timestamps: `TIMESTAMP_QUERY_CAPACITY = 128` ("two per pass, so 64 passes in one submission"), resolved with `resolveQuerySet` in the same encoder and read through a staging ring without waiting. `timestampWrites` is attached only in `beginRenderPass`. `beginComputePass` is "Not timestamped" — [src/graphics/rhi/webgpu/webgpuDevice.ts:896-1060, 1188-1210, 1223-1238](src/graphics/rhi/webgpu/webgpuDevice.ts)
- `Device.setTimestampCollection(enabled, sink)` and `collectTimestamps()` never wait. "Results arrive one to three frames late" — [src/graphics/rhi/device.ts:370-381](src/graphics/rhi/device.ts)
- Profiler API: `passes: PassTiming[]`, `totalMs`, `historyFor(name): Ring`, `endFrame()`, `reset()`. `Ring` has mean, max and percentile; `frameHistory` keeps frame history — [src/graphics/gpuProfiler.ts:255-385](src/graphics/gpuProfiler.ts)
- The renderer opens scopes with `this._passes.scope('…')` / `beginPass('…')` (beginPass also honours per-pass toggles). It ends the frame with a "Sacrificial trailing scope" `frameEnd`, then `gpuProfiler.endFrame()` and `cpuProfiler.endFrame()` — [src/graphics/renderer.ts:1282-1286, 1387-1397](src/graphics/renderer.ts), [src/graphics/render/forwardPass.ts:174-268](src/graphics/render/forwardPass.ts)
- `frameStats` counters (e.g. `occluderTriangles`, `occlusionMs`, `frameMs`) are reset per frame — [src/graphics/renderer.ts:1288-1295, 1400](src/graphics/renderer.ts), [src/graphics/renderStats.ts:1-2](src/graphics/renderStats.ts)
- GI exposes its own stats (e.g. `stats.captureDraws`) — [src/graphics/render/gi/giSystem.ts:790](src/graphics/render/gi/giSystem.ts)

### Inferences
- To time RT and denoiser dispatches, extend the RHI so `beginComputePass` accepts `timestampWrites` (WebGPU supports compute-pass timestampWrites under the same `timestamp-query` feature) and feeds the same `TimestampCollector`. Then add scopes such as `rt.trace`, `rt.denoise.temporal`, `rt.denoise.spatial` to `RENDER_PASSES` and `PASS_LABEL_TO_SCOPE`. Until then, wrapping compute work in a dummy render pass is the only way to get GPU time.
- The 64-pass-per-submission timestamp capacity could become tight if a multi-iteration à-trous denoiser times each iteration.

### Gaps
- `cpuProfiler.ts` and the Studio HUD component were not read. Project memory says Studio's Performance panel shows render/physics/scene stats and an "Unattributed" row.

## 6. Where an RT pass and denoiser would be inserted, and which inputs exist vs are missing

### Takeaway
The natural slot is inside `_renderDeferred`, between the G-buffer (plus decals) and `deferredLightingPass`, beside SSIL/SSR/GI (renderer.ts:1622-1638). Compute dispatches can be recorded into the frame encoder there. The G-buffer, depth, the previous-frame radiance copy and `TemporalHistory` are available at that point. Current-frame motion vectors are **not** — velocity is produced later at the temporal boundary. Also missing: previous-frame normals/depth for the denoiser, any GPU BVH/TLAS, storage-readable geometry, a material table, compute timestamps and indirect dispatch.

### Cited Findings
- The deferred sequence and its comments ("1b. Screen-space ambient occlusion and bounce light from the G-buffer and last frame's light", "1c. Screen-space reflections…", "1d. GI Volumes…", "2. Light the G-buffer in a single fullscreen pass") — [src/graphics/renderer.ts:1608-1647](src/graphics/renderer.ts)
- Compute can be recorded mid-frame into the single frame encoder: `PassEncoder.frameEncoder` ("ONE command encoder for the whole frame, and therefore one `queue.submit`") and `acquireEncoder` — [src/graphics/render/passEncoder.ts:21-35, 158-168](src/graphics/render/passEncoder.ts)
- Particles already dispatch into the frame encoder ahead of the passes that read the results: "on WebGPU the dispatches go into the frame encoder ahead of those draws" — [src/graphics/renderer.ts:1342-1346](src/graphics/renderer.ts)
- Velocity is produced only at the temporal boundary, after deferred lighting and forward opaques — [src/graphics/render/forwardPass.ts:222-233](src/graphics/render/forwardPass.ts)
- How existing temporal passes cope without current-frame velocity: SSIL "Needs last frame's depth for its … history is restarted, not trusted", and SSR history needs `_radiance.fresh` and `historyFrame` — [src/graphics/render/ssil.ts:212-214](src/graphics/render/ssil.ts), [src/graphics/render/ssr.ts:208-214](src/graphics/render/ssr.ts)
- Previous view-projection matrices (`prevViewProj`, `prevView`, `hasPrevViewProj`) and per-model previous transforms (`capturePrevTransforms`) are kept — [src/graphics/renderer.ts:1367-1381](src/graphics/renderer.ts)
- TAA keeps a previous-depth copy — [src/graphics/render/temporal.ts:84-95](src/graphics/render/temporal.ts)
- No previous-frame normal/G-buffer history exists (grep for `prevNormal|prevGBuffer|normalHistory|previousNormal` in `src/`: no hits).
- The deferredLighting sampler budget is 14/16 — [tests/deferredLightingSamplers.test.ts:14-20, 51](tests/deferredLightingSamplers.test.ts)
- Bind-group ceiling of 4, numbered by role — [src/graphics/rhi/webgpu/wgslBindings.ts:4-13](src/graphics/rhi/webgpu/wgslBindings.ts)
- Effect pipelines that scripts can switch on are prefetched in `EffectPrefetch`; new RT pipelines would need registering there to avoid first-use stalls — [src/graphics/render/effectPrefetch.ts:1-6](src/graphics/render/effectPrefetch.ts)
- Quality tiers are where per-tier knobs live (e.g. `ssrEnabled/ssrResolutionScale/ssrSteps`, `giRaysPerFrame`) — [src/graphics/render/settingsTypes.ts:527-551](src/graphics/render/settingsTypes.ts)

**Inputs already available at the insertion point**
- G-buffer: albedo+metallic, octahedral normal + reflectance + roughness, emissive + AO, all rgba16float — [src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl:217-220](src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl)
- Depth (`depth24plus`, sampled as `texture_depth_2d`) — [src/graphics/rhi/textureFormat.ts:67-68](src/graphics/rhi/textureFormat.ts), [src/graphics/shaders/wgsl/deferredLighting.wgsl:34](src/graphics/shaders/wgsl/deferredLighting.wgsl)
- Previous-frame lit radiance (`SceneRadianceCopy`, rgba16float, with pre-exposure) — [src/graphics/render/sceneRadiance.ts:86, 114-137](src/graphics/render/sceneRadiance.ts)
- Previous-frame TAA depth — [src/graphics/render/temporal.ts:91-95](src/graphics/render/temporal.ts)
- Probe irradiance (GI Volumes) and the reflection atlas / sky prefilter as miss and fallback radiance — [src/graphics/render/gi/giLayout.ts:1-14](src/graphics/render/gi/giLayout.ts), [src/graphics/render/reflectionAtlas.ts:8](src/graphics/render/reflectionAtlas.ts)
- Clustered light grid and shadow atlases in group 3 — [src/graphics/shaders/wgsl/chunks/clusteredLights.wgsl:10-18](src/graphics/shaders/wgsl/chunks/clusteredLights.wgsl)
- Camera and previous camera matrices — [src/graphics/renderer.ts:1367-1370](src/graphics/renderer.ts)
- A reusable ping-pong history with exposure rescale — [src/graphics/render/temporalHistory.ts:7-63](src/graphics/render/temporalHistory.ts)

### Inferences
- **Option A (minimal disruption):** the RT reflection tracer + denoiser writes into the SSR result slot (`u_ssr`), and RT diffuse/AO into the SSIL slot (`u_ssao`, rgb bounce E/π + a visibility). Deferred lighting and the 14/16 sampler budget stay unchanged; RT becomes an alternative "mode" of those passes on WebGPU-only tiers.
- **Option B:** use the RT tracer to fill GI Volumes' hit cache (replacing rasterized cube-face capture), keeping the DDGI relight/resolve. That gives dynamic-scene probe GI without touching the per-pixel path.
- **Motion vectors for the denoiser:** either (1) move or duplicate `produceVelocity()` (or at least the camera-reprojection part, which needs only depth + prev/cur viewProj) to before `_renderDeferred`'s 1b step, or (2) reproject in the denoiser from depth + `prevViewProj`, as SSIL/SSR effectively do now. Option (1) also benefits SSIL/SSR. Per-object motion for skinned or moving objects needs the per-object velocity programs, which currently run at the boundary.
- **Missing for SVGF/ReBLUR-style denoising:** a previous-frame normal+roughness (and ideally an object/mesh ID) history. Copying `gNormalRoughness` each frame (one `copyTextureToTexture`, already in the RHI) is the cheapest fix. Variance/moments buffers and a history-length buffer would be new rgba16float/r16float targets.
- **Rough RHI work list:**
  1. `dispatchWorkgroupsIndirect`
  2. `CommandEncoder.clearBuffer` / `copyBufferToBuffer`
  3. compute-pass `timestampWrites`
  4. optional features `subgroups` and `shader-f16`, plus raised storage limits in `acquireWebGPUDevice`
  5. a `read_write` storage-texture path, or keep ping-pong
  6. `STORAGE` usage on mesh buffers, or separate BLAS buffers
- **New engine systems:** GPU BLAS upload from `core/bvh.ts` (ideally rebuilt with SAH), a per-frame TLAS, compute skinning + refit, a material/texture table for hit shading, RT tier keys in `QUALITY_TIERS`, profiler scopes, and EffectPrefetch registration.
- **WebGL2:** keep the existing SSR/SSIL/GI Volumes path as the fallback, gated on `capabilities.hasCompute && hasStorageBuffers`, as foliage culling is gated today.

### Gaps
- I didn't trace `_applyPostProcessing` beyond the render-graph usage, so I can't rule out post passes (e.g. motion blur, DoF) that would also need to know about RT outputs.
- The forward path (`_renderForward`) has no SSIL/SSR/GI step. Whether RT should run there was not assessed.
- Measured costs on this machine for SSIL/SSR/GI (as baselines for an RT budget) come only from code comments: GI resolve 0.54 to 0.16 ms at half-res ([src/graphics/render/gi/giSettings.ts:5-7](src/graphics/render/gi/giSettings.ts)). Project memory gives SSIL ≈0.23 ms at 1080p and SSR ≈1.4-1.5× SSIL, but those are not code-verified.
