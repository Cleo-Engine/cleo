// Vignette: the fall-off in brightness toward the corners that every real lens has, because the rim
// of the barrel occludes part of the aperture for off-axis rays.
//
// A physical camera draws its lens's own fall-off instead (`u_lensVignetting`): the cos⁴ law of a thin lens,
// with the field angle measured on the sensor from the optical axis, which a lens shift moves off the centre.
//
// MULTIPLICATIVE, on linear radiance, and it runs before the tone curve — which is what it physically
// is, light that never reached the sensor. Darkening after the curve instead would crush the corners
// to a flat black rather than exposing them down, and the difference shows the moment a bright sky
// reaches a corner.

#include "./chunks/fullscreen.wgsl"

@group(0) @binding(0) var u_screenTexture_texture: texture_2d<f32>;
@group(0) @binding(1) var u_screenTexture_sampler: sampler;

struct VignetteUniforms {
    /** 0 = off, 1 = corners fully dark. */
    u_vignetteStrength: f32,
    /**
     * 0 is a circle on screen, whatever the aspect; 1 stretches it to the frame's shape (an ellipse
     * reaching into the corners of a wide frame). The default 0 is the round one.
     */
    u_vignetteRoundness: f32,
    /** Width of the falloff. Small values give a hard iris edge, large ones a gentle shade. */
    u_vignetteSmoothness: f32,
    /** width / height, for the roundness blend above. */
    u_aspect: f32,
    /** 1: the physical lens's cos⁴ fall-off below in place of the shade above; 0: the shade. */
    u_lensVignetting: f32,
    /** Half the film the screen shows over the focal length, x and y: the tangent of the half angle of view. */
    u_filmHalfOverFocal: vec2<f32>,
    /** Where the optical axis meets the screen, in `uv * 2 - 1` terms (minus the lens shift). */
    u_opticalCentre: vec2<f32>,
};
@group(1) @binding(0) var<uniform> u_vignette: VignetteUniforms;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let color = textureSample(u_screenTexture_texture, u_screenTexture_sampler, in.uv);

    var d = in.uv - vec2<f32>(0.5, 0.5);
    // At roundness 0 the x offset is scaled by the aspect, so distance is measured in frame HEIGHTS and
    // the shade is a circle on screen; at 1 it is measured in frame-relative units, so it follows the
    // viewport's shape.
    d.x = d.x * mix(u_vignette.u_aspect, 1.0, u_vignette.u_vignetteRoundness);

    // 0 at the centre, 1 at the short-edge midpoint. `smoothstep` from just inside that outward, so a
    // strength of 1 leaves the middle of the frame untouched however smooth the falloff is.
    let r = length(d) * 2.0;
    let smoothness = max(1e-3, u_vignette.u_vignetteSmoothness);
    var shade = 1.0 - smoothstep(1.0 - smoothness, 1.0 + smoothness, r) * u_vignette.u_vignetteStrength;

    if (u_vignette.u_lensVignetting > 0.5) {
        // cos⁴ of the angle off the axis, from its tangent t: cos² = 1 / (1 + t²). In the uv's own NDC: the
        // caller flips the centre's y for a backend whose uv runs top-down (ViewProjection.uvConsuming).
        let ndc = in.uv * 2.0 - 1.0;
        let t = (ndc - u_vignette.u_opticalCentre) * u_vignette.u_filmHalfOverFocal;
        let cos2 = 1.0 / (1.0 + dot(t, t));
        shade = cos2 * cos2;
    }

    // Alpha is passed through unchanged rather than forced to 1: it carries the bloom mask through the
    // chain, and there is no reason for a brightness falloff to be the pass that discards it.
    return vec4<f32>(color.rgb * shade, color.a);
}
