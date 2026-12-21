// How a Volume Scan node shows its scan, worked out once for the renderer and for picking, so the GPU's march and the
// CPU's agree: the window in the stored 0..1, the transfer function as a 256-entry table over the window, which
// labels show, the clip box and the slice planes.

import { evaluateGradient, type Gradient } from '../core/math';
import { linearToSrgb, normalizedOf, type VolumeHeader } from './container';

/** How the scan is drawn. */
export type VolumeMode = 'tissue' | 'brightest' | 'surface';
export const VOLUME_MODES: readonly VolumeMode[] = ['tissue', 'brightest', 'surface'];

/** Where its colours are worked out: exactly as set (after tone mapping), or in the scene's light. */
export type VolumeColours = 'exact' | 'scene';
export const VOLUME_COLOURS: readonly VolumeColours[] = ['exact', 'scene'];

/** Entries of the transfer and label tables. */
export const TABLE_SIZE = 256;
/** What one millimetre of an organ hides when it is drawn solid (Label colour 1). */
export const ORGAN_OPACITY = 0.35;

/**
 * How solid labelled voxels are drawn at Label colour `k`: not at all up to the middle (their colour only tints what
 * the transfer function shows), then more, to fully solid regions at 1.
 */
export function labelSolidity(k: number): number {
    return Math.min(1, Math.max(0, 2 * k - 1));
}

/** The transfer function as tables over the window: the colours (display-encoded bytes, then alpha) and the opacities. */
export interface TransferTable {
    /** TABLE_SIZE texels, RGBA bytes: the colour display-encoded (an sRGB texture decodes it), the opacity. */
    rgba: Uint8Array;
    /** Opacity per millimetre at Density 1, TABLE_SIZE entries. */
    alpha: Float32Array;
}

/** Bake `gradient` (over the window: 0 at its low end, 1 at its high end) into tables. */
export function transferTable(gradient: Gradient): TransferTable {
    const rgba = new Uint8Array(TABLE_SIZE * 4);
    const alpha = new Float32Array(TABLE_SIZE);
    for (let i = 0; i < TABLE_SIZE; i++) {
        const c = evaluateGradient(gradient, i / (TABLE_SIZE - 1));
        rgba[i * 4] = Math.round(linearToSrgb(c[0]) * 255);
        rgba[i * 4 + 1] = Math.round(linearToSrgb(c[1]) * 255);
        rgba[i * 4 + 2] = Math.round(linearToSrgb(c[2]) * 255);
        const a = Math.min(1, Math.max(0, c[3]));
        rgba[i * 4 + 3] = Math.round(a * 255);
        alpha[i] = rgba[i * 4 + 3] / 255;
    }
    return { rgba, alpha };
}

/** The opacity per millimetre the table gives stored value `n` (0..1) in window `lowN`, `widthN`. */
export function transferAlpha(table: Float32Array, n: number, lowN: number, widthN: number): number {
    const t = widthN > 0 ? (n - lowN) / widthN : (n >= lowN ? 1 : 0);
    const x = Math.min(1, Math.max(0, t)) * (TABLE_SIZE - 1);
    const i = Math.min(TABLE_SIZE - 2, Math.floor(x));
    const f = x - i;
    return table[i] * (1 - f) + table[i + 1] * f;
}

/**
 * The stored values (0..1) the table makes visible at all: from where its opacity first rises above zero to where it
 * last does, open-ended where the window's own end is visible (past the window a value takes its end's opacity).
 */
export function visibleRange(table: Float32Array, lowN: number, widthN: number): [number, number] {
    let first = -1, last = -1;
    for (let i = 0; i < TABLE_SIZE; i++) {
        if (table[i] > 0) { if (first < 0) first = i; last = i; }
    }
    if (first < 0) return [2, -1];
    const at = (i: number) => lowN + (i / (TABLE_SIZE - 1)) * widthN;
    // A table entry stands for the half-step round it (the GPU filters between entries).
    const step = widthN / (TABLE_SIZE - 1);
    return [first === 0 ? -1 : at(first) - step, last === TABLE_SIZE - 1 ? 2 : at(last) + step];
}

/** How one label looks: shown or not, and its colour (linear RGB). */
export interface LabelLook {
    shown: boolean;
    colour: [number, number, number];
}

/** A node's look, resolved for a frame. */
export interface VolumeLook {
    mode: VolumeMode;
    /** Whether the scan itself is drawn (else only its slices). */
    volumeShown: boolean;
    /** The window in stored units: its low end and its width. */
    lowN: number;
    widthN: number;
    /** The surface's value, stored units. */
    isoN: number;
    density: number;
    transfer: TransferTable;
    labelsShown: boolean;
    labelOpacity: number;
    unlabelledShown: boolean;
    /** Each label value's look (index = value; 0 is the unlabelled voxels). */
    labels: LabelLook[];
    crop: { enabled: boolean; min: readonly number[]; max: readonly number[] };
    /** The slice planes: on or off along local x (sagittal), y (axial), z (coronal), and where (local metres). */
    slicesOn: [boolean, boolean, boolean];
    sliceAt: [number, number, number];
    sliceOpacity: number;
}

/** A label's look table as bytes for the GPU: each value's colour (display-encoded) and 255 when it shows. */
export function labelTable(labels: readonly LabelLook[], unlabelledShown: boolean): Uint8Array {
    const out = new Uint8Array(TABLE_SIZE * 4);
    for (let v = 0; v < TABLE_SIZE; v++) {
        const look = labels[v];
        const colour = look?.colour ?? [1, 1, 1];
        out[v * 4] = Math.round(linearToSrgb(colour[0]) * 255);
        out[v * 4 + 1] = Math.round(linearToSrgb(colour[1]) * 255);
        out[v * 4 + 2] = Math.round(linearToSrgb(colour[2]) * 255);
        out[v * 4 + 3] = (v === 0 ? unlabelledShown : (look?.shown ?? true)) ? 255 : 0;
    }
    return out;
}

/** The window (centre, width; real units) as stored units: its low end and its width. */
export function windowInStored(header: Pick<VolumeHeader, 'valueMin' | 'valueMax'>, centre: number, width: number): { lowN: number; widthN: number } {
    const w = Math.max(1e-6, width);
    const lowN = normalizedOf(header, centre - w / 2);
    const highN = normalizedOf(header, centre + w / 2);
    return { lowN, widthN: Math.max(1e-6, highN - lowN) };
}
