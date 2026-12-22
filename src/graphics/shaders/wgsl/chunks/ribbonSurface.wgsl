// What a ribbon's fragment is before any light: its colour (linear) and coverage, from its vertex colour, texture,
// dashes and soft edges. ribbon.wgsl and ribbonLit.wgsl. The including program declares the texture at group 0.

struct RibbonShade {
    /** x opacity, y brightness, z edge softness 0..1, w the frame's pre-exposure (0 reads as 1). */
    u_ribbonLook: vec4<f32>,
    /** x 1 = textured, y metres a tiled texture repeats over (0 = stretched), z how far it has slid. */
    u_ribbonTexture: vec4<f32>,
    /** x dash, y gap, z offset, metres; x 0 = solid. */
    u_ribbonDash: vec4<f32>,
};
@group(1) @binding(1) var<uniform> u_shade: RibbonShade;

fn ribbonTexCoord(uv: vec3<f32>) -> vec2<f32> {
    let tile = u_shade.u_ribbonTexture.y;
    let along = select(uv.y, uv.x / max(tile, 1e-6), tile > 0.0);
    return vec2<f32>(along - u_shade.u_ribbonTexture.z, uv.z);
}

fn ribbonSurface(uv: vec3<f32>, tint: vec4<f32>, texel: vec4<f32>) -> vec4<f32> {
    var color = toLinear(tint.rgb);
    var alpha = tint.a * u_shade.u_ribbonLook.x;
    if (u_shade.u_ribbonTexture.x > 0.5) {
        color *= toLinear(texel.rgb);
        alpha *= texel.a;
    }
    let dash = u_shade.u_ribbonDash;
    if (dash.x > 0.0) {
        let period = dash.x + dash.y;
        if (fract((uv.x + dash.z) / period) * period > dash.x) { alpha = 0.0; }
    }
    let softness = u_shade.u_ribbonLook.z;
    if (softness > 0.0) { alpha *= smoothstep(0.0, softness, 1.0 - abs(uv.z * 2.0 - 1.0)); }
    return vec4<f32>(color, alpha);
}

fn ribbonPreExposure() -> f32 { return select(1.0, u_shade.u_ribbonLook.w, u_shade.u_ribbonLook.w > 0.0); }
