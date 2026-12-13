// ---------------------------------------------------------------------------------------------
// 2D SHADOWS: whether a light reaches a pixel of the flat 2D frame past the Light Occluder 2Ds.
//
// The frame's occluder edges (render/occluders2D.ts) list, for each light that Casts Shadows, the edges of the
// occluders it can reach: a light does not reach a pixel when the segment from the pixel to the light crosses one of
// them. Exact and hard, at any zoom: an edge's shadow runs straight from its ends. The same test as core/math.ts
// `segmentsCross2D`, which the tests hold this to.
//
//   - A "lit inside" occluder lists only its far side (the edges facing away from the light), so a pixel inside it
//     stays lit and one behind it does not; an occluder holding the light is not listed for it.
//   - The key directional light (the 2D sun) tests a ray toward it, across the view.
//   - Shadows are 2D: a light's height above the plane does not change them.
//
// Both functions return 1 (lit) or 0 (blocked); the caller weighs that by how much the surface takes shadows
// (`mix(1.0, visible, receive)`: at 1 a blocked light adds nothing, so the pixel shows the 2D ambient).
//
// The texture: 256 texels a row; texel i < records is light record i's header (first edge texel, edge count, casts),
// in the order the frame packs the records (`cleoClusterLight`'s), texel `records` the sun's; the edges are
// (x0, y0, x1, y1). Binding 10 continues group 3 past chunks/terrainWeather.wgsl's 8 and 9 (the groups are shared,
// see clusteredLights.wgsl); no sampler beside it, it is only `textureLoad`ed.
//
// Include after chunks/clusteredLights.wgsl.
// ---------------------------------------------------------------------------------------------

struct Shadow2DUniforms {
    /** 1 when the frame has edges, the number of light records, how far a ray toward the sun reaches, 0. */
    u_shadow2DInfo: vec4<f32>,
};
@group(1) @binding(3) var<uniform> u_shadow2D: Shadow2DUniforms;

@group(3) @binding(10) var u_occluders2D_texture: texture_2d<f32>;

/** The most edges one light tests (render/occluders2D.ts MAX_OCCLUDER_EDGES_PER_LIGHT). */
const SHADOW_2D_MAX_EDGES: i32 = 512;

/** One texel of the edge data, by linear index: 256 a row. */
fn shadow2DTexel(i: i32) -> vec4<f32> {
    return textureLoad(u_occluders2D_texture, vec2<i32>(i & 255, i >> 8u), 0);
}

/**
 * Whether the segment p-q crosses the edge e (x0, y0, x1, y1): p and q on opposite sides of the edge's line, and the
 * edge's ends on opposite sides of p-q's line or on it, so a ray through a corner two edges share meets them both.
 */
fn shadow2DCrosses(p: vec2<f32>, q: vec2<f32>, e: vec4<f32>) -> bool {
    let r = q - p;
    let s = e.zw - e.xy;
    let d1 = r.x * (e.y - p.y) - r.y * (e.x - p.x);
    let d2 = r.x * (e.w - p.y) - r.y * (e.z - p.x);
    let d3 = s.x * (p.y - e.y) - s.y * (p.x - e.x);
    let d4 = s.x * (q.y - e.y) - s.y * (q.x - e.x);
    return d1 * d2 <= 0.0 && d3 * d4 < 0.0;
}

/** Whether any edge of the list `header` (first, count, casts) crosses the segment p-q. */
fn shadow2DListBlocks(header: vec4<f32>, p: vec2<f32>, q: vec2<f32>) -> bool {
    let first = i32(header.x);
    let count = i32(header.y);
    for (var i = 0; i < SHADOW_2D_MAX_EDGES; i++) {
        if (i >= count) { break; }
        if (shadow2DCrosses(p, q, shadow2DTexel(first + i))) { return true; }
    }
    return false;
}

/**
 * 1 when the light of record `record` at `lightPos` reaches the world point `p` (both in the 2D plane), 0 when an
 * occluder stands between them. 1 for a light that does not cast, and whenever the frame has no edges (a 3D frame).
 */
fn shadow2DVisible(p: vec2<f32>, lightPos: vec2<f32>, record: i32) -> f32 {
    let info = u_shadow2D.u_shadow2DInfo;
    if (info.x < 0.5 || record < 0 || record >= i32(info.y)) { return 1.0; }
    let header = shadow2DTexel(record);
    if (header.z < 0.5) { return 1.0; }
    return select(1.0, 0.0, shadow2DListBlocks(header, p, lightPos));
}

/**
 * 1 when the key directional light (`towardSun`, toward it) reaches the world point `p`, 0 when an occluder lies the
 * sun's way from it. 1 when the sun does not cast or shines (nearly) straight into the screen.
 */
fn shadow2DSunVisible(p: vec2<f32>, towardSun: vec3<f32>) -> f32 {
    let info = u_shadow2D.u_shadow2DInfo;
    if (info.x < 0.5) { return 1.0; }
    let header = shadow2DTexel(i32(info.y));
    if (header.z < 0.5 || dot(towardSun.xy, towardSun.xy) < 4e-4) { return 1.0; }
    return select(1.0, 0.0, shadow2DListBlocks(header, p, p + normalize(towardSun.xy) * info.z));
}
