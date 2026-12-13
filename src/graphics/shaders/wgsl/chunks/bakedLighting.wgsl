// The baked LIGHTING maps (graphics/bake/lightmapGather.ts, a GI Volume's `.cgao` version 2): every lighting page of
// the scene's bakes as one texture array (rgba16f, E/pi absolute), each receiver reading its own rectangle through
// its lightmap uvs (chunks/modelVertex.wgsl `bakedLightUv`). Group 0 beside the occlusion maps: the frame's, bound
// by BindGroupCache.materialGroup (render/bindGroups.ts BAKED_LIGHTING_FIELD).
//
// The G-buffer writes what it reads into the EMISSIVE channel and sets bit 7 of the extras slot, and the deferred
// pass takes it in place of the GI Volumes' light (deferredLighting.wgsl `bakedLight`), keeping the share of the fill
// the volumes replace there -- all of it, or none under an additive volume.

@group(0) @binding(14) var u_bakedLighting_texture: texture_2d_array<f32>;
@group(0) @binding(15) var u_bakedLighting_sampler: sampler;

/**
 * The baked light at `uv` (xy the atlas uv, z its layer + 1, w its multiplier: the volume's intensity), E/pi as the
 * emissive channel carries it; `vec4(0)` with `a` 0 where the object has none. A level-0 read: the pages have no
 * mips, and an explicit level keeps it legal under the branch.
 */
fn bakedLightAt(uv: vec4<f32>) -> vec4<f32> {
    if (uv.z < 0.5) { return vec4<f32>(0.0); }
    let layer = i32(uv.z + 0.5) - 1;
    let E = max(textureSampleLevel(u_bakedLighting_texture, u_bakedLighting_sampler, uv.xy, layer, 0.0).rgb, vec3<f32>(0.0));
    return vec4<f32>(E * max(uv.w, 0.0), 1.0);
}
