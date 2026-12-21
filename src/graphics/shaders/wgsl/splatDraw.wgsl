// A Gaussian Splats node's splats (render/splats.ts): one instance per splat, in the back to front order the sort
// worker last gave (an instance attribute: the splat's index), six vertices each.
//
// The vertex stage reads the splat out of the data textures by index (src/splats/container.ts for what they hold),
// projects its 3D covariance through the view into a 2D ellipse on screen (the Jacobian of the perspective at the
// splat, plus a third of a pixel so nothing is thinner than a pixel), and spans a quad along the ellipse's axes out to
// three standard deviations. The fragment stage is the Gaussian over that quad, premultiplied, blended over what is
// behind it; the depth is tested against the solid scene and never written.

struct SplatVertexUniforms {
    u_viewProj: mat4x4<f32>,     // the raster projection, backend clip convention
    u_viewModel: mat4x4<f32>,    // the splats' local frame -> view
    u_model: mat4x4<f32>,        // the splats' local frame -> world
    u_focal: vec4<f32>,          // focal length x, y (px), orthographic (1), splat scale
    u_viewport: vec4<f32>,       // width, height (px), the data textures' width, splats
    u_params: vec4<f32>,         // least opacity drawn, brightness, the view's tan(fov/2) x, y
    u_cropMin: vec4<f32>,        // xyz (local), w = 1 when the crop is on
    u_cropMax: vec4<f32>,
    u_mode: vec4<f32>,           // x = 1: antialiased (a splat's opacity spread over the pixel it is widened to); 0, 0, 0
};
@group(1) @binding(0) var<uniform> u_splat: SplatVertexUniforms;

struct SplatFragmentUniforms {
    u_splatFrag: vec4<f32>,      // pre-exposure, 0, 0, 0
};
@group(1) @binding(1) var<uniform> u_splatF: SplatFragmentUniforms;

@group(0) @binding(0) var u_centres_texture: texture_2d<f32>;      // rgba32f: x, y, z, opacity
@group(0) @binding(1) var u_covariance_texture: texture_2d<f32>;   // rgba16f, two texels a splat: xx xy xz yy | yz zz
@group(0) @binding(2) var u_colour_texture: texture_2d<f32>;       // the colour (display-encoded): base, or view-resolved

struct SplatVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) color: vec3<f32>,     // linear
    @location(1) local: vec2<f32>,     // standard deviations along the ellipse's axes
    @location(2) opacity: f32,
};

fn splatTexel(i: u32) -> vec2<i32> {
    let width = u32(u_splat.u_viewport.z);
    return vec2<i32>(i32(i % width), i32(i / width));
}

fn splatSrgbToLinear(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn splatDropped() -> SplatVaryings {
    var out: SplatVaryings;
    out.position = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.color = vec3<f32>(0.0);
    out.local = vec2<f32>(0.0);
    out.opacity = 0.0;
    return out;
}

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32, @location(0) index: u32) -> SplatVaryings {
    if (f32(index) >= u_splat.u_viewport.w) { return splatDropped(); }
    let centre = textureLoad(u_centres_texture, splatTexel(index), 0);
    if (centre.w < u_splat.u_params.x) { return splatDropped(); }
    if (u_splat.u_cropMin.w > 0.5) {
        if (any(centre.xyz < u_splat.u_cropMin.xyz) || any(centre.xyz > u_splat.u_cropMax.xyz)) { return splatDropped(); }
    }
    let viewPos = (u_splat.u_viewModel * vec4<f32>(centre.xyz, 1.0)).xyz;
    let orthographic = u_splat.u_focal.z > 0.5;
    if (!orthographic && viewPos.z > -0.02) { return splatDropped(); }

    let c0 = textureLoad(u_covariance_texture, splatTexel(index * 2u), 0);
    let c1 = textureLoad(u_covariance_texture, splatTexel(index * 2u + 1u), 0);
    let s2 = u_splat.u_focal.w * u_splat.u_focal.w;
    let sigma = mat3x3<f32>(
        vec3<f32>(c0.x, c0.y, c0.z),
        vec3<f32>(c0.y, c0.w, c1.x),
        vec3<f32>(c0.z, c1.x, c1.y)) * s2;
    let t = mat3x3<f32>(u_splat.u_viewModel[0].xyz, u_splat.u_viewModel[1].xyz, u_splat.u_viewModel[2].xyz);
    let viewSigma = t * sigma * transpose(t);

    let fx = u_splat.u_focal.x;
    let fy = u_splat.u_focal.y;
    var j: mat3x3<f32>;
    if (orthographic) {
        j = mat3x3<f32>(vec3<f32>(fx, 0.0, 0.0), vec3<f32>(0.0, fy, 0.0), vec3<f32>(0.0, 0.0, 0.0));
    } else {
        let z = -viewPos.z;
        // Kept a little inside the view: a splat far off its edge projects into a needle.
        let limX = 1.3 * u_splat.u_params.z;
        let limY = 1.3 * u_splat.u_params.w;
        let x = clamp(viewPos.x / z, -limX, limX) * z;
        let y = clamp(viewPos.y / z, -limY, limY) * z;
        j = mat3x3<f32>(
            vec3<f32>(fx / z, 0.0, 0.0),
            vec3<f32>(0.0, fy / z, 0.0),
            vec3<f32>(fx * x / (z * z), fy * y / (z * z), 0.0));
    }
    let screen = j * viewSigma * transpose(j);
    // Nothing thinner than a third of a pixel. An antialiased capture keeps what the splat covers instead: widened,
    // its opacity falls by as much as its area grew.
    let a0 = screen[0][0];
    let d0 = screen[1][1];
    let b = screen[1][0];
    let a = a0 + 0.3;
    let d = d0 + 0.3;
    var opacity = centre.w;
    if (u_splat.u_mode.x > 0.5) {
        opacity = opacity * sqrt(max(a0 * d0 - b * b, 0.0) / max(a * d - b * b, 1e-12));
    }

    // The ellipse's axes: the 2x2 covariance's eigenvectors, as long as three standard deviations.
    let mid = 0.5 * (a + d);
    let radius = length(vec2<f32>(0.5 * (a - d), b));
    let l1 = mid + radius;
    let l2 = max(mid - radius, 0.1);
    var axis = vec2<f32>(b, l1 - a);
    if (dot(axis, axis) < 1e-12) { axis = vec2<f32>(1.0, 0.0); }
    axis = normalize(axis);
    let r1 = min(3.0 * sqrt(l1), 2048.0);
    let r2 = min(3.0 * sqrt(l2), 2048.0);

    // Two triangles: (0,1,2) (0,2,3) over the corners (-1,-1) (1,-1) (1,1) (-1,1).
    var corners = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0));
    let corner = corners[vertexIndex % 6u];
    let offsetPx = corner.x * axis * r1 + corner.y * vec2<f32>(-axis.y, axis.x) * r2;

    let clip = u_splat.u_viewProj * (u_splat.u_model * vec4<f32>(centre.xyz, 1.0));
    var out: SplatVaryings;
    out.position = vec4<f32>(clip.xy + offsetPx * 2.0 / u_splat.u_viewport.xy * clip.w, clip.z, clip.w);
    out.local = corner * 3.0;
    out.opacity = opacity;
    let colour = textureLoad(u_colour_texture, splatTexel(index), 0).rgb;
    out.color = splatSrgbToLinear(max(colour, vec3<f32>(0.0))) * u_splat.u_params.y;
    return out;
}

@fragment
fn fs_main(in: SplatVaryings) -> @location(0) vec4<f32> {
    let r2 = dot(in.local, in.local);
    if (r2 > 9.0) { discard; }
    let alpha = min(in.opacity * exp(-0.5 * r2), 0.999);
    if (alpha < 1.0 / 255.0) { discard; }
    return vec4<f32>(min(in.color * u_splatF.u_splatFrag.x, vec3<f32>(32768.0)) * alpha, alpha);
}
