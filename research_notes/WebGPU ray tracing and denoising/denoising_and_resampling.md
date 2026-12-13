# Real-time denoising and sample reuse for 0.25-1 spp ray tracing, for WebGPU compute shaders

Scope: denoisers (SVGF family, NRD ReBLUR/ReLAX/SIGMA, AMD FidelityFX), per-signal tricks, ways to reuse samples before denoising (ReSTIR family, radiance caches), lower-rate tracing combined with upscaling and blue noise, ML denoisers, and open-source code with licenses. Every timing below names its GPU and resolution. Where a source left those out, the note says so.

## 1. Spatiotemporal denoisers: SVGF, A-SVGF, NRD (ReBLUR, ReLAX, SIGMA), AMD FidelityFX Denoiser, recurrent blur

### Takeaway
All production denoisers use the same core loop: reproject history with motion vectors and geometry tests, accumulate over time with an adaptive history length, filter spatially with edge-stopping weights from depth, normal, roughness and hit distance, and clamp history to reduce lag. Published costs for a full diffuse+specular denoise are about 2.5-3.3 ms at 1440p on an RTX 4080 (NRD) and 10 ms at 1080p on a 2016 Titan X Pascal (original SVGF). Shadow-only denoisers cost 0.25-0.6 ms. These are all compute passes and map onto WGSL. NRD's license is the main obstacle to porting its code directly.

### Cited Findings
**SVGF (Schied et al., HPG 2017)**
- Pipeline: demodulate primary albedo, then reconstruct direct and indirect lighting separately. After filtering, re-modulate, tonemap, and apply TAA — [SVGF preprint](https://cg.ivd.kit.edu/publications/2017/svgf/svgf_preprint.pdf)
- Temporal accumulation is an exponential moving average with α = 0.2. History is resampled with a 2x2 bilinear tap, and each tap is tested for depth, normal and mesh ID. Rejected taps' weight is redistributed. If no tap passes, a 3x3 search is tried to catch thin geometry such as foliage. If that also fails, the pixel is a disocclusion and history is discarded — [SVGF preprint](https://cg.ivd.kit.edu/publications/2017/svgf/svgf_preprint.pdf)
- Variance estimate: first and second raw moments of luminance are accumulated over time, and σ² = μ2 − μ1². When history is under 4 frames (after a disocclusion), variance is instead estimated spatially with a 7x7 bilateral filter driven by depth and normals — [SVGF preprint](https://cg.ivd.kit.edu/publications/2017/svgf/svgf_preprint.pdf)
- Spatial filter: 5-level edge-avoiding à-trous wavelet with a 5x5 kernel h = (1/16, 1/4, 3/8, 1/4, 1/16), giving a 65x65 effective footprint. The weight is w = wz·wn·wl: a depth term uses a screen-space depth-gradient plane, a normal term uses a power with σn = 128, and a luminance term is scaled by the 3x3-Gaussian-prefiltered standard deviation, with σl = 4 and σz = 1. Variance is filtered with squared weights and propagated to each iteration. The output of the first à-trous iteration becomes the color history — [SVGF preprint](https://cg.ivd.kit.edu/publications/2017/svgf/svgf_preprint.pdf)
- Cost: 4.4 ms average at 1280x720 (range 4.1-5.8 ms) and 10.2 ms at 1920x1080, about 200 MPixels/s, on an NVIDIA TITAN X (Pascal) with an OpenGL implementation. Cost scales linearly with resolution. Worst-case frames, such as a full-screen disocclusion, are about 50% slower because the spatial variance fallback runs more — [SVGF preprint](https://cg.ivd.kit.edu/publications/2017/svgf/svgf_preprint.pdf); the ~10 ms ±15% at 1080p figure also appears on [NVIDIA Research](https://research.nvidia.com/publication/2017-07_spatiotemporal-variance-guided-filtering-real-time-reconstruction-path-traced)
- Quality: about 10x more temporally stable than prior interactive filters, and 5-47% better SSIM against the reference — [NVIDIA Research](https://research.nvidia.com/publication/2017-07_spatiotemporal-variance-guided-filtering-real-time-reconstruction-path-traced)

**A-SVGF (Schied, Peters, Dachsbacher, HPG 2018)**
- Sets the temporal accumulation factor per pixel from sparse temporal gradients. Gradient samples come from forward-projecting previous-frame surface samples and re-shading them with the same random sequence, which uses part of the shading budget. The temporal filter costs about 2 ms at 1080p "on modern graphics hardware" (the GPU is not named in what I retrieved). It is the basis of Q2VKPT — [KIT project page](https://cg.ivd.kit.edu/atf.php); [HPG 2018 page](https://momentsingraphics.de/HPG2018.html)
- Stratification: the image is split into 3x3 strata, and one pixel per stratum is forward-projected (from an NVIDIA patent description, not the paper itself) — [USPTO patent](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12437371)

**ReBLUR, the NRD recurrent blur (Zhdan, GTC 2020)**
- Principles: one approach for both diffuse and specular, built on recurrent blur that uses only a few samples per blur pass. It reconstructs history hierarchically from mipmaps where history was discarded. Its blur radius adapts to the number of accumulated frames, and it tracks no temporal or spatial variance. The authors describe it as deliberately biased and "psycho-physical" — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)
- Recurrent blur: the spatial blur uses the previous frame's clean output as a "background", so spatial samples are spread over time. The slides give "30 FPS = 8 x 30 = 240 samples / sec" and say a Poisson disk of only 8 samples per pass works well — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)
- Pass order:
  - Pre-blur at constant radius, which removes outliers.
  - Accumulation with linear weights up to 32 frames. For specular, the accumulation speed is F(parallax, NoV, roughness).
  - Mip generation plus "history fix". The first 4 mips are built in a single pass in shared memory, and discarded regions are reconstructed from mip level = 4·(1 − normAccumFrames)·roughness.
  - Blur with an adaptive radius.
  - Post-blur, whose radius also grows when the history-vs-current intensity delta is high.
  - Temporal stabilization: a TAA-like filter with wider variance clamping that adds no lag.
  — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)
- Mip ladder for history reconstruction: mip 0 = 1 rpp, mip 1 = 4 rpp (2x2), mip 2 = 16 rpp, mip 3 = 64 rpp, mip 4 = 256 rpp (16x16). Mips are built for radiance and viewZ, and viewZ deltas weight the bilateral upsample — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)
- 2020 "preliminary" timings (ms):

  | GPU @ resolution | Diffuse | Specular | Sun shadow | Total |
  |---|---|---|---|---|
  | RTX 2060 @ 720p | 1.12 | 0.87 | 0.23 | ~2.2 |
  | RTX 2060 @ 1080p | 2.44 | 1.73 | 0.51 | ~4.7 |
  | RTX 2080 @ 1080p | 1.40 | 1.22 | 0.32 | ~3.0 |
  | RTX 2080 @ 1440p | 2.48 | 2.08 | 0.60 | ~5.2 |
  | RTX 2080 Ti @ 1080p | 0.99 | 1.04 | 0.24 | ~2.3 |
  | RTX 2080 Ti @ 1440p | 1.82 | 1.54 | 0.44 | ~3.8 |

  — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)
- The 2020 inputs were incoming radiance in SH (2x RGBA16f, packing SH.c1 + AO and SH.c0 + chroma + viewZ), ViewZ R32f, normal RGBA8, and 2D/3D motion. AO and SO come "free" in one channel as normalized hit distance = saturate(hitT / maxHitT) — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)

**NRD today (v4.18.1 README)**
- Three denoisers:
  - REBLUR, the recurrent-blur denoiser: diffuse/specular radiance, an "SH" variant that is actually Spherical Gaussian, diffuse/specular occlusion, and diffuse directional occlusion.
  - RELAX: À-trous-based and designed for RTXDI. Diffuse/specular radiance and SH(SG).
  - SIGMA: per-light shadows for infinite or local lights, plus shadows with translucency.

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- Performance on an RTX 4080 at 1440p native, with default settings, R10G10B10A2 normals and AREA_3X3 hit-distance reconstruction:
  - REBLUR_DIFFUSE_SPECULAR: 2.55 ms (3.40 ms in SH mode)
  - RELAX_DIFFUSE_SPECULAR: 3.25 ms (4.80 ms in SH mode)
  - SIGMA_SHADOW: 0.40 ms; SIGMA_SHADOW_TRANSLUCENCY: 0.45 ms
  - Anti-firefly overhead: +0-2% for REBLUR, +7-10% for RELAX

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- Memory, as working set / persistent:

  | Denoiser | 1080p | 1440p |
  |---|---|---|
  | REBLUR_DIFFUSE_SPECULAR | 148.12 / 88.88 MB | 262.56 / 157.50 MB |
  | REBLUR_DIFFUSE_SPECULAR_SH | 232.50 MB working set | 412.56 MB working set |
  | REBLUR_DIFFUSE_SPECULAR_OCCLUSION | 59.44 MB | — |
  | RELAX_DIFFUSE_SPECULAR | 168.94 MB | — |
  | RELAX_DIFFUSE_SPECULAR_SH | — | 540.06 MB working set |
  | SIGMA_SHADOW | 31.88 / 8.44 MB | 56.38 MB working set |

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- Required guides, which must contain no NaN or INF: IN_MV (2D, 2.5D or 3D), IN_NORMAL_ROUGHNESS (world-space normal and linear roughness) and IN_VIEWZ. Optional: IN_DIFF/SPEC_CONFIDENCE and IN_DISOCCLUSION_THRESHOLD_MIX. NRD needs non-jittered matrices. 2D motion vectors cause "massive history reset on moving objects", so 2.5D (2D motion plus viewZ delta) is recommended — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- HDR input should stay within [0, 250] because the internal pipeline is FP16 and RELAX tracks second moments (x² must fit in FP16) — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- History confidence, an optional [0, 1] gradient-based input, is "essential to preserve responsiveness". REBLUR applies it as historyLength *= lerp(confidence, 1, 1/(1+historyLength)), which feeds back into later frames. RELAX applies historyLength = min(historyLength, maxAccumulatedFrameNum·confidence) in the temporal pass only. Suggested sizing: maxAccumulatedFrameNum = accumulationPeriodInSeconds·FPS. "Fast history" (a short accumulation) is used for anti-lag, with maxAccumulatedFrameNum > maxFastAccumulatedFrameNum > historyFixFrameNum — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- ReLAX is described by NVIDIA as "an SVGF based denoiser using clamping to fast history to minimize temporal lag" — [NVIDIA NRD page](https://developer.nvidia.com/nrd). RTX Remix exposes fast-history lengths of 2 (diffuse) and 6 (specular) frames and 5 à-trous iterations by default — [RTX Remix docs](https://docs.omniverse.nvidia.com/kit/docs/rtx_remix/latest/docs/runtimeinterface/renderingtab/remix-runtimeinterface-rendering-denoising.html). NVIDIA has a patent on fast-history clamping — [US11783455](https://patents.google.com/patent/US11783455)
- Firefly guidance: "high-energy fireflies in the input signal should be avoided". The anti-firefly filter works only when the background signal is already confident — [NRD README](https://github.com/NVIDIA-RTX/NRD)

**AMD FidelityFX Denoiser 1.3 (shadows and reflections)**
- Shadow denoiser passes:
  - Prepare: packs the RT result into a 32-bit uint bitmask per 8x4 pixel tile. The pass can be skipped if the RT pass writes bitmasks directly.
  - Tile classification: local-neighborhood encoding, disocclusion mask and reprojection. A "larger than 1% depth error" triggers disocclusion, with a threshold that adapts to grazing angle.
  - Filter: a 3x edge-avoiding à-trous filter.
  - Optional TAA.

  History is clamped to the local mean ± 0.5·σ. A 17x17 variance kernel (radius 8) drops to 34 taps across two passes, and to 18 scalar loads with the bitmask. There is a variance boost when fewer than 16 temporal samples exist. The design targets at most 1 jittered shadow ray per pixel — [FidelityFX Denoiser manual](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/denoiser/)
- Reflection denoiser passes:
  - Tile classification.
  - Reprojection: disocclusion, variance, and an 8x8 radiance mip. The fast path uses mirror-parallax or MV reprojection, and a slow path runs only on edges.
  - Spatial: variance-guided, 15 samples in 7x7.
  - Temporal: history clipped with 9x9 Gaussian statistics.

  Inputs are a depth hierarchy, MVs, normals, roughness and ping-pong radiance and variance. The pass also supports variable-rate traversal (full rate for mirrors down to quarter rate for glossy) and temporal-variance-guided tracing — [FidelityFX Denoiser manual](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/denoiser/); [GPUOpen product page](https://gpuopen.com/fidelityfx-denoiser/)
- License MIT; DX12 and Vulkan; version 1.0 (Nov 2020), 1.1 (Apr 2021), 1.3 (Jun 2023). AMD publishes no ms figures for it — [GPUOpen](https://gpuopen.com/fidelityfx-denoiser/); [GitHub](https://github.com/GPUOpen-Effects/FidelityFX-Denoiser)

**Shipped-game reference points**
- Cyberpunk 2077 RT Overdrive uses RTXDI, NRD, SER and DLSS — [NVIDIA blog](https://blogs.nvidia.com/blog/2023/03/22/cyberpunk-2077-path-traced-visuals-gdc/). Chips and Cheese measured the whole path-tracing call at 26.37 ms on an Ada GPU in one scene, with no per-denoiser split — [Chips and Cheese](https://chipsandcheese.com/2023/05/07/cyberpunk-2077s-path-tracing-update/)
- Metro Exodus RT GI: a screen-space pre-trace, then ray tracing, then a "two-pass denoiser" (no ms published in what I found) — [4A GTC 2019](https://developer.download.nvidia.com/video/gputechconf/gtc/2019/presentation/s9985-exploring-ray-traced-future-in-metro-exodus.pdf)

### Inferences
- In a WGSL port, each à-trous iteration or ReBLUR stage is a separate dispatch, because WebGPU has no global barrier (see the Web-RTRT notes in section 6). SVGF's five à-trous dispatches plus temporal and variance passes, about 7 dispatches, are workable. ReBLUR's shared-memory mip generation can use `var<workgroup>` arrays.
- For a compute-traced WebGPU budget, ReBLUR-style recurrent blur (8 Poisson taps per pass, no variance tracking) costs less per pass than SVGF's 5x5 at five levels. It also degrades more gracefully at 0.5 rpp, given its history-fix mip ladder.
- NRD's numbers on an RTX 4080 at 1440p (about 2.5 ms for diffuse+specular) are an upper bound on how fast a WGSL clean-room port could run. WGSL without `shader-f16` or subgroups will likely be slower. This is untested.

### Gaps
- No published ms figures exist for the FidelityFX shadow and reflection denoisers.
- The A-SVGF GPU for the 2 ms figure was not named in what I retrieved.
- I found no per-pass millisecond breakdown for ReLAX, and no recent per-pass NRD breakdown on non-NVIDIA GPUs.
- Ray Tracing Gems II chapter text on ReBLUR was not retrieved.

## 2. Signal-specific tricks: albedo demodulation, diffuse/specular split, hit-distance-guided blur, shadow penumbra, AO, SH/SG

### Takeaway
Denoise lighting, not shaded color. Demodulate albedo, keep diffuse and specular apart at the primary (or PSR) hit, and send in-lobe hit distance so the denoiser can size kernels and reproject reflections. Shadows get their own cheap denoiser keyed by distance to the occluder. AO and SO are almost free as a channel of the radiance denoiser. SH/SG modes cost about 30-50% more and give back normal-map detail after a blurrier denoise.

### Cited Findings
- Albedo demodulation: SVGF divides out primary albedo (with per-layer albedos summed for layered materials), filters, then re-modulates. It filters direct and indirect separately — [SVGF preprint](https://cg.ivd.kit.edu/publications/2017/svgf/svgf_preprint.pdf). FSR Ray Regeneration takes diffuse and specular albedo inputs, sqrt-encoded by default — [FSR RR manual](https://gpuopen.com/manuals/fsr_sdk/techniques/denoising/)
- Diffuse and specular "must be separated at primary hit (or at secondary hit in case of PSR)". Recommended sampling is cos-weighted for diffuse and VNDF v3 for specular. At 1 rpp, probabilistic lobe selection per pixel uses samples better than a fixed 0.5/0.5 split, but it needs hit-distance reconstruction (3x3 or 5x5) and a non-zero pre-pass — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- hitT rules:
  - hitT must be in-lobe, non-negative, 0 for a skipped lobe, and must approach 0 at contacts.
  - It must exclude the primary hit distance.
  - It must not be divided by PDF.
  - Use the first-bounce distance only as a baseline.
  - Do not pass the hitT of a RIS/ReSTIR-chosen light sample, because it represents many potential reflections.
  - Ignore 0 hitT from ReSTIR in disocclusions.
  - For specular, use indirect hitT for both direct and indirect lighting. NRD mostly uses hitT to compute reflection motion vectors.
  - REBLUR wants hitT normalized via REBLUR_FrontEnd_GetNormHitDist.

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- Hit-distance blur radius (ReBLUR): f = hitDist / (hitDist + |Xv|), then blurRadius *= lerp(K·roughness, 1, f), with K in (0, 1). In words: reflections are sharper when the reflected surface is close. The kernel is anisotropic along the reflected GGX lobe and stretches more at grazing angles — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)
- Shadows (SIGMA):
  - Input is distance to the occluder, with the ray cast from the surface toward the light. ACCEPT_FIRST_HIT_AND_END_SEARCH must not be used, because it can return wrong long distances.
  - Encoding: NoL ≤ 0 → 0; hit → hit distance; miss → ≥ NRD_FP16_MAX.
  - Multiple lights can share one SIGMA_TRANSLUCENT_SHADOW pass by denoising the normalized ratio Σ(L·S)/ΣL with a luminance-weighted penumbra radius.
  - Setting maxStabilizedFrameNum = 0 gives a history-free per-light mode whose memory doesn't depend on the light count.
  - SIGMA benefits from blue noise with 4-8 animated frames, or a static pattern.

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- FSR Ray Regeneration's "dominant light visibility" signal takes hit distance plus light direction, emission and angular radius. It costs 0.36 ms at 1080p and 0.57 ms at 1440p on an RX 9070 XT — [FSR RR manual](https://gpuopen.com/manuals/fsr_sdk/techniques/denoising/)
- AO/SO: ReBLUR gets AO and SO "free" through a normalized-hit-distance channel. "SO only denoising = the simplest poor-man solution for IBL visibility" — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf). REBLUR_DIFFUSE_SPECULAR_OCCLUSION needs only 59.44 MB at 1080p, against 148.12 MB for the radiance variant — [NRD README](https://github.com/NVIDIA-RTX/NRD). SVGF reconstructs 1 spp AO close to a 4096 spp reference — [SVGF preprint](https://cg.ivd.kit.edu/publications/2017/svgf/svgf_preprint.pdf)
- SH/SG mode: NRD's "SH" variants are actually Spherical Gaussians. They add cost: 2.55 → 3.40 ms for REBLUR and 3.25 → 4.80 ms for RELAX on an RTX 4080 at 1440p. An application-side "resolve" step brings back macro detail and per-pixel jitter (re-jittering), and SH denoisers can use a looser lobeAngleFraction because the resolve restores detail. SG/SH resolve is the recommended quality recovery when running reduced-resolution or checkerboard denoising — [NRD README](https://github.com/NVIDIA-RTX/NRD). ReBLUR's 2020 version stored "SH.c0, chroma" in a YCoCg-like split (SH.c1 + AO in one RGBA16f, SH.c0 + chroma + viewZ in another) — [GTC 2020 slides](https://developer.download.nvidia.com/video/gputechconf/gtc/2020/presentations/s22699-fast-denoising-with-self-stabilizing-recurrent-blurs.pdf)
- GI-1.0 stores probe radiance in 8x8 octahedral atlases and computes irradiance from L2 (3-band) SH — [GI-1.0 paper](https://ar5iv.labs.arxiv.org/html/2310.19855). kajiya converts its irradiance cache to L1 SH for sampling — [kajiya gi-overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- Hair and strands: sub-pixel geometry makes the normal guide itself noisy. NRD recommends replacing geometry normals in the guide and offers a strandMaterialID — [NRD README](https://github.com/NVIDIA-RTX/NRD)

### Inferences
- A minimal WebGPU G-buffer contract for any of these denoisers:
  - linear viewZ (R32F)
  - octahedral normal + linear roughness (+ materialID)
  - 2.5D motion (RG16F + viewZ delta)
  - diffuse and specular albedo for demodulation
  - per-signal RGBA16F radiance with normalized hitT in A
  - for shadows, a single R16F distance-to-occluder channel

  Defining these early keeps an NRD-style, FidelityFX-style or ML denoiser swappable.
- Packing the shadow mask as a 32-bit bitmask per 8x4 tile (FidelityFX) suits compute tracers that run one 32-thread wave per tile. It cuts bandwidth a lot for 1-bit visibility.

### Gaps
- I did not retrieve NRD's exact SG encoding or the YCoCg details of the current version. The 2020 slide layout is the only source on encoding.
- No quantitative AO-denoiser comparison came up.

## 3. Sample reuse before denoising: ReSTIR DI/GI/PT (GRIS), world-space ReSTIR, radiance caches (SHaRC, NRC, GI-1.0, surfels/GIBS)

### Takeaway
ReSTIR cuts variance per ray by orders of magnitude, but it adds spatially and temporally correlated noise ("blobs"), which denoisers read as signal. A radiance cache, whether hash grid, probes or surfels, ends paths early and stabilizes disocclusions. NVIDIA's NRD docs call a cache "highly recommended". Costs range from about 2-3 ms for a full GI-1.0 at 1/4 spp on an RX 6900 XT, to 8-18 ms extra for ReSTIR GI on an RTX 3090 at 1080p, to 12.6-21.4 ms for ReSTIR PT Enhanced on an RTX 5880 Ada at 1080p. Hash-grid caches need roughly 40-64 bytes per cell, about 160-256 MiB for 2^22 cells.

### Cited Findings
**ReSTIR DI (Bitterli et al., SIGGRAPH 2020)**
- Up to 3.4 million dynamic emissive triangles in under 50 ms per frame, with at most 8 rays per pixel. "Zero Day" renders in 15 ms and "Amusement Park" in 50 ms at 1920x1080, and the carousel takes 42 ms without denoising. Equal-error speedup is 6-60x unbiased and 35-65x biased, implemented with DXR on RTX — [NVIDIA ReSTIR PDF](https://developer.download.nvidia.com/devblogs/ReSTIR.pdf); [NVIDIA Research](https://research.nvidia.com/labs/rtr/publication/bitterli2020spatiotemporal). The specific GPU was not confirmed in what I retrieved.

**ReSTIR GI (Ouyang et al., HPG 2021)**
- The UE4 implementation adds 8-18 ms per frame at 1080p on an RTX 3090. The 1-spp path-traced baseline before denoising is 8.0 ms on the same GPU — [NVIDIA Research](https://research.nvidia.com/publication/2021-06_restir-gi-path-resampling-real-time-path-tracing); [EG diglib](https://diglib.eg.org/handle/10.1111/cgf14378) (numbers from the paper abstract and caption, via search snippet)

**ReSTIR PT / GRIS (Lin et al., SIGGRAPH 2022)**
- Equal-time comparison at 80 ms, 1920x1080 (Figure 1). MAPE on Carousel: path tracing 1.63, ReSTIR GI 0.45, ReSTIR PT 0.39 — [GRIS paper](https://graphics.cs.utah.edu/research/projects/gris/sig22_GRIS.pdf). The original prototype ran at 40-80 ms per frame on an RTX 3090, as cited by the 2026 follow-up — [ReSTIR PT Enhanced PDF](https://research.nvidia.com/labs/rtr/publication/lin2026restirptenhanced/lin2026restirptenhanced.pdf)

**ReSTIR PT Enhanced (Lin, Kettunen, Wyman, I3D 2026, Best Paper)**
- Speed: 2-3x faster through reciprocal neighbor selection (which halves spatial reuse shift cost), footprint-based reconnection criteria, duplication maps for decorrelation, and unified DI+GI reservoirs. Measured on an RTX 5880 Ada at 1920x1080 in Falcor: 37.1 → 12.6 ms, 30.1 → 14.5 ms, 47.1 → 21.4 ms and 50.0 → 16.4 ms across scenes, with FLIP also improving — [ReSTIR PT Enhanced PDF](https://research.nvidia.com/labs/rtr/publication/lin2026restirptenhanced/lin2026restirptenhanced.pdf); [project page](https://research.nvidia.com/labs/rtr/publication/lin2026restirptenhanced/)
- Memory: reservoir storage falls from 2×(88+16) to 2×64 bytes per pixel, which is 431 → 265 MB at 1080p — [ReSTIR PT Enhanced PDF](https://research.nvidia.com/labs/rtr/publication/lin2026restirptenhanced/lin2026restirptenhanced.pdf)
- Denoiser interaction: "Correlation artifacts make denoising ReSTIR challenging, as artifacts get detected as signal." The fix counts duplicated random seeds in a 17x17 window, divides by 288 to get a duplication score, and lowers the temporal confidence cap there. This adds an average absolute relative bias of 3.25%, mostly on glossy surfaces. The paper compares this with RTXDI's "boiling filter" — [ReSTIR PT Enhanced PDF](https://research.nvidia.com/labs/rtr/publication/lin2026restirptenhanced/lin2026restirptenhanced.pdf)
- Course: "A Gentle Introduction to ReSTIR: Path Reuse in Real-time" (SIGGRAPH 2023; Wyman, Kettunen, Lin, Bitterli, Yuksel, Jarosz, Kozlowski) covers the theory and game-integration pitfalls — [course site](https://intro-to-restir.cwyman.org); [NSF PAR copy](https://par.nsf.gov/biblio/10519651)

**World-space ReSTIR (Boissé, AMD, SIGGRAPH Asia 2021)**
- Replaces the image-space neighbor search with a hash grid, which extends ReSTIR to indirect lighting and secondary vertices. AMD holds a patent on it — [SA2021 PDF](https://gpuopen.com/download/SA2021_WorldSpace_ReSTIR.pdf); [US11816781](https://patents.google.com/patent/US11816781)
- Zhang and Wang (CGF 2023) extend it to path resampling — [EG diglib](https://diglib.eg.org/handle/10.1111/cgf14974)

**AMD GI-1.0 (Boissé, Meunier, de Dinechin; arXiv 2310.19855)**
- Two-level cache:
  - Screen cache: one 8x8 octahedral probe per 8x8 pixel tile, at a Halton-jittered position, filled progressively over 4 frames, with 4-probe interpolation per pixel.
  - World cache: a spatial hash grid with 2 levels, where cells decay and are deallocated.
- Light sampling is world-space ReSTIR with a light grid. It casts a single shadow ray after resampling (darkening bias) and runs no spatial reuse pass.
- Budget is about 1/4 spp at 1080p. The ray count is held constant, with rays moved from reprojected tiles to disoccluded ones and guided by a luminance CDF.

— [GI-1.0 paper](https://ar5iv.labs.arxiv.org/html/2310.19855)
- Denoising: "radiance hysteresis" (blend clamped to 0.95 then squared, which also suppresses fireflies with some darkening). Probe reprojection accepts when plane distance < cell size and N·N > 0.95. A separable 7x7 sparse probe-space blur uses an angle-error test (π/50). The final pass is temporal accumulation plus an edge-aware spatial filter whose radius follows the accumulated sample count, guided by a dilated disocclusion mask — [GI-1.0 paper](https://ar5iv.labs.arxiv.org/html/2310.19855)
- Cost at 1080p, about 1/4 spp, DXR 1.1, as RX 6900 XT / RTX 3080 in ms:
  - Gas station (99k tris): raytracing 0.235 / 0.132; caching and sampling 1.032 / 1.220; interpolate and denoise 0.665 / 0.554; total 1.932 / 1.906
  - Kitchen #2 (9.0M tris): total 3.124 / 3.426

  Figure 1 of the same paper gives 3.5 ms (Kitchen) and 4.2 ms (Sponza) on the RX 6900 XT, which is inconsistent with the table. In a UE5 comparison, GI-1.0 took 2.4 ms against Lumen's 2.6 ms — [GI-1.0 paper](https://ar5iv.labs.arxiv.org/html/2310.19855)
- The paper reports no memory figures. Limitations: multi-bounce only works when the reflector was visible last frame, glossy reflections are "in progress", and there are light leaks and tile seams — [GI-1.0 paper](https://ar5iv.labs.arxiv.org/html/2310.19855). Code lives in AMD Capsaicin (MIT), and FidelityFX Brixelizer GI is a simplified GI-1.0 — [Brixelizer GI manual](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/brixelizer-gi/); [Capsaicin repo (GitHub API: MIT)](https://github.com/GPUOpen-LibrariesAndSDKs/Capsaicin)

**SHaRC (NVIDIA Spatially Hashed Radiance Cache)**
- Three passes:
  - Update: path-traces a subset of pixels, suggested as "one random pixel per 5x5 block, ~4% of paths".
  - Resolve: a compute pass that does temporal accumulation and evicts stale entries.
  - Query: looks up cached radiance at eligible hits and ends the path early.

  — [SHaRC Integration.md](https://raw.githubusercontent.com/NVIDIA-RTX/SHARC/main/docs/Integration.md)
- Memory is 40 bytes per voxel by default (8 hash + 16 accumulation + 16 resolved), or 64 bytes with SH encoding. "A solid baseline" is 2^22 entries, which is 160 MiB, or 256 MiB with directional encoding. Levels are chosen by distance from the camera. Typical occupancy is 10-20% with a static camera — [SHaRC Integration.md](https://raw.githubusercontent.com/NVIDIA-RTX/SHARC/main/docs/Integration.md)
- Requirements: native fp16, and HASH_GRID_ENABLE_64_BIT_ATOMICS with a lock-buffer fallback when it is 0. Shaders are HLSL and GLSL. No ms figures are published — [SHaRC Integration.md](https://raw.githubusercontent.com/NVIDIA-RTX/SHARC/main/docs/Integration.md). License: NVIDIA RTX SDKs License — [SHaRC License.md](https://github.com/NVIDIA-RTX/SHARC)
- NRD: "Any form of a radiance cache (SHARC or NRC) is highly recommended to achieve better signal quality and improve behavior in disocclusions" — [NRD README](https://github.com/NVIDIA-RTX/NRD)

**Neural Radiance Cache (Müller et al., SIGGRAPH 2021)**
- Updates and queries cost about 2.6 ms at 1920x1080 on an RTX 3090 (i9 9900k), using a fully fused streaming MLP. NVIDIA cites over 1 billion GI queries per second on an RTX 3090 — [arXiv 2106.12372](https://arxiv.org/abs/2106.12372); [NVIDIA Research](https://research.nvidia.com/labs/rtr/publication/muller2021nrc). The NRC library is under the NVIDIA RTX SDKs License — [NVIDIA-RTX/NRC](https://github.com/NVIDIA-RTX/NRC)

**Surfels (EA SEED GIBS)**
- Combines hardware RT with a surfel discretization for indirect diffuse (SIGGRAPH 2021) — [EA SEED](https://www.ea.com/seed/news/siggraph21-global-illumination-surfels). The 2024 shipping talk reports a total average GPU time of 6-7 ms, which it calls too expensive for 60 fps Frostbite titles. GPU and resolution not captured — [Apers, Advances 2024](https://advances.realtimerendering.com/s2024/content/EA-GIBS2/Apers_Advances-s2024_Shipping-Dynamic-GI.pdf)

**kajiya (Embark, open source)**
- Total frame time is 8.4 ms at 1920x1080 on an RX 6800 XT:
  - Indirect diffuse: about 2.3 ms, half-resolution, tracing 1 in 4 pixels per frame.
  - Irradiance cache: about 0.55 ms; 12 clipmaps of 32³ with at most 65536 entries, each running temporal reservoir resampling.
  - Reflections: about 2.2 ms at half resolution.
  - Sun shadows: about 0.52 ms at full resolution.

  — [kajiya gi-overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- ReSTIR GI uses half-resolution one-sample reservoirs with temporal reuse, two spatial passes and a short screen-space march for micro-shadowing. Every third frame it re-traces reservoir samples for validation and cuts M on radiance change. Firefly control limits a pixel to "10x brighter than the previous value". Reflections use temporal-only reservoirs with M ≤ 8. The diffuse temporal denoiser uses color bounding-box clamping, and TAA is the last denoise stage — [kajiya gi-overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)

**WGSL ReSTIR experiments (kvark, blade)**
- Setup: WGSL shaders on Vulkan ray query, RTX 3050, 2560x1440, Sponza, DI only. Baseline: G-buffer 2.44 ms, ray trace 9.77 ms, temporal accumulation 0.83 ms.
- Results:
  - Merging passes was slower: 13.81 ms and 14.86 ms. Disabling pixel interleaving brought G-buffer + RT to 9.11 ms ("ray locality mattered more than saving a VRAM round trip").
  - Group-local (workgroup memory) ReSTIR gave no speedup, and AMD crashed with workgroups larger than 32.
  - Splitting temporal and spatial into separate passes cost about 0.6 ms with no visible convergence gain.

  — [kvark blog](https://kvark.github.io/ray-tracing/2024/10/14/restir-experiments.html)

### Inferences
- In a WebGPU engine without hardware RT, rays are the scarce resource, which argues for caching. A GI-1.0-style design (screen probes + hash grid + world-space ReSTIR for lights, about 1/4 spp) fits better than per-pixel ReSTIR PT, whose 12-21 ms figures on RTX 5880-class hardware assume hardware RT.
- SHaRC's 2^22 × 40 B = 160 MiB baseline is larger than WebGPU's default maxStorageBufferBindingSize. From my knowledge of the WebGPU spec defaults (128 MiB binding, 256 MiB buffer), not verified in this session, a port would either request higher limits or shrink to 2^21 entries. WGSL core has no 64-bit atomics, so SHaRC's documented lock-buffer path is the one to follow.
- ReSTIR output fed into an NRD- or SVGF-style denoiser needs decorrelation: confidence-cap reduction from duplication maps, or a boiling filter. Without it, the denoiser preserves blotches.

### Gaps
- I did not retrieve per-pass timings or memory for World-space ReSTIR (SA2021; the PDF was too large to fetch).
- The original ReSTIR DI GPU model and ReSTIR GI per-scene breakdown were not retrieved (the diglib PDF required login).
- GIBS GPU and resolution for the 6-7 ms figure were not captured. No memory figures exist for the GI-1.0 caches.

## 4. Lower-rate tracing (half-res, checkerboard, 1/4 rate) with upscaling; denoiser integration with TAA and upscalers; blue noise and STBN

### Takeaway
Cutting rays per pixel and then reconstructing is standard. NRD documents checkerboard (0.5 rpp) and quarter-res (0.25 rpp) modes. GI-1.0, kajiya and PICA PICA trace diffuse and reflections at half or quarter rate. Denoise at render resolution before the temporal upscaler, with unjittered matrices. Blue-noise or low-discrepancy sampling helps at 0.5-1 rpp. NVIDIA's STBN generator is under a non-commercial license, and NRD itself recommends Owen-scrambled Sobol over STBN.

### Cited Findings
- NRD resolution modes ({X; Y} relative to render resolution), from best quality to best performance:

  | Mode | Tracing | Denoising |
  |---|---|---|
  | Full | {1; 1} | {1; 1} |
  | Checkerboard | {0.5-cb; 1} | {1; 1} |
  | Checkerboard + vertical downscale | {0.5-cb; 0.5} | {1; 0.5} |
  | Quarter | {0.5; 0.5} | {0.5; 0.5} |

  Recommendations:
  - Specular: 1 rpp full-res, or 0.5 rpp checkerboard.
  - Diffuse: 0.5 rpp checkerboard, or 0.25 rpp with half- or quarter-res denoising.
  - At quarter res, use pixelPos/2 rather than a rotated-grid 2x2 selection, which "significantly bumps entropy" and causes disocclusions.
  - Upsample the denoised output with "Nearest Z".

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- FidelityFX Reflections: variable-rate traversal from full rate (mirror) to quarter rate (glossy) — [FidelityFX manual](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/denoiser/)
- EA PICA PICA: 1 spp for shadows and AO, and reflections at half a ray per pixel (half resolution) with spatiotemporal reconstruction to full resolution. The demo runs at about 60 fps at 1080p on a Titan V — [NVIDIA blog](https://developer.nvidia.com/blog/video-series-shiny-pixels-and-beyond-real-time-raytracing-at-seed/); [EA SEED SIGGRAPH 2018 deck](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/siggraph2018-full-rays-ahead-from-raster-to-real-time-raytracing.pdf); [Ray Tracing Gems ch. 25](https://media.contentapi.ea.com/content/dam/ea/seed/presentations/2019-ray-tracing-gems-chapter-25-barre-brisebois-et-al.pdf)
- kajiya: rendering at 1280x720 and upscaling to 1920x1080 gives "an almost 2x speedup", though this is not measured. Half-res diffuse is reconstructed from 4 reservoirs, weighted by normal, depth and SSAO similarity — [kajiya README](https://github.com/EmbarkStudios/kajiya); [kajiya gi-overview](https://github.com/EmbarkStudios/kajiya/blob/main/docs/gi-overview.md)
- Upscaler integration:
  - NRD: "The temporal part of NRD naturally suppresses jitter". NRD needs non-jittered matrices. With SH denoisers, an app-side resolve plus "re-jittering" restores micro detail before DLSS, FSR, XeSS or TAAU. NRD's integration layer wraps DLSS SR, FSR 4 (FSR 3 fallback) and XeSS.
  - Frame generation: pass the real FPS to GetMaxAccumulatedFrameNum, not the generated one.

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- FSR 2 places "denoisers (shadow and reflections)" before FSR 2, at render resolution. It says jitter "should be applied to all rendering", including ray-traced objects, using Halton [2,3] with sequence lengths of 18 (Quality), 23 (Balanced), 32 (Performance) and 72 (Ultra Performance). License is MIT. FSR 2 costs, in ms:

  | GPU | 1080p Quality | 1440p Quality | 4K Quality |
  |---|---|---|---|
  | RX 7900 XTX | 0.2 | 0.3 | 0.7 |
  | RX 6800 XT | 0.3 | 0.5 | 1.2 |
  | RX 590 | 1.3 | 2.3 | 5.4 |

  — [FidelityFX-FSR2 GitHub](https://github.com/GPUOpen-Effects/FidelityFX-FSR2)
- FSR Ray Regeneration is decoupled from upscaling. If jitter is used, "a separate upscaler such as AMD FSR Upscaling must resolve jitter after denoising" — [FSR RR manual](https://gpuopen.com/manuals/fsr_sdk/techniques/denoising/)
- DLSS Ray Reconstruction instead replaces both the denoisers and the upscale pass with one network, and needs linear depth — [NVIDIA DLSS 3.5 RR](https://www.nvidia.com/en-us/geforce/news/nvidia-dlss-3-5-ray-reconstruction); [NVIDIA Streamline DLSS 4 blog](https://developer.nvidia.com/blog/how-to-integrate-nvidia-dlss-4-into-your-game-with-nvidia-streamline)
- Blue noise and NRD:
  - NRD's baseline assumes white noise; history can be raised to about 60 frames with history confidence.
  - Blue noise makes error high-frequency and easier for spatial kernels.
  - The sequence length should match or sit slightly below the max history length (32 spp is a "solid baseline"), and the pattern should be at least 64x64.
  - Heitz's Owen-scrambled Sobol is recommended over STBN "because its memory usage doesn't depend on spp".
  - Low-discrepancy sampling is "a must" for REBLUR AO/SO and SIGMA.
  - Probabilistic lobe selection "pokes holes" in the sequence, so it needs a global temporal jitter.

  — [NRD README](https://github.com/NVIDIA-RTX/NRD)
- STBN (Wolfe, Morrical, Akenine-Möller, Ramamoorthi; EGSR 2022):
  - Masks are blue in both space and time, built with a modified void-and-cluster (scalar) or BNDS (vector) energy function. Shipped textures are, for example, 128x128x64 (64 time slices, one per frame).
  - Variants: scalar, vector, unit-vector and importance-sampled (cosine, HDR sky).
  - Under motion STBN degrades to spatial blue noise but is "never worse". It works best at low spp and low dimensions, and LDS is recommended for path tracing.

  — [NVIDIA Research](https://research.nvidia.com/publication/2022-07_spatiotemporal-blue-noise-masks); [NVIDIA blog part 1](https://developer.nvidia.com/blog/rendering-in-real-time-with-spatiotemporal-blue-noise-textures-part-1); [arXiv 2112.09629](https://arxiv.org/abs/2112.09629)
- STBN versus golden-ratio animated blue noise: the supplemental reports golden-ratio noise converges slightly faster under Monte Carlo integration but damages spatial frequencies — [STBN supplemental](https://cseweb.ucsd.edu/%7Eravir/stbn_supplemental.pdf)
- STBN's generator code (NVIDIA-RTX/STBN) uses an "NVIDIA Source Code License ... Non-Commercial Use License": "The Work and any derivative works thereof only may be used or intended for use non-commercially ... for research or evaluation purposes only" — [NVIDIA-RTX/STBN License.txt](https://github.com/NVIDIA-RTX/STBN)

### Inferences
- For a WebGPU engine, a good default is checkerboard (0.5 rpp) for specular plus quarter-res (0.25 rpp) diffuse or GI with nearest-Z upsampling. The denoiser should run on unjittered guides before the engine's TAA/TAAU or an FSR 2 port; FSR 2 is MIT, and Web-RTRT already ships an FSR 2-based WebGPU upscaler.
- Because STBN's generator is non-commercial, a commercial engine should implement the published STBN algorithm itself, or use Owen-scrambled Sobol or other LDS sequences as NRD advises. Whether the pre-generated STBN textures inherit the non-commercial terms needs a legal check.

### Gaps
- I found no published quantitative image-quality numbers for checkerboard against full-rate denoising (NRD gives the ordering only), and none for STBN in a denoiser pipeline (the blog is qualitative).
- I did not retrieve the license of Heitz-Belcour's blue-noise Sobol sample code.

## 5. ML denoising in real time: DLSS RR, FSR Ray Regeneration, XeSS/OIDN, and neural denoisers that could run in WebGPU

### Takeaway
The production ML denoisers (DLSS Ray Reconstruction, AMD FSR Ray Regeneration) are proprietary, vendor-locked binaries tied to tensor or matrix hardware and DX12/Vulkan. A WebGPU engine cannot use them. Published kernel-predicting networks run at about 30 ms for 1080p even with TensorRT on NVIDIA hardware, about 10x over a real-time denoise budget. The practical WebGPU options are analytical denoisers today, plus possibly very small kernel-predicting networks later, using subgroups (shipped in Chrome 134) and the still-experimental subgroup-matrix extension.

### Cited Findings
- DLSS Ray Reconstruction (DLSS 3.5+) replaces "several in-engine denoisers" plus the upscaler with one network. DLSS 4 moved it to a transformer, and DLSS 4.5 to a second-generation transformer. It needs Tensor cores, so in practice GeForce RTX only — [NVIDIA](https://www.nvidia.com/en-us/geforce/news/nvidia-dlss-3-5-ray-reconstruction); [TechSpot](https://www.techspot.com/article/2951-nvidia-dlss-4-ray-reconstruction/); [PC Gamer on 4.5](https://www.pcgamer.com/hardware/graphics-cards/dlss-4-5-ray-reconstruction-is-a-definite-improvement-but-path-traced-fidelity-is-still-not-a-100-percent-solved-issue/); [NVIDIA DLSS 4 research](https://research.nvidia.com/labs/adlr/DLSS4)
- The DLSS/NGX SDKs are licensed "only for use on systems with NVIDIA GPUs" and require attribution and marks — [NVIDIA RTX SDKs License](https://raw.githubusercontent.com/NVIDIA-RTX/NRD/master/LICENSE.txt)
- AMD FSR Ray Regeneration, part of FSR "Redstone":
  - An ML denoiser in which ML picks filter weights.
  - 7 signals: AO, direct diffuse, direct specular, dominant light visibility, indirect diffuse, indirect specular, and specular occlusion.
  - Requires an RX 9000 series (RDNA 4) GPU; v1.1 requires Windows 11. DX12 backend.
  - Version 1.1 shipped in SDK 2.2 (March 2026) and the docs list v1.2.1. Black Ops 7 was the first game.

  — [FSR RR manual](https://gpuopen.com/manuals/fsr_sdk/techniques/denoising/); [FSR RR sample](https://gpuopen.com/manuals/fsr_sdk/samples/denoiser/); [GPUOpen SDK 2.2](https://gpuopen.com/learn/amd-fsr-sdk-2-2-now-available/); [Tom's Hardware](https://www.tomshardware.com/video-games/pc-gaming/call-of-duty-black-ops-7-first-ever-title-to-feature-amd-fsr-ray-regeneration-for-rx-9000-gpus-machine-learning-based-real-time-denoiser-promises-sharper-detail-and-fewer-ray-tracing-artifacts)
- FSR RR cost on an RX 9070 XT, in ms:

  | Signal set | 960x540 | 1080p | 1440p |
  |---|---|---|---|
  | 4 signals (direct + indirect, diffuse + specular) | 0.99 | 3.74 | 7.15 |
  | Indirect diffuse + specular | 0.81 | 3.08 | 6.01 |
  | Indirect specular only | 0.71 | 2.57 | 5.27 |
  | Dominant light visibility | 0.13 | 0.36 | 0.57 |

  Memory for the 4-signal set at 1080p is 377 MB working set, of which 178 MB is persistent — [FSR RR manual](https://gpuopen.com/manuals/fsr_sdk/techniques/denoising/)
- Neural Partitioning Pyramids (Balint et al., SIGGRAPH 2023):
  - Learned partitioning and upsampling pyramid filter with kernel prediction and a secondary temporal loop.
  - "OursSmall" (15M-parameter CNN, optimized with TensorRT and XLA) takes 32 ms for a 1920x1080 frame, about 3x faster than OptiX's ONND (~100 ms). OIDN and "OursLarge" (30M parameters) take about 500 ms.
  - The paper classes "real-time" as 1-4 spp within 30 ms.
  - The inference GPU is not stated in the main text I extracted; training used A40s.

  — [Balint et al. 2023 PDF](https://www.cl.cam.ac.uk/~rkm38/pdfs/balint2023neural_partitioning_pyramids.pdf)
- NPPD license: the paper says MIT, but the GitHub API reports Apache-2.0 for balintio/nppd — [GitHub nppd](https://github.com/balintio/nppd)
- Intel (Thomas et al., HPG 2022): one network does joint denoising and 2x supersampling, with "a single low-precision feature extractor with multiple higher-precision filter stages". It claims better results than analytical denoisers combined with TAA. I could not retrieve runtime numbers, and the page mentions no code or weights — [Intel article](https://intel.com/content/www/us/en/developer/articles/technical/temporally-stable-denoising-and-supersampling.html); [EG diglib](https://diglib.eg.org/handle/10.1145/3543870)
- Intel Open Image Denoise is Apache-2.0 and offline/interactive class (about 500 ms at 1080p in Balint's comparison) — [RenderKit/oidn](https://github.com/RenderKit/oidn); [Balint et al.](https://www.cl.cam.ac.uk/~rkm38/pdfs/balint2023neural_partitioning_pyramids.pdf)
- oidn-web is a community port that rebuilds the OIDN UNet in tfjs and runs it on the WebGPU backend, with GPU-buffer input and output. It is not real-time class — [ecosyste.ms entry for pissang/oidn-web](https://awesome.ecosyste.ms/projects/github.com%2Fpissang%2Foidn-web)
- ONNX Runtime Web has a WebGPU execution provider since ORT 1.17 — [Microsoft Open Source blog](https://opensource.microsoft.com/blog/?p=95110)
- A KIT work compiles ONNX models to Vulkan dispatches for a GPU-resident denoise of about 2.7 ms. Hardware, resolution and network were not captured from the snippet — [KIT publication](https://publikationen.bibliothek.kit.edu/1000195383/185641879)
- WebGPU subgroups (subgroupAdd, Ballot, Broadcast, Shuffle and others) shipped in Chrome 134 (Feb 2025) after an origin trial in Chrome 128-131. Google Meet measured a 2.3-2.9x speedup for matrix-vector shaders over packed int dot products — [Chrome 134](https://developer.chrome.com/blog/new-in-webgpu-134); [Chrome 128](https://developer.chrome.com/blog/new-in-webgpu-128)
- Subgroup matrix (cooperative-matrix-style types subgroup_matrix_left/right/result with M, N, K overrides; unsupported configurations fail at pipeline creation) is the Dawn extension `chromium_experimental_subgroup_matrix`. web3dsurvey reports it on about 0.04% of browsers — [Dawn subgroup_matrix.md](https://dawn.googlesource.com/dawn/+/refs/heads/main/docs/dawn/features/subgroup_matrix.md); [web3dsurvey](https://web3dsurvey.com/webgpu/features/chromium-experimental-subgroup-matrix)

### Inferences
- These are proprietary or unavailable to a WebGPU engine: DLSS RR (NVIDIA RTX plus tensor cores, NGX binary, NVIDIA-GPU-only license), FSR Ray Regeneration (RDNA 4, DX12, Windows 11), and NVIDIA NRC (RTX SDK license; relies on fully fused tensor-core MLPs for its 2.6 ms). XeSS is an upscaler, not a denoiser, and Intel's joint denoiser network was not released, as far as I found.
- A feasible WebGPU neural path is a tiny kernel-predicting network (on the order of 10^4-10^5 parameters rather than 15M) that predicts à-trous or ReBLUR weights per pixel, written as hand-tuned WGSL with f16 and subgroups. Unfused WebGPU convolution compute makes a 15M-parameter CNN at 32 ms on TensorRT impractical. This is my extrapolation, not a measured result.

### Gaps
- No published WebGPU or WebNN real-time neural denoiser benchmark was found.
- I found no ms figure for DLSS RR, NVIDIA does not publish one, and no ms figure for Intel's joint denoiser.
- Subgroup-matrix shipping status in stable Chrome is unconfirmed.

## 6. Open-source implementations to study or port, with licenses

### Takeaway
The MIT/Apache-licensed sources are AMD FidelityFX Denoiser, FSR 2, Capsaicin (GI-1.0), kajiya (now archived) and several WebGPU projects (Web-RTRT, blade, webrtx, rayfinder). These can be ported to WGSL directly. NVIDIA's NRD, RTXDI, SHaRC and NRC are source-available under the proprietary "NVIDIA RTX SDKs License", and STBN's generator is non-commercial. Treat those as references for a clean-room reimplementation from papers and talks, not as code to translate.

### Cited Findings
- NRD (v4.18.1):
  - Shaders are HLSL (NRD.hlsli) with embedded DXBC, DXIL and SPIR-V. The integration layer is NRI (D3D12, Vulkan, D3D11).
  - The license is the NVIDIA RTX SDKs License, which is proprietary and forbids making it subject to an open-source license.
  - Only "sample source code" may be modified. Other SDK material is distributable only as object code inside an application. Apps must be "fully interoperable" with NVIDIA GPUs. Derivative source must state "This software contains source code provided by NVIDIA Corporation."
  - Porting to WGSL is not expressly addressed.

  — [NRD README](https://github.com/NVIDIA-RTX/NRD); [NRD LICENSE.txt](https://raw.githubusercontent.com/NVIDIA-RTX/NRD/master/LICENSE.txt)
- RTXDI, SHaRC and NRC: all under the NVIDIA RTX SDKs License, per their license files via the GitHub API — [RTXDI](https://github.com/NVIDIA-RTX/RTXDI); [SHaRC](https://github.com/NVIDIA-RTX/SHARC); [NRC](https://github.com/NVIDIA-RTX/NRC)
- AMD FidelityFX Denoiser: MIT (2021), with shadow and reflection denoisers. The kajiya project based its sun-shadow denoiser on it — [GitHub](https://github.com/GPUOpen-Effects/FidelityFX-Denoiser); [kajiya README](https://github.com/EmbarkStudios/kajiya)
- FidelityFX FSR 2: MIT-style (2023) — [GitHub](https://github.com/GPUOpen-Effects/FidelityFX-FSR2)
- AMD Capsaicin, which holds the GI-1.0 implementation: MIT per the GitHub API — [Capsaicin](https://github.com/GPUOpen-LibrariesAndSDKs/Capsaicin); [Wccftech on the Capsaicin release](https://wccftech.com/amd-capsaicin-graphics-framework-out-now-includes-gi-1-0-real-time-solution/)
- kajiya (Embark): dual Apache-2.0/MIT, with HLSL and rust-gpu shaders. "No longer maintained", archived 1 June 2026. Contains ReSTIR GI, the irradiance cache and the FidelityFX-based shadow denoiser — [GitHub](https://github.com/EmbarkStudios/kajiya)
- Web-RTRT (H. Long / C-none): MIT. A WebGPU real-time RT renderer with a compute-shader ray tracing pipeline, ReSTIR DI and GI, a denoiser "based on SVGF and ReLAX", and an "FSR2-based" upscaler.
  - Tested on Android 14 and Windows 11 in Chrome and Edge; no timing figures are published.
  - The author lists WebGPU gaps: no RT extension, no bindless (emulated with texture arrays), no geometry shaders, and no global memory barrier (cross-workgroup sync needs a new pass).

  — [project page](https://c-none.github.io/ray-tracing-on-WebGPU); [GitHub Web-RTRT](https://github.com/C-none/Web-RTRT); [live demo](https://c-none.github.io/Web-RTRT)
- blade (kvark): MIT. Rust and WGSL, with ReSTIR DI experiments, but it uses Vulkan ray-query rather than browser WebGPU — [GitHub blade](https://github.com/kvark/blade); [blog](https://kvark.github.io/ray-tracing/2024/10/14/restir-experiments.html); [blade-render ray-trace.wgsl](https://docs.rs/crate/blade-render/0.5.0/source/code/ray-trace.wgsl)
- webrtx: MIT, a "WebGPU Ray Tracing eXtension", last pushed 2023 — [GitHub](https://github.com/codedhead/webrtx)
- rayfinder: MIT, an "interactive, experimental pathtracer implemented using desktop WebGPU" — [GitHub](https://github.com/Nelarius/rayfinder)
- Stucki and Ackermann's WebGPU OpenPBR path tracer: open source; no denoiser confirmed — [arXiv 2407.19977](https://arxiv.org/html/2407.19977v1)
- HummaWhite CIS 565: a CUDA SVGF-inspired denoiser with demodulated direct and indirect, 5 à-trous levels with radius 1→16 (31x31) — a readable reference — [GitHub](https://github.com/HummaWhite/Project4-CUDA-Denoiser)
- Q2RTX (NVIDIA): archived. The GitHub API reports no SPDX license (NOASSERTION) — [GitHub](https://github.com/NVIDIA/Q2RTX)
- Neural: nppd (Apache-2.0 per GitHub, TensorFlow) — [GitHub](https://github.com/balintio/nppd); OIDN (Apache-2.0) — [GitHub](https://github.com/RenderKit/oidn)
- STBN: NVIDIA Source Code License, non-commercial use only — [NVIDIA-RTX/STBN](https://github.com/NVIDIA-RTX/STBN)

### Inferences
- Lowest legal risk path for a WebGPU engine:
  - Port the FidelityFX Shadow Denoiser (MIT, HLSL) to WGSL for sun and dominant-light shadows.
  - Implement SVGF or A-SVGF from the HPG papers for diffuse, or a ReBLUR-style recurrent blur from the public GTC 2020 talk and NRD README descriptions.
  - Port FidelityFX Reflection Denoiser concepts for specular.
  - Use FSR 2 (MIT) or an existing TAAU as the upscaler.
  - Use Capsaicin's GI-1.0 (MIT) as the reference for a hash-grid and screen-probe cache.
- Web-RTRT (MIT) is the closest existing browser-side reference for wiring ReSTIR, an SVGF/ReLAX-like denoiser and an FSR 2-like upscaler in WebGPU. Its lack of published timings means profiling it is a worthwhile first step.
- Reading NRD source for ideas is allowed under its license terms, as I read them. Translating NRD shaders into WGSL and shipping them is likely a "derivative work" outside the "sample source code" carve-out. This is my reading, not legal advice; NVIDIA lists a contact at nvidia-rtx-license-questions@nvidia.com in the license.

### Gaps
- FidelityFX SDK (GPUOpen-LibrariesAndSDKs/FidelityFX-SDK) has no SPDX license reported by the GitHub API; the license file name was not found.
- Q2RTX's effective license was not confirmed.
- I found no WebGPU or WGSL ports of NRD, SIGMA or the FidelityFX denoisers.
- I did not verify whether Web-RTRT includes a temporal variance estimate or ReLAX-style fast-history clamping; the page lists no passes.
