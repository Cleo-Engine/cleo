// Screen-space selection outline.
//
// Draws a thick, anti-aliased border just OUTSIDE the selected silhouette, plus a soft glow halo, so a
// selection reads as a pronounced highlight without repainting the object itself. Works by measuring
// the distance in pixels from each background pixel to the nearest silhouette texel within a radius:
// outlineDistance.wgsl has already found the nearest of each kind along every row, so this pass reads one
// column of those (2R + 1 texels) rather than the whole disc of the mask (about pi R^2).
//
// This pass writes to the display, so it also performs the final exposure/tonemap/sRGB resolve — it
// REPLACES the normal present pass rather than running before it. That means it must carry the WHOLE
// grade, not just the curve: it used to call the ungraded `tonemap()`, so selecting an object made
// the saturation trim disappear from the frame.

#include "./chunks/fullscreen.wgsl"
// grade.wgsl includes tonemap.wgsl itself; including both would declare toLinear() twice.
// colorLut.wgsl brings bindings 4/5 with it.
#include "./chunks/grade.wgsl"
#include "./chunks/colorLut.wgsl"
// Bindings 6/7: the local exposure regions (chunks/localExposure.wgsl).
#include "./chunks/localExposure.wgsl"

/** Search radius in texels. Bounds the maximum outline width. Must be outlineDistance.wgsl's. */
const R: i32 = 10;

@group(0) @binding(0) var u_screenTexture_texture: texture_2d<f32>;   // composited scene, linear HDR
@group(0) @binding(1) var u_screenTexture_sampler: sampler;
@group(0) @binding(2) var u_maskTexture_texture: texture_2d<f32>;     // silhouette; red = selected, green = hovered
@group(0) @binding(3) var u_maskTexture_sampler: sampler;
// Bindings 4/5 are the colour LUT, declared by chunks/grade.wgsl; 6/7 the local exposure regions.
// Per row, the distance in texels to the nearest primary (r), other selected (g) and hovered (b) mask texel within R
// (outlineDistance.wgsl), read unfiltered.
@group(0) @binding(8) var u_rowDistance_texture: texture_2d<f32>;
@group(0) @binding(9) var u_rowDistance_sampler: sampler;

struct OutlinePostUniforms {
    u_texelSize: vec2<f32>,      // 1.0 / mask resolution
    u_outlineColor: vec3<f32>,   // sRGB display colour, composited AFTER tonemapping
    u_outlineWidth: f32,         // outline thickness, in pixels
    u_exposure: f32,
    // The rest of the grade, so this resolve matches present.wgsl's exactly. See the header.
    u_saturation: f32,
    u_toneMapper: i32,
    u_lutIntensity: f32,
    u_lutSize: f32,
    u_purkinjeStrength: f32,
    u_nitsPerUnit: f32,
    u_localExposure: vec4<f32>,
    // The hovered part, the mask's green (EditorOverlays.renderSelectionMask): x its border's width in pixels,
    // y that border's opacity, z the opacity of the faint fill over the part itself, w 1 while a part is hovered.
    u_hover: vec4<f32>,
    /** A physical camera's white balance gains, as present.wgsl applies them. (1, 1, 1) otherwise. */
    u_whiteBalance: vec3<f32>,
};
@group(1) @binding(0) var<uniform> u_outline: OutlinePostUniforms;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let hdr = textureSample(u_screenTexture_texture, u_screenTexture_sampler, in.uv).rgb;
    var seen = purkinjeShift(hdr * u_outline.u_whiteBalance, u_outline.u_nitsPerUnit, u_outline.u_purkinjeStrength);
    let exposedLum = dot(seen, vec3<f32>(0.2126, 0.7152, 0.0722)) * u_outline.u_exposure;
    seen *= exp2(localExposureStops(in.uv, exposedLum, u_outline.u_localExposure));
    let scene = applyColorLut(
        gradeToDisplay(seen, u_outline.u_exposure, u_outline.u_saturation, u_outline.u_toneMapper),
        u_outline.u_lutSize, u_outline.u_lutIntensity) + displayDither(in.position.xy);
    // The mask is read with `textureSampleLevel` at level 0, both here and in the search loop below.
    // The `center > 0.5` return is a per-fragment branch, so the loop after it is non-uniform control
    // flow, where WGSL forbids `textureSample` and rejects the module — which invalidated `outlinePost`
    // and left the selection outline undrawn. `_outlineMaskFBO` is `mipMap: false`, so level 0 is the
    // only level, and a silhouette read at exact texel offsets never wanted a mip anyway.
    let center = textureSampleLevel(u_maskTexture_texture, u_maskTexture_sampler, in.uv, 0.0).rg;
    let hovering = u_outline.u_hover.w > 0.5;
    let inSelection = center.r > 0.5;
    let inHover = center.g > 0.5;
    // Inside a selected object: left untouched, unless a hovered part's border may fall here.
    if (inSelection && !hovering) { return vec4<f32>(scene, 1.0); }

    // The mask holds 1.0 where the PRIMARY selection is and 0.6 where another selected node is
    // (EditorOverlays.renderSelectionMask): the nearest silhouette decides which shade the border takes, the
    // primary winning a tie, so two touching selections each keep their own colour along their own edge.
    // The hovered part's nearest edge is found in the same walk, from its own channel. Each row's nearest of
    // each kind, |dx|, is outlineDistance.wgsl's, so the nearest in the disc is the least dx^2 + dy^2 down the
    // column; a row with none of a kind holds a distance far outside the disc.
    var bestPrimary = 1e9;
    var bestOther = 1e9;
    var bestHover = 1e9;
    let disc = f32(R * R);
    for (var y = -R; y <= R; y++) {
        let uv = in.uv + vec2<f32>(0.0, f32(y)) * u_outline.u_texelSize;
        let row = textureSampleLevel(u_rowDistance_texture, u_rowDistance_sampler, uv, 0.0).rgb;
        let d2 = row * row + vec3<f32>(f32(y * y));
        if (d2.x <= disc) { bestPrimary = min(bestPrimary, d2.x); }
        if (d2.y <= disc) { bestOther = min(bestOther, d2.y); }
        if (d2.z <= disc) { bestHover = min(bestHover, d2.z); }
    }
    let best = min(bestPrimary, bestOther);

    var out = scene;
    if (!inSelection) {
        let dist = sqrt(best);                      // pixels to the nearest silhouette edge
        let w = u_outline.u_outlineWidth;
        let glow = w * 1.25;                        // soft halo beyond the solid core

        // Solid, anti-aliased core out to `w`, then a faint falloff out to `w + glow`.
        let core = 1.0 - smoothstep(w - 1.0, w, dist);
        let halo = (1.0 - smoothstep(w, w + glow, dist)) * 0.4;
        let a = max(core, halo);

        // The other selected nodes' border: the same hue, darker, so the node the inspector shows stands out.
        let color = select(u_outline.u_outlineColor * 0.6, u_outline.u_outlineColor, bestPrimary <= bestOther);
        out = mix(out, color, a);
    }

    // The hovered part: what a click would select. A faint fill over the part, and a thin border just outside
    // it -- over a selected object too, so a part beside the selection shows where it ends -- in a lighter shade.
    if (hovering) {
        let hoverColor = mix(u_outline.u_outlineColor, vec3<f32>(1.0), 0.4);
        if (inHover) {
            out = mix(out, hoverColor, u_outline.u_hover.z);
        } else {
            let hw = u_outline.u_hover.x;
            let edge = (1.0 - smoothstep(hw - 1.0, hw, sqrt(bestHover))) * u_outline.u_hover.y;
            out = mix(out, hoverColor, edge);
        }
    }
    return vec4<f32>(out, 1.0);
}
