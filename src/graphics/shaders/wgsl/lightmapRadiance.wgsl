// Baked lighting maps, step one (render/gi/giSystem.ts `gatherLightmap`): the light leaving every hit a lighting
// map's texels' rays met (bake/lightmapGather.ts), lit exactly as the volume's probes light theirs
// (chunks/giHitLight.wgsl) for the light the scene has now. One texel a ray, in the hit textures' layout; Studio
// only, while a bake runs.
//
// The hits: P rgba32float, xyz the hit's world position (a miss: the ray's direction), w what it met (0 miss,
// 1 back face, 2 front, 3 a PHOTON's first hit); A, B, C as the GI hit cache (chunks/giCommon.wgsl), B's ba the ray's
// direction. A photon's (bake/lightmapPhotons.ts) is lit by its own lamp alone, C's rg its index in the light grid:
// albedo x E, which the CPU turns into the light it carries on.

#include "./chunks/fullscreen.wgsl"
#include "./chunks/shadows.wgsl"
#include "./chunks/pbrLighting.wgsl"
#include "./chunks/clusteredLights.wgsl"
#include "./chunks/areaLights.wgsl"
#include "./chunks/octNormal.wgsl"
#include "./chunks/giCommon.wgsl"
#include "./chunks/giSample.wgsl"
#include "./chunks/giHitLight.wgsl"

@group(0) @binding(0) var u_hitP_texture: texture_2d<f32>;
@group(0) @binding(1) var u_hitP_sampler: sampler;
@group(0) @binding(2) var u_hitA_texture: texture_2d<f32>;
@group(0) @binding(3) var u_hitA_sampler: sampler;
@group(0) @binding(4) var u_hitB_texture: texture_2d<f32>;
@group(0) @binding(5) var u_hitB_sampler: sampler;
@group(0) @binding(6) var u_hitC_texture: texture_2d<f32>;
@group(0) @binding(7) var u_hitC_sampler: sampler;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    cleoFragCoord = in.position.xy;
    let texel = vec2<i32>(floor(in.position.xy));
    let hitP = textureLoad(u_hitP_texture, texel, 0);
    let kind = i32(round(hitP.w));
    if (kind == 0) { return vec4<f32>(giSkyRadiance(normalize(hitP.xyz)), 1.0); }
    if (kind == 3) {
        let photonA = textureLoad(u_hitA_texture, texel, 0);
        let photonB = textureLoad(u_hitB_texture, texel, 0);
        let photonC = textureLoad(u_hitC_texture, texel, 0);
        let lamp = i32(round(photonC.r * 255.0)) + 256 * i32(round(photonC.g * 255.0));
        let photonN = octDecode(photonB.rg * 2.0 - 1.0);
        return vec4<f32>(photonA.rgb * photonA.rgb * giPunctualIrradiance(lamp, hitP.xyz, photonN), 1.0);
    }
    // A back face carries nothing. It also reads the probe data, for nothing: a pipeline layout drops what the
    // shader never reaches, and the atlas group binds it (giResolve.wgsl's anchor, the same way).
    if (kind != 2) { return vec4<f32>(vec3<f32>(giProbeData(0).w * 0.0), 1.0); }
    let hitA = textureLoad(u_hitA_texture, texel, 0);
    let hitB = textureLoad(u_hitB_texture, texel, 0);
    let N = octDecode(hitB.rg * 2.0 - 1.0);
    let d = octDecode(hitB.ba * 2.0 - 1.0);
    let albedo = hitA.rgb * hitA.rgb;
    let emissive = giDecodeRGBE(textureLoad(u_hitC_texture, texel, 0)) * u_gi.u_preExposure;
    return vec4<f32>(giHitRadiance(hitP.xyz, N, albedo, emissive, d), 1.0);
}
