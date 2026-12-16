// A Gaussian Splats node's colours as seen from where the camera is now (render/splats.ts): one texel per splat,
// its base colour plus what its spherical harmonics add toward the eye, written into the texture the splat draw
// reads its colour from (splatDraw.wgsl). Run when the view has moved enough to change them, with the sort; a
// capture with no harmonics skips it and draws its base colours.
//
// The harmonics stay in the frame the file had: the direction is turned into it (u_shBasis) before they are read.
// The bands are evaluated written out, never in a loop: the same functions as src/splats/sh.ts, which the tests
// check against.

struct SplatColorUniforms {
    u_eye: vec4<f32>,            // the eye in the splats' local frame; w = the highest degree drawn
    u_shBasis0: vec4<f32>,       // local direction -> the file's frame, column 0 (xyz)
    u_shBasis1: vec4<f32>,
    u_shBasis2: vec4<f32>,
    u_layout: vec4<f32>,         // the data textures' width, splats, harmonic texels a splat, 0
    u_band1: vec4<f32>,          // band 1's range: min, max - min; band 2's: min, max - min
    u_band3: vec4<f32>,          // band 3's range: min, max - min; 0, 0
};
@group(1) @binding(0) var<uniform> u_shade: SplatColorUniforms;

@group(0) @binding(0) var u_centres_texture: texture_2d<f32>;
@group(0) @binding(1) var u_colour_texture: texture_2d<f32>;       // rgba8: base colour (display-encoded), opacity
@group(0) @binding(2) var u_harmonics_texture: texture_2d<f32>;    // rgba8: the harmonics, quantized per band

struct ColorVaryings {
    @builtin(position) position: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32) -> ColorVaryings {
    // One triangle over the whole target.
    let x = f32((vertexIndex << 1u) & 2u);
    let y = f32(vertexIndex & 2u);
    var out: ColorVaryings;
    out.position = vec4<f32>(x * 2.0 - 1.0, y * 2.0 - 1.0, 0.0, 1.0);
    return out;
}

fn shTexel(t: u32) -> vec4<f32> {
    let width = u32(u_shade.u_layout.x);
    return textureLoad(u_harmonics_texture, vec2<i32>(i32(t % width), i32(t / width)), 0);
}

@fragment
fn fs_main(in: ColorVaryings) -> @location(0) vec4<f32> {
    let width = u32(u_shade.u_layout.x);
    let texel = vec2<i32>(in.position.xy);
    let i = u32(texel.y) * width + u32(texel.x);
    if (f32(i) >= u_shade.u_layout.y) { return vec4<f32>(0.0); }
    let centre = textureLoad(u_centres_texture, texel, 0);
    let base = textureLoad(u_colour_texture, texel, 0).rgb;
    let degree = i32(u_shade.u_eye.w + 0.5);
    if (degree <= 0) { return vec4<f32>(base, 1.0); }

    let basis = mat3x3<f32>(u_shade.u_shBasis0.xyz, u_shade.u_shBasis1.xyz, u_shade.u_shBasis2.xyz);
    let dir = normalize(basis * (centre.xyz - u_shade.u_eye.xyz));
    let x = dir.x;
    let y = dir.y;
    let z = dir.z;

    // The harmonic bytes: coefficient k (1..15), channel c at byte (k-1)*3 + c, four bytes a texel.
    let n = u32(u_shade.u_layout.z);
    let first = i * n;
    var h: array<vec4<f32>, 12>;
    for (var k = 0u; k < n; k++) { h[k] = shTexel(first + k); }
    // 45 bytes as 15 coefficients of three channels.
    var b: array<f32, 48>;
    for (var k = 0u; k < 12u; k++) {
        b[k * 4u] = h[k].x; b[k * 4u + 1u] = h[k].y; b[k * 4u + 2u] = h[k].z; b[k * 4u + 3u] = h[k].w;
    }
    let lo1 = u_shade.u_band1.x; let span1 = u_shade.u_band1.y;
    let lo2 = u_shade.u_band1.z; let span2 = u_shade.u_band1.w;
    let lo3 = u_shade.u_band3.x; let span3 = u_shade.u_band3.y;

    var colour = base;
    // Band 1.
    let s1 = vec3<f32>(b[0], b[1], b[2]) * span1 + lo1;
    let s2 = vec3<f32>(b[3], b[4], b[5]) * span1 + lo1;
    let s3 = vec3<f32>(b[6], b[7], b[8]) * span1 + lo1;
    colour += -0.4886025119029199 * y * s1 + 0.4886025119029199 * z * s2 - 0.4886025119029199 * x * s3;
    if (degree >= 2) {
        let xx = x * x; let yy = y * y; let zz = z * z;
        let xy = x * y; let yz = y * z; let xz = x * z;
        let s4 = vec3<f32>(b[9], b[10], b[11]) * span2 + lo2;
        let s5 = vec3<f32>(b[12], b[13], b[14]) * span2 + lo2;
        let s6 = vec3<f32>(b[15], b[16], b[17]) * span2 + lo2;
        let s7 = vec3<f32>(b[18], b[19], b[20]) * span2 + lo2;
        let s8 = vec3<f32>(b[21], b[22], b[23]) * span2 + lo2;
        colour += 1.0925484305920792 * xy * s4
                - 1.0925484305920792 * yz * s5
                + 0.31539156525252005 * (2.0 * zz - xx - yy) * s6
                - 1.0925484305920792 * xz * s7
                + 0.5462742152960396 * (xx - yy) * s8;
        if (degree >= 3) {
            let s9 = vec3<f32>(b[24], b[25], b[26]) * span3 + lo3;
            let s10 = vec3<f32>(b[27], b[28], b[29]) * span3 + lo3;
            let s11 = vec3<f32>(b[30], b[31], b[32]) * span3 + lo3;
            let s12 = vec3<f32>(b[33], b[34], b[35]) * span3 + lo3;
            let s13 = vec3<f32>(b[36], b[37], b[38]) * span3 + lo3;
            let s14 = vec3<f32>(b[39], b[40], b[41]) * span3 + lo3;
            let s15 = vec3<f32>(b[42], b[43], b[44]) * span3 + lo3;
            colour += -0.5900435899266435 * y * (3.0 * xx - yy) * s9
                    + 2.890611442640554 * xy * z * s10
                    - 0.4570457994644658 * y * (4.0 * zz - xx - yy) * s11
                    + 0.3731763325901154 * z * (2.0 * zz - 3.0 * xx - 3.0 * yy) * s12
                    - 0.4570457994644658 * x * (4.0 * zz - xx - yy) * s13
                    + 1.445305721320277 * z * (xx - yy) * s14
                    - 0.5900435899266435 * x * (xx - 3.0 * yy) * s15;
        }
    }
    return vec4<f32>(max(colour, vec3<f32>(0.0)), 1.0);
}
