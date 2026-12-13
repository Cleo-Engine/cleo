# Ray-tracing acceleration structures built and traversed in WebGPU/WGSL compute shaders

Scope: how to build and traverse BVHs entirely in compute shaders, fast enough for a real-time game engine, under WebGPU's constraints (no hardware RT, no callable shaders, no bindless, limited 64-bit atomics). Every performance number below carries its GPU and scene. Where a technique needs something WebGPU lacks, that is flagged with **[WebGPU gap]**.

## Which GPU BVH build algorithms suit per-frame or incremental use, and what do they cost?

### Takeaway
The best-measured real-time GPU builders today are LBVH (Morton sort plus a single bottom-up pass) and H-PLOC (LBVH-guided clustering in one kernel). On an RX 7900 XT, H-PLOC builds a full BVH4 in 0.74 ms for 0.3M triangles and 4.4 ms for 3.8M, within about 15% of LBVH's time, at roughly PLOC++/ATRBVH quality (LBVH's SAH cost is 1.10-1.38x worse). In WGSL, plain LBVH ports cleanly. H-PLOC needs subgroup ("wave") intrinsics, now optional in WebGPU, plus single-kernel forward-progress assumptions that WebGPU does not guarantee.

### Cited Findings
**Algorithm family overview (from the H-PLOC paper's related work)**
- LBVH (Lauterbach 2009) ignores SAH and sorts primitives along a Morton curve, which defines an implicit spatial-median hierarchy. Karras (2012) builds the topology in one kernel launch but needs a second bottom-up pass to fit bounds. Apetrei (2014) builds the topology and fits the bounds together in one bottom-up launch. Vinkler et al. (2017) proposed extended Morton codes that also encode triangle size. LBVH's quality stays below SAH-optimizing builders, so it is often the input to build-from-hierarchy or optimization passes — [H-PLOC, Benthin et al. 2024](https://gpuopen.com/download/publications/HPLOC.pdf)
- Apetrei-style LBVH walks from each leaf up toward the root in parallel. An atomic at each inner node lets only the second-arriving thread continue. It needs no atomic counter for node allocation — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- PLOC (Meister & Bittner 2018) runs agglomerative clustering over a Morton-ordered cluster list. Each cluster searches for its nearest neighbor (minimum merged-AABB surface area) within a search radius, mutual nearest neighbors merge, and the list is compacted. Each iteration takes several kernel launches. PLOC++ (Benthin et al. 2022) fuses one iteration into a single kernel, searches only to the right, and propagates the result with an atomic. A workgroup's cluster segment plus border clusters is staged in shared memory — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf); [PLOC project page](https://dcgi.felk.cvut.cz/projects/ploc/); [PLOC++ paper (Intel)](https://cdrdv2-public.intel.com/737298/ploc-for-bounding-volume.pdf)
- Treelet restructuring (Karras & Aila 2013, "TRBVH") optimizes an existing BVH (usually an LBVH) bottom-up by rebuilding fixed-size treelets in a brute-force way. It maps well onto warp intrinsics. ATRBVH (Domingues & Pedrini 2015) replaces the brute force with agglomerative clustering inside treelets — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf); [Karras & Aila 2013](https://research.nvidia.com/sites/default/files/pubs/2013-07_Fast-Parallel-Construction/karras2013hpg_paper.pdf)

**H-PLOC algorithm details**
- H-PLOC runs one bottom-up kernel in the style of Apetrei's LBVH. It tracks only Morton ranges and per-node cluster-index lists, never storing the LBVH nodes. When a node's concatenated child cluster lists exceed a merging threshold of half the wave size, a wave-wide PLOC++ step merges clusters down to just below that threshold. Delaying merges this way helps scenes whose primitive sizes vary widely — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- The nearest-neighbor search runs over half to a full wave of clusters held in registers or shared local memory, with search radius 8. Average measured wave utilization is 66%. A global atomic counter allocates new clusters, and requests are aggregated per wave to cut contention. The inner loop takes 50-60% of kernel time — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- Memory per primitive: a 64-bit Morton code (8 B), parent ID (4 B), cluster index (4 B), and BVH2 nodes (about 2 x 32 B). Most of these can alias buffers that are already allocated — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- Raising the search radius above 8, or the cluster list size anywhere from 32 to 1024, changed SAH cost by at most 1-2% — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- Converting BVH2 to a wide BVH takes a single kernel. It works top-down, opening the child with the largest surface area (the Wald 2008 heuristic), with work items polling a work-distribution array. **It requires workgroups to start in order to guarantee forward progress.** The paper enforces this with an atomic workgroup ticket when the platform gives no guarantee. SAH-based leaf collapsing can be folded into this step — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)

**Measured build times.** Source: H-PLOC Table 1, HIP on an AMD Radeon RX 7900 XT (Ubuntu 22.04, ROCm 5.7.3). Totals include setup, triangle pairing ("quadification"), a 64-bit Morton OneSweep sort, BVH2 build, and BVH4 conversion. SAH and path-tracing (PT) time are relative to PRBVH, so 1.00 is best — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)

| Scene (tris) | LBVH total ms (SAH / PT) | H-PLOC total ms (SAH / PT) | PLOC++ total ms | ATRBVH total ms | PRBVH ms |
|---|---|---|---|---|---|
| Sponza 0.3M | 0.66 (1.33 / 1.28) | 0.74 (1.09 / 1.11) | 1.33 | 2.65 | 633 |
| Buddha 1M | 1.28 (1.14 / 1.09) | 1.49 (1.08 / 1.05) | 2.16 | 4.70 | 2686 |
| Hairball 2.9M | 2.36 (1.10 / 1.08) | 2.65 (1.05 / 1.04) | 3.41 | 8.23 | 5810 |
| Bistro 3.8M | 3.82 (1.24 / 1.28) | 4.38 (1.07 / 1.07) | 5.61 | 14.5 | 12112 |
| San Miguel 10M | 9.88 (1.35 / 1.37) | 11.45 (1.10 / 1.17) | 13.78 | 32.30 | 28306 |
| Powerplant 12.7M | 11.46 (1.38 / 1.30) | 12.71 (1.12 / 1.13) | 14.31 | 35.23 | 38017 |

(Some columns in the PDF's text extraction were offset by one row; the totals above were checked by summing each row's phases.)

- Phase breakdown: in San Miguel, H-PLOC's BVH2 step is 1.64 ms, while the BVH4 conversion (4.55 ms, 46%) and triangle pairing (2.3 ms) dominate. Once BVH2 construction is fast, the bottleneck moves to the wide-BVH conversion — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- Triangle pairing cuts primitive count by 20-50% and build time by 10-60%. This applies to the quad-based AMD hardware format, so it is optional for a software tracer — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- H-PLOC reaches 0.8-1.0 billion triangles/s on the four largest scenes. Its BVH2 build is 1.6-4.4x faster than PLOC++'s and 8.2-13x faster than ATRBVH's. Its total build time is about 15% above LBVH. PRBVH (insertion-based) gives the best quality but is at least two orders of magnitude slower — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- LBVH quality is 1.10-1.38x worse in SAH than PRBVH. ATRBVH, PLOC++, and H-PLOC are within 1.04-1.12x — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)

**Context from offline and high-quality builders**
- Ylitie et al.'s "optimal" wide-BVH construction (for CWBVH) took about 6 minutes for a 10M-triangle scene on CPU. About 80% of that was the initial binary SBVH build, 14% node collapsing, and 6% child ordering. It is an offline build, unsuitable per frame — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- TinyBVH's CPU builders include "Bonsai" (default, parallel grid-cell builder under a top tree), Bonsai HQ with spatial splits, binned SAH (AVX/NEON, becoming SBVH with unsplitting when spatial splits are enabled), full-sweep SAH, and an H-PLOC implementation that matches NexusBVH's CUDA code. The README says TinyBVH "builds a SAH BVH faster than Embree and Madmann91", labelled preliminary, and gives no ms numbers in text — [TinyBVH README](https://github.com/jbikker/tinybvh)
- Bikker's tutorial "How to build a BVH" (about 10 parts, Unlicense) covers GPU building in part 9a (GPGPU) and part 9b ("massive", TLAS and BLAS built on the GPU) — [bvh_article repo](https://github.com/jbikker/bvh_article)

**Sorting cost in WebGPU (the LBVH and H-PLOC front end)**
- The Gridwise WebGPU OneSweep sort (8 bits per pass, decoupled look-back with fallback) runs on 2^24 keys through Dawn. On an Apple M1 Max, 32-bit keys take 2.6 ms per pass at the default tile (1.8 ms at 11 keys/thread). On an NVIDIA V100, 32-bit keys take 0.585 ms per pass and 64-bit key-value pairs 1.31 ms per pass. u64 keys are emulated as `vec2u` and need 8 passes. Input is capped at 2^30 items and lengths must be multiples of 4 — [Gridwise sort](https://gridwise-webgpu.github.io/gridwise/sort)
- Raph Levien's WebGPU sort experiment with emulated subgroups reached about 1G elements/s on 16M elements (M1 Max). A Metal port with real subgroup ballots reached about 3G elements/s — [Linebender GPU sorting wiki](https://linebender.org/wiki/gpu/sorting/)
- PlayCanvas ships a "portable" WebGPU radix sort that needs no subgroups, and a OneSweep backend currently supported only on NVIDIA — [PlayCanvas RADIX_SORT_PORTABLE](https://api.playcanvas.com/engine/variables/RADIX_SORT_PORTABLE.html)
- A Babylon.js developer reported GPU LBVH build and traversal working in pure WebGPU, and noted that a WGSL radix sort was still needed for the port — [Babylon.js forum](https://forum.babylonjs.com/t/i-am-writing-webgpu-ray-tracer-is-anyone-interested-in-this-topic/42188)

### Inferences
- **Recommended WGSL build path: LBVH in the Apetrei single-pass style.** Compute 32-bit (or 30-bit, 10 bits per axis) Morton codes, then do a key-value radix sort with u32 keys and u32 primitive indices, which needs 4 passes instead of 8 with `vec2u` keys. Then run one bottom-up kernel using `atomicAdd` or `atomicExchange` on per-node u32 flags, all core WGSL. Optionally add a treelet-optimization or BVH-to-wide collapse pass. All of these use only 32-bit atomics.
- Rough WebGPU sort cost, scaled from the Gridwise numbers: 4 passes x about 0.6 ms (V100) for 16.7M 32-bit keys is about 2.4 ms, so 1M keys should cost on the order of 0.15-0.3 ms once fixed dispatch overheads are included. On an M1 Max it would be about 4-7x more. This is extrapolation, not a measurement.
- H-PLOC in WGSL is feasible but needs `enable subgroups;`, a variable subgroup size (the algorithm assumes 32 or 64, so a 4- or 128-wide device needs a fallback), and the single-kernel wide-BVH conversion that relies on in-order workgroup scheduling. WebGPU gives no forward-progress guarantee, especially on Apple (see the constraints section), so the safe choice is the one-dispatch-per-level conversion that H-PLOC itself describes as the slower baseline.
- For a game engine, the BLAS of static meshes should be built once at load time, or offline on the CPU with SAH/SBVH (TinyBVH or similar) and uploaded. GPU builds should be reserved for deforming meshes and the TLAS, which is where per-frame cost matters.

### Gaps
- I found no published WGSL or WebGPU implementation of H-PLOC, PLOC++, or TRBVH with timings. All measured GPU build times above are HIP on AMD hardware.
- I did not retrieve the original Karras 2012 paper's own build timings (only the H-PLOC summary of it), nor the Meister et al. 2021 BVH survey (Eurographics STAR).
- I found no measured GPU binned-SAH (top-down) builder timings in this session.

## How should a two-level structure (TLAS over instances, BLAS per mesh) be maintained per frame, and should deforming BLASes be refit or rebuilt?

### Takeaway
Rebuild the TLAS from scratch every frame; it is cheap. H-PLOC builds a BVH4 over 1M instances in 2.21 ms (LBVH: 1.96 ms) on an RX 7900 XT. Static BLASes should be built once. Refitting is the cheap option for skinned or deforming meshes but cannot handle topology changes or spatial splits, and its quality drift was not quantified in any source found.

### Cited Findings
- On a 7900 XT, H-PLOC builds a TLAS (BVH4 over randomly sized and placed instances) over 0.5M instances in 1.1 ms and 1M instances in 2.21 ms, against 1.96 ms for LBVH. The overhead over LBVH settles near 15% as instance count grows. Each instance is 128 bytes (world-to-object transform and its inverse) — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf)
- TinyBVH's TLAS is a BVH over instances, each referencing a BLAS with a 4x4 transform, and BLASes of different layouts can be mixed. The README describes rebuilding the small TLAS as the way to get cheap rigid animation — [TinyBVH README](https://github.com/jbikker/tinybvh)
- TinyBVH's `Refit` updates bounds after triangles move. It fails when the triangle count changes or when spatial splits were used, and `isRefittable()` reports this — [TinyBVH README](https://github.com/jbikker/tinybvh)
- TinyBVH ships an OpenCL TLAS/BLAS GPU example (`tiny_bvh_gpu2.cpp`) — [TinyBVH README](https://github.com/jbikker/tinybvh)
- In Unreal's Lumen, hardware ray tracing has the highest setup cost in large scenes, and skinned-mesh update cost scales with the skinned triangle count. Lumen's software (distance-field) tracing does not include skinned meshes in its scene at all — [Lumen technical details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- Bevy Solari, which uses native wgpu with experimental hardware ray queries rather than browser WebGPU, uses BLAS/TLAS through wgpu's `EXPERIMENTAL_RAY_QUERY` feature. In wgpu, acceleration structures are gated behind that same feature — [bevy_solari 0.18.0 lib.rs](https://docs.rs/crate/bevy_solari/0.18.0/source/src/lib.rs); [wgpu ray tracing docs](https://wgpu.rs/doc/wgpu/documentation/extensions/ray_tracing/index.html)

### Inferences
- **Suggested per-frame pipeline in WGSL:**
  1. A skinning compute pass writes world- or object-space vertex positions into a storage buffer.
  2. A refit pass runs bottom-up over each deforming BLAS, either with the same atomic leaf-to-root walk as LBVH (second arriver continues) or level by level.
  3. Instance AABBs are computed by transforming each BLAS root AABB.
  4. The TLAS is rebuilt with LBVH over instance centroids. Even 10k-100k instances is far below the H-PLOC 1M-instance data point.
- For skinned characters, refitting the bind-pose BVH keeps topology fixed and costs one pass. Periodically rebuilding a character's BLAS with LBVH, for example every N frames or when an SAH or bounds-growth metric crosses a threshold, contains quality decay. Characters are small (around 10k-100k triangles), so a full LBVH rebuild is plausible every frame, but at that size dispatch overhead likely dominates. A batched build that handles many small BLASes in one set of dispatches, segmented by mesh, is the better structure.
- During traversal, the TLAS leaf transforms the ray into object space and traverses the BLAS. Pushing a marker on the stack (or keeping a flag) restores the world-space ray when the BLAS stack drains. This is the standard two-level design; TinyBVH's 4x4-transform instances imply it.

### Gaps
- I found no quantitative source on SAH or trace-time degradation of refitted BVHs under skeletal animation, nor on GPU refit costs.
- I found no measured data on batched multi-BLAS GPU builds for many small meshes.

## Which node layout and compression should be used: BVH2 vs BVH4/BVH8, CWBVH, quantized nodes, triangle storage?

### Takeaway
For incoherent (GI) rays, compressed 8-wide nodes win because traversal is memory-bound. CWBVH's 80-byte nodes with 8-bit-quantized child boxes gave 2.24-2.70x the throughput of the Aila-Laine BVH2 kernel at 1.65-2.86x less BVH memory. For coherent primary rays the advantage is small (about 10% over the best BVH2 stackless kernel), and a 64-byte "both child AABBs" BVH2 node is far simpler and also good. All of these layouts are expressible in WGSL with `u32` packing and `unpack4x8unorm`-style bit manipulation.

### Cited Findings
- **CWBVH node format:** an 8-wide BVH with 80-byte internal nodes (10 bytes per child, a 1:3.2 compression ratio vs an uncompressed node). It holds a 15-byte quantization frame (3 x float32 origin plus 3 x 8-bit power-of-two exponents), 17 bytes of indexing (child base index, triangle base index, per-child meta bytes, internal-node mask), and 8 x 6 bytes of child boxes quantized to 8 bits per plane. Leaves are ranges of up to 3 triangles in a separate triangle array — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- Quantizing to 8 bits enlarges child boxes conservatively. It increased ray-node and ray-triangle operation counts by only about 3.4% vs full 32-bit precision — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- **Octant-based child order:** children are stored so that visiting slot `i xor oct` (where `oct` holds the ray-direction sign bits) approximates front-to-back order. This avoids sorting children by hit distance, and octant order came close to distance order in their traffic measurements — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- In their benchmarks, triangles were stored as three float32 vertices padded to 48 bytes, leaving 12 bytes for e.g. the original triangle index. Intersection used the Watertight test of Woop et al. (2013), which they found considerably more accurate than the original Woop (2004) test — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- **Memory:** CWBVH uses 1.65-2.86x less memory than the Aila-Laine BVH2 baseline and 1.18-2.07x less than Guthe's 4-wide BVH, excluding triangles. Guthe 4-wide uses 28% less than baseline, and Binder-Keller stackless uses 30% more because of its hash table — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- The Pascal Titan X ran 1.9x faster than the Maxwell Titan X for bounces 0-1 and 1.6x faster for bounce 4, tracking the ratios of peak GFLOPS and bandwidth. The authors conclude traversal is "primarily limited by instruction issue with coherent rays, and by the memory system with incoherent rays" — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- **TinyBVH layouts:** BVH (32 B nodes, the base), BVH_Verbose (64 B with parent links, for tree surgery), BVH_GPU (64 B nodes storing both child AABBs, i.e. the Aila-Laine layout), BVH4_GPU (compact quantized 4-wide), BVH8_CWBVH (80 B), BVH4_AMD_HW and CWBVH8_AMD_HW (RDNA3/RDNA4 hardware formats), BVH_DOBB (experimental 8-wide with rotated child boxes), BVH_Double/BVH4_Double, and VoxelSet (256^3 brick voxels with DDA) — [TinyBVH README](https://github.com/jbikker/tinybvh)
- The "AILA_LAINE" layout from Aila & Laine 2009 is the one TinyBVH recommends for basic GPU ray tracing — [TinyBVH via search summary](https://github.com/jbikker/tinybvh)
- Gigi (EA SEED) can export vertex data to TinyBVH's "BVH_GPU" format for WebGPU code — [Gigi WebGPU demos](https://electronicarts.github.io/gigi)

### Inferences
- WGSL storage buffers are typed arrays of `u32`/`f32`/`vec4` with 16-byte struct alignment for `vec3`/`vec4` members, so 64-byte (4 x vec4) BVH2 nodes and 80-byte CWBVH nodes (5 x vec4<u32>, bit-cast with `bitcast<f32>`) map directly. Byte extraction uses `extractBits` or shifts, and sign-extending s8 exponents is a shift pair. The CWBVH decode is pure 32-bit integer arithmetic, with no 64-bit types needed. CWBVH's PRMT-based byte tricks (CUDA-specific) must be rewritten with shifts and masks, which adds ALU work. Whether CWBVH's advantage survives on WGSL backends is unmeasured.
- **Triangle storage:** pre-transformed 48-byte triangles (3 x vec4: v0, edges or vertices, plus a packed index) avoid an index-buffer indirection on the hot path. A separate compact attribute buffer (normals, UVs, material ID) is read only at the closest hit.
- **Practical path:**
  1. Start with BVH2 using 64-byte "both children" nodes. A LBVH builds it directly, and a fast BVH4 collapse can follow.
  2. Move to quantized BVH4 or CWBVH only for GI/AO rays once profiling shows memory-bound traversal.
  3. The default `maxStorageBufferBindingSize` is 128 MiB (see the constraints section). That caps a single node buffer at about 1.6M CWBVH nodes or 2M BVH2 nodes unless higher limits are requested.

### Gaps
- I found no published measurements of CWBVH vs BVH2 traversal implemented in WGSL, or on Apple or Intel GPUs.
- I found no measured cost of building CWBVH on the GPU in real time. Ylitie et al. list this as non-trivial future work; H-PLOC's conversion targets AMD BVH4, not CWBVH.

## How should traversal be structured in a compute shader: stacks, stackless, while-while vs if-if, persistent threads, ray sorting, wavefront vs megakernel?

### Takeaway
On GPUs without RT cores, the established recipe is:
- per-thread stack traversal, organized as while-while or speculative while-while;
- persistent threads that pull rays from an atomic counter;
- compressed and partly shared-memory stacks for wide BVHs;
- a wavefront (multi-kernel) organization once material or shading complexity grows. Laine et al. measured 1.36-3.2x path-throughput gains over a megakernel on Kepler.

In WGSL, the per-thread stack is a `var<private>` fixed-size array (register or local memory). Shared-memory stack slices are limited by the 16 KiB default workgroup memory. Persistent threads with a global atomic ray counter are expressible, but WebGPU's lack of forward-progress guarantees makes them riskier than plain one-thread-per-ray dispatches.

### Cited Findings
**Aila & Laine 2009: why GPU traversal was inefficient**
- Test setup: NVIDIA GTX 285, 1024x768. Persistent speculative while-while reached 94.3 Mrays/s measured for primary rays (132.9 simulated, 71%), 92.7 Mrays/s for AO, and 46.0 Mrays/s for diffuse rays in Conference (282K triangles). In Sibenik (80K triangles) the figures were 81.8 primary, 81.3 AO and 36.3 diffuse Mrays/s — [Aila & Laine 2009](https://research.nvidia.com/sites/default/files/pubs/2009-08_Understanding-the-Efficiency/aila2009hpg_paper.pdf)
- They concluded the gap between simulated and measured performance was not explained by memory bandwidth but by work distribution. Ray execution times vary wildly, and long-running warps "keep distribution slots hostage." Persistent threads (launch just enough threads to fill the machine; fetch work from a global pool with an atomic counter) made packet traversal 1.5-2.2x faster, within 10-20% of the theoretical bound — [Aila & Laine 2009](https://research.nvidia.com/sites/default/files/pubs/2009-08_Understanding-the-Efficiency/aila2009hpg_paper.pdf)
- "while-while" means: loop through inner nodes until reaching a leaf, then loop through that leaf's primitives. "if-if" does one step of either per iteration, which gives better SIMD efficiency in traversal and makes the slowest warps about 30% faster. Persistent while-while beat packet traversal in all cases, by about 2x for diffuse rays. Speculative traversal lets a lane that found a leaf keep traversing (postponing the leaf) so it stays in step with the warp — [Aila & Laine 2009](https://research.nvidia.com/sites/default/files/pubs/2009-08_Understanding-the-Efficiency/aila2009hpg_paper.pdf)

**Ylitie et al. 2017: wide-BVH traversal mechanics**
- The traversal stack is compressed. Each entry holds a "node group" (a base index plus an 8-bit hit mask of remaining children) or a triangle group, so one entry can stand for several children. At most 12 entries (96 bytes) live in shared memory, spilling to thread-local memory beyond that — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- Triangle tests are postponed when fewer than Rt = 20% of active lanes want one, which improves SIMD utilization. Without this, up to 90% of threads may idle during triangle tests. Dynamic ray fetch in persistent threads uses a "lost work" counter (Nw = 16, Nd = 4) — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- Full traversal stacks generate high DRAM traffic because GPU caches are too small for them. Most stackless methods (Hapala 2013, Áfra & Szirmay-Kalos 2014) reported lower performance than a full stack. Binder & Keller (2016) were the exception, outperforming stack-based traversal with hash-table backtracking. In Ylitie's tests, Binder-Keller stackless was 18-32% faster than the Aila-Laine baseline, and CWBVH was 1.86-2.07x faster than stackless for incoherent rays — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)

**Laine et al. 2013: "Megakernels considered harmful" (wavefront path tracing)**
- Path tracing is split into a logic kernel, a new-path kernel, per-material kernels, and ray-cast kernels (extension and shadow), communicating through path state in global memory and queues. The pool holds 1M paths at 212 bytes each (212 MB), and each queue takes 4 MB. Growing the pool to 8M paths (1.7 GB) gained only 5% — [Laine et al. 2013](https://research.nvidia.com/sites/default/files/pubs/2013-07_Megakernels-Considered-Harmful/laine2013hpg_paper.pdf)
- Measured on a Tesla K20 (GK110 Kepler), in Mpaths/s: CARPAINT (9.5K triangles) went from 42.99 (megakernel) to 58.38 (wavefront), +36%. CITY (879K) went from 5.41 to 9.70, +79%. CONFERENCE (283K) went from 2.71 to 8.71, +221%. In CONFERENCE, megakernel thread utilization was 23% vs 53% for wavefront. The gains come from low-register ray-cast kernels (better latency hiding, code fits the instruction cache) and from removing material divergence — [Laine et al. 2013](https://research.nvidia.com/sites/default/files/pubs/2013-07_Megakernels-Considered-Harmful/laine2013hpg_paper.pdf)
- A structure-of-arrays layout of path state gave an 80% total speedup over array-of-structures. Warp-coalesced atomics for queue pushes gave 40% — [Laine et al. 2013](https://research.nvidia.com/sites/default/files/pubs/2013-07_Megakernels-Considered-Harmful/laine2013hpg_paper.pdf)
- A 2026 re-test with hardware ray queries (Vulkan, RTX 3060 Ti, "A Beautiful Game" glTF scene) found wavefront at 13.58 ms vs megakernel at 15.47 ms, a 1.16x speedup. The authors attribute it to memory behavior and locality, and note that neither design saturated any GPU unit — [arXiv 2605.27323](https://arxiv.org/html/2605.27323)

**Persistent threads and forward progress in WebGPU**
- WebGPU gives no forward-progress guarantee between workgroups. "Sometimes there can be forward progress between subgroups, but you can't count on it." Single-pass algorithms that spin-wait on other workgroups may deadlock or stall, which is especially noticeable on Apple Silicon — [Linebender GPU sorting wiki](https://linebender.org/wiki/gpu/sorting/); [Gridwise sort](https://gridwise-webgpu.github.io/gridwise/sort)

### Inferences
- **Recommended WGSL traversal kernel:**
  - one thread per ray;
  - a `var<private> stack: array<u32, 32>` for BVH2, or 24-32 entries, which is enough for LBVH depths on typical game BLASes, with an overflow guard;
  - a while-while loop with "both children" node fetch, nearer child first, farther child pushed;
  - early-out for shadow and AO rays (any hit terminates);
  - a two-level ray transform at TLAS leaves.

  Persistent threads are not required. They pay off only if the atomic work queue never spins waiting on another workgroup, and a simple `atomicAdd` ray-fetch loop doesn't wait on anyone, so it is safe. The decision is about load balance, not correctness.
- WGSL `var<private>` arrays indexed dynamically usually spill to local or scratch memory on many backends. The Ylitie data on stack traffic suggests keeping the stack short and compressed: store node-index plus hit-mask entries for wide BVHs, or use a short stack with a restart fallback. Exact register and spill behavior depends on Tint/Naga plus the vendor compiler and must be profiled.
- Shared-memory stack slices: 12 entries x 4 bytes x 64 threads is 3 KiB, within the 16 KiB default `maxComputeWorkgroupStorageSize`. A Ylitie-style shared stack top is therefore feasible in WGSL, but WGSL has no warp-synchronous guarantees without subgroups.
- **Megakernel vs wavefront for a game engine:** for one or two bounces with a single uber-material, a megakernel (or "ray-cast-only" kernels writing hit records, then a separate shading pass) is simpler and avoids huge path-state buffers. Laine's evidence favors at least separating ray casting from material evaluation once materials diverge, which in a deferred-style engine falls out naturally: trace kernel, hit buffer, shade kernel.
- **Ray sorting/binning for coherence:** a common approach is binning secondary rays by direction octant and origin cell, or by Morton code of origin and direction, before tracing. It is a natural add-on to a wavefront design, since the radix sort already exists for the LBVH.

### Gaps
- I found no sources in this session quantifying ray sorting/binning gains on modern GPUs, nor short-stack or restart-trail traversal measurements (Laine 2010 restart trail; Hapala 2013).
- I found no WGSL-specific measurements of private-array stack spilling or register pressure (e.g., Tint/Dawn on D3D12, Vulkan, or Metal).

## How should alpha-tested geometry (foliage) and closest-hit material evaluation be handled without callable shaders or bindless?

### Takeaway
Alpha testing in a compute tracer is a branch at the leaf triangle test: fetch the UV and alpha-mask texel, and reject the hit if it is below the cutoff. Its cost comes from the texture fetch inside the inner loop, which opacity micro-maps (supported by TinyBVH) avoid. Closest-hit material evaluation must be a `switch` on material/shader ID, as WebRTX does via its Shader Binding Table emulation, or a separate material-binned shading pass. Without bindless, textures must live in atlases or `texture_2d_array` layers, within the 16-textures-per-stage default.

### Cited Findings
- TinyBVH supports opacity micro maps via `SetOpacityMicroMaps(mapData, N)`, attaching an N x N opacity map per triangle (after Gruen et al. 2020), which its SIMD leaf tests apply. The README describes no separate alpha-test features — [TinyBVH README](https://github.com/jbikker/tinybvh)
- WebRTX emulates the Vulkan RT pipeline (raygen, closest-hit, any-hit, miss, intersection) on WebGPU in pure compute. A GLSL parser renames entry points and shared payload variables so every stage merges into one compute shader. The internal traversal calls user functions "by looking up function handles and parameters in the Shader Binding Table." Shaders go GLSL to SPIR-V (glslang.js) to WGSL (naga) — [WebRTX](https://github.com/codedhead/webrtx)
- The wgpu-path-tracing README notes that WebGPU lacks ray tracing pipelines and bindless resources, so the tracer must be built on compute shaders — [re-ovo/wgpu-path-tracing listing](https://awesome.ecosyste.ms/projects/github.com%2Fre-ovo%2Fwgpu-path-tracing)
- Bevy Solari, which needs native wgpu, requires `EXPERIMENTAL_RAY_QUERY` and `BUFFER_BINDING_ARRAY`, and in 0.18.0 also `TEXTURE_BINDING_ARRAY`, i.e. binding arrays as a bindless substitute. These are native-only wgpu features, not browser WebGPU — [bevy_solari 0.18.0 lib.rs](https://docs.rs/crate/bevy_solari/0.18.0/source/src/lib.rs); [wgpu ray tracing docs](https://wgpu.rs/doc/wgpu/documentation/extensions/ray_tracing/index.html)
- WebGPU default limits: 16 sampled textures per shader stage, 256 texture array layers, 4 bind groups, 8 storage buffers per stage — [MDN GPUSupportedLimits](https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits)
- In three-mesh-bvh's WebGPU work, the older `wgsl`/`wgslFn` TSL helper exports were deprecated because they "do not work correctly on most platforms" due to WGSL restrictions on passing storage-buffer pointers across function boundaries. Custom queries now go through `BVHComputeData.getShapecastFn` — [three-mesh-bvh releases](https://github.com/gkjohnson/three-mesh-bvh/releases); [three.js forum thread](https://discourse.threejs.org/t/three-mesh-bvh-a-plugin-for-fast-geometry-raycasting-and-spatial-queries/26394?page=4)
- Laine et al. grouped "simple" materials into one kernel and gave expensive materials their own kernels, with per-material queues — [Laine et al. 2013](https://research.nvidia.com/sites/default/files/pubs/2013-07_Megakernels-Considered-Harmful/laine2013hpg_paper.pdf)
- Lumen's software tracer handles foliage only if "Affect Distance Field Lighting" is enabled. Materials with World Position Offset are unsupported, and distance fields follow the mesh asset's material, not component overrides — [Lumen technical details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)

### Inferences
- **Recommended WGSL design:**
  1. Store a per-triangle (or per-BLAS-range) flag bit for "alpha-tested" in the 12 spare bytes of the 48-byte triangle record, so opaque triangles skip any texture work.
  2. For flagged triangles, compute barycentrics, fetch UVs from the attribute buffer, and sample a low-res alpha atlas with `textureSampleLevel` (explicit LOD; implicit derivatives aren't available in compute). Shadow and AO rays can then terminate on the first accepted hit.
  3. Precompute per-triangle 1-bit opacity micro-maps (e.g., 8x8 bits = 2 u32 per triangle) offline from the alpha texture. This resolves most foliage tests without a texture fetch, falling back to the texture only for "unknown" micro-triangles. That mirrors the OMM idea TinyBVH supports.
- WGSL module-scope storage bindings are globally accessible, so traversal and material functions should read module-scope `var<storage>` arrays directly instead of taking `ptr<storage>` parameters. This sidesteps the three-mesh-bvh pointer restriction.
- **Material evaluation:** write a G-buffer-like hit record (instance ID, primitive ID, barycentrics, t) from the trace kernel, then run a shading kernel with a `switch(materialType)` over a small set of uber-material models. Textures come from a few large 2D array textures, grouped by resolution, using `layer + uv` per material. This also lets a ray-traced pass reuse the raster path's material data.

### Gaps
- I found no measured cost of alpha-tested foliage in compute-shader traversal (e.g., Mrays/s with vs without alpha), nor WebGPU-specific OMM implementations.

## What throughput (Mrays/s) does compute-shader traversal reach on modern GPUs, compared with hardware RT?

### Takeaway
Hard, like-for-like numbers are scarce. Reference points:
- Pascal Titan X, CWBVH (compute, CUDA): about 0.6-2.6 Grays/s primary and 0.08-1.1 Grays/s incoherent, depending on scene.
- TinyBVH's author claims up to 5 Grays/s on an RTX 5080 Laptop in Sponza with a basic BVH2 compute kernel.
- Hardware RT typically gives 1.7-5x more in production renderers (Blender reports, not like-for-like).

No published Mrays/s for WGSL traversal on any GPU was found.

### Cited Findings
- **CWBVH (Ylitie), CUDA on Titan X Pascal, 2048x2048,** Mrays/s for bounce 0 (primary) / 1 (diffuse) / 4 (highly incoherent):
  - Conference: 2642 / 1224 / 1093 (Aila-Laine baseline: 1412 / 432 / 331).
  - CrySponza: 1163 / 658 / 557 (baseline 918 / 276 / 187).
  - San Miguel: 629 / 311 / 162 (baseline 423 / 118 / 59).
  - Hairball: 564 / 244 / 83 (baseline 326 / 86 / 31).
  - Powerplant at 12.8M triangles was included in the tests.

  Average speedups: 2.24-2.70x over baseline for incoherent rays, about 10% over Binder-Keller stackless for primary rays — [Ylitie et al. 2017](https://research.nvidia.com/sites/default/files/publications/ylitie2017hpg-paper.pdf)
- **Aila-Laine 2009, GTX 285:** 82-94 Mrays/s primary and 36-46 Mrays/s diffuse in 80K-282K-triangle scenes — [Aila & Laine 2009](https://research.nvidia.com/sites/default/files/pubs/2009-08_Understanding-the-Efficiency/aila2009hpg_paper.pdf)
- **TinyBVH:** "Up to 5 billion rays per second on an RTX5080 laptop GPU in Sponza, using the basic binary BVH format," described as equivalent to 5 rays per pixel at 4K at 120 Hz. This is the author's claim; ray type and methodology are not specified in the README text — [TinyBVH README](https://github.com/jbikker/tinybvh)
- **RDNA 2/3:** the shader cores run the BVH traversal loop while texture-unit "ray accelerators" do the box and triangle tests. One analysis measured RDNA 3 averaging 45.2 billion box tests and 5.22 billion triangle tests per second in a specific game shader. NVIDIA's RT cores include both intersection engines and traversal hardware — [Chips and Cheese](https://chipsandcheese.com/p/raytracing-on-amds-rdna-2-3-and-nvidias-turing-and-pascal)
- **Blender Cycles:** a developer comparing hardware RT on vs off reported gains of "100%-270% for Intel, 70-400% on Nvidia", and called the comparison "technically unfair" because the renders differed — [Blender devtalk](https://devtalk.blender.org/t/cycles-amd-hip-device-feedback/21400/523)
- **Driver-built hardware BVHs differ widely:** a 2025 comparison listed the RTX 4090 at "45 MB | 25.7" vs radv (Mesa 25.0) at "241 MB | 137.4" for the same scene. Units are not stated in the snippet, so the second column should not be read as a throughput — [zeux.io, Measuring acceleration structures](https://zeux.io/2025/03/31/measuring-acceleration-structures/)
- **WebGPU path tracer (OpenPBR, Chrome 126), not performance-optimized:** at 512x512, 100 spp, max depth 5, it took 790-1059 ms on an RTX 3080 and about 2.0-2.3 s on an Apple M1 Max, for 10K-1.07M-triangle CAD scenes. The BVH was built on the CPU, taking 8-383 ms. No Mrays/s were reported — [arXiv 2407.19977](https://arxiv.org/html/2407.19977v1)

### Inferences
- The OpenPBR numbers bound WebGPU throughput loosely: 512² x 100 spp is 26.2M paths, at most 5 segments each, so at most about 131M ray segments in about 0.79 s, i.e. at most about 165 Mrays/s on an RTX 3080. That is roughly an order of magnitude below CUDA CWBVH figures on older hardware, consistent with the authors calling it unoptimized. It is a ceiling estimate, not a measurement.
- **Budgeting heuristic:** a well-written WGSL BVH2 or BVH4 tracer on a current mid/high-end desktop GPU should plausibly reach hundreds of Mrays/s to low Grays/s for coherent primary or shadow rays and a few hundred Mrays/s for incoherent GI rays. One 1080p ray per pixel is 2.07M rays, so 1 ray per pixel per effect costs on the order of 1-10 ms depending on coherence and GPU. This extrapolates from CUDA results and must be validated by benchmarking in the engine.
- Hardware RT's advantage is largest for incoherent rays and complex scenes, where software traversal is memory-latency-bound (Ylitie's finding), which suggests incoherent GI rays are where a compute tracer falls furthest behind.

### Gaps
- No source found gives like-for-like Mrays/s for compute-shader traversal vs DXR/Vulkan RT on the same GPU, scene and ray distribution for current NVIDIA (Ada/Blackwell), AMD (RDNA3/4), Intel (Arc) or Apple (M-series) GPUs.
- No published WGSL traversal Mrays/s figures were found for any GPU.

## Which libraries and open-source implementations are worth studying or porting, especially WebGPU/WGSL ones, and under what licenses?

### Takeaway
TinyBVH (MIT) is the best single reference: CPU SAH, SBVH and H-PLOC builders, every major GPU layout, TLAS/BLAS, refit and OMM, with OpenCL, compute, DX12, Vulkan and Slang (CWBVH) traversal kernels, already used for WebGPU ray tracing by EA SEED's Gigi. WGSL-native references are smaller projects: WebRTX (MIT, RT-pipeline emulation), three-mesh-bvh's WebGPU compute queries, kiss3d's WGSL raytrace preamble, and several hobby path tracers. WebGPU sorting code comes from Gridwise, wgpu_sort and PlayCanvas.

### Cited Findings
- **TinyBVH** (Jacco Bikker, MIT):
  - single-header "Sane C++" library with no dependencies;
  - GPU examples in OpenCL (`tiny_ocl.h`), OpenGL compute, DX12 and Vulkan, plus a Slang port of CWBVH traversal (`traverse_cwbvh.slang`) that compiles to SPIR-V, Metal and HLSL;
  - traversal of AMD hardware BVHs from OpenCL;
  - bindings for C, Rust, Python, .NET and Unity.

  The README lists EA SEED's Gigi (WebGPU ray tracing), MuTracer (WebGPU path tracing in the browser) and Wonderland Engine (WebGL ray tracing) as users — [TinyBVH](https://github.com/jbikker/tinybvh)
- **Gigi Tiny BVH demo** (EA SEED): ray tracing with a TinyBVH-built BVH and traversal code adapted from the library, in WebGPU (Bunny and Sponza). The Gigi Viewer exports "BVH_GPU" data for WebGPU code — [Gigi WebGPU demos](https://electronicarts.github.io/gigi)
- **"How to build a BVH"** tutorial code (Unlicense), with GPU parts 9a/9b — [jbikker/bvh_article](https://github.com/jbikker/bvh_article)
- **unity-tinybvh:** uses CWBVH construction in a wavefront path tracer — [andr3wmac/unity-tinybvh](https://github.com/andr3wmac/unity-tinybvh)
- **WebRTX** (MIT): a Vulkan-style RT API emulated in WebGPU compute. The BVH is built on the host (Rust; wasm-pack is a build dependency) and flattened for stackless GPU traversal. Tested only in Chrome; no performance numbers published — [WebRTX](https://github.com/codedhead/webrtx)
- **three-mesh-bvh:** WebGPU compute raycast and distance queries via `three-mesh-bvh/webgpu` and `BVHComputeData` (packs scene BVHs into storage buffers for TSL), with a compute ray-tracing demo and an SDF-generation demo. Some users reported Safari issues — [three-mesh-bvh releases](https://github.com/gkjohnson/three-mesh-bvh/releases); [three.js forum thread](https://discourse.threejs.org/t/three-mesh-bvh-a-plugin-for-fast-geometry-raycasting-and-spatial-queries/26394?page=4)
- **Smaller WGSL tracers:**
  - gnikoloff/webgpu-raytracer (compute path tracer with its own BVH generation) — [repo](https://www.github.com/gnikoloff/webgpu-raytracer)
  - re-ovo/wgpu-path-tracing — [listing](https://awesome.ecosyste.ms/projects/github.com%2Fre-ovo%2Fwgpu-path-tracing)
  - ooofreakooo/webgpu_simple_pathtracer (BLAS/TLAS, SAH) — [listing](https://awesome.ecosyste.ms/projects/github.com%2Fooofreakooo%2Fwebgpu_simple_pathtracer)
  - kiss3d's `rt_preamble.wgsl`, plus an `rt_intersect_rayquery.wgsl` variant for native ray queries — [docs.rs kiss3d](https://docs.rs/crate/kiss3d/0.45.1/source/src/builtin/raytrace/rt_preamble.wgsl)
  - luma.gl experimental `gpu-bvh` — [luma.gl](https://luma.gl/next/docs/api-reference/experimental/gpu-primitives/gpu-bvh)
  - a 2D GPU-generated BVH write-up — [Alister Chowdhury](https://alister-chowdhury.github.io/posts/20231228-raytracing-2d-gpu-bvh)
  - skal65535's in-browser WebGPU BVH demo — [skal65535.github.io/BVH](https://skal65535.github.io/BVH)
- **Rust BVH crates:** obvhs has a PLOC module (CPU) — [docs.rs obvhs](https://docs.rs/crate/obvhs/0.3.0/source/src/ploc/mod.rs). tinybvh-rs includes a CWBVH layout — [docs.rs tinybvh-rs](https://docs.rs/tinybvh-rs/latest/src/tinybvh_rs/layouts/cwbvh.rs.html)
- **WebGPU sorting:**
  - Gridwise (OneSweep with look-back fallback, u32/u64 keys) — [Gridwise sort](https://gridwise-webgpu.github.io/gridwise/sort)
  - wgpu_sort, whose notes said subgroups were unsupported in wgpu at the time — [KeKsBoTer/wgpu_sort](https://github.com/KeKsBoTer/wgpu_sort)
  - PlayCanvas portable and OneSweep radix sorts — [PlayCanvas](https://api.playcanvas.com/engine/variables/RADIX_SORT_PORTABLE.html)
- **Bevy Solari** is a real-time RT GI renderer, but it relies on native wgpu hardware ray queries (inline only; wgpu has no RT pipelines), so it is not portable to browser WebGPU. It is still useful for its denoising and GI architecture — [Solari blog (jms55)](https://jms55.github.io/posts/2025-09-20-solari-bevy-0-17); [bevy_solari lib.rs](https://docs.rs/crate/bevy_solari/0.18.0/source/src/lib.rs)
- The H-PLOC paper presents its algorithms as "simple to implement" for integration into existing frameworks (HIP reference). TinyBVH's H-PLOC matches NexusBVH's CUDA code — [H-PLOC](https://gpuopen.com/download/publications/HPLOC.pdf); [TinyBVH](https://github.com/jbikker/tinybvh)

### Inferences
- **Lowest-risk route for a WebGPU engine:**
  1. Use TinyBVH or similar C++/WASM, or a TypeScript port, for CPU-side SAH/SBVH BLAS builds of static meshes. Export the BVH_GPU (64 B) or BVH4_GPU layout.
  2. Port the matching OpenCL or Slang traversal kernel to WGSL. Slang can emit WGSL in recent versions; not verified here.
  3. Write GPU LBVH (sort plus Apetrei pass) for the TLAS and deforming BLASes.

  The MIT license makes TinyBVH safe to vendor with attribution.

### Gaps
- Licenses for three-mesh-bvh (believed MIT), gnikoloff/webgpu-raytracer, re-ovo/wgpu-path-tracing, Gridwise and luma.gl were not verified in this session.
- I did not locate the Gigi Tiny BVH WGSL source file, or MuTracer's repo, to confirm their traversal design.
- Use.GPU and Bevy's non-Solari paths were not examined.

## Which alternatives to triangle BVHs trace more cheaply (SDFs, voxel/brick structures, screen-space first hit), and at what cost and quality?

### Takeaway
Production "software RT" in games mostly avoids triangle BVHs for GI:
- **Lumen** traces screen space first, then per-mesh SDFs for about 2 m, then a merged global SDF, with a surface cache for hit lighting. About 8 ms for GI plus reflections at 1080p on current consoles (Epic preset).
- **AMD Brixelizer GI** traces sparse 8³ SDF bricks in 64³-voxel cascades with a 3-level AABB tree. About 2 ms at 4K on an RX 7900 XTX and 1.7 ms at 1080p on an RX 7600 XT.

These methods give reliable occlusion and empty-space skipping at the cost of lost thin/small detail, light leaking, no hit material data (hence radiance caches), and poor support for skinned or WPO geometry. Both are compute-only and map well onto WGSL (3D textures, R8 atlases).

### Cited Findings
**Lumen (Epic)**
- Lumen tries screen traces first, then falls back to mesh SDFs ("Detail Tracing": each mesh's own SDF for the first 2 m, then the Global Distance Field) or Global-SDF-only tracing ("Global Tracing", the fastest and the engine default) — [Lumen technical details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- **Limits:**
  - Thin surfaces leak light; walls should be at least 10 cm thick.
  - Large single meshes self-occlude.
  - WPO is unsupported.
  - Only static meshes, instanced static meshes and landscape enter the software Lumen scene (no skinned meshes listed).
  - The scene covers about 200 m around the camera, extendable to 800 m, beyond which only screen traces apply.
  - Each mesh gets 12 surface-cache cards by default.

  — [Lumen technical details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- Software tracing is the only performant option in scenes with many overlapping instances. Hardware RT is required for high-quality mirror reflections and supports skinned meshes and hit lighting — [Lumen technical details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- Global SDF tracing makes trace cost independent of instance count and overlap. Updating the global field still scales with instances but is heavily cached — [Lumen performance guide](https://dev.epicgames.com/documentation/ja-jp/unreal-engine/lumen-performance-guide-for-unreal-engine)
- The Epic scalability level costs about 8 ms for GI plus reflections at 1080p internal resolution on current consoles, relying on TSR — [Lumen technical details](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine)
- The SIGGRAPH 2022 talk explains the choice of mesh SDFs: card heightfields leaked and could not cover everything, while SDFs give reliable occlusion, full coverage and fast sphere-traced empty-space skipping. An SDF hit yields position and normal but no material or lighting, hence the surface cache. This comes from a search summary of the slides; the deck itself was not read in full — [SIGGRAPH 2022 Advances, Lumen (Wright et al.)](https://advances.realtimerendering.com/s2022/SIGGRAPH2022-Advances-Lumen-Wright%20et%20al.pdf)

**AMD FidelityFX Brixelizer and Brixelizer GI (GDC 2024)**
- **Structure:**
  - It builds cascades of sparse distance fields around a position, each cascade a 64³ voxel grid.
  - Voxels intersecting geometry get an 8³ "brick" (local SDF) in a shared 3D R8_UNORM brick atlas.
  - A 3-level AABB tree over bricks is built bottom-up per cascade.
  - Cascades are clipmaps; camera movement invalidates bricks.
  - It works with static and dynamic geometry.

  — [GDC 2024 Brixelizer GI slides](https://gpuopen.com/download/GDC2024_GI_with_AMD_FidelityFX_Brixelizer.pdf)
- **GI pipeline:**
  - Material data and UVs are not available at hits, so a radiance cache (4³ per brick) is filled by reprojecting the previous frame's lighting.
  - Screen probes use 8x8 octahedral encoding, one per 8x8 tile.
  - Brick-level spherical harmonics propagate to neighbors.
  - One cascade updates per frame, the detailed ones more often.

  — [GDC 2024 Brixelizer GI slides](https://gpuopen.com/download/GDC2024_GI_with_AMD_FidelityFX_Brixelizer.pdf)
- **Performance**, default half-resolution internal: about 2 ms at 4K on an RX 7900 XTX, about 2.2 ms at 4K on an RTX 4080, and about 1.7 ms at 1080p on an RX 7600 XT. **Memory:** about 16 MB of internal buffers, a 128 MB SDF atlas, and 1 MB per cascade, plus GI buffers of about 110 MB (1080p, 0.5x scale) to about 500 MB (4K, 1x) — [GDC 2024 Brixelizer GI slides](https://gpuopen.com/download/GDC2024_GI_with_AMD_FidelityFX_Brixelizer.pdf)
- **Limits:** the radiance cache is filled only from screen-space information, so surfaces must have been in view, and small-scale detail is lost (recoverable with SSAO/SSGI). AMD positions it as a fallback for ray-traced dynamic GI on lower-end platforms — [GDC 2024 Brixelizer GI slides](https://gpuopen.com/download/GDC2024_GI_with_AMD_FidelityFX_Brixelizer.pdf)
- On an RX 7900 XTX, Brixelizer tracing was faster than DXR for most of its test, and the two traded blows in Sponza. Longer rays cost more, and larger voxels trade accuracy for speed and cheaper updates. A forced full rebuild of the roughly 40M-triangle Toy Shop scene is the worst case. This comes from a search summary of AMD's introduction article — [Introducing AMD FidelityFX Brixelizer](https://gpuopen.com/learn/introducing-amd-fidelityfx-brixelizer/)

**Voxels in TinyBVH**
- TinyBVH includes a "VoxelSet": a 256³ brick-based voxel object with DDA traversal — [TinyBVH](https://github.com/jbikker/tinybvh)

### Inferences
- **For a WebGPU engine, a hybrid is the pragmatic path:**
  1. Hierarchical-depth screen-space trace first (already common for SSR/SSGI).
  2. On miss or offscreen, a global SDF clipmap (3D `r8unorm`/`r16float` textures, within the default `maxTextureDimension3D` of 2048) or Brixelizer-style sparse bricks, for diffuse GI and AO.
  3. A triangle BVH only where exact hits matter: sharp reflections, hard shadows from small sources, or picking.

  SDF and brick tracing needs no stacks, no 64-bit atomics and no subgroups, so it avoids most WGSL gaps. Brick allocation needs only 32-bit atomic counters.
- Skinned characters are the weak spot for SDF methods (Lumen excludes them from software tracing). Common workarounds are capsule or sphere proxies for character occlusion, or a small per-frame triangle BVH just for characters, refit each frame, traced alongside the SDF.

### Gaps
- No ms breakdown for Lumen's software tracing alone (vs total GI plus reflections) was found. The SIGGRAPH 2022 slides were not read in full.
- Brixelizer's own build/update ms per frame (as opposed to the GI total) was not found in the slides' text; its "trace vs DXR" chart values were not extracted.
- Sparse voxel octree and DDA cost/quality numbers comparable to the above were not found in this session.

## What WGSL/WebGPU constraints affect BVH build and traversal, and what are the workarounds?

### Takeaway
The binding constraints are:
- **[WebGPU gap]** no 64-bit atomics in core WGSL (a `vec2u` min/max proposal is accepted but experimental);
- **[WebGPU gap]** no forward-progress guarantee between workgroups, which breaks or endangers single-pass decoupled look-back and spin-waiting kernels, especially on Apple;
- subgroups are optional (Chrome 134+) with variable size, and there is no subgroup barrier;
- 16 KiB default workgroup memory, a 128 MiB default storage binding, 8 storage buffers per stage, 4 bind groups;
- **[WebGPU gap]** no bindless and no hardware RT.

Algorithms built on 32-bit atomics and multi-dispatch phases (LBVH, refit, stack traversal, SDF tracing) are fully portable.

### Cited Findings
- **Default limits:**
  - `maxStorageBufferBindingSize` 128 MiB, `maxBufferSize` 256 MiB;
  - `maxStorageBuffersPerShaderStage` 8, `maxBindGroups` 4, `maxBindingsPerBindGroup` 640;
  - `maxComputeWorkgroupStorageSize` 16384 bytes;
  - `maxComputeInvocationsPerWorkgroup` 256, `maxComputeWorkgroupsPerDimension` 65535;
  - `maxSampledTexturesPerShaderStage` 16, `maxStorageTexturesPerShaderStage` 4;
  - `maxTextureDimension3D` 2048, `maxTextureArrayLayers` 256.

  Browsers report tiered values, not exact hardware limits — [MDN GPUSupportedLimits](https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits)
- **Subgroups** shipped in Chrome 134 (February 2025) as the optional `"subgroups"` feature. WGSL needs `enable subgroups;`, which exposes `subgroup_invocation_id`, `subgroup_size`, `subgroupAdd`, `subgroupBallot`, `subgroupBroadcast`, `subgroupShuffle` and quad ops. Sizes must be queried via `subgroupMinSize`/`subgroupMaxSize` — [Chrome: New in WebGPU 134](https://developer.chrome.com/blog/new-in-webgpu-134)
- The WebGPU subgroup proposal lacks a subgroup barrier (gpuweb#4437). Emulating warp-level multi-split with workgroup memory works, but an emulated "warp" of 16 beat 32 because emulated ballot scales linearly — [Linebender GPU sorting wiki](https://linebender.org/wiki/gpu/sorting/); [gpuweb#4437](https://github.com/gpuweb/gpuweb/issues/4437)
- **64-bit atomics:**
  - The atomic-64 min/max proposal (renamed "atomic vec2u") is accepted, but Dawn's implementation is experimental and not in the official spec, with no CTS tests. On Vulkan it lowers to an internal u64 atomic.
  - On Metal, u64 min/max exists only on certain Apple GPU families, is store-only (no returned prior value) and works on storage memory only, not workgroup memory.

  — [Dawn commit (Vulkan)](https://dawn.googlesource.com/dawn/+/f8bb650b474fcec02e883472cf4e31abb5f02dcc); [Dawn commit (Metal)](https://dawn.googlesource.com/dawn/+/b620b2fe514a5ee2e6a2d924fd998c514019da87); [W3C GPU WG activity 2026](https://www.w3.org/groups/wg/gpu/activity/2026/)
- A July 2025 thesis states 64-bit atomics were impossible under the WebGPU spec at that time — [Futhark BSc thesis](https://www.futhark-lang.org/student-projects/caleb-bsc-thesis.pdf)
- **Forward progress:** look-back sorts must fall back to redundant recomputation on GPUs without forward-progress guarantees (Gridwise does both). Single-pass approaches may deadlock or stall on Apple Silicon. A Dawn developer: forward progress between subgroups "can't [be counted] on" — [Gridwise sort](https://gridwise-webgpu.github.io/gridwise/sort); [Linebender GPU sorting wiki](https://linebender.org/wiki/gpu/sorting/)
- WGSL cannot alias atomic and non-atomic workgroup memory, so staging through atomic workgroup arrays adds atomic loads and stores per key. u64 keys must be `vec2u` — [Gridwise sort](https://gridwise-webgpu.github.io/gridwise/sort)
- WGSL restricts passing storage-buffer pointers across function boundaries, which broke three-mesh-bvh's generic WGSL helper functions on most platforms — [three-mesh-bvh releases](https://github.com/gkjohnson/three-mesh-bvh/releases)
- **No hardware RT in browser WebGPU.** wgpu exposes inline ray queries only as a native, experimental `EXPERIMENTAL_RAY_QUERY` feature (naga supports ray queries only, no RT pipelines). A WebRTX-style compute emulation is the browser option — [wgpu ray tracing docs](https://wgpu.rs/doc/wgpu/documentation/extensions/ray_tracing/index.html); [WebRTX](https://github.com/codedhead/webrtx)

### Inferences
**Workaround table:**

| Need | Workaround |
|---|---|
| 64-bit Morton key+index (H-PLOC, LBVH) | Sort u32 key + u32 value pairs (4 radix passes), or `vec2u` keys (8 passes). |
| Atomic min on (distance, index) pairs, e.g. PLOC++'s nearest-neighbor propagation | Pack a 16-20-bit quantized distance plus a 12-16-bit local index into one u32, or use a two-phase min-then-match. |
| Single-pass scan, sort, or wide-BVH conversion | Use reduce-then-scan or multi-dispatch-per-level variants. If look-back is kept, add Gridwise-style fallback. Never spin-wait on another workgroup without a fallback. |
| Wave-wide clustering (H-PLOC inner loop) | Use subgroups when available (check the `subgroupMinSize`..`subgroupMaxSize` range); fall back to workgroup-memory emulation with barriers. |
| Large scenes over 128 MiB per binding | Request higher limits at device creation (adapter permitting), or split node and triangle arrays across multiple bindings. Count against the 8-storage-buffers-per-stage default. |
| Bindless textures | Texture arrays or atlases; material switch statements. |

### Gaps
- No authoritative statement on whether any browser exposes 64-bit atomics to WGSL by default today (late 2026). The proposal is "accepted/merged", but shipping status was not confirmed.
- No measurements found of subgroup-size variability effects on BVH build or traversal kernels across vendors in WebGPU.
