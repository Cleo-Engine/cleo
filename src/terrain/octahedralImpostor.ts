/**
 * Octahedral impostors: a model captured from a hemisphere of directions into one atlas, so a distant
 * instance can be drawn as a single camera-facing quad that still shows the right side of the model.
 *
 * ## Why, over the cross-quad card
 *
 * The card is one front elevation on two crossed quads. It reads as the model only from roughly level
 * and only far away: from above it collapses to two lines, and near enough to see parallax it reads as
 * what it is. That is what pushes a card's takeover out to ~8x the model's height. An octahedral impostor
 * stores N x N views over the upper hemisphere (hemi-octahedral mapping) and blends the three nearest to
 * the actual view direction, which holds up much closer — so the expensive mesh levels can hand over
 * earlier. It is a technique shipped game foliage uses (Brucks, 2018).
 *
 * ## The conventions, which the baker and geometryFoliageImpostor.wgsl / shadowMapImpostor.wgsl must share exactly
 *
 * - Frames sit on an N x N grid of hemi-octahedral coordinates `(i, j) / (N - 1)`, frame (i, j) at tile
 *   column i, row j of the atlas (row 0 at the TOP of the image, as the baker writes it).
 * - A frame's direction D points FROM the model's centre TOWARD the camera that captured it.
 * - Each frame is an orthographic capture of the sphere of `radius` around `center`, looking along -D,
 *   with image right = T and image up = B from {@link frameBasis}.
 * - It is DRAWN as one card square to the camera: the three frames round the view are blended on it, each
 *   sampled at the card's own uv turned to the frame's axes as they lie on the card ({@link frameCardUv}),
 *   never re-projected onto each frame's plane, which made three frames read as three crossing cards. Below
 *   the horizon the frames are picked as from the horizon ({@link pickDirection}).
 *
 * Pure and dependency-free so the conventions are unit-testable without a GPU.
 */

export type V3 = [number, number, number];

/** Views per side by default: 8 x 8 = 64 frames. */
export const OCTA_DEFAULT_FRAMES = 8;

/** Unit direction (y >= 0) -> hemi-octahedral uv in [0, 1]². Directions below the horizon fold up. */
export function hemiOctEncode(d: V3): [number, number] {
    const x = d[0], z = d[2], y = Math.abs(d[1]);
    const s = Math.abs(x) + y + Math.abs(z) || 1;
    const px = x / s, pz = z / s;
    return [(px + pz) * 0.5 + 0.5, (px - pz) * 0.5 + 0.5];
}

/** Hemi-octahedral uv in [0, 1]² -> unit direction with y >= 0. The inverse of {@link hemiOctEncode}. */
export function hemiOctDecode(u: number, v: number): V3 {
    const a = u * 2 - 1, b = v * 2 - 1;
    const x = (a + b) * 0.5, z = (a - b) * 0.5;
    const y = Math.max(0, 1 - Math.abs(x) - Math.abs(z));
    const len = Math.hypot(x, y, z) || 1;
    return [x / len, y / len, z / len];
}

/** The direction of frame (i, j) on an N x N grid. */
export function frameDirection(i: number, j: number, frames: number): V3 {
    const n = Math.max(2, frames) - 1;
    return hemiOctDecode(i / n, j / n);
}

/**
 * The capture basis for a view along -`d`: image right `t` and image up `b`, with `t`, `b`, `d`
 * right-handed. Near the zenith world-up is parallel to `d`, so +Z stands in for it there.
 */
export function frameBasis(d: V3): { t: V3; b: V3 } {
    const up: V3 = Math.abs(d[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
    // t = normalize(up x d)
    let tx = up[1] * d[2] - up[2] * d[1], ty = up[2] * d[0] - up[0] * d[2], tz = up[0] * d[1] - up[1] * d[0];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    // b = d x t
    const bx = d[1] * tz - d[2] * ty, by = d[2] * tx - d[0] * tz, bz = d[0] * ty - d[1] * tx;
    return { t: [tx, ty, tz], b: [bx, by, bz] };
}

/**
 * Where world point `p` lands in frame `d`'s image, as uv in [0, 1]² (v = 0 at the BOTTOM of the frame),
 * for an impostor of `radius` around `center`.
 */
export function frameUv(p: V3, center: V3, radius: number, d: V3): [number, number] {
    const { t, b } = frameBasis(d);
    const lx = p[0] - center[0], ly = p[1] - center[1], lz = p[2] - center[2];
    const r2 = 2 * Math.max(radius, 1e-6);
    return [(lx * t[0] + ly * t[1] + lz * t[2]) / r2 + 0.5, (lx * b[0] + ly * b[1] + lz * b[2]) / r2 + 0.5];
}

/** The direction frames are picked by: `view` brought up to the horizon (nothing is baked from underneath). */
export function pickDirection(view: V3): V3 {
    const x = view[0], y = Math.max(0, view[1]), z = view[2];
    const l = Math.hypot(x, y, z);
    return l > 1e-4 ? [x / l, y / l, z / l] : [0, 0, -1];
}

/**
 * Where the card point `q` (model space, from the centre, square to the unit `view`) samples frame `d`: the card's
 * own position turned to the frame's image axes as they lie on the card, at one scale for every frame (uv in
 * [0, 1]², v = 0 at the BOTTOM). The frame the camera looks along gives exactly {@link frameUv}. `cardRight` stands in
 * where the frame's right is edge-on to the card.
 */
export function frameCardUv(q: V3, view: V3, cardRight: V3, radius: number, d: V3): [number, number] {
    const { t } = frameBasis(d);
    const along = t[0] * view[0] + t[1] * view[1] + t[2] * view[2];
    let rx = t[0] - view[0] * along, ry = t[1] - view[1] * along, rz = t[2] - view[2] * along;
    let l = Math.hypot(rx, ry, rz);
    if (l < 1e-3) { rx = cardRight[0]; ry = cardRight[1]; rz = cardRight[2]; l = Math.hypot(rx, ry, rz) || 1; }
    rx /= l; ry /= l; rz /= l;
    // b' = view x r'
    const bx = view[1] * rz - view[2] * ry, by = view[2] * rx - view[0] * rz, bz = view[0] * ry - view[1] * rx;
    const r2 = 2 * Math.max(radius, 1e-6);
    return [(q[0] * rx + q[1] * ry + q[2] * rz) / r2 + 0.5, (q[0] * bx + q[1] * by + q[2] * bz) / r2 + 0.5];
}

/**
 * The three frames to blend for a view direction (model space, pointing from the centre to the eye), and
 * their weights: the corners of the grid triangle the direction falls in, barycentric. Sums to 1. Below the
 * horizon, as from the horizon.
 */
export function frameBlend(view: V3, frames: number): { cells: [number, number][]; weights: [number, number, number] } {
    const n = Math.max(2, frames) - 1;
    const [u, v] = hemiOctEncode(pickDirection(view));
    const gx = Math.min(n - 1e-6, Math.max(0, u * n)), gy = Math.min(n - 1e-6, Math.max(0, v * n));
    const cx = Math.floor(gx), cy = Math.floor(gy);
    const fx = gx - cx, fy = gy - cy;
    if (fx + fy < 1) return { cells: [[cx, cy], [cx + 1, cy], [cx, cy + 1]], weights: [1 - fx - fy, fx, fy] };
    return { cells: [[cx + 1, cy + 1], [cx, cy + 1], [cx + 1, cy]], weights: [fx + fy - 1, 1 - fx, 1 - fy] };
}

/** An octahedral impostor's description, as a foliage rule and layer carry it. */
// The atlas' description and its parser live in graphics/octahedralInfo.ts: a placed model's LOD group reads them
// too, and the runtime core must reach none of the landscape feature's modules.
export { parseOctahedralInfo, type OctahedralImpostorInfo } from '../graphics/octahedralInfo';
