/**
 * What a Wide Camera's picture shows where: a fisheye, a panorama or a whole 360 degrees, which no flat projection can
 * hold. The renderer draws the directions round the camera as up to six 90 degree views and joins them
 * (graphics/render/wideView.ts, wideResolve.wgsl, which holds these formulas again); a click, a ray and a world-space UI
 * go through the functions here, so they land where the picture shows things.
 *
 * Directions are in the camera's view space: +X right, +Y up, -Z forward. Pictures are in NDC: x and y from -1 to 1, y up.
 */

/** `fisheye` a round lens; `panoramic` a cylinder; `spherical` every direction, on a 2:1 picture (equirectangular). */
export type WideProjectionKind = 'fisheye' | 'panoramic' | 'spherical';
export const WIDE_PROJECTIONS: readonly WideProjectionKind[] = ['fisheye', 'panoramic', 'spherical'];

/**
 * How a fisheye spreads angles from its centre to its rim: `equidistant` evenly, `equalArea` so equal areas of the world
 * take equal areas of the picture, `stereographic` so shapes keep their proportions and grow towards the rim.
 */
export type FisheyeMapping = 'equidistant' | 'equalArea' | 'stereographic';
export const FISHEYE_MAPPINGS: readonly FisheyeMapping[] = ['equidistant', 'equalArea', 'stereographic'];

/** `circle` the whole round image inside the picture, `full` the round image cropped by the picture's corners. */
export type FisheyeFrame = 'circle' | 'full';
export const FISHEYE_FRAMES: readonly FisheyeFrame[] = ['circle', 'full'];

/** A Wide Camera's lens (`Camera.wide`). */
export interface WideLens {
    projection: WideProjectionKind;
    mapping: FisheyeMapping;
    frame: FisheyeFrame;
    /** Degrees: across a fisheye's circle, or a panorama's width. A spherical picture always holds 360. */
    angle: number;
    /** Degrees a panorama holds from bottom to top, 0 to keep the proportions at its centre. */
    verticalAngle: number;
    /** Pixels on a side of each of the views drawn round the camera. */
    faceSize: number;
    /** What a fisheye's picture shows outside its circle, linear RGB. */
    background: [number, number, number];
}

export const WIDE_LENS_DEFAULTS: Readonly<WideLens> = {
    projection: 'fisheye', mapping: 'equidistant', frame: 'circle', angle: 180, verticalAngle: 0, faceSize: 1024, background: [0, 0, 0],
};

export const WIDE_ANGLE_MIN = 10;
/** A stereographic fisheye's rim runs away to infinity at 360 degrees. */
const STEREOGRAPHIC_MAX = 340;
const PANORAMA_VERTICAL_MAX = 170;
const RAD = Math.PI / 180;

/** The numbers one lens gives at one aspect: what the formulas here and in the shader read. */
export interface WideShape {
    kind: 0 | 1 | 2;
    mapping: 0 | 1 | 2;
    /** Half the angle across, radians. */
    half: number;
    /** A fisheye's rim in half-heights of the picture; a panorama's tangent at its top edge. */
    extent: number;
    aspect: number;
}

export function wideShape(lens: Readonly<WideLens>, aspect: number): WideShape {
    const mapping = Math.max(0, FISHEYE_MAPPINGS.indexOf(lens.mapping)) as 0 | 1 | 2;
    const most = lens.projection === 'fisheye' && mapping === 2 ? STEREOGRAPHIC_MAX : 360;
    const half = Math.min(most, Math.max(WIDE_ANGLE_MIN, lens.angle)) / 2 * RAD;
    if (lens.projection === 'spherical') return { kind: 2, mapping, half: Math.PI, extent: 1, aspect };
    if (lens.projection === 'panoramic') {
        const vertical = Math.min(PANORAMA_VERTICAL_MAX, lens.verticalAngle);
        return { kind: 1, mapping, half, extent: vertical > 0 ? Math.tan(vertical / 2 * RAD) : half / aspect, aspect };
    }
    return { kind: 0, mapping, half, extent: lens.frame === 'full' ? Math.hypot(aspect, 1) : Math.min(aspect, 1), aspect };
}

/** The direction the picture shows at NDC (`x`, `y`), into `out`. False outside a fisheye's circle, where `out` is its rim's. */
export function wideDirection(s: WideShape, x: number, y: number, out: Float32Array | number[]): boolean {
    if (s.kind === 2) {
        const lon = x * Math.PI, lat = y * Math.PI / 2;
        out[0] = Math.sin(lon) * Math.cos(lat); out[1] = Math.sin(lat); out[2] = -Math.cos(lon) * Math.cos(lat);
        return true;
    }
    if (s.kind === 1) {
        const lon = x * s.half, up = y * s.extent, k = 1 / Math.hypot(1, up);
        out[0] = Math.sin(lon) * k; out[1] = up * k; out[2] = -Math.cos(lon) * k;
        return true;
    }
    const px = x * s.aspect, py = y, length = Math.hypot(px, py);
    const r = length / s.extent, inside = Math.min(r, 1);
    const theta = s.mapping === 1 ? 2 * Math.asin(inside * Math.sin(s.half / 2))
        : s.mapping === 2 ? 2 * Math.atan(inside * Math.tan(s.half / 2)) : inside * s.half;
    const k = length > 1e-9 ? Math.sin(theta) / length : 0;
    out[0] = px * k; out[1] = py * k; out[2] = -Math.cos(theta);
    return r <= 1;
}

/** Where the picture shows the direction (`x`, `y`, `z`; any length), as NDC into `out`. False when it does not hold it. */
export function wideProject(s: WideShape, x: number, y: number, z: number, out: Float32Array | number[]): boolean {
    const length = Math.hypot(x, y, z);
    if (!(length > 1e-9)) { out[0] = out[1] = 0; return false; }
    x /= length; y /= length; z /= length;
    if (s.kind === 2) {
        out[0] = Math.atan2(x, -z) / Math.PI;
        out[1] = Math.asin(Math.min(1, Math.max(-1, y))) / (Math.PI / 2);
        return true;
    }
    if (s.kind === 1) {
        out[0] = Math.atan2(x, -z) / s.half;
        out[1] = y / Math.max(1e-6, Math.hypot(x, z)) / s.extent;
        return Math.abs(out[0]) <= 1 && Math.abs(out[1]) <= 1;
    }
    const across = Math.hypot(x, y), theta = Math.atan2(across, -z);
    const r = s.mapping === 1 ? Math.sin(theta / 2) / Math.sin(s.half / 2)
        : s.mapping === 2 ? Math.tan(Math.min(theta, 3.1) / 2) / Math.tan(s.half / 2) : theta / s.half;
    const k = across > 1e-9 ? r * s.extent / across : 0;
    out[0] = x * k / s.aspect; out[1] = y * k;
    // Past 180 degrees the equal-area radius turns back on itself: the angle decides, not the radius.
    return theta <= s.half + 1e-6 && Math.abs(out[0]) <= 1 + 1e-6 && Math.abs(out[1]) <= 1 + 1e-6;
}

/** One of the six 90 degree views round the camera: where it looks and what is up in it, in view space. */
export interface WideFace {
    readonly forward: readonly [number, number, number];
    readonly up: readonly [number, number, number];
    readonly right: readonly [number, number, number];
}

/** Ahead, right, left, up, down, behind: the order `wideFaceOf` and the shader number them in. */
export const WIDE_FACES: readonly WideFace[] = [
    { forward: [0, 0, -1], up: [0, 1, 0], right: [1, 0, 0] },
    { forward: [1, 0, 0], up: [0, 1, 0], right: [0, 0, 1] },
    { forward: [-1, 0, 0], up: [0, 1, 0], right: [0, 0, -1] },
    { forward: [0, 1, 0], up: [0, 0, 1], right: [1, 0, 0] },
    { forward: [0, -1, 0], up: [0, 0, -1], right: [1, 0, 0] },
    { forward: [0, 0, 1], up: [0, 1, 0], right: [-1, 0, 0] },
];

/** The face a direction falls on. */
export function wideFaceOf(x: number, y: number, z: number): number {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    if (az >= ax && az >= ay) return z < 0 ? 0 : 5;
    if (ax >= ay) return x > 0 ? 1 : 2;
    return y > 0 ? 3 : 4;
}

/** Points on a side of the grid {@link wideFacesNeeded} looks at. */
const PROBES = 65;

/** The faces a picture shows any of, by looking at a grid of its points; one just past a grid point still counts. */
export function wideFacesNeeded(s: WideShape): number[] {
    const needed = new Set<number>([0]);
    const d = [0, 0, 0];
    for (let i = 0; i < PROBES; i++)
        for (let j = 0; j < PROBES; j++) {
            if (!wideDirection(s, i / (PROBES - 1) * 2 - 1, j / (PROBES - 1) * 2 - 1, d)) continue;
            const edge = Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])) * 0.95;
            if (d[0] >= edge) needed.add(1);
            if (-d[0] >= edge) needed.add(2);
            if (d[1] >= edge) needed.add(3);
            if (-d[1] >= edge) needed.add(4);
            if (d[2] >= edge) needed.add(5);
        }
    return [...needed].sort((a, b) => a - b);
}
