// A flipbook baked from several directions (Cleo Creator's FX bake, `views`): a smoke plume seen from the side is not
// the plume seen from above, so the bake renders the same simulation from a ring of eye-level views, optionally a
// ring at 45° and one straight down, and the particle renderer draws whichever of them the camera is nearest to,
// blended (chunks/particleDraw.wgsl + particleBillboard.wgsl). One description of the set, shared by the bake and
// the shader's twin below, so the two cannot disagree on which view is which.
//
// Frame of reference: the EFFECT's, as the Creator bakes it -- +Y up, the front view looking along +Z. A view is a
// camera at `yaw` (degrees about +Y, 0 = front, 90 = the side view) and `pitch` (degrees above the horizon, looking
// down). Its basis is a real camera's: `dir` from the camera into the effect, `right` and `up` the image's axes,
// right x up = -dir -- at pitch 0 exactly the Creator's `viewBasis` for the same yaw.
//
// The views are stored view-major in one atlas: view k's frame f is cell `k * framesPerView + f`. Order: the eye-level
// ring (`ring` yaws, from `yaw` round), then the 45° ring (same yaws) when `ring45`, then the top when `top`.
//
// OR an octahedral set (`octahedral`: N), as an octahedral impostor's (terrain/octahedralImpostor.ts): N x N views over
// the upper hemisphere, view k at cell (k mod N, k div N) of a hemi-octahedral map, so they are spread evenly from the
// horizon to straight above. A camera anywhere sees the three views of the grid triangle round its direction, blended by
// their barycentric weights: the effect turns smoothly through every yaw and every elevation, with no tier or seam.

/** A flipbook's views, as a particle emitter's render settings carry them (`RenderSettings.views`). */
export interface ParticleViews {
    /** Eye-level views, evenly round the effect: 1, 4 or 8. One alone is the plume from every side. */
    ring: number;
    /** A second ring, the same yaws, at 45° above the horizon. */
    ring45: boolean;
    /** One view straight down. */
    top: boolean;
    /** Degrees about +Y of view 0 (the first of the eye-level ring), in the effect's frame. */
    yaw: number;
    /** Each particle turns its views by a random angle within ±this (degrees), so a puff of plumes is not one plume. */
    randomYaw: number;
    /**
     * Views per side of an octahedral set (see the header): N x N views from every angle above the horizon, in place
     * of the ring, the 45° ring and the top (which it ignores, as it does `yaw`). Absent or 0: the rings.
     */
    octahedral?: number;
}

/** The octahedral sets a bake makes: views per side. */
export const OCTAHEDRAL_VIEW_SIDES = [4, 6, 8] as const;

/** Views per side of `v`'s octahedral set, or 0 for a ring set. */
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
export function viewCount(v: Pick<ParticleViews, 'ring' | 'ring45' | 'top' | 'octahedral'>): number {
    const n = octahedralSide(v);
    if (n) return n * n;
    const ring = Math.max(1, Math.round(v.ring));
    return ring * (v.ring45 ? 2 : 1) + (v.top ? 1 : 0);
}

/** More than the plain single view: anything the renderer must blend. */
export function hasViews(v: Pick<ParticleViews, 'ring' | 'ring45' | 'top' | 'octahedral'> | null | undefined): boolean {
    return !!v && viewCount(v) > 1;
}

/** The elevations of the set's tiers, degrees: 0, then 45 and 90 where present. */
export function viewTiers(v: Pick<ParticleViews, 'ring45' | 'top'>): number[] {
    return [0, ...(v.ring45 ? [45] : []), ...(v.top ? [90] : [])];
}

/** View `index`'s camera: yaw and pitch, degrees. */
export function viewDirection(v: Pick<ParticleViews, 'ring' | 'ring45' | 'top' | 'yaw' | 'octahedral'>, index: number): { yaw: number; pitch: number } {
    const n = octahedralSide(v);
    if (n) {
        // The cell's direction d points at the camera, which looks along -d (viewBasisOf's `dir`). Straight above, the
        // yaw is 0: the top view continues view 0's frame, as a ring set's does.
        const d = hemiOctDecode((index % n) / (n - 1), Math.floor(index / n) / (n - 1));
        const level = Math.hypot(d[0], d[2]);
        return {
            yaw: level > 1e-5 ? (Math.atan2(-d[0], -d[2]) * 180) / Math.PI : 0,
            pitch: (Math.asin(Math.min(1, d[1])) * 180) / Math.PI,
        };
    }
    const ring = Math.max(1, Math.round(v.ring));
    const ringViews = ring * (v.ring45 ? 2 : 1);
    if (v.top && index >= ringViews) return { yaw: v.yaw, pitch: 90 };
    const tier = Math.floor(index / ring), j = index % ring;
    return { yaw: v.yaw + (j * 360) / ring, pitch: tier === 1 ? 45 : 0 };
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
 * The views a camera in direction `toEye` (a unit vector from the particle toward the camera, in the effect's frame)
 * sees the effect through, and how much of each: up to four, weights summing to 1. Between two tiers the nearer
 * yaws of each blend by elevation; within a ring the two yaws round the camera blend by angle. Below the horizon
 * reads as level: nothing is baked from underneath.
 */
export function viewWeights(v: Pick<ParticleViews, 'ring' | 'ring45' | 'top' | 'yaw' | 'octahedral'>, toEye: readonly number[]): { index: number; weight: number }[] {
    const n = octahedralSide(v);
    if (n) return octahedralWeights(n, toEye);
    const ring = Math.max(1, Math.round(v.ring));
    const tiers = viewTiers(v);
    const elevation = (Math.asin(Math.min(1, Math.max(0, toEye[1]))) * 180) / Math.PI;
    // The camera's yaw: the view whose `dir` points from it to the effect, so -toEye.
    const yaw = (Math.atan2(-toEye[0], -toEye[2]) * 180) / Math.PI;
    let t = tiers.length - 1, f = 0;
    for (let i = 0; i < tiers.length - 1; i++) {
        if (elevation < tiers[i + 1]) { t = i; f = (elevation - tiers[i]) / (tiers[i + 1] - tiers[i]); break; }
    }
    const out: { index: number; weight: number }[] = [];
    const add = (index: number, weight: number) => {
        if (weight <= 0) return;
        const have = out.find(o => o.index === index);
        if (have) have.weight += weight; else out.push({ index, weight });
    };
    const tier = (k: number, weight: number) => {
        if (v.top && k === tiers.length - 1 && tiers[k] === 90) { add(ring * (v.ring45 ? 2 : 1), weight); return; }
        const step = 360 / ring;
        let u = (yaw - v.yaw) / step;
        u = ((u % ring) + ring) % ring;
        const j = Math.floor(u), g = u - j;
        add(k * ring + j, weight * (1 - g));
        add(k * ring + ((j + 1) % ring), weight * g);
    };
    tier(t, 1 - f);
    if (f > 0 && t + 1 < tiers.length) tier(t + 1, f);
    return out;
}

/**
 * An octahedral set's three views round `toEye` and their barycentric weights: the grid triangle the direction falls in,
 * as an octahedral impostor picks its frames (geometryFoliageImpostor.wgsl). Below the horizon folds up.
 */
function octahedralWeights(n: number, toEye: readonly number[]): { index: number; weight: number }[] {
    const [u, v] = hemiOctEncode(toEye);
    const top = n - 1 - 1e-4;
    const gx = Math.min(top, Math.max(0, u * (n - 1))), gy = Math.min(top, Math.max(0, v * (n - 1)));
    const cx = Math.floor(gx), cy = Math.floor(gy), fx = gx - cx, fy = gy - cy;
    const at = (x: number, y: number) => y * n + x;
    const tri: [number, number][] = fx + fy < 1
        ? [[at(cx, cy), 1 - fx - fy], [at(cx + 1, cy), fx], [at(cx, cy + 1), fy]]
        : [[at(cx + 1, cy + 1), fx + fy - 1], [at(cx, cy + 1), 1 - fx], [at(cx + 1, cy), 1 - fy]];
    return tri.filter(([, w]) => w > 0).map(([index, weight]) => ({ index, weight }));
}
