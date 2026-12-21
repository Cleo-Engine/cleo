// Which nodes of a splat capture's tree a view draws, within a splat budget (src/splats/container.ts for the tree).
// Pure: the stream reads what this asks for (stream.ts), the renderer draws what it chooses.
//
// The tree's levels REPLACE each other: a node's merged splats stand for its whole subtree, so the drawn nodes are a
// cut across the tree, never a node and one of its ancestors. The cut starts at the roots and is refined where it
// shows most: the node whose merged splats are largest on screen is swapped for its children first, while they are
// larger than `thresholdPx` and the budget holds. A node is only swapped once every child that is in view has
// arrived: until then it keeps drawing, and the children are wanted.
//
// What a node gave way to stays in memory (it is KEPT): the cut is found from the roots down each frame, so a
// region whose parent was let go of would fall back to nothing, and be read again from its root.

import type { SplatsHeader, SplatTree } from './container';

/** The view, in the capture's own (local) space. */
export interface SplatLodView {
    /** The eye. */
    eye: ArrayLike<number>;
    /** Pixels a length of 1 covers at distance 1 (perspective: viewport height / (2 tan(fov / 2))). */
    projScale: number;
    /** An orthographic view: sizes on screen do not shrink with distance (`projScale` is pixels per unit then). */
    orthographic?: boolean;
    /** World units per local unit (the node's scale): local distances are multiplied by it. */
    worldScale?: number;
    /** Whether node `index`'s bounds are in view at all (frustum, crop). */
    inView(index: number): boolean;
}

export interface SplatLodOptions {
    /** The most splats drawn (the roots are drawn whatever it says). */
    budget: number;
    /** Refine a node while its merged splats are larger than this on screen (pixels). */
    thresholdPx: number;
    /**
     * The room the splats are held in (the renderer's), in the units of `cost`: a node is only swapped for its children
     * while what is drawn and the children both fit (the node keeps drawing until they arrive). Absent: no limit.
     */
    room?: number;
    /** What node `i` takes of that room. Absent: its splats. */
    cost?: (index: number) => number;
}

export interface SplatSelection {
    /** Nodes to draw. */
    draw: number[];
    /** Nodes to read, most needed first. */
    want: number[];
    /** Nodes in memory that are not drawn and must stay: children waiting for their siblings, and the nodes the drawn
     * ones stand in for (the way down to them from the roots). */
    keep: number[];
    /** Splats in `draw`. */
    splats: number;
}

/** Distance from the eye to node `i`'s bounds (0 inside them). */
function boundsDistance(header: Pick<SplatsHeader, 'nodes'>, i: number, eye: ArrayLike<number>): number {
    const b = header.nodes.bounds;
    let d2 = 0;
    for (let a = 0; a < 3; a++) {
        const lo = b[i * 6 + a], hi = b[i * 6 + 3 + a], e = eye[a];
        const d = e < lo ? lo - e : e > hi ? e - hi : 0;
        d2 += d * d;
    }
    return Math.sqrt(d2);
}

/** How large node `i`'s merged splats look: its cell on screen, in pixels (0 for a leaf). */
export function projectedCell(header: Pick<SplatsHeader, 'nodes'>, i: number, view: SplatLodView): number {
    const cell = header.nodes.cell[i];
    if (!(cell > 0)) return 0;
    if (view.orthographic) return cell * view.projScale;
    const distance = boundsDistance(header, i, view.eye) * (view.worldScale ?? 1);
    return (cell * view.projScale) / Math.max(distance, cell * 0.5, 1e-6);
}

/** A binary max-heap of (priority, node) pairs. */
class Heap {
    private readonly _p: number[] = [];
    private readonly _n: number[] = [];
    get size(): number { return this._n.length; }
    push(priority: number, node: number): void {
        const p = this._p, n = this._n;
        let i = n.length;
        p.push(priority); n.push(node);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (p[parent] >= p[i]) break;
            [p[parent], p[i]] = [p[i], p[parent]];
            [n[parent], n[i]] = [n[i], n[parent]];
            i = parent;
        }
    }
    pop(): number {
        const p = this._p, n = this._n;
        const top = n[0];
        const lastP = p.pop()!, lastN = n.pop()!;
        if (n.length > 0) {
            p[0] = lastP; n[0] = lastN;
            let i = 0;
            for (;;) {
                const l = i * 2 + 1, r = l + 1;
                let m = i;
                if (l < n.length && p[l] > p[m]) m = l;
                if (r < n.length && p[r] > p[m]) m = r;
                if (m === i) break;
                [p[m], p[i]] = [p[i], p[m]];
                [n[m], n[i]] = [n[i], n[m]];
                i = m;
            }
        }
        return top;
    }
}

/**
 * The nodes `view` draws and the ones it wants read. `resident(i)` says whether node i's splats are in memory. The
 * roots in view are drawn (or wanted, first) whatever the budget.
 */
export function selectSplatNodes(header: Pick<SplatsHeader, 'nodes' | 'partCounts'>, tree: SplatTree, view: SplatLodView,
                                 resident: (index: number) => boolean, options: SplatLodOptions): SplatSelection {
    const out: SplatSelection = { draw: [], want: [], keep: [], splats: 0 };
    const counts = header.partCounts;
    const cost = options.cost ?? ((i: number) => counts[i]);
    const room = options.room ?? Infinity;
    let held = 0;
    const drawn = new Set<number>();
    const heap = new Heap();
    const consider = (i: number) => {
        if (tree.children[i].length === 0) return;
        const px = projectedCell(header, i, view);
        if (px > options.thresholdPx) heap.push(px, i);
    };
    for (const root of tree.roots) {
        if (!view.inView(root)) continue;
        if (!resident(root)) { out.want.push(root); continue; }
        drawn.add(root);
        out.splats += counts[root];
        held += cost(root);
        consider(root);
    }
    while (heap.size > 0) {
        const i = heap.pop();
        const kids = tree.children[i].filter(k => view.inView(k));
        if (kids.length === 0) continue;
        let after = out.splats - counts[i];
        for (const k of kids) after += counts[k];
        // Past the budget, or no room for the children beside what is drawn: this node stays, but a smaller swap
        // elsewhere may still fit.
        if (after > options.budget) continue;
        let kidsCost = 0;
        for (const k of kids) kidsCost += cost(k);
        if (held + kidsCost > room) continue;
        const missing = kids.filter(k => !resident(k));
        if (missing.length > 0) {
            // The node keeps drawing; its children's room is held for them, the ones that came already kept.
            out.want.push(...missing);
            for (const k of kids) if (resident(k)) out.keep.push(k);
            held += kidsCost;
            continue;
        }
        drawn.delete(i);
        out.keep.push(i);
        for (const k of kids) { drawn.add(k); consider(k); }
        out.splats = after;
        held += kidsCost;
    }
    out.draw = [...drawn];
    return out;
}
