// A bounding volume hierarchy over a scene's static triangles in WORLD space, for baking: millions of rays from the
// texels of an occlusion map (bake/occlusionBake.ts) and of a lighting map (bake/lightmapGather.ts). Pure and allocation-free while tracing -- flat
// typed arrays, an explicit stack -- so it runs the same in a worker, in Studio and under Node tests.
//
// Unlike core/bvh.ts (one mesh, object space, picking), this one holds every occluder of a bake at once and
// filters by LOD: each triangle carries the LOD group it belongs to and its level, so a receiver is shadowed by
// its own level and by every other object's first level, never by the other levels of itself (they stand in
// the same place and would shadow it all over).

/** The triangles a bake traces against, flat: each with its LOD group (-1: none) and level within it. */
export interface BakeTriangles {
    /** World positions, 9 floats a triangle (v0, v1, v2). */
    positions: Float32Array;
    /** LOD group of each triangle (-1 when not in one). */
    groups: Int32Array;
    /** LOD level of each triangle within its group (0 when not in one). */
    levels: Int32Array;
    /** Optional: each triangle's entry in a bake's material palette (bake/lightmapGather.ts). */
    materials?: Uint16Array;
}

/** The built tree, transferable to a worker as it is. */
export interface BakeBvhData {
    /** Per node: min xyz, max xyz. */
    bounds: Float32Array;
    /** Per node: [count, first]: a leaf's triangle count and first triangle; an inner node's count is 0 and
     *  `first` its left child (the right one follows it). */
    meta: Int32Array;
    /** Per triangle, in tree order: v0 xyz, edge1 xyz, edge2 xyz. */
    tris: Float32Array;
    groups: Int32Array;
    levels: Int32Array;
    /** Per triangle, in tree order: its index in the input. */
    ids: Uint32Array;
    /** Per triangle, in tree order: its material (the input's `materials`), or empty when the input had none. */
    materials: Uint16Array;
}

/** Whose rays these are, for the LOD rule. A receiver not in a LOD group is group -1. */
export interface RayOwner {
    group: number;
    level: number;
}

const LEAF_SIZE = 4;
const BINS = 12;

/** Build the tree over `input`. O(n log n). */
export function buildBakeBvh(input: BakeTriangles): BakeBvhData {
    const n = Math.floor(input.positions.length / 9);
    const P = input.positions;
    const cx = new Float32Array(n), cy = new Float32Array(n), cz = new Float32Array(n);
    const tmin = new Float32Array(n * 3), tmax = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) {
        const o = t * 9;
        for (let a = 0; a < 3; a++) {
            const v0 = P[o + a], v1 = P[o + 3 + a], v2 = P[o + 6 + a];
            tmin[t * 3 + a] = Math.min(v0, v1, v2);
            tmax[t * 3 + a] = Math.max(v0, v1, v2);
        }
        cx[t] = (tmin[t * 3] + tmax[t * 3]) * 0.5;
        cy[t] = (tmin[t * 3 + 1] + tmax[t * 3 + 1]) * 0.5;
        cz[t] = (tmin[t * 3 + 2] + tmax[t * 3 + 2]) * 0.5;
    }
    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;

    // At most 2n - 1 nodes.
    const maxNodes = Math.max(1, 2 * n - 1);
    const bounds = new Float32Array(maxNodes * 6);
    const meta = new Int32Array(maxNodes * 2);
    let nodeCount = 1;

    const binCount = new Int32Array(BINS);
    const binMin = new Float32Array(BINS * 3), binMax = new Float32Array(BINS * 3);
    const rightArea = new Float64Array(BINS), rightCount = new Int32Array(BINS);
    const centroids = [cx, cy, cz];

    // Explicit stack of [node, start, count].
    const stack: number[] = [0, 0, n];
    while (stack.length) {
        const count = stack.pop()!, start = stack.pop()!, node = stack.pop()!;
        // Bounds of the node and of its centroids.
        let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
        let cmn0 = Infinity, cmn1 = Infinity, cmn2 = Infinity, cmx0 = -Infinity, cmx1 = -Infinity, cmx2 = -Infinity;
        for (let i = start; i < start + count; i++) {
            const t = order[i];
            mnx = Math.min(mnx, tmin[t * 3]); mny = Math.min(mny, tmin[t * 3 + 1]); mnz = Math.min(mnz, tmin[t * 3 + 2]);
            mxx = Math.max(mxx, tmax[t * 3]); mxy = Math.max(mxy, tmax[t * 3 + 1]); mxz = Math.max(mxz, tmax[t * 3 + 2]);
            cmn0 = Math.min(cmn0, cx[t]); cmn1 = Math.min(cmn1, cy[t]); cmn2 = Math.min(cmn2, cz[t]);
            cmx0 = Math.max(cmx0, cx[t]); cmx1 = Math.max(cmx1, cy[t]); cmx2 = Math.max(cmx2, cz[t]);
        }
        const b = node * 6;
        bounds[b] = mnx; bounds[b + 1] = mny; bounds[b + 2] = mnz;
        bounds[b + 3] = mxx; bounds[b + 4] = mxy; bounds[b + 5] = mxz;

        const leaf = () => { meta[node * 2] = Math.max(1, count); meta[node * 2 + 1] = start; };
        if (count <= LEAF_SIZE) { leaf(); continue; }

        // Binned SAH along the widest centroid axis.
        const ext = [cmx0 - cmn0, cmx1 - cmn1, cmx2 - cmn2];
        const axis = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
        const lo = [cmn0, cmn1, cmn2][axis], extent = ext[axis];
        if (!(extent > 1e-12)) { leaf(); continue; }
        const c = centroids[axis];
        const scale = BINS / extent;
        binCount.fill(0); binMin.fill(Infinity); binMax.fill(-Infinity);
        for (let i = start; i < start + count; i++) {
            const t = order[i];
            const k = Math.min(BINS - 1, Math.floor((c[t] - lo) * scale));
            binCount[k]++;
            for (let a = 0; a < 3; a++) {
                binMin[k * 3 + a] = Math.min(binMin[k * 3 + a], tmin[t * 3 + a]);
                binMax[k * 3 + a] = Math.max(binMax[k * 3 + a], tmax[t * 3 + a]);
            }
        }
        // Right-to-left sweep for the areas of the right sides.
        let rx0 = Infinity, ry0 = Infinity, rz0 = Infinity, rx1 = -Infinity, ry1 = -Infinity, rz1 = -Infinity, rc = 0;
        for (let k = BINS - 1; k > 0; k--) {
            if (binCount[k]) {
                rx0 = Math.min(rx0, binMin[k * 3]); ry0 = Math.min(ry0, binMin[k * 3 + 1]); rz0 = Math.min(rz0, binMin[k * 3 + 2]);
                rx1 = Math.max(rx1, binMax[k * 3]); ry1 = Math.max(ry1, binMax[k * 3 + 1]); rz1 = Math.max(rz1, binMax[k * 3 + 2]);
            }
            rc += binCount[k];
            rightCount[k] = rc;
            rightArea[k] = rc ? surfaceArea(rx1 - rx0, ry1 - ry0, rz1 - rz0) : 0;
        }
        let lx0 = Infinity, ly0 = Infinity, lz0 = Infinity, lx1 = -Infinity, ly1 = -Infinity, lz1 = -Infinity, lc = 0;
        let bestCost = Infinity, bestSplit = -1;
        for (let k = 0; k < BINS - 1; k++) {
            if (binCount[k]) {
                lx0 = Math.min(lx0, binMin[k * 3]); ly0 = Math.min(ly0, binMin[k * 3 + 1]); lz0 = Math.min(lz0, binMin[k * 3 + 2]);
                lx1 = Math.max(lx1, binMax[k * 3]); ly1 = Math.max(ly1, binMax[k * 3 + 1]); lz1 = Math.max(lz1, binMax[k * 3 + 2]);
            }
            lc += binCount[k];
            if (!lc || !rightCount[k + 1]) continue;
            const cost = lc * surfaceArea(lx1 - lx0, ly1 - ly0, lz1 - lz0) + rightCount[k + 1] * rightArea[k + 1];
            if (cost < bestCost) { bestCost = cost; bestSplit = k; }
        }
        // Partition in place.
        let mid = start;
        if (bestSplit >= 0) {
            let i = start, j = start + count - 1;
            while (i <= j) {
                const k = Math.min(BINS - 1, Math.floor((c[order[i]] - lo) * scale));
                if (k <= bestSplit) i++;
                else { const tmp = order[i]; order[i] = order[j]; order[j] = tmp; j--; }
            }
            mid = i;
        }
        // A degenerate split (everything one side) halves by order instead.
        if (mid === start || mid === start + count) mid = start + (count >> 1);

        const left = nodeCount;
        nodeCount += 2;
        meta[node * 2] = 0;
        meta[node * 2 + 1] = left;
        stack.push(left + 1, mid, start + count - mid);
        stack.push(left, start, mid - start);
    }

    // Triangles in tree order, as v0 and two edges (what the intersection test reads).
    const tris = new Float32Array(n * 9);
    const groups = new Int32Array(n), levels = new Int32Array(n);
    const ids = new Uint32Array(n);
    const materials = new Uint16Array(input.materials ? n : 0);
    for (let i = 0; i < n; i++) {
        const t = order[i], o = t * 9, w = i * 9;
        tris[w] = P[o]; tris[w + 1] = P[o + 1]; tris[w + 2] = P[o + 2];
        tris[w + 3] = P[o + 3] - P[o]; tris[w + 4] = P[o + 4] - P[o + 1]; tris[w + 5] = P[o + 5] - P[o + 2];
        tris[w + 6] = P[o + 6] - P[o]; tris[w + 7] = P[o + 7] - P[o + 1]; tris[w + 8] = P[o + 8] - P[o + 2];
        groups[i] = input.groups[t] ?? -1;
        levels[i] = input.levels[t] ?? 0;
        ids[i] = t;
        if (input.materials) materials[i] = input.materials[t];
    }
    return { bounds: bounds.slice(0, nodeCount * 6), meta: meta.slice(0, nodeCount * 2), tris, groups, levels, ids, materials };
}

function surfaceArea(x: number, y: number, z: number): number {
    return 2 * (x * y + y * z + z * x);
}

/** The nearest hit of a ray: its distance and whether it struck the back of the triangle. */
export interface BakeHit {
    t: number;
    back: boolean;
}

/**
 * Traces rays against a built tree. One per worker: it owns a traversal stack, so a trace allocates nothing.
 */
export class BakeTracer {
    private readonly stack = new Int32Array(128);
    /** The last {@link nearest} call's result: whether the hit was a back face. */
    public back = false;
    /** The last {@link nearest} call's hit triangle, by its TREE position (`bvh.ids[tri]` is its input index); -1 on a miss. */
    public tri = -1;

    constructor(public readonly bvh: BakeBvhData) {}

    /** Whether the triangle at tree position `i` can shadow `owner` (see the file comment). */
    private counts(i: number, owner: RayOwner): boolean {
        const g = this.bvh.groups[i];
        if (g < 0) return true;
        return g === owner.group ? this.bvh.levels[i] === owner.level : this.bvh.levels[i] === 0;
    }

    /**
     * Distance to the nearest triangle `owner` can be shadowed by, along the ray, within `tMax`; Infinity when
     * none. Sets {@link back}. Both faces count: an open mesh occludes from behind too.
     */
    public nearest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax: number, owner: RayOwner): number {
        const { bounds, meta, tris } = this.bvh;
        if (tris.length === 0) { this.back = false; this.tri = -1; return Infinity; }
        const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
        let best = tMax, hit = false, back = false, which = -1;
        const stack = this.stack;
        let sp = 0;
        stack[sp++] = 0;
        while (sp > 0) {
            const node = stack[--sp];
            const b = node * 6;
            // Slab test.
            let t0 = (bounds[b] - ox) * ix, t1 = (bounds[b + 3] - ox) * ix;
            let tn = Math.min(t0, t1), tf = Math.max(t0, t1);
            t0 = (bounds[b + 1] - oy) * iy; t1 = (bounds[b + 4] - oy) * iy;
            tn = Math.max(tn, Math.min(t0, t1)); tf = Math.min(tf, Math.max(t0, t1));
            t0 = (bounds[b + 2] - oz) * iz; t1 = (bounds[b + 5] - oz) * iz;
            tn = Math.max(tn, Math.min(t0, t1)); tf = Math.min(tf, Math.max(t0, t1));
            if (tf < Math.max(tn, 0) || tn > best) continue;

            const count = meta[node * 2], first = meta[node * 2 + 1];
            if (count === 0) {
                if (sp + 2 > stack.length) continue;
                stack[sp++] = first + 1;
                stack[sp++] = first;
                continue;
            }
            for (let i = first; i < first + count; i++) {
                if (!this.counts(i, owner)) continue;
                const o = i * 9;
                const e1x = tris[o + 3], e1y = tris[o + 4], e1z = tris[o + 5];
                const e2x = tris[o + 6], e2y = tris[o + 7], e2z = tris[o + 8];
                // Moller-Trumbore. det > 0: the ray meets the front (counter-clockwise) face.
                const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
                const det = e1x * px + e1y * py + e1z * pz;
                if (det > -1e-12 && det < 1e-12) continue;
                const inv = 1 / det;
                const sx = ox - tris[o], sy = oy - tris[o + 1], sz = oz - tris[o + 2];
                const u = (sx * px + sy * py + sz * pz) * inv;
                if (u < 0 || u > 1) continue;
                const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
                const v = (dx * qx + dy * qy + dz * qz) * inv;
                if (v < 0 || u + v > 1) continue;
                const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
                if (t <= 0 || t >= best) continue;
                best = t; hit = true; back = det < 0; which = i;
            }
        }
        this.back = hit && back;
        this.tri = hit ? which : -1;
        return hit ? best : Infinity;
    }
}
