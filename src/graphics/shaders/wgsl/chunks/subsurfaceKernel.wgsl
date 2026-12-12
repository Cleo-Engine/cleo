// The Subsurface extra's screen-space blur, one axis (render/subsurface.ts; graphics/subsurface.ts `kernel` is the
// CPU twin of `sssBlurAxis`). Shared by its two passes: subsurfaceBlur.wgsl (horizontal) and
// subsurfaceComposite.wgsl (vertical, and back into the scene).
//
// After Jimenez et al., "Separable Subsurface Scattering" (2015). The source holds each Subsurface pixel's diffuse
// light (rgb) and view depth (a, 0 for every other pixel), as the deferred lighting pass's `sss` variants write it.
// Each pixel spreads its light over the surface around it along one screen axis, by the material's diffusion profile:
// a sharp near lobe and a long far one per channel, each channel as wide as the scatter colour says (skin's red
// widest). The taps are placed in WORLD units, converted to pixels at the pixel's depth, so the blur is as wide on a
// face across the room as up close; quadratic spacing puts more of them near the centre, where the near lobe is.
//
// A tap off the surface counts as the centre's own light: one on another object, or one whose depth leaves the
// surface by more than the scatter (Jimenez's follow-surface rule), so light never bleeds across a silhouette.
// Needs `u_source_texture`/`u_source_sampler` declared by the including program.

struct SubsurfaceUniforms {
    /** One texel along this pass's axis, in uv. */
    u_sssAxis: vec2<f32>,
    /** Pixels one metre spans at view depth 1 (perspective) or at every depth (orthographic): 0.5 x height x P[1][1]. */
    u_sssPixelsPerMetre: f32,
    /** The farthest a tap may land from its pixel, in pixels: what a camera right against the skin is capped at. */
    u_sssMaxRadiusPx: f32,
    /** Metres of scatter per unit of the extra's Radius (graphics/subsurface.ts SSS_METRES_PER_RADIUS). */
    u_sssMetresPerRadius: f32,
    /** Taps each side of the centre (RenderSettings.subsurfaceSamples). A uniform, never a constant: see below. */
    u_sssTaps: i32,
    /** 1 for an orthographic camera. */
    u_sssOrtho: i32,
    /** The frame, wrapped: the taps' per-pixel jitter moves each frame, and TAA averages it. */
    u_sssFrame: f32,
};
@group(1) @binding(0) var<uniform> u_sss: SubsurfaceUniforms;

/** The frame's material lighting extras by slot, as the deferred lighting pass reads them (render/extrasTable.ts). */
struct ExtrasTableUniforms {
    u_extrasRecords: array<vec4<f32>, 500>,
};
@group(1) @binding(1) var<uniform> u_extrasTable: ExtrasTableUniforms;

/** A slot's Subsurface settings: x = Radius, yzw = scatter colour. All zero for a slot without Subsurface. */
fn sssRecord(xSlot: i32) -> vec4<f32> {
    let xR0 = u_extrasTable.u_extrasRecords[xSlot * 5];
    let xR1 = u_extrasTable.u_extrasRecords[xSlot * 5 + 1];
    let xOn = xSlot > 0 && (i32(round(xR0.x)) & 1) != 0;
    return select(vec4<f32>(0.0), vec4<f32>(xR0.y, xR1.xyz), xOn);
}

/**
 * The diffusion profile at `xX` metres, per channel of width `xW` metres: 35% a near lobe 0.2 wide, 65% a far one
 * 0.6 wide. Unnormalised; the blur normalises its taps per channel.
 */
fn sssProfile(xX: f32, xW: vec3<f32>) -> vec3<f32> {
    let xNear = max(xW * 0.2, vec3<f32>(1e-6));
    let xFar = max(xW * 0.6, vec3<f32>(1e-6));
    let xX2 = vec3<f32>(xX * xX);
    return 0.35 * exp(-xX2 / (2.0 * xNear * xNear)) / xNear + 0.65 * exp(-xX2 / (2.0 * xFar * xFar)) / xFar;
}

/**
 * This pixel's jitter of the taps, 0..1: interleaved gradient noise, moved each frame. A few taps spread wide show a
 * thin bright feature (a lit edge) as copies of itself, one per tap; jittered, the copies smear into the blur they
 * stand for, and TAA averages the noise away.
 */
fn sssJitter(xPixel: vec2<f32>) -> f32 {
    let xP = xPixel + vec2<f32>(5.588238 * u_sss.u_sssFrame);
    return fract(52.9829189 * fract(dot(xP, vec2<f32>(0.06711056, 0.00583715))));
}

/**
 * The light at `xUv` blurred along this pass's axis: `xCentre` is its own (rgb light, a = view depth), `xRecord` its
 * material's (`sssRecord`), `xJitter` where in its stretch each tap lands (`sssJitter`). The loop runs `u_sssTaps`
 * each side: a uniform bound, because WebGL2's FXC unrolls a constant-bound loop of texture taps, and that has hung a
 * page for minutes.
 */
fn sssBlurAxis(xUv: vec2<f32>, xCentre: vec4<f32>, xRecord: vec4<f32>, xJitter: f32) -> vec3<f32> {
    let xWidth = max(xRecord.x, 0.0) * u_sss.u_sssMetresPerRadius;
    let xC = max(xRecord.yzw, vec3<f32>(1e-3));
    let xW = xC / max(max(xC.r, max(xC.g, xC.b)), 1e-3) * xWidth;
    let xPerMetre = u_sss.u_sssPixelsPerMetre / select(max(xCentre.a, 1e-4), 1.0, u_sss.u_sssOrtho != 0);
    // Three far-lobe widths of the widest channel, on screen, capped; and the stretch of surface that then is.
    let xReachPx = min(xWidth * 1.8 * xPerMetre, u_sss.u_sssMaxRadiusPx);
    if (xReachPx < 0.5) { return xCentre.rgb; }
    let xReach = xReachPx / xPerMetre;
    let xN = max(u_sss.u_sssTaps, 1);
    var xSum = vec3<f32>(0.0);
    var xNorm = vec3<f32>(0.0);
    for (var xi = -xN; xi <= xN; xi++) {
        // Off the centre, anywhere in the tap's own stretch rather than at its middle.
        let xF = select(clamp((f32(abs(xi)) + xJitter - 0.5) / f32(xN), 0.0, 1.0), 0.0, xi == 0);
        let xT = xF * xF;
        let xTap = textureSampleLevel(u_source_texture, u_source_sampler,
                                      xUv + u_sss.u_sssAxis * (sign(f32(xi)) * xT * xReachPx), 0.0);
        // Off the surface: not Subsurface (a = 0), or a depth further from the centre's than a surface turned 45
        // degrees from the view would be that far along (plus half the scatter): another part in front or behind, a
        // nose over a cheek, rather than this surface curving away.
        let xAlong = xT * xReach;
        let xLeave = abs(xTap.a - xCentre.a) / max(0.5 * xWidth + xAlong, 1e-5);
        let xOff = select(smoothstep(0.5, 1.0, xLeave), 1.0, xTap.a <= 0.0);
        // Each tap stands for the stretch of surface halfway to its neighbours: 2i/n^2 of the reach, the centre 0.5/n^2.
        let xWeight = sssProfile(xAlong, xW) * max(2.0 * f32(abs(xi)), 0.5);
        xSum += mix(xTap.rgb, xCentre.rgb, xOff) * xWeight;
        xNorm += xWeight;
    }
    return xSum / max(xNorm, vec3<f32>(1e-12));
}
