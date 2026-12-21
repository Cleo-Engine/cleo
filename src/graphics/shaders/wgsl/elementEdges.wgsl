// Element Model edges, first half (render/elementEdges.ts): the surfaces of an Element Model's batches and ghosts,
// written into the edge buffer for elementEdgesPost.wgsl to find their edges in.
//
// Target 0 (rgba16float): the surface's face normal in view space, octahedral (rg), its distance from the eye (b), and
// what it is (a: 1 a ghost, 0.5 a solid element; the buffer is cleared to 0). Target 1: the colour and opacity its
// edges are drawn in, the node's own.
//
// POSITION and the element states only (graphics/elementStates.ts, in a buffer of their own), as outline.wgsl
// explains: these are batches built for whatever material program they have, and a vertex stage may only ask for what
// every layout carries. The face normal comes from the screen derivatives of the
// view-space position instead, which is also what an edge between two faces is about: the faces, not the smoothed
// vertex normals.

#include "./chunks/elementState.wgsl"

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) viewPos: vec3<f32>,
};

struct EdgeTransform {
    u_model: mat4x4<f32>,
    u_view: mat4x4<f32>,
    u_projection: mat4x4<f32>,
    // x: which of the batch's elements this draw is for (1 the solid ones, 2 the ghosts: chunks/elementState.wgsl).
    // Here rather than in EdgeUniforms: a block one stage reads only, or WebGL2 cannot link the two stages' copies.
    u_edgePass: vec4<f32>,
};
@group(1) @binding(0) var<uniform> u_transform: EdgeTransform;

struct EdgeUniforms {
    // The edge colour (rgb, linear 0..1) and its opacity (a).
    u_edgeColor: vec4<f32>,
    // x: what the surface is (1 a ghost, 0.5 solid).
    u_edgeClass: vec4<f32>,
};
@group(1) @binding(1) var<uniform> u_edge: EdgeUniforms;

@vertex
fn vs_main(@location(0) position: vec3<f32>, @location(6) elementState: vec4<f32>) -> VertexOutput {
    var out: VertexOutput;
    let view = u_transform.u_view * u_transform.u_model * vec4<f32>(position, 1.0);
    out.viewPos = view.xyz;
    out.position = u_transform.u_projection * view;
    // The batch's elements this draw is not for (hidden, or of the other class) leave no surface.
    if (!elementKept(elementState, u32(u_transform.u_edgePass.x + 0.5))) { out.position = ELEMENT_CULLED; }
    return out;
}

/** A unit vector folded onto the octahedron and flattened to -1..1 (two values instead of three). */
fn octEncode(n: vec3<f32>) -> vec2<f32> {
    let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
    if (n.z >= 0.0) { return p; }
    return (vec2<f32>(1.0) - abs(p.yx)) * select(vec2<f32>(-1.0), vec2<f32>(1.0), p >= vec2<f32>(0.0));
}

struct FragmentOutput {
    @location(0) data: vec4<f32>,
    @location(1) color: vec4<f32>,
};

@fragment
fn fs_main(in: VertexOutput) -> FragmentOutput {
    var n = normalize(cross(dpdx(in.viewPos), dpdy(in.viewPos)));
    // Facing the eye, whichever way the triangle winds: a crease is the angle between faces, not their sides.
    if (dot(n, in.viewPos) > 0.0) { n = -n; }
    var out: FragmentOutput;
    out.data = vec4<f32>(octEncode(n), length(in.viewPos), u_edge.u_edgeClass.x);
    out.color = u_edge.u_edgeColor;
    return out;
}
