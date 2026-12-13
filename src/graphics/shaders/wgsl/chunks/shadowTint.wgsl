// Translucent Shadow, the receiving half (graphics/translucentShadow.ts, render/translucentShadows.ts): the
// light a see-through caster lets through, for the sun's near cascades and the spot maps. A material with
// its Translucent shadow option is left out of those depth maps and drawn instead into a layer of the TINT
// ATLAS, one rgba16float array shared by every such view: rgb = the light that reaches past it (lighter by its
// opacity, coloured by its translucency and refraction tint, focused into caustics by a refracting solid),
// a = the light-space depth of the nearest see-through caster there. A receiver BEHIND that depth takes the
// colour; one in front of it (the glass's own lit face, anything between it and the light) takes none.
//
// The light's COLOUR is multiplied by this at the call site; its visibility (chunks/shadows.wgsl) is untouched,
// so an opaque caster in front still shadows as before. Included after chunks/shadows.wgsl, whose `u_shadow`
// and cascade helpers it reads, by the receivers that colour their light with it: deferredLighting, the PBR,
// Blinn-Phong and Cel forward chunks, terrainForward and volumetricFogInject. NOT by anything compiled into the
// custom-material prelude (tests/preludeFrozen.test.ts), nor by the lit particles (no texture unit to spare),
// the water surface, lit sprites, god rays or GI: to those a see-through caster casts nothing.
//
// Every local is prefixed `st`: naga's GLSL namer is module-wide.

/** The tint atlas: read texel by texel (textureLoad), so it needs no sampler. A 1x1 white layer when off. */
@group(3) @binding(7) var u_shadowTintAtlas_texture: texture_2d_array<f32>;

struct ShadowTintTable {
    /** Per near cascade: its tint layer, or -1 (no see-through caster there). */
    u_shadowTintCascades: vec4<f32>,
    /** Per spot shadow layer: its tint layer, or -1. */
    u_shadowTintSpots: vec4<f32>,
    /** Per spot shadow layer: the far plane its stored distances are divided by. */
    u_shadowTintSpotFar: vec4<f32>,
    /** x = on (0/1), y, z, w unused. */
    u_shadowTintParams: vec4<f32>,
};
@group(1) @binding(8) var<uniform> u_shadowTintTable: ShadowTintTable;

/**
 * One texel of tint layer `stLayer`: its light when `stDepth` lies behind the caster depth stored there (by a
 * slack of a few rgba16float steps at that depth), else none of it.
 */
fn cleoTintTap(stLayer: i32, stTexel: vec2<i32>, stDepth: f32) -> vec3<f32> {
    let stSize = vec2<i32>(textureDimensions(u_shadowTintAtlas_texture, 0));
    let stAt = clamp(stTexel, vec2<i32>(0), stSize - vec2<i32>(1));
    let stT = textureLoad(u_shadowTintAtlas_texture, stAt, stLayer, 0);
    let stSlack = max(stT.a, 1e-3) * 0.002;
    return select(vec3<f32>(1.0), stT.rgb, stDepth > stT.a + stSlack);
}

/** Tint layer `stLayer` at `stUv`, the four texels round it filtered by hand, each judged at `stDepth`. */
fn cleoTintBilinear(stLayer: i32, stUv: vec2<f32>, stDepth: f32) -> vec3<f32> {
    let stSize = vec2<f32>(textureDimensions(u_shadowTintAtlas_texture, 0));
    let stP = stUv * stSize - vec2<f32>(0.5);
    let stI = vec2<i32>(floor(stP));
    let stF = stP - floor(stP);
    let stA = cleoTintTap(stLayer, stI, stDepth);
    let stB = cleoTintTap(stLayer, stI + vec2<i32>(1, 0), stDepth);
    let stC = cleoTintTap(stLayer, stI + vec2<i32>(0, 1), stDepth);
    let stD = cleoTintTap(stLayer, stI + vec2<i32>(1, 1), stDepth);
    return mix(mix(stA, stB, stF.x), mix(stC, stD, stF.x), stF.y);
}

/**
 * The colour the sun's light takes on reaching `worldPos` through see-through casters (1 = untouched), for the
 * cascade `directionalShadow` would pick, with its normal offset (`N`; zero for none) and its depth bias.
 * Faded out with the shadows and by their strength. The far cascade takes none: there these casters are solid.
 */
fn cleoSunTint(worldPos: vec3<f32>, N: vec3<f32>, viewDepth: f32) -> vec3<f32> {
    if (u_shadowTintTable.u_shadowTintParams.x < 0.5 || u_shadow.u_shadowsEnabled == 0
        || u_shadow.u_cascadeCount <= 0) { return vec3<f32>(1.0); }
    let stFade = cleoShadowFade(viewDepth);
    if (stFade <= 0.0) { return vec3<f32>(1.0); }
    let stLayer = cleoCascadeCovering(viewDepth, worldPos);
    if (stLayer >= u_shadow.u_cascadeCount) { return vec3<f32>(1.0); }
    let stTint = i32(u_shadowTintTable.u_shadowTintCascades[stLayer]);
    if (stTint < 0) { return vec3<f32>(1.0); }

    let stShare = cleoNormalOffsetShare(N, cleoCascadeToLight(stLayer));
    let stP = worldPos + N * (u_shadow.u_shadowNormalBias * cleoTexelSize(stLayer) * stShare);
    let stLS = cleoCascadeMatrix(stLayer) * vec4<f32>(stP, 1.0);
    let stProj = (stLS.xyz / stLS.w) * 0.5 + vec3<f32>(0.5);
    if (stProj.x < 0.0 || stProj.x > 1.0 || stProj.y < 0.0 || stProj.y > 1.0 || stProj.z > 1.0) { return vec3<f32>(1.0); }
    let stDepth = stProj.z - u_shadow.u_shadowDepthBias * cleoDepthScale(stLayer);
    let stT = cleoTintBilinear(stTint, stProj.xy, stDepth);
    return mix(vec3<f32>(1.0), stT, u_shadow.u_shadowStrength * stFade);
}

/**
 * The colour spot shadow layer `spotLayer`'s light takes on reaching `worldPos` (1 = untouched, and for a
 * light with no spot layer: a point light, a two-sided area light). Offset and biased as `spotShadow` is.
 */
fn cleoSpotTint(spotLayer: i32, worldPos: vec3<f32>, N: vec3<f32>, lightPos: vec3<f32>) -> vec3<f32> {
    if (u_shadowTintTable.u_shadowTintParams.x < 0.5 || u_shadow.u_spotShadowsEnabled == 0
        || spotLayer < 0 || spotLayer >= 4) { return vec3<f32>(1.0); }
    let stTint = i32(u_shadowTintTable.u_shadowTintSpots[spotLayer]);
    if (stTint < 0) { return vec3<f32>(1.0); }

    let stToLight = lightPos - worldPos;
    let stDist = max(length(stToLight), 1e-4);
    let stL = stToLight / stDist;
    let stTexelWorld = cleoSpotTexelScale(spotLayer) * stDist;
    let stP = worldPos + N * (u_shadow.u_shadowNormalBias * stTexelWorld * cleoNormalOffsetShare(N, stL))
            + stL * u_shadow.u_shadowDepthBias;
    let stLS = u_shadow.u_spotShadowMatrices[spotLayer] * vec4<f32>(stP, 1.0);
    if (stLS.w <= 0.0) { return vec3<f32>(1.0); }
    let stProj = (stLS.xyz / stLS.w) * 0.5 + vec3<f32>(0.5);
    if (stProj.x < 0.0 || stProj.x > 1.0 || stProj.y < 0.0 || stProj.y > 1.0 || stProj.z > 1.0) { return vec3<f32>(1.0); }
    // Spot layers store linear distance over the far plane: perspective depth crowds into one float step near 1.
    let stDepth = length(lightPos - stP) / max(u_shadowTintTable.u_shadowTintSpotFar[spotLayer], 1e-3);
    let stT = cleoTintBilinear(stTint, stProj.xy, stDepth);
    return mix(vec3<f32>(1.0), stT, u_shadow.u_shadowStrength);
}
