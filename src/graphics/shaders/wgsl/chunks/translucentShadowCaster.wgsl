// Translucent Shadow, the casting half (graphics/translucentShadow.ts, render/translucentShadows.ts): a
// see-through material drawn from the sun or a spot light into its view's layer of the TINT ATLAS instead of
// the depth map. Read by chunks/shadowTint.wgsl. Two passes per layer, cleared to (1, 1, 1, 1):
//
//   MULTIPLY (this file without TINT_CAUSTIC): rgb *= the light that gets past the surface where it stands,
//     a = min(a, its depth along the light). What passes is its uncovered share (1 - coverage, where coverage
//     is the Opacity the surface blends with, raised toward its rim by Fresnel opacity) plus the share its
//     Translucency lets through its covered part in its own colour. A refracting surface tints the uncovered
//     share by its base colour and its Refraction Tint, less what it reflects (Fresnel) -- and a refracting
//     SOLID (Thickness above 0) sends that share on into the caustic pass instead of straight on.
//   CAUSTIC (TINT_CAUSTIC, lit models): the solid's front faces again, each vertex moved to where its light
//     LANDS: refracted at its normal with the deviation doubled about the mid-plane of the caster (the thin-lens
//     model: a glass ball focuses at its real focal length, n R / (2 (n - 1)) from its centre), then marched
//     against the view's opaque depth until it meets something. A landed triangle adds its light divided by how
//     much it grew (the area ratio, from the derivatives of where it started): a focus is bright, a spread dim.
//     Dispersion draws it three times, one channel and one index each.
//
// Defines: TINT_SKINNED (the bone palette from the object table), TINT_BASIC (the unlit vertex layout: no
// normal, so no Fresnel and no lensing), TINT_CAUSTIC. The attribute lists copy the cutout depth programs'
// (shadowMapCutout.wgsl and its three twins) exactly: the buffer under them was laid out for the material's own
// program. Every local is prefixed `xt`: naga's GLSL namer is module-wide.

#include "./alphaCutout.wgsl"
#include "./objectData.wgsl"
#include "./extrasNoise.wgsl"
#include "./translucencyTint.wgsl"

#if TINT_SKINNED
const MAX_BONES: i32 = 1024;   // objectData.ts MAX_SKIN_JOINTS
const MAX_BONE_INFLUENCE: i32 = 4;
#endif

// The surface's colour texture (PBR base colour, Blinn-Phong/Cel base, Basic texture): rgb tints, and on a
// Basic material its alpha scales the coverage. The fallback (white) when it has none.
@group(0) @binding(0) var u_tintColor_texture: texture_2d<f32>;
@group(0) @binding(1) var u_tintColor_sampler: sampler;
// The cutout texture, as the cutout depth programs bind it: the mask (red) or the base colour (alpha).
@group(0) @binding(2) var u_texture_texture: texture_2d<f32>;
@group(0) @binding(3) var u_texture_sampler: sampler;
#if TINT_CAUSTIC
// The view's opaque depth (the cascade or spot array), marched with comparison taps: the depth arrays compare
// on the texture itself, so a raw read is undefined on WebGL2.
@group(0) @binding(4) var u_tintDepth_texture: texture_depth_2d_array;
@group(0) @binding(5) var u_tintDepth_sampler: sampler_comparison;
#endif
// A transparent surface's opacity map (graphics/materialCoverage.ts): its red scales the coverage, as the surface's
// does. White when it has none.
@group(0) @binding(6) var u_tintOpacity_texture: texture_2d<f32>;
@group(0) @binding(7) var u_tintOpacity_sampler: sampler;
// The PBR surface's packed ORM texture (systems/texturePacker.ts), for a MAPPED metallic (blue): a glass sharing a
// metal's ARM atlas is metal only where its map says so. White when it has none.
@group(0) @binding(8) var u_tintOrm_texture: texture_2d<f32>;
@group(0) @binding(9) var u_tintOrm_sampler: sampler;

// Two blocks, one per stage: a block both stages read becomes two GLSL blocks sharing member names, which
// does not link (tests/glslProgramLinkability.test.ts). What the fragment stage needs of the view rides varyings.

/** The vertex stage's: the view, and the caster's geometry for the lens. */
struct TintViewUniforms {
    /** World to clip for the rasterizer (the backend's own clip convention). */
    u_tintLightSpace: mat4x4<f32>,
    /** World to the lookup's convention: `.xy / w * 0.5 + 0.5` is the texture coordinate, `.z / w * 0.5 + 0.5` the depth. */
    u_tintLightUv: mat4x4<f32>,
    /** xyz = the direction the sun's light travels (w = 0), or the spot light's position (w = 1). */
    u_tintLight: vec4<f32>,
    /** x = a spot view's far plane, y = the depth layer marched, z = how far the march reaches, w = its steps. */
    u_tintViewParams: vec4<f32>,
    /**
     * x = this draw's index of refraction (one channel's, when it disperses), y = the march's halvings, zw unused.
     * The step counts are uniforms, not constants, on purpose: a constant-bound loop of depth taps is unrolled by
     * Direct3D's shader compiler under WebGL2, which then takes minutes over it.
     */
    u_tintLens: vec4<f32>,
    /** x = ripple amount, y = ripple size, z = ripple clock (0 when Static), w unused. */
    u_tintRipple: vec4<f32>,
    /** xyz = the caster's bounding-sphere centre: its mid-plane for the thin lens. */
    u_tintBound: vec4<f32>,
};
@group(1) @binding(0) var<uniform> u_tintView: TintViewUniforms;

/** The fragment stage's: the caster's surface. */
struct TintCasterUniforms {
    /** rgb = linear base colour, a = coverage (Opacity when transparent, else 1). */
    u_tintBase: vec4<f32>,
    /** rgb = the translucency tint, a = its blend. */
    u_tintTranslucency: vec4<f32>,
    /** x = translucency, y = metallic, z = cutoff, w = 1 when the cutout reads red. */
    u_tintParams: vec4<f32>,
    /**
     * x = 1: a colour texture; y = which textures scale the coverage, as the surface's `coverageMaps` (1 the colour
     * texture's alpha, 2 the opacity map's red); z = 1: Fresnel opacity; w = 1: refraction.
     */
    u_tintFlags: vec4<f32>,
    /** x = Fresnel opacity's edge opacity, y = its power, z = index of refraction (this draw's), w = 1: lenses. */
    u_tintFresnel: vec4<f32>,
    /** rgb = the refraction tint over its thickness, w = the caustic draw's channel (-1 = all three). */
    u_tintAbsorb: vec4<f32>,
    /** Dissolve: amount, noise size, edge width, 1 when on (lit only). */
    u_tintDissolve: vec4<f32>,
    /**
     * x = the tint atlas's resolution; y = where metallic comes from: 0 the scalar, 1 the map instead, 2 the map times
     * the scalar (Material.PBR `factorsScaleMaps`); z = how much the base colour tints what refracts through
     * (Refraction's `refractBaseTint`); w unused.
     */
    u_tintTarget: vec4<f32>,
};
@group(1) @binding(1) var<uniform> u_tintCaster: TintCasterUniforms;

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    /** The caster's own depth along the light, as chunks/shadowTint.wgsl compares it. */
    @location(1) lightDepth: f32,
#if !TINT_BASIC
    @location(2) normal: vec3<f32>,
    @location(3) objPos: vec3<f32>,
    /** The direction the light travels here. */
    @location(4) travel: vec3<f32>,
#endif
#if TINT_CAUSTIC
    /** Where the light through here started, in the view's texture coordinates: the area ratio's source. */
    @location(5) origUv: vec2<f32>,
    /** Toward the light (> 0) or away; the light enters through the faces turned toward it only. */
    @location(6) facing: f32,
    /** The light reflected at the entry instead of let in (Schlick). */
    @location(7) fresnel: f32,
    /**
     * 1 where this vertex's light lands nowhere: it found nothing within reach, or bent past 60 degrees. A
     * triangle with such a vertex is dropped whole -- stretched from a landing to nowhere, it would streak.
     */
    @location(8) miss: f32,
#endif
};

/** `p`'s depth along the light as the receivers measure it: window depth for the sun, distance over far for a spot. */
fn xtLightDepth(xtP: vec3<f32>) -> f32 {
    if (u_tintView.u_tintLight.w > 0.5) {
        return length(xtP - u_tintView.u_tintLight.xyz) / max(u_tintView.u_tintViewParams.x, 1e-3);
    }
    let xtQ = u_tintView.u_tintLightUv * vec4<f32>(xtP, 1.0);
    return xtQ.z / xtQ.w * 0.5 + 0.5;
}

/** The direction the light travels at `p`. */
fn xtLightTravel(xtP: vec3<f32>) -> vec3<f32> {
    if (u_tintView.u_tintLight.w > 0.5) { return normalize(xtP - u_tintView.u_tintLight.xyz); }
    return u_tintView.u_tintLight.xyz;
}

#if TINT_CAUSTIC
/** The Refraction extra's ripple slope at `p`: chunks/materialExtrasTransparency.wgsl `extrasRippleSlope`. */
fn xtRippleSlope(xtP: vec3<f32>) -> vec3<f32> {
    let xtQ = xtP * max(u_tintView.u_tintRipple.y, 0.01) + vec3<f32>(0.37, 0.61, 0.23) * u_tintView.u_tintRipple.z;
    let xtE = 0.35;
    return vec3<f32>(
        extrasValueNoise3(xtQ + vec3<f32>(xtE, 0.0, 0.0)) - extrasValueNoise3(xtQ - vec3<f32>(xtE, 0.0, 0.0)),
        extrasValueNoise3(xtQ + vec3<f32>(0.0, xtE, 0.0)) - extrasValueNoise3(xtQ - vec3<f32>(0.0, xtE, 0.0)),
        extrasValueNoise3(xtQ + vec3<f32>(0.0, 0.0, xtE)) - extrasValueNoise3(xtQ - vec3<f32>(0.0, 0.0, xtE))) * 1.6;
}

/** Whether world point `q` lies in front of the opaque depth of the view (1) or behind it (0); 1 off the map. */
fn xtInFront(xtQ: vec3<f32>) -> f32 {
    let xtC = u_tintView.u_tintLightUv * vec4<f32>(xtQ, 1.0);
    if (xtC.w <= 0.0) { return 1.0; }
    let xtN = xtC.xyz / xtC.w * 0.5 + vec3<f32>(0.5);
    if (xtN.x < 0.0 || xtN.x > 1.0 || xtN.y < 0.0 || xtN.y > 1.0 || xtN.z > 1.0) { return 1.0; }
    return textureSampleCompareLevel(u_tintDepth_texture, u_tintDepth_sampler, xtN.xy,
                                     i32(u_tintView.u_tintViewParams.y), xtN.z);
}

/**
 * Where light that reaches surface point `p` (normal `n`, travelling `i`) lands: refracted with the deviation
 * doubled about the caster's mid-plane, then marched against the opaque depth (16 widening steps, 5 halvings,
 * counts the renderer passes in).
 * w = 1 when it lands nowhere (see `VertexOutput.miss`).
 */
fn xtLanding(xtP: vec3<f32>, xtN: vec3<f32>, xtI: vec3<f32>) -> vec4<f32> {
    var xtD1 = refract(xtI, xtN, 1.0 / max(u_tintView.u_tintLens.x, 1.0));
    // Total internal reflection returns nothing: carry on straight.
    if (dot(xtD1, xtD1) < 1e-6) { xtD1 = xtI; }
    let xtD = normalize(2.0 * dot(xtI, xtD1) * xtD1 - xtI);
    let xtO = xtP + xtI * max(dot(u_tintView.u_tintBound.xyz - xtP, xtI), 0.0);
    let xtReach = max(u_tintView.u_tintViewParams.z, 1e-3);
    var xtLo = 0.0;
    var xtHi = xtReach;
    var xtHit = false;
    let xtSteps = max(i32(u_tintView.u_tintViewParams.w), 1);
    for (var xtK = 1; xtK <= xtSteps; xtK++) {
        let xtF = f32(xtK) / f32(xtSteps);
        let xtT = xtReach * xtF * xtF;
        if (xtInFront(xtO + xtD * xtT) < 0.5) { xtHi = xtT; xtHit = true; break; }
        xtLo = xtT;
    }
    if (xtHit) {
        let xtHalvings = i32(u_tintView.u_tintLens.y);
        for (var xtB = 0; xtB < xtHalvings; xtB++) {
            let xtMid = 0.5 * (xtLo + xtHi);
            if (xtInFront(xtO + xtD * xtMid) < 0.5) { xtHi = xtMid; } else { xtLo = xtMid; }
        }
    }
    let xtLost = select(1.0, 0.0, xtHit && dot(xtD, xtI) > 0.5);
    return vec4<f32>(xtO + xtD * xtHi, xtLost);
}
#endif

/** The rest of the vertex stage, once the position and normal are in world space. */
fn xtFinish(xtWorld: vec3<f32>, xtNormal: vec3<f32>, xtObj: vec3<f32>, xtUv: vec2<f32>) -> VertexOutput {
    var out: VertexOutput;
    out.uv = xtUv;
    out.lightDepth = xtLightDepth(xtWorld);
#if !TINT_BASIC
    out.normal = xtNormal;
    out.objPos = xtObj;
    out.travel = xtLightTravel(xtWorld);
#endif
#if TINT_CAUSTIC
    let xtI = xtLightTravel(xtWorld);
    let xtStart = u_tintView.u_tintLightUv * vec4<f32>(xtWorld, 1.0);
    out.origUv = xtStart.xy / xtStart.w * 0.5 + vec2<f32>(0.5);
    out.facing = -dot(xtNormal, xtI);
    var xtN = select(xtNormal, -xtNormal, out.facing < 0.0);
    if (u_tintView.u_tintRipple.x > 0.0) {
        let xtS = xtRippleSlope(xtWorld);
        xtN = normalize(xtN - (xtS - xtN * dot(xtS, xtN)) * (u_tintView.u_tintRipple.x * 0.6));
    }
    let xtIor = max(u_tintView.u_tintLens.x, 1.0);
    let xtF0 = pow((xtIor - 1.0) / (xtIor + 1.0), 2.0);
    out.fresnel = xtF0 + (1.0 - xtF0) * pow(1.0 - clamp(-dot(xtN, xtI), 0.0, 1.0), 5.0);
    let xtLanded = xtLanding(xtWorld, xtN, xtI);
    out.miss = xtLanded.w;
    let xtClip = u_tintView.u_tintLightSpace * vec4<f32>(xtLanded.xyz, 1.0);
    // Depth is not tested here: pinned inside both backends' clip range so nothing is clipped by it.
    out.position = vec4<f32>(xtClip.xy, 0.5 * xtClip.w, xtClip.w);
#else
    out.position = u_tintView.u_tintLightSpace * vec4<f32>(xtWorld, 1.0);
#endif
    return out;
}

@vertex
fn vs_main(
    @location(0) position: vec3<f32>,
#if TINT_BASIC
    @location(1) texCoord: vec2<f32>,
#if TINT_SKINNED
    @location(2) boneIds: vec4<i32>,
    @location(3) weights: vec4<f32>,
    @location(4) morphPosition: vec3<f32>,   // this frame's morph deltas (render/morphs.ts)
#endif
#else
    @location(1) normal: vec3<f32>,
    @location(2) texCoord: vec2<f32>,
    @location(3) tangent: vec3<f32>,
    @location(4) bitangent: vec3<f32>,
#if TINT_SKINNED
    @location(5) boneIds: vec4<i32>,
    @location(6) weights: vec4<f32>,
    @location(7) morphPosition: vec3<f32>,   // this frame's morph deltas (render/morphs.ts)
#endif
#endif
    @builtin(instance_index) objectIndex: u32,
) -> VertexOutput {
    var xtPos = vec4<f32>(position, 1.0);
#if TINT_BASIC
    var xtNrm = vec3<f32>(0.0, 1.0, 0.0);
#else
    var xtNrm = normal;
#endif
#if TINT_SKINNED
    let xtPalette = u32(objectParams(objectIndex).z);
    // Morphed in bind space first; the normal keeps its rest direction (a tint does not need the morph's).
    let xtMorphed = position + morphPosition;
    var xtSkinPos = vec4<f32>(0.0);
    var xtSkinNrm = vec3<f32>(0.0);
    for (var i = 0; i < MAX_BONE_INFLUENCE; i++) {
        let xtId = boneIds[i];
        if (xtId == -1) { continue; }
        if (xtId >= MAX_BONES) { continue; }
        let xtBone = objectBone(xtPalette, xtId);
        xtSkinPos += (xtBone * vec4<f32>(xtMorphed, 1.0)) * weights[i];
        xtSkinNrm += (xtBone * vec4<f32>(xtNrm, 0.0)).xyz * weights[i];
    }
    // No bone influence at all: the bind pose, as the depth programs fall back.
    if (all(xtSkinPos == vec4<f32>(0.0))) { xtSkinPos = vec4<f32>(xtMorphed, 1.0); xtSkinNrm = xtNrm; }
    xtPos = xtSkinPos;
    xtNrm = xtSkinNrm;
#endif
    let xtModel = objectModel(objectIndex);
    let xtWorld = (xtModel * xtPos).xyz;
    let xtN = normalize((xtModel * vec4<f32>(xtNrm, 0.0)).xyz + vec3<f32>(0.0, 1e-6, 0.0));
    let xtObj = xtPos.xyz * vec3<f32>(length(xtModel[0].xyz), length(xtModel[1].xyz), length(xtModel[2].xyz));
    return xtFinish(xtWorld, xtN, xtObj, texCoord);
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    // Every sample and derivative first, in uniform control flow.
    let xtColor = textureSample(u_tintColor_texture, u_tintColor_sampler, in.uv);
    let xtCutTexel = textureSample(u_texture_texture, u_texture_sampler, in.uv);
    let xtCut = cutoutAlpha(select(xtCutTexel.a, xtCutTexel.r, u_tintCaster.u_tintParams.w > 0.5),
                            dpdx(in.uv), dpdy(in.uv), textureDimensions(u_texture_texture, 0));
    let xtOpacity = textureSample(u_tintOpacity_texture, u_tintOpacity_sampler, in.uv).r;
    let xtOrmMetal = textureSample(u_tintOrm_texture, u_tintOrm_sampler, in.uv).b;
#if TINT_CAUSTIC
    let xtDx = dpdx(in.origUv);
    let xtDy = dpdy(in.origUv);
    let xtRes = u_tintCaster.u_tintTarget.x;
    // How much of the light's cross-section this one texel of landing gathers: > 1 where it converges.
    let xtRatio = clamp(abs(xtDx.x * xtDy.y - xtDx.y * xtDy.x) * xtRes * xtRes, 0.0, 32.0);
    if (in.facing <= 0.0 || in.miss > 1e-3) { discard; }
#endif
    if (xtCut < u_tintCaster.u_tintParams.z) { discard; }
#if !TINT_BASIC
    if (u_tintCaster.u_tintDissolve.w > 0.5
        && extrasDissolveAt(in.objPos, u_tintCaster.u_tintDissolve.x, u_tintCaster.u_tintDissolve.y,
                            u_tintCaster.u_tintDissolve.z) < 0.0) { discard; }
#endif

    var xtBase = u_tintCaster.u_tintBase.rgb;
    var xtA = u_tintCaster.u_tintBase.a;
    let xtAlphaBits = u32(u_tintCaster.u_tintFlags.y + 0.5);
    if (u_tintCaster.u_tintFlags.x > 0.5) {
        xtBase *= pow(max(xtColor.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
        if ((xtAlphaBits & 1u) != 0u) { xtA *= xtColor.a; }
    }
    if ((xtAlphaBits & 2u) != 0u) { xtA *= xtOpacity; }
    // What refracts through is tinted by the base colour as much as the surface's is (Refraction's `refractBaseTint`).
    let xtTint = mix(vec3<f32>(1.0), xtBase, clamp(u_tintCaster.u_tintTarget.z, 0.0, 1.0));
    var xtCos = 1.0;
#if !TINT_BASIC
    xtCos = clamp(abs(dot(normalize(in.normal), normalize(in.travel))), 0.0, 1.0);
    if (u_tintCaster.u_tintFlags.z > 0.5) {
        let xtF = pow(1.0 - xtCos, max(u_tintCaster.u_tintFresnel.y, 0.01));
        xtA = clamp(mix(xtA, u_tintCaster.u_tintFresnel.x, xtF), 0.0, 1.0);
    }
#endif
    var xtMetal = u_tintCaster.u_tintParams.y;
    if (u_tintCaster.u_tintTarget.y > 1.5) { xtMetal *= xtOrmMetal; }
    else if (u_tintCaster.u_tintTarget.y > 0.5) { xtMetal = xtOrmMetal; }

#if TINT_CAUSTIC
    let xtK = (1.0 - xtA) * (1.0 - in.fresnel) * (1.0 - xtMetal);
    var xtChannel = vec3<f32>(1.0);
    let xtC = u_tintCaster.u_tintAbsorb.w;
    if (xtC > -0.5) { xtChannel = vec3<f32>(select(0.0, 1.0, xtC < 0.5), select(0.0, 1.0, xtC > 0.5 && xtC < 1.5), select(0.0, 1.0, xtC > 1.5)); }
    // Light grazing the rim gets in at a slant, and its vertices' bends run wild there: faded out over the last
    // stretch toward the silhouette rather than thrown across the floor in streaks.
    let xtRim = smoothstep(0.0, 0.2, in.facing);
    return vec4<f32>(u_tintCaster.u_tintAbsorb.rgb * xtTint * (xtK * xtRatio * xtRim) * xtChannel, in.lightDepth);
#else
    // Through the covered part: what its Translucency lets through, in its own colour.
    var xtT = transmissionAlbedo(xtBase, u_tintCaster.u_tintTranslucency.rgb, u_tintCaster.u_tintTranslucency.a)
            * (xtA * u_tintCaster.u_tintParams.x);
    if (u_tintCaster.u_tintFlags.w > 0.5) {
        // Refraction: the uncovered part, less what the surface reflects, tinted -- unless a solid lenses it,
        // when the caustic pass places it instead.
        if (u_tintCaster.u_tintFresnel.w < 0.5) {
            let xtIor = max(u_tintCaster.u_tintFresnel.z, 1.0);
            let xtF0 = pow((xtIor - 1.0) / (xtIor + 1.0), 2.0);
            let xtFr = xtF0 + (1.0 - xtF0) * pow(1.0 - xtCos, 5.0);
            xtT += u_tintCaster.u_tintAbsorb.rgb * xtTint * ((1.0 - xtA) * (1.0 - xtFr) * (1.0 - xtMetal));
        }
    } else {
        xtT += vec3<f32>(1.0 - xtA);
    }
    return vec4<f32>(xtT, in.lightDepth);
#endif
}
