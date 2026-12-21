// Which octree nodes of a point cloud a view needs this frame, within a point budget (src/pointClouds/container.ts
// for the tree). Pure: the node streams what this asks for (streamer.ts), the renderer draws what it chooses.
//
// The nodes most worth drawing come first: the biggest on screen, a node's cube measured by its bounding sphere over
// its distance from the eye. A node is DRAWN once loaded; its children are only considered then, because the tree is
// additive (a child adds detail to its parent, never replaces it), so a child with no parent drawn would show holes
// nobody asked for. A node not loaded yet is WANTED, in the same order, and its subtree waits for it.
//
// Children are only worth it while the parent's points are farther apart on screen than `minSpacingPx`: past that,
// more points add nothing the eye can see.

import { levelSpacing, type OctreeNode, type PointCloudHeader } from './container';

/** The view, in the cloud's own (local) space. */
export interface LodView {
    /** The eye. */
    eye: ArrayLike<number>;
    /** Pixels a length of 1 covers at distance 1 (perspective: viewport height / (2 tan(fov / 2))). */
    projScale: number;
    /** An orthographic view: sizes on screen do not shrink with distance (`projScale` is pixels per unit then). */
    orthographic?: boolean;
    /** Local units per world unit's worth of distance (the node's scale undone): distances are multiplied by it. */
    worldScale?: number;
    /** Whether the cube (`min`, `size`) is in view at all (frustum, occlusion, crop). */
    inView(min: readonly number[], size: number): boolean;
}

export interface LodOptions {
    /** The most points drawn. */
    budget: number;
    /** Stop refining once a node's points are this close on screen (pixels). */
    minSpacingPx: number;
}

export interface LodSelection {
    /** Nodes to draw, most important first. */
    draw: number[];
    /** Nodes to load, most important first. */
    want: number[];
    /** Points in `draw`. */
    points: number;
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

/** Distance from the eye to the nearest point of a cube's bounding sphere (0 inside it). */
function sphereDistance(node: OctreeNode, eye: ArrayLike<number>): number {
    const h = node.size / 2;
    const cx = node.min[0] + h, cy = node.min[1] + h, cz = node.min[2] + h;
    const radius = h * Math.sqrt(3);
    const d = Math.hypot(eye[0] - cx, eye[1] - cy, eye[2] - cz) - radius;
    return d > 0 ? d : 0;
}

/** How large a node looks: its spacing on screen, in pixels (the priority, and the refinement test). */
export function projectedSpacing(header: Pick<PointCloudHeader, 'spacing'>, node: OctreeNode, view: LodView): number {
    const spacing = levelSpacing(header, node.level);
    if (view.orthographic) return spacing * view.projScale;
    const distance = sphereDistance(node, view.eye) * (view.worldScale ?? 1);
    return (spacing * view.projScale) / Math.max(distance, spacing * 0.5, 1e-6);
}

/**
 * The nodes `view` draws and the ones it wants loaded. `loaded(i)` says whether node i's points are in memory.
 * The root is always wanted first (nothing draws without it).
 */
export function selectNodes(header: Pick<PointCloudHeader, 'spacing'>, tree: readonly OctreeNode[], view: LodView,
                            loaded: (index: number) => boolean, options: LodOptions): LodSelection {
    const out: LodSelection = { draw: [], want: [], points: 0 };
    if (tree.length === 0) return out;
    const heap = new Heap();
    const root = tree[0];
    if (!view.inView(root.min, root.size)) return out;
    heap.push(projectedSpacing(header, root, view), 0);
    while (heap.size > 0) {
        const index = heap.pop();
        const node = tree[index];
        if (out.points + node.count > options.budget && out.draw.length > 0) break;
        if (!loaded(index)) {
            out.want.push(index);
            continue;
        }
        out.draw.push(index);
        out.points += node.count;
        if (projectedSpacing(header, node, view) <= options.minSpacingPx) continue;
        for (const child of node.children) {
            if (child < 0) continue;
            const c = tree[child];
            if (!view.inView(c.min, c.size)) continue;
            heap.push(projectedSpacing(header, c, view), child);
        }
    }
    return out;
}
