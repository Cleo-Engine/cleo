// The Exact layer of a map laid over the resolved image (render/mapTiles.ts), by how much of each pixel the map is what
// the camera sees (mapTileCover.wgsl).

#include "./chunks/fullscreen.wgsl"
#include "./chunks/tonemap.wgsl"

@group(0) @binding(0) var u_layer_texture: texture_2d<f32>;
@group(0) @binding(1) var u_layer_sampler: sampler;
@group(0) @binding(2) var u_cover_texture: texture_2d<f32>;
@group(0) @binding(3) var u_cover_sampler: sampler;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let layer = textureSampleLevel(u_layer_texture, u_layer_sampler, in.uv, 0.0);
    let covered = layer.a * textureSampleLevel(u_cover_texture, u_cover_sampler, in.uv, 0.0).a;
    // Out of its alpha, encoded, and back: OVERLAY_COMPOSITE_BLEND takes a premultiplied source.
    return vec4<f32>(toSrgb(min(layer.rgb / max(layer.a, 0.001), vec3<f32>(1.0))) * covered, covered);
}
