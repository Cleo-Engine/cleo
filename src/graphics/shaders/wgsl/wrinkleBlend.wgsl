// Wrinkle maps: a model's own normal map with a wrinkled one faded in by region, into a normal map of that model's
// own (graphics/systems/wrinkleMaps.ts). The regions are the mask's four channels, each weighted by how much the
// face moves there now (`u_weights`); without a mask (`u_hasMask` 0) the first weight covers the whole map.
//
// Run as one fullscreen quad into the model's texture whenever its weights change, never per draw. The tangent-space
// normals are mixed as vectors, not renormalised, so a map's shortened normals (the variance its filtering keeps)
// carry through.

#include "./chunks/fullscreen.wgsl"

@group(0) @binding(0) var u_base_texture: texture_2d<f32>;
@group(0) @binding(1) var u_base_sampler: sampler;
@group(0) @binding(2) var u_crease_texture: texture_2d<f32>;
@group(0) @binding(3) var u_crease_sampler: sampler;
@group(0) @binding(4) var u_mask_texture: texture_2d<f32>;
@group(0) @binding(5) var u_mask_sampler: sampler;

struct WrinkleUniforms {
    /** Each region's weight, 0..1: the mask's red, green, blue and alpha. */
    u_weights: vec4<f32>,
    /** 1 when a mask marks the regions, 0 when the first weight covers everything. */
    u_hasMask: f32,
};
// Named apart from every texture: the GLSL build names a texture and its sampler after their shared stem.
@group(1) @binding(0) var<uniform> u_blend: WrinkleUniforms;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let base = textureSample(u_base_texture, u_base_sampler, in.uv);
    let wrinkled = textureSample(u_crease_texture, u_crease_sampler, in.uv);
    // Sampled whatever the mask says (a 1x1 white stands in for none): no sample under a branch.
    let mask = textureSample(u_mask_texture, u_mask_sampler, in.uv);
    let regioned = clamp(dot(mask, u_blend.u_weights), 0.0, 1.0);
    let w = select(u_blend.u_weights.x, regioned, u_blend.u_hasMask > 0.5);
    let n = mix(base.xyz * 2.0 - 1.0, wrinkled.xyz * 2.0 - 1.0, w);
    return vec4<f32>(clamp(n * 0.5 + 0.5, vec3<f32>(0.0), vec3<f32>(1.0)), base.a);
}
