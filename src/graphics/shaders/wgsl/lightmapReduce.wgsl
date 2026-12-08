// Baked lighting maps, step two (render/gi/giSystem.ts `gatherLightmap`): each texel's rays (lightmapRadiance.wgsl)
// averaged. The rays are cosine-weighted, so their mean radiance IS the texel's irradiance over pi. RGBE into an
// RGBA8 target, which both back ends read back; still on the store scale (the CPU divides it out).

#include "./chunks/fullscreen.wgsl"
#include "./chunks/octNormal.wgsl"
#include "./chunks/giCommon.wgsl"

@group(0) @binding(0) var u_radiance_texture: texture_2d<f32>;
@group(0) @binding(1) var u_radiance_sampler: sampler;

struct LightmapReduceUniforms {
    /** Rays a texel. */
    u_rays: i32,
    /** Texels in this batch. */
    u_texels: i32,
    /** Width of the hit (and radiance) textures: ray g of the batch is at (g % width, g / width). */
    u_hitWidth: i32,
    /** Width of this target: texel t is at (t % width, t / width). */
    u_outWidth: i32,
};
@group(1) @binding(0) var<uniform> u_reduce: LightmapReduceUniforms;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let here = vec2<i32>(floor(in.position.xy));
    let t = here.y * u_reduce.u_outWidth + here.x;
    if (t >= u_reduce.u_texels) { return vec4<f32>(0.0); }
    var sum = vec3<f32>(0.0);
    let first = t * u_reduce.u_rays;
    for (var r = 0; r < u_reduce.u_rays; r++) {
        let g = first + r;
        sum += textureLoad(u_radiance_texture, vec2<i32>(g % u_reduce.u_hitWidth, g / u_reduce.u_hitWidth), 0).rgb;
    }
    let mean = max(sum / f32(max(u_reduce.u_rays, 1)), vec3<f32>(0.0));
    return giEncodeRGBE(mean);
}
