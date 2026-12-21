#include "./alphaCutout.wgsl"
#include "./shIrradiance.wgsl"
#include "./transparentFog.wgsl"
// Translucent Shadow: the colour the sun and spot lights take on through see-through casters.
#include "./shadowTint.wgsl"
#if CLEO_FOLIAGE
#include "./foliageSurface.wgsl"
#endif
#if CLEO_EXTRAS
#include "./materialExtras.wgsl"
#include "./materialExtrasLighting.wgsl"
#include "./materialExtrasTransparency.wgsl"
#endif

/**
 * A scale on the highlight's shininess, 1 unless an extra changes it (Wetness tightens the highlight; see
 * chunks/materialExtras.wgsl). A private global rather than a parameter, so the light functions keep their
 * signatures in every variant.
 */
var<private> cleoShininessScale: f32 = 1.0;

#if CLEO_EXTRAS
/** This fragment's lighting extras (chunks/materialExtrasLit.wgsl), set in fs_main before any light is shaded. */
var<private> cleoExtrasLit: ExtrasLit;
#endif

/**
 * The normal a light's shadow is looked up with: turned toward a light BEHIND the surface when the Subsurface
 * extra lets light through, so the transmission is not shadowed by the surface itself.
 */
fn cleoShadowNormal(xNormal: vec3<f32>, xToLight: vec3<f32>) -> vec3<f32> {
#if CLEO_EXTRAS
    if (extrasBackLit(cleoExtrasLit) && dot(xNormal, xToLight) < 0.0) { return -xNormal; }
#endif
    return xNormal;
}

#if CLEO_EXTRAS
/**
 * One light's lighting extras, the toon way (chunks/materialExtrasLighting.wgsl `extrasClassicLight`): the
 * wrapped light banded per channel, so the Subsurface colour fills the band next to the shadow line; the strand
 * highlight and the clear coat's second highlight cut hard like the model's own; the back-light banded too.
 * `xVisibility` is folded in before the quantizer, as the plain path does.
 */
fn celExtrasLight(xNormal: vec3<f32>, xView: vec3<f32>, xL: vec3<f32>, xVisibility: f32,
                  xDiffuse: vec3<f32>, xSpecular: vec3<f32>) -> vec3<f32> {
    let xc = extrasClassicLight(xNormal, xView, xL, max(u_material.shininess * cleoShininessScale, 1.0), cleoExtrasLit);
    let xd = xc.diffuse * xVisibility;
    let xBands = vec3<f32>(celRamp(xd.x).x, celRamp(xd.y).y, celRamp(xd.z).z);
    let xW = celEdgeWidth();
    // The back-light as one flat band of the scatter colour where it shows at all: banded like the diffuse, its
    // small values would all fall in the darkest band and vanish.
    let xThroughBands = smoothstep(vec3<f32>(0.03 - xW), vec3<f32>(0.03 + xW), xc.through * xVisibility)
                      * cleoExtrasLit.sssColor * cleoExtrasLit.sssTransmission;
    let xSpec = smoothstep(u_material.specularThreshold - xW, u_material.specularThreshold + xW, xc.specular) * xVisibility;
    let xCoat = smoothstep(0.5 - xW, 0.5 + xW, xc.coat) * xVisibility;
    return (xBands + xThroughBands) * xDiffuse + xSpec * xSpecular + vec3<f32>(xCoat);
}
#endif
// Forward Cel (toon) shading, shared by the plain and skinned programs.
//
// Uses the light STRUCTS from chunks/pbrLighting.wgsl (the same lights feed every material model) but
// none of its BRDF. This is not a physical response at all: the Lambert term is QUANTIZED into flat
// bands, the specular lobe is THRESHOLDED into a hard shape, and a rim term is added that no light in
// the scene contributes to. The point is a stylized look, not an accurate one.
//
// Uses VertexOutput and tbnOf() without including chunks/modelVarying.wgsl: whichever vertex chunk the
// program included already brought them in, and a second definition is a compile error.
//
// Deliberately declares NO `u_envMap`. Cel has no reflection to author, and leaving the cube out means
// `_materialTextureFields` returns five plain names, `_materialBindGroup` never has to fill the `null`
// entry the env cube occupies for Blinn-Phong and PBR, and the per-draw env gate in the renderer does
// not need a cel arm.

@group(0) @binding(0) var u_material_baseTexture_texture: texture_2d<f32>;
@group(0) @binding(1) var u_material_baseTexture_sampler: sampler;
// SECOND on purpose. Group 0 is filled in reflection source order, and the renderer's legacy
// `_textureSlot` table puts `rampMap` on texture unit 1 — the unit Blinn-Phong and PBR spend on their
// packed ORM / specular-reflectivity map, which a cel material can never carry (systems/texturePacker.ts
// switches on the material type and has no cel case, so it packs nothing). Declaring the ramp second
// makes the RHI's reflected order and the legacy unit agree.
@group(0) @binding(2) var u_material_rampMap_texture: texture_2d<f32>;
@group(0) @binding(3) var u_material_rampMap_sampler: sampler;
@group(0) @binding(4) var u_material_emissiveMap_texture: texture_2d<f32>;
@group(0) @binding(5) var u_material_emissiveMap_sampler: sampler;
@group(0) @binding(6) var u_material_normalMap_texture: texture_2d<f32>;
@group(0) @binding(7) var u_material_normalMap_sampler: sampler;
@group(0) @binding(8) var u_material_maskMap_texture: texture_2d<f32>;
@group(0) @binding(9) var u_material_maskMap_sampler: sampler;
// The fog a transparent draw is seen through (chunks/transparentFog.wgsl, render/transparentFog.ts): the frame's.
// Right after the maps: celInstanced's shelter map is at 12 and 13.
@group(0) @binding(10) var u_fogVolume_texture: texture_2d<f32>;
@group(0) @binding(11) var u_fogVolume_sampler: sampler;
// What a refracting transparent draw sees through itself (chunks/materialExtrasTransparency.wgsl): the scene's
// colour snapshot (render/transparentPlan.ts) and the opaque depth copy. The frame's, not material maps.
@group(0) @binding(14) var u_sceneColor_texture: texture_2d<f32>;
@group(0) @binding(15) var u_sceneColor_sampler: sampler;
@group(0) @binding(16) var u_sceneDepth_texture: texture_depth_2d;
@group(0) @binding(17) var u_sceneDepth_sampler: sampler;

struct CelMaterial {
    diffuse: vec3<f32>,
    ambient: vec3<f32>,
    /** Tint of the hard highlight. Not a reflectance — nothing here is energy-conserving. */
    specular: vec3<f32>,
    emissive: vec3<f32>,
    rimColor: vec3<f32>,
    /** HDR headroom for the emissive colour, default 1. See chunks/pbrGBuffer.wgsl for why. */
    emissiveIntensity: f32,
    /** Width of the Blinn lobe that `specularThreshold` then cuts. */
    shininess: f32,
    opacity: f32,
    /** Cutout threshold for the mask; 0 disables it. See chunks/basicGBuffer.wgsl. */
    alphaCutoff: f32,
    /**
     * Edge width, as a FRACTION OF ONE BAND rather than an absolute — so the same number means the same
     * thing at three bands and at eight. Shared by the band edges, the specular cut and the rim cut, so
     * one control softens the whole material consistently.
     */
    bandSoftness: f32,
    /** The lobe value the hard highlight cuts at. Higher is a smaller highlight. */
    specularThreshold: f32,
    /** Fresnel exponent. Higher is a tighter rim. */
    rimPower: f32,
    rimStrength: f32,
    // Every flag is an i32: WGSL forbids bool in a uniform buffer. Call sites still pass booleans.
    /** Step count for the quantizer. Ignored entirely when hasRampMap != 0. */
    bands: i32,
    hasBaseTexture: i32,
    hasRampMap: i32,
    hasEmissiveMap: i32,
    hasNormalMap: i32,
    hasMaskMap: i32,
    /**
     * Texture mapping — chunks/uvProjection.wgsl. Tiling u/v and offset u/v (every mode); projection
     * 0 mesh uv / 1 box / 2 triplanar; space 0 object / 1 world; metres per repeat; triplanar sharpness;
     * anti-tiling strength (0 off .. 1, projections only).
     */
    uvTransform: vec4<f32>,
    uvProjection: i32,
    uvSpace: i32,
    uvWorldSize: f32,
    uvBlend: f32,
    uvAntiTiling: f32,
    /**
     * Which textures join a TRANSPARENT surface's coverage: 1 the base texture's alpha, 2 the mask's red as an
     * opacity map (graphics/materialCoverage.ts). Written by MaterialBinder (not Material.Cel), 0 on every opaque
     * draw, whose alpha is the bloom mask.
     */
    coverageMaps: i32,
#include "./foliageSurfaceMembers.wgsl"
#include "./materialExtrasMembers.wgsl"
};
@group(1) @binding(1) var<uniform> u_material: CelMaterial;

/** This material's mapping settings, for chunks/uvProjection.wgsl. */
fn materialUv() -> UvParams {
    return UvParams(u_material.uvTransform, u_material.uvProjection, u_material.uvSpace,
                    u_material.uvWorldSize, u_material.uvBlend, u_material.uvAntiTiling);
}

struct CelLighting {
    u_view: mat4x4<f32>,        // only to get the view-space depth that selects a cascade
    u_dirLight: DirectionalLight,
    u_skyLight: SkyLight,
    /**
     * The light probes' irradiance at THIS draw (LightingPasses.probeLightingAt at the object's centre):
     * radiance-form SH like `u_skyLight`'s, already x intensity x pre-exposure.
     */
    u_probeSH: array<vec4<f32>, 9>,
    u_viewPos: vec3<f32>,
    /** Scene-wide indirect fill, in internal radiance units. Replaces the per-light ambient. */
    u_sceneAmbient: vec3<f32>,
    /** The frame's pre-exposure: the lights arrive multiplied by it; the rim and emissive do not. */
    u_preExposure: f32,
    /** How much of the scene ambient and sky light the probes replace at this draw: 0 none, 1 all. */
    u_probeShare: f32,
};
@group(1) @binding(3) var<uniform> u_lighting: CelLighting;

/**
 * Half-width of every soft edge in this material, from the one `bandSoftness` control.
 *
 * Clamped to 0..1 before halving, so a hand-edited asset carrying a negative or oversized value cannot
 * hand `smoothstep` an inverted pair (edge0 > edge1), which is not defined to do anything sensible.
 * Floored at 1e-4 because edge0 == edge1 is indeterminate, and 0 is where the inspector's slider stops.
 */
fn celEdgeWidth() -> f32 {
    return max(clamp(u_material.bandSoftness, 0.0, 1.0) * 0.5, 1e-4);
}

/**
 * Quantize 0..1 into `bands` steps with a softened edge.
 *
 * DERIVATIVE-FREE ON PURPOSE, and this is a hard constraint rather than a preference. The obvious
 * antialiasing here is `fwidth`, and it cannot be used: this runs inside the clustered punctual-light
 * loop, whose trip count varies per pixel, and an implicit derivative in non-uniform control flow is a
 * WGSL uniformity error. naga rejects the whole module, so it fails the BUILD, not the frame.
 * `bandSoftness` is an analytic width instead.
 *
 * The steps SPAN 0..1 — with three bands they are 0, 0.5 and 1, not 0, 1/3 and 2/3. Dividing by the band
 * count is the obvious way to write this and it is wrong: the top band would land at (n-1)/n, so a
 * surface facing the light dead-on would return 0.667 of its own diffuse colour and every cel material
 * would read as darker than the same albedo under any other shading model, for a reason nothing in the
 * inspector explains. Dividing by the gaps BETWEEN the bands puts the last one at exactly 1.
 *
 * `min(floor(x), n - 1)` is what makes t = 1.0 land in the last band instead of in a band past the end:
 * `floor(1.0 * n)` is n, not n - 1.
 *
 * One band is the degenerate case and returns 1: a single step has no variation to show, so the surface
 * should read as lit rather than as black.
 *
 * The soft edge is capped at half a band, so raising softness can never merge two bands into one, and
 * floored at 1e-4, because smoothstep with edge0 == edge1 is indeterminate. It runs at the TOP of each
 * band, blending into the next; on the last band there is no next, and the clamp absorbs it.
 */
fn celQuantize(t: f32) -> f32 {
    let n = f32(max(u_material.bands, 1));
    if (n <= 1.0) { return 1.0; }
    let x = clamp(t, 0.0, 1.0) * n;
    let index = min(floor(x), n - 1.0);
    let frac = x - floor(x);
    let w = celEdgeWidth();
    return clamp((index + smoothstep(1.0 - w, 1.0, frac)) / (n - 1.0), 0.0, 1.0);
}

/**
 * The band curve as a COLOUR — the ramp texture when one is assigned, the numeric bands otherwise. A
 * ramp lets the light response be authored as a gradient, including a hue shift into shadow that no
 * number of bands can express.
 *
 * `textureSampleLevel`, never `textureSample`, for the same reason celQuantize takes no derivatives: an
 * implicit LOD needs derivatives, and this is called from non-uniform control flow. A ramp is a 1-D
 * gradient with no useful mip chain, so an explicit level 0 costs nothing.
 *
 * Sampled at v = 0.5 so a one-pixel strip and a square gradient both work, and mapped onto TEXEL
 * CENTRES rather than onto 0..1 directly. That inset is what makes the lookup independent of the
 * texture's wrap mode: at u = 1 a repeat-wrapped ramp blends into its own first texel, so the brightest
 * band picks up a fringe of the darkest one — and Studio's texture uploader assigns
 * `wrapping: 'repeat'`, so an author cannot be relied on to have avoided it. Half a texel in from each
 * end also means the two end bands are sampled as authored rather than half-blended with nothing.
 *
 * `textureDimensions` takes no derivatives, so it is legal in the non-uniform control flow this runs in.
 */
fn celRamp(t: f32) -> vec3<f32> {
    let x = clamp(t, 0.0, 1.0);
    if (u_material.hasRampMap != 0) {
        let w = f32(textureDimensions(u_material_rampMap_texture, 0).x);
        let u = (x * (w - 1.0) + 0.5) / w;
        return toLinear(textureSampleLevel(u_material_rampMap_texture, u_material_rampMap_sampler,
                                           vec2<f32>(u, 0.5), 0.0).rgb);
    }
    return vec3<f32>(celQuantize(x));
}

/** A hard-edged highlight: the Blinn lobe THRESHOLDED rather than used as a magnitude. */
fn celSpecular(NoH: f32) -> f32 {
    let lobe = pow(max(NoH, 0.0), max(u_material.shininess * cleoShininessScale, 1.0));
    let w = celEdgeWidth();
    return smoothstep(u_material.specularThreshold - w, u_material.specularThreshold + w, lobe);
}

// Per-light functions return direct diffuse + specular only. Ambient is applied once in the entry point
// (a single term), not accumulated per light — otherwise ambient scales with the light count.
//
// THE SHADOW IS FOLDED INTO N·L BEFORE THE QUANTIZER, not banded beside it. A separately banded shadow
// multiplied by a banded diffuse lays a second staircase across the first, and the two never line up:
// you get four muddy values through the terminator instead of one hard edge. Folding puts the shadow
// edge ON a band boundary by construction, which is the whole visual point.

fn computeDirectionalLight(fragPos: vec3<f32>, normal: vec3<f32>, viewDir: vec3<f32>,
                           light: DirectionalLight,
                           materialDiffuse: vec3<f32>, materialSpecular: vec3<f32>) -> vec3<f32> {
    if (dot(light.direction, light.direction) <= 1e-6) { return vec3<f32>(0.0); }
    let viewDepth = -(u_lighting.u_view * vec4<f32>(fragPos, 1.0)).z;
    let shadowN = cleoShadowNormal(normal, -light.direction);
    // Coloured by the see-through casters it came through (chunks/shadowTint.wgsl); 1 with none.
    let radiance = light.color * light.intensity * cleoSunTint(fragPos, shadowN, viewDepth);

    let visibility = 1.0 - directionalShadow(fragPos, shadowN, viewDepth);
#if CLEO_EXTRAS
    if ((cleoExtrasLit.mask & 15) != 0) {
        return radiance * celExtrasLight(normal, viewDir, -light.direction, visibility, materialDiffuse, materialSpecular);
    }
#endif

    let lambert = max(dot(normal, -light.direction), 0.0) * visibility;
    let halfwayDir = normalize(-light.direction + viewDir);
    let spec = celSpecular(dot(normal, halfwayDir)) * visibility;

    return radiance * (celRamp(lambert) * materialDiffuse + spec * materialSpecular);
}

/**
 * One clustered punctual light. Both types come through here.
 *
 * The point-light twin this used to sit beside is gone. A point light is uploaded as a spot whose
 * cone covers everything (`coneScale = 0`, `coneOffset = 1`), and `spotAttenuation` then returns
 * exactly 1.0 — so the two functions computed the same number for it, one of them via a multiply by
 * one. See chunks/clusteredLights.wgsl.
 *
 * `attenuation` and `cone` stay OUTSIDE the quantizer, unlike the shadow. Banding a point light's
 * inverse-square falloff paints concentric rings across a flat floor, which reads as an artifact rather
 * than as style — the bands should follow the SHAPE of the surface, not its distance from a lamp.
 */
fn computePunctualLight(fragPos: vec3<f32>, normal: vec3<f32>, viewDir: vec3<f32>,
                        light: SpotLight, visibility: f32,
                        materialDiffuse: vec3<f32>, materialSpecular: vec3<f32>) -> vec3<f32> {
    let toLight = light.position - fragPos;
    let d2 = dot(toLight, toLight);
    let attenuation = distanceAttenuation(d2, light.invRangeSquared);
    if (attenuation <= 0.0) { return vec3<f32>(0.0); }

    let lightDir = normalize(toLight);
    let cone = spotAttenuation(dot(lightDir, normalize(-light.direction)), light.coneScale, light.coneOffset);

    let lambert = max(dot(normal, lightDir), 0.0) * visibility;
    let halfwayDir = normalize(lightDir + viewDir);
    let spec = celSpecular(dot(normal, halfwayDir)) * visibility;

    let radiance = light.color * (light.intensity * attenuation * cone);
#if CLEO_EXTRAS
    if ((cleoExtrasLit.mask & 15) != 0) {
        return radiance * celExtrasLight(normal, viewDir, lightDir, visibility, materialDiffuse, materialSpecular);
    }
#endif
    return radiance * (celRamp(lambert) * materialDiffuse + spec * materialSpecular);
}

@fragment
fn fs_main(in: VertexOutput, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    // The shadow library reads the fragment coordinate through a module-scope global, because only an
    // entry point receives @builtin(position). Publish it before calling in.
    cleoFragCoord = in.position.xy;
    // A despawn dissolve (and, on instanced draws, the foliage LOD crossfade): see chunks/modelVarying.
    if (!lodFadeKeeps(in.lodFade, in.position.xy)) { discard; }
    // The camera see-through hole (chunks/cameraHole.wgsl): off unless this draw opted in.
    if (!cameraHoleKeeps(in.camHole, in.camHoleParams, in.position.xy)) { discard; }

    let fragPos = in.fragPos;
    let tbn = tbnOf(in);
    // The material's mapping, with its gradients, in uniform control flow (chunks/uvProjection.wgsl).
    let su = surfaceUvOf(in, materialUv());

    // `alphaCutoff`, the per-material threshold shared with Basic, Blinn-Phong and PBR. Material.Cel
    // defaults it to 0.5 whenever a mask is present and to 0 when there is none, and `parse` applies the
    // same rule, so a cutout behaves identically across every shading model.
    // One mask fetch for both of its uses: a cutout, or a transparent surface's opacity map (coverageMaps bit 2), which
    // does not cut. One fetch, not two: a second inlined sampleSurface is compile time under WebGL2.
    var maskValue = 1.0;
    let maskIsOpacity = (u_material.coverageMaps & 2) != 0;
    if (u_material.hasMaskMap != 0 && (u_material.alphaCutoff > 0.0 || maskIsOpacity)) {
        maskValue = sampleSurface(u_material_maskMap_texture, u_material_maskMap_sampler, su, su.uv0).r;
        if (!maskIsOpacity && u_material.alphaCutoff > 0.0
            && cutoutAlpha(maskValue, su.dx0, su.dy0, textureDimensions(u_material_maskMap_texture, 0)) < u_material.alphaCutoff) { discard; }
    }
#if CLEO_EXTRAS
    // Dissolve (chunks/materialExtras.wgsl): its discard with the others, before any further work.
    let extrasEdge = extrasDissolve(in.objPos);
#endif

    var normal = tbn[2];
    let viewDir = normalize(u_lighting.u_viewPos - fragPos);

    if (u_material.hasNormalMap != 0) {
        if (su.mode == UV_MESH) {
            var n = sampleSurface(u_material_normalMap_texture, u_material_normalMap_sampler, su, su.uv0).rgb;
            n = normalize(normalMapDeadZone(n * 2.0 - 1.0));
            normal = normalize(tbn * n);
        } else {
            normal = projectedNormal(u_material_normalMap_texture, u_material_normalMap_sampler, su, su.uv0, tbn[2]);
        }
    }
#if CLEO_EXTRAS
    // Back faces first (graphics/materialExtras.ts): the far side of a closed transparent mesh, drawn first,
    // is lit from inside -- its normal turned toward the eye, as PBR's getNormal turns every back face.
    if (extraOn(4096) && !front) { normal = -normal; }
#else
    // Read in every variant, so the entry point's inputs do not depend on it (tests/shaderVariants.test.ts).
    if (u_material.refractIor < -1e30 && !front) { normal = -normal; }
#endif

    // Decode the sRGB base colour once to linear; reuse it for both diffuse and ambient tints.
    var baseTex = vec3<f32>(1.0);
    var baseAlpha = 1.0;
    if (u_material.hasBaseTexture != 0) {
        let baseTexel = sampleSurface(u_material_baseTexture_texture, u_material_baseTexture_sampler, su, su.uv0);
        baseTex = toLinear(baseTexel.rgb);
        baseAlpha = baseTexel.a;
    }
    // How much of a TRANSPARENT surface is there (graphics/materialCoverage.ts): its opacity, times its base
    // texture's alpha and its opacity map where the material says so. `coverageMaps` is 0 on every opaque draw.
    var surfCoverage = u_material.opacity;
    if ((u_material.coverageMaps & 1) != 0) { surfCoverage *= baseAlpha; }
    if (maskIsOpacity) { surfCoverage *= maskValue; }

    var matAmbient = u_material.ambient * baseTex;
    var matDiffuse = u_material.diffuse * baseTex;
    var matSpecular = u_material.specular;
#if CLEO_FOLIAGE
    // A Cel FOLIAGE material (the Foliage extra, graphics/materialExtras.ts), drawn instanced on a landscape
    // (celInstanced.wgsl): the same per-plant variation, weather and gusts as a PBR plant, on both tints.
    var foliageRoughness = 1.0;
    var foliageTranslucency = 0.0;
    foliageShade(&matDiffuse, &foliageRoughness, &foliageTranslucency, normal, fragPos, in.foliage, in.foliageWeather);
    foliageShade(&matAmbient, &foliageRoughness, &foliageTranslucency, normal, fragPos, in.foliage, in.foliageWeather);
#endif
#if CLEO_EXTRAS
    // The SURFACE extras (chunks/materialExtras.wgsl): wet darkens and sharpens, cover settles on top.
    let wet = extrasWetness();
    let wetDark = extrasWetDarkening(wet);
    matDiffuse *= wetDark;
    matAmbient *= wetDark;
    matSpecular = mix(matSpecular, max(matSpecular, vec3<f32>(0.6)), wet);
    cleoShininessScale = mix(1.0, 4.0, wet);
    let cover = extrasCover(normal, fragPos);
    matDiffuse = mix(matDiffuse, u_material.coverColor, cover);
    matAmbient = mix(matAmbient, u_material.coverColor, cover);
    matSpecular = mix(matSpecular, vec3<f32>((1.0 - u_material.coverRoughness) * 0.3), cover);
    // The LIGHTING extras, gathered once for every light; Iridescence tints the highlight by the film.
    cleoExtrasLit = extrasLitOfMaterial(normal, tbn[2], tbn[0], tbn[1], su.uv0, viewDir);
    var extrasIrid = vec3<f32>(1.0);
    if (extrasLitOn(cleoExtrasLit, 8)) {
        extrasIrid = extrasIridescenceTint(cleoExtrasLit, max(dot(normal, viewDir), 0.0));
        matSpecular *= extrasIrid;
    }
    // The TRANSPARENCY extras (chunks/materialExtrasTransparency.wgsl): the share of the surface its own colour
    // covers; a refracting surface's bands scaled by it, so its highlight and rim stay whole.
    let xCoverage = extrasCoverage(surfCoverage, normal, viewDir);
    // Tinted by the diffuse colour as much as Refraction's `refractBaseTint` says (1 glTF-style, 0 a glass of its own colour).
    let xTint = mix(vec3<f32>(1.0), matDiffuse, clamp(u_material.refractBaseTint, 0.0, 1.0));
    if (extrasRefracts()) {
        matDiffuse *= xCoverage;
        matAmbient *= xCoverage;
    }
#endif

    // Single ambient term: the SCENE ambient plus its sky light, against the material's own ambient
    // tint. Zeroed when the scene sets neither. NOT quantized — it has no direction to band along, and
    // it is what keeps the darkest band from being pure black.
    // Where a light probe lights this object, its irradiance takes the probes' share of the fill.
    var fill = (u_lighting.u_sceneAmbient + skyIrradiance(u_lighting.u_skyLight, normal))
             * (1.0 - u_lighting.u_probeShare);
    if (u_lighting.u_probeShare > 0.0) { fill += shEval(u_lighting.u_probeSH, normal) * (1.0 / PI); }
    var result = fill * matAmbient;

    result += computeDirectionalLight(fragPos, normal, viewDir, u_lighting.u_dirLight,
                                      matDiffuse, matSpecular);

    // Every punctual light that reaches THIS fragment. `u_view` is in the block for the cascade
    // depth already, so the cluster lookup costs one transform that was being paid regardless.
    let clusterDepth = -(u_lighting.u_view * vec4<f32>(fragPos, 1.0)).z;
    let cluster = cleoClusterOf(cleoFragCoord, clusterDepth);
    let first = cleoClusterOffset(cluster);
    let count = cleoClusterCount(cluster);
    for (var i = 0; i < count; i++) {
        let cl = cleoLight(cleoClusterLight(first + i));
        if (cleoLightReaches(cl.light, fragPos)) {
            // Its colour through see-through casters, when it has a spot shadow layer (chunks/shadowTint.wgsl).
            let stSpotN = cleoShadowNormal(normal, cl.light.position - fragPos);
            var stLight = cl.light;
            stLight.color *= cleoSpotTint(cl.spotShadowLayer, fragPos, stSpotN, cl.light.position);
            result += computePunctualLight(fragPos, normal, viewDir, stLight,
                                           cleoPunctualVisibility(cl.spotShadowLayer, cl.pointShadowSlot,
                                                                  fragPos, stSpotN, cl.light.position),
                                           matDiffuse, matSpecular);
        }
    }

    // Rim, once, additive, and outside every light. A rim light in this model is an artistic control
    // rather than a physical response, so it does not scale with any light in the scene — it survives
    // even a fragment no light reaches, which is exactly what separates a character from its background.
    let rimW = celEdgeWidth();
    let fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), max(u_material.rimPower, 0.001));
    var unlit = smoothstep(0.5 - rimW, 0.5 + rimW, fresnel) * u_material.rimStrength * u_material.rimColor;
#if CLEO_EXTRAS
    // Iridescence colours the rim as it colours the highlight: the film shows most at grazing angles.
    unlit *= extrasIrid;
#endif

    // Emissive (sRGB-decoded map). Output stays LINEAR HDR — tonemap and gamma happen at the present.
    var emission = u_material.emissive * 1.25 * u_material.emissiveIntensity;
    if (u_material.hasEmissiveMap != 0) {
        emission *= toLinear(sampleSurface(u_material_emissiveMap_texture, u_material_emissiveMap_sampler, su, su.uv0).rgb);
    }
    unlit += emission;
#if CLEO_EXTRAS
    unlit += extrasEmission(normal, viewDir, extrasEdge);
#endif
    // The rim and the emission are absolute; the lit result is already pre-exposed.
    result = min(result + unlit * u_lighting.u_preExposure, vec3<f32>(32768.0));
    // A transparent draw fogs itself at its own depth: the fog passes ran before it (chunks/transparentFog.wgsl).
    let fogHere = transparentFogAt(fragPos);
#if CLEO_EXTRAS
    // The transparency extras: the fades and their glow, what a refracting surface lets through, and the fog.
    let xFade = extrasTransparentFade(fragPos, in.position.z);
    result += xFade.rgb * u_lighting.u_preExposure;
    var xSeen = vec3<f32>(0.0);
    var xF = 0.0;
    if (extrasRefracts()) {
        let xIor = max(u_material.refractIor, 1.0);
        let xF0 = pow((xIor - 1.0) / (xIor + 1.0), 2.0);
        // Banded like everything else in Cel: the glass's edge reflects in a step, not a ramp.
        xF = xF0 + (1.0 - xF0) * step(0.6, pow(1.0 - max(dot(normal, viewDir), 0.0), 2.0)) * 0.5;
        xSeen = extrasRefraction(fragPos, normal, viewDir, in.position.z, 0.0, xTint);
    }
    return extrasTransparentOut(result, xCoverage, xSeen, xF, xFade.a, fogHere);
#else
    // The scene snapshot and depth copy the extras variant reads, read here behind a test no material passes:
    // the two programs share one bind group, which WebGPU lays out from what the shader actually reads.
    if (u_material.refractIor < -1e30) {
        result += textureSampleLevel(u_sceneColor_texture, u_sceneColor_sampler, vec2<f32>(0.5), 0.0).rgb
                * textureSampleLevel(u_sceneDepth_texture, u_sceneDepth_sampler, vec2<f32>(0.5), 0);
    }
    return vec4<f32>(transparentFogApply(result, fogHere), surfCoverage);
#endif
}
