// A Volume Scan (render/volumeScans.ts, core/scene/nodes/volumeScanNode.ts): its scan raymarched where it sits.
//
// The renderer draws the unit box's twelve triangles (made here from the vertex index: no vertex buffer) with no
// depth test and no culling, so both its near and far faces cover the pixels the box does. Each fragment rebuilds its
// view ray from the inverse view-projection, works out the ray's way through the box, and goes on only on the far face
// (the one nearer the ray's exit), so a pixel is marched once whether the camera is outside the box or inside it. The
// ray is clipped to the clip box (local frame), stopped at the opaque depth snapshot, and marched front to back:
//
//   tissue     the transfer function over the window gives each value a colour and an opacity per millimetre,
//              lit by the values' gradient (two-sided), composited front to back
//   brightest  the brightest value along the ray, in grey over the window
//   surface    the first place the values reach the surface level, bisected, lit; its depth is written
//
// The labels (a second grid, read without filtering) cut away the structures that are hidden and tint the shown ones
// toward their colours. A slice plane the ray meets is opaque (Slice opacity): the march stops there, and the slice
// shows the windowed grey (tinted by its label) behind what was marched. An empty-space grid (8^3 voxel bricks, the
// least and most value of each) lets the march jump bricks nothing visible can be in.
//
// Colours come out premultiplied. Exact: linear, display-referred (the renderer composites them after the tone
// mapping, encoding to sRGB), a headlight's shading. Scene: radiance, lit by the key light and the ambient, or glowing
// at their own brightness whatever the exposure, times the pre-exposure.
//
// No implicit derivatives: every fetch is explicit-level, so `discard` is safe anywhere.

const MAX_STEPS: i32 = 2048;
const BRICK: f32 = 8.0;
const INV_PI: f32 = 0.31830988618;
/** What one millimetre of a labelled structure hides drawn solid (volumeScans/look.ts ORGAN_OPACITY, labelSolidity). */
const ORGAN_OPACITY: f32 = 0.35;

@group(0) @binding(0) var u_sceneDepth_texture: texture_depth_2d;   // the opaque depth snapshot
@group(0) @binding(1) var u_sceneDepth_sampler: sampler;
@group(0) @binding(2) var u_values_texture: texture_3d<f32>;        // stored values, 0..1
@group(0) @binding(3) var u_values_sampler: sampler;
@group(0) @binding(4) var u_labels_texture: texture_3d<f32>;        // label / 255, read unfiltered
@group(0) @binding(5) var u_brickGrid_texture: texture_3d<f32>;     // r: least, g: most (0..1), b: 1 when anything is labelled
@group(0) @binding(6) var u_transferLut_texture: texture_2d<f32>;   // 256 x 1 over the window: colour (sRGB texture), opacity per mm
@group(0) @binding(7) var u_transferLut_sampler: sampler;
@group(0) @binding(8) var u_labelLut_texture: texture_2d<f32>;      // 256 x 1 by label: colour (sRGB texture), a = 1 shown

// Vertex stage ONLY. A block read from both stages is a GLSL link error ("Ambiguous field").
struct VolumeScanVertexUniforms {
    u_boxToWorld: mat4x4<f32>,        // the unit box (-0.5..0.5) to world
    u_rasterViewProj: mat4x4<f32>,    // the raster projection (backend clip convention) x view
};
@group(1) @binding(0) var<uniform> u_volumeV: VolumeScanVertexUniforms;

struct VolumeScanUniforms {
    u_invViewProj: mat4x4<f32>,       // clip -> world for a clip vector built from screen uv (stable, unjittered)
    u_depthViewProj: mat4x4<f32>,     // world -> GL-convention clip, for the depth a surface writes
    u_boxInv: mat4x4<f32>,            // world -> unit box
    u_localInv: mat4x4<f32>,          // world -> the node's local frame (metres of the scan)
    u_dims: vec4<f32>,                // voxels along x, y, z; the march step, voxels
    u_bricks: vec4<f32>,              // bricks along x, y, z; 1 when the brick grid is there
    u_window: vec4<f32>,              // the window's low end and width (stored units), the surface level, density
    u_visible: vec4<f32>,             // the stored values the transfer function shows (low, high); labels shown; label colour
    u_modeFlags: vec4<f32>,           // mode (0 tissue, 1 brightest, 2 surface); 1 exact; 1 shading; 1 the scan drawn
    u_cropMin: vec4<f32>,             // the clip box, local metres; w = 1 when on
    u_cropMax: vec4<f32>,
    u_sliceAt: vec4<f32>,             // the slice planes along local x, y, z; their opacity
    u_sliceOn: vec4<f32>,             // 1 for each plane shown; w = 1 when the scan has labels
    u_isoColour: vec4<f32>,           // the surface's colour (linear); brightness
    u_lightDir: vec4<f32>,            // toward the key light, world
    u_lightColour: vec4<f32>,         // the key light's illuminance (linear)
    u_ambientColour: vec4<f32>,       // the scene's ambient irradiance (linear)
    u_eye: vec4<f32>,                 // the camera, world
    u_target: vec4<f32>,              // the target's size (px); pre-exposure; the scale that keeps unlit colours at their own brightness
};
@group(1) @binding(1) var<uniform> u_volume: VolumeScanUniforms;

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) boxPos: vec3<f32>,
};

struct VolumeOut {
    @location(0) color: vec4<f32>,
    @builtin(frag_depth) depth: f32,
};

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
    // The box's corners: bit 0 = x, bit 1 = y, bit 2 = z. Two triangles a face; winding does not matter (no culling).
    var corners = array<u32, 36>(
        0u, 2u, 6u, 0u, 6u, 4u,   // -x
        1u, 5u, 7u, 1u, 7u, 3u,   // +x
        0u, 4u, 5u, 0u, 5u, 1u,   // -y
        2u, 3u, 7u, 2u, 7u, 6u,   // +y
        0u, 1u, 3u, 0u, 3u, 2u,   // -z
        4u, 6u, 7u, 4u, 7u, 5u    // +z
    );
    let c = corners[min(vertexIndex, 35u)];
    let p = vec3<f32>(f32(c & 1u), f32((c >> 1u) & 1u), f32((c >> 2u) & 1u)) - vec3<f32>(0.5);
    var out: VertexOutput;
    out.boxPos = p;
    out.position = u_volumeV.u_rasterViewProj * u_volumeV.u_boxToWorld * vec4<f32>(p, 1.0);
    return out;
}

/** Interleaved gradient noise (Jimenez): the ray-start dither. */
fn ign(p: vec2<f32>) -> f32 {
    return fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
}

fn unproject(uv: vec2<f32>, depth: f32) -> vec3<f32> {
    let w = u_volume.u_invViewProj * vec4<f32>(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return w.xyz / w.w;
}

fn srgbToLinear(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn sampleValue(uvw: vec3<f32>) -> f32 {
    return textureSampleLevel(u_values_texture, u_values_sampler, uvw, 0.0).r;
}

/** The label at `uvw` (the voxel it falls in), 0 when the scan has none. */
fn labelAt(uvw: vec3<f32>) -> i32 {
    if (u_volume.u_sliceOn.w < 0.5) { return 0; }
    let n = vec3<i32>(u_volume.u_dims.xyz);
    let v = clamp(vec3<i32>(floor(uvw * u_volume.u_dims.xyz)), vec3<i32>(0), n - vec3<i32>(1));
    return i32(textureLoad(u_labels_texture, v, 0).r * 255.0 + 0.5);
}

/** A label's colour (linear) and whether it shows (a). */
fn labelLook(label: i32) -> vec4<f32> {
    return textureLoad(u_labelLut_texture, vec2<i32>(clamp(label, 0, 255), 0), 0);
}

/** The gradient of the values at `uvw`, toward higher values, in world terms (unnormalised). */
fn gradientAt(uvw: vec3<f32>) -> vec3<f32> {
    let e = vec3<f32>(1.0) / u_volume.u_dims.xyz;
    let g = vec3<f32>(
        sampleValue(uvw + vec3<f32>(e.x, 0.0, 0.0)) - sampleValue(uvw - vec3<f32>(e.x, 0.0, 0.0)),
        sampleValue(uvw + vec3<f32>(0.0, e.y, 0.0)) - sampleValue(uvw - vec3<f32>(0.0, e.y, 0.0)),
        sampleValue(uvw + vec3<f32>(0.0, 0.0, e.z)) - sampleValue(uvw - vec3<f32>(0.0, 0.0, e.z)));
    // A box-space gradient goes to world through the transpose of world -> box.
    return (transpose(u_volume.u_boxInv) * vec4<f32>(g * u_volume.u_dims.xyz, 0.0)).xyz;
}

/** `albedo` lit at a point with normal `n` (world, unit), seen along `toEye`; `twoSided` for a see-through medium. */
fn shade(albedo: vec3<f32>, n: vec3<f32>, toEye: vec3<f32>, twoSided: bool) -> vec3<f32> {
    if (u_volume.u_modeFlags.y > 0.5) {
        // Exact: a headlight, display-referred.
        var ndl = dot(n, toEye);
        if (twoSided) { ndl = abs(ndl); }
        let diffuse = 0.3 + 0.7 * max(ndl, 0.0);
        let spec = select(0.18 * pow(max(ndl, 0.0), 40.0), 0.0, twoSided);
        return albedo * diffuse + vec3<f32>(spec);
    }
    var ndl = dot(n, u_volume.u_lightDir.xyz);
    if (twoSided) { ndl = abs(ndl); }
    return albedo * (u_volume.u_lightColour.rgb * INV_PI * max(ndl, 0.0) + u_volume.u_ambientColour.rgb * INV_PI);
}

/** A colour as it leaves the pass: exact, or radiance (an unlit one kept at its own brightness). */
fn finish(c: vec3<f32>, lit: bool) -> vec3<f32> {
    let b = u_volume.u_isoColour.w;
    if (u_volume.u_modeFlags.y > 0.5) { return c * b; }
    var scale = u_volume.u_target.z;
    if (!lit) { scale = scale * u_volume.u_target.w; }
    return min(c * b * scale, vec3<f32>(32768.0));
}

/** The windowed grey of a stored value, linear. */
fn windowGrey(v: f32) -> vec3<f32> {
    let g = clamp((v - u_volume.u_window.x) / max(u_volume.u_window.y, 1e-6), 0.0, 1.0);
    return srgbToLinear(vec3<f32>(g));
}

/** Whether the brick round `uvw` can hold nothing visible. */
fn brickEmpty(uvw: vec3<f32>) -> bool {
    if (u_volume.u_bricks.w < 0.5) { return false; }
    let nb = vec3<i32>(u_volume.u_bricks.xyz);
    let b = clamp(vec3<i32>(floor(uvw * u_volume.u_dims.xyz / BRICK)), vec3<i32>(0), nb - vec3<i32>(1));
    let brick = textureLoad(u_brickGrid_texture, b, 0);
    let mode = u_volume.u_modeFlags.x;
    if (u_volume.u_visible.z > 0.5 && u_volume.u_visible.w > 0.5 && brick.b > 0.5 && mode < 0.5) { return false; }
    if (mode < 0.5) { return brick.g < u_volume.u_visible.x || brick.r > u_volume.u_visible.y; }
    if (mode < 1.5) { return brick.g < u_volume.u_window.x; }
    return brick.g < u_volume.u_window.z;
}

/** The t where the ray (box origin `lo`, direction `safe`) leaves the brick round `uvw`. */
fn brickExit(uvw: vec3<f32>, lo: vec3<f32>, safe: vec3<f32>) -> f32 {
    let size = BRICK / u_volume.u_dims.xyz;
    let bmin = floor(uvw / size) * size;
    let bmax = bmin + size;
    let q0 = (bmin - vec3<f32>(0.5) - lo) / safe;
    let q1 = (bmax - vec3<f32>(0.5) - lo) / safe;
    return min(min(max(q0.x, q1.x), max(q0.y, q1.y)), max(q0.z, q1.z));
}

/** The depth (0..1) a world point writes. */
fn depthOf(world: vec3<f32>) -> f32 {
    let clip = u_volume.u_depthViewProj * vec4<f32>(world, 1.0);
    return clamp((clip.z / clip.w) * 0.5 + 0.5, 0.0, 1.0);
}

/** The slice plane's colour at box point `uvw`: the windowed grey, toward its label's colour. */
fn sliceColour(uvw: vec3<f32>) -> vec3<f32> {
    var c = windowGrey(sampleValue(uvw));
    if (u_volume.u_visible.z > 0.5) {
        let label = labelAt(uvw);
        if (label > 0) {
            let look = labelLook(label);
            if (look.a > 0.5) { c = mix(c, look.rgb, u_volume.u_visible.w); }
        }
    }
    return c;
}

/** Where the ray (local origin `o`, direction `d`) meets the slice plane at `at` along one axis, if it is on and in t0..t1. */
fn sliceT(on: f32, at: f32, o: f32, d: f32, t0: f32, t1: f32, best: f32) -> f32 {
    if (on < 0.5 || abs(d) < 1e-12) { return best; }
    let t = (at - o) / d;
    return select(best, t, t >= t0 && t <= t1 && t < best);
}

@fragment
fn fs_main(in: VertexOutput) -> VolumeOut {
    var out: VolumeOut;
    out.color = vec4<f32>(0.0);
    out.depth = 1.0;
    let surfaceMode = u_volume.u_modeFlags.x > 1.5;
    let uv = in.position.xy / u_volume.u_target.xy;
    // The view ray as a segment from the near plane to the far plane, t in 0..1.
    let o = unproject(uv, 0.0);
    let d = unproject(uv, 1.0) - o;
    let sceneDepth = textureSampleLevel(u_sceneDepth_texture, u_sceneDepth_sampler, uv, 0);
    let tScene = select(dot(unproject(uv, sceneDepth) - o, d) / max(dot(d, d), 1e-20), 1.0, sceneDepth >= 1.0);

    // Into the unit box, and slab-clip there.
    let lo = (u_volume.u_boxInv * vec4<f32>(o, 1.0)).xyz;
    let ld = (u_volume.u_boxInv * vec4<f32>(d, 0.0)).xyz;
    let safe = select(ld, vec3<f32>(1e-9), abs(ld) < vec3<f32>(1e-9));
    let a = (vec3<f32>(-0.5) - lo) / safe;
    let b = (vec3<f32>(0.5) - lo) / safe;
    let tBoxIn = max(max(min(a.x, b.x), min(a.y, b.y)), min(a.z, b.z));
    let tBoxOut = min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z));
    // Only the far face marches: this fragment's own t along the ray, against the middle of the way through.
    let tFrag = dot(in.boxPos - lo, ld) / max(dot(ld, ld), 1e-30);
    if (tFrag < (tBoxIn + tBoxOut) * 0.5) {
        if (surfaceMode) { discard; }
        return out;
    }
    var t0 = max(tBoxIn, 0.0);
    var t1 = min(tBoxOut, tScene);

    // The clip box, in the node's local frame.
    let oL = (u_volume.u_localInv * vec4<f32>(o, 1.0)).xyz;
    let dL = (u_volume.u_localInv * vec4<f32>(d, 0.0)).xyz;
    let safeL = select(dL, vec3<f32>(1e-12), abs(dL) < vec3<f32>(1e-12));
    if (u_volume.u_cropMin.w > 0.5) {
        let ca = (u_volume.u_cropMin.xyz - oL) / safeL;
        let cb = (u_volume.u_cropMax.xyz - oL) / safeL;
        t0 = max(t0, max(max(min(ca.x, cb.x), min(ca.y, cb.y)), min(ca.z, cb.z)));
        t1 = min(t1, min(min(max(ca.x, cb.x), max(ca.y, cb.y)), max(ca.z, cb.z)));
    }
    if (t1 <= t0) {
        if (surfaceMode) { discard; }
        return out;
    }

    // The nearest slice plane in the way.
    var tSlice = 2.0;
    tSlice = sliceT(u_volume.u_sliceOn.x, u_volume.u_sliceAt.x, oL.x, dL.x, t0, t1, tSlice);
    tSlice = sliceT(u_volume.u_sliceOn.y, u_volume.u_sliceAt.y, oL.y, dL.y, t0, t1, tSlice);
    tSlice = sliceT(u_volume.u_sliceOn.z, u_volume.u_sliceAt.z, oL.z, dL.z, t0, t1, tSlice);
    let hasSlice = tSlice <= 1.0 && u_volume.u_sliceAt.w > 0.0;
    let tEnd = select(t1, tSlice, hasSlice);

    let toEyeDir = -normalize(d);
    let voxelsPerT = length(ld * u_volume.u_dims.xyz);
    let dt = max(u_volume.u_dims.w, 0.05) / max(voxelsPerT, 1e-6);
    let stepMm = dt * length(dL) * 1000.0;
    let jitter = ign(in.position.xy);
    let mode = u_volume.u_modeFlags.x;
    let labelsOn = u_volume.u_visible.z > 0.5;
    let shading = u_volume.u_modeFlags.z > 0.5;

    // What is lit (shaded colours: light in Scene) and what is not (greys, slices, unshaded colours).
    var litColour = vec3<f32>(0.0);
    var flatColour = vec3<f32>(0.0);
    var transmittance = 1.0;
    var surfaceT = -1.0;

    if (u_volume.u_modeFlags.w > 0.5) {
        if (mode < 0.5) {
            // --- Tissue ---
            var t = t0 + dt * jitter;
            for (var i: i32 = 0; i < MAX_STEPS; i = i + 1) {
                if (t >= tEnd || transmittance <= 0.004) { break; }
                let uvw = lo + ld * t + vec3<f32>(0.5);
                if (brickEmpty(uvw)) {
                    t = t + max(ceil((brickExit(uvw, lo, safe) - t) / dt), 1.0) * dt;
                    continue;
                }
                var label = 0;
                if (labelsOn) { label = labelAt(uvw); }
                let look = labelLook(label);
                if (labelsOn && look.a < 0.5) { t = t + dt; continue; }
                let v = sampleValue(uvw);
                let at = clamp((v - u_volume.u_window.x) / max(u_volume.u_window.y, 1e-6), 0.0, 1.0);
                let tf = textureSampleLevel(u_transferLut_texture, u_transferLut_sampler, vec2<f32>((at * 255.0 + 0.5) / 256.0, 0.5), 0.0);
                var c = tf.rgb;
                var alpha = tf.a;
                if (labelsOn && label > 0) {
                    c = mix(c, look.rgb, u_volume.u_visible.w);
                    alpha = max(alpha, ORGAN_OPACITY * clamp(2.0 * u_volume.u_visible.w - 1.0, 0.0, 1.0));
                }
                if (alpha > 0.0) {
                    let step = 1.0 - pow(1.0 - min(alpha, 0.9999), stepMm * u_volume.u_window.w);
                    if (shading) {
                        let g = gradientAt(uvw);
                        let len = length(g);
                        let n = select(toEyeDir, -g / max(len, 1e-12), len > 1e-6);
                        litColour = litColour + transmittance * step * shade(c, n, toEyeDir, true);
                    } else {
                        flatColour = flatColour + transmittance * step * c;
                    }
                    transmittance = transmittance * (1.0 - step);
                }
                t = t + dt;
            }
        } else if (mode < 1.5) {
            // --- Brightest ---
            var best = -1.0;
            var bestLabel = 0;
            var t = t0 + dt * jitter;
            for (var i: i32 = 0; i < MAX_STEPS; i = i + 1) {
                if (t >= tEnd) { break; }
                let uvw = lo + ld * t + vec3<f32>(0.5);
                if (brickEmpty(uvw)) {
                    t = t + max(ceil((brickExit(uvw, lo, safe) - t) / dt), 1.0) * dt;
                    continue;
                }
                var label = 0;
                if (labelsOn) { label = labelAt(uvw); }
                if (labelsOn && labelLook(label).a < 0.5) { t = t + dt; continue; }
                let v = sampleValue(uvw);
                if (v > best) { best = v; bestLabel = label; }
                t = t + dt;
            }
            if (best >= 0.0) {
                let g = clamp((best - u_volume.u_window.x) / max(u_volume.u_window.y, 1e-6), 0.0, 1.0);
                var c = srgbToLinear(vec3<f32>(g));
                if (labelsOn && bestLabel > 0) { c = mix(c, labelLook(bestLabel).rgb, u_volume.u_visible.w); }
                // Dark is see-through, bright is solid.
                flatColour = c * g;
                transmittance = 1.0 - g;
            }
        } else {
            // --- Surface ---
            var t = t0 + dt * jitter;
            var prev = t0;
            for (var i: i32 = 0; i < MAX_STEPS; i = i + 1) {
                if (t >= tEnd) { break; }
                let uvw = lo + ld * t + vec3<f32>(0.5);
                if (brickEmpty(uvw)) {
                    prev = t;
                    t = t + max(ceil((brickExit(uvw, lo, safe) - t) / dt), 1.0) * dt;
                    continue;
                }
                if (labelsOn && labelLook(labelAt(uvw)).a < 0.5) { prev = t; t = t + dt; continue; }
                if (sampleValue(uvw) >= u_volume.u_window.z) {
                    var below = prev;
                    var above = t;
                    for (var k = 0; k < 6; k = k + 1) {
                        let mid = (below + above) * 0.5;
                        if (sampleValue(lo + ld * mid + vec3<f32>(0.5)) >= u_volume.u_window.z) { above = mid; } else { below = mid; }
                    }
                    surfaceT = above;
                    break;
                }
                prev = t;
                t = t + dt;
            }
            if (surfaceT >= 0.0) {
                let uvw = lo + ld * surfaceT + vec3<f32>(0.5);
                var c = u_volume.u_isoColour.rgb;
                if (labelsOn) {
                    // The structure the surface bounds: its label a little past the crossing, not the voxel it sits on.
                    let label = labelAt(uvw + ld * (0.75 / max(voxelsPerT, 1e-6)));
                    if (label > 0) { c = mix(c, labelLook(label).rgb, u_volume.u_visible.w); }
                }
                if (shading) {
                    let g = gradientAt(uvw);
                    let len = length(g);
                    let n = select(toEyeDir, -g / max(len, 1e-12), len > 1e-6);
                    litColour = shade(c, n, toEyeDir, false);
                } else {
                    flatColour = c;
                }
                transmittance = 0.0;
            }
        }
    }

    // A slice plane behind what was marched.
    var sliceDrawn = false;
    if (hasSlice && transmittance > 0.0 && surfaceT < 0.0) {
        let s = u_volume.u_sliceAt.w;
        flatColour = flatColour + transmittance * s * sliceColour(lo + ld * tSlice + vec3<f32>(0.5));
        transmittance = transmittance * (1.0 - s);
        sliceDrawn = true;
    }

    let alpha = 1.0 - transmittance;
    if (alpha <= 0.0) {
        if (surfaceMode) { discard; }
        return out;
    }
    out.color = vec4<f32>(finish(litColour, true) + finish(flatColour, false), alpha);
    if (surfaceT >= 0.0) { out.depth = depthOf(o + d * surfaceT); }
    else if (sliceDrawn) { out.depth = depthOf(o + d * tSlice); }
    else if (surfaceMode) { discard; }
    return out;
}
