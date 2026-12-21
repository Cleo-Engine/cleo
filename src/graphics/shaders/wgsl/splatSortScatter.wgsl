// The GPU splat sort (render/splats.ts, WebGPU), pass 4 of 4: every splat that took a key written into the order at
// its key's next free place. Within one of the 65536 depths the order is whatever the GPU's threads make it, which is
// not seen: splats a sixty-five-thousandth of the depth range apart blend the same either way round.
//
// Dispatched as the keys pass is: x the 16 runs of a page, y the page.
//
// Compute only, so no GLSL half (tools/wgslTranslate.mjs translates raster stages alone).

@group(0) @binding(0) var<storage, read> entries: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> keys: array<u32>;
@group(0) @binding(2) var<storage, read_write> starts: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> order: array<u32>;

const PAGE: u32 = 4096u;
const NO_KEY: u32 = 0xffffffffu;

@compute @workgroup_size(256)
fn cs_main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
    let entry = entries[wg.y];
    let j = wg.x * 256u + lid.x;
    if (j >= entry.y) { return; }
    let key = keys[entry.z + j];
    if (key == NO_KEY) { return; }
    let at = atomicAdd(&starts[key], 1u);
    order[at] = entry.x * PAGE + j;
}
