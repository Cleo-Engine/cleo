// The SkyAtmosphere node's height fog, as functions of its parameters: how much fog lies along a view ray, and
// which way to look up its colour. Shared by the fullscreen pass that fogs the opaque scene (skyFog.wgsl) and
// the one that bakes the same fog for the transparents (transparentFogBuild.wgsl, render/transparentFog.ts),
// so a glass pane and the wall behind it are fogged by one formula.

/** How far a sky pixel's ray runs through the fog, in metres. Far enough to saturate any fog worth having. */
const SKY_RAY: f32 = 20000.0;
/** Depth, in metres, of the layer uniform fog is taken to fill above the viewer when fogging the sky. */
const UNIFORM_SKY_DEPTH: f32 = 200.0;
/** How far above the horizon the fog colour is read: just clear of the ground tint below it. */
const HORIZON_LIFT: f32 = 0.06;

/**
 * Fog optical depth along `y(t) = y0 + vy * t` for t in [ta, tb]: `density` at and below `h`, times
 * exp(-k * (y - h)) above it. Split where the ray crosses the fog height, with the part above integrated in
 * closed form (written as a difference of two exponentials that are each at most 1, so a long ray far above
 * the fog cannot overflow).
 */
fn skyFogOpticalDepth(density: f32, k: f32, h: f32, y0: f32, vy: f32, ta: f32, tb: f32) -> f32 {
    if (tb <= ta) { return 0.0; }
    if (k <= 0.0) { return density * (tb - ta); }

    let ya = y0 + vy * ta;
    let yb = y0 + vy * tb;
    if (ya <= h && yb <= h) { return density * (tb - ta); }

    var a = ta;
    var b = tb;
    var below = 0.0;
    if (abs(vy) > 1e-6) {
        let th = (h - y0) / vy;
        if (ya < h) { below = th - ta; a = th; }        // rises out of the fog layer at th
        else if (yb < h) { below = tb - th; b = th; }   // sinks into it at th
    }

    let ea = k * (y0 + vy * a - h);   // >= 0: [a, b] lies at or above the fog height
    let eb = k * (y0 + vy * b - h);
    var above: f32;
    if (abs(eb - ea) < 1e-4) { above = exp(-ea) * (b - a); }
    else { above = (exp(-ea) - exp(-eb)) / (k * vy); }
    return density * (max(below, 0.0) + max(above, 0.0));
}

/**
 * The fog's optical depth from the viewer (height `y0`) along unit `viewDir` for `dist` metres, the fog
 * starting `start` metres out. A sky ray under uniform fog (`k` 0) takes a layer `UNIFORM_SKY_DEPTH` deep:
 * uniform fog would otherwise fill every sky ray completely.
 */
fn skyFogTau(density: f32, start: f32, h: f32, k: f32, y0: f32, viewDir: vec3<f32>, dist: f32, isSky: bool) -> f32 {
    let fogFrom = max(start, 0.0);
    if (isSky && k <= 0.0) {
        let len = select(SKY_RAY, min(SKY_RAY, UNIFORM_SKY_DEPTH / max(viewDir.y, 1e-3)), viewDir.y > 1e-3);
        return density * max(0.0, len - fogFrom);
    }
    return skyFogOpticalDepth(density, k, h, y0, viewDir.y, min(fogFrom, dist), dist);
}

/**
 * Where to read the fog's colour for a ray along `viewDir`: the atmosphere's horizon in its compass direction
 * (straight up or down has none; any heading will do there).
 */
fn skyFogHorizonDir(viewDir: vec3<f32>) -> vec3<f32> {
    let level = vec2<f32>(viewDir.x, viewDir.z);
    let levelLen = length(level);
    let heading = select(vec2<f32>(1.0, 0.0), level / levelLen, levelLen > 1e-4);
    return normalize(vec3<f32>(heading.x, HORIZON_LIFT, heading.y));
}
