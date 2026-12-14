// ANTI-TILING (Quilez, "texture repetition", technique 3): hide the grid a repeated texture shows across a big
// surface. The surface is cut into regions a few repeats wide by a low-frequency noise; each region reads the
// texture at a pseudo-random offset of its own, and neighbouring regions blend across a soft band. Translation
// only - no rotation - so a tangent-space normal map stays valid as it is.
//
// Shared by the landscape's layer stack (chunks/terrainStack.wgsl) and a material's box and triplanar
// projections (chunks/uvProjection.wgsl, in the `extras` programs only). #include does not de-duplicate: the
// two must never meet in one program, and do not, as no terrain program is an `extras` one.
//
// Its noise is its own, though it is the same maths as terrainStack.wgsl's `valueNoise`: that one mirrors a
// CPU function for the paint rules, and this one has to exist in programs that never include the stack.

/** Hoskins' hash without sine, as terrainStack.wgsl's `hash12`. */
fn antiTileHash(p: vec2<f32>) -> f32 {
    var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

/** Smooth value noise, as terrainStack.wgsl's `valueNoise`. */
fn antiTileNoise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = p - i;
    let u = f * f * (3.0 - 2.0 * f);
    let a = antiTileHash(i);
    let b = antiTileHash(i + vec2<f32>(1.0, 0.0));
    let c = antiTileHash(i + vec2<f32>(0.0, 1.0));
    let d = antiTileHash(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/** A region's two reads: offsets in repeats, and how far the result is toward the second. */
struct AntiTile {
    offA: vec2<f32>,
    offB: vec2<f32>,
    t: f32,
    on: bool,
};

/**
 * The anti-tiling at `uv` (in repeats). `strength` 0..1 scales the offsets, up to one whole repeat; 0 is off,
 * a plain single read. Takes no derivatives: callable anywhere.
 */
fn antiTileOf(uv: vec2<f32>, strength: f32) -> AntiTile {
    if (strength <= 0.0) { return AntiTile(vec2<f32>(0.0), vec2<f32>(0.0), 0.0, false); }
    // One region every few repeats; the index walks a pseudo-random path between them.
    let k = antiTileNoise(uv * 0.35) * 8.0;
    let i = floor(k);
    let f = k - i;
    let offA = sin(vec2<f32>(3.0, 7.0) * i) * strength;
    let offB = sin(vec2<f32>(3.0, 7.0) * (i + 1.0)) * strength;
    return AntiTile(offA, offB, smoothstep(0.2, 0.8, f), true);
}
