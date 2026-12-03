# Prior art: shipped/published real-time RT and GI systems (no hard RT dependency) and browser/WebGPU ray tracers

Scope note: these notes cover end-to-end system designs: what is traced, against what structure, at what resolution, how it is cached and denoised, and what it costs. Every cost figure carries its GPU/platform and resolution where the source gave them. Where a system depends on hardware RT (HWRT), its software fallback (if any) is noted. Several primary PDFs (Lumen SIGGRAPH 2022, PICA PICA / Ray Tracing Gems ch. 25, GIBS 2024, DDGI JCGT 2019, Radiance Cascades paper, CoD VRRT 2026) were downloaded and text-extracted with pdftotext. A few tables came out garbled, and where I had to reconstruct a table I say so.

---

## Q1. Production systems: what rays are traced, against what structure, at what resolution, which denoiser, and at what cost

### Takeaway
The production systems that avoid hard RT dependence all have the same shape. The G-buffer provides primary visibility. Secondary rays go through a cheap screen-space trace first, then march a coarse world-space proxy (global SDF clipmaps, sparse brick SDFs, voxel mips/occupancy, or heightfields). The hit is shaded by a lighting cache (surface cache / brick radiance cache / voxel radiance / surfels / probes) rather than by materials. Rays are traced from heavily downsampled probes (≈1/4 ray per pixel or less) and reused spatially and temporally. Typical shipped diffuse-GI budgets are 2-5 ms at 1080p on console-class GPUs (PS5 / XSX / RX 6900 XT / RTX 3080 class). Lumen's software path on PS5 costs 2.8 ms at 60 fps settings and 4.6 ms at 30 fps settings in an SDF-friendly scene.

### Cited Findings

#### UE5 Lumen (software RT = mesh SDF + global SDF + surface cache; HWRT optional)
- **Trace order:** screen traces first, using a stackless walk of the closest-HZB mips. Diffuse screen rays use half-resolution HZB. Rays that miss or pass behind a surface are handed to the next method, stepping back to the last unoccluded position so the hand-off does not leak. Screen traces fix SDF/raster mismatch (self-intersection) and give indirect shadows from skinned characters, which SWRT does not represent. Linear steps skip thin objects, so they leak. — [Lumen SIGGRAPH 2022 (Wright et al.)](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Mesh SDFs:** a sparse narrow band storing [-4,+4] voxel distance in 1 byte, with a mip hierarchy, page table and page atlas. Resolution is set by mesh size. They are generated offline with an Embree point query plus 64 rays per voxel for sign. Landscape is traced as per-component heightfields (raymarch to a zero crossing, then linear interpolation). — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Global SDF:** by default 4 sparse clipmaps of 256³, stored as virtual volume textures (bricks, [-4,+4] voxel narrow band in 1 byte). There is also a quarter-res non-sparse "coarse mip" for empty-space skipping, rebuilt by sampling plus a few Eikonal propagation steps. Farther clipmaps are updated less often (time-sliced) with per-clipmap LOD. Only modified bricks are recomputed, as a min-distance over culled objects. Tracing loops clipmaps from smallest to largest. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Detail vs global tracing:** "Detail Tracing" traces individual mesh SDFs for the first 2 m of each ray, then the Global SDF. Its cost is "extremely high" in kitbashed levels. "Global Tracing" (Global SDF only) is the engine default. The Lumen scene covers 200 m from the camera, extendable to 800 m. Beyond that only screen traces contribute. — [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- **Rejected alternatives:** ray tracing card heightfields directly had unreliable coverage and leaked. Runtime voxelization with voxel cone tracing was "leaky". 1-bit-per-voxel 8³ bit bricks were "surprisingly slow" even with a proximity map. All three led to the Global Distance Field. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Surface cache (hit shading):** meshes get "cards" (12 per static mesh by default). Cards are captured at runtime by rasterizing material attributes with orthographic cameras into 128×128 physical pages in a 4k×4k atlas. Cards ≥128² are split into pages and smaller cards are sub-allocated. Low-res pages are always resident around the camera for GI. High-res pages come on demand through ray-hit feedback. Lighting is computed into the cache and amortized over frames: 8×8 tiles in z-order, a 4-frame temporal jitter/accumulation, and a surface-cache payload of 20 bytes versus a full material evaluation. Far hits sample a voxel-lighting clipmap: 4 clipmaps of 64³, radiance per 6 axis directions, voxelized by tracing 6 rays per voxel. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf); skinned meshes get 6 cards around pre-skinned bounds with "fairly limited" coverage — [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- **Final gather:** a Screen Space Radiance Cache runs at 1/16 resolution in each dimension. Screen probes are 8×8 octahedral, placed uniformly but adaptively subdivided where geometry detail demands. A World Space Radiance Cache handles lighting beyond ~2 m: screen-probe rays are shortened and interpolate from world probes on a miss. The world cache uses a clipmap distribution, higher directional resolution and stable positions. Product importance sampling uses last frame's reprojected screen cache (falling back to the world cache at screen edges), with a whole threadgroup per probe. Filtering happens in radiance-cache space (a cheap 3×3 probe filter gives large spatial support). Temporal history is rejected by depth/normal difference instead of neighborhood clamp. A full-res integrate + temporal filter + "Contact AO" restores detail lost to downsampling. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Reflections:** VNDF/GGX importance-sampled rays, traced with the same pipeline, then temporal accumulation and a bilateral filter run only where variance or disocclusion is high (tonemapped weights to kill fireflies). This is based on Stachowiak's stochastic SSR work. Rough reflections reuse the screen radiance cache. By default only pixels with roughness < 0.4 trace dedicated reflection rays. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf); [Epic: Lumen Performance Guide](https://dev.epicgames.com/documentation/unreal-engine/lumen-performance-guide-for-unreal-engine)
- **Budgets:** console targets are 30 and 60 fps, with Lumen budgets (GI + reflections + volumetric fog) of 8 ms and 4 ms respectively at 1080p internal, upscaled by TSR to 4K. Each lower scalability level costs roughly half the level above. Swapping Lumen reflections for SSR saves ~1 ms on Xbox Series S. SWRT is "the fastest tracing method" and is recommended for games that cannot afford HWRT or as a fallback for GPUs without it. — [Epic: Lumen Performance Guide](https://dev.epicgames.com/documentation/unreal-engine/lumen-performance-guide-for-unreal-engine)
- **Measured costs (all 1080p internal, TSR to 4K; "High" = 60 fps, Global SDF only, no mesh SDF; "Epic" = 30 fps, 4× the final-gather rays per pixel of High):** — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - "Lumen in the Land of Nanite", SWRT (Global SDF only), PS5. High: surface cache 0.47 + final gather 2.07 + reflections 0.23 = **2.77 ms**. Epic: 0.93 + 3.46 + 0.24 = **4.63 ms**.
  - "Lyra", SWRT, PS5. High: 0.36 + 2.28 + 1.65 = **4.29 ms**. Epic: 0.66 + 4.74 + 3.30 = **8.70 ms** (full-res reflections). (Per-pass assignment reconstructed from a garbled extraction; the per-pass values sum exactly to the printed totals.)
  - "The Matrix Awakens", HWRT + Far Field, PS5. High: 1.03 + 3.05 + 2.30 = **6.38 ms**. Epic: 1.17 + 5.52 + 4.62 = **11.31 ms**.
  - "Lake House" archviz, HWRT, RTX 2080 Ti. Epic: 1.68 + 4.01 + 1.56 = **7.25 ms**. 1 rpp final gather: 1.68 + 8.01 + 1.56 = **11.25 ms**.
  - SW vs HW tracing passes, PS5 1080p. In Land of Nanite (~100 overlapping meshes at every point of the cave surface), HWRT final-gather tracing cost ≈10 ms versus ≈0.9 ms for Global SDF. Epic said that with HWRT they "could have never shipped". In Lyra (little overlap) and Matrix the SW and HW tracing costs were close (≈1.2-2.0 ms and ≈1.7-1.8 ms per tracing pass respectively), and HWRT with Far Field cost ≈2.1-2.5 ms. (Exact column assignment is approximate due to garbled table extraction.)
  - Matrix Awakens reflections on PS5: HWRT + Hit Lighting (full material evaluation) cost **11.54 ms** versus **2.44 ms** with surface-cache lighting, with little visual benefit because the skylight dominated.
  - Matrix Far Field: putting near and far geometry in one TLAS raised near-field traversal from 1.65 to 2.37 ms (a 44% penalty). Translating far-field geometry brought it to 1.77 ms near-field and 0.60 ms far-field.
- **Shipped budget anecdote:** in Fortnite Chapter 4, Lumen GI was downsampled to fit a four-millisecond budget. (This comes from a search-result summary; the page itself returned 403 to the fetcher.) — [Epic: Lumen in Fortnite Chapter 4](https://www.unrealengine.com/tech-blog/lumen-brings-real-time-global-illumination-to-fortnite-battle-royale-chapter-4)
- **SWRT limitations:** only static meshes, ISM/HISM and Landscape are in the SW scene (no skinned meshes), and there is no World Position Offset. Walls must be ≥10 cm thick to avoid leaks. Large single meshes self-occlude. Foliage needs a flag. SWRT requires SM6 and at least a GTX 1070-class GPU. — [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)

#### Godot SDFGI (Godot 4.0) and HDDAGI (proposed successor)
- **SDFGI:** cascades of SDF/voxel data. The nearest cascade uses a base cell size and each farther cascade doubles it. It needs no ray tracing hardware, was developed and tested on a GeForce 1060 at a stable 60 fps, and handles sharp and rough reflections. Dynamic objects receive GI but do not contribute to it, and static geometry must be marked "Static Bake". Walls must be thicker than one voxel at the relevant cascade or light leaks. An occlusion option costs a "small" amount. — [Godot blog: SDF-based real-time GI (2020)](https://godotengine.org/article/godot-40-gets-sdf-based-real-time-global-illumination/)
- **HDDAGI** (Hierarchical Digital Differential Analyzer GI, Linietsky, Dec 2023):
  - It is pitched as a drop-in replacement with "significantly faster base frame time", "an order of magnitude faster updates" (SDFGI drops frames while moving), less memory, less leaking and energy-conserving SH. Linietsky says SDFGI's SH code was buggy and not energy conserving.
  - Known issues: device lost on some Intel GPUs, sharp reflections wobble under TAA, corner darkening, and a DDGI-style octahedral VSM alternative that "leaks a lot more light".
  - PR #86007 was closed and superseded. A revival PR #119869 "Upgrade SDFGI to HDDAGI" is listed as open.
  - — [GitHub PR #86007](https://github.com/godotengine/godot/pull/86007); [GameFromScratch](https://gamefromscratch.com/godot-new-global-illumination-system-hddagi/)
- One secondary claim: a probe-tracing pass fell from ~2.4 ms to ~0.9 ms on a GeForce GTX 1650 with HDDAGI. This is a LinkedIn post relaying reduz's numbers and is unverified. — [LinkedIn post (secondary)](https://bd.linkedin.com/in/shoaibibnaomar)

#### AMD FidelityFX Brixelizer / Brixelizer GI (compute-only, no HWRT)
- **Brixelizer:** sparse distance fields in cascades. Each cascade is a fixed 64×64×64 voxel grid, so voxel size sets the cascade footprint. Voxelization creates voxel-triangle references. Per-frame update cost scales with the triangles voxelized that frame: static geometry is cheap, while dynamic/animated objects are re-voxelized every frame. Cascade-0 update cost fell significantly going from 0.3 to 0.6 voxel size but barely from 0.6 to 0.9. Using mesh LOD1 for voxelization reduced rebuild cost in a ~40M-triangle Toy Shop scene. — [GPUOpen: Introducing Brixelizer](https://gpuopen.com/learn/introducing-amd-fidelityfx-brixelizer/)
- **Versus DXR on an RX 7900 XTX:** for soft shadows Brixelizer was faster "for the majority of time" in Flying World and similar to DXR in Sponza. For AO with short rays it was faster at voxel size 3.0 in Flying World and similar in Sponza. For long AO rays in Sponza it was worse at voxel size 0.2 but ahead at 2.0. No ms values are given in text (charts only). The low-frequency SDF mismatches DXR (soft shadows hide this better than hard ones), and ray bias and tMin must be increased to avoid self-occlusion. — [GPUOpen: Introducing Brixelizer](https://gpuopen.com/learn/introducing-amd-fidelityfx-brixelizer/)
- **Brixelizer GI pipeline:** described as "a simplified implementation of AMD GI-1.0".
  - Because the SDF carries no material data, the system keeps a per-brick radiance cache (3D texture, R11G11B10, 4×4×4 texels per brick) filled from the previous frame's lit output. This gives multi-bounce "effectively for free".
  - Diffuse: screen probes spawned on depth pixels, 8×8 octahedral, traced through Brixelizer, projected to 2nd-order SH stored per brick, and resolved per pixel by projecting the nearest SH onto the G-buffer normal.
  - Specular: a quarter-res pre-trace finds hit brick IDs, then a full-res pass marches only those bricks.
  - Denoising: disocclusion mask, reprojection of probes and GI, temporal accumulation in probe interpolation, and a `BlurGI` spatial pass.
  - Outputs: RGBA16F diffuse and specular, composited like IBL.
  - Requirements: HLSL SM 6.6 and up to 24 cascade slots.
  - — [GPUOpen: Brixelizer GI manual](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/brixelizer-gi/)

#### AMD GI-1.0 / Capsaicin (HWRT primary; SDF hybrid tried)
- **Screen cache:** one 8×8 octahedral screen probe per 8×8-pixel tile (≈8 px spacing), filled over ~4 frames (¼ of the grid per frame), at a budget of ≈¼ sample per pixel at 1080p. Rays are redistributed adaptively, not increased. Importance sampling uses a CDF of reprojected luminance in LDS. Probes are projected to 3-band SH for interpolation. A persistent LRU "side cache" of evicted probes handles thin-geometry wobble. — [GI-1.0 (Boissé et al., arXiv 2310.19855)](https://ar5iv.labs.arxiv.org/html/2310.19855)
- **World cache:** a spatial hash grid (bucket hash plus fingerprint hash, linear probing) keyed by quantized position and ray direction, with distance-adaptive cell size. It uses 8×8 tiles with mips, EMA accumulation, and decay-to-free. A "ray length < cell size" bit hashed into the key fixes most leaking. The last frame's radiance is fed back for multi-bounce. — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
- **Tracing:** DXR 1.1 inline. A hybrid of hardware BVH and distance-field tracing was implemented, but "the speedup was not large enough to be the default". — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
- **Denoiser:** temporal accumulation plus an adaptive spatial filter whose radius depends on accumulated history. Short-range horizon-based SSAO/SSGI adds fine detail. — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
- **Costs at 1080p, ¼ spp, RX 6900 XT / RTX 3080 (tracing + caching/sampling + interpolation/denoise = total ms):** — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)

  | Scene | RX 6900 XT | RTX 3080 |
  |---|---|---|
  | Gas Station (99k tris) | 0.235 + 1.032 + 0.665 = **1.93 ms** | **1.91 ms** |
  | Flying World (267k) | **2.46 ms** | **2.33 ms** |
  | Kitchen #1 (1.4M) | **2.73 ms** | **2.98 ms** |
  | Kitchen #2 (9.0M) | 0.676 + 1.693 + 0.755 = **3.12 ms** | **3.43 ms** |

  - Ray traversal itself is only 0.13-0.68 ms; caching and sampling dominate.
  - Direct + indirect lighting: Kitchen 3.5 ms and Sponza 4.2 ms on an RX 6900 XT at 1080p.
  - Against UE5 Lumen in an Archviz scene (indirect only): Lumen with software traversal 2.6 ms versus GI-1.0 with hardware traversal 2.4 ms, with an incomplete integration.

#### EA SEED PICA PICA (2018) and Frostbite GIBS (2021 → shipped 2024)
- **PICA PICA hybrid pipeline:** raster G-buffer, then rays launched from G-buffer positions (no primary rays) for shadows, reflections, AO, transparency/translucency and GI.
  - Reflections: traced at half resolution (¼ ray per pixel) and reconstructed to full res with spatiotemporal filtering. The team initially combined them with SSR for performance, but "in the end we rely solely on ray traced reflections for simplicity and uniformity."
  - AO: 1-2 rays per pixel, max length 0.6 m, filtered.
  - Shadows: filtered with an SVGF-derived single-scalar filter.
  - GI: up to 250,000 surfels spawned from G-buffer coverage in 16×16 tiles, each path tracing one bounce per frame and reading the previous frame's surfels for further bounces (radiosity-like). Surfels apply to the screen like lights through a grid.
  - — [Ray Tracing Gems ch. 25 (Barré-Brisebois et al.)](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
- **PICA PICA timings at 1920×1080, Titan V (Volta, no RT cores) vs pre-release Turing (DXR):** — [Ray Tracing Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
  - Shadows at 1 / 2 / 4 / 8 / 16 spp: 1.48 / 2.98 / 5.89 / 11.53 / 23.54 ms on Volta versus 0.44 / 0.77 / 1.31 / 2.33 / 4.65 ms on Turing.
  - AO at 1 spp with 0.5 m / 2 m / 20 m rays: 1.67 / 2.18 / 2.50 ms on Volta versus 0.54 / 0.62 / 0.62 ms on Turing. At 16 spp: 26.6-40.0 ms versus 4.9-5.8 ms.
  - Reflections: 2.97 ms on Volta versus 1.45 ms on Turing.
  - Transparency & translucency: 0.47 versus 0.25 ms.
  - Surfel GI: 1.70 versus 0.35 ms (0.35 ms for 250k surfels).
  - Row/column assignment was reconstructed from garbled extraction and checked against the printed speed-up ratios: 3.3×, 5.0×, 2.0×, 1.9×, 4.8×.
- **GIBS (Global Illumination Based on Surfels):**
  - The 2021 average GPU time was 6-7 ms on PS5, too much for 60 fps Frostbite games.
  - The 2024 version uses surfels plus a DDGI-like clipmap probe system: octahedral irradiance at 6×6 (4×4 interior, 16 directions) and variance-depth at 14×14, ~1 KB per probe, 3 clipmaps, ≤100k probes in ≤100 MB.
  - Ray budget is ~100k rays per frame. Inline convolution needs ≥16 rays per probe, so only ~6k highest-priority probes are updated each frame, one clipmap level per frame.
  - Rays use inline tracing (DXR 1.1-style) with offline BLAS on some platforms. It is HWRT-only on current-gen consoles.
  - Shipped in College Football 25 (2024) and used in Skate.
  - — [GIBS 2024 (Apers, SIGGRAPH Advances)](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
- **GIBS 2024 costs:**
  - Skate fly-through on Xbox Series X at 1440p without upscaling, ≤200k rays per frame, ~100k live surfels, ~25k probes in 3 clipmaps:
    - non-RT compute 0.5 ms
    - applying surfels at quarter rate and upscaling to 1440p 0.5 ms
    - probe update 0.7 ms
    - surfel spawn + trace 1.64 ms
    - total ≈3.2 ms average (4 ms peak)
  - After offline BLAS, "rebraiding", ray shortening with fallback to probes, and shadow-map sampling instead of shadow rays: 2.5 ms average, never above 3 ms. Probes trace 34% less and surfels ~60% less.
  - College Football 25 has a 2 ms budget at 60 Hz, so GIBS converges during the 30 Hz pre-game and is frozen (apply only) during gameplay.
  - All of GIBS fits in 500 MB on Xbox Series S, including RT resources.
  - Ray binning stopped helping, but compaction by ray type still matters.
  - — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)

#### Activision / Call of Duty (HWRT; lessons on budgets and denoising)
- **History:**
  - Modern Warfare (2019) shipped RT local-light shadows on PC using per-light TLASes. A GPU "load balancer" (the RT equivalent of tiled light culling) let a denoiser track 4 shadow signals per pixel.
  - Black Ops Cold War traced and denoised at quarter res (1440p→720p). Pushing to 360p with variable-rate RT broke variance-based clamping.
  - For a 120 Hz / 60 Hz multiplayer game, "RT shadows and AO were nice, but they came with major performance penalty — and due to lower resolution of raygen/denoising, they were not even better than shadow maps 100% of the time."
  - RT reflections shipped on PC in 2025. RTGI is planned as a **hybrid RTGI + baked** solution for Modern Warfare 4. CoD previously shipped an 8×8 km battle royale at 1080p60 on PS4 with fully baked lighting.
  - — [Olejnik, "Variable Rate Ray Tracing in COD MW4", SIGGRAPH Advances 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)
- **VRRT's four pillars:**
  1. Supersampling where temporal history is invalid.
  2. Undersampling with temporal reconstruction where history is good.
  3. A load balancer that holds a fixed "average rays per pixel" budget, computed by a single-lane dispatch.
  4. Temporal gradients for dynamic-event detection, replacing variance clamping.
  - Modes include "quarter rate": one random ray per 2×2 quad, optionally VRS-weighted.
  - — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)

#### Embark kajiya (research renderer; HWRT, "RTX Off" fallback disables most features)
- **Total cost:** 1920×1080 renders in 8.4 ms on a Radeon RX 6800 XT. Per-pass (not explicitly tied to that GPU):
  - G-buffer ~1.15 ms
  - indirect diffuse ~2.3 ms
  - irradiance cache ~0.55 ms
  - reflections ~2.2 ms
  - sun shadows ~0.52 ms
  - SSAO ~0.17 ms
  - sky ~0.1 ms
  - — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- **Indirect diffuse (ReSTIR GI-style):** half-res. One pixel per 2×2 traces per frame (≈0.25 G-buffer rays + 0.25 shadow rays per pixel). Two spatial reuse passes (8 and 5 samples). Every third frame re-traces all reservoirs for validation. Then a temporal filter with box clamp, then TAA. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- **Irradiance cache:** 12 camera-aligned sparse 32³ clipmaps, ≤65,536 entries (usually <16k). Per entry: 4 rays + 4 validation rays + 16 accessibility rays. L1 SH. About 128k G-buffer rays + 384k shadow rays per frame. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- **Reflections and shadows:** reflections are half-res with temporal ReSTIR (M ≤ 8), ~0.31 rays per pixel, and quarter-res validation. Sun shadows are 1 rpp full-res with a modified FidelityFX Shadow Denoiser. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- **Hardware:** RTX / RX 6000 GPUs, or a GTX 1060 6 GB "slow: driver-emulated ray-tracing". Fallback is an "RTX Off" mode in which "most of its visual features are disabled". The project is archived. — [kajiya README](https://github.com/EmbarkStudios/kajiya)

#### Bevy Solari (wgpu; HWRT via inline ray queries; no software fallback)
- **Pipeline:** raster G-buffer (so the RT scene can use simplified proxy meshes), then ReSTIR DI (2 dispatches; 2 rays per pixel), ReSTIR GI (2 dispatches; 2 rays per pixel; one bounce, then a world-cache lookup), and a world cache (spatially hashed voxels, multi-bounce via self-sampling). Denoising is **DLSS Ray Reconstruction only**. Bevy 0.17 supports diffuse only, with no skinned meshes, alpha or transparency. — [JMS55: Solari in Bevy 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)
- **Costs on RTX 3080 at 1600×900 internal (DLSS-RR Performance to 3200×1800):** — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)

  | Pass | PICA PICA scene | Bistro | Cornell box |
  |---|---|---|---|
  | ReSTIR DI initial + temporal | 1.25 ms | 1.85 ms | |
  | ReSTIR GI initial + temporal | 0.37 ms | 2.75 ms | |
  | World cache sample lighting | 0.06 ms | 2.09 ms (scales with world size) | |
  | DLSS-RR | 5.75 ms | 6.29 ms | |
  | **Total** | **8.22 ms** | **14.55 ms** | **8.25 ms** |

  Light sampling was the biggest bottleneck, with DI initial sampling register-limited to 32 of 48 warps.
- **Bevy 0.19:**
  - A full update of every world-cache cell in Bistro costs 2.65 ms. Stochastic update of 40k random cells costs 0.47 ms, at the price of less reactive lighting.
  - Finest cell size went from 0.25 m to 0.15 m.
  - Leaks are reduced but not eliminated.
  - Pops appear at world-cache LOD boundaries.
  - Light trees, per-cell alias tables and ReGIR "were not worth their cost".
  - — [JMS55: Solari in Bevy 0.19](https://jms55.github.io/posts/2026-04-12-solari-bevy-0-19)
- **Ray-tracing path:** all RT goes through inline ray queries because wgpu lacks RT pipelines. The fetched summary said Solari needs an NVIDIA GPU, but that is probably driven by DLSS-RR. Treat the HWRT requirement as certain and vendor-exclusivity as tied to the denoiser. — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)

#### Tiny Glade (Pounce Light; custom Rust engine)
- **Primary-source detail is sparse.** h3r2tic (Tomasz Stachowiak, ex-SEED/kajiya) described the light-count update (32 → 32k lights at roughly the same cost):
  - ReSTIR reservoirs' stored light IDs are reused directly as "stochastic light culling".
  - Per-cell light caps randomly replace excess lights.
  - About 2.25 **screen-space** shadow rays per pixel (2 in evaluation + 0.25 inside ReSTIR).
  - Light trees were rejected because the lights are all small and similar; tiled culling was rejected because user-generated content can pile up lights.
  - — [h3r2tic Bluesky post (third-party mirror; via search summary)](https://bsky.atproto.gaycatgirl.sex/@h3r2tic.bsky.social/3lclort5v222a)
- An earlier lighting rewrite added "ray-traced global illumination" with light bouncing between objects. — [80.lv](https://80.lv/articles/tiny-glade-s-update-with-movable-clutter-multiple-lights-is-here)
- A talk titled "Rendering Tiny Glades With Entirely Too Much Ray Marching" exists, but only an aggregator listing was found (no speaker, venue or content). — [aggregator listing](https://irc.pcper.com/ray-marching.html)

#### Teardown (voxel ray marching in fragment shaders; OpenGL 3.3, no compute, no HWRT)
- **Geometry and primary visibility:** each object is a palette-indexed 3D texture whose mips act as a dense octree. Primary visibility rasterizes each object's OBB (back faces) and runs a modified voxel DDA in the fragment shader, front-to-back with a manual early-z against a copied depth.
- **World volume:** a 1252×128×1252 R8 texture packing 2×2×2 voxels per texel, for a 2504×256×2504 voxel grid (>200 MB per level, 3 mips). All lighting rays trace this volume, not the per-object models.
- **Lighting rays:**
  - AO: 2 cosine rays per pixel up to 24 units ("super sparse" trace).
  - Sun shadow: 1 jittered ray per pixel.
  - Local lights: 1 ray to a random point on the light per pixel.
  - Volumetrics: quarter res.
  - Reflections: 1 jittered ray per reflective pixel up to 32 units, reusing screen colour on hit.
- **Denoising:** irradiance uses a 12-tap Poisson bilateral spatial filter, reprojection with min/max clamp and a 50/50 blend. Specular is temporal-only.
- **No GI**: ambient is occlusion-based.
- **No frame timings published.**
- — [Montoya: Teardown breakdown](https://juandiegomontoya.github.io/teardown_breakdown.html)
- Shadows show "no noticeable lag even when the environment changes"; reflections use a coarse voxel map of finite resolution. — [Wittens: Teardown frame teardown](https://acko.net/blog/teardown-frame-teardown/)

#### CryEngine Neon Noir (2019; API/hardware-agnostic RT reflections built on SVOGI/Total Illumination)
- **Performance:** 1080p at 30 fps on a Radeon Vega 56 with full-resolution ray-traced effects. About 40 fps at 1440p with reflections traced at half resolution. Reports of 4K were a misreading. — [TechPowerUp](https://www.techpowerup.com/255320/cryteks-hardware-agnostic-raytracing-scene-neon-noir-performance-details-revealed); [Wccftech](https://wccftech.com/crytek-neon-noir-ray-tracing-demo-amd-rx-vega-56-30fps-1080p-nvidia-rtx-boost/)
- **Basis:** an upgraded Total Illumination (the voxel GI with five years of development), with ray-traced reflections "on all suitable surfaces". (Both pages returned 403 to direct fetch; this comes from search summaries of these press pieces.) — [TechPowerUp](https://www.techpowerup.com/255320/cryteks-hardware-agnostic-raytracing-scene-neon-noir-performance-details-revealed); [Wccftech](https://wccftech.com/crytek-neon-noir-ray-tracing-demo-amd-rx-vega-56-30fps-1080p-nvidia-rtx-boost/)

#### DDGI (Majercik et al. 2019; HWRT in the paper, but the tracer is pluggable)
- **Design:** probes on a uniform 3D grid. Each frame, n rays per active probe are blended into octahedral irradiance (RGB10A2) and depth/depth² (RG16F) maps, both 8×8 texels in the timed configuration, with 1-texel gutters and 4×4 alignment. Hysteresis α is 0.85-0.98. Chebyshev (variance) visibility on the depth moments prevents light and shadow leaks. — [DDGI, JCGT 8(2) 2019](https://jcgt.org/published/0008/02/01/)
- **Costs:** RTX 2080 Ti, 1920×1080, Greek Temple scene (876k primitives), 32×8×32 probes × 64 rays, **all probes updated every frame**:
  - Throughput was ~1.5-1.65 GRays/s.
  - The paper's contributions totalled "7 ms" (the abstract says 6 ms/frame), and the authors note that adaptive probe selection "would reduce this time considerably".
  - Probe count matters more than probe resolution.
  - — [DDGI, JCGT 2019](https://jcgt.org/published/0008/02/01/)

#### Radiance Cascades (Sannikov; shipped in Path of Exile 2)
- **Core idea:** the "penumbra condition". Angular resolution must rise and spatial resolution can fall with distance, so each cascade covers a radiance interval [a, b]. Probe spacing grows and the angular count per probe grows by the branching factor. Total memory is bounded by roughly that of cascade 0, and cost is independent of scene complexity. — [Radiance Cascades paper (Sannikov)](https://github.com/Raikiri/RadianceCascadesPaper)
- **PoE2 implementation:** a "flatland-like screenspace radiance cascade hierarchy" populated by screen-space ray marching, chosen because of PoE2's fixed camera. The march traces 4 rays at once and stores occlusion in a 128-bit bitmask. It runs **in 3 ms on a GTX 1050** to compute indirect light from a glowing character. Other measurements:
  - 2D "Radiant 2d": ~30 ms on an RTX 3060 at fixed, scene-independent cost.
  - 2 / 102 / 1002 particles all take ~12 ms.
  - A world-space 3D cascade experiment notes that full 3D grids "can be still prohibitively expensive".
  - — [Radiance Cascades paper](https://github.com/Raikiri/RadianceCascadesPaper)
- A third-party screen-space RC + visibility-bitmask reimplementation used 0.03-3.9 GiB depending on settings. Off-screen geometry cannot contribute or occlude, and upscaling causes artifacts at low settings. — [Chalmers MSc thesis 2025](https://odr.chalmers.se/items/9e42007a-bb60-440f-ba28-04410822758f/full)

#### Strolle (Bevy/wgpu; compute-only, no RT cores)
- An experimental ReSTIR DI/GI renderer built to see "how far we can go" on hardware without RT cores. It uses a BVH, an SVGF denoiser and no specular denoiser.
- It is "not optimized well towards higher resolutions": ~800×600 plus upscaling is recommended on non-high-end GPUs. No timings are published.
- It runs standalone via wgpu and targets Bevy 0.12.1 with a patched Naga. The repository was archived and abandoned in April 2025.
- — [Strolle README](https://github.com/Patryk27/strolle)

### Inferences
- **Hit shading is the bigger problem than traversal.** GI-1.0 spends 0.13-0.68 ms tracing versus 1.0-2.3 ms on caching and sampling. Lumen hit lighting cost 11.5 ms versus 2.4 ms with the surface cache on PS5. Every successful non-HWRT system shades hits from a cache (surface cache, brick radiance cache fed by last frame, voxel radiance, surfels, probes) instead of evaluating materials. A WebGPU engine should plan its lighting cache as carefully as its tracing structure.
- **A merged SDF wins when instances overlap.** Lumen's merged global SDF was ~10× cheaper than HWRT in the overlap-heavy Land of Nanite and roughly equal elsewhere, which suggests a merged-SDF/brick structure is a sound primary structure for a compute-only engine. It costs nothing per instance at trace time, at the price of over-occlusion and low-frequency mismatch.
- **Rough compute-traversal penalty.** PICA PICA's Titan V numbers come from a GPU without RT cores, so DXR there ran on compute shader cores (inference from Volta's architecture, consistent with kajiya's "driver-emulated ray-tracing" note for GTX parts). Compute-only BVH traversal ran ~2-5× slower than Turing HWRT for the same work: shadows 3.3-5.0×, AO 3.0-6.0×, reflections 2.0×, GI 4.8×. At ¼-1 rpp, compute BVH tracing of a mid-sized scene was still only ~1.5-3 ms per effect at 1080p on a 2017 high-end GPU.
- **Convergent budget.** Lumen High (2.8 ms PS5), GI-1.0 (1.9-3.4 ms), GIBS (2.5-3.2 ms XSX 1440p), PoE2 RC (3 ms GTX 1050) and the Fortnite 4 ms budget all suggest a target of **~2-4 ms for diffuse GI plus ~1-2 ms for reflections** at 1080p-class internal resolution on mid-range hardware.

### Gaps
- No primary per-pass millisecond figures were found for SDFGI or HDDAGI. The 2.4 → 0.9 ms (GTX 1650) number is second-hand.
- Brixelizer and Brixelizer GI timings exist only as charts (GPUOpen blog, GDC 2024 slides) and were not extractable as text. The GDC 2024 PDF was not read.
- Tiny Glade's GI architecture (structure traced, resolution, cost) could not be confirmed from a primary source. The "Entirely Too Much Ray Marching" talk content and speaker were not found.
- Neon Noir's technical breakdown (mesh vs voxel tracing split, BVH) is known only from press summaries. Crytek's own pages were not retrieved.
- The exact rays-per-pixel fractions for Lumen High/Epic did not survive PDF text extraction. Only "Epic = 4× High" is certain. By inference, the 16-px screen-probe spacing × 8×8 rays gives 64/256 = 1/4 rpp at default settings.
- EA "Halcyon" was not specifically researched beyond PICA PICA. No Activision software-RT fallback exists in the sources; CoD's RT is PC/HWRT-only.

---

## Q2. Which effects to ray trace first in a compute-only engine, with typical budgets

### Takeaway
The evidence ranks effects by value per millisecond:
1. **Diffuse GI through probes/caches** (2-4 ms; the biggest visual win; low frequency, so it tolerates coarse SDF/voxel tracing).
2. **Glossy/rough reflections from the same cache, plus SSR, plus a world-space fallback for mirrors** (~0.2-3.3 ms depending on how much of the screen is smooth).
3. **AO and soft shadows** (cheap per ray, but shadow maps and SSAO are hard to beat; even CoD found quarter-res RT shadows/AO "not even better than shadow maps 100% of the time").
4. **Path tracing** only as a progressive reference/preview mode.

### Cited Findings
- **Diffuse GI budgets:**
  - Lumen final gather on PS5 at 1080p: 2.07 ms (High) to 3.46 ms (Epic) in Land of Nanite and 2.28-4.74 ms in Lyra. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - GI-1.0: 1.9-3.4 ms at 1080p on RX 6900 XT / RTX 3080. — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
  - GIBS: 2.5-3.2 ms average on XSX at 1440p, against a 2 ms budget at 60 Hz in CFB25. — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
  - PoE2 radiance cascades: 3 ms on a GTX 1050. — [Radiance Cascades paper](https://github.com/Raikiri/RadianceCascadesPaper)
  - kajiya indirect diffuse ~2.3 ms plus irradiance cache ~0.55 ms (RX 6800 XT class, 1080p). — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- **Probe-only GI (DDGI-style):** about 7 ms with all 8k probes × 64 rays updated each frame on an RTX 2080 Ti. GIBS caps it at ~6k probes updated per frame (≥16 rays each) within a ~100k-ray budget, costing 0.7 ms on XSX. — [DDGI JCGT 2019](https://jcgt.org/published/0008/02/01/); [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
- **Reflections:**
  - Lumen reflections are 0.23 ms when there are no smooth materials and 1.65-3.30 ms in Lyra on PS5. Pixels with roughness < 0.4 trace dedicated rays; rougher ones reuse the GI cache. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - SSR instead of Lumen reflections saves ~1 ms on Series S. — [Epic: Lumen Performance Guide](https://dev.epicgames.com/documentation/unreal-engine/lumen-performance-guide-for-unreal-engine)
  - PICA PICA traced reflections at ¼ rpp: 1.45 ms on Turing and 2.97 ms on Volta (compute) at 1080p. — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
  - Neon Noir ran software RT reflections at 1080p30 on a Vega 56. — [TechPowerUp](https://www.techpowerup.com/255320/cryteks-hardware-agnostic-raytracing-scene-neon-noir-performance-details-revealed)
- **Shadows:**
  - PICA PICA 1-spp soft shadows: 0.44 ms on Turing and 1.48 ms on Volta (compute) at 1080p. — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
  - kajiya sun shadows at 1 rpp full res: ~0.52 ms. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
  - Brixelizer SDF soft shadows performed comparably to or faster than DXR on an RX 7900 XTX in larger scenes. SDF mismatches are hidden better by soft than hard shadows. — [GPUOpen Brixelizer](https://gpuopen.com/learn/introducing-amd-fidelityfx-brixelizer/)
  - Teardown ships 1 ray/pixel sun shadows and per-pixel local-light shadow rays against a voxel volume in fragment shaders. — [Teardown breakdown](https://juandiegomontoya.github.io/teardown_breakdown.html)
- **AO:**
  - PICA PICA 1-spp AO: 0.54-0.62 ms on Turing and 1.67-2.50 ms on Volta (compute), depending on 0.5-20 m ray length. — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
  - CoD: AO "is probably easiest RT feature to denoise… we don't really need SVGF just for AO." — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)
- **CoD's verdict on RT shadows/AO:** at quarter res they cost a "major performance penalty" and were "not even better than shadow maps 100% of the time". The studio prioritized reflections (shipped 2025), then hybrid RTGI. — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)
- **Path tracing as reference:**
  - CoD found that path tracing in a MW3 lobby photo mode "didn't add that much visual uplift" and abandoned it for releases, but kept the path tracer for lighting-artist tooling and reference. — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)
  - Lumen's 1 rpp archviz mode doubles final-gather cost (4.01 → 8.01 ms on an RTX 2080 Ti). — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Direct lighting with many lights:** Solari's ReSTIR DI costs 1.4-2.5 ms (initial + temporal + spatial) on an RTX 3080 at 1600×900. The author calls light sampling "the biggest bottleneck". — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)

### Inferences
- In a compute-only WebGPU engine with shadow maps and SSAO already in place, the highest-value first RT feature is **diffuse GI** traced against a coarse merged SDF/voxel structure, with hits shaded from a cache. It is low-frequency, so the structure's inaccuracy is tolerated, and it replaces baked lighting. Reflections that reuse the same structure (SSR first, SDF/voxel fallback, rough lobes from the GI cache) come second.
- Shadows and AO are comparatively cheap per ray, but their quality bar is set by shadow maps and GTAO. They make sense in a compute engine mainly as **short contact/soft area-light rays** on top of shadow maps, not as replacements. Teardown and Tiny Glade both use screen-space or voxel shadow rays as part of their look.
- Plan for a total RT budget of ~4-8 ms at 1080p internal on desktop-class GPUs, as Lumen does (4 ms at 60 fps, 8 ms at 30 fps). Expect a 2-5× compute traversal penalty versus HWRT based on the Volta/Turing comparison.

### Gaps
- No apples-to-apples measurement of compute-only BVH traversal in WGSL versus a native HWRT path was found in production sources. The Volta vs Turing comparison is the closest available.
- No published budget figures were found for software-RT contact shadows alone. Typical cost is inferred from the PICA PICA and kajiya per-ray figures.

---

## Q3. Browser/WebGPU prior art: performance, scene sizes, limitations

### Takeaway
Browser WebGPU has **no hardware ray tracing**: proposals for acceleration structures and WGSL ray queries were still open in the gpuweb group in 2026, and wgpu's ray queries are native-only and experimental. Every browser ray tracer therefore traverses a CPU-built BVH (usually three-mesh-bvh) in compute or fragment shaders. Existing work splits into progressive path tracers (three-gpu-pathtracer, Erichlof, academic OpenPBR tracer) that are not real-time GI, and real-time GI add-ons (three.js SSGINode / VXGINode, speedball-gi DDGI, Babylon IBL voxel shadows). Almost none publish frame-time figures.

### Cited Findings
- **Standards status:**
  - In 2026 the GPU for the Web CG/WG had open proposals: a WGSL ray query proposal (gpuweb#11056), an acceleration-structure proposal (gpuweb#11054, ~34 comments) and an "add acceleration structure creation" change (gpuweb#11053). No sign of acceptance was found. — [W3C GPU CG activity 2026](https://www.w3.org/groups/cg/gpu/activity/2026/)
  - wgpu marks acceleration structures and ray queries as experimental features, with RT pipelines still in development. — [wgpu ray tracing docs](https://wgpu.rs/doc/src/wgpu/documentation/extensions/ray_tracing.rs.html)
- **WebRTX (codedhead):** a Vulkan-RT-style API (ray-gen / hit / miss GLSL shaders and a shader binding table) implemented as a **pure compute shader**. The BVH is built on the host (Rust → WASM) and flattened for stackless GPU traversal. User shaders are parsed and merged into one "mega compute shader" (GLSL → SPIR-V via glslang.js → WGSL via naga), with recursion handled internally. There are no benchmarks, it was tested only in Chrome, and the spec is "unstable". — [WebRTX GitHub](https://github.com/codedhead/webrtx)
- **three-gpu-pathtracer (gkjohnson):** a progressive path tracer for three.js built on three-mesh-bvh. The current README says it "requires WebGPU" and uses WebGPU compute shaders, and calls the WebGPU path "not yet stable". It supports MeshStandard/MeshPhysical materials only, with MIS, area/spot/point/directional lights, a denoise/upscale demo and DoF. No timings are published. — [three-gpu-pathtracer README](https://github.com/gkjohnson/three-gpu-pathtracer)
  - One issue reports WebGPU compute ~20× faster than WebGL GPGPU on a normals test (not full path tracing; via search summary). — [three-gpu-pathtracer issue #547](https://www.github.com/gkjohnson/three-gpu-pathtracer/issues/547)
- **Erichlof THREE.js-PathTracing-Renderer:** a WebGL2 fragment-shader path tracer at 1 spp per frame with a custom denoiser. It becomes progressive when the camera is still (converging in ~500-3000 samples). Claims "30-60 FPS… even on your smartphone" for simple analytic scenes. The triangle BVH was "tested up to 800,000 triangles". A 734k-triangle terrain BVH ran "slightly above 20 fps" on a laptop. A heightmap grid of ~2.1M triangles ran nearly 60 fps on a Samsung phone. Some demos take up to ~10 s to compile. — [Erichlof README](https://github.com/erichlof/THREE.js-PathTracing-Renderer)
- **Academic WebGPU OpenPBR path tracer (Stucki & Ackermann 2024):** compute-shader path tracing over a CPU-built AABB BVH, with no denoiser and described as "not been optimized for performance". At 512×512, 100 spp, depth 5, in Chrome 126:
  - RTX 3080: 790 ms total (≈7.9 ms per spp) for 10.7k and 107k triangles, and 1,059 ms for 1.07M triangles.
  - Apple M1 Max: ~2.0-2.3 s.
  - CPU BVH build: 8-11 ms for 10.7k triangles, 42-45 ms for 107k, and 328-383 ms for 1.07M.
  - — [arXiv 2407.19977](https://arxiv.org/html/2407.19977v1)
- **Other WebGPU path tracers:**
  - gnikoloff/webgpu-raytracer: compute-shader BVH path tracer, loops instead of recursion, separate present pass. — [GitHub](https://www.github.com/gnikoloff/webgpu-raytracer)
  - rayfinder: Dawn/WGSL path tracer showing Sponza, with no timings. — [GitHub](https://github.com/nelarius/rayfinder)
  - EA's Gigi tool exports WebGPU demos including a "Tiny BVH" demo and path tracers (via search summary). — [Gigi WebGPU demos](https://electronicarts.github.io/gigi)
- **three.js real-time GI (WebGPU / TSL):**
  - SSGINode: a screen-space GI post-process (beauty + depth + normal inputs, Medium/High slice/step presets), merged in Sept 2025 based on a Unity SSGI component. Its author warned it "is an expensive effect", and a forum user found it too costly for large open worlds. — [three.js SSGINode docs](https://threejs.org/docs/pages/SSGINode.html); [three.js PR #31867](https://github.com/mrdoob/three.js/pull/31867); [three.js forum](https://discourse.threejs.org/t/global-illumination/91243)
  - VXGINode: a voxel cone-traced indirect diffuse + AO post-process node. — [three.js VXGINode docs](https://threejs.org/docs/pages/VXGINode.html)
- **speedball-gi (three.js WebGPU):**
  - Tracing: "BVH-traced DDGI" via three-mesh-bvh, with cascades (recommended only on Chromium) and round-robin probe revisits for large grids.
  - Caches: 6×6 octahedral diffuse/depth/rough caches and a 16×16 glossy cache for smooth materials, reusing the DDGI rays with no extra reflection rays.
  - Limitations: best for small-to-medium scenes, known light leaking, lighting fades in over several frames, approximate materials, and no performance numbers published. Runs on Chrome/Edge or Safari 26+.
  - — [speedball-gi README](https://cdn.jsdelivr.net/npm/speedball-gi@0.6.6/README.md)
- **Babylon.js:** 8.0 (March 2025) added IBL shadows (contributed by Adobe) computed by voxelizing the scene and tracing the voxel grid for environment-light occlusion. Higher voxel resolution gives sharper shadows at more cost and memory. Voxelizing from 3 axes improves quality. The WebGPU path differs from WebGL (tri-planar voxelization is WebGL-only). — [Babylon.js 8.0 announcement](https://blogs.windows.com/windowsdeveloper/2025/03/27/announcing-babylon-js-8-0/); [Babylon IBL shadow voxel renderer source](https://app.unpkg.com/@babylonjs/core@9.18.0/files/Rendering/IBLShadows/iblShadowsVoxelRenderer.pure.js)
- **Bevy Solari is wgpu but not browser-portable:** it requires hardware RT ray queries, which browser WebGPU lacks. — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)
- **Strolle** is wgpu, compute-only and runs without RT cores, but was abandoned in 2025 and recommended ~800×600 on non-high-end GPUs. — [Strolle README](https://github.com/Patryk27/strolle)

### Inferences
- **What the browser numbers say.** The only hard browser number (≈7.9 ms per spp at 512×512, depth 5, on an RTX 3080, unoptimized) puts naive per-pixel path tracing at roughly 60-70 ms per spp at 1080p. That is far outside a real-time budget and confirms that a WebGPU engine must use the probe/cache + downsampled-ray architecture (≤¼ rpp) that shipped engines use, and reserve per-pixel path tracing for a progressive reference mode.
- **Opportunity.** No browser system yet combines a world-space SDF/brick structure, a screen-probe final gather and a lighting cache (Lumen / Brixelizer GI / GI-1.0 style). Browser GI today is either screen-space only (SSGI, with off-screen failure), voxel cone tracing (leaky, per Lumen's experience), or BVH-traced DDGI (leaky, laggy).
- **Structure choice.** three-mesh-bvh is the de facto CPU BVH builder in the web ecosystem. A CPU build of ~330-380 ms for 1M triangles makes per-frame rebuilds of dynamic geometry impractical, which favours SDF/voxel structures with incremental updates (Lumen, Brixelizer), or a two-level BVH where only the TLAS is rebuilt.

### Gaps
- No frame-time benchmarks were found for three-gpu-pathtracer (WebGPU), speedball-gi, three.js SSGINode/VXGINode, Babylon IBL shadows or WebRTX.
- No 3D radiance cascades implementation in WebGPU with published performance was found. The 2D web demos known anecdotally were not verified.
- PlayCanvas and Google WebGPU sample RT demos were not researched in depth; nothing citable was found within budget.

---

## Q4. Hybrid techniques that reuse an existing raster pipeline

### Takeaway
Every successful system uses the **raster G-buffer as the primary hit** and traces only secondary rays. They also share the same set of reuse tricks:
- Screen-space trace first (HZB), then a world-space structure.
- Downsampled probes (screen probes every 8-16 px, or surfels, or world probes) instead of per-pixel rays.
- Hit shading from a cache, often last frame's lit output.
- Temporal amortization of cache updates on a fixed ray budget.
- Raster-friendly fallbacks (shadow maps instead of shadow rays at hits, SSR before RT reflections, SSAO for contact detail).

### Cited Findings
- **G-buffer as primary hit:**
  - PICA PICA launches shadow, AO and reflection rays from the G-buffer depth and normal, "eliminating the need for ray tracing of primary visibility". — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
  - Solari rasterizes the G-buffer "so the raytracing scene can use simplified proxy meshes". — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)
- **Screen trace first, world-space fallback:**
  - Lumen runs HZB screen traces first and hands off to SDF/HWRT at the last unoccluded point. Screen traces also cover geometry missing from the SW scene, such as skinned characters. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - kajiya's last spatial-reuse pass adds a short screen-space ray march (max 6 taps). — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
  - Teardown reflection hits on visible voxels reuse screen colour. — [Teardown breakdown](https://juandiegomontoya.github.io/teardown_breakdown.html)
- **Counterpoint:** PICA PICA initially combined RT reflections with SSR "for performance" but dropped SSR for "simplicity and uniformity". — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
- **Screen probes and radiance caches:**
  - Lumen: 1/16-res screen radiance cache with 8×8 probes, a world radiance cache for rays beyond ~2 m, and product importance sampling from last frame's cache. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - GI-1.0: 8×8 probes per 8×8 tile, ¼ of the grid per frame, plus a hash-grid world cache. — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
  - Brixelizer GI: screen probes, then brick SH irradiance cache, with specular brick pre-trace at quarter res. — [Brixelizer GI manual](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/brixelizer-gi/)
- **Last frame's lit output as hit radiance:**
  - Brixelizer GI fills its brick radiance cache from the previous frame's composited output, giving multiple bounces "effectively for free". — [Brixelizer GI manual](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/brixelizer-gi/)
  - GI-1.0 reprojects last frame's radiance, but notes this "only works when the reflector was visible in the previous frame". — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
  - PICA PICA surfels trace one bounce and sample the previous frame's surfels. — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
- **Probe caches on a small per-frame ray budget:**
  - GIBS: ~100k rays/frame, ≥16 rays per probe, ~6k prioritized probes per frame (moved probes high priority, probes seeing no geometry low), one clipmap per frame. — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
  - DDGI: hysteresis 0.85-0.98 and probe-subset updates recommended. — [DDGI JCGT 2019](https://jcgt.org/published/0008/02/01/)
  - Lumen time-slices global SDF clipmap updates and surface cache lighting (4-frame accumulation). — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Raster substitutes inside the RT pipeline:**
  - GIBS replaced shadow rays at secondary hits with shadow-map sampling. With ray shortening plus probe fallback this cut probe tracing by 34% and surfel tracing by ~60%. — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
  - Lumen adds full-res Contact AO to recover detail lost to the 1/16-res cache. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - GI-1.0 adds short-range horizon-based SSGI/AO. — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
- **Downsampled tracing and application:**
  - GIBS applies surfels at quarter rate (half res) with a cheap spatial upscale. A ReSTIR-based stochastic surfel apply was slower than the naive approach. — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
  - kajiya traces diffuse and reflections at half res with one pixel per 2×2 tracing per frame. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
  - CoD: quarter-rate RT (1 ray per 2×2 quad) plus a variable-rate load balancer to hold a fixed rays-per-pixel budget. — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)
- **Internal resolution plus temporal upscaling:**
  - Lumen runs at 1080p internal and TSR-upscales to 4K, judged better than running Lumen natively at 4K with low settings. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - kajiya: 1280×720 → 1920×1080 gives "an almost 2× speedup". — [kajiya README](https://github.com/EmbarkStudios/kajiya)

### Inferences
- **Reference architecture for a WebGPU engine.** Assuming an existing deferred or visibility-buffer raster pipeline:
  1. Raster G-buffer and HZB.
  2. Screen-space trace (HZB walk) for each secondary ray.
  3. On a miss, march a camera-centred sparse SDF/brick clipmap (Lumen Global SDF / Brixelizer style), built incrementally in compute.
  4. Shade hits from a world-space radiance cache fed by last frame's lit output and/or a cheaply relit card or voxel cache.
  5. Gather through 8×8 octahedral screen probes every 8-16 px (≈¼ rpp) with temporal and probe-space spatial filtering, plus SSAO/contact AO.
  6. Reflections: SSR, then the same SDF trace for roughness < ~0.4, with rougher pixels taking the probe cache.
- This maps well onto WebGPU compute (no RT cores needed) and has shipped precedent at ~3-5 ms on console-class hardware.

### Gaps
- No source quantified the share of rays resolved by screen traces before world-space fallback, so the savings of screen-first tracing are qualitative only.
- How Lumen's surface-cache card capture would translate to WebGPU (render-to-atlas cost per frame) was not measured in any source.

---

## Q5. Lessons learned and pitfalls

### Takeaway
The recurring failure modes are:
- **Light leaking** through thin walls and from coarse or quantized caches.
- **Temporal lag** from hysteresis and amortized updates.
- **Missing dynamic and skinned geometry** in precomputed SDF/BVH structures.
- **Foliage and alpha** (over-occlusion, self-shadowing, BVH overlap cost).
- **Overlapping instances** (a HWRT/BVH killer; harmless for merged SDFs).
- **Open-world scale** (clipmaps, far field, trace-distance limits).
- **Memory budgets** (≈100-500 MB class).

Every team spent most of its late-stage effort on cache robustness and denoising rather than on traversal speed.

### Cited Findings
- **Leaking (SDF):** a discrete SDF cannot represent detail thinner than a voxel. "Massive light leaks" were fixed by expanding distance fields by half a voxel diagonal and inserting a virtual surface after 4 voxels inside. That causes over-occlusion, which is acceptable for GI but not for reflections, where "we would prefer a bit of leaking". — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Content rules:** walls ≥10 cm, avoid one-sided meshes seen from behind, and use modular meshes rather than huge single meshes (self-occlusion). — [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- **Leaking (caches and probes):**
  - GI-1.0 hash cells can merge bright and dark events, and relaxed interpolation leaks. A ray-length bit in the hash key fixes most cases. — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
  - GIBS crowds sampled dark probes leaking through stadium stands until variance-depth attenuation was added. Over-conservative surfel ray offsets let rays escape outside in a garage, which leaked. — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
  - kajiya leaks on thin walls when outside irradiance votes reach inside; it ranks by lowest bounce index. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
  - HDDAGI's DDGI-style octahedral VSM variant "leaks a lot more light". — [GitHub PR #86007](https://github.com/godotengine/godot/pull/86007)
  - Solari's leaks are reduced but not eliminated. — [JMS55: Solari 0.19](https://jms55.github.io/posts/2026-04-12-solari-bevy-0-19)
- **Temporal lag versus stability:**
  - GI-1.0 chose biased shadow-preserving hysteresis, trading darkening for fast response. Disocclusion holes are handled by redistributing rays to empty tiles. — [GI-1.0](https://ar5iv.labs.arxiv.org/html/2310.19855)
  - kajiya's staggered validation leaves stale light for several frames, and disocclusions are noisy. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
  - Solari: slowing accumulation worsens trails behind moving lights, bright outlier voxels cause instability, and the DI temporal pass reuses last-frame visibility, so shadows lag one frame. — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)
  - CoD on AO lag near a character's shoes: "temporal lag from animated sky" can be ignored, but shadows and reflections cannot. — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)
- **Skinned and dynamic meshes:**
  - Lumen SWRT does not represent skinned meshes; screen traces supply character indirect shadows. Skinned meshes get only 6 cards (limited coverage), and HWRT pays a per-frame BLAS cost proportional to skinned triangles. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf); [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
  - Brixelizer re-voxelizes dynamic objects every frame. — [GPUOpen Brixelizer](https://gpuopen.com/learn/introducing-amd-fidelityfx-brixelizer/)
  - SDFGI's dynamic objects receive but do not contribute GI. — [Godot SDFGI blog](https://godotengine.org/article/godot-40-gets-sdf-based-real-time-global-illumination/)
  - Solari needs GPU-driven skinning first. — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)
  - PICA PICA surfels remember their spawning object and move with animated objects. — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
- **Foliage and alpha:**
  - SDF expansion "can completely prevent any light from" passing through foliage. Animated foliage self-shadows because precomputed SDFs do not animate; this is fixed with extra surface bias. Foliage quality is listed as future work. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - Recommended setting: disable reflection tracing on foliage (`MaxRoughnessToTraceForFoliage=0`). Grass and multi-layer kitbash overlap add HWRT cost. — [Epic: Lumen Performance Guide](https://dev.epicgames.com/documentation/unreal-engine/lumen-performance-guide-for-unreal-engine)
  - PICA PICA had no alpha-tested vegetation, so it never needed any-hit shaders. — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
  - AMD published a dedicated article on foliage in Brixelizer GI (not read). — [GPUOpen: Foliage in Brixelizer GI](https://gpuopen.com/learn/brix-foliage-gi)
- **Overlapping instances:**
  - HWRT traversal of ~100 overlapping meshes made Land of Nanite unshippable. Overlaying far-field geometry in one TLAS cost +44% near-field traversal. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
  - CFB25's heavy instance overlap with no LOD meshes made "every ray we trace expensive". — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
  - Detail (mesh-SDF) tracing is "extremely high" cost in kitbashed levels, so Global SDF is the default. — [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- **Open worlds:**
  - The Lumen scene extends 200 m (800 m max) for SWRT; Far Field (HWRT only) reaches 10 km using HLODs. — [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
  - Moving "static" actors invalidates the global SDF cache and can be very expensive. — [Epic: Lumen Performance Guide](https://dev.epicgames.com/documentation/unreal-engine/lumen-performance-guide-for-unreal-engine)
  - PICA PICA flags surfel LOD for "massive open-world games" as unsolved. — [RT Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
  - SDFGI's far cascades are coarser, and a Y-scale option trades vertical detail for range. — [Godot SDFGI blog](https://godotengine.org/article/godot-40-gets-sdf-based-real-time-global-illumination/)
- **Memory:**
  - GIBS: probes ≤100 MB (~1 KB per probe), and all of GIBS ≤500 MB on Xbox Series S. — [GIBS 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)
  - Teardown's world volume is >200 MB per level. — [Teardown breakdown](https://juandiegomontoya.github.io/teardown_breakdown.html)
  - Lumen stores SDFs as 1-byte narrow bands in sparse page atlases specifically because volumetric structures are "quite memory intensive". Avoid paying for both SDF and HWRT memory by disabling distance fields when HWRT is supported. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf); [Epic: Lumen Technical Details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- **Hit lighting:** full material evaluation at hits (Matrix Awakens, PS5) cost 11.54 ms versus 2.44 ms with the surface cache, for little visual benefit. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **Denoising is the long pole:**
  - CoD's talk "is just as much about denoising as it is about ray tracing". The team worried about denoising artifacts affecting multiplayer fairness. Variance clamping fails at very low ray rates, so they switched to temporal gradients. — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)
  - Lumen rejected per-pixel tracing plus a screen-space SVGF-style denoiser: it needs decorrelated rays, is expensive because it runs at full screen resolution, and fails on disocclusion. Hence screen probes. — [Lumen SIGGRAPH 2022](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)
- **ReSTIR fragility:**
  - Solari's GI Jacobian produced corner noise and inf values that spread across the screen. Subgroup-level spatial reuse caused tiling and was not portable. Workgroup-level reuse was 2× the cost and broke the denoiser through correlation. — [JMS55: Solari 0.17](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17)
  - kajiya: small bright emissives defeat ReSTIR, and biased reuse erodes micro-detail. — [kajiya GI overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- **Baked lighting is not always beaten:** CoD keeps hybrid RTGI plus baked lighting because the bake also amortizes direct lighting (static lights, infinite falloff residuals). — [Olejnik 2026](https://advances.realtimerendering.com/s2026/content/SIGGRAPH2026%20-%20Micha%C5%82%20Olejnik%20-%20Variable%20Rate%20Ray%20Tracing%20in%20COD%20MW4.pdf)

### Inferences
- **Design decisions for WebGPU.** A WebGPU engine should decide early:
  1. **Structure:** a merged SDF/brick clipmap. It is overlap-immune and incrementally updatable, at the cost of half-voxel expansion over-occlusion and foliage bias.
  2. **Dynamic and skinned objects:** screen traces only, or capsule/proxy SDFs, as Lumen does. Paying a per-frame re-voxelization (Brixelizer) or BLAS refit is the alternative.
  3. **Hit shading:** a cache, never full materials.
  4. **Denoising:** probe-space filtering at low resolution, rather than per-pixel screen-space SVGF, as the main GI denoiser.
- **Tunable ray budgets.** Ray-budget control (CoD's load balancer, GIBS's per-frame probe priority, GI-1.0's ray redistribution) keeps frame time flat. That matters even more in browsers, where GPU timing is coarse and device tiers vary widely.

### Gaps
- No source quantified light-leak rates or lag times. All evidence is qualitative or screenshot-based.
- Alpha-tested foliage handling in pure compute tracers (stochastic opacity in SDF/voxel structures) is described only for Lumen (bias) and Babylon (non-binary voxel opacity, from a release-note summary). The Brixelizer foliage article was not read.
