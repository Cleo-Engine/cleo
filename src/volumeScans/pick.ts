// Picking and sampling a Volume Scan on the CPU, through its pick grid (the scan itself when it is at most PICK_MAX
// voxels a side, a coarser copy when larger): the same march the GPU draws, at the pick grid's resolution, so a click
// lands on what is drawn.

import type { VolumePickGrid } from './stream';
import { ORGAN_OPACITY, labelSolidity, transferAlpha, type VolumeLook } from './look';

/** A ray in the scan's unit box (-0.5..0.5) and in its node's local frame, on one parameter t. */
export interface VolumeRay {
    /** Origin and direction in the unit box. */
    o: readonly number[];
    d: readonly number[];
    /** Origin and direction in the node's local frame (metres). */
    oL: readonly number[];
    dL: readonly number[];
    /** Millimetres of the scan one unit of t crosses. */
    mmPerT: number;
}

/** The stored value (0..1) at unit-box point `b`, trilinear between the pick grid's voxels. */
export function sampleGrid(grid: VolumePickGrid, b: readonly number[]): number {
    const [nx, ny, nz] = grid.dims;
    const x = Math.min(nx - 1, Math.max(0, (b[0] + 0.5) * nx - 0.5));
    const y = Math.min(ny - 1, Math.max(0, (b[1] + 0.5) * ny - 0.5));
    const z = Math.min(nz - 1, Math.max(0, (b[2] + 0.5) * nz - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
    const fx = x - x0, fy = y - y0, fz = z - z0;
    const v = grid.values;
    const at = (i: number, j: number, k: number) => v[(k * ny + j) * nx + i];
    const c00 = at(x0, y0, z0) * (1 - fx) + at(x1, y0, z0) * fx;
    const c10 = at(x0, y1, z0) * (1 - fx) + at(x1, y1, z0) * fx;
    const c01 = at(x0, y0, z1) * (1 - fx) + at(x1, y0, z1) * fx;
    const c11 = at(x0, y1, z1) * (1 - fx) + at(x1, y1, z1) * fx;
    return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
}

/** The label at unit-box point `b` (the nearest voxel's; 0 when the scan has none). */
export function labelAt(grid: VolumePickGrid, b: readonly number[]): number {
    if (!grid.labels) return 0;
    const [nx, ny, nz] = grid.dims;
    const i = Math.min(nx - 1, Math.max(0, Math.floor((b[0] + 0.5) * nx)));
    const j = Math.min(ny - 1, Math.max(0, Math.floor((b[1] + 0.5) * ny)));
    const k = Math.min(nz - 1, Math.max(0, Math.floor((b[2] + 0.5) * nz)));
    return grid.labels[(k * ny + j) * nx + i];
}

/** Whether voxels of label `label` are drawn. */
export function labelShows(look: VolumeLook, label: number): boolean {
    if (!look.labelsShown) return true;
    if (label === 0) return look.unlabelledShown;
    return look.labels[label]?.shown ?? true;
}

/** The t range a ray spends inside the box `min`..`max` (origin `o`, direction `d`), or null when it misses. */
export function slab(o: readonly number[], d: readonly number[], min: readonly number[], max: readonly number[]): [number, number] | null {
    let t0 = -Infinity, t1 = Infinity;
    for (let a = 0; a < 3; a++) {
        if (Math.abs(d[a]) < 1e-12) {
            if (o[a] < min[a] || o[a] > max[a]) return null;
            continue;
        }
        let ta = (min[a] - o[a]) / d[a], tb = (max[a] - o[a]) / d[a];
        if (ta > tb) { const s = ta; ta = tb; tb = s; }
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
    }
    return t1 >= t0 ? [t0, t1] : null;
}

const BOX_MIN = [-0.5, -0.5, -0.5], BOX_MAX = [0.5, 0.5, 0.5];

/** The t range of `ray` inside the scan and its clip box (and in front of the eye, short of `maxT`), or null. */
export function rayRange(look: VolumeLook, ray: VolumeRay, maxT: number): [number, number] | null {
    const box = slab(ray.o, ray.d, BOX_MIN, BOX_MAX);
    if (!box) return null;
    let t0 = Math.max(0, box[0]), t1 = Math.min(maxT, box[1]);
    if (look.crop.enabled) {
        const crop = slab(ray.oL, ray.dL, look.crop.min, look.crop.max);
        if (!crop) return null;
        t0 = Math.max(t0, crop[0]);
        t1 = Math.min(t1, crop[1]);
    }
    return t1 > t0 ? [t0, t1] : null;
}

/** The nearest slice plane the ray meets in `range` (t), or Infinity. */
export function sliceHit(look: VolumeLook, ray: VolumeRay, range: readonly [number, number]): number {
    let best = Infinity;
    if (look.sliceOpacity <= 0) return best;
    for (let a = 0; a < 3; a++) {
        if (!look.slicesOn[a] || Math.abs(ray.dL[a]) < 1e-12) continue;
        const t = (look.sliceAt[a] - ray.oL[a]) / ray.dL[a];
        if (t >= range[0] && t <= range[1] && t < best) best = t;
    }
    return best;
}

/**
 * Where `ray` first meets what the node draws (its scan in its mode, or a slice plane), as t; null when it meets
 * nothing before `maxT`. The scan is marched at half a pick voxel a step.
 */
export function pickVolume(grid: VolumePickGrid, look: VolumeLook, ray: VolumeRay, maxT: number): number | null {
    const range = rayRange(look, ray, maxT);
    if (!range) return null;
    const slice = sliceHit(look, ray, range);
    if (!look.volumeShown) return Number.isFinite(slice) ? slice : null;
    const end = Math.min(range[1], slice);
    const [nx, ny, nz] = grid.dims;
    const voxelsPerT = Math.hypot(ray.d[0] * nx, ray.d[1] * ny, ray.d[2] * nz);
    if (!(voxelsPerT > 0)) return Number.isFinite(slice) ? slice : null;
    const dt = 0.5 / voxelsPerT;
    const p = [0, 0, 0];
    const at = (t: number) => { p[0] = ray.o[0] + ray.d[0] * t; p[1] = ray.o[1] + ray.d[1] * t; p[2] = ray.o[2] + ray.d[2] * t; return p; };
    let hit: number | null = null;
    if (look.mode === 'tissue') {
        const stepMm = dt * ray.mmPerT;
        let transmittance = 1;
        for (let t = range[0] + dt * 0.5; t < end; t += dt) {
            const b = at(t);
            const label = labelAt(grid, b);
            if (!labelShows(look, label)) continue;
            let a = transferAlpha(look.transfer.alpha, sampleGrid(grid, b), look.lowN, look.widthN);
            if (look.labelsShown && label > 0) a = Math.max(a, ORGAN_OPACITY * labelSolidity(look.labelOpacity));
            if (a <= 0) continue;
            const step = a >= 1 ? 1 : 1 - Math.pow(1 - a, stepMm * look.density);
            transmittance *= 1 - step;
            if (transmittance <= 0.5) { hit = t; break; }
        }
    } else if (look.mode === 'surface') {
        let prevT = range[0];
        for (let t = range[0]; t < end; t += dt) {
            const b = at(t);
            if (!labelShows(look, labelAt(grid, b))) { prevT = t; continue; }
            if (sampleGrid(grid, b) >= look.isoN) {
                // Bisect between the last sample below and this one.
                let lo = prevT, hi = t;
                for (let k = 0; k < 8 && hi > lo; k++) {
                    const mid = (lo + hi) / 2;
                    if (sampleGrid(grid, at(mid)) >= look.isoN) hi = mid; else lo = mid;
                }
                hit = hi;
                break;
            }
            prevT = t;
        }
    } else {
        // The brightest: where along the ray the most is, when that shows in the window at all.
        let best = -Infinity, bestT = -1;
        for (let t = range[0] + dt * 0.5; t < end; t += dt) {
            const b = at(t);
            if (!labelShows(look, labelAt(grid, b))) continue;
            const v = sampleGrid(grid, b);
            if (v > best) { best = v; bestT = t; }
        }
        if (bestT >= 0 && best > look.lowN + look.widthN * 0.02) hit = bestT;
    }
    if (hit === null) return Number.isFinite(slice) ? slice : null;
    return Math.min(hit, slice);
}
