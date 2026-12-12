// The Subsurface extra's screen-space scattering, first pass (render/subsurface.ts): each Subsurface pixel's diffuse
// light blurred HORIZONTALLY by its material's diffusion profile (chunks/subsurfaceKernel.wgsl), into a target of
// its own. Every other pixel is discarded and keeps the target's clear, 0, which the second pass reads as "not
// Subsurface". Alpha passes the view depth through, for the second pass's surface test.

#include "./chunks/fullscreen.wgsl"

// What the deferred lighting pass's `sss` variants wrote: rgb = diffuse light over the square root of the albedo,
// a = view depth (0 = not Subsurface).
@group(0) @binding(0) var u_source_texture: texture_2d<f32>;
@group(0) @binding(1) var u_source_sampler: sampler;
// The G-buffer's extras target: r = the material's slot in the frame's extras table / 255 (bit 7 is baked light's).
@group(0) @binding(2) var u_gExtras_texture: texture_2d<f32>;
@group(0) @binding(3) var u_gExtras_sampler: sampler;

#include "./chunks/subsurfaceKernel.wgsl"

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let xCentre = textureSampleLevel(u_source_texture, u_source_sampler, in.uv, 0.0);
    if (xCentre.a <= 0.0) { discard; }
    let xSlot = i32(round(textureSampleLevel(u_gExtras_texture, u_gExtras_sampler, in.uv, 0.0).r * 255.0)) & 127;
    return vec4<f32>(sssBlurAxis(in.uv, xCentre, sssRecord(xSlot), sssJitter(in.position.xy)), xCentre.a);
}
