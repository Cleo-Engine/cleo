# WebGPU / WGSL / Dawn features for compute-shader ray tracing and denoising: status as of December 2026

Scope note: the target runtime is Electron on Chromium/Dawn. Local evidence in this repo says Studio now runs **Electron 45.5.0 = Chromium 156**, which ships `dxcompiler.dll`, and Dawn uses DXC by default there ([local memory note, measured 2026-12-01](C:/Users/ariel/.claude/projects/d--Users-ariel-Projects-VGameDev-Cleo-Engine/memory/webgpu-fxc-cache-misses.md)). Every Chrome feature through "What's New in WebGPU (Chrome 155-156)" is therefore in scope for Electron 45. Anything I could not check this session is marked **[unverified]**.

---

## 1. Hardware ray tracing in WebGPU: definitive status

### Takeaway
No shipping WebGPU implementation exposes hardware ray tracing in December 2026. That holds for Chrome, Electron, Firefox and Safari. Standardisation only started in October 2026, when a WGSL ray-query proposal and an acceleration-structure proposal were accepted as gpuweb *proposals* (Milestone 3). Upstream Dawn has no ray-query code and no toggle or flag that enables it. The only Chromium route is a third-party patch set for Dawn, Tint and Blink: Vulkan only, rebuilt by hand for each Chromium release. wgpu (Rust/native) has a working but experimental `EXPERIMENTAL_RAY_QUERY`, and Firefox has prototype remoting work for it. For Electron today, ray tracing means a software BVH traversed in compute shaders.

### Cited findings
**gpuweb (standards body)**
- The umbrella issue "Ray Tracing extension" (#535) was opened 6 Jan 2020 and is still **open** under milestone "Milestone 4+" with labels api, large, question, wgsl — [gpuweb#535](https://github.com/gpuweb/gpuweb/issues/535)
- In that thread on 20 May 2024, Kangz said ray tracing "will take _a lot_ of time and effort", partly because useful ray tracing needs bindless resources — [gpuweb#535](https://github.com/gpuweb/gpuweb/issues/535)
- On 20 Oct 2025, kainino0x said a browser flag for ray tracing "won't happen until we have a specific design that we're hoping for people to start prototyping with". He said Dawn "has nothing" and suggested wgpu in native Rust apps for now — [gpuweb#535](https://github.com/gpuweb/gpuweb/issues/535)
- On 11 Nov 2026, Vecvec said the work has been split into separate issues for ray queries and acceleration structures (#11055/#11053), with proposal PRs #11056/#11054 — [gpuweb#535](https://github.com/gpuweb/gpuweb/issues/535)
- gpuweb#11055, "Add support for rayQuery to WGSL" (author dj2, opened 13 Oct 2026), is open with label wgsl, **Milestone 3**, project status "Proposal". At the WGSL meeting of 27 Oct 2026 the group **resolved to accept the document as a proposal**. It is a companion to #11054, which adds the `acceleration_structure` type and the API that creates them. Committee notes say RayQuery "will need substantial committee discussion" because the native features have many undefined behaviours and a portable subset must be found. The proposal also depends on the WGSL enums proposal — [gpuweb#11055](https://github.com/gpuweb/gpuweb/issues/11055)
- PR gpuweb#11056 "[wgsl] Add a ray query proposal" adds `proposals/ray_query.md` and was approved on 27 Oct 2026 by jimblandy as an accepted proposal. Proposed WGSL: types `acceleration_structure`, `ray_query`, `RayDesc` (origin, direction, t_min, t_max, mask) and `RayQueryFlags` (including skip-triangles and skip-AABB). Builtins include `rayQueryInitialize(tlas, flags, ray) -> ray_query`, `rayQueryRayTMin(q)`, `rayQueryRayTMax(q)` and `rayQueryProceed`. Metal is the hard case: it does not allow storing to a ray query, its cull mode is a single value rather than a bitmask, and triangle-skip is a compile-time template argument, so runtime flags lose the performance benefit. Open questions include whether flags are const/override/runtime, whether initialize takes a pointer, and how `rayQueryProceed` control flow is enforced — [gpuweb PR #11056](https://github.com/gpuweb/gpuweb/pull/11056)
- The gpuweb `proposals/` directory lists 25 proposal docs (bindless, atomic-64-min-max, subgroup-matrix, texel-buffers, immediate-data and others) but no ray tracing doc as of the snapshot I fetched. `ray_query.md` lives only in the open PR above — [gpuweb proposals dir](https://github.com/gpuweb/gpuweb/tree/main/proposals)

**Dawn / Chromium**
- Dawn's `dawn.json` feature-name enum has **no** entry for ray, acceleration structure, bindless-heterogeneous, int64 or cooperative-matrix. The only "experimental" compute-relevant entries are `chromium experimental subgroup matrix`, `multi draw indirect` (JS `chromium-experimental-multi-draw-indirect`) and `chromium experimental sampling resource table` — [dawn.json](https://github.com/google/dawn/blob/main/src/dawn/dawn.json)
- No toggle in Dawn's `Toggles.cpp` mentions ray tracing — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- **Third-party patch set** `willwaltz/webgpu-ray-tracing` adds a device feature `chromium-experimental-ray-query`, WGSL `enable chromium_experimental_ray_query;`, `GPUAccelerationStructure`, `device.createAccelerationStructure()`, `encoder.buildAccelerationStructure()`, `queue.writeAccelerationStructureInstances()` and `GPUBufferUsage.ACCELERATION_STRUCTURE_INPUT`. It is **Vulkan backend only** (`VK_KHR_acceleration_structure` + `VK_KHR_ray_query`); D3D12 and Metal get unreachable stubs. It targets Brave 1.97.59 (Chromium 155.0.8059.85) and is built as patches: `dawn.patch` touches 173 files and `chromium.patch` 34. The author says the Dawn patches must be ported by hand for each release and are "not hardened against hostile pages". Access is gated by a `--webgpu-ray-query-origins` switch — [willwaltz/webgpu-ray-tracing](https://github.com/willwaltz/webgpu-ray-tracing)
- That project's own measurements (RTX 4090, 1528x761, one frozen frame), hardware vs software: Clear Water 1.41 vs 1.76 ms, Koi 2.09 vs 2.91 ms, Kelp Forest 2.05 vs 2.37 ms, Anemone Reef 2.28 vs 2.49 ms. Rebuilding the acceleration structure costs about 0.28 ms per frame. During heavy water motion hardware is *slower*, so the app falls back to software tracing — [willwaltz/webgpu-ray-tracing](https://github.com/willwaltz/webgpu-ray-tracing)
- A user report in gpuweb#535 (Usnul, 7 Mar 2025) puts their software WebGPU ray tracer at about 4-8x slower than native RTX: "you can't approach hardware RTX performance inside of a shader, not on triangle and trees" — [gpuweb#535](https://github.com/gpuweb/gpuweb/issues/535)
- The 2020-era `dawn-ray-tracing` fork (maierfelix: DXR on D3D12, VK_KHR_ray_tracing on Vulkan) was an unofficial fork and is not maintained upstream — [gpuweb#535](https://github.com/gpuweb/gpuweb/issues/535); [maierfelix blog](https://maierfelix.github.io/2020-01-13-webgpu-ray-tracing/)

**wgpu (Rust) and Firefox**
- wgpu ray tracing is marked "🧪Experimental🧪": "may have major bugs ... expected to be subject to breaking changes". Feature flag `Features::EXPERIMENTAL_RAY_QUERY` enables both ray queries and acceleration structures. WGSL uses `enable wgpu_ray_query;` (and `enable wgpu_ray_query_vertex_return;`), types `ray_query` and `acceleration_structure`, and builtins `rayQueryInitialize`, `rayQueryProceed`, `rayQueryGenerateIntersection`, `rayQueryConfirmIntersection`, `rayQueryTerminate`, `rayQueryGetCommittedIntersection` and `rayQueryGetCandidateIntersection`. "Ray tracing pipelines are currently in development." — [wgpu ray_tracing.md v29](https://github.com/gfx-rs/wgpu/blob/v29/docs/api-specs/ray_tracing.md)
- wgpu changelog timeline:
  - v25.0.0 (2025-04-10): hit-triangle vertex return; AABB candidate intersections; BLAS compaction in hal.
  - v26.0.0 (2025-07-09): acceleration-structure limits; BLAS compaction in wgpu.
  - v27.0.0 (2025-10-01): `EXPERIMENTAL_RAY_TRACING_ACCELERATION_STRUCTURE` merged into `EXPERIMENTAL_RAY_QUERY`.
  - v28.0.0 (2025-12-17): new enable extensions `wgpu_ray_query` and `wgpu_ray_query_vertex_return`.
  - v29 (2026-03-18): "Metal backend now implements ray-tracing acceleration structures"; initial WGSL ray tracing *pipeline* support; HLSL ray query fixes (so DX12 is supported); TLAS binding arrays.
  - v30.0.0 (2026-07-01): SPIR-V output for ray tracing pipelines; procedural AABB BLAS; Metal ray queries switched to `intersection_query`; `max_buffers_and_acceleration_structures_per_shader_stage` = 29 on Metal.
  - Unreleased: `EXPERIMENTAL_RAY_TRACING_PIPELINES` and `wgpu_ray_tracing_invocation_reorder` (Vulkan `VK_EXT_ray_tracing_invocation_reorder`).
  - Source: [wgpu CHANGELOG](https://github.com/gfx-rs/wgpu/blob/trunk/CHANGELOG.md)
- Firefox: a prototype exposes wgpu's experimental ray queries in Firefox behind the pref `dom.webgpu.experimental-ray-query.enabled` — [ocularmagic/web-rayquery](https://github.com/ocularmagic/web-rayquery) (search snippet only). The gpuweb#11056 page links wgpu PR #11120 (25 Nov 2026), on remoting native ray queries for Firefox — [gpuweb PR #11056](https://github.com/gpuweb/gpuweb/pull/11056)
- Safari: I found no ray-tracing statement from Apple. Safari 26 shipped base WebGPU on macOS, iOS, iPadOS and visionOS 26 — [web.dev](https://web.dev/blog/webgpu-supported-major-browsers)

### Inferences
- **Electron/Chromium today:** no flag combination (`--enable-unsafe-webgpu`, `--enable-dawn-features=...`, `allow_unsafe_apis`) gives you ray queries, because upstream Dawn has no code for them. The only Chromium path is building a custom Chromium/Electron with a Dawn patch like willwaltz's. That would be Vulkan-only, which on Windows means forcing the Vulkan backend rather than D3D12, and it would mean maintaining the patch on every Electron bump. That is not realistic for a shipped engine.
- **Timeline signals:** the ray-query proposal is filed under Milestone 3, which is an improvement over the umbrella issue's "Milestone 4+". It is only an *accepted proposal*, with open portability questions (Metal flags) and a dependency on enums. Experience with subgroups suggests an experimental Chrome flag would come well before shipping: subgroups ran from an origin trial (Chrome 128) to shipping (Chrome 134), about 6 releases. Realistically I would not expect a Chromium experimental ray-query feature before late 2027, nor shipping before 2028. This is speculation.
- **Design implication:** a compute BVH tracer should follow WGSL's proposed ray-query shape (inline traversal, committed/candidate intersection, `RayDesc` with a mask) so it could later move to `rayQuery*` builtins with little rework. Hardware queries mostly help triangle-heavy scenes; the willwaltz numbers come from a specific water/globe scene and show only a 1.1-1.4x gap.

### Gaps
- I could not confirm the affiliations of dj2, jimblandy or teoxoy from the pages fetched. From background knowledge they are probably Google (Tint/WGSL), Mozilla and Mozilla, respectively **[unverified]**.
- No Apple or Mozilla position statement on ray queries was found on the fetched pages.
- I did not fetch gpuweb #11053/#11054 (the acceleration-structure API proposal), so the API shape for building BLAS/TLAS is unknown.

---

## 2. Subgroups (`subgroups`, `subgroup-size-control`, `subgroup_id`, `subgroup_uniformity`)

### Takeaway
Subgroups **shipped in Chrome 134**: feature `"subgroups"`, WGSL `enable subgroups;`. Related additions:
- Chrome 131: inclusive scans.
- Chrome 144: `subgroup_id`/`num_subgroups`, emulated on D3D.
- Chrome 145: `subgroup_uniformity`.
- Chrome 151-152: `subgroup-size-control` (`@subgroup_size(N)`).

All of these are in Electron 45 (Chromium 156). Firefox and Safari do not support subgroups. Subgroups are the main tool for fast reductions, scans, compaction and radix sort in compute.

### Cited findings
- Chrome 134 shipped `"subgroups"`, with `enable subgroups;` in WGSL. Builtin values are `subgroup_invocation_id` and `subgroup_size`, usable in compute and fragment shaders. Example builtin functions are `subgroupAdd()`, `subgroupBallot()`, `subgroupBroadcast()` and `subgroupShuffle()`, plus quad builtins. `GPUAdapterInfo` exposes `subgroupMinSize` and `subgroupMaxSize`. f16 works with subgroups when the device requests both `"shader-f16"` and `"subgroups"`. Google Meet measured a **2.3-2.9x speedup** over packed-integer-dot-product matrix-vector shaders on some devices during the origin trial — [Chrome 134](https://developer.chrome.com/blog/new-in-webgpu-134)
- History, from the Chrome post titles:
  - Chrome 125: "Subgroups (feature in development)"
  - Chrome 128: "Experimenting with subgroups" (origin trial)
  - Chrome 129: "Expanded subgroups support"
  - Chrome 131: "Inclusive scan built-in functions for subgroups"
  - Chrome 132: "Extended subgroups experimentation"
  - Chrome 133: "Experimental subgroup features cleanup"
  - Chrome 134: shipped
  - Source: [Chrome WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- Chrome 131 added `subgroupInclusiveAdd(value)` and `subgroupInclusiveMul(value)`. The exclusive variants already existed; the Chrome 134 sample uses `subgroupExclusiveMul()` — [Chrome 131](https://developer.chrome.com/blog/new-in-webgpu-131); [Chrome 134](https://developer.chrome.com/blog/new-in-webgpu-134)
- Chrome 144, WGSL `subgroup_id`: adds `subgroup_id` and `num_subgroups` builtins. Use `requires subgroup_id;` and detect with `navigator.gpu.wgslLanguageFeatures.has("subgroup_id")`. **On the D3D backend it is not native and is emulated.** `subgroup_invocation_id + subgroup_size * subgroup_id` reconstructs `local_invocation_index`, but subgroups may not be full — [Chrome 144](https://developer.chrome.com/blog/new-in-webgpu-144)
- Chrome 145, WGSL `subgroup_uniformity`: adds a subgroup scope to the uniformity analysis. The Intent to Ship was posted 15 Dec 2025, shipping enabled for all users — [Chrome WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news); [blink-dev I2S subgroup_uniformity](https://groups.google.com/a/chromium.org/g/blink-dev/c/ifPjq5LNyOA)
- Chrome 151-152, `subgroup-size-control`: request the feature, then use `enable subgroups; enable subgroup_size_control;` and `@subgroup_size(N)` on a compute entry point, e.g. `@subgroup_size(32) @workgroup_size(64,1,1)`. N must be a power of 2 within `[subgroupMinSize, subgroupMaxSize]`. Without the attribute, "the GPU driver picks the subgroup size dynamically". Intel contributed it. No benchmark numbers were given — [Chrome 151-152](https://developer.chrome.com/blog/new-in-webgpu-151-152)
- Chrome 153-154: `subgroups` is now enabled automatically when WGSL enables `subgroup_size_control` — [Chrome 153-154](https://developer.chrome.com/blog/new-in-webgpu-153-154)
- Dawn toggle `enable_subgroups_intel_gen9`: "Enables subgroups on Intel Gen9 by polyfilling subgroupBroadcast(f16)." Toggles `use_spirv_maximal_reconvergence` and `use_spirv_subgroup_uniform_control_flow` turn on the matching SPIR-V execution modes on Vulkan — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- Firefox and Safari (caniuse snapshot): Firefox does not support WebGPU subgroups (versions 2-156), nor does Safari iOS through 26.5. Chrome and Edge do — [caniuse wf-webgpu-subgroups](https://caniuse.com/wf-webgpu-subgroups). The 2025 Chrome subgroups Intent to Ship said Apple and Mozilla had signalled later support — [blink-dev I2S subgroups](https://groups.google.com/a/chromium.org/g/blink-dev/c/xteMk_tObgI)
- wgpu changelog notes: on Metal, 64-wide SIMD GPUs could lose lanes 32-63 in `subgroupBallot` (fixed, unreleased), and wgpu added a `SubgroupBallotFindBit` polyfill. Subgroup width can be 64 on some hardware — [wgpu CHANGELOG](https://github.com/gfx-rs/wgpu/blob/trunk/CHANGELOG.md)

### Inferences
- **BVH builds (LBVH/PLOC), radix sort and prefix sums:** `subgroupExclusiveAdd` plus `subgroupBallot`/`countOneBits` replace shared-memory Blelloch scans inside a subgroup, removing most barriers and workgroup-memory traffic. A one-sweep or decoupled-lookback radix sort typically needs only a workgroup-level pass across subgroups. Use `subgroup_id` and `num_subgroups` to index per-subgroup partial sums, but on D3D12 `subgroup_id` is emulated, so it costs extra ALU.
- **Ray compaction / wavefront queues:** `subgroupBallot` + `subgroupExclusiveAdd` (or ballot popcount) + one `atomicAdd` per subgroup cuts global atomic contention by the subgroup width (32x on NVIDIA, 32/64x on AMD).
- **Denoisers:** `subgroupShuffle`/`quad*` operations allow register-level neighbour exchange for small separable or à-trous taps and for variance reductions without workgroup memory. A-SVGF-style variance estimation and temporal reductions benefit.
- **Never hard-code 32.** The size varies (Intel 8-32, AMD 32/64, Apple 32, NVIDIA 32). Use `subgroup-size-control` to pin it where the adapter range allows, and keep a fallback path for subgroups that are not full.

### Gaps
- Per-backend coverage (D3D12 SM6.0 wave intrinsics, Vulkan subgroup ops, Metal SIMD-group functions) is not stated in Chrome's posts. Which adapters report `subgroup-size-control` (e.g. whether D3D12 can pin wave size, which needs SM6.6 `WaveSize`) was not found **[unverified]**.
- No published Chrome numbers specific to scans or radix sort were found.

---

## 3. Optional features and WGSL language extensions (catalogue)

### Takeaway
Everything useful for compute ray tracing and denoising up through Chrome 156 is shipped, except bindless (experimental, needs the unsafe flag), subgroup matrix (experimental), multi-draw-indirect (experimental) and 64-bit min/max atomics (Dawn experimental, Vulkan only). Request optional features explicitly, after intersecting them with `adapter.features`.

### Cited findings
Shipped versions and identifiers, from Chrome's posts and Dawn's `dawn.json`. API feature strings are hyphenated; WGSL enables/requires use underscores.

| API feature / WGSL extension | Shipped in Chrome | Notes | Source |
|---|---|---|---|
| `shader-f16` / `enable f16;` | 120 | WebLLM Llama2-7B on M1 Pro: about 28% faster prefill and 41% faster decode vs f32. Linux NVIDIA support added in Chrome 155-156 | [Chrome 120](https://developer.chrome.com/blog/new-in-webgpu-120), [Chrome 155-156](https://developer.chrome.com/blog/new-in-webgpu-155-156) |
| `float32-filterable` | 119 | "Filterable 32-bit float textures" | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `timestamp-query` (pass `timestampWrites`) | 121 | Quantised to 100 µs unless developer features are enabled | [Chrome 121](https://developer.chrome.com/blog/new-in-webgpu-121) |
| `packed_4x8_integer_dot_product` (WGSL language feature; `dot4I8Packed`, `dot4U8Packed`, DP4a) | 123 | Dawn toggle `polyfill_packed_4x8_dot_product` forces the polyfill | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news), [Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp) |
| `unrestricted_pointer_parameters` | 123 | | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `pointer_composite_access` ("syntax sugar for dereferencing composites") | 123 | | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `readonly_and_readwrite_storage_textures` | 124 (experimental from 118) | | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `dual-source-blending` | 130 | | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `clip-distances` / `enable clip_distances;` | 131 | | [Chrome 131](https://developer.chrome.com/blog/new-in-webgpu-131) |
| `float32-blendable` | 132 | From Chrome 134, blending 32-bit float textures *requires* it (the earlier implicit support was removed) | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news), [Chrome 134](https://developer.chrome.com/blog/new-in-webgpu-134) |
| `subgroups` | 134 | see §2 | [Chrome 134](https://developer.chrome.com/blog/new-in-webgpu-134) |
| `workgroupUniformLoad` on a pointer to an atomic | 137 | | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `core-features-and-limits` | 139 | | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `texture-formats-tier1` / `texture-formats-tier2` | 142 ("Texture format support capabilities extended") | Tier1: r16/rg16/rgba16 unorm/snorm become render, blend, MSAA and read-only/write-only storage; snorm8 becomes renderable; more formats get read-only/write-only storage. **Tier2: read-write storage access for additional formats** (implies tier1). The post's sample misspells it `"texture-format-tier1"` | [Chrome 142](https://developer.chrome.com/blog/new-in-webgpu-142) |
| `primitive-index` / `enable primitive_index;` | 142 | | [Chrome 142](https://developer.chrome.com/blog/new-in-webgpu-142) |
| `subgroup_id` (WGSL) | 144 | emulated on D3D | [Chrome 144](https://developer.chrome.com/blog/new-in-webgpu-144) |
| `uniform_buffer_standard_layout` (WGSL) | 144 | Uniform buffers use storage-buffer layout rules: no 16-byte array stride or padding | [Chrome 144](https://developer.chrome.com/blog/new-in-webgpu-144) |
| `subgroup_uniformity` (WGSL) | 145 | | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `texture_and_sampler_let` (WGSL) | 146 | Groundwork for bindless | [news index](https://developer.chrome.com/docs/web-platform/webgpu/news) |
| `linear_indexing` (WGSL): `global_invocation_index`, `workgroup_index` | 147-148 | | [Chrome 147-148](https://developer.chrome.com/blog/new-in-webgpu-147-148) |
| `immediate_address_space` (WGSL), `var<immediate>`, `setImmediates()` | 149-150 | see §5 | [Chrome 149-150](https://developer.chrome.com/blog/new-in-webgpu-149-150) |
| `subgroup-size-control` / `@subgroup_size(N)` | 151-152 | | [Chrome 151-152](https://developer.chrome.com/blog/new-in-webgpu-151-152) |
| `buffer_view` (WGSL): `bufferView<T>()`, `bufferArrayView<T>()`, `bufferLength()` | 153-154 | Type-punning a buffer and splitting it into logical sub-arrays | [Chrome 153-154](https://developer.chrome.com/blog/new-in-webgpu-153-154) |
| `swizzle_assignment` (WGSL) | 153-154 | | [Chrome 153-154](https://developer.chrome.com/blog/new-in-webgpu-153-154) |
| `fragment_depth` (WGSL) | 155-156 | Temporarily **disabled on all platforms** (Windows shader compile errors) | [Chrome 155-156](https://developer.chrome.com/blog/new-in-webgpu-155-156) |
| `texture-compression-unaligned` | 155-156 | | [Chrome 155-156](https://developer.chrome.com/blog/new-in-webgpu-155-156) |

- Dawn's core (untagged) feature list includes `indirect first instance`, `RG11B10 ufloat renderable`, `BGRA8 unorm storage`, `float32 filterable`, `float32 blendable`, `clip distances`, `dual source blending`, `subgroups`, `texture formats tier1/tier2`, `primitive index`, `texture component swizzle`, `subgroup size control`, `texture compression unaligned` and `atomic vec2u min max` — [dawn.json](https://github.com/google/dawn/blob/main/src/dawn/dawn.json)
- Chrome 140 deprecated and Chrome 143 removed the **read-only** storage texture usage for `bgra8unorm`. `bgra8unorm-storage` remains for write-only storage — [news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- Timestamp precision: Chrome quantises timestamps to **100 µs**. Enabling `chrome://flags/#enable-webgpu-developer-features` disables that. In native Dawn, disable toggle `timestamp_quantization` (on by default) and enable `allow_unsafe_apis`. Counters can occasionally reset and produce negative deltas. The feature `chromium-experimental-timestamp-query-inside-passes` (renamed from `timestamp-query-inside-passes` in Chrome 120) allows timestamps inside passes. `pipeline-statistics-query` was removed — [Chrome 120](https://developer.chrome.com/blog/new-in-webgpu-120); [Chrome 121](https://developer.chrome.com/blog/new-in-webgpu-121); [Developer features](https://developer.chrome.com/docs/web-platform/webgpu/developer-features)
- Dawn toggle `disable_timestamp_query_conversion`: "Resolve timestamp queries into ticks instead of nanoseconds." — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- Optional features must be requested at `requestDevice` after intersecting with adapter features. Requesting one the adapter lacks fails outright — [local memory note, webgpu-device-tier](C:/Users/ariel/.claude/projects/d--Users-ariel-Projects-VGameDev-Cleo-Engine/memory/webgpu-device-tier.md)

### Inferences
- **f16:** use it for denoiser feature buffers, history, moments and SH coefficients in registers and workgroup memory. That halves shared-memory pressure and doubles the tile that fits in 16 KiB; it can also double ALU rate on hardware with packed FP16. Keep BVH node bounds, ray origins and t values in f32.
- **`packed_4x8_integer_dot_product` / DP4a:** suits int8 ML-denoiser convolution inference (and quantised normals/albedo similarity weights). Subgroup-based matrix-vector beat DP4a by 2.3-2.9x in Meet's case.
- **Read-write storage textures:** let in-place à-trous or temporal passes skip ping-pong. In core WebGPU, read-write is only allowed for a small set of single-channel 32-bit formats **[unverified this session; from the spec]**. `texture-formats-tier2` widens that.
- **`buffer_view`:** packs BVH nodes, triangles and instance data into one storage binding with type-punned views. That reduces binding count against `maxStorageBuffersPerShaderStage` and lets a single 32-bit buffer hold mixed node layouts.
- **`uniform_buffer_standard_layout` and immediates:** reduce per-dispatch constant-buffer churn in wavefront loops.
- **Timestamps:** in Electron, add the developer-features switch for 100 µs-free timing during profiling only.

### Gaps
- I did not find ship versions this session for `indirect-first-instance`, `rg11b10ufloat-renderable` or `bgra8unorm-storage`. They predate Chrome 120 and are probably among the Chrome 113-era optional features **[unverified]**.
- The exact list of formats that tier2 makes read-write was not given in the Chrome 142 post.

---

## 4. Indirect dispatch, multi-draw-indirect, and the lack of async compute / multiple queues

### Takeaway
`dispatchWorkgroupsIndirect` is core WebGPU and the backbone of GPU-driven wavefront path tracing: a compute kernel writes the next dispatch size into an INDIRECT buffer, so the CPU never reads back. Multi-draw-indirect with a GPU count buffer exists only as `chromium-experimental-multi-draw-indirect` behind the unsafe flag. WebGPU still has a single `device.queue`, with no async compute and no multiple queues.

### Cited findings
- Chrome 131 added experimental multi-draw indirect (`chromium-experimental-multi-draw-indirect`). It **requires "Unsafe WebGPU Support"** (`chrome://flags/#enable-unsafe-webgpu`). Calls are `multiDrawIndirect()` / `multiDrawIndexedIndirect()` with a `GPUBufferUsage.INDIRECT` buffer — [Chrome 131](https://developer.chrome.com/blog/new-in-webgpu-131)
- Dawn's MDI doc gives the signature `multiDrawIndirect(indirectBuffer, indirectOffset, maxDrawCount, countBuffer, countOffset)`. Draws executed = min(maxDrawCount, count in countBuffer). Without `IndirectFirstInstance`, any draw with non-zero `firstInstance` is skipped. The doc names no backends — [Dawn multi_draw_indirect.md](https://github.com/google/dawn/blob/main/docs/dawn/features/multi_draw_indirect.md)
- In `dawn.json`, MDI is tagged `[dawn, emscripten]` (not upstream webgpu.h) with JS name `'chromium-experimental-multi-draw-indirect'` — [dawn.json](https://github.com/google/dawn/blob/main/src/dawn/dawn.json)
- Dawn experimental `BufferMapWriteExtendedUsages` (Chrome 153-154) allows `MapWrite` combined with other usages (not `MapRead`). It writes straight into a GPU-usable buffer, removing a staging copy on Vulkan and D3D12. Chrome 144 sped up `writeBuffer`/`writeTexture` by up to 2x — [Chrome 153-154](https://developer.chrome.com/blog/new-in-webgpu-153-154); [Chrome 144](https://developer.chrome.com/blog/new-in-webgpu-144)
- Toji's "Indirect Draws" best-practices article exists on toji.dev (not fetched in full) — [toji.dev best practices](https://toji.dev/webgpu-best-practices/indirect-draws)

### Inferences
- **Wavefront path tracing in WebGPU:** each bounce is generate → extend (BVH traversal) → shade, with compaction by subgroup ballot plus one atomic per subgroup into a queue counter. A tiny 1-thread kernel (or the last workgroup) then writes `ceil(count/WG)` into an indirect-args buffer, and the next kernel runs via `dispatchWorkgroupsIndirect`. Everything stays on one queue in one or more compute passes. Within a pass, Dawn inserts barriers between dispatches that touch the same writable resources, so overlap between independent dispatches is up to the driver.
- **No async compute:** you cannot overlap a denoiser or BVH refit with raster on a second queue. The workaround is to merge work into fewer, larger dispatches (persistent-thread or megakernel style) and to keep dispatches with no mutual hazards in the same pass, where the driver may overlap them.
- **MDI is only needed for raster G-buffer/visibility passes.** Unsafe-flag-only means it cannot be relied on in shipped Electron builds without `--enable-unsafe-webgpu`. Wavefront compute does not need it.

### Gaps
- No primary source fetched this session for the "single queue / no async compute" statement. It is well known from the WebGPU spec, where `GPUDevice.queue` is the only queue, but **[not re-verified]**. No gpuweb proposal for multiple queues turned up in the proposals listing.
- MDI backend mapping (D3D12 ExecuteIndirect, Vulkan `vkCmdDrawIndirectCount`, Metal) is not documented in the fetched Dawn doc.

---

## 5. Experimental and proposed features, Dawn toggles, and Electron switches

### Takeaway
The experimental features relevant here:
- **Subgroup matrix** (`chromium-experimental-subgroup-matrix`) exists on **Vulkan and Metal only (not D3D12)**.
- **Immediates** (push constants) **shipped** in Chrome 149-150 as `var<immediate>` + `setImmediates()`.
- **Bindless** first tier (`chromium-experimental-sampling-resource-table`) is behind `--enable-unsafe-webgpu` on Windows, Linux and Android, macOS "coming soon". It covers sampled textures and samplers only; storage buffers in tables are not implemented yet.
- **64-bit min/max atomics** (`atomic_vec2u_min_max`, `atomicStoreMin/Max` on `atomic<vec2u>`) are an accepted proposal, with experimental Dawn support on Vulkan.
- **Texel buffers** exist as Dawn-only types.

Dawn toggles can be forced from Electron with `--enable-dawn-features=` / `--disable-dawn-features=`. That has been proven locally with `use_dxc`.

### Cited findings
**Subgroup matrix (cooperative matrix, for ML denoisers)**
- API feature `chromium-experimental-subgroup-matrix` (requires `subgroups`); WGSL `enable chromium_experimental_subgroup_matrix;` (plus `enable f16;` for f16).
- Types: `subgroup_matrix_left<T,K,M>`, `subgroup_matrix_right<T,N,K>`, `subgroup_matrix_result<T,N,M>`. Builtins: `subgroupMatrixLoad`, `subgroupMatrixStore`, `subgroupMatrixMultiply`, `subgroupMatrixMultiplyAccumulate` and scalar add/sub/mul.
- Component types: f32, f16, u32, i32, u8, i8. Configurations are exposed on `GPUAdapterInfo.subgroupMatrixConfigs`.
- **Vulkan** support goes through `VK_KHR_cooperative_matrix`, which also requires `vulkanMemoryModel`, `subgroupSizeControl` and `computeFullSubgroups`. **Metal** support needs Apple7+ `simdgroup_matrix`, hard-coded to M=N=K=8 (f32→f32, f16→f16).
- **D3D12 is not supported.** "the experimental WaveMatrix feature was withdrawn", and a revised linalg proposal was posted in July 2025.
- Workgroup x size must be a multiple of `maxSubgroupSize`, and all calls must be in subgroup-uniform control flow.
- Source: [Dawn subgroup_matrix.md](https://github.com/google/dawn/blob/main/docs/dawn/features/subgroup_matrix.md)
- Dawn toggles include `metal_enable_tensors` ("Use Metal 4 Tensor Operations for subgroup matrix") and `vulkan_use_cooperative_matrix_robust_access` (skips clamping of subgroupMatrixLoad/Store when `cooperativeMatrixRobustBufferAccess` is supported) — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- A gpuweb proposal `subgroup-matrix.md` exists — [gpuweb proposals](https://github.com/gpuweb/gpuweb/tree/main/proposals)

**Immediates / push constants**
- Chrome 149-150 added WGSL extension `immediate_address_space` (`requires immediate_address_space;`), `var<immediate> x: T;` and pass-encoder `setImmediates(rangeOffset, data)`. `layout:'auto'` infers `immediateSize`. Described as "a fast path for tiny, highly dynamic variables"; large data stays in uniform/storage buffers — [Chrome 149-150](https://developer.chrome.com/blog/new-in-webgpu-149-150)
- Since Chrome 151-152, `setImmediates` validation errors throw `OperationError` — [Chrome 151-152](https://developer.chrome.com/blog/new-in-webgpu-151-152)
- Dawn has a `max immediate size` limit and `set immediates` on compute and render pass encoders — [dawn.json](https://github.com/google/dawn/blob/main/src/dawn/dawn.json)

**Bindless / resource tables**
- Brandon Jones, 6 Oct 2026: feature `'sampling-resource-table'`, exposed in Chrome as `'chromium-experimental-sampling-resource-table'`.
- API: `device.createResourceTable({ size })` and `resourceTable.insert(resource)`, which returns an index. The table is passed via a `resourceTable` field in the pass descriptor. WGSL fetches with `getResource<T>(index)`, e.g. `texture_2d<f32>` or `sampler`.
- Requires `chrome://flags/#enable-unsafe-webgpu`. Windows, Linux and Android; macOS "coming soon".
- **Heterogeneous tables** (any resource except uniform buffers) are "not implemented in Chrome yet".
- Memory example: a 2D-array approach for about 2,000 emoji at 256² needs about 2.6 GB up front, versus under 100 MB with bindless.
- Source: [toji.dev bindless](https://toji.dev/2026/10/06/webgpu-bindless.html)
- The Chrome 155-156 page carries a banner saying bindless is available for early experimentation on Android, Linux and Windows — [Chrome 155-156](https://developer.chrome.com/blog/new-in-webgpu-155-156)
- Dawn has `resource table` objects, `set resource table`, `pipeline layout resource table` and WGSL `sized binding array` (dawn-tagged). The `bind group layout entry` has a `binding array size` member — [dawn.json](https://github.com/google/dawn/blob/main/src/dawn/dawn.json)
- gpuweb proposals `bindless.md`, `bindless-filterability-validation.md` and `sized-binding-arrays.md` exist — [gpuweb proposals](https://github.com/gpuweb/gpuweb/tree/main/proposals)

**64-bit atomics**
- Proposal `atomic-64-min-max.md`: WGSL extension `atomic_vec2u_min_max`. It uses `atomic<vec2u>` as a u64 surrogate in **storage buffers only**. Builtins are `atomicStoreMin` and `atomicStoreMax`, which take an atomic pointer and a `vec2u` and return nothing.
- Backends: Vulkan `VK_KHR_shader_atomic_int64` / `shaderBufferInt64Atomics`; D3D12 SM 6.6 + `Int64ShaderOps`; Metal 2.4 macOS (Apple9 listed).
- Motivation: software rasterisation and virtual geometry (packed depth+ID max). Status: merged proposal (issue #5071, spec PR #5610).
- Source: [gpuweb atomic-64-min-max.md](https://github.com/gpuweb/gpuweb/blob/main/proposals/atomic-64-min-max.md)
- A Dawn commit added "experimental atomic_vec2u_min_max feature for vulkan" with no CTS tests yet and not in the official spec, though "the proposal has been accepted" — [Dawn commit f8bb650](https://dawn.googlesource.com/dawn/+/f8bb650b474fcec02e883472cf4e31abb5f02dcc)
- Dawn's feature enum lists `atomic vec2u min max` among core (untagged) features — [dawn.json](https://github.com/google/dawn/blob/main/src/dawn/dawn.json)
- Firefox tracks it in an optional-features meta bug — [Bugzilla 2073767](https://bugzilla.mozilla.org/show_bug.cgi?id=2073767)

**Texel buffers**
- Dawn has `texel buffer view`, `texel buffer binding layout/entry`, a `texel buffer` usage and WGSL `texel buffers` (dawn-tagged). There is also a gpuweb proposal `texel-buffers.md` — [dawn.json](https://github.com/google/dawn/blob/main/src/dawn/dawn.json); [gpuweb proposals](https://github.com/gpuweb/gpuweb/tree/main/proposals)

**Dawn toggles relevant to compute performance** (exact strings) — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- Compiler:
  - `use_dxc`: "Use DXC instead of FXC for compiling HLSL when dxcompiler.dll is available."
  - `d3d12_use_hlsl_2021`
  - `d3d12_dont_use_shader_model_66_or_higher`: caps D3D12 at SM6.5 on some Intel devices.
  - `fxc_optimizations`: "Enable optimizations when compiling with FXC". **FXC optimisations are off by default because FXC can miscompile.**
  - `d3d_skip_shader_optimizations`
  - `d3d_disable_ieee_strictness`
  - `emit_hlsl_debug_symbols`
- Robustness and validation:
  - `disable_robustness`: "Disable robust buffer access"
  - `skip_validation`: "Skip expensive validation of Dawn commands."
  - `allow_unsafe_apis`
  - `enable_integer_range_analysis_in_robustness`: uses integer range analysis to drop index clamps that cannot go out of bounds.
  - `vulkan_use_buffer_robust_access_2` / `vulkan_use_image_robust_access_2`: skip Tint's robustness transforms when VK_EXT_robustness2 is present.
- Zero-init and lazy clears:
  - `disable_workgroup_init`: "Disables the workgroup memory zero-initialization for compute shaders."
  - `use_vulkan_zero_initialize_workgroup_memory_extension`
  - `lazy_clear_resource_on_first_use`
  - `disable_lazy_clear_for_mapped_at_creation_buffer`
- Polyfills and transforms:
  - `disable_polyfills_on_integer_div_and_mod`
  - `scalarize_max_min_clamp`
  - `polyfill_packed_4x8_dot_product`
  - `vulkan_polyfill_switch_with_if`
  - `metal_use_argument_buffers`
- Debugging:
  - `dump_shaders`
  - `dump_shaders_on_failure`
  - `disable_symbol_renaming`
  - `use_user_defined_labels_in_backend`
  - `enable_immediate_error_handling`
- There is no `use_tint_ir` toggle (Tint IR is now the only path).

**Command-line switches (Chromium/Electron)**
- Chromium's `gpu_switches.cc` defines `enable-dawn-features` ("set the Dawn features (toggles) enabled when Dawn devices are created") and `disable-dawn-features` — [Chromium gpu_switches.cc](https://chromium.googlesource.com/chromium/src.git/+/HEAD/gpu/config/gpu_switches.cc)
- Dawn's debugging guide: toggles can be forced on the command line, comma-separated, e.g. `--enable-dawn-features=dump_shaders,disable_symbol_renaming` — [Dawn debugging.md](https://dawn.googlesource.com/dawn/+/HEAD/docs/dawn/debugging.md)
- Local proof in Electron: on Electron 31, `--enable-dawn-features=use_dxc` (with `dxcompiler.dll`/`dxil.dll` copied next to electron.exe) switched Dawn to DXC, confirmed by `CompileShaderDXC` trace events — [local memory note](C:/Users/ariel/.claude/projects/d--Users-ariel-Projects-VGameDev-Cleo-Engine/memory/webgpu-fxc-cache-misses.md)
- Chrome's "WebGPU Developer Features" (`chrome://flags/#enable-webgpu-developer-features`) disables the 100 µs timestamp quantisation and exposes non-standard adapter info: `driver`, `backend`, `type`, `d3dShaderModel`, `vkDriverVersion`, `powerPreference`, `memoryHeaps`. It also adds the `strictMath` shader-module option on Metal and D3D: when disabled, the compiler may treat -0 as +0, ignore NaN/Inf and use reciprocal multiplication. "Do not use these features in production." — [Developer features](https://developer.chrome.com/docs/web-platform/webgpu/developer-features); [Chrome 131](https://developer.chrome.com/blog/new-in-webgpu-131)
- "Unsafe WebGPU Support" (`chrome://flags/#enable-unsafe-webgpu`) gates `chromium-experimental-multi-draw-indirect`, `chromium-experimental-sampling-resource-table` and (with the developer flag) experimental `timestamp-query` in older versions — [Chrome 131](https://developer.chrome.com/blog/new-in-webgpu-131); [toji.dev bindless](https://toji.dev/2026/10/06/webgpu-bindless.html); [Chrome 120](https://developer.chrome.com/blog/new-in-webgpu-120)

### Inferences
- **Electron switches**, via `app.commandLine.appendSwitch(...)` before `ready`:
  - `enable-unsafe-webgpu`: experimental features (bindless sampling table, MDI, likely subgroup matrix).
  - `enable-webgpu-developer-features`: unquantised timestamps; dev builds only.
  - `enable-dawn-features=...` / `disable-dawn-features=...`: Dawn toggles.
  - The switch names mirror the chrome://flags entries **[the exact switch spellings `enable-unsafe-webgpu` and `enable-webgpu-developer-features` were not re-verified this session; `enable-dawn-features` was]**.
  - Electron has no Finch field trials, so features Chrome "progressively rolls out" by Finch run at their compiled-in default in Electron. Examples: integer range analysis for robustness, and Tint IR on D3D12, which has since completed in Chrome 141. Check with a trace or the toggles in adapter info.
- **Perf toggles worth A/B testing in Electron** (dev only; they disable safety):
  - `disable_robustness`: removes Tint's bounds clamping on every storage-buffer index, which matters in BVH traversal loops.
  - `disable_workgroup_init`: removes the zero-fill plus barrier at kernel start, which matters for shaders with large `var<workgroup>` arrays such as denoiser tiles or sort histograms.
  - `skip_validation`: reduces CPU encode cost, not GPU time.
  - `enable_integer_range_analysis_in_robustness`: the safe subset.
  - Shipping a game with `disable_robustness` removes out-of-bounds protection. Under Electron, the content is trusted first-party, so the risk is GPU hangs and TDRs rather than security, but a TDR on Windows still loses the device.
- **ML denoiser on Windows:** subgroup matrix is unusable on D3D12, the default Windows backend. Plan on `shader-f16` + subgroups + DP4a (`dot4I8Packed`) instead, or force the Vulkan backend.
- **Bindless matters for ray tracing:** a path tracer needs arbitrary material textures at hit points. Until bindless ships (sampling tables first, heterogeneous later), use texture atlases or 2D arrays, or `buffer_view` for packed data.

### Gaps
- Whether Chrome's release builds accept *every* toggle through `--enable-dawn-features` (e.g. `disable_robustness`, `skip_validation`), or block some, was not verified. Only `use_dxc` has been proven in Electron locally.
- Whether `chromium-experimental-subgroup-matrix` is exposed in Chrome/Electron without `--enable-unsafe-webgpu` was not found.
- How to force Dawn's Vulkan backend on Windows in Chrome/Electron (e.g. a `--use-webgpu-adapter`-style switch) was not verified.
- The default value of `maxImmediateSize` was not found in the fetched sources.
- Whether `atomic-vec2u-min-max` is exposed to JS in Chrome stable, and on which backends beyond Vulkan, was not found. I found no Chrome Intent to Ship.

---

## 6. Limits that constrain ray tracing, and requesting higher adapter limits

### Takeaway
The defaults are small for ray tracing:
- 128 MiB `maxStorageBufferBindingSize`
- 256 MiB `maxBufferSize`
- 8 storage buffers per stage
- 16 KiB workgroup storage
- 256 invocations per workgroup

Always read `adapter.limits` and request the adapter's values via `requiredLimits`, or you get the defaults. Browsers may report bucketed tier values rather than the true hardware limit.

### Cited findings
- Defaults from MDN:
  - `maxStorageBufferBindingSize` 134217728 (128 MiB)
  - `maxBufferSize` 268435456 (256 MiB)
  - `maxStorageBuffersPerShaderStage` 8
  - `maxStorageTexturesPerShaderStage` 4
  - `maxComputeWorkgroupStorageSize` 16384
  - `maxComputeInvocationsPerWorkgroup` 256
  - `maxComputeWorkgroupSizeX/Y/Z` 256/256/64
  - `maxComputeWorkgroupsPerDimension` 65535
  - `maxUniformBufferBindingSize` 65536
  - `maxBindGroups` 4
  - `maxBindingsPerBindGroup` 640
  - `maxSampledTexturesPerShaderStage` 16
  - `maxTextureDimension2D` 8192
  - Source: [MDN GPUSupportedLimits](https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits)
- To raise limits, read `adapter.limits` and pass `requiredLimits` to `adapter.requestDevice()`. "Browsers often report tier values rather than the exact GPU limit, to reduce fingerprinting", e.g. a 16384 limit may be reported as 8192 — [MDN GPUSupportedLimits](https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits)
- Chrome 120 ("Push the limits") raised the ceilings for `maxStorageBuffersPerShaderStage` (to 10), `maxColorAttachmentBytesPerSample` (to 64) and the inter-stage limits, and added `maxBindGroupsPlusVertexBuffers` (default 24) — [Chrome 120](https://developer.chrome.com/blog/new-in-webgpu-120)
- Other limit changes from the post titles: Chrome 126 increased `maxTextureArrayLayers`, Chrome 133 allows unknown limits to be requested as `undefined`, and Chrome 135 removed `maxInterStageShaderComponents` — [news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- Since Chrome 140, `requestDevice` consumes the adapter (one device per adapter) — [news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- wgpu on Metal: `max_buffers_and_acceleration_structures_per_shader_stage` defaults to 29, because Metal's buffer argument table is shared — [wgpu CHANGELOG](https://github.com/gfx-rs/wgpu/blob/trunk/CHANGELOG.md)

### Inferences
- **BVH and scene data size:** with the 128 MiB binding default, a large scene's triangles, BVH nodes and material data must be split across several bindings, or you request the adapter maximum (desktop D3D12/Vulkan adapters typically report far larger, up to about 2-4 GiB **[unverified]**). `buffer_view` lets one big binding host several logical arrays.
- **Binding pressure:** 8 storage buffers per stage, or 10 if requested, is tight for a wavefront tracer: rays, hits, queues, counters, BVH, triangles, materials, lights, plus the reservoir and denoiser history. Pack data with `buffer_view` and struct-of-arrays inside one binding.
- **Denoiser tiling:** 16 KiB of workgroup storage = 16×16 tile + 2-pixel apron of `vec4<f32>` (400 × 16 B = 6.4 KiB) plus moments. f16 doubles that headroom. Request a larger `maxComputeWorkgroupStorageSize` (32 KiB is common on desktop **[unverified]**).
- Request `maxComputeInvocationsPerWorkgroup` above 256 only if the adapter allows it. 256 is usually the sweet spot anyway.

### Gaps
- The actual `adapter.limits` values Chrome/Dawn report on D3D12, Vulkan and Metal (and the exact tier buckets Chrome uses) were not retrieved. webgpureport.org would have them but was not fetched.
- The spec's `maxImmediateSize` default and any 2026 limit additions were not confirmed.

---

## 7. WGSL/Tint compiler pitfalls for compute performance (D3D12 FXC vs DXC, robustness, zero-init, uniformity)

### Takeaway
On Windows the biggest pitfall is landing on **FXC**:
- It compiles very slowly, about 14x slower for this engine's shader set.
- Dawn runs it **with optimisations off** to avoid miscompiles.

Chrome has used DXC on SM6+ hardware since Chrome 121. Electron 45 ships `dxcompiler.dll` and uses DXC by default, which Electron 31 did not. Other costs Tint adds:
- robustness clamps on every buffer and array index (partly removed by integer range analysis);
- workgroup-memory zero-initialisation plus a barrier at every compute entry;
- the uniformity analysis, which rejects barriers and derivatives in non-uniform control flow.

### Cited findings
**DXC vs FXC**
- Chrome 121 switched to DXC on Windows D3D12 machines with SM6+ hardware, with "a 20% average increase in compute shader compilation speed compared to FXC" in initial testing — [Chrome 121](https://developer.chrome.com/blog/new-in-webgpu-121)
- `fxc_optimizations` is off by default because FXC can miscompile, so FXC output is unoptimised at the HLSL→DXBC stage — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- `use_dxc` applies "when dxcompiler.dll is available" — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- Local measurement, RTX 3060 (2026-12-01):
  - Electron 31.7.7 shipped only `d3dcompiler_47.dll`, so Dawn fell back to FXC.
  - FXC: 151 shaders took 154 s. DXC (with `--enable-dawn-features=use_dxc`): 147 shaders took 10.8 s cold.
  - Large shaders such as water (~30 s) and giRadiance (~26 s) missed Dawn's blob cache on every FXC launch, but did not under DXC.
  - Electron 45.5.0 (Chromium 156) ships `dxcompiler.dll` and Dawn uses DXC by default: cold about 18 s for 159-163 compiles, warm 6 compiles in about 1 s.
  - Screenshots were identical under FXC and DXC.
  - Source: [local memory note](C:/Users/ariel/.claude/projects/d--Users-ariel-Projects-VGameDev-Cleo-Engine/memory/webgpu-fxc-cache-misses.md); [local memory note, electron-45-upgrade](C:/Users/ariel/.claude/projects/d--Users-ariel-Projects-VGameDev-Cleo-Engine/memory/electron-45-upgrade.md)
- Chrome 136: Tint's new IR on D3D12 is "up to 10 times faster" translating Unity's WGSL to HLSL (rolled out progressively). Chrome 141: Tint IR is complete, with "up to seven times" faster internals on some platforms. Chrome 130 had separate "Shader compilation time improvements on Metal" — [Chrome 136](https://developer.chrome.com/blog/new-in-webgpu-136); [Chrome 141](https://developer.chrome.com/blog/new-in-webgpu-141); [news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- `d3d12_dont_use_shader_model_66_or_higher` caps SM at 6.5 on some Intel devices. That matters because SM6.6 is what 64-bit atomics and `WaveSize` need — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- wgpu added `Dx12Compiler::Auto` in v29, which uses DXC if available and falls back to FXC. This mirrors Dawn's DXC-if-present model — [wgpu CHANGELOG](https://github.com/gfx-rs/wgpu/blob/trunk/CHANGELOG.md)

**Robustness and bounds checks**
- Chrome 141 added integer range analysis to the WGSL compiler, "to reduce costly bounds checking", being rolled out progressively to become default on all platforms (issue 348701956). No numbers were given — [Chrome 141](https://developer.chrome.com/blog/new-in-webgpu-141)
- Dawn toggles: `enable_integer_range_analysis_in_robustness`, `disable_robustness`, and on Vulkan `vulkan_use_buffer_robust_access_2` / `vulkan_use_image_robust_access_2`, which hand robustness to the driver's VK_EXT_robustness2 instead of Tint clamps — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- Chrome 141: SPIR-V 1.4 on Vulkan (Android and ChromeOS first) for more efficient codegen — [Chrome 141](https://developer.chrome.com/blog/new-in-webgpu-141)

**Workgroup memory zero-initialisation**
- Tint's `ZeroInitWorkgroupMemory` transform inserts code at the top of each compute entry point that zeroes every `var<workgroup>`, followed by a workgroup barrier. The work is shared across invocations; a TODO says the array case could be optimised — [Tint zero_init_workgroup_memory.cc](https://dawn.googlesource.com/dawn/+/0a7364815ce9/src/tint/transform/zero_init_workgroup_memory.cc)
- The transform was enabled for all backends. The commit notes it "could probably be disabled for backends that support workgroup zeroing" — [Dawn commit 75db82c](https://dawn.googlesource.com/dawn/+/75db82c96bbfadd8e28cc2ecda0fe635324be988)
- A Windows AMD + DXC zero-init bug at workgroup size 1 was worked around by emitting explicit zeroing instead of `zeroinitializer` — [Dawn commit f5abb82](https://dawn.googlesource.com/dawn/+/f5abb823f98d0ab55b31b63453d46188b7f9e5a3)
- Toggles: `disable_workgroup_init`, and `use_vulkan_zero_initialize_workgroup_memory_extension` (uses `OpConstantNull` via VK_KHR_zero_initialize_workgroup_memory) — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)
- A Dawn perf test removed explicit app-side zero-init because "Tint adds code to initialize all the WGSL variables to 0". Function and private variables are zero-initialised too — [Dawn commit 60b0fa3](https://dawn.googlesource.com/dawn/+/60b0fa3239223bb0496fa85086af1f248a6f16f5)

**Other codegen notes**
- Chrome 133: "WGSL performance gains with discard" — [news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- Chrome 145's `subgroup_uniformity` extends the uniformity analysis with a subgroup scope. Subgroup-matrix calls must be in subgroup-uniform control flow (diagnostic `chromium_experimental.subgroup_matrix_uniformity` defaults to error) — [news index](https://developer.chrome.com/docs/web-platform/webgpu/news); [Dawn subgroup_matrix.md](https://github.com/google/dawn/blob/main/docs/dawn/features/subgroup_matrix.md)
- `strictMath: false` (developer features only, Metal and D3D) allows fast-math reassociation — [Chrome 131](https://developer.chrome.com/blog/new-in-webgpu-131)
- `vulkan_polyfill_switch_with_if` and `scalarize_max_min_clamp` exist as driver workarounds — [Dawn Toggles.cpp](https://github.com/google/dawn/blob/main/src/dawn/native/Toggles.cpp)

### Inferences
- **Traversal stacks in `var<private>` / function arrays:** a `array<u32, 32>` stack indexed dynamically gets (a) zero-initialised at function entry and (b) a bounds clamp on every push and pop. Most backends also place dynamically indexed arrays in scratch or local memory rather than registers.
  - Mitigations: keep the stack short (16-24 entries) with a short-stack or restart-trail fallback, or store the stack in `var<workgroup>` sliced per invocation. Use `u32` masks (stackless or bit-trail traversal), and compile-time-constant loop bounds so integer range analysis can drop clamps.
- **Workgroup zero-init** costs one pass over all `var<workgroup>` bytes plus a barrier per workgroup. For short kernels with big shared tiles (denoiser, sort histograms) that can be measurable. Size shared arrays tightly; `disable_workgroup_init` is the dev-only A/B lever.
- **Uniformity:** `workgroupBarrier()` inside a loop whose trip count depends on per-thread data (e.g. traversal) is rejected. Keep barriers in uniform control flow, use `workgroupUniformLoad` to broadcast loop conditions, and for wavefront designs avoid intra-workgroup sync in traversal altogether.
- **Windows packaging:** always ship `dxcompiler.dll`, which Electron 45 does. Never rely on FXC: it is about 14x slower to compile here and generates unoptimised code. This repo's `afterPack` guard already enforces that.
- **Metal and Vulkan:** Metal has no FXC/DXC split. Its compile time improved in Chrome 130, and it has specific toggles (`metal_fix_u32_div_mod`, `metal_polyfill_clamp_float`) that add instructions on Apple Silicon. On Vulkan, robustness can move to the driver (robustness2), which is generally cheaper than Tint clamps.

### Gaps
- I found no published measurement of Tint robustness overhead (percentage cost of bounds clamps) or of zero-init cost. Local A/B with the toggles is the only way to quantify it.
- No source was found on how Tint or the drivers place dynamically indexed private arrays (register vs scratch spill) for WebGPU specifically. The inference above rests on general GPU-compiler behaviour.
- Whether DXC output in Chrome is compiled with `-O3`, and which shader model Dawn targets by default on D3D12, was not found in the fetched sources.
