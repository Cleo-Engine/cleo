// A froxel grid stored as a 2D atlas (render/volumetricFog.ts, render/transparentFog.ts): W x H screen tiles,
// N view-depth slices spaced exponentially from `near` to `far`, the slices laid out `cols` to a row. The
// grid's shape is passed in, so the volumetric fog's own passes and every shader that reads a fog atlas
// (render/transparentFog.ts's, through chunks/transparentFog.wgsl) share one definition of it.
//
// Every local is prefixed (`fx`): forward programs include this chunk, and naga's GLSL namer is module-wide,
// so a plain name here would rename a vertex-stage identifier of the same name.

/** The slice coordinate of view depth `fxDepth` (0 = the near plane, `fxSlices` = the far one). */
fn froxelSliceOf(fxDepth: f32, fxNear: f32, fxFar: f32, fxSlices: f32) -> f32 {
    return log(max(fxDepth, fxNear) / fxNear) / log(fxFar / fxNear) * fxSlices;
}

/**
 * A froxel atlas read at screen `fxUv` and slice coordinate `fxZ` (texel centres at s + 0.5): bilinear within
 * a slice (inset half a texel so it never bleeds into the neighbouring slice's tile) and linear between two
 * slices. `fxGrid` is W, H, N, slices per row. Explicit LOD, so it is legal anywhere.
 */
fn froxelSampleAtlas(fxAtlas: texture_2d<f32>, fxSampler: sampler, fxUv: vec2<f32>, fxZ: f32,
                     fxGrid: vec4<f32>) -> vec4<f32> {
    let fxN = fxGrid.z;
    let fxZc = clamp(fxZ - 0.5, 0.0, fxN - 1.0);
    let fxS0 = floor(fxZc);
    let fxS1 = min(fxS0 + 1.0, fxN - 1.0);
    let fxF = fxZc - fxS0;
    let fxSize = vec2<f32>(textureDimensions(fxAtlas, 0));
    let fxTiles = fxGrid.xy;
    let fxLocal = clamp(fxUv * fxTiles, vec2<f32>(0.5), fxTiles - 0.5);
    let fxCols = fxGrid.w;
    let fxT0 = vec2<f32>(fxS0 % fxCols, floor(fxS0 / fxCols)) * fxTiles;
    let fxT1 = vec2<f32>(fxS1 % fxCols, floor(fxS1 / fxCols)) * fxTiles;
    let fxA = textureSampleLevel(fxAtlas, fxSampler, (fxT0 + fxLocal) / fxSize, 0.0);
    let fxB = textureSampleLevel(fxAtlas, fxSampler, (fxT1 + fxLocal) / fxSize, 0.0);
    return mix(fxA, fxB, fxF);
}
