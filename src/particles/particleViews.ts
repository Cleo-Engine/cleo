// A flipbook baked from every angle (Cleo Creator's FX bake, `views`): a smoke plume seen from the side is not the plume
// seen from above, so the bake renders the same simulation from N x N directions over the upper hemisphere, as an
// octahedral impostor's are (terrain/octahedralImpostor.ts), and the particle renderer shows the ones the camera is
// nearest to, blended (chunks/particleDraw.wgsl + particleBillboard.wgsl). One description of the set, shared by the bake
// and the shader's twin below, so the two cannot disagree on which view is which.
//
// Frame of reference: the EFFECT's, as the Creator bakes it -- +Y up, the front view looking along +Z. A view is a
// camera at `yaw` (degrees about +Y, 0 = front, 90 = the side view) and `pitch` (degrees above the horizon, looking
// down). Its basis is a real camera's: `dir` from the camera into the effect, `right` and `up` the image's axes,
// right x up = -dir -- at pitch 0 exactly the Creator's `viewBasis` for the same yaw.
//
// The views are stored view-major in one atlas: view k's frame f is cell `k * framesPerView + f`, view k the cell
// (k mod N, k div N) of a hemi-octahedral map, so they are spread evenly from the horizon to straight above.
//
// HOW IT IS DRAWN. One card, always square to the camera. The three views of the grid triangle round the camera's
// direction are blended on it by their barycentric weights, each sampled at the card's own uv turned to that view's
// image axes as they lie on the card (`viewCardUv`): never re-projected onto the view's own plane, which made three
// views read as three crossing cards. Below the horizon the views are picked as from the horizon (nothing is baked from
// underneath), so a plume seen from below shows its side, upright, on the same card.

import { viewAxesOnCard } from '../core/math';

/** A flipbook's views, as a particle emitter's render settings carry them (`RenderSettings.views`). */
export interface ParticleViews {
    /** Views per side: N x N views from every angle above the horizon (OCTAHEDRAL_VIEW_SIDES). */
    octahedral: number;
    /** Each particle turns its views by a random angle within ±this (degrees), so a puff of plumes is not one plume. */
    randomYaw: number;
    /**
     * Where the effect's body sits, in tiles from the middle of the card, in the effect's frame (+Y up, the front view
     * looking along +Z): each view is shifted so this point lies where the camera sees it, so the views agree where
     * they blend (one point of parallax, as an impostor's depth gives each pixel). A plume rising from the floor of its
     * box sits low; the bake finds it ({@link fitViewAnchor}). Absent: the middle.
     */
    anchor?: readonly [number, number, number];
}

/** A view set's anchor read from a file: three finite numbers, each within half a tile, or undefined (the middle). */
export function parseViewAnchor(raw: unknown): [number, number, number] | undefined {
    if (!Array.isArray(raw) || raw.length !== 3) return undefined;
    const a = raw.map(x => Number(x));
    if (!a.every(Number.isFinite)) return undefined;
    const c = a.map(x => Math.min(0.5, Math.max(-0.5, x))) as [number, number, number];
    return c.some(x => Math.abs(x) > 1e-4) ? c : undefined;
}

/** The sets a bake makes: views per side. */
export const OCTAHEDRAL_VIEW_SIDES = [4, 6, 8] as const;

/** Views per side of `v`, or 0 for one view. */
export function octahedralSide(v: Pick<ParticleViews, 'octahedral'> | null | undefined): number {
    const n = Math.round(Number(v?.octahedral) || 0);
    return n >= 2 ? Math.min(16, n) : 0;
}

/** A direction -> its hemi-octahedral uv in [0, 1]² (below the horizon folds up onto the one above). */
export function hemiOctEncode(d: readonly number[]): [number, number] {
    const s = Math.max(Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]), 1e-6);
    const px = d[0] / s, pz = d[2] / s;
    return [(px + pz) * 0.5 + 0.5, (px - pz) * 0.5 + 0.5];
}

/** Hemi-octahedral uv -> the unit direction it stands for, y >= 0. */
export function hemiOctDecode(u: number, v: number): [number, number, number] {
    const a = u * 2 - 1, b = v * 2 - 1;
    const x = (a + b) * 0.5, z = (a - b) * 0.5, y = Math.max(0, 1 - Math.abs(x) - Math.abs(z));
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
}

type V3 = [number, number, number];

/** How many views the set holds. */
export function viewCount(v: Pick<ParticleViews, 'octahedral'>): number {
    const n = octahedralSide(v);
    return n ? n * n : 1;
}

/** More than the plain single view: anything the renderer must blend. */
export function hasViews(v: Pick<ParticleViews, 'octahedral'> | null | undefined): boolean {
    return octahedralSide(v) > 0;
}

/**
 * View `index`'s camera: yaw and pitch, degrees. The cell's direction points at the camera, which looks back along it
 * (viewBasisOf's `dir`). Straight above, the yaw is 0.
 */
export function viewDirection(v: Pick<ParticleViews, 'octahedral'>, index: number): { yaw: number; pitch: number } {
    const n = Math.max(2, octahedralSide(v));
    const d = hemiOctDecode((index % n) / (n - 1), Math.floor(index / n) / (n - 1));
    const level = Math.hypot(d[0], d[2]);
    return {
        yaw: level > 1e-5 ? (Math.atan2(-d[0], -d[2]) * 180) / Math.PI : 0,
        pitch: (Math.asin(Math.min(1, d[1])) * 180) / Math.PI,
    };
}

/** A camera's basis at `yawDeg` / `pitchDeg` (see the header): at pitch 0, the Creator's `viewBasis`. */
export function viewBasisOf(yawDeg: number, pitchDeg: number): { dir: V3; right: V3; up: V3 } {
    const a = (yawDeg * Math.PI) / 180, p = (pitchDeg * Math.PI) / 180;
    const ca = Math.cos(a), sa = Math.sin(a), cp = Math.cos(p), sp = Math.sin(p);
    const dir: V3 = [cp * sa, -sp, cp * ca];
    const right: V3 = [-ca, 0, sa];
    // up = right x dir: (0, 1, 0) at pitch 0, tilting toward the view as it looks down.
    const up: V3 = [right[1] * dir[2] - right[2] * dir[1], right[2] * dir[0] - right[0] * dir[2], right[0] * dir[1] - right[1] * dir[0]];
    return { dir, right, up };
}

/**
 * The direction the views are picked by: `toEye` brought up to the horizon, as nothing is baked from underneath;
 * straight up from below, the front view's.
 */
export function pickDirection(toEye: readonly number[]): V3 {
    const x = toEye[0], y = Math.max(0, toEye[1]), z = toEye[2];
    const l = Math.hypot(x, y, z);
    return l > 1e-4 ? [x / l, y / l, z / l] : [0, 0, -1];
}

/**
 * The views a camera in direction `toEye` (a unit vector from the particle toward the camera, in the effect's frame)
 * sees the effect through, and how much of each: the three views of the grid triangle round the (lifted) direction, by
 * their barycentric weights, as an octahedral impostor picks its frames (geometryFoliageImpostor.wgsl).
 */
export function viewWeights(v: Pick<ParticleViews, 'octahedral'>, toEye: readonly number[]): { index: number; weight: number }[] {
    const n = octahedralSide(v);
    if (!n) return [{ index: 0, weight: 1 }];
    const [u, w] = hemiOctEncode(pickDirection(toEye));
    const top = n - 1 - 1e-4;
    const gx = Math.min(top, Math.max(0, u * (n - 1))), gy = Math.min(top, Math.max(0, w * (n - 1)));
    const cx = Math.floor(gx), cy = Math.floor(gy), fx = gx - cx, fy = gy - cy;
    const at = (x: number, y: number) => y * n + x;
    const tri: [number, number][] = fx + fy < 1
        ? [[at(cx, cy), 1 - fx - fy], [at(cx + 1, cy), fx], [at(cx, cy + 1), fy]]
        : [[at(cx + 1, cy + 1), fx + fy - 1], [at(cx, cy + 1), 1 - fx], [at(cx + 1, cy), 1 - fy]];
    return tri.filter(([, weight]) => weight > 0).map(([index, weight]) => ({ index, weight }));
}

/**
 * How much an effect's height outweighs its breadth when a view is turned onto the card (core/math.ts
 * `viewAxesOnCard`): an effect stands upright, so its views keep their uprights in line where they blend.
 */
export const VIEW_UPRIGHT = 4;

/**
 * Where the card point `q` (in the effect's frame, from the card's centre, square to `toEye`) samples view `index`'s
 * tile, 0..1: the card's own position, turned by the view's image axes as they best lie on the card (`viewAxesOnCard`).
 * No re-projection and no foreshortening, so every blended view shares the one card; the view the camera looks along
 * is the card itself. `cardRight` is the card's right; `half` is the tile's half-size.
 */
export function viewCardUv(v: Pick<ParticleViews, 'octahedral' | 'anchor'>, index: number, q: readonly number[],
                           toEye: readonly number[], cardRight: readonly number[], half: number): [number, number] {
    const d = viewDirection(v, index);
    const { right, up } = viewBasisOf(d.yaw, d.pitch);
    const [r, u] = viewAxesOnCard(right, up, toEye, cardRight, VIEW_UPRIGHT);
    const s = 1 / (2 * Math.max(half, 1e-6));
    // The anchor: where the camera sees it on the card goes where the view shows it.
    const p = v.anchor ?? [0, 0, 0];
    const dx = p[0] * (right[0] - r[0]) + p[1] * (right[1] - r[1]) + p[2] * (right[2] - r[2]);
    const dy = p[0] * (up[0] - u[0]) + p[1] * (up[1] - u[1]) + p[2] * (up[2] - u[2]);
    return [(q[0] * r[0] + q[1] * r[1] + q[2] * r[2]) * s + 0.5 + dx, (q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) * s + 0.5 + dy];
}

/**
 * Where an effect's body sits (`ParticleViews.anchor`), from where each view shows it: `offsets[k]` is view k's image
 * centre of mass, in tiles from the tile's middle (x right, y up), with its weight (the view's coverage; 0 leaves it
 * out). The point whose projection into every view lies closest to them, least squares; null when the views cannot
 * place it (fewer than two that show anything).
 */
export function fitViewAnchor(v: Pick<ParticleViews, 'octahedral'>, offsets: readonly { x: number; y: number; weight: number }[]): [number, number, number] | null {
    // Normal equations: sum w (r r^T + u u^T) P = sum w (r x + u y).
    const m = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0];
    let used = 0;
    offsets.forEach((o, k) => {
        if (!(o.weight > 0) || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return;
        used++;
        const d = viewDirection(v, k);
        const { right, up } = viewBasisOf(d.yaw, d.pitch);
        for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) m[i * 3 + j] += o.weight * (right[i] * right[j] + up[i] * up[j]);
            b[i] += o.weight * (right[i] * o.x + up[i] * o.y);
        }
    });
    if (used < 2) return null;
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    if (Math.abs(det) < 1e-9) return null;
    // Cramer's rule.
    const col = (c: number) => { const t = m.slice(); for (let i = 0; i < 3; i++) t[i * 3 + c] = b[i]; return t; };
    const det3 = (t: number[]) => t[0] * (t[4] * t[8] - t[5] * t[7]) - t[1] * (t[3] * t[8] - t[5] * t[6]) + t[2] * (t[3] * t[7] - t[4] * t[6]);
    return [det3(col(0)) / det, det3(col(1)) / det, det3(col(2)) / det];
}
