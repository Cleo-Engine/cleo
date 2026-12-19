# Cleo renderer audit: render targets, render-to-texture, GPU video textures, render layers and light layers

Scope and conventions. This audit covers the renderer and the core scene, camera and light code of the repo at `C:/Users/ariel/Desktop/cleo`, branch `development`, HEAD `98a94f41` (18 Dec 2026). I audited the working tree as it is, including the uncommitted edits to `src/graphics/renderer.ts`, `src/core/engine.ts` and `src/graphics/streaming/textureStreamer.ts`.
- The earlier audit (`research_notes/Render targets for Cleo/cleo_renderer_audit.md`, 3 Dec 2026, commit `922680cf`) quoted paths relative to the repo's old location, `d:/Users/ariel/Projects/VGameDev/Cleo/Engine`. `git log 922680cf..HEAD` counts 429 commits.
- Links are relative to this note's folder, so `../../src/...`.
- Each finding carries a marker:
  - **[unchanged]**: as the 922680cf audit described it, possibly at new line numbers.
  - **[changed]**: it differs, and the finding says how.
  - **[new]**: landed after 922680cf.
  - **[pre-existing]**: older than 922680cf, but the earlier audit did not mention it.
  - **[gone]**: no longer in the code.
- Anything under "Inferences" is my own reading of the code, not something the code states.

## 0. Re-verification ledger of the 922680cf audit

### Takeaway
Most of the 3 Dec audit still holds. The structural limits it named are all still in the code:
- one `FrameView`;
- size-coupled shared targets;
- a camera-identity temporal cut;
- WebGPU queue-write ordering;
- cascades fitted to the main camera;
- LOD written onto scene nodes;
- no MSAA or stencil;
- no culling mask.

What changed since 922680cf:
- The G-buffer gained a fourth, 8-bit target. The deferred lighting pass now uses 16 of the 16 WebGL2 texture units (it used 14).
- The split viewport moved to app-kit and gained a "main pane".
- Light probes now capture with their own sun and punctual shadows.
- `TextureFormat` gained 11 block-compressed formats, and a KTX2 streamer with a memory budget landed today.
- Four new draw families each carry their own culling: point clouds, Gaussian splats, volume scans and element edges.
- `visibility.ts`, `camera.ts`, `cameraNode.ts` and `sceneKinds.ts` have no commits since 922680cf.

### Cited Findings
**RHI and targets**
- `TextureFormat` **[changed]**: the nine formats are still there, plus 11 block-compressed ones (`bc1`…`bc7`, `etc2`, `eac`, `astc-4x4`). The comment reads "All UNORM: the shaders decode colour themselves (pow 2.2), so an sRGB block format would decode twice" — [src/graphics/rhi/types.ts:14-38](../../src/graphics/rhi/types.ts).
- **[unchanged]** There is still no MSAA, no resolve target and no stencil format. A grep of `src/graphics` for `sampleCount|multisample|resolveTarget|stencil8` finds only shader `u_sampleCount` uniforms and a WebGPU feature-name string. `depth32float` is still mapped but never allocated — [src/graphics/rhi/types.ts:89](../../src/graphics/rhi/types.ts), [src/graphics/rhi/webgl2/glEnums.ts:186](../../src/graphics/rhi/webgl2/glEnums.ts).
- `Texture` usage policy **[changed]**:
  - Colour targets are still `TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT | COPY_SRC`.
  - Load-only textures are still `TEXTURE_BINDING | COPY_DST`.
  - Block-compressed textures now take the load-only shape.

  — [src/graphics/texture.ts:211-233](../../src/graphics/texture.ts)
- `Framebuffer.create` **[unchanged, extended]**: it still deletes and re-creates every attachment as new `Texture` objects — [src/graphics/framebuffer.ts:43-70](../../src/graphics/framebuffer.ts). New since 922680cf:
  - `colorAttachmentOptions`, per-attachment config, used for the 8-bit G-buffer extras target — [src/graphics/framebuffer.ts:9-13](../../src/graphics/framebuffer.ts);
  - `renderTargetFor(colorCount)`, a target over a prefix of the attachments — [src/graphics/framebuffer.ts:97-103](../../src/graphics/framebuffer.ts).
- **[unchanged]** WebGPU `createRenderTarget` still builds a new wrapper on every call, sized from the view's mip level — [src/graphics/rhi/webgpu/webgpuDevice.ts:1660-1672](../../src/graphics/rhi/webgpu/webgpuDevice.ts). WebGL2 still dedupes targets by attachment key — [src/graphics/rhi/webgl2/webgl2Device.ts:189-195](../../src/graphics/rhi/webgl2/webgl2Device.ts).
- **[unchanged]** The stale WebGL2 doc comment still says "`CommandEncoder.copyTextureToTexture` throws" — [src/graphics/rhi/webgl2/webgl2Device.ts:53](../../src/graphics/rhi/webgl2/webgl2Device.ts).
- **[unchanged]** WebGL2 readback is still RGBA8 only (`gl.readPixels(..., gl.RGBA, gl.UNSIGNED_BYTE, out)`) — [src/graphics/rhi/webgl2/webgl2Device.ts:512-529](../../src/graphics/rhi/webgl2/webgl2Device.ts).
- **[unchanged]** Orientation conventions:
  - `originTopLeft` and `readbackRowsTopDown` — [src/graphics/rhi/device.ts:30-37](../../src/graphics/rhi/device.ts);
  - the screen quad's V is settled once per backend — [src/graphics/renderer.ts:988-994](../../src/graphics/renderer.ts);
  - WebGPU image uploads use `copyExternalImageToTexture(... flipY: this._config?.flipY ?? true)` — [src/graphics/rhi/webgpu/webgpuDevice.ts:446-452](../../src/graphics/rhi/webgpu/webgpuDevice.ts).

**Frame structure and shared state**
- `FrameView` **[changed]**: still one shared record. It adds:
  - `mainPane` — [src/graphics/render/frameView.ts:30-35](../../src/graphics/render/frameView.ts)
  - `nodeQuality` — [src/graphics/render/frameView.ts:63-67](../../src/graphics/render/frameView.ts)
  - `weather` — [src/graphics/render/frameView.ts:136-140](../../src/graphics/render/frameView.ts)
  - a renderer-lifetime `extrasTable` — [src/graphics/render/frameView.ts:141-145](../../src/graphics/render/frameView.ts)
  - `lit2D` and `ambient2D` — [src/graphics/render/frameView.ts:146-152](../../src/graphics/render/frameView.ts)
- `FrameTargets` **[changed]**:
  - The G-buffer is now four colour targets plus depth: three `rgba16f` and `gExtras` `rgba8` — [src/graphics/render/gBufferLayout.ts:8-18](../../src/graphics/render/gBufferLayout.ts), [src/graphics/render/gBufferLayout.ts:36-42](../../src/graphics/render/gBufferLayout.ts) (commit 6608edd8, 5 Dec).
  - `refraction` is now allocated through `refractionTarget(w,h)` and has a mip chain — [src/graphics/render/frameTargets.ts:18-31](../../src/graphics/render/frameTargets.ts).
  - The class comment still says "three float colour attachments plus depth" — [src/graphics/render/frameTargets.ts:32](../../src/graphics/render/frameTargets.ts). That is stale.
- `invalidateTemporalHistory` **[changed]**: it now also calls `_fluids.invalidateBatches()` — [src/graphics/renderer.ts:1841-1854](../../src/graphics/renderer.ts).
- **[unchanged]** `_detectTemporalCut` still keys on camera identity: `if (this._view.camera !== this._lastTemporalCamera)` — [src/graphics/renderer.ts:2396-2403](../../src/graphics/renderer.ts).
- **[unchanged]** `_resizeBuffers`:
  - It resizes the same list.
  - It calls `invalidateTemporalHistory()`.
  - It destroys both post pools.

  — [src/graphics/renderer.ts:2471-2506](../../src/graphics/renderer.ts)
- The light grid **[changed]**: a third grid, `giBakeLightGrid`, sits beside `bakeLightGrid`, for the same WebGPU `writeTexture` ordering reason — [src/graphics/render/lighting.ts:120-133](../../src/graphics/render/lighting.ts).
- **[unchanged]** Occlusion still applies only to the camera it was built for — [src/graphics/render/visibility.ts:254-258](../../src/graphics/render/visibility.ts). `visibility.ts` has no diff since 922680cf.

**Previews and captures**
- **[unchanged]** The preview path: gating, scheduling, the flush before each preview, the cascade refit and the 8-bit pane targets. See section 2.
- The split viewport UI **[changed]**: moved to app-kit — "the split viewport moves into app-kit for every Cleo app (Studio keeps its camera, storage and culling view through options)" (commit 8a38e381, 12 Dec). It is used by the Motion Creator too (7c931f93). Files: `applications/app-kit/src/viewportPanes/{ViewportPanes.tsx, paneCameras.ts, paneState.ts, paneView.ts, useViewportPanes.ts}` (directory listing).
- Probe relight **[changed]**:
  - Probe captures are now "lit as the view is" (commit 9783733e, 9 Dec).
  - They use the probe's own sun shadow and its own spot and point maps, plus optional occlusion and GI terms per face.

  — [src/graphics/render/probeBaker.ts:439-493](../../src/graphics/render/probeBaker.ts), [src/graphics/render/shadows.ts:2345-2397](../../src/graphics/render/shadows.ts)
- **[unchanged]** The GI capture swaps `_view.camera` and `capturing` and forces terrain `activeLod = 0`. It moved to [src/graphics/render/gi/giSystem.ts:1432-1443](../../src/graphics/render/gi/giSystem.ts).
- `capture.ts` **[unchanged]**: the diff since 922680cf touches only constructor parameters and comment wording (`git diff 922680cf HEAD -- src/graphics/render/capture.ts`). `screenshotOffscreen` still retargets and resizes all buffers twice per call — [src/graphics/render/capture.ts:95-118](../../src/graphics/render/capture.ts).

**Materials, camera, culling, cost**
- **[unchanged]** Texture ids are resolved at bind time through `TextureManager`:
  - [src/graphics/render/bindGroups.ts:318-320](../../src/graphics/render/bindGroups.ts)
  - [src/graphics/render/bindGroups.ts:409-411](../../src/graphics/render/bindGroups.ts)
  - [src/graphics/render/bindGroups.ts:425](../../src/graphics/render/bindGroups.ts)

  The group key is still texture identity plus `rhiTexture.generation` — [src/graphics/render/bindGroups.ts:279-287](../../src/graphics/render/bindGroups.ts).
- The WebGL2 deferred-lighting sampler budget **[changed]**: "all 16 of the 16". It moved from 14 to 15 with the extras target, and to 16 with the Translucent Shadow tint atlas — [tests/deferredLightingSamplers.test.ts:14-17](../../tests/deferredLightingSamplers.test.ts), [tests/deferredLightingSamplers.test.ts:46-55](../../tests/deferredLightingSamplers.test.ts).
- **[unchanged]** `Camera` is still perspective or ortho with a `lookAt` view only: no override, mask, target or priority — [src/core/camera.ts:16-138](../../src/core/camera.ts). `git log 922680cf..HEAD -- src/core/camera.ts src/core/scene/nodes/cameraNode.ts` is empty.
- **[unchanged]** There are still no planar reflections, portals or mirrors. A grep of `src` for `planarReflection|portal|mirrorCamera|renderToTexture|RenderTargetNode|sceneCapture` finds only nav-mesh "portal" edges in `src/ai/navMesh.ts:454-461`.
- **[unchanged]** There is still no dynamic resolution: a grep for `dynamicResolution|adaptiveScale|autoRenderScale|targetFrameMs` finds nothing.
- **[unchanged]** The scene kind mask is still full (section 3).

### Inferences
- Apart from the sampler budget and the G-buffer layout, the old audit's ranked risks are still accurate. Those two changes matter most for a per-pixel light mask (section 4).
- The new draw families (point clouds, splats, volume scans, element edges) add culling and per-view preparation sites that a layer mask must reach, and that a capture view must account for (section 3).

### Gaps
- I did not re-read `movieCapture.ts` beyond its header and the `present` hook ([src/graphics/render/movieCapture.ts:23](../../src/graphics/render/movieCapture.ts), [src/graphics/render/movieCapture.ts:98](../../src/graphics/render/movieCapture.ts), [src/graphics/renderer.ts:2966](../../src/graphics/renderer.ts)). Nor did I re-read the WebGPU mip generator's private-encoder submit. Both are listed as unchanged only by inference from the absence of related commits.

## 1. Render graph (src/graphics/renderGraph/)

### Takeaway
The render graph landed on 2 Sep 2026 and has had no commit since 922680cf.
- **What it is:** a linear-order validator plus a transient-aliasing allocator over `Framebuffer`s.
- **What uses it:** only the post chain, built fresh every frame.
- **What it supports:** `transient` (aliased), `persistent` (pooled by name) and `imported` resources, all three.
- **What the renderer actually uses:** transient resources only.
- **What it cannot do:** describe more than one frame size per compile. So it does not model multiple views. A preview gets a second, separate pool.

### Cited Findings
- Landed in commit `6dd8693b` (2026-09-02, "feat: implement render graph"). `git log 922680cf..HEAD -- src/graphics/renderGraph/` is empty **[unchanged]**.
- **`resources.ts`** — pure data:
  - `SizeClass` is `render | scaled (floored) | divided (ceiled) | fixed` — [src/graphics/renderGraph/resources.ts:19-27](../../src/graphics/renderGraph/resources.ts).
  - `ResourceLifetime`: "`transient` … is the only kind that aliases. `persistent` survives the frame and is NEVER aliased … `imported` is storage the graph did not allocate and does not size: the scene buffer, the swap chain, the offscreen thumbnail target" — [src/graphics/renderGraph/resources.ts:29-39](../../src/graphics/renderGraph/resources.ts).
  - Aliasing buckets are keyed `format|colorAttachments|depth|WxH`, so a slot is never shared across formats. The pipeline cache keys on attachment formats — [src/graphics/renderGraph/resources.ts:78-96](../../src/graphics/renderGraph/resources.ts).
- **`graph.ts`** — the scheduler:
  - `importResource(desc, physical)` exists — [src/graphics/renderGraph/graph.ts:84-89](../../src/graphics/renderGraph/graph.ts).
  - `compile(renderWidth, renderHeight)` takes ONE extent per graph — [src/graphics/renderGraph/graph.ts:113](../../src/graphics/renderGraph/graph.ts).
  - It validates "reads before any pass writes it" — [src/graphics/renderGraph/graph.ts:115-132](../../src/graphics/renderGraph/graph.ts).
  - It aliases transients only when one resource's last read is STRICTLY before another's first write — [src/graphics/renderGraph/graph.ts:148-160](../../src/graphics/renderGraph/graph.ts).
  - `execute` runs passes in order, with "No encoder flush between passes, deliberately" — [src/graphics/renderGraph/graph.ts:207-222](../../src/graphics/renderGraph/graph.ts).
  - A `persistent` resource resolves through `pool.persistent(name, desc)` and an `imported` one returns the caller's object — [src/graphics/renderGraph/graph.ts:243-257](../../src/graphics/renderGraph/graph.ts).
- **`pool.ts`** — `FramebufferPool`:
  - Transients are keyed by slot index and persistents by NAME — [src/graphics/renderGraph/pool.ts:19-38](../../src/graphics/renderGraph/pool.ts).
  - A shape change is a destroy plus a `new Framebuffer`, built with `mipMap: false` and an explicit format — [src/graphics/renderGraph/pool.ts:75-98](../../src/graphics/renderGraph/pool.ts).
  - `trim(slotCount)` frees slots the chain stopped asking for — [src/graphics/renderGraph/pool.ts:59-65](../../src/graphics/renderGraph/pool.ts).
- **`chain.ts`** — the post chain as data:
  - `DEFAULT_POST_CHAIN` is `depthOfField, godRays, bloom, lensFlare, chromatic, vignette, filmGrain` — [src/graphics/renderGraph/chain.ts:68-70](../../src/graphics/renderGraph/chain.ts).
  - `resolvePostChain(authored, screenMaterialCount)` repairs an authored chain — [src/graphics/renderGraph/chain.ts:97-124](../../src/graphics/renderGraph/chain.ts).
  - `CameraNode` stores the authored chain — [src/core/scene/nodes/cameraNode.ts:45](../../src/core/scene/nodes/cameraNode.ts), [src/core/scene/nodes/cameraNode.ts:174-177](../../src/core/scene/nodes/cameraNode.ts).
- **The only user:**
  - `Renderer._buildPostGraph` builds the graph every frame — [src/graphics/renderer.ts:2718-3014](../../src/graphics/renderer.ts).
  - `compose.a` and `compose.b` are declared `transient` `rgba16float` at `{kind:'render'}` — [src/graphics/renderer.ts:2724-2731](../../src/graphics/renderer.ts).
  - Further transients: `godRays.scratch` (half-res), `dof.coc` and `dof.bokeh`, `lensFlare.scratch` — [src/graphics/renderer.ts:2830-2833](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:2881-2882](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:2897-2900](../../src/graphics/renderer.ts).
  - Grep: no `importResource`, `lifetime: 'persistent'` or `lifetime: 'imported'` anywhere outside `renderGraph/`. The `RenderGraphBuilder` is instantiated only at [src/graphics/renderer.ts:2719](../../src/graphics/renderer.ts).
- **Passes not in the graph:** everything before post. Shadows, the G-buffer, SSIL, SSR, GI, deferred lighting and the forward overlay are hand-ordered calls in `_renderFrame` and `_renderDeferred` — [src/graphics/renderer.ts:1478-1522](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:1769-1825](../../src/graphics/renderer.ts).
- **Pools:**
  - The editing view uses `_postPool`, a preview `_previewPostPool`: "sharing the editing view's would reshape its slots every frame, and trimming it could destroy buffers that view's commands still use" — [src/graphics/renderer.ts:2690-2696](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:403](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:2093](../../src/graphics/renderer.ts).
  - Both pools are destroyed on every resize — [src/graphics/renderer.ts:2499-2503](../../src/graphics/renderer.ts).
- **In a preview:**
  - The reorderable middle and the screen materials are skipped: "the chain is the ACTIVE camera's" — [src/graphics/renderer.ts:2775-2781](../../src/graphics/renderer.ts).
  - FXAA is forced on — [src/graphics/renderer.ts:2934-2943](../../src/graphics/renderer.ts).
  - `present` resolves into `_previewTarget` — [src/graphics/renderer.ts:2960-2979](../../src/graphics/renderer.ts).
- **Profiler scope:** each node opens its own scope through `_passes.beginPass(scope)` — [src/graphics/renderer.ts:2681-2693](../../src/graphics/renderer.ts).
- **Tests:** `tests/renderGraphAliasing.test.ts` and `tests/renderGraphSchedule.test.ts` exist (tests listing).

### Inferences
- **Imported persistent targets:** supported by the API but unused. A render-target asset's output could be imported into a capture view's post graph as the `present` destination (`importResource` with lifetime `imported`). The graph would then only order it.
- **Persistent histories:** a per-view temporal history could use `persistent` names (for example `capture:<id>:taa`). But the pool resolves by name with no view dimension, so names would have to carry the view id.
- **Multiple views per frame:** the graph is one extent per compile, so one graph per view. The working pattern is the existing one: a separate `FramebufferPool` per view or size tier, as `_previewPostPool` already does. A shared pool across views of different sizes would thrash on reshape (`_resolve` destroys on any key change).
- **Scope of the graph:** it is not a frame-wide graph. Turning it into one that schedules the scene passes too, for example to alias G-buffer-sized transients across capture views, would be a large refactor of hand-ordered code. It is not a prerequisite for render targets.

### Gaps
- I did not read `tests/renderGraphAliasing.test.ts` or `tests/renderGraphSchedule.test.ts`, so I cannot say which invariants they lock in beyond what `graph.ts` states.

## 2. Second views and captures: preview path, captures, sizing, encoders, temporal cut, shadows, LOD, pipeline cache

### Takeaway
The only full second view is still the split-viewport preview.
- **When it runs:** after the main view presents, in the same frame. It is flushed per view and non-temporal.
- **How it fits:** it runs at the main render size through the shared targets.
- **What it costs elsewhere:** it refits the one cascade set, and then forces a full cascade redraw.
- **What it inherits:** the main view's LOD, animation stride, foliage admission, spot/point shadow slots, point-cloud octree choice and splat sort order.

On size:
- About 21 framebuffers are resized eagerly with the render size, and roughly 20 more follow it lazily.
- `Framebuffer.create` still replaces `Texture` objects. Only `rhiTexture.setSize` keeps a stable `Texture` and bumps `generation`.

On encoders:
- WebGPU queue writes still land ahead of encoded draws.
- `flushFrameEncoder(true)` is now called in eight places, among them GI and sky bakes.

### Cited Findings
**The preview path** (all **[unchanged]** unless marked)
- `render()`:
  1. creates ONE frame encoder;
  2. runs the 2D or 3D frame;
  3. flushes in `finally`.

  — [src/graphics/renderer.ts:1016-1093](../../src/graphics/renderer.ts) (encoder at :1044, flush at :1091)
- One `render(scene)` per engine tick — [src/core/engine.ts:478-506](../../src/core/engine.ts). The uncommitted edit adds `pumpTextures()` when there is no scene — [src/core/engine.ts:503-506](../../src/core/engine.ts).
- `_renderPreviews` runs after `capturePrevTransforms` and before `frameIndex++` — [src/graphics/renderer.ts:1536-1557](../../src/graphics/renderer.ts). Gating: `if (!this._panesLive || !layout || this._thumbnailMode || this._movie.active || this._view.capturing) return;` — [src/graphics/renderer.ts:2134-2136](../../src/graphics/renderer.ts).
- Scheduling: realtime panes redraw every frame; of the others, at most ONE per frame, the longest-waiting; `PANE_TRICKLE_MS = 1000` — [src/graphics/renderer.ts:2151-2177](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:2089](../../src/graphics/renderer.ts).
- Before each preview: `flushFrameEncoder(true)`, because "`writeBuffer`/`writeTexture` land on the queue when called, ahead of every draw still in the encoder" — [src/graphics/renderer.ts:2182-2189](../../src/graphics/renderer.ts). After any preview: `this._shadows.requestFullUpdate()` — [src/graphics/renderer.ts:2193-2195](../../src/graphics/renderer.ts).
- `_withPreviewState`:
  - saves the matrices;
  - sets `preview`, `mainPane` (new), `previewCulling`, `camera`, `hasPrevViewProj = false`, `taaJitterActive = false` and `_previewTarget`;
  - restores all of them, and does NOT touch `preExposure`.

  — [src/graphics/renderer.ts:2219-2252](../../src/graphics/renderer.ts)
- `_renderPreviewView` runs:
  1. `camera.resize(this._renderWidth, this._renderHeight)` (the MAIN size)
  2. matrices and frustum
  3. camera hole
  4. `foliage.preparePreview`
  5. the cascade refit with `shadowLight` from the main frame
  6. `buildLightGrid`
  7. decals
  8. `_renderDeferred` or `_renderForward`
  9. `_applyPostProcessing`

  It does not run `renderSpotShadows`, `renderPointShadows`, `pointClouds.prepare`, `splats.prepare` or `volumeScans.prepare` — [src/graphics/renderer.ts:2255-2293](../../src/graphics/renderer.ts).
- Pane targets are `new Framebuffer({ colorTextureOptions: { mipMap: false }, depth: false })`, which is 8-bit and depthless. They are re-created on a size change — [src/graphics/renderer.ts:2108-2120](../../src/graphics/renderer.ts). `_blitPanes` copies them onto the canvas every frame — [src/graphics/renderer.ts:2300-2317](../../src/graphics/renderer.ts).
- `FrameView.preview` doc: "A preview reads no temporal history and writes none, meters nothing and measures nothing" — [src/graphics/render/frameView.ts:23-29](../../src/graphics/render/frameView.ts).
- `mainPane` **[new]**: "Only what belongs to one framing reads it (the reference backdrop)" — [src/graphics/render/frameView.ts:30-35](../../src/graphics/render/frameView.ts). Commit 8a38e381.
- `viewLayout.ts` **[changed]**:
  - `ViewPane.main` and `mainPaneOf()` are new.
  - `PaneCulling` is `{frustum, occlusion, foliage, lights}`.

  — [src/graphics/render/viewLayout.ts:23-32](../../src/graphics/render/viewLayout.ts), [src/graphics/render/viewLayout.ts:46-52](../../src/graphics/render/viewLayout.ts)

  The source-scan gate locks the preview ordering and its non-temporal contract — [tests/viewLayout.test.ts:73-121](../../tests/viewLayout.test.ts).

**Render size and the framebuffers that follow it**
- `_renderWidth/_renderHeight` returns, in priority order: `capture.presentTarget` size, movie size, pane 0's size × `renderScale`, canvas × `renderScale` **[unchanged]** — [src/graphics/renderer.ts:2000-2015](../../src/graphics/renderer.ts).
- Eagerly resized by `_resizeBuffers` — [src/graphics/renderer.ts:2474-2493](../../src/graphics/renderer.ts):
  - `scene`, `sceneDepth`
  - `gBuffer` (4 colour + depth)
  - `ssaoFBO`, `ssaoBlurFBO`
  - 6 bloom mips (`BLOOM_MIP_COUNT = 6`, [src/graphics/render/postEffects.ts:197](../../src/graphics/render/postEffects.ts))
  - `outlineMaskFBO`, `overlay`
  - four decal FBOs, when allocated
  - `refraction`
  - `velocity` and the two velocity tile FBOs

  That makes 15 named framebuffers plus 6 mips = 21.
- Lazily sized to the render size through `sizedTarget` or an own idiom (`sizedTarget` at [src/graphics/render/featureSubsystems.ts:23-27](../../src/graphics/render/featureSubsystems.ts)):
  - element edges — [src/graphics/render/elementEdges.ts:92-94](../../src/graphics/render/elementEdges.ts) **[new]**
  - volume-scan exact layer — [src/graphics/render/volumeScans.ts:182-184](../../src/graphics/render/volumeScans.ts) **[new]**
  - subsurface split/temp — [src/graphics/render/subsurface.ts:119-122](../../src/graphics/render/subsurface.ts) **[new]**
  - transparent-fog atlas — [src/graphics/render/transparentFog.ts:137-142](../../src/graphics/render/transparentFog.ts) **[new]**
  - local exposure levels — [src/graphics/render/localExposure.ts:94-99](../../src/graphics/render/localExposure.ts)
  - scene radiance copy — [src/graphics/render/sceneRadiance.ts:84-89](../../src/graphics/render/sceneRadiance.ts)
  - SSR trace/resolve plus `TemporalHistory` — [src/graphics/render/ssr.ts:100-105](../../src/graphics/render/ssr.ts)
  - fluid batch histories — [src/graphics/render/fluids.ts:245-249](../../src/graphics/render/fluids.ts)
  - debug overdraw — [src/graphics/render/debugViews.ts:89-93](../../src/graphics/render/debugViews.ts)
  - TAA, clouds, volumetric fog, SSIL histories
  - the post and preview pools

  Of all the files with `new Framebuffer|new TemporalHistory|sizedTarget(`, 77 call sites are under `src/graphics` (grep count).
- `TemporalHistory.ensure` still reallocates and drops `valid` on any size change — [src/graphics/render/temporalHistory.ts:31-40](../../src/graphics/render/temporalHistory.ts). A `destroy()` was added **[new]** (diff since 922680cf).
- `Framebuffer.create` replaces `Texture` objects **[unchanged]** — [src/graphics/framebuffer.ts:43-70](../../src/graphics/framebuffer.ts).
- Two backend asymmetries in resizing:
  - WebGPU `setSize` replaces the `GPUTexture` but keeps the wrapper and bumps `generation` — [src/graphics/rhi/webgpu/webgpuDevice.ts:416-444](../../src/graphics/rhi/webgpu/webgpuDevice.ts).
  - WebGL2 `generation` is a constant 0 and `setSize` only records dimensions — [src/graphics/rhi/webgl2/webgl2Device.ts:853-861](../../src/graphics/rhi/webgl2/webgl2Device.ts).

**Captures**
- **Thumbnail and offscreen** **[unchanged]**: an 8-bit square `_offscreenFBO`; `presentTarget`; `resizeBuffers(size,size)`; `render`; then resize back — [src/graphics/render/capture.ts:95-118](../../src/graphics/render/capture.ts). The thumbnail branch skips the post chain: `copySceneDepth()` then `presentThumbnail()` — [src/graphics/renderer.ts:2661-2678](../../src/graphics/renderer.ts).
- **Probe bake** **[unchanged core, changed relight]**:
  - `_withCaptureState` swaps the camera to `sky.captureCamera` (fov 90, square), sets `capturing`, `preExposure = drawPreExposure = 1` and `cubeFace = true`, and restores the viewport — [src/graphics/render/probeBaker.ts:361-386](../../src/graphics/render/probeBaker.ts).
  - `_aimFace` — [src/graphics/render/probeBaker.ts:389-399](../../src/graphics/render/probeBaker.ts).
  - G-buffer faces are time-sliced through `captureInto` with a per-face frustum `inView` and the `inCapture` include predicate — [src/graphics/render/probeBaker.ts:405-432](../../src/graphics/render/probeBaker.ts).
  - `inCapture` = visible, not `shadowOnly`, not editor-only, not `__editor__`/`__debug__`, not a spawn-warmup copy, not transparent, and `probeable !== false` — [src/graphics/render/probeBaker.ts:576-586](../../src/graphics/render/probeBaker.ts).
  - The relight uses the bake light grid and the probe's own shadows — [src/graphics/render/probeBaker.ts:439-493](../../src/graphics/render/probeBaker.ts).
- **`captureInto`** **[unchanged contract]**:
  - `include(node)` and `inView(node)` callbacks;
  - viewmodels always excluded;
  - private per-face instance buffers.

  — [src/graphics/render/geometryPass.ts:273-307](../../src/graphics/render/geometryPass.ts), [src/graphics/render/geometryPass.ts:331-332](../../src/graphics/render/geometryPass.ts)
- **Movie** **[unchanged]**: `_renderWidth` returns the movie size — [src/graphics/renderer.ts:2006](../../src/graphics/renderer.ts). `present` folds the frame into the movie's running mean — [src/graphics/renderer.ts:2966](../../src/graphics/renderer.ts), [src/graphics/render/movieCapture.ts:23](../../src/graphics/render/movieCapture.ts).

**Encoder ordering**
- `flushFrameEncoder(reopen)` finishes, and on WebGPU submits, the frame encoder, then opens a new one — [src/graphics/render/passEncoder.ts:235-241](../../src/graphics/render/passEncoder.ts). `generateMipsAfterRender` records into the frame encoder — [src/graphics/render/passEncoder.ts:250-252](../../src/graphics/render/passEncoder.ts).
- Callers **[changed]**: the frame end ([src/graphics/renderer.ts:1091](../../src/graphics/renderer.ts)), each preview ([src/graphics/renderer.ts:2187](../../src/graphics/renderer.ts)), plus six new bake call sites:
  - GI: [src/graphics/render/gi/giSystem.ts:859](../../src/graphics/render/gi/giSystem.ts), [:1029](../../src/graphics/render/gi/giSystem.ts), [:1276](../../src/graphics/render/gi/giSystem.ts), [:1827](../../src/graphics/render/gi/giSystem.ts)
  - sky: [src/graphics/render/sky.ts:479](../../src/graphics/render/sky.ts), [:548](../../src/graphics/render/sky.ts)
- Foliage's GPU culler states the same rule: "`writeBuffer` … once per bucket per frame, so `FoliageGpuCuller.cull` must run at most once per layer per frame (the renderer keeps captures and second views on the CPU path)" — [src/graphics/foliageGpuCulling.ts:28-32](../../src/graphics/foliageGpuCulling.ts).
- The light grid uploads with `device.writeTexture` — [src/graphics/lightGrid.ts:190-212](../../src/graphics/lightGrid.ts).

**Shadows, LOD and animation follow the main view** (all **[unchanged]**)
- Cascades render once per frame for `shadowLight` — [src/graphics/renderer.ts:1478-1485](../../src/graphics/renderer.ts). A preview refits them — [src/graphics/renderer.ts:2280-2284](../../src/graphics/renderer.ts).
- The caster list is memoised per `frameIndex`: `if (this._castersFrame === this._view.frameIndex && this._castersScene === scene) return;` — [src/graphics/render/shadows.ts:1063-1066](../../src/graphics/render/shadows.ts).
- Spot and point shadow slots are chosen only in the main frame, by the main frustum and nearness to the main camera — [src/graphics/render/shadows.ts:1583-1618](../../src/graphics/render/shadows.ts), [src/graphics/render/shadows.ts:1739-1772](../../src/graphics/render/shadows.ts).
- `stampAnimationView` writes `node.cameraVisible` and `cameraDistance` from the main frustum, main frame only, skipped in thumbnails — [src/graphics/render/visibility.ts:162-173](../../src/graphics/render/visibility.ts), [src/graphics/renderer.ts:1347](../../src/graphics/renderer.ts).
- Terrain and model LOD are keyed on `_view.lodEye`, main frame only — [src/graphics/render/visibility.ts:669-696](../../src/graphics/render/visibility.ts), [src/graphics/renderer.ts:1367-1373](../../src/graphics/renderer.ts).
- `FrameView.lodEye` doc: "Set by the frame for the editing view only, so a preview pane inherits the editing view's detail choices" — [src/graphics/render/frameView.ts:41-46](../../src/graphics/render/frameView.ts).
- Point clouds and splats choose this view's octree nodes and sort order in `prepare`, main frame only — [src/graphics/renderer.ts:1469-1475](../../src/graphics/renderer.ts), [src/graphics/render/splats.ts:165-223](../../src/graphics/render/splats.ts) **[new]**.

**Pipeline cache and shader sweep**
- The key is `program|cullMode|targets|topology|vertex|builtFor[|cw]…|formats|blend|depth…` — [src/graphics/render/pipelineCache.ts:732-746](../../src/graphics/render/pipelineCache.ts). The `|cw` winding flip is set only for `cubeFace && originTopLeft` (WebGPU cube faces) **[unchanged]** — [src/graphics/render/pipelineCache.ts:250](../../src/graphics/render/pipelineCache.ts), [src/graphics/render/pipelineCache.ts:427-428](../../src/graphics/render/pipelineCache.ts).
- On-screen frames defer pipeline misses; kept frames (offscreen capture, movie, thumbnail) build what they draw — [src/graphics/renderer.ts:1035-1038](../../src/graphics/renderer.ts).
- The shader sweep (`prepareShaders`) draws the scene through `render()` with culling off. It is never a kept frame — [src/graphics/renderer.ts:1017-1024](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:1071-1078](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:1098-1119](../../src/graphics/renderer.ts).

### Inferences
- The preview path is still the template for a capture view. Three changes since 922680cf make the template slightly richer:
  - `mainPane` shows how to gate per-framing features;
  - a capture camera must resize to the TARGET aspect, but `_renderPreviewView` resizes to `_renderWidth` ([src/graphics/renderer.ts:2257](../../src/graphics/renderer.ts));
  - probes now show how to give a non-main view its own sun shadow (`renderProbeShadows`).
- A capture view at its own resolution needs its own set of those ~40 render-size-following framebuffers (a size tier). Otherwise the shared ones reallocate every view.
  - A stable output for materials should be a `Texture` that is resized through `setSize`, never a `Framebuffer.create` output.
  - On WebGPU `setSize` bumps `generation`, so bind groups refresh.
  - On WebGL2 the handle is stable anyway.
- What a capture inherits from the main view:
  - **Spot and point shadows**: capture views share the main view's slots. A lamp only the capture sees, outside the main frustum, gets no slot and renders unshadowed.
  - **Splats**: they use the main view's back-to-front order, which is wrong for a camera looking from elsewhere.
  - **Point clouds**: they use the main view's octree level of detail.
- Any capture view that refits cascades makes the next main frame redraw every cascade, which loses staggering. Several capture views per frame multiply that.
- Pipeline keys include attachment formats. So a capture whose output format differs from the frame's (an `rgba8unorm` feed target at the present stage) compiles new present-stage pipelines. Under `deferMisses` such a pass is skipped until built. The sweep never draws capture views, so their pipelines would not be warmed by `prepareShaders`.

### Gaps
- No measured cost of a preview or capture view exists in the repo, and I measured none.
- I did not check whether app-kit's `useViewportPanes` exposes the pane cameras to scripts or only to Studio and the Motion Creator. That belongs to the other researcher.

## 3. Render layers: every culling and visibility site a layer mask must reach

### Takeaway
There is no render-layer or culling-mask system anywhere: no field on `Node`, `Camera` or `CameraNode`.
- **The one choke point:** `Visibility.outsideFrustum` is it for models drawn by the geometry, forward and velocity passes. It is unchanged since 922680cf.
- **Draw families that cull on their own paths:** at least 14. Among them are four that are new since 922680cf: point clouds, splats, volume scans and element edges.
- **Shadow casters ignore the camera entirely.** A caster on a hidden layer would still cast unless the caster gather is filtered.
- **The scene's kind mask is still full:** 31 bits (1…2^30).
- **CameraNode's only "layers"** are physics collision layers, used for the see-through hole.

### Cited Findings
**The choke point and its callers** **[unchanged]**
- `outsideFrustum(node)`, in order:
  1. skips viewmodels;
  2. tests the frustum sphere;
  3. checks preview-culling;
  4. checks occlusion volumes;
  5. checks occlusion.

  — [src/graphics/render/visibility.ts:175-201](../../src/graphics/render/visibility.ts). The counting variant `culled()` is at [src/graphics/render/visibility.ts:417](../../src/graphics/render/visibility.ts).
- Callers:
  - geometry pass — [src/graphics/render/geometryPass.ts:192](../../src/graphics/render/geometryPass.ts)
  - deferred forward overlay transparent and forward-opaque queues — [src/graphics/render/forwardPass.ts:209](../../src/graphics/render/forwardPass.ts), [src/graphics/render/forwardPass.ts:217](../../src/graphics/render/forwardPass.ts)
  - forward pipeline — [src/graphics/render/forwardPass.ts:438](../../src/graphics/render/forwardPass.ts)
  - velocity — [src/graphics/render/temporal.ts:534](../../src/graphics/render/temporal.ts)
  - decal receivers and decals — [src/graphics/render/decals.ts:192](../../src/graphics/render/decals.ts), [src/graphics/render/decals.ts:250](../../src/graphics/render/decals.ts)
- Selected nodes bypass the frustum test in forward — [src/graphics/render/forwardPass.ts:202-205](../../src/graphics/render/forwardPass.ts).
- Before culling, each model loop drops `!visible || shadowOnly` and editor-only nodes — [src/graphics/render/geometryPass.ts:103-113](../../src/graphics/render/geometryPass.ts), [src/graphics/render/forwardPass.ts:190-201](../../src/graphics/render/forwardPass.ts), [src/graphics/render/forwardPass.ts:425-434](../../src/graphics/render/forwardPass.ts).
- Landscape chunks are `ModelNode`s in `scene.models` (`isTerrainChunk`), so they pass through the same sites ([src/graphics/render/shadows.ts:1079-1081](../../src/graphics/render/shadows.ts); `Scene.modelsExceptTerrain` at [src/core/scene/scene.ts:292-293](../../src/core/scene/scene.ts)).
- `captureInto`'s `include` callback is the capture-side equivalent — [src/graphics/render/geometryPass.ts:273-284](../../src/graphics/render/geometryPass.ts).

**Draw families with their own frustum or visibility test** (none consults `outsideFrustum`)
- **Decals:** `previewDrops` and their own sphere test — [src/graphics/render/decals.ts:119-121](../../src/graphics/render/decals.ts).
- **Particles:** frustum AABB, `previewDropsBox`, `volumeCulled`, `previewVolumeDrops` — [src/graphics/render/particlePasses.ts:234](../../src/graphics/render/particlePasses.ts), [src/graphics/render/particlePasses.ts:257](../../src/graphics/render/particlePasses.ts).
- **Foliage** (CPU cells, the GPU-culled path, impostors, captures):
  - impostor groups — [src/graphics/render/foliage.ts:218](../../src/graphics/render/foliage.ts)
  - cell admission — [src/graphics/render/foliage.ts:413](../../src/graphics/render/foliage.ts)
  - preview buckets — [src/graphics/render/foliage.ts:563](../../src/graphics/render/foliage.ts)
  - GPU culler fed `visibility.frustum.planes` — [src/graphics/render/foliage.ts:606](../../src/graphics/render/foliage.ts)
  - GI capture — [src/graphics/render/foliage.ts:1212](../../src/graphics/render/foliage.ts)
  - per-instance GPU culling — [src/graphics/foliageGpuCulling.ts:1-14](../../src/graphics/foliageGpuCulling.ts)
- **Instanced models** (`InstancedModelNode`): drawn as a foliage layer — [src/graphics/render/foliageLayers.ts:20](../../src/graphics/render/foliageLayers.ts), [src/core/scene/nodes/instancedModelNode.ts:65-80](../../src/core/scene/nodes/instancedModelNode.ts). They therefore inherit foliage's culling, not `outsideFrustum`.
- **3D sprites:** only `visible`, editor-only and `volumeCulled` are checked; there is no frustum call at the collection site — [src/graphics/render/sprites2d.ts:253-254](../../src/graphics/render/sprites2d.ts). Tilemap chunks are tested against the frustum — [src/graphics/render/sprites2d.ts:1116-1120](../../src/graphics/render/sprites2d.ts).
- **UI composite sprites** **[new]**: `UICompositeSprite`, a `SpriteNode` named `__editor__uiComposite`, marked editor-owned, whose quad is the panel's screen rectangle. `quadMatrixInto(out, _camera)` ignores the camera — [src/core/scene/nodes/ui/uiComposite.ts:16-29](../../src/core/scene/nodes/ui/uiComposite.ts). Commit 23ed1fc9, 7 Dec.
- **Water:** tiles are tested with a frustum AABB plus the draw distance — [src/graphics/render/water.ts:811-816](../../src/graphics/render/water.ts).
- **Gaussian splats** **[new]**: [src/graphics/render/splats.ts:149-160](../../src/graphics/render/splats.ts), [src/graphics/render/splats.ts:183](../../src/graphics/render/splats.ts).
- **Point clouds** **[new]**: octree `inView` — [src/graphics/render/pointClouds.ts:142-147](../../src/graphics/render/pointClouds.ts).
- **Volume scans** **[new]**: [src/graphics/render/volumeScans.ts:129-135](../../src/graphics/render/volumeScans.ts).
- **Element edges** **[new]**: `markedNodes(scene)` — [src/graphics/render/elementEdges.ts:90-94](../../src/graphics/render/elementEdges.ts).
- **Fluid volumes:** [src/graphics/render/fluids.ts:281-286](../../src/graphics/render/fluids.ts).
- **Volumetric fog volumes:** [src/graphics/render/volumetricFog.ts:213-217](../../src/graphics/render/volumetricFog.ts).
- **Light probes**, keyed by camera: "a second view in the same frame (a camera preview) has its own frustum" — [src/graphics/render/lighting.ts:319-327](../../src/graphics/render/lighting.ts).
- **The light grid:** per-light `volumeCulled` and `lightOccluded` — [src/graphics/render/lighting.ts:756](../../src/graphics/render/lighting.ts), [src/graphics/render/lighting.ts:770](../../src/graphics/render/lighting.ts), [src/graphics/render/lighting.ts:778](../../src/graphics/render/lighting.ts) (section 4).
- **Editor overlays:** their own frustum tests — [src/graphics/render/editorOverlays.ts:783](../../src/graphics/render/editorOverlays.ts), [:805](../../src/graphics/render/editorOverlays.ts), [:868](../../src/graphics/render/editorOverlays.ts), [:880](../../src/graphics/render/editorOverlays.ts).

**Shadow casters**
- `_ensureShadowCasters` admits every model that is:
  - `visible && initialized && !editorOnly && !viewmodel`;
  - not `volumeShadowCulled`;
  - `effectiveFade >= 0.5`;
  - carrying at least one casting submesh.

  It never consults the camera's frustum or any per-view predicate — [src/graphics/render/shadows.ts:1079-1111](../../src/graphics/render/shadows.ts).
- The result is memoised for the frame — [src/graphics/render/shadows.ts:1063-1066](../../src/graphics/render/shadows.ts).
- `shadowOnly` nodes cast and are seen by no camera — [src/core/scene/nodes/node.ts:1749](../../src/core/scene/nodes/node.ts), [src/graphics/render/geometryPass.ts:104-105](../../src/graphics/render/geometryPass.ts).

**Scene kinds and node indexing** (all **[unchanged]**)
- `K` defines 31 kinds, from `LIGHT: 1` to `UI_ROOT: 1073741824` (2^30) — [src/core/scene/sceneKinds.ts:4-10](../../src/core/scene/sceneKinds.ts). `kindsOf` ORs in the bits of matching constructors — [src/core/scene/scene.ts:267-275](../../src/core/scene/scene.ts).
- The comments: "found by node type (not by the `kindsOf` mask, whose 31 bits are all taken)" and "Reverb zones, kept by `nodeType` (the kind mask is full)" — [src/core/scene/scene.ts:318-320](../../src/core/scene/scene.ts).
- The `nodeType` ladder for kind-less nodes covers:
  - `sequence`, `reverbZone`, `music`, `dialogue`
  - `room2D`, `lightOccluder2D`, `characterBody2D`, `body2D`, 2D triggers
  - `instancedModel`, `pointCloud`, `splats`, `volumeScan`

  — [src/core/scene/scene.ts:1507-1523](../../src/core/scene/scene.ts)

**Camera "layers" today** (all **[unchanged]**)
- `CameraNode` holds `_camera`, `_active` (default true), `_screenMaterials`, `_postChain`, `_focusTargetId`, and `seeThrough: { active, layers, pivot, radius, strength }`. Here `layers` means "The collision layers seen through". It is runtime state, never serialized — [src/core/scene/nodes/cameraNode.ts:11-22](../../src/core/scene/nodes/cameraNode.ts), [src/core/scene/nodes/cameraNode.ts:28-69](../../src/core/scene/nodes/cameraNode.ts).
- Only the `camera` block, `active`, `screenMaterials`, `postChain` and `focusTargetId` are serialised — [src/core/scene/nodes/cameraNode.ts:108-132](../../src/core/scene/nodes/cameraNode.ts).
- `cameraLayersLegacy.ts` migrates the old `cameraCollision`, `cameraDither` and `collisionMode` channels onto collision layers — [src/core/scene/nodes/cameraLayersLegacy.ts:1-16](../../src/core/scene/nodes/cameraLayersLegacy.ts).
- Collision layers:
  - `LAYER_COUNT = 16`, because "Jolt and Rapier pack a body's layer and mask into 16 bits each" — [src/physics/collisionLayers.ts:5-11](../../src/physics/collisionLayers.ts).
  - Built-ins are `DEFAULT`, `RAGDOLL`, `SEE_THROUGH`, `NO_CAMERA` — [src/physics/collisionLayers.ts:20-29](../../src/physics/collisionLayers.ts).
  - Project names come from "Project Settings > Collision Layers" — [src/physics/collisionLayers.ts:6](../../src/physics/collisionLayers.ts).
- `Camera` has no mask — [src/core/camera.ts:16-51](../../src/core/camera.ts).
- `activeCamera` is the pinned camera, else the first active camera in breadth-first order — [src/core/scene/scene.ts:1880-1891](../../src/core/scene/scene.ts).
- Per-node render switches that exist today:
  - `visible` — [src/core/scene/nodes/node.ts:2916](../../src/core/scene/nodes/node.ts)
  - `viewmodel` — [src/core/scene/nodes/node.ts:1735](../../src/core/scene/nodes/node.ts)
  - `shadowOnly` — [src/core/scene/nodes/node.ts:1749](../../src/core/scene/nodes/node.ts)
  - `drawDistance` — [src/core/scene/nodes/node.ts:1869](../../src/core/scene/nodes/node.ts)
  - editor-only (`isEditorOnlyNode`)
  - the material's `probeable` — [src/graphics/render/probeBaker.ts:585](../../src/graphics/render/probeBaker.ts)

### Inferences
- **The minimal render-layer design:**
  - a `renderLayers` bitmask on `Node`, inherited down the tree like `visible`, separate from the 16 collision layers;
  - a `cullingMask` on `CameraNode` and `Camera`;
  - a `FrameView.layerMask` set per view.
  - Testing it inside `outsideFrustum`, and in the `include` that `captureInto` callers pass, covers models, terrain chunks, decals' receivers and velocity in one place.
  - Each of the ~14 independent families above also needs one test at its collection site: decals, particles, foliage and instanced models, sprites and tilemaps, UI composites, water, splats, point clouds, volume scans, element edges, fluids, fog volumes, editor overlays.
- **Foliage and instanced models are the awkward case.** Their culling is per cell or per instance, often on the GPU, and the layer would naturally be per layer or per `InstancedModelNode`. That is one test per layer at bucket time, not per instance.
- **Shadows follow from caster gathering.** A mask on cameras alone leaves hidden-layer casters casting into every view's shadow maps, because casters are gathered without any camera predicate. To make "not on my layer" mean "does not shadow me" too, the gather would need a per-view mask, and the per-frame memo (`_castersFrame`) would have to key on the mask or be reset. Without that, a capture camera using different layers inherits the main frame's casters.
- **The kind mask should not grow.** It is full, so a new capture or render-target node kind belongs in the `nodeType` ladder, as `instancedModel`, `pointCloud` and others already are.
- **UI composites need a per-view fix.** Their quads are the main view's screen rectangle, so a capture view would draw them in the wrong place. They are also named `__editor__…` and editor-owned. Either they are excluded from every non-main view, or a per-view quad solve is needed.

### Gaps
- I did not trace whether `node.visible` (`branchVisible && !_editorHidden`) can cheaply carry a per-view override, or whether a layer test must sit beside it at each site.
- I did not read `particlePasses.ts` beyond its cull lines, so per-view particle LOD measurement under a mask is unverified.

## 4. Lights: collection and upload, the single sun, shadows, baked lighting, the deferred loop, G-buffer room, forward paths

### Takeaway
Punctual lights (point, spot, area) are packed into one clustered light-data texture, and that texture is REBUILT PER VIEW: the main frame and each preview call `buildLightGrid`.
- **Per-camera filtering of punctual lights needs no shader change.** The packer already has a per-view "off" predicate that zeroes a light's intensity and reach.
- **Directional lights are different.** Exactly one travels, as the `u_dirLight` uniform, and the uploader loops over every directional, so the LAST one in traversal order wins.
- **Everything else that means "the sun" takes the FIRST directional light**: the shadow caster (first with `castShadows`), the key light and moon, sky, clouds, water, fluids, god rays and 2D.
- **Spot and point shadows** come from atlases of 4 each, picked once per frame by the main camera.
- **Probes and GI Volumes** bake every light whose `bake` flag is on, and every view samples them.
- **No room in the deferred pass:**
  - it binds 16 of 16 WebGL2 texture units;
  - the G-buffer has no free channel;
  - the extras slot byte is fully used (7-bit slot plus a baked-light bit).

  A per-object light mask (lighting channels) is therefore much harder than a per-camera light mask.

### Cited Findings
**Collection and upload**
- `MAX_LIGHTS = 1024`, defined twice: [src/graphics/lighting.ts:83](../../src/graphics/lighting.ts), [src/graphics/lightGrid.ts:32](../../src/graphics/lightGrid.ts).
- Cluster grid `16×9×24`, with at most 64 lights per cluster — [src/graphics/clusters.ts:34](../../src/graphics/clusters.ts), [src/graphics/clusters.ts:44](../../src/graphics/clusters.ts).
- The light data texture is one `rgba32float` texture holding the cluster table, the index list and the records. A texture, because "WebGL2 has no storage buffers at all" — [src/graphics/lightData.ts:5-24](../../src/graphics/lightData.ts).
- The record is frozen at 4 texels: `position, invRangeSquared | color, intensity | direction, sourceRadius | coneScale, coneOffset, spotShadowLayer, pointShadowSlot`. It has no type field — [src/graphics/lightData.ts:186-240](../../src/graphics/lightData.ts).
- Area lights ride in the same records "without a field any shader that predates them reads", through negative markers (`areaMarker`) — [src/graphics/lightData.ts:57-60](../../src/graphics/lightData.ts), [src/graphics/lightData.ts:92](../../src/graphics/lightData.ts).
- **Per view:**
  - `buildLightGrid` runs in the main frame — [src/graphics/renderer.ts:1506-1510](../../src/graphics/renderer.ts) — in each preview — [src/graphics/renderer.ts:2285-2287](../../src/graphics/renderer.ts) — and in the 2D frame — [src/graphics/render/frame2d.ts:127-131](../../src/graphics/render/frame2d.ts).
  - It reads `this._view.camera`, sizes tiles by `this._targets.scene.width/height`, and uploads with `writeTexture` — [src/graphics/render/lighting.ts:723-810](../../src/graphics/render/lighting.ts), [src/graphics/lightGrid.ts:190-212](../../src/graphics/lightGrid.ts).
  - Its doc still says "Runs once per frame" — [src/graphics/render/lighting.ts:714](../../src/graphics/render/lighting.ts). The preview call makes that stale.
- **The per-view "off" hooks already in place:**
  - The grid build sets a light's reach to 0 when it is `volumeCulled` or `lightOccluded` — [src/graphics/render/lighting.ts:756-779](../../src/graphics/render/lighting.ts).
  - `packLightRecords` computes `const off = bakeOnly ? !node.bake : this._visibility.volumeCulled(node) || (dropsEditing && this.editingLightCull.has(node));` and writes intensity 0 for an off light. The record index stays fixed — [src/graphics/render/lighting.ts:859-907](../../src/graphics/render/lighting.ts), esp. [:869-876](../../src/graphics/render/lighting.ts).
- **Separate grids:**
  - `bakeLightGrid` and `giBakeLightGrid` are separate textures, because "on WebGPU both `writeTexture`s land before the frame's single submit".
  - `beginBakeLights(scene, grid)` packs with `bakeOnly = true` and swaps `activeLightGrid` until `endBakeLights()`.

  — [src/graphics/render/lighting.ts:120-157](../../src/graphics/render/lighting.ts)
- **The sun upload:**
  - `_setDeferredLighting` loops `for (const node of scene.lights) { if (node.type !== 'directional') continue; if (bakeOnly && !node.bake) continue; … this._uploadDirectional(node, grade); }`, and zeroes the slot when there is none — [src/graphics/render/lighting.ts:575-597](../../src/graphics/render/lighting.ts).
  - `_uploadDirectional` writes the single `u_dirLight.{color,intensity,angularRadius,direction}` — [src/graphics/render/lighting.ts:642-664](../../src/graphics/render/lighting.ts).
  - The forward programs get the same loop through `setDirectionalOnForward`: "the one light there can only be one of" — [src/graphics/render/lighting.ts:1015-1031](../../src/graphics/render/lighting.ts), called per light at [src/graphics/renderer.ts:1682](../../src/graphics/renderer.ts), [src/graphics/render/forwardPass.ts:229](../../src/graphics/render/forwardPass.ts), [src/graphics/render/frame2d.ts:131](../../src/graphics/render/frame2d.ts), [src/graphics/render/probeBaker.ts:511](../../src/graphics/render/probeBaker.ts).
- The shader has ONE `u_dirLight: DirectionalLight` in the `Lighting` block — [src/graphics/shaders/wgsl/deferredLighting.wgsl:125-192](../../src/graphics/shaders/wgsl/deferredLighting.wgsl) (`u_dirLight` at :149).
- `skyNight.ts`: "The engine has exactly one directional light. Rather than asking for a second one, the sun light …" — [src/graphics/skyNight.ts:4](../../src/graphics/skyNight.ts).

**Every reader of "the sun"** (each takes the FIRST directional in `scene.lights`, unless noted)
- **Shadow caster:** the first directional with `castShadows`. The code says: "The caster is the FIRST directional light flagged to cast, in traversal order" — [src/graphics/renderer.ts:1448-1456](../../src/graphics/renderer.ts).
- **Key light and moon** (when a SkyAtmosphere `useSceneSun` is set) — [src/graphics/render/lighting.ts:671-692](../../src/graphics/render/lighting.ts). `dirOf` swaps in the moon for the key node — [src/graphics/render/lighting.ts:695-697](../../src/graphics/render/lighting.ts).
- **`_sunElevation`** feeds the night ambient scale in `internalAmbient` — [src/graphics/render/lighting.ts:945-962](../../src/graphics/render/lighting.ts).
- **`frameLight`** (lit particles and sprites) — [src/graphics/render/lighting.ts:1039-1054](../../src/graphics/render/lighting.ts).
- **Sky:**
  - atmosphere sun direction — [src/graphics/render/sky.ts:565-572](../../src/graphics/render/sky.ts)
  - sky sun direction — [src/graphics/render/sky.ts:587-594](../../src/graphics/render/sky.ts)
  - sun illuminance — [src/graphics/render/sky.ts:676-680](../../src/graphics/render/sky.ts)
  - moon ratio — [src/graphics/render/sky.ts:694-700](../../src/graphics/render/sky.ts)
- **Volumetric clouds** — [src/graphics/render/clouds.ts:240-247](../../src/graphics/render/clouds.ts).
- **Cloud shadow** — [src/graphics/render/shadows.ts:715-722](../../src/graphics/render/shadows.ts).
- **God-ray colour** — [src/graphics/render/shadows.ts:865-872](../../src/graphics/render/shadows.ts). God rays and the sun penumbra use `this.shadowLight` — [src/graphics/render/shadows.ts:682-687](../../src/graphics/render/shadows.ts); "post passes (volumetric god rays) need the sun" — [src/graphics/renderer.ts:1456](../../src/graphics/renderer.ts).
- **Water sun** — [src/graphics/render/water.ts:920-931](../../src/graphics/render/water.ts).
- **Fluids** — [src/graphics/render/fluids.ts:299-309](../../src/graphics/render/fluids.ts).
- **Volume scans** — [src/graphics/render/volumeScans.ts:272-282](../../src/graphics/render/volumeScans.ts).
- **G-buffer `sunDirection`** (parallax self-shadowing) — [src/graphics/render/geometryPass.ts:164-170](../../src/graphics/render/geometryPass.ts).
- **2D occluders** — [src/graphics/render/occluders2D.ts:78-91](../../src/graphics/render/occluders2D.ts).
- **Probes relit when the sun moves** — [src/graphics/render/probeBaker.ts:174-177](../../src/graphics/render/probeBaker.ts).
- **GI** (first directional with `bake`) — [src/graphics/render/gi/giSystem.ts:1586-1591](../../src/graphics/render/gi/giSystem.ts).
- **Probe sun shadow** (first directional with `castShadows && bake`) — [src/graphics/render/shadows.ts:2351-2356](../../src/graphics/render/shadows.ts).

**Shadows of other lights** (all **[unchanged]**)
- `MAX_SPOT_SHADOWS = 4` and `MAX_POINT_SHADOWS = 4` (point cubes as `MAX_POINT_SHADOWS * 6` layers) — [src/graphics/render/shadows.ts:500](../../src/graphics/render/shadows.ts), [src/graphics/shadowMath.ts:354](../../src/graphics/shadowMath.ts), [src/graphics/renderer.ts:975-976](../../src/graphics/renderer.ts).
- Selection: casting lights whose cone sphere is in the MAIN frustum, nearest the main camera first, occluded ones last, truncated to 4; "past MAX_SPOT_SHADOWS — this light simply goes unshadowed" — [src/graphics/render/shadows.ts:1583-1633](../../src/graphics/render/shadows.ts), [src/graphics/render/shadows.ts:1739-1803](../../src/graphics/render/shadows.ts).
- The slots ride in the records (`spotLayerOf`/`pointLayerOf` at pack time) — [src/graphics/render/lighting.ts:883](../../src/graphics/render/lighting.ts), [:896](../../src/graphics/render/lighting.ts), [:903](../../src/graphics/render/lighting.ts).
- A second sun shadow already exists **[new]**:
  - `renderProbeShadows` swaps `shadowLight`, resets `_castersFrame`, gathers casters with `_captureCasters`, fits one layer around a sphere, and restores everything in `finally`;
  - it has its own punctual maps (`ProbePunctualShadows`).

  — [src/graphics/render/shadows.ts:2345-2397](../../src/graphics/render/shadows.ts), [src/graphics/render/shadows.ts:2417](../../src/graphics/render/shadows.ts)

**Baked and shared lighting**
- `LightNode.bake` (default true) means "A probe is lit by the lights set to bake alone" — [src/core/scene/nodes/lightNode.ts:36](../../src/core/scene/nodes/lightNode.ts), [src/core/scene/nodes/lightNode.ts:176-177](../../src/core/scene/nodes/lightNode.ts), [src/graphics/render/lighting.ts:588-589](../../src/graphics/render/lighting.ts).
- GI Volumes take the first bake directional plus every bake punctual light within range, capped at 32 per volume — [src/graphics/render/gi/giSystem.ts:1586-1599](../../src/graphics/render/gi/giSystem.ts), [src/graphics/render/gi/giSystem.ts:1722-1733](../../src/graphics/render/gi/giSystem.ts). Hit lighting uploads `uploadSceneLighting(program, scene, true)` — [src/graphics/render/gi/giSystem.ts:1683-1684](../../src/graphics/render/gi/giSystem.ts).
- GI baked lightmaps and occlusion maps landed after 922680cf **[new]** (0cd7a2e1 and 71db0c10, 8 Dec):
  - The static G-buffer "writes the baked light into the emissive channel with bit 7 of the extras slot" (commit message).
  - The shader: `let bakedLight = gExtrasTexel.r > 0.45;` — [src/graphics/shaders/wgsl/deferredLighting.wgsl:580-585](../../src/graphics/shaders/wgsl/deferredLighting.wgsl).
  - The writer: `out.gExtras.r = out.gExtras.r + 128.0 / 255.0;` — [src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl:599](../../src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl).
- The deferred pass applies probe SH and the reflection atlas per pixel for every lighting or reflecting probe in view, 16 of each — [src/graphics/shaders/wgsl/deferredLighting.wgsl:93-121](../../src/graphics/shaders/wgsl/deferredLighting.wgsl).

**The deferred light loop**
- Sun first:
  1. `sunL = -u_lighting.u_dirLight.direction`;
  2. `directionalShadow(...)` from the cascades;
  3. the tint;
  4. `evaluateDirectionalLight`.

  — [src/graphics/shaders/wgsl/deferredLighting.wgsl:783-825](../../src/graphics/shaders/wgsl/deferredLighting.wgsl)
- Then the cluster loop: `let cl = cleoLight(cleoClusterLight(first + i)); if (cleoLightReaches(cl.light, worldPos)) { … }` — [src/graphics/shaders/wgsl/deferredLighting.wgsl:827-876](../../src/graphics/shaders/wgsl/deferredLighting.wgsl).
- Group 0 holds the G-buffer (4), depth, SSIL, SSR, GI and `gExtras`, at bindings 0-15 — [src/graphics/shaders/wgsl/deferredLighting.wgsl:67-91](../../src/graphics/shaders/wgsl/deferredLighting.wgsl).
- The WebGL2 budget is "all 16 of the 16. Anything more it needs has to make room first" **[changed, was 14]** — [tests/deferredLightingSamplers.test.ts:14-17](../../tests/deferredLightingSamplers.test.ts), [tests/deferredLightingSamplers.test.ts:46-55](../../tests/deferredLightingSamplers.test.ts).

**G-buffer room** **[changed]**
- The layout, in [src/graphics/render/gBufferLayout.ts:8-18](../../src/graphics/render/gBufferLayout.ts):

  | Target | Format | Contents |
  |---|---|---|
  | 0 `gAlbedoMetallic` | `rgba16f` | rgb albedo, a signed metallic |
  | 1 `gNormalRoughness` | `rgba16f` | rg octahedral normal, b reflectance or translucency tint, a roughness |
  | 2 `gEmissiveAO` | `rgba16f` | rgb emissive (or baked light), a AO |
  | 3 `gExtras` | `rgba8` | r = extras slot/255, g = SSS thickness, b = anisotropy direction, a = clearcoat mask |
- The slot is masked `& 127` with "bit 7 is baked light's" — [src/graphics/shaders/wgsl/deferredLighting.wgsl:592](../../src/graphics/shaders/wgsl/deferredLighting.wgsl).
- `EXTRAS_TABLE_SLOTS = 100`.
- Each slot's record is 5 vec4s, with vec4 4 = "irid thickest (nm), 0, 0, 0", which leaves three spare floats per material slot.
- Slots are per MATERIAL and shared by identical records — [src/graphics/render/extrasTable.ts:6-27](../../src/graphics/render/extrasTable.ts), [src/graphics/render/extrasTable.ts:54-80](../../src/graphics/render/extrasTable.ts).
- The G-buffer writes `u_material.extrasSlot` — [src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl:589](../../src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl).
- The device reports `maxColorAttachments` from `gl.MAX_COLOR_ATTACHMENTS` on WebGL2, and the null device models 4 — [src/graphics/rhi/webgl2/capabilities.ts:68](../../src/graphics/rhi/webgl2/capabilities.ts), [src/graphics/rhi/null/nullDevice.ts:41](../../src/graphics/rhi/null/nullDevice.ts). The G-buffer already uses 4 (`GBUFFER_TARGETS = 4`, [src/graphics/render/gBufferLayout.ts:18](../../src/graphics/render/gBufferLayout.ts)).

**Forward paths**
- `resetForwardLighting` binds the active grid's addressing, clears the sun and sets ambient, pre-exposure and the sky light for every forward program. Then `setDirectionalOnForward` runs for each light — [src/graphics/render/lighting.ts:255-274](../../src/graphics/render/lighting.ts), [src/graphics/renderer.ts:1680-1686](../../src/graphics/renderer.ts), [src/graphics/render/forwardPass.ts:225-229](../../src/graphics/render/forwardPass.ts).
- Programs that read `cleoClusterCount` or `u_dirLight` (grep):
  - chunks `pbrForward`, `blinnPhongForward`, `celForward`, `particleDraw`, `giHitLight`, `clusteredLights`;
  - top-level shaders `spriteLit`, `tilemapLit`, `terrainForward`, `volumetricFogInject`, `clusteredLightsChunk`, `deferredLighting`.

**2D lights**
- The flat 2D frame clears the shadow light, builds the light grid from `scene.lights`, uploads the directional, and builds the 2D occluder edges for lights that cast — [src/graphics/render/frame2d.ts:115-138](../../src/graphics/render/frame2d.ts).
- 2D occluders walk lights exactly as `packLightRecords` does — [src/graphics/render/occluders2D.ts:78-84](../../src/graphics/render/occluders2D.ts).

**Flicker, followers, presets**
- Flicker is on one clock per frame: `lightFlickerClock.time = this._view.windTime` — [src/graphics/renderer.ts:1297-1298](../../src/graphics/renderer.ts). `flickerFactor` is 1 for directional lights — [src/core/scene/nodes/lightNode.ts:144-153](../../src/core/scene/nodes/lightNode.ts). Flicker multiplies the packed intensity except in bakes — [src/graphics/render/lighting.ts:885](../../src/graphics/render/lighting.ts), [:893](../../src/graphics/render/lighting.ts), [:900](../../src/graphics/render/lighting.ts).
- `findFollowedLight` and `FollowedLight` let sprites and particles follow a named point or spot light's flicker — [src/core/scene/nodes/lightNode.ts:238-289](../../src/core/scene/nodes/lightNode.ts).
- Light presets set intensities per type, for example the directional default lux — [src/graphics/lightPresets.ts:175](../../src/graphics/lightPresets.ts).

**No light layers today**
- A grep of `src` for `renderLayers|lightLayers|cullingMask|renderMask|lightMask|lightingChannel` finds only texture-array "lightLayers" in GI occlusion maps ([src/graphics/render/gi/occlusionMaps.ts:122-162](../../src/graphics/render/gi/occlusionMaps.ts)). CHANGELOG.md has no mention of render layers, light layers or culling masks (grep).

### Inferences
- **Per-camera light layers for punctual lights are cheap.** Give `LightNode` a `lightLayers` mask and the view a light mask, then OR `!(node.lightLayers & view.lightMask)` into:
  - `hidden` in `buildLightGrid` (reach 0);
  - `off` in `packLightRecords` (intensity 0).

  Both hooks exist and both run per view, so no shader changes. On WebGPU the second view must either flush first, as previews do, or pack into its own `LightGrid` instance, as the bake grids do. Otherwise its `writeTexture` replaces the main view's records under the main view's recorded draws.
- **Directional lights are where the worked example breaks** (two suns on different layers; camera A lit by light 1, IR camera B lit by light 2):
  1. **One sun slot, overwritten.** Only one directional is shaded, and `_setDeferredLighting` / `setDirectionalOnForward` overwrite it per light, so the last one wins. With a view mask applied in those loops, camera A would upload light 1 and camera B light 2. That is the cheapest workable answer: "one sun per view", chosen by mask.
  2. **Shadows are chosen once.** The shadowed sun is chosen once per frame (first `castShadows`), and the cascades are rendered for that light's direction. In camera B, light 2 would be shaded with light 1's cascades, which is wrong. The preview path refits cascades per view but reuses the main frame's `shadowLight` ([src/graphics/renderer.ts:2281-2283](../../src/graphics/renderer.ts)). So a per-view `shadowLight` must also be chosen by mask, with the caster memo reset (`_castersFrame = -1`), exactly as `renderProbeShadows` does.
  3. **"The sun" is read about 15 more times.** Sky atmosphere, sky light SH, clouds, cloud shadow, god rays, water, fluids, volume scans, parallax sun direction, night ambient and 2D occluders all take the first directional, once per frame. So camera B's sky, ambient fill and god rays would still follow light 1, and the sky cube and SH are baked per frame. For an IR camera, the practical policy is that sky, sky light and atmosphere ignore light layers, or that a view can opt out of sky lighting. Making every sun reader per view is a large change.
  4. **Bake has to be off.** Probes and GI Volumes bake every `bake` light into data every view samples. An IR light that must stay invisible to other cameras must have `bake = false`. A light-layer feature should either force that or warn about it.
  5. **The latent bug.** Today, a scene with two directional lights shades with the LAST while shadowing, sky and everything else use the FIRST. That is already wrong whenever a second directional exists, and the one-sun assumption is documented ([src/graphics/skyNight.ts:4](../../src/graphics/skyNight.ts)). A light-layer feature that permits several suns per scene must make the "which sun" choice explicit and consistent per view.
- **Spot and point shadows under light layers:** slots are picked by the main camera's frustum and distance. An IR spot visible only to camera B, outside A's frustum, gets no shadow slot, so it renders unshadowed in B. Per-view slot selection, or a capture-side `ProbePunctualShadows`-style map, would be needed.
- **A per-object light mask** (lighting channels: this object takes light 2 only) is a different and much harder feature.
  - The deferred pass has no spare texture unit and the G-buffer no spare channel. `gExtras.r` is 7 bits of slot plus 1 bit of baked light, and its g/b/a are used by materials with extras.
  - A fifth G-buffer target is unlikely to be portable: the engine already uses 4 colour attachments, and my understanding (not verified here) is that 4 is the GLES 3.0 minimum for `MAX_COLOR_ATTACHMENTS`/`MAX_DRAW_BUFFERS`. It also could not be sampled without freeing a unit.
  - The least invasive route I can see is per MATERIAL, not per object. The extras record has three spare floats in vec4 4, and slots are keyed by record content. A light mask placed there would give each mask its own slot, capped at 99 slots. The cluster loop would then test the mask against a light's mask, and the record has no free field for that either. It might be packed into the integer-valued `spotShadowLayer`/`pointShadowSlot` floats, but that is speculative.
  - Forward paths would need the mask through the per-draw object record or material uniforms.
  - The camera-level mask in the worked example needs none of this.

### Gaps
- I did not read `chunks/clusteredLights.wgsl` (`cleoLight`, `cleoLightReaches`) or `chunks/pbrLighting.wgsl`, so the exact cost of an extra per-light test in the loop is unverified.
- I did not verify the WebGL2 minimum for `MAX_DRAW_BUFFERS` against a spec page. The statement about it above is from memory.
- I did not check the object-table record layout (`objectTable.ts`, `chunks/objectData.wgsl`) for spare per-draw words a forward light mask could use.
- I did not check whether Studio enforces a single directional light per scene. I found no engine-side check.

## 5. GPU video textures: upload paths, per-frame cost, external textures, colour, orientation, TextureManager and the streamer

### Takeaway
Cleo already has a per-frame "picture source → texture" path, `Texture.uploadSource(source, w, h)`. It predates 922680cf and now has two live users:
- Studio's and the Motion Creator's reference backdrop, a video frame drawn behind the scene;
- world UI composites (HTML-in-Canvas), new since 922680cf.

How the path behaves:
- **WebGPU:** it uses `copyExternalImageToTexture`. It reallocates only on a size change, which bumps `generation` and refreshes bind groups. With mips on, it regenerates mips on a private encoder that submits immediately.
- **WebGL2:** it uses `texImage2D` with two `getError` round trips per upload.

What is missing:
- There is no `texture_external` / `importExternalTexture` support anywhere: not in the RHI, not in reflection, not in the bind-group types.
- Colour decode is an unconditional `pow(x, 2.2)`, which suits sRGB video frames.
- The KTX2 streamer's budget covers only streamed KTX2 textures. But every bound texture is now stamped with `lastDrawn`, which is exactly the "is this video visible" signal a player needs.

### Cited Findings
**`Texture.uploadSource`** **[pre-existing, not in old audit]**
- "Fill the texture from any browser picture source -- a canvas, a decoded video frame, an ImageBitmap -- at its size, reallocating when that changed. The image path (flip, mipmaps when the texture has them), for pictures that change every frame" — [src/graphics/texture.ts:458-472](../../src/graphics/texture.ts).
- Added in e8005e04, 20 Nov 2026 (`git log -S uploadSource`).
- On every call it sets `_data = null`. It re-syncs storage only when the size changed, then calls `_gpu.upload2D(source, w, h, this._mipMap)` and `_finishUpload()`. `_finishUpload()` is `_syncGpuSize()`, a no-op when sizes match — [src/graphics/texture.ts:393-395](../../src/graphics/texture.ts), [src/graphics/texture.ts:804-811](../../src/graphics/texture.ts).
- `Texture` defaults `mipMap` to true ("`Texture` defaults `mipMap` to true, which sets `minFilter: 'linear-mipmap-linear'`") — [src/graphics/renderer.ts:803-812](../../src/graphics/renderer.ts). Both live per-frame users pass `mipMap: false` — [src/graphics/renderer.ts:4245](../../src/graphics/renderer.ts), [src/core/scene/nodes/ui/uiComposite.ts:46](../../src/core/scene/nodes/ui/uiComposite.ts).

**WebGPU path**
- `upload2D` = `_copyExternal(image, ...)`, then `if (mipMap && this.mipLevelCount > 1) this.generateMipmaps();` with NO encoder — [src/graphics/rhi/webgpu/webgpuDevice.ts:290-296](../../src/graphics/rhi/webgpu/webgpuDevice.ts).
- The generator records into the caller's encoder when given one; given none it uses a private encoder that "submits immediately" (old audit; `generateMipmaps(encoder?)` at [src/graphics/rhi/webgpu/webgpuDevice.ts:407-414](../../src/graphics/rhi/webgpu/webgpuDevice.ts)).
- `_copyExternal` = `queue.copyExternalImageToTexture({ source, flipY: this._config?.flipY ?? true }, { texture, mipLevel, origin }, { width, height })`. It is a QUEUE operation, executed at call time — [src/graphics/rhi/webgpu/webgpuDevice.ts:446-452](../../src/graphics/rhi/webgpu/webgpuDevice.ts).
- `setSize`:
  - returns early when nothing changed;
  - otherwise releases the old handle (deferred while encoders record) and bumps `generation` "Before the new handle exists";
  - then recreates the texture.

  — [src/graphics/rhi/webgpu/webgpuDevice.ts:416-444](../../src/graphics/rhi/webgpu/webgpuDevice.ts)
- A re-`configure` (sampler change) also bumps `generation` — [src/graphics/rhi/webgpu/webgpuDevice.ts:275-285](../../src/graphics/rhi/webgpu/webgpuDevice.ts).
- Usage: `copyExternalImageToTexture` "needs the render-attachment usage on its destination as well as copy-dst", so a video texture must not be `loadOnly` — [src/graphics/renderer.ts:4241-4242](../../src/graphics/renderer.ts), [src/graphics/texture.ts:217-232](../../src/graphics/texture.ts).

**WebGL2 path**
- `upload2D`:
  1. `bindForUpload()`
  2. `_clearPendingErrors()`
  3. `UNPACK_FLIP_Y_WEBGL = this._flipY`
  4. `gl.texImage2D(target, 0, internalFormat, glFormat, type, image)`, a full storage re-specification each call
  5. `_applySamplerState()`
  6. `gl.generateMipmap` if `mipMap`
  7. `checkForErrors()`

  — [src/graphics/rhi/webgl2/webgl2Device.ts:956-975](../../src/graphics/rhi/webgl2/webgl2Device.ts)
- The doc says "getError is a synchronous round trip that first drains the GPU process's queue" — [src/graphics/rhi/webgl2/webgl2Device.ts:959-962](../../src/graphics/rhi/webgl2/webgl2Device.ts).
- `_clearPendingErrors` loops `gl.getError()` up to 8 times; `checkForErrors` calls it once more — [src/graphics/rhi/webgl2/webgl2Device.ts:1223-1235](../../src/graphics/rhi/webgl2/webgl2Device.ts).
- `generation` is always 0 on this backend — [src/graphics/rhi/webgl2/webgl2Device.ts:853-854](../../src/graphics/rhi/webgl2/webgl2Device.ts).

**Bind groups and invalidation**
- The texture group key is `id:generation` per texture — [src/graphics/render/bindGroups.ts:279-287](../../src/graphics/render/bindGroups.ts).
- `textureGroup` stamps `texture.lastDrawn = this.drawFrame` for every texture it binds **[new, 98a94f41]** — [src/graphics/render/bindGroups.ts:194-201](../../src/graphics/render/bindGroups.ts), [src/graphics/texture.ts:291-295](../../src/graphics/texture.ts).
- Material, custom, terrain and frame-lighting groups all go through `textureGroup` — [src/graphics/render/bindGroups.ts:323](../../src/graphics/render/bindGroups.ts), [:347](../../src/graphics/render/bindGroups.ts), [:399](../../src/graphics/render/bindGroups.ts), [:428](../../src/graphics/render/bindGroups.ts), [:540](../../src/graphics/render/bindGroups.ts).
- `drawFrame` is set from `_view.frameIndex` by `pumpTextures()` (uncommitted refactor) — [src/graphics/renderer.ts:1005-1014](../../src/graphics/renderer.ts), [src/graphics/renderer.ts:1318-1320](../../src/graphics/renderer.ts).

**External textures**
- A grep of `src/graphics` (`.ts` and `.wgsl`) for `texture_external|importExternalTexture|GPUExternalTexture|externalTexture` finds nothing.
- `BindGroupEntry` is `buffer | textureView | storageTextureView | sampler` only — [src/graphics/rhi/device.ts:219-227](../../src/graphics/rhi/device.ts).
- WebGPU `createBindGroup` synthesises a sampler for every `textureView` entry whose layout has one at binding+1. It maps only those entry kinds — [src/graphics/rhi/webgpu/webgpuDevice.ts:1674-1700](../../src/graphics/rhi/webgpu/webgpuDevice.ts).
- WGSL reflection (`findResources`) would classify `texture_external` as `kind: 'texture'`, because any `texture_` type matches. Nothing downstream maps it to an external-texture layout entry — [tools/wgslLayout.mjs:309-314](../../tools/wgslLayout.mjs), [src/graphics/rhi/wgslReflect.ts:8-13](../../src/graphics/rhi/wgslReflect.ts).

**Existing per-frame video path: the reference backdrop** **[pre-existing; changed: main pane]**
- `setReferenceBackdrop({source, width, height, version, rect, opacity, flipX})`:
  - creates `new Texture({ mipMap: false, wrapping: 'clamp', flipY: true })` once;
  - calls `uploadSource` whenever `version` changes;
  - "Kept as the frame arrives, its top row first … v = 0 at the picture's top, on both backends".

  — [src/graphics/renderer.ts:4227-4253](../../src/graphics/renderer.ts)
- Its settings type: "a decoded video frame (a canvas, a VideoFrame), an image. Uploaded when `version` changes" — [src/graphics/render/settingsTypes.ts:617](../../src/graphics/render/settingsTypes.ts).
- Drawn first into the overlay layer at depth 1.0, LEQUAL against the live scene depth, only in the main pane — [src/graphics/render/editorOverlays.ts:385-396](../../src/graphics/render/editorOverlays.ts).
- `referenceBackdrop.wgsl` decodes with the exact sRGB curve (`srgbToLinear`), because "It arrives sRGB-encoded and the composite encodes once more" — [src/graphics/shaders/wgsl/referenceBackdrop.wgsl:1-37](../../src/graphics/shaders/wgsl/referenceBackdrop.wgsl).
- The caller is `applications/creator/src/motion/ui/referenceBackdrop.ts:17-24`. It calls outside `render()`, so the upload is a queue op between frames.

**Existing per-frame scene-surface path: world UI composites** **[new, 23ed1fc9, 7 Dec]**
- `UIRootNode._uploadComposite(source, w, h)` → `this._composite.texture.uploadSource(source, width, height)` — [src/core/scene/nodes/ui/uiRoot.ts:184-192](../../src/core/scene/nodes/ui/uiRoot.ts).
- `createComposite`:
  - makes `new Texture({ mipMap: false, wrapping: 'clamp' })`, which is default `flipY` and so flipped on upload, like images;
  - registers it as `TextureManager.Instance.addTexture(texture, '__uiComposite:<rootId>:<serial>')`;
  - draws it through a `UICompositeSprite`.

  — [src/core/scene/nodes/ui/uiComposite.ts:45-54](../../src/core/scene/nodes/ui/uiComposite.ts)
- Disposal removes the id and deletes the texture — [src/core/scene/nodes/ui/uiComposite.ts:56-62](../../src/core/scene/nodes/ui/uiComposite.ts). A test exists: `tests/uiComposite.test.ts`.

**Colour and orientation**
- `toLinear(c) = pow(c, vec3(2.2))` — [src/graphics/shaders/wgsl/chunks/tonemap.wgsl:11](../../src/graphics/shaders/wgsl/chunks/tonemap.wgsl). Albedo and emissive decode with it unconditionally in the G-buffer chunks — [src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl:447](../../src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl), [:493](../../src/graphics/shaders/wgsl/chunks/pbrGBuffer.wgsl), [src/graphics/shaders/wgsl/chunks/blinnPhongGBuffer.wgsl:93](../../src/graphics/shaders/wgsl/chunks/blinnPhongGBuffer.wgsl), [:127](../../src/graphics/shaders/wgsl/chunks/blinnPhongGBuffer.wgsl). 11 WGSL files contain a `pow(..., 2.2)` (grep count) **[unchanged]**.
- The only "linear" escape is `u_envMapLinear`, for environment cubes — [src/graphics/shaders/wgsl/chunks/pbrForward.wgsl:218](../../src/graphics/shaders/wgsl/chunks/pbrForward.wgsl), [src/graphics/shaders/wgsl/chunks/pbrForward.wgsl:247](../../src/graphics/shaders/wgsl/chunks/pbrForward.wgsl), [src/graphics/render/lighting.ts:285-297](../../src/graphics/render/lighting.ts).
- `TextureConfig.flipY` is INVERTED: "`false` — the default — means the image IS flipped on upload". The inversion is applied once, in `_samplingDescriptor` — [src/graphics/texture.ts:50-59](../../src/graphics/texture.ts), [src/graphics/texture.ts:263-265](../../src/graphics/texture.ts). So uploaded pictures default to bottom-row-first on both backends **[unchanged]**.

**TextureManager and the streamer**
- `addTexture(texture, id?)` is a plain map insert — [src/graphics/systems/textureManager.ts:81-89](../../src/graphics/systems/textureManager.ts). `getTexture` — [src/graphics/systems/textureManager.ts:568-571](../../src/graphics/systems/textureManager.ts).
- `removeTexture` revokes the URL and stops streaming, but leaves the GPU texture, because "other holders may still draw it" — [src/graphics/systems/textureManager.ts:719-726](../../src/graphics/systems/textureManager.ts). `clearExcept` deletes GPU textures — [src/graphics/systems/textureManager.ts:733-742](../../src/graphics/systems/textureManager.ts).
- The streamer **[new, 98a94f41 + uncommitted]**:
  - Only `addStreamedTexture` registers with it — [src/graphics/systems/textureManager.ts:229-256](../../src/graphics/systems/textureManager.ts).
  - Budgets are 512 MiB GPU and 96 MiB held on desktop, 192 and 32 MiB on handhelds — [src/graphics/streaming/textureStreamer.ts:137-144](../../src/graphics/streaming/textureStreamer.ts).
  - "A texture drawn within this many frames keeps its levels under pressure" (`KEEP_DRAWN_FRAMES = 300`), and `UPLOAD_BYTES_PER_FRAME = 24 MiB` — [src/graphics/streaming/textureStreamer.ts:59-62](../../src/graphics/streaming/textureStreamer.ts).
  - Priority and eviction sort by `texture.lastDrawn` — [src/graphics/streaming/textureStreamer.ts:254-286](../../src/graphics/streaming/textureStreamer.ts).
  - The uncommitted `previewsOnly` flag is for player boot — [src/graphics/streaming/textureStreamer.ts:116-121](../../src/graphics/streaming/textureStreamer.ts).
- The GPU-bytes estimate sums every `TextureManager` texture — [src/graphics/render/stats.ts:183](../../src/graphics/render/stats.ts).

**Derived caches**
- The ORM packer re-bakes when a source's `residencyVersion` moves, but only for COMPRESSED sources: `key += (t?.compressed ? t.residencyVersion : 0)` **[changed: streaming-aware]** — [src/graphics/systems/texturePacker.ts:79-91](../../src/graphics/systems/texturePacker.ts). `residencyVersion` "Moves whenever the levels a compressed texture holds change" — [src/graphics/texture.ts:306-310](../../src/graphics/texture.ts).
- Panorama cubes are keyed on the source texture's identity: "The texture the cube was built from, by identity" **[unchanged]** — [src/graphics/render/panoramaCubes.ts:44](../../src/graphics/render/panoramaCubes.ts).

### Inferences
- **The renderer side of a video texture is already 90% there.** A `VideoTexture` engine object would:
  - own one `Texture` (`mipMap: false`, `wrapping: 'clamp'`, not load-only);
  - register under a stable `TextureManager` id;
  - call `uploadSource(videoElementOrVideoFrame, w, h)` once per new decoded frame, gated by `requestVideoFrameCallback` or a frame counter, the way `version` gates the backdrop.

  Every material slot, sprite or UI image that names the id samples it with no renderer change.
- **Per-frame cost and hazards, by backend:**
  - **WebGPU:** one queue copy per new video frame, no realloc at a steady size, no bind-group churn because `generation` is stable. Turning mips on adds a mip-chain render and an extra `queue.submit` per upload. Uploading BETWEEN frames, as both existing users do, avoids any ordering question. An upload mid-frame would be seen by draws recorded earlier in the same submission, which is harmless for video but makes a frame mix two video frames if two views sample it.
  - **WebGL2:** a full `texImage2D` storage re-specification plus at least two synchronous `getError` calls per upload. At 30 to 60 Hz that is a measurable stall per video on ANGLE. A `texSubImage2D` path for same-size uploads, and skipping `getError` for streamed sources, would be the obvious optimisations. Both are RHI-internal.
- **`importExternalTexture` would be a deeper change.** A `GPUExternalTexture` (`texture_external` in WGSL) is zero-copy, but supporting it needs:
  - a new `BindGroupEntry` arm;
  - a WGSL resource kind;
  - a binding that bypasses the `(texture, generation)` bind-group cache, because an external texture expires;
  - per-frame bind-group creation;
  - a different sampling function (`textureSampleBaseClampToEdge`);
  - a WebGL2 fallback that translates to an ordinary `sampler2D` fed by `texImage2D`.

  Given the WebGL2 fallback and the shared WGSL→GLSL pipeline, `copyExternalImageToTexture` into an ordinary `Texture` is the realistic first step.
- **Colour:** decoded video frames are sRGB-encoded, so the existing `pow(2.2)` decode in albedo and emissive slots is right, approximately: the backdrop uses the exact sRGB curve. A video on an emissive slot of an unlit or PBR material gets correct-looking colour, and is pre-exposed by the frame's emissive path.
- **Orientation:** a video uploaded with the default `flipY` is stored like an image (bottom row first) on both backends. So meshes with ordinary UVs show it upright, as the UI composite sprite does. That contrasts with render targets, which are top-row-first on WebGPU (section 2).
- **Memory and streaming:** video textures are not streamed and should not be. The streamer's budget covers KTX2 levels only. But `Texture.lastDrawn` is now a free per-texture visibility signal: a video player can pause decoding or uploads when `lastDrawn < frame - N`. A render-target asset could use the same signal for its "When Visible" update mode. Video bytes do count in `gpuBytes` through the `TextureManager` sum.
- **Derived caches freeze a live texture.** A video in a slot that feeds the ORM packer, cutout dilation or a panorama cube would freeze at its first frame. The packer only re-bakes on compressed residency changes, and panoramas key on identity. An `isLiveTextureId` predicate (or a `Texture.live` flag) checked by those caches is needed. The earlier report proposed the same for render targets.

### Gaps
- I did not check whether `HTMLVideoElement` and `VideoFrame` are accepted by `copyExternalImageToTexture` in the Electron/Chromium version Cleo ships. I did not check the WebGL2 driver path for `texImage2D(video)` either. Both are browser facts outside the repo.
- I did not check how naga (the runtime WGSL→GLSL translator for custom materials, per [src/graphics/rhi/wgslReflect.ts:1-2](../../src/graphics/rhi/wgslReflect.ts)) treats `texture_external`.
- I did not measure the cost of `uploadSource` per frame on either backend.

## 6. Profiling and stats: where per-view and per-video costs would report

### Takeaway
- **GPU and CPU profilers:** both share one flat scope list (`RENDER_PASSES`), labels map to scopes, and each post-graph node opens its own scope.
- **Previews:** they reuse the main scopes; only `paneBlit` (filed under `present`) is distinct. Their work therefore folds into `geometry`, `lighting` and the rest.
- **Frame stats:** reset once per frame, before shadows, so preview draws are counted with the main view's and their time is inside `frameMs`.
- **Video uploads:** made outside `render()`, so they are unscoped.
- **GPU memory:** the estimate counts `TextureManager` textures and the main post pool, but not pane targets or the preview pool.

### Cited Findings
- `RENDER_PASSES` is the scope list, including `pointClouds.upload`, `pointClouds` and `pointClouds.edl` **[new]** — [src/graphics/gpuProfiler.ts:29-60](../../src/graphics/gpuProfiler.ts). `PASS_LABEL_TO_SCOPE` maps `paneBlit: 'present'` **[unchanged]** — [src/graphics/gpuProfiler.ts:135](../../src/graphics/gpuProfiler.ts), [src/graphics/gpuProfiler.ts:258](../../src/graphics/gpuProfiler.ts).
- `PassEncoder.beginPass(name)` checks the per-pass kill switch and opens the scope — [src/graphics/render/passEncoder.ts:301-305](../../src/graphics/render/passEncoder.ts).
- The CPU profiler mirrors the GPU scopes exactly, and a scope opened twice in a frame is SUMMED — [src/graphics/cpuProfiler.ts:7-39](../../src/graphics/cpuProfiler.ts).
- The pre-stats `prepare.*` scopes (`prepare.shaders`, `prepare.textures` with `pumpTextures`, `prepare.view`, `prepare.lod`, `prepare.occlusion`, `prepare.motion`) — [src/graphics/renderer.ts:1303-1389](../../src/graphics/renderer.ts).
- `resetFrameStats()` runs after the IBL and GI bakes, and `_statsT0` is taken there — [src/graphics/renderer.ts:1439-1446](../../src/graphics/renderer.ts). `frameStats.frameMs` is measured after `_renderPreviews` — [src/graphics/renderer.ts:1541-1558](../../src/graphics/renderer.ts).
- `gpuBytes`:
  - counts the frame targets and shadow atlases, including probe punctual maps and the tint atlas **[new]**;
  - counts `postPool.byteSize` and every `TextureManager` texture;
  - does not count `_previewPostPool` or `_paneTargets`.

  — [src/graphics/render/stats.ts:136](../../src/graphics/render/stats.ts), [src/graphics/render/stats.ts:140-183](../../src/graphics/render/stats.ts), [src/graphics/renderer.ts:651](../../src/graphics/renderer.ts)
- Stats include `renderWidth`, `renderHeight` and `renderScale`, but no per-view entries — [src/graphics/render/stats.ts:128-137](../../src/graphics/render/stats.ts).
- `tests/gpuProfilerLabels.test.ts` and `tests/gpuProfiler.test.ts` exist (tests listing).

### Inferences
- **Per-view scopes:** each capture view should have its own scopes (for example `capture`, `capture.lighting`, `capture.post`). The alternative is a per-view prefix the profiler page groups. A new `RENDER_PASSES` entry plus label mappings would satisfy `gpuProfilerLabels`. Otherwise capture cost hides inside the main rows, as preview cost does today.
- **Per-view counters:** a `views` counter and per-view draw and object counts in `frameStats` would need the counters snapshotted around each view, because `resetFrameStats` runs once.
- **Video costs:**
  - Uploads inside the frame (if a player pumps them from `pumpTextures`) would land under `prepare.textures`.
  - Uploads outside it, like the backdrop's, need their own CPU timer.
  - A `videoUploads` / `videoUploadBytes` pair in `frameStats` would cost two counters.
- **Memory:** `gpuBytes` should add the preview pool and pane targets now. It will need per-tier capture target sets once those exist.

### Gaps
- I did not re-read the WebGPU timestamp-query budget (128 queries per encoder in the old audit). Per-view flushes reset it per submission, which might matter for profiling many capture views. That is unverified for the current code.
