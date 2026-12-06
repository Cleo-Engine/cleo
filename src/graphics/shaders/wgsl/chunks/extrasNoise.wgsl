// Value noise for the material extras (chunks/materialExtras.wgsl): Cover's breakup and Dissolve's holes.
//
// Shared with the cutout SHADOW programs (shadowMap*Cutout.wgsl): a dissolving surface's shadow has to lose
// exactly the texels the surface does, so both evaluate `extrasDissolveAt` from this one file, on the same
// object-space position (position x node scale, chunks/modelVarying.wgsl `objPos`). ALU only, no
// derivatives: safe anywhere in a fragment stage, under any branch.

/** A hash of a lattice point, 0..1. Built from `fract` rather than `sin`, so a large coordinate keeps its precision. */
fn extrasHash3(exP: vec3<f32>) -> f32 {
    let exQ = fract(exP * 0.3183099 + vec3<f32>(0.1, 0.17, 0.13)) * 17.0;
    return fract(exQ.x * exQ.y * exQ.z * (exQ.x + exQ.y + exQ.z));
}

/** Smooth value noise, 0..1. */
fn extrasValueNoise3(exP: vec3<f32>) -> f32 {
    let exI = floor(exP);
    let exF = fract(exP);
    let exU = exF * exF * (3.0 - 2.0 * exF);
    let exA = mix(extrasHash3(exI), extrasHash3(exI + vec3<f32>(1.0, 0.0, 0.0)), exU.x);
    let exB = mix(extrasHash3(exI + vec3<f32>(0.0, 1.0, 0.0)), extrasHash3(exI + vec3<f32>(1.0, 1.0, 0.0)), exU.x);
    let exC = mix(extrasHash3(exI + vec3<f32>(0.0, 0.0, 1.0)), extrasHash3(exI + vec3<f32>(1.0, 0.0, 1.0)), exU.x);
    let exD = mix(extrasHash3(exI + vec3<f32>(0.0, 1.0, 1.0)), extrasHash3(exI + vec3<f32>(1.0, 1.0, 1.0)), exU.x);
    return mix(mix(exA, exB, exU.y), mix(exC, exD, exU.y), exU.z);
}

/** Two octaves of it, 0..1: broad shapes with a ragged edge. */
fn extrasNoise(exP: vec3<f32>) -> f32 {
    return extrasValueNoise3(exP) * 0.65 + extrasValueNoise3(exP * 2.31 + vec3<f32>(17.0, 5.0, 11.0)) * 0.35;
}

/**
 * The Dissolve extra at `objPos`: negative where the surface is gone, else how deep into the glowing band
 * along a hole's edge it lies (1 at the edge, 0 a band's width in). `amount` 0 keeps everything (the band
 * sits below the noise's range), 1 removes everything.
 */
fn extrasDissolveAt(exObjPos: vec3<f32>, exAmount: f32, exScale: f32, exWidth: f32) -> f32 {
    // Stretched to fill 0..1: two octaves of value noise gather around 0.5, so an amount of 0.3 used to open
    // almost nothing and 0.7 almost everything. Stretched, the amount reads roughly as the share that is gone.
    let exN = clamp((extrasNoise(exObjPos / max(exScale, 1e-3)) - 0.22) / 0.56, 0.0, 1.0);
    let exW = max(exWidth, 0.0);
    // Past 1 at amount 1, so even the texels the stretch clamped to 1 are gone.
    let exCut = mix(-exW, 1.001, clamp(exAmount, 0.0, 1.0));
    if (exN < exCut) { return -1.0; }
    if (exW <= 1e-5) { return 0.0; }
    return 1.0 - clamp((exN - exCut) / exW, 0.0, 1.0);
}
