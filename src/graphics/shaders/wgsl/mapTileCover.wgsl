// How much of each pixel a map in Exact colours is what the camera sees (render/mapTiles.ts), for its layer to be laid
// over the image by.
//
// The mask holds the answer for one frame, yes or no: the map drawn again against the scene's own depth. With temporal
// antialiasing the scene is drawn a part of a pixel off, elsewhere each frame, so the edge of what stands on the map
// lands on another pixel each time. The mask is read where that offset put this pixel, and mixed with the frames before
// it, which gives the edge its softness and keeps it still. What the mask's neighbours do not have now is taken out of
// the past first: only the outline ever remembers, so nothing trails behind what moves.

#include "./chunks/fullscreen.wgsl"

@group(0) @binding(0) var u_mask_texture: texture_2d<f32>;
@group(0) @binding(1) var u_mask_sampler: sampler;
@group(0) @binding(2) var u_before_texture: texture_2d<f32>;
@group(0) @binding(3) var u_before_sampler: sampler;

struct MapCoverUniforms {
    u_texel: vec4<f32>,      // 1 / the render size, then the scene's sub-pixel offset (uv)
    u_share: vec4<f32>,      // this frame's share of the mix: 1 with nothing to mix with
};
@group(1) @binding(0) var<uniform> u_mapCover: MapCoverUniforms;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let now = textureSampleLevel(u_mask_texture, u_mask_sampler, in.uv + u_mapCover.u_texel.zw, 0.0).a;
    var low = now;
    var high = now;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let near = textureSampleLevel(u_mask_texture, u_mask_sampler, in.uv + vec2<f32>(f32(x), f32(y)) * u_mapCover.u_texel.xy, 0.0).a;
            low = min(low, near);
            high = max(high, near);
        }
    }
    let before = clamp(textureSampleLevel(u_before_texture, u_before_sampler, in.uv, 0.0).a, low, high);
    return vec4<f32>(mix(before, now, u_mapCover.u_share.x));
}
