// The GPU splat sort (render/splats.ts, WebGPU), pass 3 of 4: the histogram turned into where each key's splats
// start in the order (an exclusive prefix sum over its 65536 buckets), and the draw's arguments: as many instances
// as splats took a key.
//
// One workgroup of 256: each thread sums its run of 256 buckets, the runs' sums are scanned in shared memory, and
// each thread writes its run's starts.
//
// Compute only, so no GLSL half (tools/wgslTranslate.mjs translates raster stages alone).

@group(0) @binding(0) var<storage, read_write> histogram: array<u32>;
// drawIndexedIndirect's five: index count, instance count, first index, base vertex, first instance.
@group(0) @binding(1) var<storage, read_write> args: array<u32>;

const RUN: u32 = 256u;
var<workgroup> sums: array<u32, 256>;

@compute @workgroup_size(256)
fn cs_main(@builtin(local_invocation_id) lid: vec3<u32>) {
    let t = lid.x;
    let first = t * RUN;
    var total = 0u;
    for (var k = 0u; k < RUN; k = k + 1u) { total = total + histogram[first + k]; }
    sums[t] = total;
    workgroupBarrier();
    // Hillis-Steele over the 256 run sums: inclusive.
    for (var step = 1u; step < 256u; step = step * 2u) {
        var add = 0u;
        if (t >= step) { add = sums[t - step]; }
        workgroupBarrier();
        sums[t] = sums[t] + add;
        workgroupBarrier();
    }
    var at = sums[t] - total;
    for (var k = 0u; k < RUN; k = k + 1u) {
        let c = histogram[first + k];
        histogram[first + k] = at;
        at = at + c;
    }
    if (t == 255u) {
        args[0] = 6u;
        args[1] = sums[255];
        args[2] = 0u;
        args[3] = 0u;
        args[4] = 0u;
    }
}
