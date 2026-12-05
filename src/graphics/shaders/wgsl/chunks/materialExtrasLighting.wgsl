// The LIGHTING extras, per light (graphics/materialExtras.ts): Subsurface, Clearcoat, Anisotropy and Iridescence.
//
// Shared by the forward lit programs' `extras` variants and the deferred lighting pass's `extras` variant. Both
// gather an ExtrasLit for the fragment (chunks/materialExtrasLit.wgsl) and, when any lighting extra is on, shade
// each light through these instead of the plain evaluate* functions. Needs chunks/pbrLighting.wgsl (the GGX
// terms, the representative-point samplers) and chunks/materialExtrasLit.wgsl, included before it.
//
// Not in pbrLighting.wgsl, deliberately: that chunk is part of the custom-material prelude, and a byte changed
// there invalidates every saved custom material's stored WGSL (tests/preludeFrozen.test.ts).
//
// Every local is named `x...`: naga's GLSL namer is module-wide, and a common name here (`scale`, `n`) renames the
// vertex stage's own locals, which the variant tests hold byte-identical to the base program's.

// --- Thin film (Iridescence) ---------------------------------------------------------------------------
//
// Belcour & Barla, "A Practical Extension to Microfacet Theory for the Modeling of Varying Iridescence"
// (SIGGRAPH 2017): a dielectric film over the base, its two interfaces' Fresnel terms and the phase difference
// between them, summed in closed form over the first two orders against Gaussian fits of the XYZ colour-matching
// functions' Fourier transform. The form KHR_materials_iridescence specifies.

fn extrasIorToF0(xT: f32, xI: f32) -> f32 {
    let xR = (xT - xI) / (xT + xI);
    return xR * xR;
}

fn extrasIorToF0v(xT: vec3<f32>, xI: f32) -> vec3<f32> {
    let xR = (xT - vec3<f32>(xI)) / (xT + vec3<f32>(xI));
    return xR * xR;
}

fn extrasF0ToIor(xF0: vec3<f32>) -> vec3<f32> {
    let xS = sqrt(clamp(xF0, vec3<f32>(0.0), vec3<f32>(0.9999)));
    return (vec3<f32>(1.0) + xS) / (vec3<f32>(1.0) - xS);
}

fn extrasSchlick(xF0: f32, xCos: f32) -> f32 {
    return xF0 + (1.0 - xF0) * pow(1.0 - clamp(xCos, 0.0, 1.0), 5.0);
}

/** The XYZ sensitivity at an optical path difference (nm) and phase shift, as linear Rec.709 RGB. */
fn extrasFilmSensitivity(xOpd: f32, xShift: vec3<f32>) -> vec3<f32> {
    let xPhase = 2.0 * PI * xOpd * 1.0e-9;
    let xVal = vec3<f32>(5.4856e-13, 4.4201e-13, 5.2481e-13);
    let xPos = vec3<f32>(1.6810e+06, 1.7953e+06, 2.2084e+06);
    let xVar = vec3<f32>(4.3278e+09, 9.3046e+09, 6.6121e+09);
    var xXyz = xVal * sqrt(2.0 * PI * xVar) * cos(xPos * xPhase + xShift) * exp(-(xPhase * xPhase) * xVar);
    xXyz.x += 9.7470e-14 * sqrt(2.0 * PI * 4.5282e+09) * cos(2.2399e+06 * xPhase + xShift.x)
            * exp(-4.5282e+09 * xPhase * xPhase);
    xXyz = xXyz / 1.0685e-7;
    // XYZ -> linear Rec.709, column by column.
    let xToRgb = mat3x3<f32>(vec3<f32>(3.2404542, -0.9692660, 0.0556434),
                             vec3<f32>(-1.5371385, 1.8760108, -0.2040259),
                             vec3<f32>(-0.4985314, 0.0415560, 1.0572252));
    return xToRgb * xXyz;
}

/**
 * The reflectance of a film of index `xFilmIor` and thickness `xThickness` (nm) over a base whose normal-incidence
 * reflectance is `xBaseF0`, seen at `xCos1` from a medium of index `xOutside`. Replaces the Fresnel term.
 */
fn extrasIridescence(xOutside: f32, xFilmIor: f32, xCos1: f32, xThickness: f32, xBaseF0: vec3<f32>) -> vec3<f32> {
    // No film at zero thickness: the film's index fades to the outside medium's.
    let xIor = mix(xOutside, xFilmIor, smoothstep(0.0, 1.0, xThickness));
    let xSin2Sq = (xOutside / xIor) * (xOutside / xIor) * (1.0 - xCos1 * xCos1);
    let xCos2Sq = 1.0 - xSin2Sq;
    // Total internal reflection.
    if (xCos2Sq < 0.0) { return vec3<f32>(1.0); }
    let xCos2 = sqrt(xCos2Sq);

    // The outer interface.
    let xR12 = extrasSchlick(extrasIorToF0(xIor, xOutside), xCos1);
    let xT121 = 1.0 - xR12;
    let xPhi12 = select(0.0, PI, xIor < xOutside);
    let xPhi21 = PI - xPhi12;

    // The inner one, against the base.
    let xBaseIor = extrasF0ToIor(xBaseF0);
    let xR1 = extrasIorToF0v(xBaseIor, xIor);
    let xR23 = xR1 + (vec3<f32>(1.0) - xR1) * pow(1.0 - xCos2, 5.0);
    let xPhi23 = select(vec3<f32>(0.0), vec3<f32>(PI), xBaseIor < vec3<f32>(xIor));

    let xOpd = 2.0 * xIor * xThickness * xCos2;
    let xPhi = vec3<f32>(xPhi21) + xPhi23;

    let xR123 = clamp(xR12 * xR23, vec3<f32>(1e-5), vec3<f32>(0.9999));
    let xRoot = sqrt(xR123);
    let xRs = (xT121 * xT121) * xR23 / (vec3<f32>(1.0) - xR123);

    var xI = vec3<f32>(xR12) + xRs;
    var xCm = xRs - vec3<f32>(xT121);
    xCm = xCm * xRoot;
    xI = xI + xCm * (2.0 * extrasFilmSensitivity(xOpd, xPhi));
    xCm = xCm * xRoot;
    xI = xI + xCm * (2.0 * extrasFilmSensitivity(2.0 * xOpd, 2.0 * xPhi));
    return max(xI, vec3<f32>(0.0));
}

/** The film's colour at normal-ish incidence `xCos`, normalised to unit luminance: a TINT for the classic models. */
fn extrasIridescenceTint(xLit: ExtrasLit, xCos: f32) -> vec3<f32> {
    let xFilm = extrasIridescence(1.0, xLit.iridIor, xCos, xLit.iridThickness, vec3<f32>(0.04));
    let xLum = dot(xFilm, vec3<f32>(0.2126, 0.7152, 0.0722));
    return mix(vec3<f32>(1.0), xFilm / max(xLum, 1e-4), xLit.iridStrength);
}

// --- Anisotropic GGX (Burley 2012; Heitz 2014's correlated visibility) ---------------------------------

fn extrasDAniso(xNoH: f32, xToH: f32, xBoH: f32, xAt: f32, xAb: f32) -> f32 {
    let xA2 = xAt * xAb;
    let xV = vec3<f32>(xAb * xToH, xAt * xBoH, xA2 * xNoH);
    let xW2 = xA2 / max(dot(xV, xV), 1e-12);
    return xA2 * xW2 * xW2 * (1.0 / PI);
}

fn extrasVAniso(xAt: f32, xAb: f32, xToV: f32, xBoV: f32, xToL: f32, xBoL: f32, xNoV: f32, xNoL: f32) -> f32 {
    let xLv = xNoL * length(vec3<f32>(xAt * xToV, xAb * xBoV, xNoV));
    let xLl = xNoV * length(vec3<f32>(xAt * xToL, xAb * xBoL, xNoL));
    return 0.5 / max(xLv + xLl, 1e-5);
}

// --- The physically based model (PBR) -------------------------------------------------------------------

/**
 * `shadeSurface` (chunks/pbrLighting.wgsl) with the lighting extras: one light's diffuse and specular on the same
 * representative directions, Subsurface's wrap and back-light, Iridescence's film in the Fresnel term, Anisotropy's
 * stretched lobe, and a clear coat on top of it all. `xRadiance` carries the light's visibility but no cosine.
 */
fn extrasShade(xN: vec3<f32>, xV: vec3<f32>, xAlbedo: vec3<f32>, xMetallic: f32, xRoughness: f32,
               xLd: vec3<f32>, xLs: vec3<f32>, xSpecScale: f32, xRadiance: vec3<f32>, xLit: ExtrasLit) -> vec3<f32> {
    let xNoV = max(dot(xN, xV), 1e-4);
    let xPerceptual = max(xRoughness, MIN_PERCEPTUAL_ROUGHNESS);
    let xAlpha = xPerceptual * xPerceptual;
    let xF0 = mix(vec3<f32>(0.04), xAlbedo, xMetallic);

    // Specular, on the representative direction.
    let xH = normalize(xV + xLs);
    let xNoL = clamp(dot(xN, xLs), 0.0, 1.0);
    let xNoH = clamp(dot(xN, xH), 0.0, 1.0);
    let xLoH = clamp(dot(xLs, xH), 0.0, 1.0);
    var xF = fresnelSchlick(xLoH, xF0);
    if (extrasLitOn(xLit, 8)) {
        xF = mix(xF, extrasIridescence(1.0, xLit.iridIor, xLoH, xLit.iridThickness, xF0), xLit.iridStrength);
    }
    var xLobe: f32;
    if (extrasLitOn(xLit, 4)) {
        let xAt = max(xAlpha * (1.0 + xLit.anisoStrength), 0.002);
        let xAb = max(xAlpha * (1.0 - xLit.anisoStrength), 0.002);
        xLobe = extrasDAniso(xNoH, dot(xLit.anisoT, xH), dot(xLit.anisoB, xH), xAt, xAb)
              * extrasVAniso(xAt, xAb, dot(xLit.anisoT, xV), dot(xLit.anisoB, xV),
                             dot(xLit.anisoT, xLs), dot(xLit.anisoB, xLs), xNoV, xNoL);
    } else {
        xLobe = D_GGX(xNoH, xAlpha) * V_SmithGGXCorrelated(xNoV, xNoL, xAlpha);
    }
    let xSpec = xF * (xLobe * xNoL * xSpecScale) * energyCompensation(xF0, xNoV, xPerceptual);

    // Diffuse, on the direction to the source's centre.
    let xNoLraw = dot(xN, xLd);
    let xNoLd = clamp(xNoLraw, 0.0, 1.0);
    let xLoHd = clamp(dot(xLd, normalize(xV + xLd)), 0.0, 1.0);
    let xDiffuseColor = xAlbedo * (1.0 - xMetallic);
    var xDiffuse = xDiffuseColor * (Fd_Burley(xNoV, xNoLd, xLoHd, xPerceptual) * xNoLd);
    if (extrasLitOn(xLit, 1)) {
        // Wrapped per channel (Green, "Real-Time Approximations to Subsurface Scattering", GPU Gems 16): the
        // scatter colour's strong channels reach furthest past the shadow line, so skin's terminator goes red.
        // Divided by (1 + w)^2 so a wider wrap spreads the same light rather than adding more.
        let xW = xLit.sssRadius * xLit.sssColor;
        let xOne = vec3<f32>(1.0);
        let xWrap = clamp((vec3<f32>(xNoLraw) + xW) / ((xOne + xW) * (xOne + xW)), vec3<f32>(0.0), xOne);
        xDiffuse = xDiffuseColor * xWrap * (1.0 / PI);
        // Light from behind, through the material (Barre-Brisebois & Bouchard, "Approximating Translucency for
        // a Fast, Cheap and Convincing Subsurface-Scattering Look", GDC 2011): brightest looking at the light
        // through a thin part, with the normal bending where it comes out.
        let xBack = normalize(xLd + xN * xLit.sssDistortion);
        let xThrough = pow(clamp(dot(xV, -xBack), 0.0, 1.0), xLit.sssPower)
                     * xLit.sssTransmission * (1.0 - xLit.sssThickness);
        xDiffuse = xDiffuse + xAlbedo * xLit.sssColor * (xThrough * (1.0 / PI));
    }

    var xOut = (xDiffuse + xSpec) * xRadiance;
    if (extrasLitOn(xLit, 2) && xLit.coatAmount > 0.0) {
        // A clear dielectric layer (F0 0.04) with its own roughness and normal, and Kelemen's visibility: what
        // it reflects comes off the top, and what it lets through reaches the base through its tint.
        let xCN = xLit.coatNormal;
        let xCH = normalize(xV + xLs);
        let xCNoL = clamp(dot(xCN, xLs), 0.0, 1.0);
        let xCNoH = clamp(dot(xCN, xCH), 0.0, 1.0);
        let xCLoH = clamp(dot(xLs, xCH), 0.0, 1.0);
        let xCa = max(xLit.coatRoughness, MIN_PERCEPTUAL_ROUGHNESS);
        let xFc = extrasSchlick(0.04, xCLoH) * xLit.coatAmount;
        let xCoat = D_GGX(xCNoH, xCa * xCa) * (0.25 / max(xCLoH * xCLoH, 1e-4)) * xFc * xCNoL * xSpecScale;
        xOut = xOut * (1.0 - xFc) * mix(vec3<f32>(1.0), xLit.coatTint, xLit.coatAmount) + xRadiance * xCoat;
    }
    return xOut;
}

/** `evaluateDirectionalLight` with the lighting extras. */
fn extrasDirectionalLight(xLight: DirectionalLight, xN: vec3<f32>, xV: vec3<f32>, xAlbedo: vec3<f32>,
                          xMetallic: f32, xRoughness: f32, xVisibility: f32, xLit: ExtrasLit) -> vec3<f32> {
    if (dot(xLight.direction, xLight.direction) <= 1e-6) { return vec3<f32>(0.0); }
    let xL = normalize(-xLight.direction);
    let xRadiance = xLight.color * (xLight.intensity * xVisibility);
    let xPerceptual = max(xRoughness, MIN_PERCEPTUAL_ROUGHNESS);
    let xSun = discLightSample(xL, xLight.angularRadius, reflect(-xV, xN), xPerceptual * xPerceptual);
    return extrasShade(xN, xV, xAlbedo, xMetallic, xRoughness, xL, xSun.direction, xSun.normalization, xRadiance, xLit);
}

/** `evaluateSpotLight` with the lighting extras (a point light is a spot with an open cone). */
fn extrasSpotLight(xLight: SpotLight, xP: vec3<f32>, xN: vec3<f32>, xV: vec3<f32>, xAlbedo: vec3<f32>,
                   xMetallic: f32, xRoughness: f32, xVisibility: f32, xLit: ExtrasLit) -> vec3<f32> {
    let xToLight = xLight.position - xP;
    let xD2 = max(dot(xToLight, xToLight), xLight.sourceRadius * xLight.sourceRadius);
    let xAtten = distanceAttenuation(xD2, xLight.invRangeSquared);
    if (xAtten <= 0.0) { return vec3<f32>(0.0); }
    let xDist = sqrt(xD2);
    let xL = xToLight / max(xDist, 1e-6);
    let xCone = spotAttenuation(dot(xL, normalize(-xLight.direction)), xLight.coneScale, xLight.coneOffset);
    let xRadiance = xLight.color * (xLight.intensity * xAtten * xCone * xVisibility);
    let xPerceptual = max(xRoughness, MIN_PERCEPTUAL_ROUGHNESS);
    let xSphere = sphereLightSample(xToLight, xDist, xLight.sourceRadius, reflect(-xV, xN), xPerceptual * xPerceptual);
    return extrasShade(xN, xV, xAlbedo, xMetallic, xRoughness, xL, xSphere.direction, xSphere.normalization,
                       xRadiance, xLit);
}

/** Whether a light behind the surface still reaches it: Subsurface with any transmission (its shadow looks the other way). */
fn extrasBackLit(xLit: ExtrasLit) -> bool {
    return extrasLitOn(xLit, 1) && xLit.sssTransmission > 0.0 && xLit.sssThickness < 1.0;
}

/**
 * The environment's reflection direction for Anisotropy: the normal bent toward the stretch, so a brushed
 * surface reflects a streak rather than a mirror image (Filament's bent-normal approximation).
 */
fn extrasAnisoReflectionNormal(xN: vec3<f32>, xV: vec3<f32>, xRoughness: f32, xLit: ExtrasLit) -> vec3<f32> {
    if (!extrasLitOn(xLit, 4)) { return xN; }
    let xDir = select(xLit.anisoT, xLit.anisoB, xLit.anisoStrength >= 0.0);
    let xAcross = cross(xDir, xV);
    let xBentN = cross(xAcross, xDir);
    let xBend = abs(xLit.anisoStrength) * clamp(5.0 * xRoughness, 0.0, 1.0);
    let xOut = normalize(mix(xN, xBentN, xBend));
    return select(xN, xOut, dot(xOut, xOut) > 0.5);
}

// --- The classic models (Blinn-Phong and Cel) ----------------------------------------------------------

/** One light's lighting-extras terms for a classic model, as weights its own colours multiply. */
struct ExtrasClassic {
    /** Per channel, what replaces the model's N.L (Subsurface's wrap; otherwise N.L itself). */
    diffuse: vec3<f32>,
    /** The highlight's strength (Anisotropy's strand highlight, or the model's own Blinn lobe). */
    specular: f32,
    /** Light through the material, to multiply by the diffuse colour (Subsurface). */
    through: vec3<f32>,
    /** The clear coat's highlight, white (Clearcoat). */
    coat: f32,
};

/**
 * The lighting extras for Blinn-Phong and Cel: `xNoLraw` is the unclamped N.L, `xShininess` the model's
 * exponent. A Cel material bands `diffuse` and thresholds `specular` and `coat` itself.
 */
fn extrasClassicLight(xN: vec3<f32>, xV: vec3<f32>, xL: vec3<f32>, xShininess: f32, xLit: ExtrasLit) -> ExtrasClassic {
    var xOut: ExtrasClassic;
    let xNoLraw = dot(xN, xL);
    xOut.diffuse = vec3<f32>(clamp(xNoLraw, 0.0, 1.0));
    let xH = normalize(xL + xV);
    xOut.specular = pow(clamp(dot(xN, xH), 0.0, 1.0), xShininess);
    xOut.through = vec3<f32>(0.0);
    xOut.coat = 0.0;
    if (extrasLitOn(xLit, 1)) {
        let xW = xLit.sssRadius * xLit.sssColor;
        let xOne = vec3<f32>(1.0);
        // Not energy-normalised as the PBR wrap is: in these models it is a look, a shadow line pushed round
        // the form (and Cel bands it, where the normalised wrap's dimmer values would all fall in the dark band).
        xOut.diffuse = clamp((vec3<f32>(xNoLraw) + xW) / (xOne + xW), vec3<f32>(0.0), xOne);
        let xBack = normalize(xL + xN * xLit.sssDistortion);
        xOut.through = xLit.sssColor * (pow(clamp(dot(xV, -xBack), 0.0, 1.0), xLit.sssPower)
                                        * xLit.sssTransmission * (1.0 - xLit.sssThickness));
    }
    if (extrasLitOn(xLit, 4)) {
        // Kajiya-Kay: a highlight round the strands, which run along the stretch direction.
        let xT = select(xLit.anisoB, xLit.anisoT, xLit.anisoStrength >= 0.0);
        let xToH = dot(xT, xH);
        let xStrand = pow(sqrt(max(1.0 - xToH * xToH, 0.0)), xShininess);
        xOut.specular = mix(xOut.specular, xStrand, abs(xLit.anisoStrength));
    }
    if (extrasLitOn(xLit, 2)) {
        let xCH = normalize(xL + xV);
        let xCa = max(xLit.coatRoughness, 0.02);
        let xCoatShininess = clamp(2.0 / (xCa * xCa * xCa * xCa) - 2.0, 1.0, 4096.0);
        let xFc = extrasSchlick(0.04, clamp(dot(xLit.coatNormal, xV), 0.0, 1.0)) * xLit.coatAmount;
        xOut.coat = pow(clamp(dot(xLit.coatNormal, xCH), 0.0, 1.0), xCoatShininess) * xFc * 4.0
                  * select(0.0, 1.0, xNoLraw > 0.0);
    }
    return xOut;
}
