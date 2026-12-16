// The GPU splat sort (render/splats.ts, WebGPU), pass 2 of 4: every drawn splat's key, and the histogram of keys.
//
// A splat the view cannot see (behind the eye, off the frustum by more than its own size, cropped away, fainter
// than the least opacity drawn) takes no key: it is left out of the order, and out of the draw. The rest take their
// distance along the view, far to near over 65536 buckets between the drawn nodes' farthest and nearest bounds.
//
// One workgroup a 256 splats of a page: x the 16 runs of a page, y the page (its entry in `entries`).
//
// Compute only, so no GLSL half (tools/wgslTranslate.mjs translates raster stages alone).

struct SortParams {
    eye: vec4<f32>,               // the eye, the splats' local frame; w = the least opacity drawn
    forward: vec4<f32>,           // the view's forward, local (unit); w = the splat scale
    depth: vec4<f32>,             // the farthest depth, buckets a metre, 1 for a perspective view, world units a local unit
    cropMin: vec4<f32>,           // xyz local; w = 1 when the crop is on
    cropMax: vec4<f32>,
    planes: array<vec4<f32>, 6>,  // the frustum in the local frame: dot(xyz, p) + w is the world distance inside
    counts: vec4<u32>,            // pages, the data textures' width, splats in the pages, 0
};
@group(0) @binding(0) var<uniform> params: SortParams;
// A page drawn: the page, its splats, the first slot of its keys, 0.
@group(0) @binding(1) var<storage, read> entries: array<vec4<u32>>;
@group(0) @binding(2) var centres: texture_2d<f32>;
@group(0) @binding(3) var covariance: texture_2d<f32>;
@group(0) @binding(4) var<storage, read_write> keys: array<u32>;
@group(0) @binding(5) var<storage, read_write> histogram: array<atomic<u32>>;

const PAGE: u32 = 4096u;
const NO_KEY: u32 = 0xffffffffu;

fn texel(i: u32) -> vec2<i32> {
    let width = params.counts.y;
    return vec2<i32>(i32(i % width), i32(i / width));
}

@compute @workgroup_size(256)
fn cs_main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
    let entry = entries[wg.y];
    let j = wg.x * 256u + lid.x;
    if (j >= entry.y) { return; }
    let slot = entry.z + j;
    let index = entry.x * PAGE + j;
    let centre = textureLoad(centres, texel(index), 0);
    var visible = centre.w >= params.eye.w;
    if (params.cropMin.w > 0.5) {
        visible = visible && all(centre.xyz >= params.cropMin.xyz) && all(centre.xyz <= params.cropMax.xyz);
    }
    let depth = dot(centre.xyz - params.eye.xyz, params.forward.xyz);
    if (params.depth.z > 0.5) { visible = visible && depth > 0.02; }
    if (visible) {
        // Three standard deviations along its widest axis, in world units: what it can still cover past a plane.
        let c0 = textureLoad(covariance, texel(index * 2u), 0);
        let c1 = textureLoad(covariance, texel(index * 2u + 1u), 0);
        let radius = 3.0 * sqrt(max(c0.x, max(c0.w, c1.y))) * params.forward.w * params.depth.w;
        for (var p = 0u; p < 6u; p = p + 1u) {
            let plane = params.planes[p];
            visible = visible && dot(plane.xyz, centre.xyz) + plane.w >= -radius;
        }
    }
    if (!visible) {
        keys[slot] = NO_KEY;
        return;
    }
    let key = u32(clamp((params.depth.x - depth) * params.depth.y, 0.0, 65535.0));
    keys[slot] = key;
    atomicAdd(&histogram[key], 1u);
}
