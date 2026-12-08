// Receivers' occlusion maps packed into square atlas pages (skyline, bottom-left): what a bake stores and the
// renderer samples as one texture array, each receiver reading its own rectangle (bake/occlusionBakeFormat.ts).
// Pure.

export interface PackRect {
    width: number;
    height: number;
}

export interface PackPlacement {
    page: number;
    x: number;
    y: number;
}

/**
 * Place `rects` on pages of `pageSize` with `padding` texels round each (a rect larger than a page is placed
 * clamped to it: callers size receivers within the page). Taller rects go first; each lands at the lowest spot
 * of the skyline it fits, the leftmost among equals. Returns one placement per rect, in the input order, and
 * the page count.
 */
export function packAtlas(rects: readonly PackRect[], pageSize: number, padding = 2): { placements: PackPlacement[]; pages: number } {
    const order = rects.map((_, i) => i).sort((a, b) => (rects[b].height - rects[a].height) || (rects[b].width - rects[a].width) || (a - b));
    const placements: PackPlacement[] = new Array(rects.length);
    // One skyline per page: segments [x, y, width], left to right, covering the page.
    const skylines: number[][][] = [];
    const newPage = () => { skylines.push([[0, 0, pageSize]]); return skylines.length - 1; };
    newPage();

    for (const i of order) {
        const w = Math.min(pageSize, rects[i].width + padding * 2);
        const h = Math.min(pageSize, rects[i].height + padding * 2);
        let placed: { page: number; x: number; y: number; segment: number } | null = null;
        for (let p = 0; p < skylines.length && !placed; p++) {
            const fit = bestFit(skylines[p], w, h, pageSize);
            if (fit) placed = { page: p, ...fit };
        }
        if (!placed) {
            const p = newPage();
            const fit = bestFit(skylines[p], w, h, pageSize)!;
            placed = { page: p, ...fit };
        }
        addSkyline(skylines[placed.page], placed.segment, placed.x, placed.y + h, w);
        placements[i] = { page: placed.page, x: placed.x + padding, y: placed.y + padding };
    }
    return { placements, pages: skylines.length };
}

/** The lowest (then leftmost) spot on `skyline` a `w` x `h` rect fits. */
function bestFit(skyline: number[][], w: number, h: number, pageSize: number): { x: number; y: number; segment: number } | null {
    let best: { x: number; y: number; segment: number } | null = null;
    for (let s = 0; s < skyline.length; s++) {
        const x = skyline[s][0];
        if (x + w > pageSize) break;
        // The rect rests on the highest segment it spans.
        let y = 0, width = 0;
        for (let k = s; k < skyline.length && width < w; k++) {
            y = Math.max(y, skyline[k][1]);
            width += skyline[k][2];
        }
        if (width < w || y + h > pageSize) continue;
        if (!best || y < best.y || (y === best.y && x < best.x)) best = { x, y, segment: s };
    }
    return best;
}

/** Raise the skyline to `top` over [x, x + w). */
function addSkyline(skyline: number[][], segment: number, x: number, top: number, w: number): void {
    skyline.splice(segment, 0, [x, top, w]);
    // Trim or drop the segments the new one now covers.
    for (let k = segment + 1; k < skyline.length; k++) {
        const prevEnd = skyline[k - 1][0] + skyline[k - 1][2];
        if (skyline[k][0] >= prevEnd) break;
        const shrink = prevEnd - skyline[k][0];
        skyline[k][0] += shrink;
        skyline[k][2] -= shrink;
        if (skyline[k][2] <= 0) { skyline.splice(k, 1); k--; }
        else break;
    }
    // Merge neighbours at the same height.
    for (let k = 0; k + 1 < skyline.length; k++)
        if (skyline[k][1] === skyline[k + 1][1]) { skyline[k][2] += skyline[k + 1][2]; skyline.splice(k + 1, 1); k--; }
}
