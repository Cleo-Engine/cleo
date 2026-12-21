// A Point Cloud's points in the forward pipeline (render/pointClouds.ts): straight into the scene colour, unlit and
// pre-exposed as every forward source is, depth written. No eye-dome lighting here: it reads the G-buffer.

#include "./chunks/pointCloudVertex.wgsl"

struct PointFragmentUniforms {
    u_shape: vec4<f32>,          // round (1) or square (0), 0, 0, pre-exposure
};
@group(1) @binding(1) var<uniform> u_pointFrag: PointFragmentUniforms;

@fragment
fn fs_main(in: PointVaryings) -> @location(0) vec4<f32> {
    if (u_pointFrag.u_shape.x > 0.5 && dot(in.corner, in.corner) > 1.0) { discard; }
    // Alpha 0: the bloom mask's "unlit", as the lighting pass writes for a Basic pixel.
    return vec4<f32>(min(in.color * u_pointFrag.u_shape.w, vec3<f32>(32768.0)), 0.0);
}
