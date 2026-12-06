// The material EXTRAS' shader code (graphics/materialExtras.ts): compiled into the `extras` variants of the
// lit programs only (CLEO_EXTRAS=1, programVariants.ts), so a material with none pays nothing. Within a
// variant each extra is gated by its bit of `u_material.extrasMask`, a per-draw uniform, so every branch
// here is in uniform control flow.
//
// Written against `u_material` by member name, which every lit material block declares the same way
// (chunks/materialExtrasMembers.wgsl), so one chunk serves PBR, Blinn-Phong and Cel. The SURFACE extras
// change the surface before it is lit (and so work unchanged in the deferred G-buffer pass); the LIGHTING
// extras add to each light (chunks/materialExtrasLighting.wgsl).

#include "./extrasNoise.wgsl"
#include "./materialExtrasLit.wgsl"

// The bits, as materialExtras.ts EXTRA_BITS spells them: subsurface 1, clearcoat 2, anisotropy 4,
// iridescence 8, wetness 16, cover 32, rim glow 64, dissolve 128. Literals in the calls below, not module
// constants: naga emits every module constant into the VERTEX stage's GLSL too, which would make each
// `extras` variant's vertex stage differ from its base program's (tests/shaderVariants.test.ts).
fn extraOn(exBit: i32) -> bool {
    return (u_material.extrasMask & exBit) != 0;
}

/**
 * Dissolve: discards what has burned away and returns the glow of the band along a hole's edge, 0..1
 * (squared, so it gathers at the edge). The shadow programs cut the same holes (chunks/extrasNoise.wgsl).
 */
fn extrasDissolve(exObjPos: vec3<f32>) -> f32 {
    if (!extraOn(128)) { return 0.0; }
    let exD = extrasDissolveAt(exObjPos, u_material.dissolveAmount, u_material.dissolveScale, u_material.dissolveEdgeWidth);
    if (exD < 0.0) { discard; }
    return exD * exD;
}

/** Wetness, 0..1: the material's amount, times the Weather volumes' wetness when it follows them. */
fn extrasWetness() -> f32 {
    if (!extraOn(16)) { return 0.0; }
    var exW = u_material.wetAmount;
    if (u_material.wetFollowsWeather != 0) { exW *= u_material.extrasWeather.x; }
    return clamp(exW, 0.0, 1.0);
}

/**
 * How much a wet surface's albedo is kept: a porous one soaks the water in and darkens (to about a third,
 * after Lagarde's measurements in "Water drop"), a sealed one barely changes.
 */
fn extrasWetDarkening(exWet: f32) -> f32 {
    return mix(1.0, 0.3, exWet * clamp(u_material.wetPorosity, 0.0, 1.0));
}

/**
 * Cover, 0..1: how much of the layer lies on a surface whose WORLD normal is `N`, at world position `p`.
 * The amount sets how far down from the flattest tops it reaches (past the vertical at 1), the noise
 * breaks its edge into patches, the sharpness sets how hard that edge is.
 */
fn extrasCover(exNormal: vec3<f32>, exPos: vec3<f32>) -> f32 {
    if (!extraOn(32)) { return 0.0; }
    var exAmount = u_material.coverAmount;
    if (u_material.coverFollowsWeather != 0) { exAmount *= u_material.extrasWeather.y; }
    if (exAmount <= 1e-4) { return 0.0; }
    let exBreakup = (extrasNoise(exPos / max(u_material.coverScale, 1e-3)) - 0.5) * u_material.coverBreakup;
    let exEdge = 1.0 - exAmount * 1.3;
    let exSoft = mix(0.45, 0.02, clamp(u_material.coverSharpness, 0.0, 1.0));
    return smoothstep(exEdge - exSoft, exEdge + exSoft, exNormal.y + exBreakup);
}

/**
 * The extras' own light, ABSOLUTE like an emissive colour (each caller scales it as it scales emission):
 * the rim glow, a Fresnel term on the view, and the dissolve's burning edge.
 */
fn extrasEmission(exNormal: vec3<f32>, exView: vec3<f32>, exDissolveEdge: f32) -> vec3<f32> {
    var exE = vec3<f32>(0.0);
    if (extraOn(64)) {
        let exRim = pow(1.0 - clamp(dot(exNormal, exView), 0.0, 1.0), max(u_material.rimGlowPower, 0.01));
        exE += u_material.rimGlowColor * (u_material.rimGlowStrength * exRim);
    }
    if (extraOn(128)) {
        exE += u_material.dissolveEdgeColor * (u_material.dissolveEdgeIntensity * exDissolveEdge);
    }
    return exE;
}

/**
 * The lighting extras of this material at a fragment: `exNormal` the shading normal, `exGeo` the geometric one,
 * `exT`/`exB` the tangent frame (world), `exUv` the surface uv, `exView` the direction to the eye.
 */
fn extrasLitOfMaterial(exNormal: vec3<f32>, exGeo: vec3<f32>, exT: vec3<f32>, exB: vec3<f32>,
                       exUv: vec2<f32>, exView: vec3<f32>) -> ExtrasLit {
    var exLit: ExtrasLit;
    exLit.mask = u_material.extrasMask & 15;
    exLit.sssColor = u_material.sssColor;
    exLit.sssRadius = clamp(u_material.sssRadius, 0.0, 1.0);
    exLit.sssTransmission = clamp(u_material.sssTransmission, 0.0, 1.0);
    exLit.sssDistortion = clamp(u_material.sssDistortion, 0.0, 1.0);
    exLit.sssPower = max(u_material.sssPower, 1.0);
    exLit.sssThickness = clamp(u_material.sssThickness, 0.0, 1.0);
    exLit.coatTint = u_material.coatTint;
    exLit.coatAmount = clamp(u_material.coatAmount, 0.0, 1.0);
    exLit.coatRoughness = clamp(u_material.coatRoughness, 0.0, 1.0);
    exLit.coatNormal = select(exGeo, exNormal, u_material.coatUsesNormalMap != 0);
    exLit.anisoStrength = clamp(u_material.anisoStrength, -0.95, 0.95);
    let exFrame = extrasTangentFrame(exNormal, exT, exB,
                                     extrasAnisoDirection(exUv, u_material.anisoRotation, u_material.anisoRadial != 0));
    exLit.anisoT = exFrame[0];
    exLit.anisoB = exFrame[1];
    exLit.iridStrength = clamp(u_material.iridStrength, 0.0, 1.0);
    exLit.iridIor = max(u_material.iridIor, 1.0);
    exLit.iridThickness = mix(u_material.iridThicknessMax, u_material.iridThicknessMin,
                              clamp(dot(exNormal, exView), 0.0, 1.0));
    return exLit;
}
