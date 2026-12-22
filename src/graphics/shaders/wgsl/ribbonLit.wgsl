// A lit 2D shape in the flat 2D frame (render/ribbons.ts): its own colour in the scene's lights, as a lit tilemap layer
// without a normal map takes them (tilemapLit.wgsl): over the 2D ambient, half-Lambert, blocked by the 2D shadows.

#include "./chunks/tonemap.wgsl"
#include "./chunks/ribbonVertex.wgsl"
#include "./chunks/ribbonSurface.wgsl"
// pbrLighting first, for the SpotLight struct and the falloff the surfaces use.
#include "./chunks/pbrLighting.wgsl"
#include "./chunks/clusteredLights.wgsl"
#include "./chunks/shadow2D.wgsl"

const RIBBON_LIT_PI: f32 = 3.14159265359;

@group(0) @binding(0) var u_ribbon_texture: texture_2d<f32>;
@group(0) @binding(1) var u_ribbon_sampler: sampler;

struct RibbonLight {
    /** The flat frame's light exposure: what every light is multiplied by. */
    u_lightScale: f32,
    /** How much the 2D shadows darken it, 0..1. */
    u_receive: f32,
    /** The 2D ambient, linear. */
    u_ambient2D: vec3<f32>,
    /** Unit direction TOWARD the key directional light; its colour times its intensity. */
    u_sunDir: vec3<f32>,
    u_sunColor: vec3<f32>,
};
@group(1) @binding(2) var<uniform> u_light: RibbonLight;

@fragment
fn fs_main(in: RibbonVaryings) -> @location(0) vec4<f32> {
    let texel = textureSample(u_ribbon_texture, u_ribbon_sampler, ribbonTexCoord(in.uv));
    let surface = ribbonSurface(in.uv, in.color, texel);
    if (surface.a < 0.001) { discard; }

    let l = u_light;
    let N = vec3<f32>(0.0, 0.0, 1.0);
    let preExposure = ribbonPreExposure();
    var light = l.u_sunColor * (dot(N, l.u_sunDir) * 0.5 + 0.5) * l.u_lightScale / RIBBON_LIT_PI;
    if (dot(l.u_sunColor, l.u_sunColor) > 0.0) { light *= mix(1.0, shadow2DSunVisible(in.worldPos.xy, l.u_sunDir), l.u_receive); }

    let cluster = cleoClusterOf(in.position.xy, in.viewDepth);
    let first = cleoClusterOffset(cluster);
    let count = cleoClusterCount(cluster);
    let k = l.u_lightScale / max(preExposure, 1e-8);
    for (var i = 0; i < count; i++) {
        let record = cleoClusterLight(first + i);
        let cl = cleoLight(record);
        if (cleoLightReaches(cl.light, in.worldPos)) {
            let toLight = cl.light.position - in.worldPos;
            let d2 = max(dot(toLight, toLight), cl.light.sourceRadius * cl.light.sourceRadius);
            let L = toLight * inverseSqrt(max(dot(toLight, toLight), 1e-8));
            let cone = spotAttenuation(dot(-L, cl.light.direction), cl.light.coneScale, cl.light.coneOffset);
            let seen = mix(1.0, shadow2DVisible(in.worldPos.xy, cl.light.position.xy, record), l.u_receive);
            light += cl.light.color * (cl.light.intensity * distanceAttenuation(d2, cl.light.invRangeSquared) * cone * k * seen)
                   * (dot(N, L) * 0.5 + 0.5) / RIBBON_LIT_PI;
        }
    }

    let rgb = surface.rgb * u_shade.u_ribbonLook.y * (l.u_ambient2D + light) * preExposure;
    return vec4<f32>(min(rgb, vec3<f32>(32768.0)), surface.a);
}
