// The baked occlusion maps (graphics/bake/, a GI Volume's `.cgao`): every map of the scene's bakes as one texture
// array, one page a layer, each receiver reading its own rectangle through its lightmap uvs (chunks/modelVertex.wgsl
// `lightmapUv`). Group 0 beside the material maps: the frame's, bound by BindGroupCache.materialGroup
// (render/bindGroups.ts BAKED_OCCLUSION_FIELD).

@group(0) @binding(12) var u_bakedOcclusion_texture: texture_2d_array<f32>;
@group(0) @binding(13) var u_bakedOcclusion_sampler: sampler;

/**
 * The baked ambient occlusion at `lightmapUv` (xy the atlas uv, z its layer + 1): 1 where the object has no map.
 * A level-0 read: the pages have no mips, and an explicit level keeps it legal under the branch.
 */
fn bakedOcclusionAt(lightmapUv: vec3<f32>) -> f32 {
    if (lightmapUv.z < 0.5) { return 1.0; }
    let layer = i32(lightmapUv.z + 0.5) - 1;
    return textureSampleLevel(u_bakedOcclusion_texture, u_bakedOcclusion_sampler, lightmapUv.xy, layer, 0.0).r;
}
