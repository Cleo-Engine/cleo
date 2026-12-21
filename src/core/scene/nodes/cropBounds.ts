// The box a cropped node draws: a Point Cloud's, a Gaussian Splats' or a Volume Scan's content cut to its crop box.
// What its bounding box is, so that fitting a view to it frames what shows rather than a capture's far floaters or the
// part of a scan the clip took away. A leaf: no imports.

/** What a node with a crop box keeps of it. */
export interface Croppable {
    cropEnabled: boolean;
    cropMin: ArrayLike<number>;
    cropMax: ArrayLike<number>;
}

/**
 * The local box a node draws: its content's (`min`, `max`), cut to its crop box while that is on. When the two do not
 * meet, the content's box: nothing shows then, and a view fitted to it should still find the content.
 */
export function croppedBounds(min: ArrayLike<number>, max: ArrayLike<number>, crop: Croppable): { min: [number, number, number]; max: [number, number, number] } {
    const lo: [number, number, number] = [min[0], min[1], min[2]];
    const hi: [number, number, number] = [max[0], max[1], max[2]];
    if (!crop.cropEnabled) return { min: lo, max: hi };
    const cutLo = [0, 1, 2].map(a => Math.max(lo[a], crop.cropMin[a]));
    const cutHi = [0, 1, 2].map(a => Math.min(hi[a], crop.cropMax[a]));
    if (cutLo.some((v, a) => v > cutHi[a])) return { min: lo, max: hi };
    return { min: cutLo as [number, number, number], max: cutHi as [number, number, number] };
}

/** What the crop adds to a cached box's key: it changes when the crop does. */
export function cropKey(crop: Croppable): string {
    return crop.cropEnabled ? `${Array.from(crop.cropMin).join(',')}|${Array.from(crop.cropMax).join(',')}` : '';
}
