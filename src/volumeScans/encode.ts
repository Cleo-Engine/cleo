// Building a Volume Scan payload (container.ts) from a grid of values: the scan made smaller when asked, its values
// scaled into 0..1 and stored as halves or bytes, the empty-space bricks, the pick grid, the histogram and the window
// a new node starts with. Studio's import worker calls it once the file is read (applications/studio/src/utils/scans/
// volume); tests and tools build scans with it too.
//
// Pure arithmetic over typed arrays: no engine module beyond the container's constants.

import { floatToHalf } from '../core/math';
import {
    HISTOGRAM_BINS, VOLUME_BRICK, VOLUME_MAGIC, VOLUME_SLAB, VOLUME_VERSION, boxToLocalOf, brickDims, labelColour, pickDimsOf, slabSlices, volumeParts,
    type VolumeHeader, type VolumeLabel, type VolumePrecision, type VolumeWindow,
} from './container';
import { encodeContainer } from '../core/assets/payloadContainer';

/** A scan as read from its file. */
export interface VolumeGrid {
    dims: [number, number, number];
    /** Millimetres between voxel centres along i, j, k. */
    spacing: [number, number, number];
    /** Voxel index to the patient's frame (millimetres; x left, y back, z up), column-major 4x4. */
    toPatient: number[];
    /** The values, x fastest, then y, then z (any numeric typed array). */
    values: ArrayLike<number>;
    /** Labels on the same voxels (0: none), or null. */
    labels: Uint8Array | null;
    modality: string;
    unit: string;
    windows: VolumeWindow[];
    labelDefs: VolumeLabel[];
}

export interface VolumeEncodeOptions {
    precision: VolumePrecision;
    /** Voxels merged into one along each axis (1: as read). */
    shrink: [number, number, number];
}

/** A built payload: its header and its parts, ready for encodeContainer. */
export interface EncodedVolume {
    header: VolumeHeader;
    parts: Uint8Array[];
}

/** The lowest a CT value goes: air. Lower values are the scanner's padding outside its field of view. */
const CT_AIR = -1024;

/** The grid `shrink` times smaller: values averaged over each block, labels by the most common in it. */
export function shrinkGrid(grid: VolumeGrid, shrink: readonly number[]): VolumeGrid {
    const [fx, fy, fz] = shrink.map(f => Math.max(1, Math.round(f)));
    if (fx === 1 && fy === 1 && fz === 1) return grid;
    const [nx, ny, nz] = grid.dims;
    const mx = Math.ceil(nx / fx), my = Math.ceil(ny / fy), mz = Math.ceil(nz / fz);
    const values = new Float32Array(mx * my * mz);
    const labels = grid.labels ? new Uint8Array(mx * my * mz) : null;
    const counts = new Uint16Array(256);
    const seen: number[] = [];
    const src = grid.values, srcLabels = grid.labels;
    for (let k = 0; k < mz; k++) {
        for (let j = 0; j < my; j++) {
            for (let i = 0; i < mx; i++) {
                let sum = 0, n = 0;
                for (let z = k * fz; z < Math.min(nz, (k + 1) * fz); z++) {
                    for (let y = j * fy; y < Math.min(ny, (j + 1) * fy); y++) {
                        const row = (z * ny + y) * nx;
                        for (let x = i * fx; x < Math.min(nx, (i + 1) * fx); x++) {
                            sum += src[row + x];
                            n++;
                            if (srcLabels) {
                                const l = srcLabels[row + x];
                                if (counts[l] === 0) seen.push(l);
                                counts[l]++;
                            }
                        }
                    }
                }
                const at = (k * my + j) * mx + i;
                values[at] = n > 0 ? sum / n : 0;
                if (labels) {
                    let best = 0, bestCount = -1;
                    for (const l of seen) {
                        // A labelled voxel wins a tie with the unlabelled: thin structures survive the shrink.
                        if (counts[l] > bestCount || (counts[l] === bestCount && l > 0 && best === 0)) { best = l; bestCount = counts[l]; }
                        counts[l] = 0;
                    }
                    seen.length = 0;
                    labels[at] = best;
                }
            }
        }
    }
    // The voxels grew: the first new one's centre sits where the middle of its block was.
    const t = grid.toPatient;
    const scaleCol = (c: number, f: number) => [t[c * 4] * f, t[c * 4 + 1] * f, t[c * 4 + 2] * f, 0];
    const shift = [(fx - 1) / 2, (fy - 1) / 2, (fz - 1) / 2];
    const origin = [0, 1, 2].map(r => t[12 + r] + t[r] * shift[0] + t[4 + r] * shift[1] + t[8 + r] * shift[2]);
    return {
        ...grid, dims: [mx, my, mz],
        spacing: [grid.spacing[0] * fx, grid.spacing[1] * fy, grid.spacing[2] * fz],
        toPatient: [...scaleCol(0, fx), ...scaleCol(1, fy), ...scaleCol(2, fz), origin[0], origin[1], origin[2], 1],
        values, labels,
    };
}

/** The value range the stored 0..1 spans: the grid's own, a CT's padding below air left out. */
export function valueRange(grid: Pick<VolumeGrid, 'values' | 'modality' | 'unit'>): [number, number] {
    let min = Infinity, max = -Infinity;
    const v = grid.values;
    for (let i = 0; i < v.length; i++) {
        const x = v[i];
        if (!(x === x)) continue;
        if (x < min) min = x;
        if (x > max) max = x;
    }
    if (!Number.isFinite(min)) return [0, 1];
    if (isCt(grid) && min < CT_AIR) min = Math.min(CT_AIR, max);
    if (max <= min) max = min + 1;
    return [min, max];
}

function isCt(grid: Pick<VolumeGrid, 'modality' | 'unit'>): boolean {
    return grid.modality.toUpperCase() === 'CT' || grid.unit === 'HU';
}

/** The window a new node starts with: the file's first, a soft-tissue one for a CT, else one over most of the values. */
export function defaultWindowOf(grid: Pick<VolumeGrid, 'windows' | 'modality' | 'unit'>, histogram: readonly number[], min: number, max: number): { centre: number; width: number } {
    if (grid.windows.length > 0) return { centre: grid.windows[0].centre, width: Math.max(1, grid.windows[0].width) };
    if (isCt(grid)) return { centre: 40, width: 400 };
    // From the 1st to the 99.5th percentile of what is not the background (the lowest bin).
    const bins = histogram.length;
    let total = 0;
    for (let b = 1; b < bins; b++) total += histogram[b];
    if (total === 0) return { centre: (min + max) / 2, width: Math.max(1e-6, max - min) };
    const at = (q: number) => {
        let acc = 0;
        for (let b = 1; b < bins; b++) { acc += histogram[b]; if (acc >= q * total) return min + ((b + 0.5) / bins) * (max - min); }
        return max;
    };
    const lo = at(0.01), hi = at(0.995);
    return { centre: (lo + hi) / 2, width: Math.max(1e-6, hi - lo) };
}

/** Build the payload of `grid` (made `shrink` times smaller first). */
export function encodeVolume(source: VolumeGrid, options: VolumeEncodeOptions): EncodedVolume {
    const grid = shrinkGrid(source, options.shrink);
    const [nx, ny, nz] = grid.dims;
    const count = nx * ny * nz;
    const [min, max] = valueRange(grid);
    const span = max - min;
    const precision = options.precision;

    // Stored values, 0..1, worked out where they are needed (a copy of a large scan as floats would be gigabytes),
    // and the histogram over them.
    const raw = grid.values;
    const normalized = (i: number): number => {
        const x = raw[i];
        return x === x ? Math.min(1, Math.max(0, (x - min) / span)) : 0;
    };
    const histogram = new Array<number>(HISTOGRAM_BINS).fill(0);
    for (let i = 0; i < count; i++) histogram[Math.min(HISTOGRAM_BINS - 1, Math.floor(normalized(i) * HISTOGRAM_BINS))]++;
    const stored = (from: number, n: number): Uint8Array => {
        if (precision === 8) {
            const out = new Uint8Array(n);
            for (let i = 0; i < n; i++) out[i] = Math.round(normalized(from + i) * 255);
            return out;
        }
        const out = new Uint8Array(n * 2);
        const view = new DataView(out.buffer);
        for (let i = 0; i < n; i++) view.setUint16(i * 2, floatToHalf(normalized(from + i)), true);
        return out;
    };

    // The bricks: the least and most value of each, one voxel round it (the filtering reaches that far).
    const bricks = brickDims(grid.dims);
    const [bx, by, bz] = bricks;
    const brickBytes = new Uint8Array(bx * by * bz * 4);
    for (let k = 0; k < bz; k++) {
        for (let j = 0; j < by; j++) {
            for (let i = 0; i < bx; i++) {
                let lo = Infinity, hi = -Infinity;
                const z0 = Math.max(0, k * VOLUME_BRICK - 1), z1 = Math.min(nz, (k + 1) * VOLUME_BRICK + 1);
                const y0 = Math.max(0, j * VOLUME_BRICK - 1), y1 = Math.min(ny, (j + 1) * VOLUME_BRICK + 1);
                const x0 = Math.max(0, i * VOLUME_BRICK - 1), x1 = Math.min(nx, (i + 1) * VOLUME_BRICK + 1);
                for (let z = z0; z < z1; z++) {
                    for (let y = y0; y < y1; y++) {
                        const row = (z * ny + y) * nx;
                        for (let x = x0; x < x1; x++) {
                            const n = normalized(row + x);
                            if (n < lo) lo = n;
                            if (n > hi) hi = n;
                        }
                    }
                }
                const at = ((k * by + j) * bx + i) * 4;
                brickBytes[at] = Math.max(0, Math.floor(lo * 255));
                brickBytes[at + 1] = Math.min(255, Math.ceil(hi * 255));
            }
        }
    }
    if (grid.labels) markLabelledBricks(brickBytes, grid.dims, grid.labels);

    // The pick grid: the scan itself, or each pick voxel the nearest of the scan's.
    const pickDims = pickDimsOf(grid.dims);
    const [px, py, pz] = pickDims;
    let pickValues: Uint8Array;
    if (px === nx && py === ny && pz === nz) {
        pickValues = stored(0, count);
    } else {
        const picked = new Float32Array(px * py * pz);
        for (let k = 0; k < pz; k++) {
            const z = Math.min(nz - 1, Math.floor(((k + 0.5) / pz) * nz));
            for (let j = 0; j < py; j++) {
                const y = Math.min(ny - 1, Math.floor(((j + 0.5) / py) * ny));
                for (let i = 0; i < px; i++) {
                    const x = Math.min(nx - 1, Math.floor(((i + 0.5) / px) * nx));
                    const from = (z * ny + y) * nx + x, to = (k * py + j) * px + i;
                    picked[to] = normalized(from);
                }
            }
        }
        pickValues = precision === 8 ? Uint8Array.from(picked, v => Math.round(v * 255)) : (() => {
            const out = new Uint8Array(picked.length * 2);
            const view = new DataView(out.buffer);
            for (let i = 0; i < picked.length; i++) view.setUint16(i * 2, floatToHalf(picked[i]), true);
            return out;
        })();
    }

    // The slabs.
    const slabCount = Math.ceil(nz / VOLUME_SLAB);
    const plane = nx * ny;
    const valueSlabs: Uint8Array[] = [];
    for (let s = 0; s < slabCount; s++) valueSlabs.push(stored(s * VOLUME_SLAB * plane, slabSlices(nz, s) * plane));
    const pickLabels = grid.labels ? pickLabelsOf(grid.labels, grid.dims, pickDims) : null;
    const labelSlabs = grid.labels ? labelSlabsOf(grid.labels, grid.dims) : [];
    const labels = grid.labels ? labelDefsOf(grid.labels, grid.labelDefs) : [];

    const window = defaultWindowOf(grid, histogram, min, max);
    const header: VolumeHeader = {
        version: VOLUME_VERSION,
        dims: [nx, ny, nz],
        spacing: [...grid.spacing],
        boxToLocal: boxToLocalOf(grid.dims, grid.toPatient),
        toPatient: [...grid.toPatient],
        modality: grid.modality,
        unit: grid.unit,
        valueMin: min,
        valueMax: max,
        precision,
        histogram,
        windows: grid.windows.map(w => ({ ...w })),
        defaultWindow: window,
        defaultIso: isCt(grid) ? 300 : window.centre + window.width * 0.15,
        labels,
        hasLabels: !!grid.labels,
        bricks,
        pickDims,
    };
    const parts = [brickBytes, pickValues, ...(pickLabels ? [pickLabels] : []), ...valueSlabs, ...labelSlabs];
    return { header, parts };
}

// --- Labels ---------------------------------------------------------------------------------------------------------

/** Mark each brick (byte 2 of its four) that holds a labelled voxel, or has one a voxel round it; clear the rest. */
function markLabelledBricks(brickBytes: Uint8Array, dims: readonly number[], labels: Uint8Array): void {
    const [nx, ny, nz] = dims;
    const [bx, by, bz] = brickDims(dims);
    for (let k = 0; k < bz; k++) {
        for (let j = 0; j < by; j++) {
            for (let i = 0; i < bx; i++) {
                let labelled = false;
                const z0 = Math.max(0, k * VOLUME_BRICK - 1), z1 = Math.min(nz, (k + 1) * VOLUME_BRICK + 1);
                const y0 = Math.max(0, j * VOLUME_BRICK - 1), y1 = Math.min(ny, (j + 1) * VOLUME_BRICK + 1);
                const x0 = Math.max(0, i * VOLUME_BRICK - 1), x1 = Math.min(nx, (i + 1) * VOLUME_BRICK + 1);
                for (let z = z0; z < z1 && !labelled; z++) {
                    for (let y = y0; y < y1 && !labelled; y++) {
                        const row = (z * ny + y) * nx;
                        for (let x = x0; x < x1; x++) if (labels[row + x] > 0) { labelled = true; break; }
                    }
                }
                brickBytes[((k * by + j) * bx + i) * 4 + 2] = labelled ? 255 : 0;
            }
        }
    }
}

/** The pick grid's labels: the scan's own, or each pick voxel the nearest of the scan's. */
function pickLabelsOf(labels: Uint8Array, dims: readonly number[], pickDims: readonly number[]): Uint8Array {
    const [nx, ny, nz] = dims, [px, py, pz] = pickDims;
    if (px === nx && py === ny && pz === nz) return labels.slice();
    const out = new Uint8Array(px * py * pz);
    for (let k = 0; k < pz; k++) {
        const z = Math.min(nz - 1, Math.floor(((k + 0.5) / pz) * nz));
        for (let j = 0; j < py; j++) {
            const y = Math.min(ny - 1, Math.floor(((j + 0.5) / py) * ny));
            for (let i = 0; i < px; i++) {
                const x = Math.min(nx - 1, Math.floor(((i + 0.5) / px) * nx));
                out[(k * py + j) * px + i] = labels[(z * ny + y) * nx + x];
            }
        }
    }
    return out;
}

/** The labels in slabs of VOLUME_SLAB slices. */
function labelSlabsOf(labels: Uint8Array, dims: readonly number[]): Uint8Array[] {
    const plane = dims[0] * dims[1], out: Uint8Array[] = [];
    for (let s = 0; s < Math.ceil(dims[2] / VOLUME_SLAB); s++) {
        out.push(labels.slice(s * VOLUME_SLAB * plane, (s * VOLUME_SLAB + slabSlices(dims[2], s)) * plane));
    }
    return out;
}

/** The labels present in `labels`: their names and colours from `defs`, a name and colour for any it gives none. */
function labelDefsOf(labels: Uint8Array, defs: readonly VolumeLabel[]): VolumeLabel[] {
    const present = new Set<number>();
    for (let i = 0; i < labels.length; i++) if (labels[i] > 0) present.add(labels[i]);
    return [...present].sort((a, b) => a - b).map(value => {
        const def = defs.find(l => l.value === value);
        return def ? { value, name: def.name, colour: [...def.colour] as [number, number, number] } : { value, name: `Label ${value}`, colour: labelColour(value) };
    });
}

/** What a built scan's payload becomes with labels given it ({@link relabelVolume}). */
export interface RelabelledVolume {
    /** The new header: the labels named, `hasLabels` set (its part table left out). */
    header: VolumeHeader;
    /** The new parts in order: Uint8Arrays made here, and the numbers of the old parts kept as they were. */
    parts: (Uint8Array | number)[];
}

/**
 * A built scan given labels on its grid, in place of any it had (Studio's Add labels): its values are not touched,
 * so the old value parts are kept by number, and only the bricks' labelled marks, the pick labels and the label slabs
 * are made. `bricks` is the scan's bricks part; `labels` is on the header's grid (x fastest, then y, then z).
 */
export function relabelVolume(header: VolumeHeader, bricks: Uint8Array, labels: Uint8Array, defs: readonly VolumeLabel[]): RelabelledVolume {
    const [nx, ny, nz] = header.dims;
    if (labels.length !== nx * ny * nz) throw new Error(`The labels hold ${labels.length} voxels; the scan has ${nx * ny * nz}`);
    const old = volumeParts(header);
    const newBricks = bricks.slice();
    markLabelledBricks(newBricks, header.dims, labels);
    const { parts: _table, ...rest } = header as VolumeHeader & { parts?: unknown };
    const next: VolumeHeader = { ...rest, labels: labelDefsOf(labels, defs), hasLabels: true };
    const valueSlabs = Array.from({ length: old.slabCount }, (_, s) => old.valueSlabs + s);
    return {
        header: next,
        parts: [newBricks, old.pickValues, pickLabelsOf(labels, header.dims, header.pickDims), ...valueSlabs, ...labelSlabsOf(labels, header.dims)],
    };
}

/** The container file's pieces for an encoded scan (hand them to `new Blob(pieces)`). */
export function volumeContainer(encoded: EncodedVolume): Uint8Array[] {
    return encodeContainer(VOLUME_MAGIC, encoded.header, encoded.parts);
}

