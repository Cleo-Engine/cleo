// A Wide Camera's picture out of the 90 degree views drawn round it (render/wideView.ts): one draw per view, each
// writing the pixels whose direction falls on it, colour and depth, into the scene buffer the post chain then runs on.
//
// `wideDirection` and `wideFaceOf` are src/core/wideProjection.ts's: a click goes through those, so the two must agree.
// Directions are in the camera's view space (+X right, +Y up, -Z forward).

#include "./chunks/fullscreen.wgsl"
#include "./chunks/depthLinearize.wgsl"

@group(0) @binding(0) var u_faceColor_texture: texture_2d<f32>;
@group(0) @binding(1) var u_faceColor_sampler: sampler;
@group(0) @binding(2) var u_faceDepth_texture: texture_depth_2d;
@group(0) @binding(3) var u_faceDepth_sampler: sampler;

struct WideUniforms {
    u_wideShape: vec4<f32>,       // projection (0 fisheye, 1 panoramic, 2 spherical), mapping, half angle, extent
    u_widePicture: vec4<f32>,     // aspect, +1 or -1 (which way a texture's v runs), near, far
    u_wideForward: vec4<f32>,     // this view's axis; its number
    u_wideRight: vec4<f32>,       // its right; 1 / the tangent of half its angle
    u_wideUp: vec4<f32>,          // its up; 1 when this draw also fills what no direction reaches
    u_wideBackground: vec4<f32>,
};
@group(1) @binding(0) var<uniform> u_wide: WideUniforms;

struct WideOut {
    @location(0) color: vec4<f32>,
    @builtin(frag_depth) depth: f32,
};

const PI: f32 = 3.14159265358979;

// xyz the direction, w 1 inside the picture and 0 outside a fisheye's circle.
fn wideDirection(ndc: vec2<f32>) -> vec4<f32> {
    let kind = u_wide.u_wideShape.x;
    let halfAngle = u_wide.u_wideShape.z;
    let extent = u_wide.u_wideShape.w;
    if (kind > 1.5) {
        let lon = ndc.x * PI;
        let lat = ndc.y * PI * 0.5;
        return vec4<f32>(sin(lon) * cos(lat), sin(lat), -cos(lon) * cos(lat), 1.0);
    }
    if (kind > 0.5) {
        let lon = ndc.x * halfAngle;
        return vec4<f32>(normalize(vec3<f32>(sin(lon), ndc.y * extent, -cos(lon))), 1.0);
    }
    let p = vec2<f32>(ndc.x * u_wide.u_widePicture.x, ndc.y);
    let len = length(p);
    let r = len / extent;
    let inside = min(r, 1.0);
    var theta = inside * halfAngle;
    if (u_wide.u_wideShape.y > 1.5) { theta = 2.0 * atan(inside * tan(halfAngle * 0.5)); }
    else if (u_wide.u_wideShape.y > 0.5) { theta = 2.0 * asin(inside * sin(halfAngle * 0.5)); }
    let k = select(0.0, sin(theta) / max(len, 1e-6), len > 1e-6);
    return vec4<f32>(p * k, -cos(theta), select(0.0, 1.0, r <= 1.0));
}

fn wideFaceOf(d: vec3<f32>) -> f32 {
    let a = abs(d);
    if (a.z >= a.x && a.z >= a.y) { return select(5.0, 0.0, d.z < 0.0); }
    if (a.x >= a.y) { return select(2.0, 1.0, d.x > 0.0); }
    return select(4.0, 3.0, d.y > 0.0);
}

@fragment
fn fs_main(in: VertexOutput) -> WideOut {
    var out: WideOut;
    let turn = u_wide.u_widePicture.y;
    let ndc = vec2<f32>(in.uv.x * 2.0 - 1.0, (in.uv.y * 2.0 - 1.0) * turn);
    let dir = wideDirection(ndc);
    if (dir.w < 0.5) {
        if (u_wide.u_wideUp.w < 0.5) { discard; }
        // No bloom from it (alpha), and nothing nearer than the horizon.
        out.color = vec4<f32>(u_wide.u_wideBackground.rgb, 0.0);
        out.depth = 1.0;
        return out;
    }
    if (abs(wideFaceOf(dir.xyz) - u_wide.u_wideForward.w) > 0.5) { discard; }
    let along = dot(dir.xyz, u_wide.u_wideForward.xyz);
    let at = vec2<f32>(dot(dir.xyz, u_wide.u_wideRight.xyz), dot(dir.xyz, u_wide.u_wideUp.xyz)) / along * u_wide.u_wideRight.w;
    let uv = vec2<f32>(at.x, at.y * turn) * 0.5 + 0.5;
    out.color = textureSampleLevel(u_faceColor_texture, u_faceColor_sampler, uv, 0.0);
    // The view holds depth along its own axis; the picture holds the distance along each pixel's own direction.
    let near = u_wide.u_widePicture.z;
    let far = u_wide.u_widePicture.w;
    let d = textureSampleLevel(u_faceDepth_texture, u_faceDepth_sampler, uv, 0);
    out.depth = 1.0;
    if (d < 1.0) {
        let distance = max(linearizeDepth(d, near, far) / along, near);
        out.depth = clamp((far - far * near / distance) / (far - near), 0.0, 1.0);
    }
    return out;
}
