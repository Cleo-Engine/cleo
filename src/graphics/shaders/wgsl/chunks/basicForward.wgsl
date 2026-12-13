#include "./alphaCutout.wgsl"
#include "./transparentFog.wgsl"
#if CLEO_EXTRAS
// Basic's transparency extras: Refraction (by its ripple and texture, it has no normal), Depth fade and Distance
// fade (chunks/materialExtrasTransparency.wgsl, which reads chunks/materialExtras.wgsl's bit test and noise).
#include "./materialExtras.wgsl"
#include "./materialExtrasTransparency.wgsl"
#endif
// Unlit forward shading. The GLSL twin is materials/basic.fs.
//
// Uses VertexOutput from whichever basic vertex chunk the program included.

@group(0) @binding(0) var u_material_texture_texture: texture_2d<f32>;
@group(0) @binding(1) var u_material_texture_sampler: sampler;
@group(0) @binding(2) var u_material_maskMap_texture: texture_2d<f32>;
@group(0) @binding(3) var u_material_maskMap_sampler: sampler;
// The opaque scene's depth snapshot (Renderer._copySceneDepth): a soft sprite fades into what is behind it.
@group(0) @binding(4) var u_sceneDepth_texture: texture_depth_2d;
@group(0) @binding(5) var u_sceneDepth_sampler: sampler;
// The fog a transparent draw is seen through (chunks/transparentFog.wgsl, render/transparentFog.ts): the frame's.
@group(0) @binding(6) var u_fogVolume_texture: texture_2d<f32>;
@group(0) @binding(7) var u_fogVolume_sampler: sampler;
// The scene's colour snapshot a refracting draw sees through itself (render/transparentPlan.ts): the frame's.
@group(0) @binding(8) var u_sceneColor_texture: texture_2d<f32>;
@group(0) @binding(9) var u_sceneColor_sampler: sampler;

struct BasicMaterial {
    color: vec3<f32>,
    opacity: f32,
    // i32 rather than bool: WGSL forbids bool in a uniform buffer. Call sites still pass a boolean.
    hasTexture: i32,
    /**
     * Alpha cutout. Below this the fragment is DISCARDED; 0 disables it (that is the "off" encoding,
     * so 0 is not a valid threshold).
     *
     * The value tested is the mask texture's RED channel. Red rather than alpha, despite the name:
     * it is the engine's convention for a standalone single-channel map (see the reflectivity note in
     * systems/texturePacker.ts), it is what Blinn-Phong's mask has always read, and it is what the
     * assimp opacity-map import (aiTextureType_OPACITY) feeds into this slot. A grayscale mask has
     * r == g == b, so red is the only channel that works for the maps this slot actually receives.
     *
     * Discard, not a blend: this material also renders through the deferred G-buffer, which has no
     * alpha channel to carry coverage, so a cutout is the only mechanism that behaves the same in
     * both pipelines.
     */
    alphaCutoff: f32,
    hasMaskMap: i32,
    /**
     * Linear colour multiplier past what `color` can reach (it stops at white): a sprite's tileset
     * OVERDRIVE (Tileset.overdriveOf), which lets fire or magic cross the bloom threshold. 1 = as authored;
     * Material.Basic defaults it, so every other Basic surface is unchanged.
     */
    intensity: f32,
    /**
     * A sprite's soft fade (Sprite.softness), metres: it fades out as it nears the opaque surface behind
     * it, over this distance, instead of being cut by it along a hard line -- a flame set into its torch
     * head or logs. 0 is off (every other Basic surface). The renderer sets it per sprite draw.
     */
    softness: f32,
    /** x near, y far, z 1 = orthographic, w 1 = the depth snapshot is live: for `softness`. */
    depthParams: vec4<f32>,
    /**
     * The draw's pre-exposure (FrameView.drawPreExposure): the frame's while the scene draws, 1 for the
     * display-referred editor overlay. 0 — never written — reads as 1.
     */
    preExposure: f32,
    /**
     * Which textures join a TRANSPARENT surface's coverage (graphics/materialCoverage.ts). Basic always multiplies
     * its texture's alpha; bit 2 adds the mask's red as an opacity map. Written by MaterialBinder, 0 when opaque.
     */
    coverageMaps: i32,
    // Basic takes the transparency extras that need no surface normal (graphics/materialExtras.ts).
#include "./materialExtrasMembers.wgsl"
};
@group(1) @binding(1) var<uniform> u_material: BasicMaterial;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    // A despawn dissolve: see Node.remove and chunks/dither.wgsl.
    if (!dissolveKeeps(in.dissolve, in.position.xy)) { discard; }
    // The cutout first, before any other work — a discarded fragment costs nothing downstream. Its
    // gradients are taken here, in uniform control flow, for the mip-aware alpha (chunks/alphaCutout).
    let cutDx = dpdx(in.uv);
    let cutDy = dpdy(in.uv);
    // Not while the mask is a transparent surface's opacity map (coverageMaps bit 2).
    if (u_material.hasMaskMap != 0 && u_material.alphaCutoff > 0.0 && (u_material.coverageMaps & 2) == 0) {
        let mask = cutoutAlpha(textureSample(u_material_maskMap_texture, u_material_maskMap_sampler, in.uv).r,
                               cutDx, cutDy, textureDimensions(u_material_maskMap_texture, 0));
        if (mask < u_material.alphaCutoff) { discard; }
    }

    // Decode the sRGB-authored colour/texture to linear; this shader writes into the linear-HDR scene
    // buffer and is tonemapped once at the final present like every other surface.
    var color = toLinear(u_material.color);
    var alpha = u_material.opacity;

    // Raw, for the Refraction extra's Texture bend (its red and green push what is seen through it).
    var texel = vec4<f32>(0.5, 0.5, 1.0, 1.0);
    if (u_material.hasTexture != 0) {
        texel = textureSample(u_material_texture_texture, u_material_texture_sampler, in.uv);
        color *= toLinear(texel.rgb);
        alpha *= texel.a;
    }
    // A transparent surface's opacity map (graphics/materialCoverage.ts).
    if ((u_material.coverageMaps & 2) != 0) {
        alpha *= textureSampleGrad(u_material_maskMap_texture, u_material_maskMap_sampler, in.uv, cutDx, cutDy).r;
    }

    // Soft fade: the view depths of the scene behind and of this fragment, from the same window depth.
    let softness = u_material.softness;
    var soft = 1.0;
    if (softness > 0.0 && u_material.depthParams.w > 0.5) {
        let uv = in.position.xy / vec2<f32>(textureDimensions(u_sceneDepth_texture, 0));
        let scene = basicViewDepth(textureSampleLevel(u_sceneDepth_texture, u_sceneDepth_sampler, uv, 0));
        soft = clamp((scene - basicViewDepth(in.position.z)) / softness, 0.0, 1.0);
    }

    let preExposure = select(1.0, u_material.preExposure, u_material.preExposure > 0.0);
    var lit = min(color * (u_material.intensity * preExposure), vec3<f32>(32768.0));
    // A transparent draw fogs itself at its own depth: the fog passes ran before it (chunks/transparentFog.wgsl).
    let fogHere = transparentFogAt(in.worldPos);
#if CLEO_EXTRAS
    // The transparency extras: the fades and their glow, and what a refracting surface lets through. Its own
    // colour covers what is behind by its alpha; no normal, so no Fresnel: what it does not cover shows through.
    let xFade = extrasTransparentFade(in.worldPos, in.position.z);
    var xSeen = vec3<f32>(0.0);
    if (extrasRefracts()) {
        xSeen = extrasRefractionBasic(in.worldPos, in.uv, texel, in.position.z);
        lit *= alpha;
    }
    lit += xFade.rgb * preExposure;
    return extrasTransparentOut(lit, alpha, xSeen, 0.0, xFade.a * soft, fogHere);
#else
    // The scene snapshot the extras variant reads, read here behind a test no material passes: the two
    // programs share one bind group, which WebGPU lays out from what the shader actually reads.
    if (u_material.refractIor < -1e30) {
        lit += textureSampleLevel(u_sceneColor_texture, u_sceneColor_sampler, vec2<f32>(0.5), 0.0).rgb;
    }
    return vec4<f32>(transparentFogApply(lit, fogHere), alpha * soft);
#endif
}

/** A window depth's distance along the camera axis (as particleDraw.wgsl `linearSceneDepth`). */
fn basicViewDepth(d: f32) -> f32 {
    let near = u_material.depthParams.x;
    let far = u_material.depthParams.y;
    if (u_material.depthParams.z > 0.5) { return near + d * (far - near); }
    let z = d * 2.0 - 1.0;
    return 2.0 * near * far / (far + near - z * (far - near));
}
