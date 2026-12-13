// Atmospheric fog for the SkyAtmosphere node: exponential height fog, integrated along each view ray.
//
// A single fullscreen pass. For each pixel we reconstruct the view ray from depth and integrate the fog
// along it — uniform density up to `u_fogHeight`, thinning exponentially above it — so a valley floor
// seen from a hill, a mountain rising out of the mist, and the mist itself between them all get the
// fog that actually lies along the line of sight, not the fog at the far end of it.
//
// The fog COLOUR is the atmosphere's HORIZON colour in the pixel's compass direction, from the clean
// (cloud-free) atmosphere cubemap at a heavily blurred mip, optionally tinted toward a custom colour. Not
// the sky directly behind the pixel: sampling that turned a fogged mountain into a picture of the sky (and
// of any clouds) behind it, so solid geometry looked see-through, and below the horizon it sampled the
// ground tint, which drew a horizon line across everything the fog touched.
//
// The SKY is fogged too, by the fog along its own ray, so fogged terrain meets a sky fogged the same way
// instead of a hard seam where the fog stopped at the geometry's silhouette. Height fog gives a sky ray a
// finite amount of fog by itself. Uniform fog (no falloff) would fill every sky ray completely, so for the
// sky it is taken as a layer `UNIFORM_SKY_DEPTH` deep around the viewer: a dense fog whites the sky out, a
// light distance haze only veils the horizon and leaves the zenith clear.
//
// Output is straight-alpha (blended with SRC_ALPHA, ONE_MINUS_SRC_ALPHA) toward the fog colour.

#include "./chunks/fullscreen.wgsl"
// The fog's integral and colour lookup, shared with the transparents' fog (render/transparentFog.ts).
#include "./chunks/skyFogCommon.wgsl"

@group(0) @binding(0) var u_gDepth_texture: texture_depth_2d;        // scene depth (opaque), background 1.0
@group(0) @binding(1) var u_gDepth_sampler: sampler;
// The clean atmosphere cubemap (linear HDR, no clouds baked in), sampled for the fog colour.
@group(0) @binding(2) var u_atmosphere_texture: texture_cube<f32>;
@group(0) @binding(3) var u_atmosphere_sampler: sampler;

struct SkyFogUniforms {
    u_invViewProj: mat4x4<f32>,
    u_viewPos: vec3<f32>,
    u_fogColor: vec3<f32>,
    u_fogDensity: f32,
    u_fogStart: f32,
    u_fogHeight: f32,
    u_fogHeightFalloff: f32,
    u_fogMaxOpacity: f32,
    u_fogColorBlend: f32,   // 0 = pure atmosphere colour, 1 = pure custom colour
    // Mip to sample the atmosphere at: a few texels per face, so the fog is a smooth colour haze.
    u_fogSkyLod: f32,
    /** The frame's pre-exposure: the fog's colour is in-scattered light, stored multiplied by it. */
    u_preExposure: f32,
};
@group(1) @binding(0) var<uniform> u_fog: SkyFogUniforms;

fn reconstructWorldPos(uv: vec2<f32>, depth: f32) -> vec3<f32> {
    let clip = vec4<f32>(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    let world = u_fog.u_invViewProj * clip;
    return world.xyz / world.w;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let depth = textureSampleLevel(u_gDepth_texture, u_gDepth_sampler, in.uv, 0);
    // The margin below 1.0 catches anything rasterized at forced far depth (NDC z = w) a float-epsilon
    // short of the clear value: that is sky, and fogging it as geometry would shimmer.
    let isSky = depth >= 0.999999;

    let worldPos = reconstructWorldPos(in.uv, select(depth, 1.0, isSky));
    let toPixel = worldPos - u_fog.u_viewPos;
    let viewDir = toPixel / max(length(toPixel), 1e-5);
    let dist = select(length(toPixel), SKY_RAY, isSky);

    let tau = skyFogTau(u_fog.u_fogDensity, u_fog.u_fogStart, u_fog.u_fogHeight, u_fog.u_fogHeightFalloff,
                        u_fog.u_viewPos.y, viewDir, dist, isSky);
    let f = clamp(1.0 - exp(-tau), 0.0, u_fog.u_fogMaxOpacity);
    if (f <= 0.0) { discard; }

    let horizonDir = skyFogHorizonDir(viewDir);
    let atmoColor = textureSampleLevel(u_atmosphere_texture, u_atmosphere_sampler, horizonDir,
                                       u_fog.u_fogSkyLod).rgb;
    let fogColor = mix(atmoColor, u_fog.u_fogColor, u_fog.u_fogColorBlend) * u_fog.u_preExposure;

    return vec4<f32>(fogColor, f);
}
