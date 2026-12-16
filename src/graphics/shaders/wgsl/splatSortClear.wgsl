// The GPU splat sort (render/splats.ts, WebGPU), pass 1 of 4: the histogram emptied for this sort.
//
// Compute only, so no GLSL half (tools/wgslTranslate.mjs translates raster stages alone).

@group(0) @binding(0) var<storage, read_write> histogram: array<u32>;

@compute @workgroup_size(256)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x < arrayLength(&histogram)) { histogram[gid.x] = 0u; }
}
