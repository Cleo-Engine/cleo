// A Point Cloud's points (core/scene/nodes/pointCloudNode.ts): one instance per point, six vertices each, the point's
// 12 bytes read straight from the octree node's buffer as two instance attributes (src/pointClouds/container.ts):
// its quantized position and intensity as four u16, its colour and class as four unorm8. The quad faces the camera
// and is as many pixels across as the node says: a fixed size, or the point spacing there on screen.
//
// THE SPACING THERE, not the point's own node's: the octree is additive, so a coarse node's points lie among the
// finer ones its drawn children add, and sized by their own level they would cover them like scales. So each point
// walks down the drawn nodes from its own (u_tree_texture) to the finest one it lies in, and takes the spacing measured
// there (src/pointClouds/density.ts).
//
// Shared by the G-buffer program (pointCloud.wgsl) and the forward one (pointCloudForward.wgsl); each adds its own
// fragment stage. One uniform block per stage: a block read by both is a GLSL ES link error.

struct PointVertexUniforms {
    u_viewProj: mat4x4<f32>,     // the raster projection, backend clip convention
    u_model: mat4x4<f32>,        // the cloud's local frame -> world
    u_node: vec4<f32>,           // the octree node's cube: min xyz (local), side
    u_size: vec4<f32>,           // size (pixels, or a scale on the spacing), adaptive (1) or fixed (0), min px, max px
    u_spacing: vec4<f32>,        // the root level's point spacing (world), pixels a unit covers at distance 1, orthographic (1), 0
    u_viewport: vec4<f32>,       // width, height (px), 0, 0
    u_color: vec4<f32>,          // mode (0 colour, 1 intensity, 2 elevation, 3 class), intensity at 0, 1 / its range, brightness
    u_elevation: vec4<f32>,      // elevation at 0 (local y), 1 / its range, 0, 0
    u_cropMin: vec4<f32>,        // xyz (local), w = 1 when the crop is on
    u_cropMax: vec4<f32>,
    u_walk: vec4<f32>,           // this node's slot among the drawn ones, the most steps down from it, the tree texture's width, 0
};
@group(1) @binding(0) var<uniform> u_point: PointVertexUniforms;

// 32 x 1: each class's colour (sRGB) in rgb, a = 1 when the class is drawn.
@group(0) @binding(0) var u_palette_texture: texture_2d<f32>;
// 256 x 1: the colour mode's gradient (sRGB), low to high.
@group(0) @binding(1) var u_gradient_texture: texture_2d<f32>;

// The drawn nodes, eight texels a node (one an octant, x + 2y + 4z): the slot of the drawn child there plus one, as
// low and high byte in r and g, 0 when the node has no drawn child there; and in b and a, the same in all eight, how many
// times four root spacings halve to the spacing measured in the node (4096 to a halving, low and high byte).
@group(0) @binding(2) var u_tree_texture: texture_2d<f32>;

struct PointVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) color: vec3<f32>,     // linear
    @location(1) corner: vec2<f32>,    // -1..1 across the quad
};

fn pointSrgbToLinear(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn pointGradient(t: f32) -> vec3<f32> {
    let x = i32(clamp(t, 0.0, 1.0) * 255.0 + 0.5);
    return textureLoad(u_gradient_texture, vec2<i32>(x, 0), 0).rgb;
}

/** The point spacing where the point is (world), from the finest drawn node there. `inNode`: its place in its own, 0..1. */
fn pointSpacing(inNode: vec3<f32>) -> f32 {
    let width = i32(u_point.u_walk.z + 0.5);
    // A uniform bound, never a constant one: some drivers unroll a constant loop in a vertex stage at great cost.
    let most = i32(u_point.u_walk.y + 0.5);
    var slot = i32(u_point.u_walk.x + 0.5);
    var p = clamp(inNode, vec3<f32>(0.0), vec3<f32>(0.999999));
    var halvings = 0.0;
    for (var i = 0; i < most; i++) {
        p = p * 2.0;
        let cell = floor(p);
        let texel = slot * 8 + i32(cell.x + 2.0 * cell.y + 4.0 * cell.z);
        let child = textureLoad(u_tree_texture, vec2<i32>(texel % width, texel / width), 0);
        halvings = (child.b * 255.0 + child.a * 255.0 * 256.0) / 4096.0;
        let next = i32(child.r * 255.0 + 0.5) + 256 * i32(child.g * 255.0 + 0.5);
        if (next == 0) { break; }
        slot = next - 1;
        p = p - cell;
    }
    return u_point.u_spacing.x * exp2(2.0 - halvings);
}

/** A vertex outside every clip volume: the point is not drawn. */
fn pointDropped() -> PointVaryings {
    var out: PointVaryings;
    out.position = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.color = vec3<f32>(0.0);
    out.corner = vec2<f32>(0.0);
    return out;
}

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32,
           @location(0) quantized: vec4<u32>,
           @location(1) look: vec4<f32>) -> PointVaryings {
    let local = u_point.u_node.xyz + vec3<f32>(quantized.xyz) * (u_point.u_node.w / 65535.0);

    // A hidden class, or outside the crop box: not drawn.
    let cls = min(u32(look.a * 255.0 + 0.5), 31u);
    let palette = textureLoad(u_palette_texture, vec2<i32>(i32(cls), 0), 0);
    if (palette.a < 0.5) { return pointDropped(); }
    if (u_point.u_cropMin.w > 0.5) {
        if (any(local < u_point.u_cropMin.xyz) || any(local > u_point.u_cropMax.xyz)) { return pointDropped(); }
    }

    let clip = u_point.u_viewProj * (u_point.u_model * vec4<f32>(local, 1.0));

    // Its size on screen: fixed, or as far apart as the points drawn round it are (the gaps closed), clamped.
    var px = u_point.u_size.x;
    if (u_point.u_size.y > 0.5) {
        let perUnit = select(u_point.u_spacing.y / max(clip.w, 1e-4), u_point.u_spacing.y, u_point.u_spacing.z > 0.5);
        let spacing = pointSpacing(vec3<f32>(quantized.xyz) / 65535.0);
        px = clamp(spacing * perUnit * u_point.u_size.x, u_point.u_size.z, u_point.u_size.w);
    }

    // Two triangles: (0,1,2) (0,2,3) over the corners (-1,-1) (1,-1) (1,1) (-1,1).
    var corners = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0));
    let corner = corners[vertexIndex % 6u];

    var out: PointVaryings;
    // Half the size each way, in clip units: a pixel is 2 / viewport of clip space at w = 1.
    out.position = vec4<f32>(clip.xy + corner * px / u_point.u_viewport.xy * clip.w, clip.z, clip.w);
    out.corner = corner;

    let mode = i32(u_point.u_color.x + 0.5);
    var color = look.rgb;
    if (mode == 1) {
        color = pointGradient((f32(quantized.w) - u_point.u_color.y) * u_point.u_color.z);
    } else if (mode == 2) {
        color = pointGradient((local.y - u_point.u_elevation.x) * u_point.u_elevation.y);
    } else if (mode == 3) {
        color = palette.rgb;
    }
    out.color = pointSrgbToLinear(color) * u_point.u_color.w;
    return out;
}
