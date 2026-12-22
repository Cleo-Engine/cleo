// The vertex stage of lines, trails and 2D shapes (src/core/ribbon.ts, render/ribbons.ts): ribbon.wgsl and
// ribbonLit.wgsl.
//
// A STRIP vertex is a point of a path, the path's direction there and how far to go across and along it, in
// half-widths. It is widened HERE, in view space, square to both the path and the line of sight, so the strip turns its
// face to the camera drawing it and one buffer serves every view (split panes, a second camera). A PLACED vertex has a
// half-width of 0 and stays where it is: a blade's edges, a shape's fill.
//
// The locations are RIBBON_VERTEX_LAYOUT's (graphics/rhi/vertexLayouts.ts).

struct RibbonVaryings {
    @builtin(position) position: vec4<f32>,
    // (metres along, fraction of the whole or the texture's u, v across)
    @location(0) uv: vec3<f32>,
    @location(1) color: vec4<f32>,
    @location(2) worldPos: vec3<f32>,
    // The positive distance in front of the camera: the light grid's slice.
    @location(3) viewDepth: f32,
};

struct RibbonTransform {
    u_model: mat4x4<f32>,
    u_view: mat4x4<f32>,
    u_projection: mat4x4<f32>,
    /** The view's inverse, for a widened vertex's place in the world. */
    u_viewInverse: mat4x4<f32>,
    /** x: 0 = widths are metres, else NDC height of one pixel. y: 1 = flat in the node's XY plane. */
    u_ribbonView: vec4<f32>,
};
@group(1) @binding(0) var<uniform> u_transform: RibbonTransform;

@vertex
fn vs_main(
    @location(0) centre: vec3<f32>,
    @location(1) direction: vec3<f32>,
    @location(2) offset: vec3<f32>,
    @location(3) color: vec4<f32>,
    @location(4) texCoord: vec3<f32>,
) -> RibbonVaryings {
    let modelView = u_transform.u_view * u_transform.u_model;
    var view = modelView * vec4<f32>(centre, 1.0);
    if (offset.z > 0.0) {
        var along = (modelView * vec4<f32>(direction, 0.0)).xyz;
        along = along / max(length(along), 1e-9);
        // Perspective puts the view depth in clip w; orthographic looks the same way everywhere.
        let perspective = abs(u_transform.u_projection[2][3]) > 0.5;
        var toward = select(vec3<f32>(0.0, 0.0, 1.0), -view.xyz, perspective);
        if (u_transform.u_ribbonView.y > 0.5) { toward = (modelView * vec4<f32>(0.0, 0.0, 1.0, 0.0)).xyz; }
        var side = cross(toward, along);
        let sideLength = length(side);
        // Looked at along its own length it has no side: it is a point there anyway.
        side = select(vec3<f32>(0.0), side / max(sideLength, 1e-9), sideLength > 1e-7);
        var half = offset.z;
        if (u_transform.u_ribbonView.x > 0.0) {
            let reach = select(1.0, max(-view.z, 0.0), perspective);
            half = half * u_transform.u_ribbonView.x * reach / max(abs(u_transform.u_projection[1][1]), 1e-6);
        }
        view = vec4<f32>(view.xyz + (side * offset.x + along * offset.y) * half, 1.0);
    }
    var out: RibbonVaryings;
    out.uv = texCoord;
    out.color = color;
    out.worldPos = (u_transform.u_viewInverse * view).xyz;
    out.viewDepth = -view.z;
    out.position = u_transform.u_projection * view;
    return out;
}
