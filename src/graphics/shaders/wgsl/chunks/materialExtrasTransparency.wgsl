// The TRANSPARENCY extras' shader code (graphics/materialExtras.ts): Refraction, Depth fade, Fresnel opacity and
// Distance fade (Back faces first is the renderer's: two draws, render/forwardPass.ts). Compiled into the
// `extras` variants of the forward programs only (CLEO_EXTRAS=1), after chunks/materialExtras.wgsl, whose
// `extraOn` and noise it uses; each extra is gated by its bit of `u_material.extrasMask` (uniform control flow).
// The renderer leaves these bits out of the mask while the material is not transparent
// (MaterialBinder.applyExtrasDraw), so an opaque draw never runs any of it.
//
// What they read besides the material: the transparent frame (`u_tfog`, chunks/transparentFog.wgsl) -- the
// world-to-screen matrix the snapshots are addressed by, the clock, the depth range -- and, declared by the
// including chunk in its group 0, the scene-colour snapshot (`u_sceneColor`, render/transparentPlan.ts) and the
// opaque depth (`u_sceneDepth`).
//
// The bits, as materialExtras.ts EXTRA_BITS spells them: refraction 256, depth fade 512, fresnel opacity 1024,
// distance fade 2048. Literals, as in chunks/materialExtras.wgsl, and every local prefixed (`x`): naga's GLSL
// namer is module-wide, and its constants land in the vertex stage too.
//
// REFRACTION, the KHR_materials_transmission model in screen space. The surface's own colour covers what is
// behind it by its coverage (Opacity, times the textures graphics/materialCoverage.ts names, raised at grazing
// angles by Fresnel opacity): its diffuse is scaled by
// it before lighting, so its highlights and reflections stay whole. The rest -- weighted by 1 - F, the light
// the surface reflects instead -- is the snapshot of the scene behind, read where the refracted ray lands:
// `refract(-V, N, 1/ior)` followed `thickness` metres into the material, projected to the screen. A sample
// that lands on something nearer than the surface (a hand reaching past the glass) is not behind it, and the
// ray looks straight through instead. Tinted by the base colour (transmission's own tint, as much as
// `refractBaseTint` says: 0 for a glass whose colour is its own Tint) and by Beer-Lambert absorption over the
// thickness. The snapshot is fogged to the background already, so the surface's fog in
// front of it is added only for the part the surface itself covers (chunks/transparentFog.wgsl).

/** Whether refraction runs on this draw: its bit, and a snapshot to read (none in a thumbnail). */
fn extrasRefracts() -> bool {
    return extraOn(256) && u_tfog.u_tfogScreen.y > 0.5;
}

/** Where world point `xP` falls on the screen, as the snapshot and the depth copy are addressed (0..1). */
fn extrasScreenUv(xP: vec3<f32>) -> vec2<f32> {
    let xClip = u_tfog.u_tfogViewProj * vec4<f32>(xP, 1.0);
    return xClip.xy / max(abs(xClip.w), 1e-6) * 0.5 + 0.5;
}

/** A window depth's distance along the camera axis (as chunks/basicForward.wgsl `basicViewDepth`). */
fn extrasViewDepth(xD: f32) -> f32 {
    let xNear = u_tfog.u_tfogDepth.x;
    let xFar = u_tfog.u_tfogDepth.y;
    if (u_tfog.u_tfogDepth.z > 0.5) { return xNear + xD * (xFar - xNear); }
    let xZ = xD * 2.0 - 1.0;
    return 2.0 * xNear * xFar / (xFar + xNear - xZ * (xFar - xNear));
}

/** The opaque scene's window depth at screen `xUv` (1 where there is only sky). */
fn extrasSceneDepth(xUv: vec2<f32>) -> f32 {
    return textureSampleLevel(u_sceneDepth_texture, u_sceneDepth_sampler, clamp(xUv, vec2<f32>(0.0), vec2<f32>(1.0)), 0);
}

/**
 * The share of the surface its own colour covers: `xOpacity`, moved toward Fresnel opacity's edge opacity
 * where the surface is seen at a grazing angle.
 */
fn extrasCoverage(xOpacity: f32, xN: vec3<f32>, xV: vec3<f32>) -> f32 {
    if (!extraOn(1024)) { return xOpacity; }
    let xF = pow(1.0 - clamp(dot(xN, xV), 0.0, 1.0), max(u_material.fresnelPower, 0.01));
    return clamp(mix(xOpacity, u_material.fresnelEdgeOpacity, xF), 0.0, 1.0);
}

/**
 * The ripple's slope at `xP` (a 3D gradient of noise, roughly -1..1 a component), drifting with the clock unless
 * Static ripple holds it where it starts.
 */
fn extrasRippleSlope(xP: vec3<f32>) -> vec3<f32> {
    let xClock = select(u_tfog.u_tfogScreen.x, 0.0, u_material.refractRippleStatic != 0);
    let xQ = xP * max(u_material.refractRippleScale, 0.01)
           + vec3<f32>(0.37, 0.61, 0.23) * (xClock * u_material.refractRippleSpeed);
    let xE = 0.35;
    return vec3<f32>(
        extrasValueNoise3(xQ + vec3<f32>(xE, 0.0, 0.0)) - extrasValueNoise3(xQ - vec3<f32>(xE, 0.0, 0.0)),
        extrasValueNoise3(xQ + vec3<f32>(0.0, xE, 0.0)) - extrasValueNoise3(xQ - vec3<f32>(0.0, xE, 0.0)),
        extrasValueNoise3(xQ + vec3<f32>(0.0, 0.0, xE)) - extrasValueNoise3(xQ - vec3<f32>(0.0, 0.0, xE))) * 1.6;
}

/** The snapshot's mip a refraction reads: its Frost, and a rough surface's roughness (`xRough`, 0 for none). */
fn extrasRefractLod(xRough: f32) -> f32 {
    return (clamp(u_material.refractBlur, 0.0, 1.0) + max(xRough - 0.05, 0.0)) * 6.0;
}

/** The snapshot at `xUv`, blurred to mip `xLod` over four taps so a deep mip reads smooth, not blocky. */
fn extrasSnapshot(xUv: vec2<f32>, xLod: f32) -> vec3<f32> {
    let xAt = clamp(xUv, vec2<f32>(0.0), vec2<f32>(1.0));
    if (xLod <= 0.0) { return textureSampleLevel(u_sceneColor_texture, u_sceneColor_sampler, xAt, 0.0).rgb; }
    let xTexel = exp2(xLod) / vec2<f32>(textureDimensions(u_sceneColor_texture, 0));
    var xSum = textureSampleLevel(u_sceneColor_texture, u_sceneColor_sampler, xAt + vec2<f32>(0.5, 0.25) * xTexel, xLod).rgb;
    xSum += textureSampleLevel(u_sceneColor_texture, u_sceneColor_sampler, xAt + vec2<f32>(-0.25, 0.5) * xTexel, xLod).rgb;
    xSum += textureSampleLevel(u_sceneColor_texture, u_sceneColor_sampler, xAt + vec2<f32>(-0.5, -0.25) * xTexel, xLod).rgb;
    xSum += textureSampleLevel(u_sceneColor_texture, u_sceneColor_sampler, xAt + vec2<f32>(0.25, -0.5) * xTexel, xLod).rgb;
    return xSum * 0.25;
}

/** Where one wavelength's refracted ray lands on the screen; the straight-through uv if it lands in front. */
fn extrasRefractUv(xP: vec3<f32>, xN: vec3<f32>, xV: vec3<f32>, xIor: f32, xTravel: f32, xFragZ: f32,
                   xUv0: vec2<f32>) -> vec2<f32> {
    var xDir = refract(-xV, xN, 1.0 / max(xIor, 1.0));
    // Total internal reflection returns nothing: carry on straight.
    if (dot(xDir, xDir) < 1e-6) { xDir = -xV; }
    let xUv = extrasScreenUv(xP + xDir * xTravel);
    if (extrasSceneDepth(xUv) < xFragZ) { return xUv0; }
    return xUv;
}

/**
 * What a LIT surface (PBR, Blinn-Phong, Cel) lets through from behind it at world point `xP`: the refracted,
 * dispersed, blurred, absorbed snapshot, tinted by `xTint` (its base colour). `xN` the shading normal, `xV` to
 * the eye, `xFragZ` the fragment's window depth, `xRough` its roughness for the blur (0 for none).
 */
fn extrasRefraction(xP: vec3<f32>, xN: vec3<f32>, xV: vec3<f32>, xFragZ: f32, xRough: f32, xTint: vec3<f32>) -> vec3<f32> {
    var xNr = xN;
    if (u_material.refractRipple > 0.0) {
        let xS = extrasRippleSlope(xP);
        xNr = normalize(xN - (xS - xN * dot(xS, xN)) * (u_material.refractRipple * 0.6));
    }
    let xUv0 = extrasScreenUv(xP);
    let xIor = max(u_material.refractIor, 1.0);
    let xThick = max(u_material.refractThickness, 0.0);
    // A thin sheet still moves what is behind it a little, as a window pane does.
    let xTravel = xThick + 0.02;
    let xLod = extrasRefractLod(xRough);
    // Dispersion: red bends least, blue most (KHR_materials_dispersion's spread, widened to read on screen: the
    // fire a cut stone shows comes from bounces inside it this one-bounce model leaves out).
    let xSpread = (xIor - 1.0) * 0.25 * clamp(u_material.refractDispersion, 0.0, 1.0);
    var xSeen: vec3<f32>;
    if (xSpread > 0.0) {
        xSeen.r = extrasSnapshot(extrasRefractUv(xP, xNr, xV, xIor - xSpread, xTravel, xFragZ, xUv0), xLod).r;
        xSeen.g = extrasSnapshot(extrasRefractUv(xP, xNr, xV, xIor, xTravel, xFragZ, xUv0), xLod).g;
        xSeen.b = extrasSnapshot(extrasRefractUv(xP, xNr, xV, xIor + xSpread, xTravel, xFragZ, xUv0), xLod).b;
    } else {
        xSeen = extrasSnapshot(extrasRefractUv(xP, xNr, xV, xIor, xTravel, xFragZ, xUv0), xLod);
    }
    // Beer-Lambert: the tint is what is left after one tint distance; a thin sheet absorbs nothing.
    let xAbsorb = pow(max(u_material.refractAbsorbColor, vec3<f32>(1e-4)),
                      vec3<f32>(xThick / max(u_material.refractAbsorbDistance, 1e-3)));
    return xSeen * xAbsorb * xTint;
}

/**
 * What a BASIC surface lets through from behind it: it has no normal to bend light with, so the snapshot is
 * pushed about on the screen by the ripple (over the surface's uv) and by its texture's red and green
 * (`xTexel`, Texture bend), split by dispersion and tinted.
 */
fn extrasRefractionBasic(xP: vec3<f32>, xUv: vec2<f32>, xTexel: vec4<f32>, xFragZ: f32) -> vec3<f32> {
    let xUv0 = extrasScreenUv(xP);
    var xShift = vec2<f32>(0.0);
    if (u_material.refractRipple > 0.0) {
        xShift += extrasRippleSlope(vec3<f32>(xUv, 0.0)).xy * (u_material.refractRipple * 0.03);
    }
    xShift += (xTexel.rg * 2.0 - 1.0) * (u_material.refractTextureBend * 0.05);
    let xLod = extrasRefractLod(0.0);
    let xSpread = clamp(u_material.refractDispersion, 0.0, 1.0) * 0.3;
    var xSeen: vec3<f32>;
    if (xSpread > 0.0) {
        xSeen.r = extrasSnapshot(extrasBasicUv(xUv0 + xShift * (1.0 - xSpread), xUv0, xFragZ), xLod).r;
        xSeen.g = extrasSnapshot(extrasBasicUv(xUv0 + xShift, xUv0, xFragZ), xLod).g;
        xSeen.b = extrasSnapshot(extrasBasicUv(xUv0 + xShift * (1.0 + xSpread), xUv0, xFragZ), xLod).b;
    } else {
        xSeen = extrasSnapshot(extrasBasicUv(xUv0 + xShift, xUv0, xFragZ), xLod);
    }
    return xSeen * max(u_material.refractAbsorbColor, vec3<f32>(0.0));
}

/** `xUv`, unless the scene there is nearer than the surface: then straight through. */
fn extrasBasicUv(xUv: vec2<f32>, xUv0: vec2<f32>, xFragZ: f32) -> vec2<f32> {
    if (extrasSceneDepth(xUv) < xFragZ) { return xUv0; }
    return xUv;
}

/**
 * Depth fade and Distance fade at world point `xP` (window depth `xFragZ`): rgb the depth fade's glow line
 * (absolute light, as an emissive colour), a how much of the surface is left, 0..1.
 */
fn extrasTransparentFade(xP: vec3<f32>, xFragZ: f32) -> vec4<f32> {
    var xOut = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    if (extraOn(512) && u_tfog.u_tfogDepth.w > 0.5) {
        // How far behind the surface the opaque scene is, along the camera axis.
        let xGap = extrasViewDepth(extrasSceneDepth(extrasScreenUv(xP))) - extrasViewDepth(xFragZ);
        let xDist = u_material.depthFadeDistance;
        if (xDist > 0.0) { xOut.a *= clamp(xGap / xDist, 0.0, 1.0); }
        if (u_material.depthGlowIntensity > 0.0) {
            let xLine = 1.0 - smoothstep(0.0, max(u_material.depthGlowWidth, 1e-3), max(xGap, 0.0));
            xOut = vec4<f32>(u_material.depthGlowColor * (u_material.depthGlowIntensity * xLine), xOut.a);
        }
    }
    if (extraOn(2048)) {
        let xD = length(xP - u_tfog.u_tfogCamera.xyz);
        if (u_material.fadeNearEnd > u_material.fadeNearStart) {
            xOut.a *= smoothstep(u_material.fadeNearStart, u_material.fadeNearEnd, xD);
        }
        if (u_material.fadeFarEnd > u_material.fadeFarStart && u_material.fadeFarEnd > 0.0) {
            xOut.a *= 1.0 - smoothstep(u_material.fadeFarStart, u_material.fadeFarEnd, xD);
        }
    }
    return xOut;
}

/**
 * A transparent surface's colour and alpha out, its fog included: `xSurf` the lit surface (its diffuse
 * already scaled by `xCoverage` when it refracts), `xSeen` what it lets through (`extrasRefraction`, used only
 * when it refracts), `xF` the light it reflects instead at this angle, `xFade` from `extrasTransparentFade`
 * (its glow already in `xSurf`), `xFog` the fog in front of it.
 */
fn extrasTransparentOut(xSurf: vec3<f32>, xCoverage: f32, xSeen: vec3<f32>, xF: f32, xFade: f32,
                        xFog: TransparentFog) -> vec4<f32> {
    if (!extrasRefracts()) {
        return vec4<f32>(transparentFogApply(xSurf, xFog), xCoverage * xFade);
    }
    // What shows through: the snapshot is fogged to the background already, so only the surface's own part
    // takes the fog in front of it in full (chunks/transparentFog.wgsl).
    let xK = (1.0 - xCoverage) * (1.0 - xF);
    return vec4<f32>(xSurf * xFog.t + xFog.s * (1.0 - xK) + xSeen * xK, xFade);
}
