// The LIGHTING extras' per-fragment inputs (graphics/materialExtras.ts): what Subsurface, Clearcoat, Anisotropy and
// Iridescence need at one fragment, whatever it was gathered from. Pure: no material block, no lighting.
//
// Included by chunks/materialExtras.wgsl (the forward and G-buffer programs) and by deferredLighting.wgsl, which
// fills the same struct from the frame's extras table and the G-buffer's extras target. The include resolver has
// no include-once guard: a program includes this exactly once, through one of the two. Every local is named
// `ex...`, as in chunks/materialExtras.wgsl, because naga's GLSL namer is module-wide.

// Subsurface, Clearcoat, Anisotropy and Iridescence change how each LIGHT is shaded, so they are gathered
// into one ExtrasLit per fragment, which the per-light functions (chunks/materialExtrasLighting.wgsl) read.
// The forward programs build it from the material block (`extrasLitOfMaterial`); the deferred lighting pass
// builds the same struct from the frame's extras table and the G-buffer's extras target.

struct ExtrasLit {
    /** The lighting bits of extrasMask: subsurface 1, clearcoat 2, anisotropy 4, iridescence 8. */
    mask: i32,
    sssColor: vec3<f32>,
    sssRadius: f32,
    sssTransmission: f32,
    sssDistortion: f32,
    sssPower: f32,
    sssThickness: f32,
    coatTint: vec3<f32>,
    coatAmount: f32,
    coatRoughness: f32,
    /** The coat's own normal: the geometric one, unless the coat follows the normal map. */
    coatNormal: vec3<f32>,
    anisoStrength: f32,
    /** The direction highlights stretch along, and its partner, both perpendicular to the shading normal. */
    anisoT: vec3<f32>,
    anisoB: vec3<f32>,
    iridStrength: f32,
    iridIor: f32,
    /** The film's thickness for THIS view, in nanometres: thinnest facing the camera, thickest at grazing. */
    iridThickness: f32,
};

fn extrasLitOn(exLit: ExtrasLit, exBit: i32) -> bool {
    return (exLit.mask & exBit) != 0;
}

/**
 * An orthonormal pair perpendicular to `exNormal`, built from the normal alone (Duff et al. 2017, branchless). The
 * G-buffer stores the anisotropy direction as an angle in this pair, and the deferred pass rebuilds the pair from
 * the normal it decodes: both sides must start from the SAME bits, so the G-buffer side passes its normal through
 * the target's own half-float rounding first (pbrGBuffer.wgsl).
 */
fn extrasNormalBasis(exNormal: vec3<f32>) -> mat2x3<f32> {
    let exSign = select(-1.0, 1.0, exNormal.z >= 0.0);
    let exA = -1.0 / (exSign + exNormal.z);
    let exB = exNormal.x * exNormal.y * exA;
    return mat2x3<f32>(vec3<f32>(1.0 + exSign * exNormal.x * exNormal.x * exA, exSign * exB, -exSign * exNormal.x),
                       vec3<f32>(exB, exSign + exNormal.y * exNormal.y * exA, -exNormal.y));
}

/** The highlight direction in the surface's tangent plane: the texture's u turned by `rotation` degrees, or round the uv centre. */
fn extrasAnisoDirection(exUv: vec2<f32>, exRotation: f32, exRadial: bool) -> vec2<f32> {
    let exC = cos(radians(exRotation));
    let exS = sin(radians(exRotation));
    var exDir = vec2<f32>(1.0, 0.0);
    if (exRadial) {
        // Along the grooves of a record: perpendicular to the direction from the uv centre.
        let exR = exUv - vec2<f32>(0.5);
        let exLen = length(exR);
        if (exLen > 1e-5) { exDir = vec2<f32>(-exR.y, exR.x) / exLen; }
    }
    return vec2<f32>(exDir.x * exC - exDir.y * exS, exDir.x * exS + exDir.y * exC);
}

/** A tangent-plane direction (in T, B coordinates) as a world vector perpendicular to `exNormal`, and its partner. */
fn extrasTangentFrame(exNormal: vec3<f32>, exT: vec3<f32>, exB: vec3<f32>, exDir: vec2<f32>) -> mat2x3<f32> {
    var exTa = exT * exDir.x + exB * exDir.y;
    exTa = exTa - exNormal * dot(exNormal, exTa);
    let exLen = length(exTa);
    // A mesh without tangents: any direction perpendicular to the normal, rather than NaN.
    if (exLen < 1e-5) {
        let exUp = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(exNormal.y) > 0.9);
        exTa = normalize(cross(exUp, exNormal));
    } else {
        exTa = exTa / exLen;
    }
    return mat2x3<f32>(exTa, cross(exNormal, exTa));
}

