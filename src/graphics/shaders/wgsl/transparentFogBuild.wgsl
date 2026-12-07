// The fog the TRANSPARENTS are seen through (render/transparentFog.ts): the SkyAtmosphere's height fog and the
// volumetric fog, baked together into one froxel atlas the forward and particle shaders read at each
// fragment (chunks/transparentFog.wgsl).
//
// Why bake it: both fogs are composited over the OPAQUE scene by fullscreen passes, before the transparents
// draw, at the opaque depth. A glass pane drawn after them is painted over fog that belongs to the wall behind
// it, so it stood out of the fog crisp. It has to fog itself, at its own depth, and by the same formulas: the
// height fog's integral (chunks/skyFogCommon.wgsl, as skyFog.wgsl) and the volumetric fog's integrated
// column (its atlas, sampled as volumetricFogApply.wgsl does). One texture holds both, so a forward program
// spends one texture unit on all of it.
//
// One fragment per froxel. Texel s of a column is the fog from the camera to the FAR edge of slice s, as the
// volumetric fog's integrated atlas is: rgb = the light scattered toward the camera (pre-exposed), a = the
// transmittance. The two fogs compose in the order their fullscreen passes run (height fog, then volumetric):
// `T = Ts Tv`, `S = Ss Tv + Sv`.

#include "./chunks/fullscreen.wgsl"
#include "./chunks/froxelAtlas.wgsl"
#include "./chunks/skyFogCommon.wgsl"

// The volumetric fog's integrated atlas this frame (render/volumetricFog.ts), or a fallback when it drew none.
@group(0) @binding(0) var u_integrated_texture: texture_2d<f32>;
@group(0) @binding(1) var u_integrated_sampler: sampler;
// The clean atmosphere cubemap, for the height fog's colour (as skyFog.wgsl), or a fallback cube.
@group(0) @binding(2) var u_atmosphere_texture: texture_cube<f32>;
@group(0) @binding(3) var u_atmosphere_sampler: sampler;

struct TransparentFogBuildUniforms {
    u_invViewProj: mat4x4<f32>,     // clip -> world, the frame's (as the fog passes reconstruct)
    u_camPos: vec4<f32>,            // xyz, this atlas's near plane
    u_camForward: vec4<f32>,        // xyz, this atlas's far plane
    u_grid: vec4<f32>,              // this atlas: W, H, N, slices per row
    u_volumeGrid: vec4<f32>,        // the volumetric fog's atlas: W, H, N, slices per row (N 0 = none)
    u_volumeRange: vec4<f32>,       // its near, far, 0, 0
    u_sky: vec4<f32>,               // height fog: density (0 = none), start, height, height falloff
    u_skyColor: vec4<f32>,          // its custom colour rgb, colour blend (0 atmosphere, 1 custom)
    u_skyParams: vec4<f32>,         // its max opacity, atmosphere mip, the frame's pre-exposure, 0
};
@group(1) @binding(0) var<uniform> u_tfb: TransparentFogBuildUniforms;

fn tfbWorldAt(uv: vec2<f32>, depth: f32) -> vec3<f32> {
    let clip = vec4<f32>(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    let w = u_tfb.u_invViewProj * clip;
    return w.xyz / w.w;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    // Which froxel this atlas pixel holds: its tile (x, y) and slice.
    let w = i32(u_tfb.u_grid.x);
    let h = i32(u_tfb.u_grid.y);
    let cols = i32(u_tfb.u_grid.w);
    let p = vec2<i32>(floor(in.position.xy));
    let tile = vec2<i32>(p.x / w, p.y / h);
    let fx = vec3<i32>(p.x - tile.x * w, p.y - tile.y * h, tile.y * cols + tile.x);
    let uv = (vec2<f32>(fx.xy) + 0.5) / u_tfb.u_grid.xy;

    let near = u_tfb.u_camPos.w;
    let far = u_tfb.u_camForward.w;
    let viewDepth = near * pow(far / near, f32(fx.z + 1) / u_tfb.u_grid.z);
    let dir = normalize(tfbWorldAt(uv, 1.0) - tfbWorldAt(uv, 0.0));
    let dist = viewDepth / max(dot(dir, u_tfb.u_camForward.xyz), 1e-3);

    var scattered = vec3<f32>(0.0);
    var transmittance = 1.0;

    // 1. The height fog, as skyFog.wgsl fogs a surface at this distance.
    if (u_tfb.u_sky.x > 0.0) {
        let tau = skyFogTau(u_tfb.u_sky.x, u_tfb.u_sky.y, u_tfb.u_sky.z, u_tfb.u_sky.w, u_tfb.u_camPos.y,
                            dir, dist, false);
        let f = clamp(1.0 - exp(-tau), 0.0, u_tfb.u_skyParams.x);
        let atmo = textureSampleLevel(u_atmosphere_texture, u_atmosphere_sampler, skyFogHorizonDir(dir),
                                      u_tfb.u_skyParams.y).rgb;
        let color = mix(atmo, u_tfb.u_skyColor.rgb, u_tfb.u_skyColor.w) * u_tfb.u_skyParams.z;
        scattered = color * f;
        transmittance = 1.0 - f;
    }

    // 2. The volumetric fog over it, as volumetricFogApply.wgsl composites it at this depth.
    if (u_tfb.u_volumeGrid.z > 0.0) {
        let vNear = u_tfb.u_volumeRange.x;
        let vFar = u_tfb.u_volumeRange.y;
        let vDepth = min(viewDepth, vFar);
        if (vDepth > vNear) {
            let z = froxelSliceOf(vDepth, vNear, vFar, u_tfb.u_volumeGrid.z) - 0.5;
            let fog = froxelSampleAtlas(u_integrated_texture, u_integrated_sampler, uv, z, u_tfb.u_volumeGrid);
            let t = clamp(fog.a, 0.0, 1.0);
            scattered = scattered * t + fog.rgb;
            transmittance *= t;
        }
    }
    return vec4<f32>(min(scattered, vec3<f32>(32768.0)), transmittance);
}
