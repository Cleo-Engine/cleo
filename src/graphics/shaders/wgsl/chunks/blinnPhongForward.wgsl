#include "./alphaCutout.wgsl"
#include "./shIrradiance.wgsl"
#include "./transparentFog.wgsl"
// Translucent Shadow: the colour the sun and spot lights take on through see-through casters.
#include "./shadowTint.wgsl"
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
// Forward Blinn-Phong shading, shared by the plain and skinned programs.
//
// Uses the light STRUCTS from chunks/pbrLighting.wgsl (the same lights feed both material models) but
// none of its BRDF — this is the classic diffuse + Blinn-Phong specular model, not Cook-Torrance.
//
// Uses VertexOutput and tbnOf() without including chunks/modelVarying.wgsl: whichever vertex chunk the
// program included already brought them in, and a second definition is a compile error.
//
// A note the GLSL twin carries and this does not need: that file is `precision mediump float` and had
// to mark fragPos, u_view and the whole shadow library `highp` by hand, because a mediump world
// position a few hundred units out is only good to about half a unit — many shadow texels. WGSL has no
// precision qualifiers at all and naga emits `precision highp float` for the whole module, so the
// hazard cannot arise here.

@group(0) @binding(0) var u_material_baseTexture_texture: texture_2d<f32>;
@group(0) @binding(1) var u_material_baseTexture_sampler: sampler;
@group(0) @binding(2) var u_material_specularReflectivityMap_texture: texture_2d<f32>;
@group(0) @binding(3) var u_material_specularReflectivityMap_sampler: sampler;
@group(0) @binding(4) var u_material_emissiveMap_texture: texture_2d<f32>;
@group(0) @binding(5) var u_material_emissiveMap_sampler: sampler;
@group(0) @binding(6) var u_material_normalMap_texture: texture_2d<f32>;
@group(0) @binding(7) var u_material_normalMap_sampler: sampler;
@group(0) @binding(8) var u_material_maskMap_texture: texture_2d<f32>;
@group(0) @binding(9) var u_material_maskMap_sampler: sampler;
@group(0) @binding(10) var u_envMap_texture: texture_cube<f32>;
@group(0) @binding(11) var u_envMap_sampler: sampler;
// The fog a transparent draw is seen through (chunks/transparentFog.wgsl, render/transparentFog.ts): the frame's.
@group(0) @binding(12) var u_fogVolume_texture: texture_2d<f32>;
@group(0) @binding(13) var u_fogVolume_sampler: sampler;
// What a refracting transparent draw sees through itself (chunks/materialExtrasTransparency.wgsl): the scene's
// colour snapshot (render/transparentPlan.ts) and the opaque depth copy. The frame's, not material maps.
@group(0) @binding(14) var u_sceneColor_texture: texture_2d<f32>;
@group(0) @binding(15) var u_sceneColor_sampler: sampler;
@group(0) @binding(16) var u_sceneDepth_texture: texture_depth_2d;
@group(0) @binding(17) var u_sceneDepth_sampler: sampler;

struct BlinnPhongMaterial {
    diffuse: vec3<f32>,
    ambient: vec3<f32>,
    specular: vec3<f32>,
    emissive: vec3<f32>,
    /** HDR headroom for the emissive colour, default 1. See chunks/pbrGBuffer.wgsl for why. */
    emissiveIntensity: f32,
    shininess: f32,
    opacity: f32,
    reflectivity: f32,
    // Every flag is an i32: WGSL forbids bool in a uniform buffer. Call sites still pass booleans.
    hasBaseTexture: i32,
    // Specular colour (rgb) and reflectivity (a) are authored as two maps and combined into ONE texture
    // by systems/texturePacker.ts before they get here. Each flag says whether its part was authored;
    // the others fall back to the scalars.
    hasSpecularMap: i32,
    hasReflectivityMap: i32,
    hasEmissiveMap: i32,
    hasNormalMap: i32,
    hasMaskMap: i32,
    /** Cutout threshold for the mask above; 0 disables it. See chunks/basicGBuffer.wgsl. */
    alphaCutoff: f32,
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
     * opacity map (graphics/materialCoverage.ts). Written by MaterialBinder, 0 on every opaque draw, whose alpha is
     * the bloom mask.
     */
    coverageMaps: i32,
#include "./materialExtrasMembers.wgsl"
};
@group(1) @binding(1) var<uniform> u_material: BlinnPhongMaterial;

/** This material's mapping settings, for chunks/uvProjection.wgsl. */
fn materialUv() -> UvParams {
    return UvParams(u_material.uvTransform, u_material.uvProjection, u_material.uvSpace,
                    u_material.uvWorldSize, u_material.uvBlend, u_material.uvAntiTiling);
}

struct BlinnPhongLighting {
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
    u_useEnvMap: i32,
    u_envMapLinear: i32,        // env cube is linear HDR (a light probe) -> skip the sRGB decode
    /** The frame's pre-exposure: the lights arrive multiplied by it; the env cube and emissive do not. */
    u_preExposure: f32,
    /** How much of the scene ambient and sky light the probes replace at this draw: 0 none, 1 all. */
    u_probeShare: f32,
};
@group(1) @binding(3) var<uniform> u_lighting: BlinnPhongLighting;

// Per-light functions return direct diffuse + specular only. Ambient is applied once in the entry point
// (a single term), not accumulated per light — otherwise ambient scales with the light count.
//
// Blinn-Phong is not energy-conserving and never was, but it takes the same PHOTOMETRIC inputs as the
// PBR path: one radiance (`color * intensity`) instead of separate `diffuse` and `specular` colours,
// and the shared windowed-inverse-square falloff instead of `1 / (c + l*d + q*d^2)`. Keeping the two
// models on one set of light parameters is the point — a light should not read as a different
// brightness because the object in front of it uses a different shading model.

fn computeDirectionalLight(fragPos: vec3<f32>, normal: vec3<f32>, viewDir: vec3<f32>,
                           light: DirectionalLight,
                           materialDiffuse: vec3<f32>, materialSpecular: vec3<f32>) -> vec3<f32> {
    if (dot(light.direction, light.direction) <= 1e-6) { return vec3<f32>(0.0); }
    let viewDepth = -(u_lighting.u_view * vec4<f32>(fragPos, 1.0)).z;
    let shadowN = cleoShadowNormal(normal, -light.direction);
    // Coloured by the see-through casters it came through (chunks/shadowTint.wgsl); 1 with none.
    let radiance = light.color * light.intensity * cleoSunTint(fragPos, shadowN, viewDepth);

    let diff = max(dot(normal, -light.direction), 0.0);
    let halfwayDir = normalize(-light.direction + viewDir);
    let spec = pow(max(dot(normal, halfwayDir), 0.0), u_material.shininess * cleoShininessScale);

    let shadow = directionalShadow(fragPos, shadowN, viewDepth);

#if CLEO_EXTRAS
    // The lighting extras (chunks/materialExtrasLighting.wgsl): Subsurface's wrap and back-light, a strand
    // highlight for Anisotropy, a clear coat's second highlight.
    if ((cleoExtrasLit.mask & 15) != 0) {
        let xc = extrasClassicLight(normal, viewDir, -light.direction, u_material.shininess * cleoShininessScale, cleoExtrasLit);
        return (1.0 - shadow) * radiance * ((xc.diffuse + xc.through) * materialDiffuse + xc.specular * materialSpecular
                                            + vec3<f32>(xc.coat));
    }
#endif
    return (1.0 - shadow) * radiance * (diff * materialDiffuse + spec * materialSpecular);
}

/**
 * One clustered punctual light. Both types come through here.
 *
 * The point-light twin this used to sit beside is gone. A point light is uploaded as a spot whose
 * cone covers everything (`coneScale = 0`, `coneOffset = 1`), and `spotAttenuation` then returns
 * exactly 1.0 — so the two functions computed the same number for it, one of them via a multiply by
 * one. See chunks/clusteredLights.wgsl.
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

    let diff = max(dot(normal, lightDir), 0.0);
    let halfwayDir = normalize(lightDir + viewDir);
    let spec = pow(max(dot(normal, halfwayDir), 0.0), u_material.shininess * cleoShininessScale);

    let radiance = light.color * (light.intensity * attenuation * cone * visibility);
#if CLEO_EXTRAS
    if ((cleoExtrasLit.mask & 15) != 0) {
        let xc = extrasClassicLight(normal, viewDir, lightDir, u_material.shininess * cleoShininessScale, cleoExtrasLit);
        return radiance * ((xc.diffuse + xc.through) * materialDiffuse + xc.specular * materialSpecular + vec3<f32>(xc.coat));
    }
#endif
    return radiance * (diff * materialDiffuse + spec * materialSpecular);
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

    // `alphaCutoff`, not the literal 0.5 this used to hardcode. The threshold is now a per-material
    // property shared with Basic and PBR. Existing content is unaffected: Material.Default defaults it
    // to 0.5 whenever a mask is present, and `parse` applies the same default to anything saved before
    // the property existed — so a project authored against the old constant reloads unchanged.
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

    // One fetch for both: specular tint in rgb (still sRGB — the pack is a raw byte copy), reflectivity
    // in alpha. Hoisted out of the env-map branch below so the two maps that are now one texture are
    // also one sample.
    var matSpecular = u_material.specular;
    var reflectivity = u_material.reflectivity;
    if (u_material.hasSpecularMap != 0 || u_material.hasReflectivityMap != 0) {
        let specRefl = sampleSurface(u_material_specularReflectivityMap_texture, u_material_specularReflectivityMap_sampler, su, su.uv0);
        if (u_material.hasSpecularMap != 0) { matSpecular *= toLinear(specRefl.rgb); }
        if (u_material.hasReflectivityMap != 0) { reflectivity = specRefl.a; }
    }
#if CLEO_EXTRAS
    // The SURFACE extras (chunks/materialExtras.wgsl): wet darkens and sharpens, cover settles on top.
    let wet = extrasWetness();
    let wetDark = extrasWetDarkening(wet);
    matDiffuse *= wetDark;
    matAmbient *= wetDark;
    matSpecular = mix(matSpecular, max(matSpecular, vec3<f32>(0.5)), wet);
    cleoShininessScale = mix(1.0, 4.0, wet);
    reflectivity = mix(reflectivity, max(reflectivity, 0.25), wet);
    let cover = extrasCover(normal, fragPos);
    matDiffuse = mix(matDiffuse, u_material.coverColor, cover);
    matAmbient = mix(matAmbient, u_material.coverColor, cover);
    matSpecular = mix(matSpecular, vec3<f32>((1.0 - u_material.coverRoughness) * 0.3), cover);
    reflectivity = mix(reflectivity, 0.0, cover);
    // The LIGHTING extras, gathered once for every light; Iridescence tints the highlight by the film.
    cleoExtrasLit = extrasLitOfMaterial(normal, tbn[2], tbn[0], tbn[1], su.uv0, viewDir);
    if (extrasLitOn(cleoExtrasLit, 8)) {
        matSpecular *= extrasIridescenceTint(cleoExtrasLit, max(dot(normal, viewDir), 0.0));
    }
    // The TRANSPARENCY extras (chunks/materialExtrasTransparency.wgsl): the share of the surface its own colour
    // covers; a refracting surface's diffuse and ambient scaled by it, so its highlight stays whole.
    let xCoverage = extrasCoverage(surfCoverage, normal, viewDir);
    // Tinted by the diffuse colour as much as Refraction's `refractBaseTint` says (1 glTF-style, 0 a glass of its own colour).
    let xTint = mix(vec3<f32>(1.0), matDiffuse, clamp(u_material.refractBaseTint, 0.0, 1.0));
    if (extrasRefracts()) {
        matDiffuse *= xCoverage;
        matAmbient *= xCoverage;
    }
#endif

    // Single ambient term: the SCENE ambient plus its sky light, against the material's own ambient
    // tint. Zeroed when the scene sets neither.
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

    if (u_lighting.u_useEnvMap != 0) {
        let I = normalize(fragPos - u_lighting.u_viewPos);
        let R = reflect(I, normal);
        let envC = textureSample(u_envMap_texture, u_envMap_sampler, R).rgb;
        var env = toLinear(envC);
        if (u_lighting.u_envMapLinear != 0) { env = envC; }
        let reflection = env * matSpecular * u_lighting.u_preExposure;
        result = mix(result, reflection, reflectivity / 2.0);
#if CLEO_EXTRAS
        // A clear coat reflects the environment on top of everything, sharply.
        if (extrasLitOn(cleoExtrasLit, 2)) {
            let xCN = cleoExtrasLit.coatNormal;
            let xFc = extrasSchlick(0.04, clamp(dot(xCN, viewDir), 0.0, 1.0)) * cleoExtrasLit.coatAmount;
            let xCC = textureSampleLevel(u_envMap_texture, u_envMap_sampler, reflect(I, xCN), cleoExtrasLit.coatRoughness * 4.0).rgb;
            var xCE = toLinear(xCC);
            if (u_lighting.u_envMapLinear != 0) { xCE = xCC; }
            result = result * (1.0 - xFc) + xCE * (xFc * u_lighting.u_preExposure);
        }
#endif
    }

    // Emissive (sRGB-decoded map). Output stays LINEAR HDR — tonemap and gamma happen at the present.
    var emission = u_material.emissive * 1.25 * u_material.emissiveIntensity;
    if (u_material.hasEmissiveMap != 0) {
        emission *= toLinear(sampleSurface(u_material_emissiveMap_texture, u_material_emissiveMap_sampler, su, su.uv0).rgb);
    }
#if CLEO_EXTRAS
    emission += extrasEmission(normal, viewDir, extrasEdge);
#endif
    // Stored pre-exposed, and below the half-float ceiling (graphics/preExposure.ts HDR_STORE_MAX).
    result = min(result + emission * u_lighting.u_preExposure, vec3<f32>(32768.0));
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
        xF = xF0 + (1.0 - xF0) * pow(1.0 - max(dot(normal, viewDir), 0.0), 5.0);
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
