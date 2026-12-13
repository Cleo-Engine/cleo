// GI relight, step one: the light leaving every ray's hit, from the CAPTURED hit and today's light
// (render/gi/giSystem.ts `_radiance`). Drawn over a volume's radiance scratch (its hit cache's layout); probes
// outside [first, first + count) are discarded.
//
// The hit's light is chunks/giHitLight.wgsl's, shared with the baked lighting maps' gather
// (lightmapRadiance.wgsl). A ray that hit nothing sees the sky light's radiance in its direction; one that hit a
// back face carries nothing. Everything is on the STORE scale k: the uploads arrive pre-exposed by k (the relight
// runs with the frame's pre-exposure set to it), the absolute emissive is multiplied by it here.

#include "./chunks/fullscreen.wgsl"
#include "./chunks/shadows.wgsl"
#include "./chunks/pbrLighting.wgsl"
#include "./chunks/clusteredLights.wgsl"
#include "./chunks/areaLights.wgsl"
#include "./chunks/octNormal.wgsl"
#include "./chunks/giCommon.wgsl"
#include "./chunks/giSample.wgsl"
#include "./chunks/giHitLight.wgsl"

@group(0) @binding(0) var u_hitA_texture: texture_2d<f32>;
@group(0) @binding(1) var u_hitA_sampler: sampler;
@group(0) @binding(2) var u_hitB_texture: texture_2d<f32>;
@group(0) @binding(3) var u_hitB_sampler: sampler;
@group(0) @binding(4) var u_hitC_texture: texture_2d<f32>;
@group(0) @binding(5) var u_hitC_sampler: sampler;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    cleoFragCoord = in.position.xy;
    let side = u_gi.u_raySide;
    let texel = vec2<i32>(floor(in.position.xy));
    let p = (texel.y / side) * 64 + texel.x / side;
    if (p < u_gi.u_first || p >= u_gi.u_first + u_gi.u_count) { discard; }

    let g = u_gi.u_counts.w + p;
    let data = giProbeData(g);
    if (abs(data.w - 1.0) > 0.25) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }   // not an active probe

    let hitA = textureLoad(u_hitA_texture, texel, 0);
    let kind = giHitKind(hitA.a);
    let d = giRayDirection(vec2<f32>(f32(texel.x % side), f32(texel.y % side)), f32(side));
    if (kind == 0) {
        // Sky radiance, as the sky light holds it (radiance-form SH x its intensity, pre-exposed), plus
        // whatever glows in the rest of the ray's cell (giReduce.wgsl averages it over the cell).
        let cellGlow = giDecodeRGBE(textureLoad(u_hitC_texture, texel, 0)) * u_gi.u_preExposure;
        return vec4<f32>(giSkyRadiance(d) + cellGlow, 1.0);
    }
    if (kind == 1) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }

    // The hit: where, facing what, of what colour.
    let counts = u_gi.u_counts;
    let local = vec3<f32>(f32(p % counts.x), f32((p / counts.x) % counts.y), f32(p / (counts.x * counts.y)));
    let origin = (u_gi.u_gridToWorld * vec4<f32>(local, 1.0)).xyz + data.xyz;
    let hitB = textureLoad(u_hitB_texture, texel, 0);
    let distance = giDecode16(hitB.ba) * u_gi.u_maxRayDistance;
    let P = origin + d * distance;
    let N = octDecode(hitB.rg * 2.0 - 1.0);
    let albedo = hitA.rgb * hitA.rgb;
    let emissive = giDecodeRGBE(textureLoad(u_hitC_texture, texel, 0)) * u_gi.u_preExposure;
    return vec4<f32>(giHitRadiance(P, N, albedo, emissive, d), 1.0);
}
