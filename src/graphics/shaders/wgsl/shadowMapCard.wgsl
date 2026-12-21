// Depth-only pass that casts a sprite effect's shadow into the sun's cascades (render/shadows.ts `_drawShadowCards`):
// its flipbook frame on one card turned to the light, as particles/spriteEffectShadow.ts builds it on the CPU.
//
// The card casts where the frame is dense: its coverage (the atlas's alpha, times the effect's opacity) against one
// threshold. The body of the plume casts whole and its haze nothing; the receivers' shadow filter softens the edge.
// No dither between the two: a shadow texel covers many pixels, and a faint puff dithered across the whole of it
// shows on the ground as a screen of dots or stripes, which no filter that size averages out. Two cells are read and
// mixed by weight: two views of a multi-view bake round the light's direction, or a frame and the next.
//
// The card passes through the effect's centre, square to the sun. The effect's own pixels behind it take the sun's
// shadow from on its plane (chunks/particleDraw.wgsl `particleSunVisibility`), so it never shades itself with this
// card, while a model nearer the sun still shades it; its self-shadow is baked into its lightmaps.

// The atlas whose alpha is the coverage. Not `u_card_*`: in GLSL ES the pair is one sampler named by its stem, and a
// sampler named as the uniform block's member below (`u_card`) fails to link.
@group(0) @binding(0) var u_coverage_texture: texture_2d<f32>;
@group(0) @binding(1) var u_coverage_sampler: sampler;

/** The coverage a texel needs to cast (see the top of this file). */
const CARD_CAST: f32 = 0.5;

struct CardDepthUniforms {
    u_lightSpace: mat4x4<f32>,
    // xyz = the card's centre (world); w = its coverage scale (the effect's opacity).
    u_cardCentre: vec4<f32>,
    // xyz = half the card across (world); w unused.
    u_cardRight: vec4<f32>,
    // xyz = half the card up (world); w = how much of the second cell.
    u_cardUp: vec4<f32>,
    // The atlas's columns and rows, the first cell, the second.
    u_cardCells: vec4<f32>,
};
@group(1) @binding(0) var<uniform> u_card: CardDepthUniforms;

struct CardDepthVarying {
    @builtin(position) position: vec4<f32>,
    // 0..1 over the card, v up (the image's up).
    @location(0) uv: vec2<f32>,
    // Varyings rather than uniforms: a block read by both stages fails to link on GLSL ES 3.0.
    @location(1) @interpolate(flat) cells: vec4<f32>,
    // x = the second cell's share, y = the coverage scale.
    @location(2) @interpolate(flat) params: vec4<f32>,
};

@vertex
fn vs_main(
    @location(0) position: vec3<f32>,
    @location(1) texCoord: vec2<f32>,
) -> CardDepthVarying {
    // The unit quad spans ±0.5: its corner, in [-1, 1].
    let corner = position.xy * 2.0;
    let world = u_card.u_cardCentre.xyz + u_card.u_cardRight.xyz * corner.x + u_card.u_cardUp.xyz * corner.y;
    var out: CardDepthVarying;
    out.position = u_card.u_lightSpace * vec4<f32>(world, 1.0);
    out.uv = texCoord;
    out.cells = u_card.u_cardCells;
    out.params = vec4<f32>(u_card.u_cardUp.w, u_card.u_cardCentre.w, 0.0, 0.0);
    return out;
}

/**
 * `uv` (0..1 in a tile, v up) in cell `cell` of the atlas, as the particle renderer reads the same atlas
 * (chunks/particleDraw.wgsl `flipbookUv`): row 0 is the image's top, which the uploaded texture holds at v = 1.
 */
fn cardCellUv(cell: f32, uv: vec2<f32>, grid: vec2<f32>) -> vec2<f32> {
    let columns = max(1.0, grid.x);
    let rows = max(1.0, grid.y);
    let column = cell - floor(cell / columns) * columns;
    let row = floor(cell / columns);
    let inside = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
    return vec2<f32>((column + inside.x) / columns, (rows - row - 1.0 + inside.y) / rows);
}

@fragment
fn fs_main(in: CardDepthVarying) {
    // Both cells, unconditionally, in uniform control flow.
    let a = textureSample(u_coverage_texture, u_coverage_sampler, cardCellUv(in.cells.z, in.uv, in.cells.xy)).a;
    let b = textureSample(u_coverage_texture, u_coverage_sampler, cardCellUv(in.cells.w, in.uv, in.cells.xy)).a;
    let coverage = mix(a, b, in.params.x) * in.params.y;
    if (coverage < CARD_CAST) { discard; }
}
