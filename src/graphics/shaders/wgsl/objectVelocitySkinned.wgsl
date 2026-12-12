// Per-object velocity for a SKINNED mesh: the vertex is skinned twice, once by this frame's bone
// palette and once by last frame's, so a running character's limbs streak while its torso does not.
// Rigid velocity alone cannot express that — the node transform is the same for every vertex.
//
// Declares the FULL lit skinned attribute set (0-6), not the narrow position+bones set shadowMapSkinned
// uses, and that is deliberate: `AnimatedModel.initializeVAO` is keyed by layout and rebuilds whenever
// the key changes, so matching the colour program's layout exactly means the geometry pass leaves the
// VAO in the shape this pass wants and neither of them re-strides it. normal/tangent/bitangent are
// declared and unused for that reason alone.
//
// The unlit Basic family packs bone data at locations 2/3 instead — see objectVelocityBasicSkinned.wgsl.

#include "./chunks/objectVelocity.wgsl"
#include "./chunks/objectData.wgsl"

const MAX_BONES: i32 = 1024;   // objectData.ts MAX_SKIN_JOINTS
const MAX_BONE_INFLUENCE: i32 = 4;

struct ObjectVelocitySkinnedUniforms {
    u_model: mat4x4<f32>,
    u_view: mat4x4<f32>,
    u_projection: mat4x4<f32>,
    u_uvViewProj: mat4x4<f32>,
    u_uvPrevViewProj: mat4x4<f32>,
    u_prevModel: mat4x4<f32>,
    u_noBlur: f32,
    u_trueMotion: f32,
    // The texels this frame's and last frame's bone palettes start at in the per-object table
    // (chunks/objectData.wgsl; ModelDraw.bindVelocityPalettes): as long as the skeleton, where a uniform
    // array held 100 bones at most.
    u_palettes: vec2<f32>,
};
@group(1) @binding(0) var<uniform> u_ov: ObjectVelocitySkinnedUniforms;

@vertex
fn vs_main(
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) texCoord: vec2<f32>,
    @location(3) tangent: vec3<f32>,
    @location(4) bitangent: vec3<f32>,
    @location(5) boneIds: vec4<i32>,
    @location(6) weights: vec4<f32>,
    @location(7) morphPosition: vec3<f32>,      // this frame's morph deltas (render/morphs.ts)
    @location(8) prevMorphPosition: vec3<f32>,  // last frame's: a talking mouth moves, so it streaks
) -> VertexOutput {
    let local = vec4<f32>(position + morphPosition, 1.0);
    let prevLocal = vec4<f32>(position + prevMorphPosition, 1.0);
    var skinned = vec4<f32>(0.0);
    var prevSkinned = vec4<f32>(0.0);

    let palette = u32(u_ov.u_palettes.x);
    let prevPalette = u32(u_ov.u_palettes.y);
    for (var i = 0; i < MAX_BONE_INFLUENCE; i++) {
        let id = boneIds[i];
        if (id == -1) { continue; }
        if (id >= MAX_BONES) { continue; }
        skinned += (objectBone(palette, id) * local) * weights[i];
        prevSkinned += (objectBone(prevPalette, id) * prevLocal) * weights[i];
    }

    // No influences: the bind pose, for both frames. Same fallback as shadowMapSkinned.wgsl.
    if (all(skinned == vec4<f32>(0.0))) {
        skinned = local;
        prevSkinned = prevLocal;
    }

    let world = u_ov.u_model * skinned;
    let prevWorld = u_ov.u_prevModel * prevSkinned;

    var out: VertexOutput;
    out.position = u_ov.u_projection * u_ov.u_view * world;
    out.curClip = u_ov.u_uvViewProj * world;
    out.prevClip = u_ov.u_uvPrevViewProj * prevWorld;
    // Read HERE, in the only stage allowed to touch this block -- see VertexOutput.flags.
    out.flags = vec2<f32>(u_ov.u_noBlur, u_ov.u_trueMotion);
    return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    return encodeVelocity(in.curClip, in.prevClip, in.flags.x, in.flags.y);
}
