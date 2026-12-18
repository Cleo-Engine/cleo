// Element Model edges, second half (render/elementEdges.ts): the edges of what elementEdges.wgsl wrote, one pixel
// wide, over the scene. Lines drawn as lines (a `line-list` wireframe) show every triangle of a mesh and are as thick
// as the device makes them; these are found in the image instead, so they are exactly one pixel at any resolution and
// only where the shape has an edge: its outline against what is behind it, a step in depth, or a fold between faces.
//
// Each edge is drawn on the NEARER side of it only (the pixel on the surface in front), and a fold on one side of it
// (the pixel left of it, or above), so no edge is two pixels wide. A surface the opaque scene hides (a ghost behind a
// wall) draws no edge.

#include "./chunks/fullscreen.wgsl"

@group(0) @binding(0) var u_edgeData_texture: texture_2d<f32>;     // rg octahedral normal, b distance, a class
@group(0) @binding(1) var u_edgeData_sampler: sampler;
@group(0) @binding(2) var u_edgeColor_texture: texture_2d<f32>;    // the edge colour (rgb) and opacity (a)
@group(0) @binding(3) var u_edgeColor_sampler: sampler;
@group(0) @binding(4) var u_sceneDepth_texture: texture_depth_2d;  // the opaque depth snapshot
@group(0) @binding(5) var u_sceneDepth_sampler: sampler;

struct EdgePostUniforms {
    u_invViewProj: mat4x4<f32>,
    // xyz the eye (world), w unused.
    u_eye: vec4<f32>,
    // xy one texel (uv); z the cosine below which two faces make a fold; w the share of the distance a step in
    // depth must exceed (beyond what the surface's own slope explains).
    u_params: vec4<f32>,
    // x pre-exposure, y the scale that keeps an unlit colour at its own brightness (1 / exposure).
    u_target: vec4<f32>,
};
@group(1) @binding(0) var<uniform> u_post: EdgePostUniforms;

fn octDecode(e: vec2<f32>) -> vec3<f32> {
    var n = vec3<f32>(e, 1.0 - abs(e.x) - abs(e.y));
    if (n.z < 0.0) {
        let folded = (vec2<f32>(1.0) - abs(n.yx)) * select(vec2<f32>(-1.0), vec2<f32>(1.0), n.xy >= vec2<f32>(0.0));
        n = vec3<f32>(folded, n.z);
    }
    return normalize(n);
}

fn dataAt(uv: vec2<f32>) -> vec4<f32> {
    return textureSampleLevel(u_edgeData_texture, u_edgeData_sampler, uv, 0.0);
}

/** How strongly the step from `c` (this pixel) to `n` (a neighbour), with `o` the neighbour on the other side, is an edge here. */
fn stepEdge(c: vec4<f32>, n: vec4<f32>, o: vec4<f32>) -> f32 {
    // Its outline: nothing of an element there.
    if (n.a <= 0.0) { return 1.0; }
    // A step in depth, drawn on the nearer side: farther than this surface's slope (read from the other side) explains.
    let slope = select(abs(c.b - o.b), 0.0, o.a <= 0.0);
    let allowed = c.b * u_post.u_params.w + slope * 1.5;
    return smoothstep(allowed, allowed * 2.0, n.b - c.b);
}

/** How strongly this pixel and the neighbour `n` lie on two faces folded against each other. */
fn foldEdge(c: vec4<f32>, n: vec4<f32>) -> f32 {
    if (n.a <= 0.0) { return 0.0; }
    let d = dot(octDecode(c.rg), octDecode(n.rg));
    let k = u_post.u_params.z;
    return 1.0 - smoothstep(k - 0.05, k + 0.02, d);
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let c = dataAt(in.uv);
    if (c.a <= 0.0) { return vec4<f32>(0.0); }

    // Hidden by the opaque scene: a surface farther than what the depth snapshot holds here.
    let depth = textureSampleLevel(u_sceneDepth_texture, u_sceneDepth_sampler, in.uv, 0);
    if (depth < 1.0) {
        let w = u_post.u_invViewProj * vec4<f32>(in.uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        let sceneDistance = length(w.xyz / w.w - u_post.u_eye.xyz);
        if (c.b > sceneDistance * 1.01 + 0.02) { return vec4<f32>(0.0); }
    }

    let t = u_post.u_params.xy;
    let l = dataAt(in.uv - vec2<f32>(t.x, 0.0));
    let r = dataAt(in.uv + vec2<f32>(t.x, 0.0));
    let u = dataAt(in.uv - vec2<f32>(0.0, t.y));
    let d = dataAt(in.uv + vec2<f32>(0.0, t.y));
    var edge = max(max(stepEdge(c, l, r), stepEdge(c, r, l)), max(stepEdge(c, u, d), stepEdge(c, d, u)));
    // A fold, on one side of it.
    edge = max(edge, max(foldEdge(c, r), foldEdge(c, d)));
    if (edge <= 0.0) { return vec4<f32>(0.0); }

    let color = textureSampleLevel(u_edgeColor_texture, u_edgeColor_sampler, in.uv, 0.0);
    let a = clamp(edge * color.a, 0.0, 1.0);
    // Premultiplied, at its own brightness whatever the exposure (as an unlit sprite is).
    return vec4<f32>(color.rgb * u_post.u_target.x * u_post.u_target.y * a, a);
}
