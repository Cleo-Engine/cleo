// Screen-space selection outline, first half (PostEffects.outlinePass): along each row of the selection mask, how
// far the nearest texel of each kind is, so outlinePost.wgsl finds the nearest silhouette in a column of these
// instead of a whole disc of mask texels.
//
// The distance to the nearest marked texel within a radius is separable: the nearest at (dx, dy) is, for each dy,
// the nearest in that row (the smallest |dx|) plus dy squared. So this pass reads 2R + 1 texels of a row and the
// outline pass 2R + 1 of these, where the one pass read every texel of the disc, about pi R^2 of them, at every
// pixel of the screen (317 at R = 10). The answer is the same texel for texel, edges included: both halves read
// through the clamping sampler the one pass read through.
//
// Three kinds, one per channel, as outlinePost.wgsl tells them apart: r the primary selection (the mask's red 1.0),
// g another selected node (0.6), b the hovered part (the mask's green). NONE where there is none within R.

#include "./chunks/fullscreen.wgsl"

/** Search radius in texels. Must be outlinePost.wgsl's. */
const R: i32 = 10;
/** No texel of that kind within R in this row. Far enough that outlinePost.wgsl's disc test leaves it out. */
const NONE: f32 = 1024.0;

@group(0) @binding(0) var u_maskTexture_texture: texture_2d<f32>;     // silhouette; red = selected, green = hovered
@group(0) @binding(1) var u_maskTexture_sampler: sampler;

struct OutlineDistanceUniforms {
    u_texelSize: vec2<f32>,      // 1.0 / mask resolution
};
@group(1) @binding(0) var<uniform> u_outlineDistance: OutlineDistanceUniforms;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    var primary = NONE;
    var other = NONE;
    var hover = NONE;
    for (var x = -R; x <= R; x++) {
        // Level 0, as the outline pass reads the mask: the loop's branches are per-fragment control flow.
        let uv = in.uv + vec2<f32>(f32(x), 0.0) * u_outlineDistance.u_texelSize;
        let m = textureSampleLevel(u_maskTexture_texture, u_maskTexture_sampler, uv, 0.0).rg;
        let d = f32(abs(x));
        if (m.r > 0.8) { primary = min(primary, d); } else if (m.r > 0.5) { other = min(other, d); }
        if (m.g > 0.5) { hover = min(hover, d); }
    }
    return vec4<f32>(primary, other, hover, 1.0);
}
