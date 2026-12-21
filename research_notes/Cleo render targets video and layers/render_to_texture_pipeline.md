# Render-to-texture pipeline architecture: multi-view render graphs, persistent targets, camera ordering and compositing (with a "what changed since 3 Dec 2026" refresh)

Scope: how engines structure one frame that renders several views (main camera, scene captures, UI previews, reflections), how persistent render-target assets sit next to pooled transient intermediates, how producer/consumer order is guaranteed, what views share, and how several cameras are composited. Everything was checked on **2026-12-18** unless a different date is given. The 3 Dec 2026 notes in `research_notes/Render targets for Cleo/` are referenced, not repeated:
- `prior_art_engines.md` covers asset/writer authoring models, update modes, layer masks and show flags.
- `techniques_and_cost.md` covers cost policies, the feedback/recursion defences (§9) and atlases plus `bRenderInMainRenderer` (§10).
- `webgpu_webgl2_constraints.md` covers formats, usage scopes, in-order passes (§9), multiview status (§6) and Electron 45 (§13).

Labels:
- **[community]** marks forum, blog or third-party material.
- **[search summary]** marks a claim seen only in a search engine's summary of an official page, not on the page itself.
- **Inference** marks my own reasoning.

Cleo's source was not read.

## 1. How do render graphs structure per-view work when one frame renders several views?

### Takeaway
There are two families:
- **One graph, many views (renderer-driven).** Unreal batches scene renderers into one workload. Bevy runs a camera-driven loop of per-camera schedules. Unity runs cameras with render-texture targets first, then screen cameras.
- **One graph per view family, with persistent state carried between graphs.** Unreal RDG is one builder per scene-render invocation, with extraction/registration between graphs.

Every engine examined treats a "view" (camera plus target plus per-view settings) as the unit that owns a sub-graph. Shared scene data (GPU scene, cached draw commands, view-independent shadows) lives outside the per-view sub-graph. three.js WebGPU has no global graph: each `pass()` node owns a render target and renders itself once per frame, before any node that samples it.

### Cited Findings
**Unreal (5.9 docs, release 10 Dec 2026)**
- Core classes:
  - `FScene` is the "Renderer version of the UWorld", owned by the rendering thread.
  - `FSceneView` is the "Engine representation of a single view into an FScene", and "A new View is constructed for each frame".
  - `FSceneRenderer` is "A class created each frame to encapsulate inter-frame temporaries".
  - `FViewInfo` is the renderer-internal view.
  - Several views can be rendered in one `FSceneRenderer::Render` call (split screen) or in separate calls (multiple editor viewports).
  — [Graphics Programming Overview (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/graphics-programming-overview-for-unreal-engine)
- RDG constraints:
  - "the graph builder is single-threaded and only one instance can exist at a time", which rules out hierarchical or side-by-side graphs.
  - The deferred and mobile renderers use one builder instance per scene-render invocation.
  - Mesh draw commands are "cached and shared across multiple passes and views".
  — [Render Dependency Graph (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/render-dependency-graph-in-unreal-engine)
- `ISceneRenderBuilder` is "A game side builder interface that collects scene renderers to process as one workload". Its methods:
  - `AddRenderer`: "Adds a command to render a scene renderer on the render thread using RDG."
  - `CreateLinkedSceneRenderers`: "Creates a linked set of scene renderers with related view families".
  - `Execute`: "execute all enqueued commands on the render thread".
  — [ISceneRenderBuilder (UE 5.9 API)](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/ISceneRenderBuilder)
- `FSceneInterface::UpdateSceneCaptureContents` takes the capture component and an `ISceneRenderBuilder&`, and is called on the game thread. **[search summary]** — [UpdateSceneCaptureContents API](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FSceneInterface/UpdateSceneCaptureContents)
- Scene capture 2D (5.9) options:
  - `bRenderInMainRenderer`: "Render scene capture as additional render passes of the main renderer rather than as an independent renderer."
  - `bMainViewFamily`: "Render with main view family, for example with the main editor or game viewport which mark their view families as "main"."
  - `bMainViewResolution`, with `MainViewResolutionDivisor`: render at the main view's resolution, "ignoring the dimensions in the resource".
  - `bInheritMainViewCameraPostProcessSettings`.
  - `CaptureSceneDeferred()`: "Render the scene to the texture the next time the main view is rendered."
  - `MainViewFamily`: a "Transient pointer set during calls to UpdateSceneCaptureContents from UpdateDeferredCaptures".
  - `UserSceneTextureBaseColor` / `Normal` / `SceneColor` are editable only with `bRenderInMainRenderer`.
  - `UnlitViewmode` refers to lighting disabled "via Render In Main Renderer, which renders the capture as a Custom Render Pass".
  — [USceneCaptureComponent2D (UE 5.9 API)](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/Engine/USceneCaptureComponent2D)

**Frostbite FrameGraph (GDC 2017)**
- Yuriy O'Donnell's talk describes an architecture "based on a graph of all render passes and resources" that "allows implementation of rendering features in a decoupled and modular way". — [GDC Vault abstract](https://www.gdcvault.com/play/1024612/FrameGraph-Extensible-Rendering-Architecture-in)
- The FrameGraph "gets built from scratch on every frame and it has a code-driven architecture". It and RDG "do not compute the minimal amount of fences". **[community]** — [Loggini, "Render Graphs" (2021)](https://logins.github.io/graphics/2021/05/31/RenderGraphs.html)

**Granite (Themaister, 2017) [community, engine author]**
- The graph is declared in code, which "could be done once on application startup, once every frame, or however often you need".
- Baking does validation, dependency traversal, reordering, barrier construction and aliasing.
- — [Render graphs and Vulkan — a deep dive](https://themaister.net/blog/2017/08/15/render-graphs-and-vulkan-a-deep-dive/)

**Unity (URP; 6.3 LTS manual, 6.7 LTS current docs)**
- URP's per-frame loop:
  1. Split active Base Cameras into "Cameras that render their view to Render Textures, and Cameras that render their view to the screen".
  2. Sort each group by **Priority**.
  3. For each render-texture Base Camera: cull, render, then cull and render each Overlay Camera in its stack.
  4. Then do the same for screen cameras.
  — [Camera render order in URP (6000.3)](https://docs.unity.com/en-us/engine/6000.3/manual/cameras/urp/advanced)
- An Overlay Camera in several stacks is re-rendered in full: "Unity does not reuse any element of the culling or rendering operation." — [same page](https://docs.unity.com/en-us/engine/6000.3/manual/cameras/urp/advanced)
- Render Graph is on by default for all projects from 6.3, and Compatibility Mode "will be removed in a future release very soon". **[search summary]** — [Render Graph Updates in Unity 6.3 (Unity forum)](https://discussions.unity.com/t/render-graph-updates-in-unity-6-3/1668122)

**Bevy (0.19+; main branch read 2026-12-18; latest release 0.20.1)**
- Since 0.19, "The `RenderGraph` API has been removed. Render passes are now systems that run in `Core3d` or `Core2d` schedules."
  - `ViewNode` is replaced by systems that take a `ViewQuery`.
  - Ordering uses `.before()`/`.after()` and the sets `Core3dSystems::Prepass`/`MainPass`/`PostProcess`.
  - The `RenderGraph` schedule "remains as the top-level schedule for non-camera rendering".
  — [Bevy 0.18→0.19 migration guide](https://bevy.org/learn/migration-guides/0-18-to-0-19/)
- The source says: "Rendering in Bevy is "camera driven", meaning that for each camera in the world, its associated rendering schedule is executed." The `camera_driver` system "iterates over all cameras in the world, executing their associated rendering schedules defined by the `CameraRenderGraph` component".
  - It first runs auxiliary `RootNonCameraView`s, which are "used for point light and spot light shadow maps, since these aren't associated with views".
  - It then runs the `SortedCameras` in order, submits pending command buffers, and "clears any swap chains that were not covered by a camera".
  - Cameras whose window has zero size are skipped.
  — [bevy_core_pipeline/src/schedule.rs (main)](https://github.com/bevyengine/bevy/blob/main/crates/bevy_core_pipeline/src/schedule.rs)

**three.js WebGPU (r187, 30 Oct 2026; no newer release as of 2026-12-18)**
- `PostProcessing` is "@deprecated since r183. Use RenderPipeline instead. PostProcessing has been renamed to RenderPipeline." — [PostProcessing.js (dev)](https://github.com/mrdoob/three.js/blob/dev/src/renderers/common/PostProcessing.js)
- `RenderPipeline` renders `outputNode` through a fullscreen quad. With `outputColorTransform` true it wraps the output in `renderOutput()`, which applies tone mapping and colour-space conversion. `renderAsync()` is deprecated. — [RenderPipeline.js (dev)](https://github.com/mrdoob/three.js/blob/dev/src/renderers/common/RenderPipeline.js)
- `PassNode` (from `pass(scene, camera)`):
  - It owns a `RenderTarget` (default `HalfFloatType`) and optional MRT and `Layers`.
  - Its `updateBeforeType` is `NodeUpdateType.FRAME`, so it renders once per frame.
  - In `updateBefore` it calls `renderer.setRenderTarget(this.renderTarget)` and `renderer.setMRT(this._mrt)`, then overrides `camera.layers.mask`, `scene.overrideMaterial` and `renderer.lighting`. It restores them afterwards.
  - It sizes itself from the drawing buffer or the XR target, times `setResolutionScale()`.
  — [PassNode.js (dev)](https://github.com/mrdoob/three.js/blob/dev/src/nodes/display/PassNode.js)
- Recent changes (r185–r187, 2026):
  - "Support rendering to texture arrays" (r185).
  - "Add DirectRenderPipeline", "Support shared depth texture between multiple passes" and "Support depth-only render targets" (r186).
  - "Give each attachment its own TextureSource", "Keep occlusion query results per camera" and "Add the camera type to the state key" (r187).
  — [three.js releases](https://github.com/mrdoob/three.js/releases); dates from the [npm registry](https://registry.npmjs.org/three)

### Inferences
- **Cleo frame shape.** One render-graph build per frame that contains all due views. This matches Bevy's `camera_driver` and Unreal's move to `ISceneRenderBuilder` "one workload":
  1. view-independent work (GPU scene upload, point/spot shadow maps, sky LUTs)
  2. capture views in dependency order
  3. main view(s)
  4. UI and composite
  5. one `queue.submit`

  A single WebGPU command encoder already gives in-order execution (see `webgpu_webgl2_constraints.md` §9). The graph mainly buys dependency ordering, culling of passes whose outputs nobody reads, and transient aliasing.
- **Per-view sub-graph template.** Model each camera as a sub-graph instance, like Bevy's per-camera schedule and three.js's PassNode, parameterised by view settings: feature flags, resolution, layers, lighting. A capture can then use a cheaper template (no TAA, no SSR), as Unity Overlay vs Base and Unreal ShowFlags do.
- **Unreal's direction is notable.** `bRenderInMainRenderer` and the main-view-family options make captures part of the main renderer rather than independent renderers. The prior gap asked whether this extended beyond depth captures (it was depth-only in 5.4.4). The 5.9 API exposing `UserSceneTextureBaseColor`/`Normal`/`SceneColor` only when `bRenderInMainRenderer` is set suggests it now covers colour G-buffer outputs as a "Custom Render Pass". Inference; the cvar text was not re-read.

### Gaps
- The Frostbite FrameGraph slides themselves were not retrieved (the EA page returned 404). Their details are unverified here: transient resource system, aliasing memory numbers, and how multiple views are handled.
- I could not confirm whether Unreal's `ISceneRenderBuilder` runs several scene renderers inside one RDG builder or sequential builders. The RDG doc says only one builder can exist at a time.
- The HDRP per-camera render loop (`HDRenderPipeline.Render` over cameras) was not read directly.

## 2. Imported (persistent) vs transient (pooled) resources, pool keys, and intermediates for views of different resolutions

### Takeaway
All graphs split resources two ways:
- **Imported/external resources** outlive the graph: assets, swapchain, history. They are registered each frame, are never aliased, and make their writer passes un-cullable (Unity) or extend lifetimes to the graph edges (Unreal).
- **Transient resources** are graph-owned. They come from a descriptor-matched pool or are aliased in placed memory.

Different view resolutions are handled in two ways:
- **Unity RTHandles:** allocate for the maximum reference size and render into a scaled viewport. The pool is grow-only. Shaders sample through `rtHandleScale`.
- **Exact descriptor pooling:** Unreal's render-target pool, and Granite's size classes relative to the swapchain.

Persistent per-camera history is a separate, per-view buffered system.

### Cited Findings
**Unreal RDG**
- Registering and extracting:
  - External resources are registered with `FRDGBuilder::RegisterExternal{Texture, Buffer}`.
  - "Extraction from the graph fills a pooled resource pointer after execution completes" (`QueueTextureExtraction`). Registered and extracted resources share the pooled type, so a resource passes from one graph to the next.
- Lifetimes:
  - Registering extends a resource's lifetime to the front of the graph.
  - Extraction extends it to the end.
  - `ConvertToExternal` allocates immediately, so the resource "can't share its allocation with other resources in the frame".
- Transient resources:
  - They alias memory with non-overlapping transients.
  - Pools "must match RHI descriptors to reuse memory", while the transient allocator shares underlying memory and lowers the memory high-water mark. `r.RDG.TransientAllocator` falls back to pooling.
  - Transient contents "will be garbage", which breaks code relying on prior contents.
  - Upload buffers are never transient.
- Lifetimes come from pass parameters. `ClearUnusedGraphResources` nulls unused parameters so they create no dependencies.
- — [RDG (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/render-dependency-graph-in-unreal-engine)

**Unity render graph (6.7 LTS docs)**
- Graph-created textures "might not exist in the next frame, and other cameras might not be able to use it". "To make sure a texture is available across frames and cameras, import it into the render graph system using the `ImportTexture` API."
- "The render graph system doesn't manage the lifetime of imported textures": you must dispose of them.
- "URP can't cull render passes that use imported textures. As a result, rendering might be slower." The sample sets `builder.AllowPassCulling(false)` and uses `RenderingUtils.ReAllocateIfNeeded(ref handle, …)` before `ImportTexture`.
- The page's sample also calls `RTHandles.Alloc` inside `RecordRenderGraph` (every frame) and releases a `TextureHandle`. This looks like a documentation inconsistency, so do not copy it.
- — [Import a texture into the render graph (Unity 6000.7)](https://docs.unity.com/en-us/engine/current/manual/render-pipelines/universal-render-pipeline/customizing-urp/render-graph/working-with-textures/pass-textures-between-passes/import-a-texture)
- `RenderGraph.CreateSharedTexture` creates "a texture that will be persistent across render graph executions". TextureHandles "should not be used outside of the context of a render graph execution". **[search summary]** — [Unity 6.6 import-a-texture page](https://docs.unity3d.com/Manual/urp/render-graph-import-a-texture.html); [Unity discussions](https://discussions.unity.com/t/possible-to-export-save-texturehandles-inside-a-custom-render-pass-in-unitys-render-graph-api/1548645)

**Unity RTHandle system (SRP Core 17.0)**
- Allocation:
  - RTHandles are allocated with a constant 2D scale (1.0 = full screen, 0.5 = quarter), a scale function, or a fixed size.
  - The system "only reallocates render textures when a Camera requires a resolution larger than the current maximum size". "the internal RTHandle resolution can only increase".
  - `ResetReferenceSize` "is the only way to shrink the size of RTHandles".
- Sampling:
  - `SetRenderTarget` sets the viewport from "the current reference size, not the maximum size".
  - Shaders multiply UVs by `rtHandleScale.xy`, and use `.zw` for history whose previous size can differ.
  - The partial viewport always starts at (0, 0).
  - Wrap and clamp addressing are unreliable outside the viewport.
- History:
  - Per-camera history uses `BufferedRTHandleSystem`, so a 256×256 camera gets "a 256x256 buffer and not a 1920x1080 buffer".
  - The system can simulate software dynamic resolution.
- — [Using the RTHandle system (SRP Core 17.0)](https://docs.unity3d.com/Packages/com.unity.render-pipelines.core@17.0/manual/rthandle-system-using.html)

**Granite [community, engine author]**
- Resource flags:
  - Every attachment has a `persistent` flag, default true. Non-persistent resources are reallocated each frame to avoid cross-frame barriers.
  - "History" or "feedback" images keep two instances, current and previous, and "should never alias with anything else".
  - External inputs (`add_texture_input`, for example shadow maps) are read without a producing pass.
- Size classes: the default is `SwapchainRelative` with `size_x`/`size_y` scale factors. If input and output dimensions differ, a scaled blit is inserted.
- Aliasing: resources "with matching dimensions and format and non-overlapping lifetimes" share storage. It reuses VkImages and views rather than raw memory, at the cost of possible extra barriers.
- — [Themaister 2017](https://themaister.net/blog/2017/08/15/render-graphs-and-vulkan-a-deep-dive/)
- Aliasing "can spare more than 50% of the used resource allocation space". This is a general claim, not Frostbite-specific. **[community]** — [Loggini 2021](https://logins.github.io/graphics/2021/05/31/RenderGraphs.html)

**three.js r186**
- "Support shared depth texture between multiple passes" (WebGPURenderer).
- "Don't scale render target viewports by the pixel ratio" (Backends).
- — [three.js releases](https://github.com/mrdoob/three.js/releases)

### Inferences
- **WebGPU forces exact descriptors.** WebGPU textures are immutable in size and format (`webgpu_webgl2_constraints.md` §7) and there is no placed-memory aliasing API. So Cleo's transient pool must be keyed by the full descriptor `{width, height, format, usage, sampleCount, mipLevelCount, dimension, viewFormats}`. Reuse happens by handing the same `GPUTexture` to non-overlapping passes, Granite-style, not by memory aliasing. LRU-evict entries unused for N frames to bound memory.
- **RTHandle-style max-size allocation as an option.** It suits per-view intermediates when many views share an aspect ratio, and avoids reallocation on resize. The costs are memory at the maximum size, mandatory `rtHandleScale` UV scaling in every full-screen shader, and broken clamp addressing at the viewport edge.
  - Cleo's capture views mostly have fixed, asset-defined sizes. So exact pooling for captures plus max-size or scale classes for the main view is the cheaper fit.
- **Render-target assets are imported resources.** Register them each frame. Never alias them. Treat a pass that writes one as a side effect that cannot be culled (Unity), unless the asset has no visible consumers. Then skip the capture entirely: see the visibility-driven update policies in `prior_art_engines.md` §3.
- **Per-view history is a third class.** It is persistent, per-view, double-buffered and never aliased (Granite history, Unity `BufferedRTHandleSystem`, Unreal view state). Size it to the view, not to the maximum reference size.

### Gaps
- Unreal's render-target pool key (`FPooledRenderTargetDesc` fields) and its eviction cvars were not re-read for 5.9.
- No WebGPU engine (three.js, Babylon, PlayCanvas) was checked for an explicit transient-texture pool keyed by descriptor.

## 3. Producer/consumer ordering: captures before samplers, deliberate last-frame use, and cycle detection

### Takeaway
Only Godot (topological order of the viewport tree) and graph-based schedulers (Granite: walk back from the backbuffer) derive order from dependencies automatically. Unity, Bevy and Unreal captures rely on **coarse rules plus a manual priority**:
- Unity renders render-texture cameras before screen cameras, then sorts by Priority.
- Bevy uses camera `order`; its example uses `order: -1` for "render before the main pass".
- Unreal updates captures before the main view and uses `CaptureSortPriority` for capture-to-capture dependencies.

Deliberate last-frame sampling is done with double-buffered "previous" textures (three.js `getPreviousTexture`, Granite history). None of the engines examined detects cycles. They assume an acyclic graph, or avoid cycles by order plus previous-frame reads (recursion defences are in `techniques_and_cost.md` §9).

### Cited Findings
- Unity URP: render-texture Base Cameras are culled and rendered before screen Base Cameras, each group in Priority order ("higher Priority value are drawn last"). — [Camera render order in URP (6000.3)](https://docs.unity.com/en-us/engine/6000.3/manual/cameras/urp/advanced)
- Bevy:
  - `Camera.order`: "Cameras with a higher order are rendered later, and thus on top of lower order cameras." — [Camera (bevy 0.20.1)](https://docs.rs/bevy/latest/bevy/camera/struct.Camera.html)
  - `sort_cameras` sorts by `(order, target)`, and the comment says "The index does not affect render graph ordering". Equal order on the same target triggers a `warn_once!` that says to "ensure there is exactly one Camera entity spawned with a given order for a given RenderTarget". Nothing in the extraction or sorting code guarantees that an image-target camera renders before a camera that samples the image. — [bevy_render/src/camera.rs (main)](https://github.com/bevyengine/bevy/blob/main/crates/bevy_render/src/camera.rs)
  - The official render-to-texture example sets `order: -1` with the comment `// render before the "main pass" camera`. Its target is `Image::new_target_texture(512, 512, Rgba8Unorm, Some(Rgba8UnormSrgb))`. — [examples/3d/render_to_texture.rs](https://github.com/bevyengine/bevy/blob/main/examples/3d/render_to_texture.rs)
- Unreal:
  - `CaptureSortPriority`: "Capture priority within the frame to sort scene capture on GPU to resolve interdependencies". The API page says `SetCaptureSortPriority` "Changes the value of TranslucentSortPriority", which looks like a documentation error. — [USceneCaptureComponent (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/Engine/USceneCaptureComponent)
  - Deferred captures render "the next time the main view is rendered" via `UpdateDeferredCaptures`. — [USceneCaptureComponent2D (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/Engine/USceneCaptureComponent2D)
- Godot: `RendererViewport::_sort_active_viewports()` says: "We need to sort the viewports in a "topological order", children first and parents last. We also need to keep sibling viewports in the original order from top to bottom."
  - The visibility pass walks in reverse ("to compute parent dependency, must go in reverse draw order").
  - `UPDATE_WHEN_VISIBLE` is true if `render_target_was_used`, and `UPDATE_WHEN_PARENT_VISIBLE` is true if the parent drew this pass.
  - `UPDATE_ONCE` becomes `DISABLED` after drawing.
  - Sizes ≤1 px are skipped.
  - No explicit cycle detection was found.
  — [servers/rendering/renderer_viewport.cpp (master)](https://github.com/godotengine/godot/blob/master/servers/rendering/renderer_viewport.cpp)
- Granite: ordering "starts at the backbuffer and walks the dependency graph recursively", then reverses and de-duplicates. The author assumes the graph is acyclic and cannot prove it. Read-modify-write resources are given one physical resource to avoid cycles, and passes not reached from the backbuffer are never scheduled. **[community, engine author]** — [Themaister 2017](https://themaister.net/blog/2017/08/15/render-graphs-and-vulkan-a-deep-dive/)
- three.js: a `PassTextureNode` can be built with `previousTexture = true`. `toggleTexture(name)` "Switches current and previous textures for the given output name" by swapping the render target's attachment with the stored previous texture. This is ping-pong, not a copy, and runs at the start of each pass's `updateBefore`. — [PassNode.js (dev)](https://github.com/mrdoob/three.js/blob/dev/src/nodes/display/PassNode.js)
- Babylon.js 9.39.0 (8 Dec 2026): "Issue the clear of a camera's target lazily, after the render targets rendered first" ([#19297](https://github.com/BabylonJS/Babylon.js/pull/19297)), and "Size the first camera post-process from its output target" ([#19269](https://github.com/BabylonJS/Babylon.js/pull/19269)). — [Babylon.js 9.39.0 release](https://github.com/BabylonJS/Babylon.js/releases/tag/9.39.0)

### Inferences
- **Recommended for Cleo:** derive order from data, Godot-style, rather than from a user-set order alone. Build a "view graph" where an edge A→B means "a material, UI element or post pass visible in view B samples A's render-target asset this frame". Topologically sort it, with a user `priority` only as a tie-break (Unity, Bevy and Unreal all expose one). This removes Bevy's footgun where forgetting `order: -1` silently shows last frame's or an empty texture.
- **Cycle breaking:** run DFS on the view graph. On a back edge (monitor visible in its own camera, two facing mirrors), mark that edge's read as **previous-frame**: double-buffer the target and bind the last completed copy. Exclusion and recursion limits from `techniques_and_cost.md` §9 still apply. WebGPU's usage-scope rule (no sampling an attachment in the same pass) makes the previous-frame copy mandatory for self-reads anyway.
- **Lazy clears:** clear a shared target lazily (Babylon #19297) and size post chains from the actual output target (#19269). Both are small but real ordering bugs that a multi-view graph should avoid by construction. Clears belong to the first pass that writes a target in the sorted order.
- **Visibility latency:** Godot's `WHEN_VISIBLE` uses *last frame's* usage. A newly visible monitor shows one stale frame. Cleo can do the same and accept the latency, or resolve visibility in the current frame's culling before scheduling captures (costlier, exact).

### Gaps
- Whether Bevy 0.20 adds any automatic image-dependency ordering beyond `order` was not checked in released docs (only `main` source was read).
- Unity HDRP's ordering of planar-probe and camera renders relative to cameras in the same frame was not read.

## 4. Shared per-frame work vs per-view state

### Takeaway
The following are **shared** across views:
- scene representation and instance data (Unreal `FScene`, with cached mesh draw commands shared across passes and views);
- view-independent shadow maps (Bevy renders point/spot shadow views once, before all cameras);
- simulation.

The following are **per view** and persist across frames in a per-view state object:
- temporal history (TAA, motion-blur velocities), exposure, occlusion query results / HZB, and anything frustum-dependent (directional cascades, LOD, culling).

That state object is Unreal `FSceneViewState` (one per local player, allocated lazily for captures), HDRP `HDCamera`, or Unity `BufferedRTHandleSystem`. Engines make persistence for secondary views opt-in because it costs memory and needs every-frame updates to stay valid.

### Cited Findings
- Unreal:
  - "The ViewState stores private renderer information about a view which is needed across frames. In game, there is one view state per ULocalPlayer."
  - Occlusion queries issued in a frame "will be used in the next frame's InitViews".
  - — [Graphics Programming Overview (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/graphics-programming-overview-for-unreal-engine)
- Unreal captures:
  - `bAlwaysPersistRenderingState`: "Whether to persist the rendering state even if bCaptureEveryFrame==false". In 4.27 wording it "allows velocities for Motion Blur and Temporal AA to be computed".
  - `GetViewState` "Returns the view state, if any, and allocates one if needed".
  - — [USceneCaptureComponent (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/Engine/USceneCaptureComponent); [bAlwaysPersistRenderingState (UE 4.27)](https://docs.unrealengine.com/4.27/en-US/API/Runtime/Engine/Components/USceneCaptureComponent/bAlwaysPersistRenderingState/index.html)
- "The view state holds persistent scene rendering state and enables occlusion culling in scene captures", and it can be NULL when `bCaptureEveryFrame` is false. **[search summary]** — [GetViewState (UE API)](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/USceneCaptureComponent/GetViewState)
- A "Scene capture has no viewstate" warning recommends enabling either flag for virtual-shadow-map caching performance. **[community]** — [Epic forum](https://forums.unrealengine.com/t/scenecapture-has-no-viewstate/2548233)
- Unreal mesh draw commands are "cached and shared across multiple passes and views". — [RDG (UE 5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/render-dependency-graph-in-unreal-engine)
- Unity HDRP:
  - `HDCamera` holds per-camera history (`historyRTHandleProperties`, `AllocHistoryFrameRT(id, allocator, bufferCount)`, `GetCurrentFrameRT`/`GetFrameRT`). `HDCamera.GetOrCreate(camera, xrMultipassId)` returns or creates it.
  - `HDCameraFrameHistoryType` lists colour mip chain, depth, exposure, TAA and ray-traced shadow histories.
  - `HDAdditionalCameraData` can keep history when the camera is disabled.
  - **[search summary]** — [HDCamera (HDRP 17.0)](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/api/UnityEngine.Rendering.HighDefinition.HDCamera.html); [HDCameraFrameHistoryType (17.4)](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.4/api/UnityEngine.Rendering.HighDefinition.HDCameraFrameHistoryType.html)
- URP's What's New lists a camera history API. **[search summary]** — [URP what's new (6000.6)](https://docs.unity3d.com/Manual/urp/whats-new/urp-whats-new.html)
- Unity per-camera persistent buffers use `BufferedRTHandleSystem`, sized per camera. — [RTHandle system](https://docs.unity3d.com/Packages/com.unity.render-pipelines.core@17.0/manual/rthandle-system-using.html)
- Bevy:
  - `RootNonCameraView` is "A render-world marker component for a view that corresponds to neither a camera nor a camera-associated shadow map … used for point light and spot light shadow maps, since these aren't associated with views". `camera_driver` runs these auxiliary views before all cameras. — [schedule.rs (main)](https://github.com/bevyengine/bevy/blob/main/crates/bevy_core_pipeline/src/schedule.rs)
  - `bevy_pbr`'s light code also iterates `SortedCameras`. — [GitHub code search result, bevy_pbr/src/render/light.rs](https://github.com/bevyengine/bevy/blob/main/crates/bevy_pbr/src/render/light.rs)
- Bevy 0.19: "Views do not have a notion of HDR, which is a camera-specific property" (`hdr` moved from `ExtractedView` to `ExtractedCamera`). — [0.18→0.19 migration](https://bevy.org/learn/migration-guides/0-18-to-0-19/)
- three.js r187: "Keep occlusion query results per camera". — [three.js releases](https://github.com/mrdoob/three.js/releases)
- Unity URP Overlay Cameras repeated in several stacks re-run culling and rendering in full, with no reuse. — [URP camera render order](https://docs.unity.com/en-us/engine/6000.3/manual/cameras/urp/advanced)

### Inferences
- **Proposed split for Cleo.**
  - **Shared once per frame:** GPU scene/instance buffers, skinning/morph results, particle simulation, sky/atmosphere LUTs that do not depend on the view, point/spot/area shadow maps (as in Bevy), the light list, and texture streaming requests (union of views).
  - **Per view:** frustum culling and LOD selection, directional-light cascades (frustum-fit; "camera-associated shadow map" in Bevy's wording), clustered/tiled light-binning grid, HZB/occlusion history, TAA/motion history, auto-exposure state, SSR/SSAO history, and per-view uniform buffers.
  - A capture may opt to **reuse the main view's cascades** as a cheaper, lower-quality option.
- **Per-view state object.** Use a `ViewState` keyed by stable camera/capture id, like `FSceneViewState`/`HDCamera`, allocated lazily on first temporal use.
  - Drop it after the view has been inactive for N frames, unless "keep history" is set (HDRP option).
  - Mark it invalid (camera cut) when a capture skipped frames. With `bAlwaysPersistRenderingState` off, a throttled capture should not run TAA (see `techniques_and_cost.md` §4).
- **Per-view occlusion data must not leak across cameras.** three.js fixed exactly this in r187. Cleo's occlusion or HZB results must be stored per view id, not per renderer.

### Gaps
- Exactly which Bevy components carry per-view temporal history in 0.20 (TAA history textures and so on) was not read.
- No source quantified how much per-frame work Unreal saves with `bRenderInMainRenderer` versus an independent capture renderer.

## 5. Camera ordering and compositing: priority, viewports, stacking, clear/blend rules, split screen, PiP, HUD

### Takeaway
Compositing several cameras into one output is done in one of three ways:
- **Ordered overdraw into a shared target.** Bevy `order` plus `viewport` plus `ClearColorConfig`; Unity Base/Overlay stacks with "Clear Depth"; Godot nested viewports.
- **Deferred final write.** Bevy `CameraOutputMode::Skip`/`Write`, where cameras share intermediate textures and only the last writes, with a blend state, to the final target. Unity applies post-processing "only to the last camera in the stack".
- **Render to texture then draw as a UI or scene quad.** This is the generic PiP path.

Split screen is several views on one target with viewport rects, either in one renderer call (Unreal) or several Base Cameras (Unity).

### Cited Findings
- Unity URP camera stacks:
  - "A camera stack consists of a Base Camera and one or more Overlay Cameras", and "you can render a camera stack to a render target".
  - Post-processing should go only on the last camera so it is rendered once and is consistent.
  - 2D and 3D renderers cannot be mixed in a stack.
  - — [Camera stacking concepts (6000.3)](https://docs.unity.com/en-us/engine/6000.3/manual/cameras/urp/multiple/camera-stacking-concepts)
- Unity clears:
  - "A Base Camera always clears its depth buffer". An Overlay Camera "receives a color buffer containing color data from the previous Cameras … It does not clear the contents of the color buffer".
  - With Clear Depth true it clears depth; with false it depth-tests against prior cameras.
  - Overlapping Base Cameras or stacks redraw overlapping pixels each time.
  - The manual has separate pages for split screen ("rendering-to-the-same-render-target") and rendering to a Render Texture.
  - — [Camera render order in URP (6000.3)](https://docs.unity.com/en-us/engine/6000.3/manual/cameras/urp/advanced)
- Bevy:
  - `viewport`: "If set, this camera will render to the given Viewport rectangle within the configured RenderTarget". `clear_color`: "The clear color operation to perform on the render target". `sub_camera_view` makes a camera "a sub camera of a large view". — [Camera (0.20.1)](https://docs.rs/bevy/latest/bevy/camera/struct.Camera.html)
  - `sort_cameras` comments: "Cameras that share a render target are indexed bottom to top", and "By default the bottom camera replaces what is there and every camera above it alpha-blends on top". The code also contains "Count cameras per render target to make sure tonemapping isn't duplicated". — [bevy_render/src/camera.rs (main)](https://github.com/bevyengine/bevy/blob/main/crates/bevy_render/src/camera.rs)
  - `CameraOutputMode::Write { blend_state, clear_color }` writes the intermediate textures to the final target. `Skip` leaves output "in the Render Target's intermediate textures, which a camera with a higher order should write to the render target using CameraOutputMode::Write". It is used "In camera setups with multiple active cameras rendering to the same RenderTarget … to remove unnecessary / redundant writes". — [CameraOutputMode (0.20.1)](https://docs.rs/bevy/latest/bevy/camera/enum.CameraOutputMode.html)
  - `ViewTarget::out_texture*` return `Option` (`None` for an occluded swapchain or a camera in skip mode). — [0.18→0.19 migration](https://bevy.org/learn/migration-guides/0-18-to-0-19/)
- Unreal:
  - Split screen renders multiple views in one `FSceneRenderer::Render` call. — [Graphics Programming Overview](https://dev.epicgames.com/documentation/en-us/unreal-engine/graphics-programming-overview-for-unreal-engine)
  - Scene captures have `CompositeMode`: "the scene capture will composite into the render target instead of overwriting its contents". — [USceneCaptureComponent2D (5.9)](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/Engine/USceneCaptureComponent2D)
- Godot: viewports in viewports render children first (topological), with siblings in tree order. — [renderer_viewport.cpp](https://github.com/godotengine/godot/blob/master/servers/rendering/renderer_viewport.cpp)
- three.js: render-target viewports are no longer scaled by pixel ratio (r186). "Fix viewport regression with array cameras" (r186). "Fix ArrayCamera depth clear value with reversed depth" (r187). — [three.js releases](https://github.com/mrdoob/three.js/releases)
- PlayCanvas 2.25.0 (17 Dec 2026): "Clear all color attachments of a multiple render target in WebGPU viewport clears" and "Warn when a WebGPU render pass targets the backbuffer outside of the frame". — [PlayCanvas v2.25.0 release](https://github.com/playcanvas/engine/releases/tag/v2.25.0)

### Inferences
- **Proposed model for Cleo.** Use three output kinds per camera, borrowing Bevy's model and Unity's naming:
  1. *base* (owns clear, full post);
  2. *overlay* (loads colour, optional depth clear, typically HUD/gizmos, no post or tone-map);
  3. *texture* (renders to an asset; becomes a dependency node, see §3).
- **Only the last camera on a shared target tone-maps and encodes** (Bevy's "tonemapping isn't duplicated", Unity's post on the last camera). Earlier cameras on that target should stay in a linear HDR intermediate. This avoids double tone-mapping when a HUD camera blends over a 3D camera.
- **Split screen:** N base views with viewport rects on one target. Each view keeps its own `ViewState` (TAA history) sized to its rect. WebGPU allows viewports to extend past target bounds since Chrome 135 (`webgpu_webgl2_constraints.md` §13).
- **Picture-in-picture:** prefer render-to-texture plus a UI quad over a second viewport on the main target. It decouples resolution and update rate and reuses the render-target asset path. Use the viewport path only when the inset must share the main frame's depth or post.

### Gaps
- Unity's split-screen page and Godot's documentation on viewport compositing were not read. Only the titles and the Godot source were seen.
- No engine documented automatic merging of overlapping base cameras (a cost trap Unity explicitly warns about).

## 6. Render-to-texture as a video sink (brief)

### Takeaway
Engines record or stream a render target in two ways:
- **Offline/editor:** a recorder that reads a render-target asset (Unity Recorder "Render Texture Asset"; Unreal Movie Render Queue/Graph, not researched here).
- **Live:** a media-capture object bound to a render target or viewport that must match the output's size and pixel format (Unreal `UMediaCapture` to SDI/NDI).

On the web the path is canvas-based. A WebGPU render target must first be drawn to a canvas (or OffscreenCanvas). Then either `canvas.captureStream()` into `MediaRecorder`, or `new VideoFrame(canvas, {timestamp})` into a WebCodecs `VideoEncoder`. MDN lists no `GPUTexture` source for `VideoFrame`.

### Cited Findings
- `captureStream()` returns "a MediaStream which includes a CanvasCaptureMediaStreamTrack containing a real-time video capture of the canvas's contents". With no `frameRate`, a frame is captured whenever the canvas changes. With `0`, frames are captured only on `requestFrame()`. It throws `SecurityError` if the canvas is not origin-clean. — [MDN captureStream](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/captureStream)
- The `VideoFrame(image, init)` image source "can be one of the following objects: an SVGImageElement, an HTMLVideoElement, an HTMLCanvasElement, an ImageBitmap, an OffscreenCanvas, or another VideoFrame". `timestamp` is in microseconds. — [MDN VideoFrame()](https://developer.mozilla.org/en-US/docs/Web/API/VideoFrame/VideoFrame)
- Creating a VideoFrame from a canvas is a graphics-memory to graphics-memory copy. **[search summary]** — [MDN Using the WebCodecs API](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Using_the_WebCodecs_API)
- A 2023 Media WG thread noted that the constructor accepts only a canvas or a BufferSource, so GPU output must go through a WebGPU canvas. **[search summary]** — [public-media-wg 2023-04](https://lists.w3.org/Archives/Public/public-media-wg/2023Apr/0001.html)
- `canvas-record` records 2D/WebGL/WebGPU canvases through WebCodecs, with a WASM fallback. **[community]** — [canvas-record](https://github.com/dmnsgn/canvas-record)
- Unity Recorder's Movie Recorder has a "Render Texture Asset" input that "records frames rendered in a Render Texture" (`RenderTextureInputSettings`). 5.1 adds `RenderTextureSamplerSettings` with a separate render width (overscan). **[search summary]** — [Unity Recorder 5.1 Movie Recorder](https://docs.unity3d.com/Packages/com.unity.recorder@5.1/manual/RecorderMovie.html); [RenderTextureInputSettings 5.0](https://docs.unity3d.com/Packages/com.unity.recorder@5.0/api/UnityEditor.Recorder.Input.RenderTextureInputSettings.html)
- Unreal `UMediaCapture` "captures the texture of the Render target or the SceneViewport and sends it to an external media device". It is created by a MediaOutput, and the render target must have "the same size and have the same pixel format as requested by the media output". The NDI output requires an RGBA8 frame-buffer format. **[search summary]** — [UMediaCapture API](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/MediaIOCore/UMediaCapture); [NDI Video IO quick start](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndi-video-io-quick-start-for-unreal-engine)

### Inferences
- **Cleo's web/Electron sink:** blit the render-target asset (after tone-map and sRGB encode) to an `OffscreenCanvas` configured with a WebGPU context at the recording resolution. Then do one of:
  - (a) `captureStream(0)` plus `requestFrame()` after each blit for MediaRecorder or WebRTC;
  - (b) `new VideoFrame(offscreenCanvas, {timestamp})`, then `VideoEncoder` (deterministic timestamps for offline renders), then a muxer.
- Like Unreal Media Output, the sink should fix size and format up front and reject mismatched render targets.
- Electron offers native alternatives (offscreen shared textures). These belong to the video researcher's scope.

### Gaps
- Unreal Movie Render Queue/Graph was not researched.
- Whether WebCodecs or WebGPU has added a direct GPUTexture→VideoFrame path by Dec 2026 was not confirmed. MDN lists none.

## 7. What changed after 3 Dec 2026 (checked 2026-12-18)

### Takeaway
Several engines shipped between 3 and 18 Dec 2026:
- Unreal 5.9 (10 Dec), with experimental **WebGPU** web export.
- Godot 4.8 (10 Dec).
- Unity 6.7 LTS (9 Dec), with Unity 7 beta/preview reportedly in December.
- Babylon.js 9.39/9.40, and PlayCanvas 2.25.0 (17 Dec).

Nothing new from three.js (r187 is still latest) or Bevy (0.20.1 is still latest).

On the WebGPU side, "What's New in WebGPU (Chrome 157–160)" (15 Dec) has nothing for render targets, multiview, readback or external textures. View instancing (#4109) and layered rendering (#4812) are **unchanged**: open, last activity June–September 2026. Electron 45 is still Chromium 156. Electron 46 (Chromium 160) is in beta with a tentative stable date of 5 Jan 2027.

### Cited Findings
**Engines**
- **Unreal 5.9** (forum announcement 10 Dec 2026):
  - Web export is Experimental, "powered by WebAssembly and WebGPU". It "currently requires a source build and a C++ project, and Chrome offers the best experience".
  - A known issue is no UI on iOS 26.0.1, caused by a missing WebGPU vertex format, with a fix planned for 5.9.1.
  - The announcement does not mention scene captures, render targets or Media Output.
  - — [Unreal Engine 5.9 Released (Epic forum)](https://forums.unrealengine.com/t/unreal-engine-5-9-released/2880274)
  - The official news page returned 403 to the fetcher. — [UE 5.9 news](https://www.unrealengine.com/news/unreal-engine-5-9-is-now-available)
  - The API pages read in §1–§5 are labelled 5.9.
- **Godot 4.8** went stable on **10 Dec 2026** (RC3 on 8 Dec). — [GamingOnLinux](https://www.gamingonlinux.com/2026/12/godot-4-8-is-out-with-built-in-3d-trails-and-texture-streaming-to-save-vram/); [Phoronix](https://phoronix.com/news/Godot-4.8-Released) **[community press]**
  - The first ~100k characters of the release page cover texture streaming (Forward+ and Mobile), atlas updates from `DrawableTexture`, experimental custom XR camera projections, a "fallback for when multiview isn't supported" for WebXR, and decals in Compatibility.
  - No viewport or render-target change was seen in that part. — [Godot 4.8 release page](https://godotengine.org/releases/4.8/)
- **Unity 6.7 LTS** shipped **9 Dec 2026** with two years of support. Reports conflict on Unity 7: a "preview Dec 14" (GamesBeat) versus a December beta with release in Q1 2027. **[search summary]** — [Unity blog: 6.7 LTS is now available](https://unity.com/blog/unity-6.7-lts-is-now-available); [GamesBeat](https://gamesbeat.com/unity-6-7-lts-update-completes-unity-6-and-bridges-to-unity-7/)
  - The current URP render-graph docs are labelled 6000.7. — [import-a-texture (6000.7)](https://docs.unity.com/en-us/engine/current/manual/render-pipelines/universal-render-pipeline/customizing-urp/render-graph/working-with-textures/pass-textures-between-passes/import-a-texture)
  - Unity 6.6 itself shipped in September 2026. **[search summary]** — [Unity 6.6 is now available](https://discussions.unity.com/t/unity-6-6-is-now-available/1735357)
- **Unity docs moved.** `docs.unity3d.com/…/Manual/urp/...` URLs now redirect (301/302) to `docs.unity.com/en-us/engine/<version>/manual/...`. Observed 2026-12-18 on two pages, so URLs in the 3 Dec notes may redirect. — [example redirect target](https://docs.unity.com/en-us/engine/6000.3/manual/cameras/urp/multiple/camera-stacking-concepts)
- **Babylon.js** — [9.39.0 release](https://github.com/BabylonJS/Babylon.js/releases/tag/9.39.0); [9.40.0 release](https://github.com/BabylonJS/Babylon.js/releases/tag/9.40.0); dates from the [npm registry](https://registry.npmjs.org/@babylonjs/core)
  - The 3 Dec notes used 9.18 typings with 9.38.1 latest.
  - **9.39.0 (8 Dec):**
    - lazy clear of a camera's target "after the render targets rendered first" (#19297);
    - "Fix WebGPU GPU picking render-target coordinates" (#19341);
    - "Pack WebGPU texture rows into the supplied readback buffer" (#19302);
    - "Keep the depth of a WebXR multiview target when it is bound again" (#19247);
    - "Restore the WebGPU scissor rectangle after disabling it" (#19273).
  - **9.40.0 (14 Dec):** "Gaussian Splatting: wait for a render target camera's first sort after the first render" (#19337).
- **PlayCanvas** — [v2.25.0 release](https://github.com/playcanvas/engine/releases/tag/v2.25.0); [npm registry](https://registry.npmjs.org/playcanvas)
  - The 3 Dec notes used 2.24.3. Since then: 2.24.4 (9 Dec), **2.25.0 (17 Dec 2026)**, and 2.26.0-beta.1 (18 Dec).
  - 2.25.0 adds:
    - `CameraComponent#reverseZ` (WebGPU);
    - `CameraComponent#publishSceneDepthMap` "for depth rendered by application frame passes";
    - "WebGPU render targets allocate a stencil only when requested";
    - the MRT viewport-clear fix;
    - the backbuffer-outside-frame warning;
    - "Precompile CameraFrame passes with app.precompile()";
    - "Deprecate GLSL to WGSL shader transpilation on WebGPU".
- **three.js:** latest is still **r187 (30 Oct 2026)**. r186 was 8 Sep and r185 was 25 Jun. Nothing was released after 3 Dec. — [npm registry](https://registry.npmjs.org/three)
- **Bevy:** latest is still **0.20.1 (28 Oct 2026)**. 0.20.0 was 8 Oct and 0.19.0 was 19 Jun. — [crates.io bevy versions](https://crates.io/crates/bevy/versions)
  - "Render Graph as Systems" arrived in 0.19 (June 2026). The 3 Dec notes did not mention it. — [0.18→0.19 migration](https://bevy.org/learn/migration-guides/0-18-to-0-19/)

**WebGPU, Chrome and Electron**
- **"What's New in WebGPU (Chrome 157–160)"**, published 15 Dec 2026:
  - `atomic-vec2u-min-max`: 64-bit atomic min/max on `atomic<vec2u>`, storage only, no return value; motivated by visibility buffers.
  - unsafe features listed in chrome://gpu with `--enable-unsafe-webgpu`;
  - `chrome://flags/#force-webgpu-adapter` to force the OpenGL ES backend (to test compatibility mode);
  - Android WebView `setWebGraphicsEnabled()`;
  - Dawn stable-API tracking (`dawn_version.json`, `GetStableProcAddress`), and an `allow_experimental_apis` toggle that "will soon be on by default".
  - It does not mention multiview, view instancing, transient attachments, external textures, readback or render targets.
  - — [What's New in WebGPU 157–160](https://developer.chrome.com/blog/new-in-webgpu-157-160.md.txt)
- The previous entries (Chrome 155–156) were "WGSL fragment_depth extension", "Texture compression unaligned", "srgb-linear and display-p3-linear color spaces", snorm10-10-10-2 vertex format, and f16 on Linux/NVIDIA. The most recent transient-attachment item is still "Stricter validation for transient attachments" (149–150). The most recent external-texture item is still "Use texture view for externalTexture binding" (137). — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- **Electron releases:**
  - Stable 45.8.2 (17 Dec 2026), Chromium 156.0.8078.159, which confirms the prior notes' "Electron 45 = Chromium 156".
  - 44.13.3 (Chromium 152) and 43.10.1 (Chromium 150), same day.
  - Prerelease 46.0.0-beta.6 (17 Dec), Chromium 160.0.8195.45.
  - Nightly 47.0.0-nightly.20261215, Chromium 161.
  - — [releases.electronjs.org](https://releases.electronjs.org/)
- **Electron schedule:**
  - 45.0.0: stable 20 Oct 2026, M156, EOL 27 Apr 2027 (tentative).
  - 46.0.0: beta 7 Dec 2026, **stable 5 Jan 2027 (tentative)**, M160.
  - 47.0.0: stable 2 Mar 2027 (tentative), M164.
  - — [Electron schedule](https://releases.electronjs.org/schedule)
- **gpuweb status** (GitHub API, 2026-12-18) — [gpuweb #4109](https://github.com/gpuweb/gpuweb/issues/4109); [PR #6253](https://github.com/gpuweb/gpuweb/pull/6253); [#6279](https://github.com/gpuweb/gpuweb/issues/6279); [#6280](https://github.com/gpuweb/gpuweb/issues/6280); [#6289](https://github.com/gpuweb/gpuweb/issues/6289)
  - #4109 "View instancing": open, last updated 2026-06-09.
  - PR #6253 "add viewInstancing proposal": merged 2026-06-04, last touched 2026-09-22.
  - #6279 (`view_index` when `viewCount == 1`): open, updated 2026-09-15.
  - #6280 (render-bundle compatibility): open, updated 2026-09-15.
  - #6289 (interaction with future viewport/layer selection): open, updated 2026-06-16.
- **View-instancing proposal (draft, created 2026-04-29):**
  - feature `"view-instancing"`;
  - `GPURenderPassDescriptor.viewCount` (default 1), where view *i* writes layer `baseArrayLayer + i`;
  - attachments must be `2d-array` views with `arrayLayerCount == viewCount`;
  - WGSL `enable view_instancing;` with `@builtin(view_index)`;
  - limit `maxViewInstanceCount` (≥2 if supported);
  - "intentionally uses a dense viewCount rather than a sparse viewMask";
  - maps to `VK_KHR_multiview`, D3D12 `SV_ViewID` and Metal vertex amplification.
  - — [proposals/view-instancing.md](https://github.com/gpuweb/gpuweb/blob/main/proposals/view-instancing.md)
- **#4812 (layered rendering / vertex-selected array index):**
  - Open, milestone "Milestone 3", label `api-milestone-2-202502`, last comment 2026-08-26.
  - The 2026-04-01 WG meeting discussed up to 16 layers and 16 viewports, and suggested closing #4109 "in favor of a new bug about vertex amplification". #4109 is still open.
  - No browser implementation is mentioned.
  - — [gpuweb #4812](https://github.com/gpuweb/gpuweb/issues/4812)
- A July 2026 Khronos SIGGRAPH deck lists view instancing / "vertex amplification" as still in development. **[search summary]** — [Khronos WebGL & WebGPU SIGG26](https://www.khronos.org/developers/linkto/webgl-and-webgpu-sigg26)

### Inferences
- **No change to the 3 Dec WebGPU conclusions.** Multiview and layered rendering remain unavailable to Cleo (Electron 45/Chromium 156, and also Chromium 160 in Electron 46). Cube captures and multi-view batching remain one pass per face or view, or atlas plus `setViewport` (`techniques_and_cost.md` §10).
- **Electron 46 brings nothing render-target-specific.** It will bring the Chrome 157–160 items (64-bit atomic min/max is useful for a future visibility buffer, not for render targets).
- **Chrome cadence (inference).** Electron's schedule pairs M156→M160→M164 at roughly 8–10-week intervals, and Chrome's WebGPU posts now cover 2–4 milestones each. Chromium milestones seem to arrive faster than the old 4-week cadence. Verify before relying on milestone-to-date maths.
- **Unreal web export is a reference to watch.** Unreal 5.9's experimental WebGPU export means a major engine's scene-capture/RDG path now targets the browser. Its handling of captures, pooling and the canvas on WebGPU is a future reference, but its web-specific behaviour is undocumented so far.
- **Babylon #19297 and PlayCanvas's backbuffer-outside-frame warning** are fresh evidence that multi-camera ordering of clears and backbuffer access are common bug sources in WebGPU engines. Cleo should centralise clears and backbuffer acquisition in the graph.

### Gaps
- The current Chrome stable milestone on 2026-12-18 and the reason for the combined "157–160" post were not established.
- The second half of Godot 4.8's release page (about 30k characters) and the official Unreal 5.9 release notes were not read. Viewport, scene-capture or Media-Output changes in those releases may exist unseen.
- Unity 6.7 LTS's own what's-new page was not read. Render-graph or camera changes specific to 6.7 are unknown.
- Whether the Unity 7 beta/preview actually opened in December 2026 could not be confirmed. Sources conflict.
