// Eye-dome lighting for Point Clouds (render/pointClouds.ts): shading from depth alone, so a cloud's shapes read
// with no light in the scene. Each point pixel compares its depth with its neighbours' a few pixels away, on a log
// scale; where they are nearer (an edge it lies behind, a step down), it darkens. Multiplied into the G-buffer's
// emissive (the points' colour) before lighting, through a target that holds that attachment alone.
//
// Only pixels the point program marked (gExtras: no material slot, g = strength / 4, b = radius / 4) are shaded;
// every other pixel is discarded and keeps its colour.

#include "./chunks/fullscreen.wgsl"
#include "./chunks/depthLinearize.wgsl"

@group(0) @binding(0) var u_depth_texture: texture_depth_2d;
@group(0) @binding(1) var u_depth_sampler: sampler;
@group(0) @binding(2) var u_extras_texture: texture_2d<f32>;
@group(0) @binding(3) var u_extras_sampler: sampler;

struct EdlUniforms {
    u_edlCamera: vec4<f32>,      // near, far, orthographic (1), 0
    u_edlTexel: vec4<f32>,       // 1 / width, 1 / height, 0, 0
};
@group(1) @binding(0) var<uniform> u_edl: EdlUniforms;

fn edlLogDepth(uv: vec2<f32>) -> f32 {
    let near = u_edl.u_edlCamera.x;
    let far = u_edl.u_edlCamera.y;
    let d = textureSampleLevel(u_depth_texture, u_depth_sampler, uv, 0);
    // The sky is as far as the camera sees.
    var z = far;
    if (d < 1.0) {
        z = select(linearizeDepth(d, near, far), near + d * (far - near), u_edl.u_edlCamera.z > 0.5);
    }
    return log2(max(z, 1e-4));
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let extras = textureSampleLevel(u_extras_texture, u_extras_sampler, in.uv, 0.0);
    if (extras.r > 0.0 || extras.g <= 0.0) { discard; }
    let strength = extras.g * 4.0;
    let stride = u_edl.u_edlTexel.xy * max(extras.b * 4.0, 0.5);
    let centre = edlLogDepth(in.uv);
    // Eight neighbours round the circle, written out (no loop).
    let d = 0.70710678;
    var sum = max(0.0, centre - edlLogDepth(in.uv + vec2<f32>(stride.x, 0.0)));
    sum += max(0.0, centre - edlLogDepth(in.uv - vec2<f32>(stride.x, 0.0)));
    sum += max(0.0, centre - edlLogDepth(in.uv + vec2<f32>(0.0, stride.y)));
    sum += max(0.0, centre - edlLogDepth(in.uv - vec2<f32>(0.0, stride.y)));
    sum += max(0.0, centre - edlLogDepth(in.uv + vec2<f32>(stride.x, stride.y) * d));
    sum += max(0.0, centre - edlLogDepth(in.uv - vec2<f32>(stride.x, stride.y) * d));
    sum += max(0.0, centre - edlLogDepth(in.uv + vec2<f32>(stride.x, -stride.y) * d));
    sum += max(0.0, centre - edlLogDepth(in.uv - vec2<f32>(stride.x, -stride.y) * d));
    let shade = exp(-sum / 8.0 * 300.0 * strength);
    return vec4<f32>(shade, shade, shade, 1.0);
}
