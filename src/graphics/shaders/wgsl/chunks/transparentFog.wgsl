// The fog a TRANSPARENT fragment is seen through (render/transparentFog.ts): the fullscreen fog passes fog
// the opaque scene at its own depth before the transparents draw, so a transparent surface has to fog itself,
// at ITS depth, or it stands out of the fog crisp. Included by the forward material chunks (pbrForward,
// blinnPhongForward, celForward, basicForward) and by particleDraw.
//
//   underwater  the camera is in the water: its fog and absorption over the stretch of the ray under the
//               surface, as waterUnderwater.wgsl, from uniforms alone;
//   air         the height fog and the volumetric fog, baked together by transparentFogBuild.wgsl into one
//               froxel atlas and read here at the fragment's screen position and view depth.
//
// Composited in the order the opaque passes run (underwater, height fog, volumetric): the result is a
// transmittance `t` and an in-scatter `s`, applied as `colour * t + s`. With straight-alpha blending that is
// exact for one layer: the background (fogged to its own depth already) shows through by `1 - alpha`, and the
// fog in front of the surface is the surface's to add. A refracting surface (chunks/materialExtras*) adds its
// transmitted background without `s`: the snapshot it reads is fogged already.
//
// The INCLUDING chunk declares the atlas's texture and sampler (`u_fogVolume_texture`, `u_fogVolume_sampler`)
// at a free binding of its own group 0; this chunk declares the uniform block, at group 1 binding 4. The block
// is the TRANSPARENT FRAME's: beside the fog, what the transparency extras read (chunks/materialExtrasTransparency.wgsl)
// -- the screen the scene snapshots are addressed by, the clock, the depth range. Written by
// render/transparentFog.ts around the transparent queue, and zero (nothing) outside it.
//
// Every local is prefixed (`tf`): naga's GLSL namer is module-wide, so a plain name here could rename a
// vertex-stage identifier of the same name.

#include "./froxelAtlas.wgsl"

struct TransparentFogUniforms {
    u_tfogViewProj: mat4x4<f32>,    // world -> the fog passes' clip: xy * 0.5 + 0.5 is the uv of every screen copy
    u_tfogCamera: vec4<f32>,        // camera xyz; w 1 = fog this draw (the transparent queue, particles)
    u_tfogForward: vec4<f32>,       // camera forward xyz; w the atlas's near plane
    u_tfogGrid: vec4<f32>,          // the atlas: W, H, N, slices per row
    u_tfogRange: vec4<f32>,         // the atlas's far plane; 1 = the atlas is live; 1 = under water; the water level
    u_tfogWaterFog: vec4<f32>,      // under water: the lit fog colour rgb (pre-exposed), fog per metre
    u_tfogWaterAbsorb: vec4<f32>,   // under water: absorption per metre rgb, 0
    u_tfogScreen: vec4<f32>,        // the render clock (s); 1 = a scene-colour snapshot is live; 0; 0
    u_tfogDepth: vec4<f32>,         // the camera's near, far; 1 = orthographic; 1 = the opaque depth copy is live
};
@group(1) @binding(4) var<uniform> u_tfog: TransparentFogUniforms;

struct TransparentFog {
    t: vec3<f32>,
    s: vec3<f32>,
};

/** The fog between the camera and world point `tfWorld`: nothing (t 1, s 0) when this draw takes none. */
fn transparentFogAt(tfWorld: vec3<f32>) -> TransparentFog {
    var tfOut: TransparentFog;
    tfOut.t = vec3<f32>(1.0);
    tfOut.s = vec3<f32>(0.0);
    if (u_tfog.u_tfogCamera.w < 0.5) { return tfOut; }
    let tfCam = u_tfog.u_tfogCamera.xyz;
    let tfRay = tfWorld - tfCam;
    let tfLen = length(tfRay);

    // Under water (waterUnderwater.wgsl): the stretch of the ray below the surface, unless it climbs out.
    if (u_tfog.u_tfogRange.z > 0.5) {
        let tfDir = tfRay / max(tfLen, 1e-5);
        var tfPath = tfLen;
        if (tfDir.y > 1e-4) { tfPath = min(tfLen, max(0.0, (u_tfog.u_tfogRange.w - tfCam.y) / tfDir.y)); }
        let tfTransmit = exp(-u_tfog.u_tfogWaterAbsorb.rgb * tfPath) * exp(-u_tfog.u_tfogWaterFog.w * tfPath);
        tfOut.t = tfTransmit;
        tfOut.s = u_tfog.u_tfogWaterFog.rgb * (vec3<f32>(1.0) - tfTransmit);
    }

    // The air's fog, from the atlas: the screen position as the fog passes see it, and the view depth.
    if (u_tfog.u_tfogRange.y > 0.5) {
        let tfClip = u_tfog.u_tfogViewProj * vec4<f32>(tfWorld, 1.0);
        let tfUv = tfClip.xy / max(tfClip.w, 1e-6) * 0.5 + 0.5;
        let tfDepth = min(dot(tfRay, u_tfog.u_tfogForward.xyz), u_tfog.u_tfogRange.x);
        let tfNear = u_tfog.u_tfogForward.w;
        if (tfDepth > tfNear) {
            let tfZ = froxelSliceOf(tfDepth, tfNear, u_tfog.u_tfogRange.x, u_tfog.u_tfogGrid.z) - 0.5;
            let tfFog = froxelSampleAtlas(u_fogVolume_texture, u_fogVolume_sampler, tfUv, tfZ, u_tfog.u_tfogGrid);
            let tfT = clamp(tfFog.a, 0.0, 1.0);
            tfOut.s = tfOut.s * tfT + tfFog.rgb;
            tfOut.t = tfOut.t * tfT;
        }
    }
    return tfOut;
}

/** `tfColor` seen through the fog in front of it (the in-scatter added in full: a surface's own light). */
fn transparentFogApply(tfColor: vec3<f32>, tfFog: TransparentFog) -> vec3<f32> {
    return tfColor * tfFog.t + tfFog.s;
}
