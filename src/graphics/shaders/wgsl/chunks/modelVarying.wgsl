// The varying contract between a model vertex stage and a material fragment stage.
//
// Included by each vertex chunk (modelVertex / skinnedVertex / instancedVertex) and NOT by the
// fragment chunks, which simply use what the one included vertex chunk brought in. A program includes
// exactly one vertex chunk, so this lands exactly once — the include resolver has no include-once
// guard, and a second definition of a struct is a compile error.
//
// chunks/parallax.wgsl rides in here for that same "exactly once" property. Its consumers are
// FRAGMENT chunks (pbrGBuffer, pbrForward), and a program can include more than one
// of those, so including it from each would define its functions twice. Here it cannot.

#include "./parallax.wgsl"

#include "./octNormal.wgsl"
#include "./dither.wgsl"

#include "./uvProjection.wgsl"
#if CLEO_ELEMENT
#include "./elementState.wgsl"
#endif

struct VertexOutput {
    // INVARIANT: two programs that share this vertex code must rasterize bit-identical depth. The foliage
    // depth prepass (geometryPBRInstanced.wgsl `prepass`) writes depth with one program and the colour
    // pass then tests it with depthCompare 'equal' through another; without invariance a driver is free to
    // compile the same expression differently per program, and 'equal' would punch holes in the leaves.
    @builtin(position) @invariant position: vec4<f32>,
    @location(0) fragPos: vec3<f32>,        // world-space position
    @location(1) uv: vec2<f32>,
    // The TBN basis travels as three vectors, never as a mat3: a matrix is not a valid shader
    // interface type in WGSL (NotIOShareableType). Fragment stages rebuild it with tbnOf().
    @location(2) tangent: vec3<f32>,
    @location(3) bitangent: vec3<f32>,
    @location(4) normal: vec3<f32>,
    // Object space, for a material's box/triplanar projection in Object space (chunks/uvProjection.wgsl):
    // the position in METRES along the object's own axes (scaled by the node, so a stretched cube is
    // measured as stretched) and the normal in those axes.
    @location(5) objPos: vec3<f32>,
    @location(6) objNormal: vec3<f32>,
    // Foliage LOD crossfade (chunks/instancedVertex.wgsl): x = fade-in, y = fade-out, z = this frame's
    // dither phase. 1, 1 for everything else, which `lodFadeKeeps` always keeps.
    @location(7) lodFade: vec3<f32>,
    // Camera see-through hole (chunks/cameraHole.wgsl): xyz = offset from the camera->pivot line in hole
    // radii, w = position along it (0 camera, 1 pivot). Both are LINEAR in the world position, so they
    // interpolate exactly and the fragment test is per pixel without the line reaching the fragment stage.
    @location(8) camHole: vec4<f32>,
    // x = how much of a blocking surface is dithered away (0 = this draw has no hole), y = dither phase.
    @location(9) camHoleParams: vec2<f32>,
#if CLEO_FOLIAGE
    // The foliage surface (chunks/foliageSurface.wgsl): x = the plant's hash, y = its gust, z = leaves.
    @location(10) foliage: vec4<f32>,
    // The weather on this plant (chunks/instancedVertex.wgsl `instanceWeather`): x = wet, y = snow.
    @location(11) foliageWeather: vec2<f32>,
#endif
#if CLEO_ELEMENT
    // An Element Model batch's element look (chunks/elementState.wgsl): rgb its colour, a 1 when highlighted.
    // Constant across an element's triangles.
    @location(14) elementLook: vec4<f32>,
#endif
#if CLEO_LIGHTMAP_UV
    // Where this point is in the object's baked occlusion map (chunks/bakedOcclusion.wgsl): xy the atlas uv, z
    // its layer + 1 (0: the object has no map). Constant across a draw, so it interpolates exactly.
    @location(12) lightmapUv: vec3<f32>,
    // Where it is in its baked LIGHTING map (chunks/bakedLighting.wgsl): xy the atlas uv, z its layer + 1 (0: none),
    // w the light's multiplier.
    @location(13) bakedLightUv: vec4<f32>,
#endif
};

#include "./cameraHole.wgsl"


/**
 * A despawn dissolve (`u_dissolve`: x = how far gone, y = dither phase) as a fade-OUT on the LOD
 * crossfade varying, so a despawning model dithers away exactly as a foliage level does.
 */
fn dissolveLodFade(dissolve: vec2<f32>) -> vec3<f32> {
    return vec3<f32>(1.0, 1.0 - dissolve.x, dissolve.y);
}

/**
 * Whether a fragment survives the foliage LOD crossfade: a screen-door dissolve. While a level fades IN
 * it keeps the pixels whose threshold is above 1 - fade; while it fades OUT, those below fade. The two
 * sides of one band edge therefore claim complementary pixels — never a hole, never both — and the
 * per-frame phase lets TAA resolve the pattern into a smooth blend.
 */
fn lodFadeKeeps(fade: vec3<f32>, fragCoord: vec2<f32>) -> bool {
    if (fade.x >= 1.0 && fade.y >= 1.0) { return true; }
    let t = lodDitherThreshold(fragCoord, fade.z);
    return (1.0 - t) < fade.x && t < fade.y;
}

/**
 * Geometric specular antialiasing: widen roughness by the SUB-PIXEL VARIANCE of the normal.
 *
 * A curved or normal-mapped surface packs many normal directions into one pixel. The specular lobe is
 * evaluated once, at the averaged normal, so the highlight that should have been a smooth wide band
 * across those directions comes out as a point sample of a very narrow one — and it flickers as the
 * geometry moves, because which direction wins changes from frame to frame. That is highlight crawl,
 * and no amount of MSAA fixes it: the aliasing is in the SHADING, not the coverage.
 *
 * Kaplanyan/Tokuyoshi's answer, in Filament's formulation: treat the normal spread inside the pixel as
 * a distribution, and fold its variance into the NDF's own width. A rough surface already has a wide
 * lobe and barely changes; a mirror over a sharp crease can be widened a long way, which is exactly
 * where the crawl is. `d(N)/d(screen)` is the variance estimate, and it costs two derivative pairs.
 *
 * The arithmetic runs in ALPHA, not in this codebase's perceptual roughness. Filament's
 * `perceptualRoughnessToRoughness` is `pr * pr`, so `alpha * alpha` is `pr^4`, and the fourth root at
 * the end takes the sum straight back to perceptual — which is why the two square roots are not a
 * mistake. Adding the kernel to a perceptual roughness instead would widen matte surfaces far too much
 * and mirrors nowhere near enough.
 *
 * The two constants are Filament's defaults. The threshold matters: without it a silhouette edge, where
 * the normal turns through most of a hemisphere inside one pixel, drives roughness to 1 and paints a
 * bright rim on every object.
 *
 * CALL IT IN UNIFORM CONTROL FLOW. It takes derivatives, so it carries the same rule `textureSample`
 * does. `enabled` is read from a uniform buffer, so the branch on it is uniform, but the derivatives
 * are taken unconditionally anyway rather than relying on that.
 */
const SPECULAR_AA_VARIANCE: f32 = 0.15;
const SPECULAR_AA_THRESHOLD: f32 = 0.25;

fn filterSpecularRoughness(perceptualRoughness: f32, N: vec3<f32>, enabled: i32) -> f32 {
    let du = dpdx(N);
    let dv = dpdy(N);
    let variance = SPECULAR_AA_VARIANCE * (dot(du, du) + dot(dv, dv));
    let kernel = min(2.0 * variance, SPECULAR_AA_THRESHOLD);
    let alpha = perceptualRoughness * perceptualRoughness;
    let filtered = sqrt(sqrt(clamp(alpha * alpha + kernel, 0.0, 1.0)));
    return select(perceptualRoughness, filtered, enabled != 0);
}

/**
 * Specular antialiasing from a NORMAL MAP's own mips (Toksvig): what `filterSpecularRoughness` cannot see.
 *
 * Far away a normal map is read from a small mip, and a mip texel is the AVERAGE of the bumps under it, so
 * its normal comes back SHORTER than unit length (the bumps cancel). Normalised, as a shading normal must
 * be, it is a flat surface: the bumps' spread of directions, which widened the highlight up close, is gone,
 * and rough rock reads polished across a valley. The geometric filter misses it because a minified map is
 * smooth from pixel to pixel. The length is the measure of what was lost: a unit-vector average of length
 * `r` has a spread of about `(1 - r) / r` (Toksvig 2005; the vMF reading Neubelt & Pettineo use), folded
 * into the lobe the same way the geometric variance is, in alpha, with the same threshold.
 *
 * `rawLength` is the UN-normalised length of the decoded map texel (`texel * 2 - 1`), `strength` the
 * normal strength applied to its tilt (the variance scales with its square), `mipWeight` how far into its
 * mips the sample reads (`normalMapMipWeight`).
 *
 * ONLY WHAT A MIP AVERAGED AWAY COUNTS. A full-resolution texel of a real map is NOT unit length: 8 bits
 * round it, and JPEG moves it further (a "flat" texel's blue at 254 instead of 255 is length 0.992). Read as
 * lost spread, that rounding widened a mirror's roughness from 0 to 0.35 texel by texel, in JPEG's 8x8
 * blocks: a polished surface broke into hard-edged patches of sharp and blurred reflection. So nothing is
 * added up close (`mipWeight` 0), and in a mip a length within the encoding's own error of unit counts as
 * unit (`NORMAL_MAP_LENGTH_TOLERANCE`), the shortening measured only from there: a mip's average keeps that
 * error, since JPEG never rounds blue above 255. Near roughness 0 the fourth root turns any variance left
 * over into a visible blur, so the tolerance is a length, which leaves none, not a variance subtracted.
 * Three steps clears an 8-bit JPEG mirror's whole mip chain and keeps a carved frame's spread.
 */
const NORMAL_MAP_LENGTH_TOLERANCE: f32 = 6.0 / 255.0;  // three 8-bit steps of the stored z

fn normalMapRoughness(perceptualRoughness: f32, rawLength: f32, strength: f32, mipWeight: f32, enabled: i32) -> f32 {
    let r = clamp(rawLength / (1.0 - NORMAL_MAP_LENGTH_TOLERANCE), 1e-3, 1.0);
    let variance = (1.0 - r) / r * strength * strength * mipWeight;
    let kernel = min(2.0 * variance, SPECULAR_AA_THRESHOLD);
    let alpha = perceptualRoughness * perceptualRoughness;
    let filtered = sqrt(sqrt(clamp(alpha * alpha + kernel, 0.0, 1.0)));
    return select(perceptualRoughness, filtered, enabled != 0);
}

/**
 * How far a map sample reads into its mips, for `normalMapRoughness`: 0 at full resolution or magnified (a
 * surface seen up close), 1 from the first mip on, between the two where trilinear filtering blends them.
 * The level is the one `textureSampleGrad` picks from the same uv gradients (`dx`, `dy`) on a map of `size`.
 */
fn normalMapMipWeight(dx: vec2<f32>, dy: vec2<f32>, size: vec2<f32>) -> f32 {
    let tx = dx * size;
    let ty = dy * size;
    let footprint = max(dot(tx, tx), dot(ty, ty));
    return clamp(0.5 * log2(max(footprint, 1e-8)), 0.0, 1.0);
}

/**
 * A decoded normal-map texel (`texel * 2 - 1`) with an 8-bit map's "flat" read as flat.
 *
 * An 8-bit channel cannot store 0: flat is 127.5, which a map rounds to 127 or to 128 (decoded -1/255 or +1/255,
 * a 0.22 degree tilt each way), and JPEG flips a texel between the two in its 8x8 blocks. On a mirror, which
 * doubles a tilt, neighbouring blocks then reflect about a degree apart, and a flat glass breaks its reflection up
 * into patches (Poly Haven's Ornate Mirror 01). So both read as 0 here: the tangent-plane components inside
 * `NORMAL_MAP_FLAT_ZONE` are 0, and those beyond it move in by it, so the mapping stays continuous. Real detail
 * loses that half-step, a 0.22 degree tilt nothing but a mirror shows. z is left alone; normalise after.
 */
const NORMAL_MAP_FLAT_ZONE: f32 = 1.0 / 255.0;

fn normalMapDeadZone(n: vec3<f32>) -> vec3<f32> {
    let xy = sign(n.xy) * max(abs(n.xy) - vec2<f32>(NORMAL_MAP_FLAT_ZONE), vec2<f32>(0.0));
    return vec3<f32>(xy, n.z);
}
/** Rebuild the TBN basis from the three varyings. Columns are tangent, bitangent, normal. */
fn tbnOf(in: VertexOutput) -> mat3x3<f32> {
    return mat3x3<f32>(in.tangent, in.bitangent, in.normal);
}

/**
 * `v` normalised, or `fallback` when `v` has no length. `normalize(0)` is NaN on most drivers, and a
 * mesh imported without tangents — leaf and grass cards very often are — has exactly that. The NaN rode
 * the TBN into a normal-mapped G-buffer normal, lit as black, and TAA then kept the black.
 * `select`, so the NaN of the unused branch is never the result.
 */
fn safeNormalize(v: vec3<f32>, fallback: vec3<f32>) -> vec3<f32> {
    let d = dot(v, v);
    return select(fallback, v * inverseSqrt(max(d, 1e-30)), d > 1e-20);
}

/** Any unit vector perpendicular to the unit `n` — a stand-in tangent for a mesh that has none. */
fn anyTangent(n: vec3<f32>) -> vec3<f32> {
    let a = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(n.x) > 0.9);
    return normalize(cross(a, n));
}

/**
 * Fill the varyings from an object-space vertex and its world matrix.
 *
 * Shared by all three vertex chunks so the basis is built one way only — the GLSL originals had this
 * arithmetic copied into pbr.vs, pbr_skinned.vs and geometry_instanced.vs, with the bitangent negation
 * that has to match the importers' handedness repeated in each.
 */
fn fillVarying(out: ptr<function, VertexOutput>, model: mat4x4<f32>,
               position: vec3<f32>, texCoord: vec2<f32>,
               normal: vec3<f32>, tangent: vec3<f32>, bitangent: vec3<f32>) {
    (*out).fragPos = (model * vec4<f32>(position, 1.0)).xyz;
    (*out).uv = texCoord;
    let n = safeNormalize((model * vec4<f32>(normal, 0.0)).xyz, vec3<f32>(0.0, 1.0, 0.0));
    (*out).normal = n;
    // A missing tangent frame falls back to an arbitrary orthonormal one: the normal map then decodes
    // in a rotated frame, which is wrong but finite, instead of NaN, which is black forever under TAA.
    let t = safeNormalize((model * vec4<f32>(tangent, 0.0)).xyz, anyTangent(n));
    (*out).tangent = t;
    // Negated to match the handedness the importers produce; see materials/pbr.vs.
    (*out).bitangent = safeNormalize((model * vec4<f32>(-bitangent, 0.0)).xyz, cross(n, t));
    let scale = vec3<f32>(length(model[0].xyz), length(model[1].xyz), length(model[2].xyz));
    (*out).objPos = position * scale;
    // Inverse-scaled, the way a normal transforms under a non-uniform scale.
    (*out).objNormal = normalize(normal / max(scale, vec3<f32>(1e-6)));
    (*out).lodFade = vec3<f32>(1.0, 1.0, 0.0);
}

/** The material's projection, resolved for this fragment. See chunks/uvProjection.wgsl. */
fn surfaceUvOf(in: VertexOutput, params: UvParams) -> SurfaceUv {
    return surfaceUv(params, in.uv, in.objPos, in.objNormal, in.fragPos, in.normal);
}

/** `surfaceUvOf` for a mesh-uv-only material: see `meshSurfaceUv`. */
fn meshSurfaceUvOf(in: VertexOutput, params: UvParams) -> SurfaceUv {
    return meshSurfaceUv(params, in.uv);
}
