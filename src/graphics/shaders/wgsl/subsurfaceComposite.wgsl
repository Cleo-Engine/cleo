// The Subsurface extra's screen-space scattering, second pass (render/subsurface.ts): the first pass's horizontal
// blur blurred VERTICALLY (chunks/subsurfaceKernel.wgsl), and the difference it makes added to the lit scene.
//
// Drawn with additive blending, colour only (the scene's alpha is the bloom mask), over what the deferred lighting
// pass wrote: that already holds each Subsurface pixel's unblurred diffuse light D, so the pass adds
// (blurred - D/sqrt(albedo)) * sqrt(albedo) = blurred * sqrt(albedo) - D. The square root of the albedo went in
// before the blur and comes back after it, so half the texture is spread with the light and half stays sharp.

#include "./chunks/fullscreen.wgsl"

// The first pass's horizontal blur: rgb light, a = view depth (0 = not Subsurface).
@group(0) @binding(0) var u_source_texture: texture_2d<f32>;
@group(0) @binding(1) var u_source_sampler: sampler;
// The G-buffer's extras target (the material's slot) and albedo.
@group(0) @binding(2) var u_gExtras_texture: texture_2d<f32>;
@group(0) @binding(3) var u_gExtras_sampler: sampler;
// The light before either blur, as the deferred lighting pass wrote it: rgb = diffuse light over sqrt(albedo),
// a = view depth.
@group(0) @binding(4) var u_split_texture: texture_2d<f32>;
@group(0) @binding(5) var u_split_sampler: sampler;
@group(0) @binding(6) var u_gAlbedo_texture: texture_2d<f32>;
@group(0) @binding(7) var u_gAlbedo_sampler: sampler;

#include "./chunks/subsurfaceKernel.wgsl"

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let xBefore = textureSampleLevel(u_split_texture, u_split_sampler, in.uv, 0.0);
    if (xBefore.a <= 0.0) { discard; }
    let xSlot = i32(round(textureSampleLevel(u_gExtras_texture, u_gExtras_sampler, in.uv, 0.0).r * 255.0)) & 127;
    let xHorizontal = textureSampleLevel(u_source_texture, u_source_sampler, in.uv, 0.0);
    let xBlurred = sssBlurAxis(in.uv, vec4<f32>(xHorizontal.rgb, xBefore.a), sssRecord(xSlot), sssJitter(in.position.yx));
    let xPost = sqrt(max(textureSampleLevel(u_gAlbedo_texture, u_gAlbedo_sampler, in.uv, 0.0).rgb, vec3<f32>(0.0)));
    return vec4<f32>((xBlurred - xBefore.rgb) * xPost, 0.0);
}
