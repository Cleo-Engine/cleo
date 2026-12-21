// How a material maps its textures onto a surface: the mesh's own uv (tiled and offset), or a
// PROJECTION that ignores the uv entirely — box (the face's dominant axis) or triplanar (all three axes,
// blended by the normal) — in metres, along the object's axes or the world's.
//
// Projection is what stops a texture stretching on scaled geometry. A primitive's uv runs 0..1 per face
// whatever its size, so a 10 m wall built from a unit cube scaled by its node shows ONE repeat squashed
// across it. A projection measures the surface instead: `uvWorldSize` metres per repeat on every face,
// at any scale: world-aligned and triplanar texturing.
//
// Rides in chunks/modelVarying.wgsl for the same "exactly once" reason parallax.wgsl does. Takes the
// material's settings as a `UvParams` rather than reading `u_material`, because every material names
// its uniform block differently.
//
// DERIVATIVES ARE TAKEN IN `surfaceUv`, which must therefore be called in uniform control flow — at the
// top of the fragment stage, before any discard. Every fetch afterwards is `textureSampleGrad` with the
// gradients it returns, so the fetches themselves can sit under any branch.
//
// ANTI-TILING (`antiTiling` above 0, box and triplanar only) breaks up the grid a projected texture shows across a
// big surface: chunks/antiTile.wgsl, the landscape's technique.
//
// It is compiled into the `extras` programs ONLY (CLEO_EXTRAS), which an anti-tiled material draws through
// (programVariants.ts `drawsExtras`), built when something first needs them. Measured on WebGL2 (ANGLE ->
// D3D11): compiled into every lit program, its reads cost the D3D compiler +0.3 s on a small G-buffer program
// and +1.5-3 s on a forward one, as a loop or written out, at every startup and for every project, used or not.
// Everywhere else `antiTiled` is false and none of it is in the program. No terrain program is an `extras`
// one, so the chunk is never included twice beside terrainStack.wgsl's own copy of the include.

#if CLEO_EXTRAS
#include "./antiTile.wgsl"
#endif

const UV_MESH: i32 = 0;
const UV_BOX: i32 = 1;
const UV_TRIPLANAR: i32 = 2;

/** A material's mapping settings — the `uv*` members every material struct carries. */
struct UvParams {
    /** Tiling u/v, offset u/v. Applied in every mode. */
    transform: vec4<f32>,
    projection: i32,
    /** 0 = object (scaled by the node, sticks to the object), 1 = world (adjacent pieces line up). */
    space: i32,
    /** Metres per texture repeat, for box and triplanar. */
    worldSize: f32,
    /** Triplanar blend sharpness: higher = narrower blend bands at the edges. */
    blend: f32,
    /** Anti-tiling strength, 0 (off) .. 1. Ignored in mesh mode. */
    antiTiling: f32,
};

/**
 * Up to three charts, each with its own gradients. Mesh and box use chart 0 alone (weight 1);
 * triplanar uses all three, weighted by `weights`. `dpx`/`dpy` are the screen derivatives of the world
 * position, kept for building a tangent frame for each chart (`surfaceNormal`).
 */
struct SurfaceUv {
    mode: i32,
    uv0: vec2<f32>, dx0: vec2<f32>, dy0: vec2<f32>,
    uv1: vec2<f32>, dx1: vec2<f32>, dy1: vec2<f32>,
    uv2: vec2<f32>, dx2: vec2<f32>, dy2: vec2<f32>,
    weights: vec3<f32>,
    dpx: vec3<f32>,
    dpy: vec3<f32>,
    /**
     * Whether the fetches anti-tile: a projection with `antiTiling` above 0, in an `extras` program (always false
     * in any other). The same for the whole draw, so a branch on it is uniform. Then each chart has its region's
     * two read offsets (`at0`..`at2`: xy the first, zw the second, in repeats) and how far it blends toward the
     * second (`atT`, one chart per component).
     */
    antiTiled: bool,
    at0: vec4<f32>,
    at1: vec4<f32>,
    at2: vec4<f32>,
    atT: vec3<f32>,
};

fn signNonZero(x: f32) -> f32 { return select(1.0, -1.0, x < 0.0); }

/**
 * The three planar charts of `p` (already in repeats), oriented so an image reads upright and unmirrored
 * from outside every face: u runs to the viewer's right and v runs UP the image — textures are uploaded
 * bottom row first, so v = 0 is the image's bottom, exactly as on a `Geometry.Cube` face. On a wall v is
 * world-up; a floor reads with its top toward -Z, a ceiling the same seen from below.
 */
fn planarX(p: vec3<f32>, n: vec3<f32>) -> vec2<f32> { return vec2<f32>(-p.z * signNonZero(n.x), p.y); }
fn planarY(p: vec3<f32>, n: vec3<f32>) -> vec2<f32> { return vec2<f32>(p.x * signNonZero(n.y), -p.z); }
fn planarZ(p: vec3<f32>, n: vec3<f32>) -> vec2<f32> { return vec2<f32>(p.x * signNonZero(n.z), p.y); }

/**
 * Resolve the surface's texture coordinates. `meshUv` is the vertex uv; `objPos`/`objNormal` the
 * object-space position (in metres along the object's axes) and normal; `worldPos`/`worldNormal` the
 * world ones. CALL IN UNIFORM CONTROL FLOW (see the header).
 */
fn surfaceUv(params: UvParams, meshUv: vec2<f32>,
             objPos: vec3<f32>, objNormal: vec3<f32>,
             worldPos: vec3<f32>, worldNormal: vec3<f32>) -> SurfaceUv {
    var s: SurfaceUv;
    let scale = params.transform.xy;
    let offset = params.transform.zw;
    s.mode = params.projection;

    // Everything below is computed unconditionally and selected afterwards: the derivatives must be
    // taken by every fragment of the quad, whatever mode a uniform says.
    let world = params.space == 1;
    let p = select(objPos, worldPos, world) / max(params.worldSize, 1e-4);
    let n = normalize(select(objNormal, worldNormal, world));
    let cx = planarX(p, n) * scale + offset;
    let cy = planarY(p, n) * scale + offset;
    let cz = planarZ(p, n) * scale + offset;
    let cm = meshUv * scale + offset;
    let dxX = dpdx(cx); let dyX = dpdy(cx);
    let dxY = dpdx(cy); let dyY = dpdy(cy);
    let dxZ = dpdx(cz); let dyZ = dpdy(cz);
    let dxM = dpdx(cm); let dyM = dpdy(cm);
    s.dpx = dpdx(worldPos);
    s.dpy = dpdy(worldPos);

    let a = abs(n);
    s.uv1 = cy; s.dx1 = dxY; s.dy1 = dyY;
    s.uv2 = cz; s.dx2 = dxZ; s.dy2 = dyZ;
    if (params.projection == UV_TRIPLANAR) {
        s.uv0 = cx; s.dx0 = dxX; s.dy0 = dyX;
        let w = pow(a, vec3<f32>(max(params.blend, 1.0)));
        s.weights = w / max(w.x + w.y + w.z, 1e-6);
    } else if (params.projection == UV_BOX) {
        // The dominant axis: a box face, a floor, a wall. Ties (an exact 45-degree face) go to X then Y.
        if (a.x >= a.y && a.x >= a.z) { s.uv0 = cx; s.dx0 = dxX; s.dy0 = dyX; }
        else if (a.y >= a.z) { s.uv0 = cy; s.dx0 = dxY; s.dy0 = dyY; }
        else { s.uv0 = cz; s.dx0 = dxZ; s.dy0 = dyZ; }
        s.weights = vec3<f32>(1.0, 0.0, 0.0);
    } else {
        s.uv0 = cm; s.dx0 = dxM; s.dy0 = dyM;
        s.weights = vec3<f32>(1.0, 0.0, 0.0);
    }

    // Anti-tiling, for projections only: a mesh's uv may be an atlas, where an offset read lands in another
    // part of it. A uniform branch, and no derivative inside it — the gradients above stay the reads' own:
    // the offsets only translate, so the footprint is the same.
    s.antiTiled = false;
#if CLEO_EXTRAS
    s.antiTiled = params.antiTiling > 0.0 && params.projection != UV_MESH;
    if (s.antiTiled) {
        let xaChart0 = antiTileOf(s.uv0, params.antiTiling);
        s.at0 = vec4<f32>(xaChart0.offA, xaChart0.offB);
        s.atT.x = xaChart0.t;
        if (params.projection == UV_TRIPLANAR) {
            let xaChart1 = antiTileOf(s.uv1, params.antiTiling);
            let xaChart2 = antiTileOf(s.uv2, params.antiTiling);
            s.at1 = vec4<f32>(xaChart1.offA, xaChart1.offB);
            s.at2 = vec4<f32>(xaChart2.offA, xaChart2.offB);
            s.atT.y = xaChart1.t;
            s.atT.z = xaChart2.t;
        }
    }
#endif
    return s;
}

/**
 * `surfaceUv` for a material that maps by its mesh uv ALONE: one chart and its gradients, without the
 * three planar projections and their eight derivative pairs that the full version takes for every
 * fragment whatever the mode says. The `lean` foliage variants (geometryPBRInstanced.wgsl) use it — a
 * leaf card is shaded millions of times a frame and never projects. Same uniform-control-flow rule.
 */
fn meshSurfaceUv(params: UvParams, meshUv: vec2<f32>) -> SurfaceUv {
    var s: SurfaceUv;
    let cm = meshUv * params.transform.xy + params.transform.zw;
    s.mode = UV_MESH;
    s.uv0 = cm; s.dx0 = dpdx(cm); s.dy0 = dpdy(cm);
    s.uv1 = cm; s.dx1 = s.dx0; s.dy1 = s.dy0;
    s.uv2 = cm; s.dx2 = s.dx0; s.dy2 = s.dy0;
    s.weights = vec3<f32>(1.0, 0.0, 0.0);
    s.dpx = vec3<f32>(0.0);
    s.dpy = vec3<f32>(0.0);
    // Anti-tiling is for projections, which these materials never use.
    s.antiTiled = false;
    return s;
}

/**
 * Fetch a texture through the surface mapping. `uv` is chart 0 as the caller has it — possibly offset by
 * a parallax march, which only runs on single-chart modes — and the triplanar charts are read as
 * resolved. Gradients are always the ones `surfaceUv` took.
 */
fn sampleSurface(tex: texture_2d<f32>, smp: sampler, s: SurfaceUv, uv: vec2<f32>) -> vec4<f32> {
#if CLEO_EXTRAS
    if (s.antiTiled) { return sampleAntiTiled(tex, smp, s, uv); }
#endif
    if (s.mode == UV_TRIPLANAR) {
        return textureSampleGrad(tex, smp, uv, s.dx0, s.dy0) * s.weights.x
             + textureSampleGrad(tex, smp, s.uv1, s.dx1, s.dy1) * s.weights.y
             + textureSampleGrad(tex, smp, s.uv2, s.dx2, s.dy2) * s.weights.z;
    }
    return textureSampleGrad(tex, smp, uv, s.dx0, s.dy0);
}

// --- Anti-tiled reads (the `extras` programs only) -----------------------------------------------------------
//
// ONE fetch written, in a loop over (chart, read) whose count is a run-time value, rather than up to six written
// out at every call site (each sampleSurface is inlined); a loop with a constant bound would be unrolled back
// into the six. Read `k` is chart `k / 2`, at its first offset when `k` is even and its second when odd. A read
// whose weight is 0 is skipped, so away from a region's blend band a box chart costs the one fetch it costs
// without anti-tiling.
//
// Every name below starts with `xa`: naga's GLSL namer numbers repeated names MODULE-WIDE, so a local called `t`
// here would renumber every later `t` in the program, vertex stage included, and an `extras` variant must keep
// its base program's vertex stage byte for byte (tests/shaderVariants.test.ts). For the same reason the loops
// are `loop` with a `break`, not `for`: naga names a `for`'s first-pass flag `loop_init`, numbered the same way.
#if CLEO_EXTRAS

/** How many reads an anti-tiled surface takes: two per chart. */
fn antiTileReads(xaS: SurfaceUv) -> i32 { return select(2, 6, xaS.mode == UV_TRIPLANAR); }

/** Read `k`'s weight: its chart's, times the blend toward that chart's first or second offset. */
fn antiTileWeight(xaS: SurfaceUv, xaK: i32) -> f32 {
    let xaC = xaK / 2;
    let xaW = select(select(xaS.weights.x, xaS.weights.y, xaC == 1), xaS.weights.z, xaC == 2);
    let xaT = select(select(xaS.atT.x, xaS.atT.y, xaC == 1), xaS.atT.z, xaC == 2);
    return xaW * select(1.0 - xaT, xaT, (xaK & 1) == 1);
}

/** Read `k`'s coordinates: its chart's (`uv` for chart 0, as the caller has it) plus its offset. */
fn antiTileUv(xaS: SurfaceUv, xaK: i32, xaUv: vec2<f32>) -> vec2<f32> {
    let xaC = xaK / 2;
    let xaBase = select(select(xaUv, xaS.uv1, xaC == 1), xaS.uv2, xaC == 2);
    let xaAt = select(select(xaS.at0, xaS.at1, xaC == 1), xaS.at2, xaC == 2);
    return xaBase + select(xaAt.xy, xaAt.zw, (xaK & 1) == 1);
}

fn antiTileDx(xaS: SurfaceUv, xaK: i32) -> vec2<f32> {
    let xaC = xaK / 2;
    return select(select(xaS.dx0, xaS.dx1, xaC == 1), xaS.dx2, xaC == 2);
}

fn antiTileDy(xaS: SurfaceUv, xaK: i32) -> vec2<f32> {
    let xaC = xaK / 2;
    return select(select(xaS.dy0, xaS.dy1, xaC == 1), xaS.dy2, xaC == 2);
}

/** `sampleSurface` for an anti-tiled surface. */
fn sampleAntiTiled(xaTex: texture_2d<f32>, xaSmp: sampler, xaS: SurfaceUv, xaUv: vec2<f32>) -> vec4<f32> {
    var xaAcc = vec4<f32>(0.0);
    let xaReads = antiTileReads(xaS);
    var xaK = 0;
    loop {
        if (xaK >= xaReads) { break; }
        let xaW = antiTileWeight(xaS, xaK);
        if (xaW > 0.0) {
            xaAcc += textureSampleGrad(xaTex, xaSmp, antiTileUv(xaS, xaK, xaUv), antiTileDx(xaS, xaK), antiTileDy(xaS, xaK)) * xaW;
        }
        xaK += 1;
    }
    return xaAcc;
}
#endif

/**
 * A tangent frame for a projected chart, from screen derivatives (Schüler's cotangent frame): a
 * projection has no vertex tangents. The bitangent is NEGATED to match the engine-wide green-channel
 * convention the vertex TBN carries (chunks/modelVarying.wgsl `fillVarying`).
 */
fn chartFrame(N: vec3<f32>, dpx: vec3<f32>, dpy: vec3<f32>, dux: vec2<f32>, duy: vec2<f32>) -> mat3x3<f32> {
    let dp2perp = cross(dpy, N);
    let dp1perp = cross(N, dpx);
    let T = dp2perp * dux.x + dp1perp * duy.x;
    let B = dp2perp * dux.y + dp1perp * duy.y;
    let invmax = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
    return mat3x3<f32>(T * invmax, -B * invmax, N);
}

/** Decode one normal-map texel through `frame`. */
fn decodeNormal(texel: vec3<f32>, frame: mat3x3<f32>) -> vec3<f32> {
    return normalize(frame * normalize(normalMapDeadZone(texel * 2.0 - 1.0)));
}

/**
 * The normal-mapped world normal for a PROJECTED surface (mesh mode decodes through the vertex TBN, as
 * before). `N` is the geometric world normal, facing the viewer's side of the surface as the caller has
 * it. Triplanar decodes each chart in its own frame and blends the results.
 */
fn projectedNormal(normalMap: texture_2d<f32>, smp: sampler, s: SurfaceUv, uv: vec2<f32>,
                   N: vec3<f32>) -> vec3<f32> {
#if CLEO_EXTRAS
    if (s.antiTiled) { return projectedNormalAntiTiled(normalMap, smp, s, uv, N); }
#endif
    let f0 = chartFrame(N, s.dpx, s.dpy, s.dx0, s.dy0);
    let n0 = decodeNormal(textureSampleGrad(normalMap, smp, uv, s.dx0, s.dy0).rgb, f0);
    if (s.mode != UV_TRIPLANAR) { return n0; }
    let f1 = chartFrame(N, s.dpx, s.dpy, s.dx1, s.dy1);
    let f2 = chartFrame(N, s.dpx, s.dpy, s.dx2, s.dy2);
    let n1 = decodeNormal(textureSampleGrad(normalMap, smp, s.uv1, s.dx1, s.dy1).rgb, f1);
    let n2 = decodeNormal(textureSampleGrad(normalMap, smp, s.uv2, s.dx2, s.dy2).rgb, f2);
    return normalize(n0 * s.weights.x + n1 * s.weights.y + n2 * s.weights.z);
}

#if CLEO_EXTRAS
/**
 * `projectedNormal` for an anti-tiled surface: each read decoded in its chart's frame, then blended. The offsets
 * only translate, so a chart's frame is the same at both of its reads. One fetch written, like `sampleAntiTiled`;
 * `xa` names for the same reason.
 */
fn projectedNormalAntiTiled(xaMap: texture_2d<f32>, xaSmp: sampler, xaS: SurfaceUv, xaUv: vec2<f32>,
                            xaN: vec3<f32>) -> vec3<f32> {
    let xaF0 = chartFrame(xaN, xaS.dpx, xaS.dpy, xaS.dx0, xaS.dy0);
    var xaF1 = xaF0;
    var xaF2 = xaF0;
    if (xaS.mode == UV_TRIPLANAR) {
        xaF1 = chartFrame(xaN, xaS.dpx, xaS.dpy, xaS.dx1, xaS.dy1);
        xaF2 = chartFrame(xaN, xaS.dpx, xaS.dpy, xaS.dx2, xaS.dy2);
    }
    var xaSum = vec3<f32>(0.0);
    let xaReads = antiTileReads(xaS);
    var xaK = 0;
    loop {
        if (xaK >= xaReads) { break; }
        let xaW = antiTileWeight(xaS, xaK);
        if (xaW > 0.0) {
            let xaTexel = textureSampleGrad(xaMap, xaSmp, antiTileUv(xaS, xaK, xaUv), antiTileDx(xaS, xaK), antiTileDy(xaS, xaK)).rgb;
            let xaC = xaK / 2;
            var xaFrame = xaF0;
            if (xaC == 1) { xaFrame = xaF1; } else if (xaC == 2) { xaFrame = xaF2; }
            xaSum += decodeNormal(xaTexel, xaFrame) * xaW;
        }
        xaK += 1;
    }
    return normalize(xaSum);
}
#endif
