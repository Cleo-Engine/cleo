// objectVelocitySkinned.wgsl for the unlit Basic family, which has no normal/tangent/bitangent and so
// packs texCoord at location 1 and bone data at 2/3. A single shared program cannot read both layouts;
// binding the wrong one is what used to raise GL_INVALID_OPERATION in the shadow pass, and the fix
// there — a family-specific program, picked at draw time — is the fix here.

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
    @location(1) texCoord: vec2<f32>,
    @location(2) boneIds: vec4<i32>,
    @location(3) weights: vec4<f32>,
    @location(4) morphPosition: vec3<f32>,      // this frame's morph deltas (render/morphs.ts)
    @location(5) prevMorphPosition: vec3<f32>,  // last frame's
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
