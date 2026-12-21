// A Point Cloud's points into the G-buffer (render/pointClouds.ts): unlit, as a Basic material writes it
// (chunks/basicGBuffer.wgsl), the colour in the emissive channel over zero albedo, so the lighting passes it through
// as it is; and with no reflectance, so no sky glints on it. Depth is written, so points and meshes hide each other.
//
// The extras target carries no material slot (r = 0, which the lighting reads as "no extras") and, in g and b, the
// cloud's eye-dome lighting: what the EDL pass (pointCloudEdl.wgsl) shades and how far it looks.

#include "./chunks/pointCloudVertex.wgsl"

struct PointFragmentUniforms {
    u_shape: vec4<f32>,          // round (1) or square (0), EDL strength / 4, EDL radius (px) / 4, 0
};
@group(1) @binding(1) var<uniform> u_pointFrag: PointFragmentUniforms;

struct GBuffer {
    @location(0) gAlbedoMetallic: vec4<f32>,
    @location(1) gNormalRoughness: vec4<f32>,
    @location(2) gEmissiveAO: vec4<f32>,
    @location(3) gExtras: vec4<f32>,
};

@fragment
fn fs_main(in: PointVaryings) -> GBuffer {
    if (u_pointFrag.u_shape.x > 0.5 && dot(in.corner, in.corner) > 1.0) { discard; }
    // No extras (slot 0), and the eye-dome strength and radius for pointCloudEdl.wgsl in g and b.
    var out: GBuffer;
    out.gExtras = vec4<f32>(0.0, u_pointFrag.u_shape.y, u_pointFrag.u_shape.z, 0.0);
    out.gAlbedoMetallic = vec4<f32>(0.0);
    // (0, 0) is +Z octahedrally; unlit, so the normal is never read. Reflectance 0: no specular at all.
    out.gNormalRoughness = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    out.gEmissiveAO = vec4<f32>(in.color, 1.0);
    return out;
}
