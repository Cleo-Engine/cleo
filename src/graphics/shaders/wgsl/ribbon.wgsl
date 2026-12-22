// Lines, trails and unlit 2D shapes (render/ribbons.ts): their own colour, fogged like any transparent surface.

#include "./chunks/tonemap.wgsl"
#include "./chunks/ribbonVertex.wgsl"
#include "./chunks/ribbonSurface.wgsl"

@group(0) @binding(0) var u_ribbon_texture: texture_2d<f32>;
@group(0) @binding(1) var u_ribbon_sampler: sampler;
@group(0) @binding(2) var u_fogVolume_texture: texture_2d<f32>;
@group(0) @binding(3) var u_fogVolume_sampler: sampler;
#include "./chunks/transparentFog.wgsl"

struct RibbonBlend {
    /** 1 = additive: fog takes from its light and adds none of its own. */
    u_ribbonAdditive: f32,
};
@group(1) @binding(2) var<uniform> u_blend: RibbonBlend;

@fragment
fn fs_main(in: RibbonVaryings) -> @location(0) vec4<f32> {
    // First, in uniform control flow.
    let texel = textureSample(u_ribbon_texture, u_ribbon_sampler, ribbonTexCoord(in.uv));
    let surface = ribbonSurface(in.uv, in.color, texel);
    if (surface.a < 0.001) { discard; }
    var fog = transparentFogAt(in.worldPos);
    fog.s = fog.s * (1.0 - u_blend.u_ribbonAdditive);
    let color = transparentFogApply(surface.rgb * (u_shade.u_ribbonLook.y * ribbonPreExposure()), fog);
    return vec4<f32>(min(color, vec3<f32>(32768.0)), surface.a);
}
