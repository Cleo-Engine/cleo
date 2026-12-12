/**
 * Morphs (morph targets, blend shapes): named displacements of a mesh's vertices, mixed by weight. A face's
 * `jawOpen` is one morph; a weight of 1 moves its vertices by the full delta, 0.5 by half, and several morphs
 * add up. Morphs apply in the mesh's BIND space, before skinning (the glTF order).
 *
 * Stored SPARSE and morph-major, the way files carry them (glTF target accessors, FBX shape `Indexes`): morph
 * `k` owns entries `[offsets[k], offsets[k + 1])`, each a vertex index with its position delta and, when the
 * mesh has them, its normal delta. Vertex indices ascend within a morph. A face rig touches a few thousand of a
 * head's vertices per morph, so this is a fraction of a dense layout and lets a sum skip every morph at 0.
 *
 * Every tool that renumbers a mesh's vertices (the import weld, merge, split) must carry morphs through the
 * same renumbering, exactly as it carries joint weights — the functions here are those carriers. Pure data:
 * no GPU, no engine imports, so all of it is unit-testable.
 */

export interface MorphTargets {
    /** One per morph, unique within the mesh. Morphs are addressed by NAME everywhere above this module. */
    names: string[];
    /** Morph `k`'s entries are `[offsets[k], offsets[k + 1])`. Length `names.length + 1`. */
    offsets: Uint32Array;
    /** The vertex each entry moves, ascending within a morph. */
    vertices: Uint32Array;
    /** Each entry's position delta, xyz. */
    deltas: Float32Array;
    /** Each entry's normal delta, xyz; null when no morph of the mesh changes its normals. */
    normalDeltas: Float32Array | null;
}

/** Vertices per page: the unit a morph's result is re-uploaded in (only pages some morph touches). */
export const MORPH_PAGE_VERTICES = 256;

/** Floats per vertex in a morph result buffer: position delta xyz, normal delta xyz. */
export const MORPH_RESULT_FLOATS = 6;

export function morphCount(m: MorphTargets | null | undefined): number {
    return m ? m.names.length : 0;
}

/** The index of the morph called `name`, or -1. */
export function morphIndexOf(m: MorphTargets | null | undefined, name: string): number {
    return m ? m.names.indexOf(name) : -1;
}

/**
 * `names` made unique: a repeat gets `_1`, `_2`, … (files do repeat them). Never a dot: a morph's name is also a
 * property path segment (`morphs.jawOpen`).
 */
export function uniqueMorphNames(names: readonly string[]): string[] {
    const seen = new Set<string>();
    return names.map(raw => {
        const base = raw || 'Morph';
        let name = base;
        for (let n = 1; seen.has(name); n++) name = `${base}_${n}`;
        seen.add(name);
        return name;
    });
}

/** Build from per-morph entry lists. `entries[k]` must ascend by vertex. */
function build(names: string[], lists: { v: number[]; d: number[]; n: number[] | null }[], withNormals: boolean): MorphTargets {
    let total = 0;
    for (const l of lists) total += l.v.length;
    const offsets = new Uint32Array(names.length + 1);
    const vertices = new Uint32Array(total);
    const deltas = new Float32Array(total * 3);
    const normalDeltas = withNormals ? new Float32Array(total * 3) : null;
    let e = 0;
    lists.forEach((l, k) => {
        offsets[k] = e;
        vertices.set(l.v, e);
        deltas.set(l.d, e * 3);
        if (normalDeltas && l.n) normalDeltas.set(l.n, e * 3);
        e += l.v.length;
    });
    offsets[names.length] = e;
    return { names, offsets, vertices, deltas, normalDeltas };
}

/**
 * Morphs from DENSE per-morph arrays (3 floats per vertex each, null for a morph without that attribute). A
 * vertex is kept in a morph when any of its deltas exceeds `epsilon` in magnitude.
 */
export function morphTargetsFromDense(names: readonly string[], positions: readonly (ArrayLike<number> | null)[],
                                      normals: readonly (ArrayLike<number> | null)[] | null, vertexCount: number,
                                      epsilon = 0): MorphTargets {
    const withNormals = !!normals && normals.some(n => !!n && n.length > 0);
    const lists = names.map((_, k) => {
        const p = positions[k], n = withNormals ? normals![k] : null;
        const v: number[] = [], d: number[] = [], nn: number[] = [];
        for (let i = 0; i < vertexCount; i++) {
            const o = i * 3;
            const dx = p?.[o] ?? 0, dy = p?.[o + 1] ?? 0, dz = p?.[o + 2] ?? 0;
            const nx = n?.[o] ?? 0, ny = n?.[o + 1] ?? 0, nz = n?.[o + 2] ?? 0;
            if (Math.abs(dx) <= epsilon && Math.abs(dy) <= epsilon && Math.abs(dz) <= epsilon
                && Math.abs(nx) <= epsilon && Math.abs(ny) <= epsilon && Math.abs(nz) <= epsilon) continue;
            v.push(i); d.push(dx, dy, dz);
            if (withNormals) nn.push(nx, ny, nz);
        }
        return { v, d, n: withNormals ? nn : null };
    });
    return build(uniqueMorphNames(names), lists, withNormals);
}

/** A morph's entries copied out, for the carriers below. */
function listOf(m: MorphTargets, k: number) {
    const a = m.offsets[k], b = m.offsets[k + 1];
    return {
        v: Array.from(m.vertices.subarray(a, b)),
        d: Array.from(m.deltas.subarray(a * 3, b * 3)),
        n: m.normalDeltas ? Array.from(m.normalDeltas.subarray(a * 3, b * 3)) : null,
    };
}

/** Sort one entry list by vertex, keeping each entry's deltas with it. */
function sortList(l: { v: number[]; d: number[]; n: number[] | null }) {
    let sorted = true;
    for (let i = 1; i < l.v.length; i++) if (l.v[i] < l.v[i - 1]) { sorted = false; break; }
    if (sorted) return l;
    const order = l.v.map((_, i) => i).sort((a, b) => l.v[a] - l.v[b]);
    const v: number[] = [], d: number[] = [], n: number[] | null = l.n ? [] : null;
    for (const i of order) {
        v.push(l.v[i]);
        d.push(l.d[i * 3], l.d[i * 3 + 1], l.d[i * 3 + 2]);
        if (n && l.n) n.push(l.n[i * 3], l.n[i * 3 + 1], l.n[i * 3 + 2]);
    }
    return { v, d, n };
}

/**
 * One pair of floats per vertex that differs when the deltas acting on that vertex differ: a WELD key. Two
 * corners that share position, uv and normal but move differently (the upper and lower lip, closed) must stay
 * two vertices; the import weld adds this to its key. 0, 0 for a vertex no morph moves. Two 24-bit hashes, so
 * each half is an exact float.
 */
export function morphSignature(m: MorphTargets, vertexCount: number): Float32Array {
    const h1 = new Uint32Array(vertexCount), h2 = new Uint32Array(vertexCount);
    const bits = new Uint32Array(m.deltas.buffer, m.deltas.byteOffset, m.deltas.length);
    const nbits = m.normalDeltas ? new Uint32Array(m.normalDeltas.buffer, m.normalDeltas.byteOffset, m.normalDeltas.length) : null;
    const mix = (h: number, x: number) => Math.imul(h ^ x, 16777619) >>> 0;
    for (let k = 0; k < m.names.length; k++) {
        for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) {
            const v = m.vertices[e];
            if (v >= vertexCount) continue;
            let a = h1[v] || 2166136261, b = h2[v] || 0x9e3779b9;
            a = mix(a, k + 1); b = mix(b, (k + 1) * 31);
            for (let c = 0; c < 3; c++) {
                a = mix(a, bits[e * 3 + c]); b = mix(b, bits[e * 3 + c] ^ 0x5bd1e995);
                if (nbits) { a = mix(a, nbits[e * 3 + c]); b = mix(b, nbits[e * 3 + c] ^ 0x27d4eb2d); }
            }
            h1[v] = a || 1; h2[v] = b || 1;
        }
    }
    const out = new Float32Array(vertexCount * 2);
    for (let v = 0; v < vertexCount; v++) {
        out[v * 2] = h1[v] & 0xffffff;
        out[v * 2 + 1] = h2[v] & 0xffffff;
    }
    return out;
}

/**
 * Morphs after a renumbering where NEW vertex `i` is a copy of source vertex `sourceOf[i]` (the import weld,
 * which can also split one source vertex into several along a crease). Every copy gets its source's deltas.
 */
export function remapMorphTargets(m: MorphTargets, sourceOf: ArrayLike<number>, vertexCount = sourceOf.length): MorphTargets {
    // The inverse, source vertex -> its copies, as a CSR table.
    let maxSource = 0;
    for (let i = 0; i < vertexCount; i++) if (sourceOf[i] > maxSource) maxSource = sourceOf[i];
    const count = new Uint32Array(maxSource + 2);
    for (let i = 0; i < vertexCount; i++) count[sourceOf[i] + 1]++;
    for (let s = 1; s < count.length; s++) count[s] += count[s - 1];
    const copies = new Uint32Array(vertexCount);
    const fill = count.slice();
    for (let i = 0; i < vertexCount; i++) copies[fill[sourceOf[i]]++] = i;
    const lists = m.names.map((_, k) => {
        const src = listOf(m, k);
        const out = { v: [] as number[], d: [] as number[], n: src.n ? [] as number[] : null };
        src.v.forEach((s, i) => {
            if (s > maxSource) return;
            for (let c = count[s]; c < count[s + 1]; c++) {
                out.v.push(copies[c]);
                out.d.push(src.d[i * 3], src.d[i * 3 + 1], src.d[i * 3 + 2]);
                if (out.n && src.n) out.n.push(src.n[i * 3], src.n[i * 3 + 1], src.n[i * 3 + 2]);
            }
        });
        return sortList(out);
    });
    return build([...m.names], lists, !!m.normalDeltas);
}

/**
 * Morphs after a compaction where source vertex `v` became `vertexMap[v]`, or -1 when it was dropped (a split
 * keeping some of a mesh's parts). A morph left with no entry is dropped unless `keepEmpty`.
 */
export function compactMorphTargets(m: MorphTargets, vertexMap: ArrayLike<number>, keepEmpty = false): MorphTargets | null {
    const names: string[] = [];
    const lists: { v: number[]; d: number[]; n: number[] | null }[] = [];
    m.names.forEach((name, k) => {
        const src = listOf(m, k);
        const out = { v: [] as number[], d: [] as number[], n: src.n ? [] as number[] : null };
        src.v.forEach((s, i) => {
            const fresh = s < vertexMap.length ? vertexMap[s] : -1;
            if (fresh < 0) return;
            out.v.push(fresh);
            out.d.push(src.d[i * 3], src.d[i * 3 + 1], src.d[i * 3 + 2]);
            if (out.n && src.n) out.n.push(src.n[i * 3], src.n[i * 3 + 1], src.n[i * 3 + 2]);
        });
        if (!out.v.length && !keepEmpty) return;
        names.push(name);
        lists.push(sortList(out));
    });
    return names.length ? build(names, lists, !!m.normalDeltas) : null;
}

/**
 * Morphs of meshes laid end to end (a merge): part `i`'s vertices start after the earlier parts' `vertexCounts`.
 * Morphs are joined by NAME — a head's and its teeth's `jawOpen` become one morph — in first-seen order. Null
 * when no part has any.
 */
export function concatMorphTargets(parts: readonly (MorphTargets | null | undefined)[],
                                   vertexCounts: readonly number[]): MorphTargets | null {
    const names: string[] = [];
    const index = new Map<string, number>();
    for (const p of parts) if (p) for (const n of p.names) if (!index.has(n)) { index.set(n, names.length); names.push(n); }
    if (!names.length) return null;
    const withNormals = parts.some(p => !!p?.normalDeltas);
    const lists = names.map(() => ({ v: [] as number[], d: [] as number[], n: withNormals ? [] as number[] : null }));
    let base = 0;
    parts.forEach((p, i) => {
        if (p) p.names.forEach((name, k) => {
            const out = lists[index.get(name)!];
            const src = listOf(p, k);
            for (let j = 0; j < src.v.length; j++) {
                out.v.push(src.v[j] + base);
                out.d.push(src.d[j * 3], src.d[j * 3 + 1], src.d[j * 3 + 2]);
                if (out.n) out.n.push(src.n?.[j * 3] ?? 0, src.n?.[j * 3 + 1] ?? 0, src.n?.[j * 3 + 2] ?? 0);
            }
        });
        base += vertexCounts[i] ?? 0;
    });
    return build(names, lists, withNormals);
}

/** Morphs of a mesh mirrored across X (the loader's mirror for negative-scale nodes): every delta's x negated. */
export function mirrorMorphTargetsX(m: MorphTargets): MorphTargets {
    const deltas = m.deltas.slice();
    const normalDeltas = m.normalDeltas ? m.normalDeltas.slice() : null;
    for (let i = 0; i < deltas.length; i += 3) {
        deltas[i] = -deltas[i];
        if (normalDeltas) normalDeltas[i] = -normalDeltas[i];
    }
    return { names: [...m.names], offsets: m.offsets.slice(), vertices: m.vertices.slice(), deltas, normalDeltas };
}

/** Morphs without the entries of vertices `keep` refuses (cloth vertices, which the cloth solver owns). */
export function maskMorphVertices(m: MorphTargets, keep: (vertex: number) => boolean): MorphTargets {
    const lists = m.names.map((_, k) => {
        const src = listOf(m, k);
        const out = { v: [] as number[], d: [] as number[], n: src.n ? [] as number[] : null };
        src.v.forEach((v, i) => {
            if (!keep(v)) return;
            out.v.push(v);
            out.d.push(src.d[i * 3], src.d[i * 3 + 1], src.d[i * 3 + 2]);
            if (out.n && src.n) out.n.push(src.n[i * 3], src.n[i * 3 + 1], src.n[i * 3 + 2]);
        });
        return out;
    });
    return build([...m.names], lists, !!m.normalDeltas);
}

/** Per morph, the longest position delta: how far its full weight can move any vertex. */
export function morphMaxLengths(m: MorphTargets): Float32Array {
    const out = new Float32Array(m.names.length);
    for (let k = 0; k < m.names.length; k++) {
        let best = 0;
        for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) {
            const l = Math.hypot(m.deltas[e * 3], m.deltas[e * 3 + 1], m.deltas[e * 3 + 2]);
            if (l > best) best = l;
        }
        out[k] = best;
    }
    return out;
}

/** How far `weights` can move any vertex: the bound a mesh's box must grow by. */
export function morphBoundsGrowth(maxLengths: ArrayLike<number>, weights: ArrayLike<number>): number {
    let g = 0;
    for (let k = 0; k < maxLengths.length; k++) g += Math.abs(weights[k] ?? 0) * maxLengths[k];
    return g;
}

/** Per morph, the pages (of `pageVertices` vertices) it touches, ascending. */
export function morphPageLists(m: MorphTargets, pageVertices = MORPH_PAGE_VERTICES): Uint32Array[] {
    return m.names.map((_, k) => {
        const pages: number[] = [];
        for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) {
            const p = Math.floor(m.vertices[e] / pageVertices);
            if (pages[pages.length - 1] !== p && !pages.includes(p)) pages.push(p);
        }
        return Uint32Array.from(pages.sort((a, b) => a - b));
    });
}

/**
 * The weighted sum of the morphs into `out` (MORPH_RESULT_FLOATS per vertex: position delta, normal delta),
 * page by page: every page flagged in `pages` is cleared first, then each morph with a non-zero weight adds its
 * entries. The caller flags at least every page a weighted morph touches (and every page a previous sum left
 * non-zero); pages not flagged are left as they are.
 */
export function accumulateMorphs(m: MorphTargets, weights: ArrayLike<number>, out: Float32Array, pages: Uint8Array,
                                 pageVertices = MORPH_PAGE_VERTICES): void {
    const F = MORPH_RESULT_FLOATS;
    const vertexCount = Math.floor(out.length / F);
    for (let p = 0; p < pages.length; p++) {
        if (!pages[p]) continue;
        const a = p * pageVertices * F, b = Math.min(vertexCount, (p + 1) * pageVertices) * F;
        if (a < b) out.fill(0, a, b);
    }
    const D = m.deltas, N = m.normalDeltas;
    for (let k = 0; k < m.names.length; k++) {
        const w = weights[k] ?? 0;
        if (w === 0) continue;
        for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) {
            const v = m.vertices[e];
            if (v >= vertexCount) continue;
            const o = v * F, d = e * 3;
            out[o] += w * D[d]; out[o + 1] += w * D[d + 1]; out[o + 2] += w * D[d + 2];
            if (N) { out[o + 3] += w * N[d]; out[o + 4] += w * N[d + 1]; out[o + 5] += w * N[d + 2]; }
        }
    }
}

/** True when morph `k` changes no normal (no normal deltas, or all of them zero). */
function lacksNormals(m: MorphTargets, k: number): boolean {
    if (!m.normalDeltas) return true;
    for (let i = m.offsets[k] * 3; i < m.offsets[k + 1] * 3; i++) if (m.normalDeltas[i] !== 0) return false;
    return true;
}

/**
 * Normal deltas measured from the geometry, for every morph that has none (an FBX through assimp, a glTF
 * exported without them): each vertex near a moved one gets the change of its smoothed normal. Vertices at
 * one POSITION (uv seams) are treated as one, so a seam does not show. Morphs that carry normal deltas keep
 * them. Entries are added for vertices whose normal changes though their position does not.
 */
export function deriveNormalDeltas(positions: ArrayLike<number>, indices: ArrayLike<number>, m: MorphTargets,
                                   epsilon = 1e-5): MorphTargets {
    const vertexCount = Math.floor(positions.length / 3);
    const triCount = Math.floor(indices.length / 3);
    const need = m.names.map((_, k) => lacksNormals(m, k));
    if (!need.some(Boolean) || triCount === 0) return m.normalDeltas ? m : { ...m, normalDeltas: new Float32Array(m.deltas.length) };

    // Position groups: vertices at the same exact position share one smoothed normal.
    const groupOf = new Uint32Array(vertexCount);
    const byKey = new Map<string, number>();
    let groups = 0;
    for (let v = 0; v < vertexCount; v++) {
        const key = `${positions[v * 3]},${positions[v * 3 + 1]},${positions[v * 3 + 2]}`;
        let g = byKey.get(key);
        if (g === undefined) { g = groups++; byKey.set(key, g); }
        groupOf[v] = g;
    }
    const csr = (count: number, each: (add: (owner: number, item: number) => void) => void) => {
        const start = new Uint32Array(count + 1);
        each((owner) => { start[owner + 1]++; });
        for (let i = 1; i <= count; i++) start[i] += start[i - 1];
        const items = new Uint32Array(start[count]);
        const fill = start.slice();
        each((owner, item) => { items[fill[owner]++] = item; });
        return { start, items };
    };
    const members = csr(groups, add => { for (let v = 0; v < vertexCount; v++) add(groupOf[v], v); });
    const facesOf = csr(groups, add => {
        for (let t = 0; t < triCount; t++) {
            const g0 = groupOf[indices[t * 3]], g1 = groupOf[indices[t * 3 + 1]], g2 = groupOf[indices[t * 3 + 2]];
            add(g0, t);
            if (g1 !== g0) add(g1, t);
            if (g2 !== g0 && g2 !== g1) add(g2, t);
        }
    });

    const faceNormal = (t: number, P: (v: number, c: number) => number, out: Float64Array, o: number) => {
        const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
        const e1x = P(b, 0) - P(a, 0), e1y = P(b, 1) - P(a, 1), e1z = P(b, 2) - P(a, 2);
        const e2x = P(c, 0) - P(a, 0), e2y = P(c, 1) - P(a, 1), e2z = P(c, 2) - P(a, 2);
        out[o] = e1y * e2z - e1z * e2y;
        out[o + 1] = e1z * e2x - e1x * e2z;
        out[o + 2] = e1x * e2y - e1y * e2x;
    };
    const baseP = (v: number, c: number) => positions[v * 3 + c];
    const baseFace = new Float64Array(triCount * 3);
    for (let t = 0; t < triCount; t++) faceNormal(t, baseP, baseFace, t * 3);
    const baseSum = new Float64Array(groups * 3);
    for (let g = 0; g < groups; g++)
        for (let i = facesOf.start[g]; i < facesOf.start[g + 1]; i++) {
            const t = facesOf.items[i];
            baseSum[g * 3] += baseFace[t * 3]; baseSum[g * 3 + 1] += baseFace[t * 3 + 1]; baseSum[g * 3 + 2] += baseFace[t * 3 + 2];
        }

    const delta = new Float64Array(vertexCount * 3);
    const faceStamp = new Int32Array(triCount).fill(-1);
    const groupStamp = new Int32Array(groups).fill(-1);
    const sum = new Float64Array(groups * 3);
    const morphFace = new Float64Array(3);
    const morphP = (v: number, c: number) => positions[v * 3 + c] + delta[v * 3 + c];

    const lists = m.names.map((_, k) => {
        const src = listOf(m, k);
        if (!need[k]) return { ...src, n: src.n ?? new Array(src.d.length).fill(0) };
        for (let i = 0; i < src.v.length; i++)
            for (let c = 0; c < 3; c++) delta[src.v[i] * 3 + c] = src.d[i * 3 + c];
        // The faces around every moved vertex, and the groups those faces touch.
        const faces: number[] = [], touched: number[] = [];
        for (const v of src.v) {
            const g = groupOf[v];
            for (let i = facesOf.start[g]; i < facesOf.start[g + 1]; i++) {
                const t = facesOf.items[i];
                if (faceStamp[t] === k) continue;
                faceStamp[t] = k;
                faces.push(t);
                for (let c = 0; c < 3; c++) {
                    const gc = groupOf[indices[t * 3 + c]];
                    if (groupStamp[gc] !== k) { groupStamp[gc] = k; touched.push(gc); sum.set(baseSum.subarray(gc * 3, gc * 3 + 3), gc * 3); }
                }
            }
        }
        for (const t of faces) {
            faceNormal(t, morphP, morphFace, 0);
            const seen: number[] = [];
            for (let c = 0; c < 3; c++) {
                const g = groupOf[indices[t * 3 + c]];
                if (seen.includes(g)) continue;
                seen.push(g);
                for (let i = 0; i < 3; i++) sum[g * 3 + i] += morphFace[i] - baseFace[t * 3 + i];
            }
        }
        // Each touched group's normal change, given to all of its vertices; merged with the moved entries.
        const entries = new Map<number, { d: [number, number, number]; n: [number, number, number] }>();
        src.v.forEach((v, i) => entries.set(v, { d: [src.d[i * 3], src.d[i * 3 + 1], src.d[i * 3 + 2]], n: [0, 0, 0] }));
        for (const g of touched) {
            const bx = baseSum[g * 3], by = baseSum[g * 3 + 1], bz = baseSum[g * 3 + 2];
            const mx = sum[g * 3], my = sum[g * 3 + 1], mz = sum[g * 3 + 2];
            const bl = Math.hypot(bx, by, bz), ml = Math.hypot(mx, my, mz);
            if (bl < 1e-20 || ml < 1e-20) continue;
            const nx = mx / ml - bx / bl, ny = my / ml - by / bl, nz = mz / ml - bz / bl;
            if (Math.abs(nx) <= epsilon && Math.abs(ny) <= epsilon && Math.abs(nz) <= epsilon) continue;
            for (let i = members.start[g]; i < members.start[g + 1]; i++) {
                const v = members.items[i];
                const e = entries.get(v);
                if (e) e.n = [nx, ny, nz];
                else entries.set(v, { d: [0, 0, 0], n: [nx, ny, nz] });
            }
        }
        for (const v of src.v) { delta[v * 3] = 0; delta[v * 3 + 1] = 0; delta[v * 3 + 2] = 0; }
        const order = [...entries.keys()].sort((a, b) => a - b);
        const out = { v: order, d: [] as number[], n: [] as number[] };
        for (const v of order) { const e = entries.get(v)!; out.d.push(...e.d); out.n.push(...e.n); }
        return out;
    });
    return build([...m.names], lists, true);
}

/** Saved form: typed copies (never the live arrays); `normalDeltas` only when present. */
export interface MorphTargetsJson {
    names: string[];
    offsets: Uint32Array | number[];
    vertices: Uint32Array | number[];
    deltas: Float32Array | number[];
    normalDeltas?: Float32Array | number[];
}

export function serializeMorphTargets(m: MorphTargets): MorphTargetsJson {
    const out: MorphTargetsJson = {
        names: [...m.names],
        offsets: m.offsets.slice(),
        vertices: m.vertices.slice(),
        deltas: m.deltas.slice(),
    };
    if (m.normalDeltas) out.normalDeltas = m.normalDeltas.slice();
    return out;
}

/** Read {@link serializeMorphTargets} output, plain arrays included. Null when absent or inconsistent. */
export function parseMorphTargets(data: any): MorphTargets | null {
    if (!data || !Array.isArray(data.names) || !data.names.length) return null;
    const names = data.names.map((n: unknown) => String(n ?? ''));
    const toU32 = (a: any) => a instanceof Uint32Array ? a.slice() : Uint32Array.from(a ?? [], (x: number) => x >>> 0);
    const toF32 = (a: any) => a instanceof Float32Array ? a.slice() : Float32Array.from(a ?? []);
    const offsets = toU32(data.offsets), vertices = toU32(data.vertices), deltas = toF32(data.deltas);
    const normalDeltas = data.normalDeltas && data.normalDeltas.length ? toF32(data.normalDeltas) : null;
    if (offsets.length !== names.length + 1 || offsets[names.length] !== vertices.length) return null;
    if (deltas.length !== vertices.length * 3 || (normalDeltas && normalDeltas.length !== deltas.length)) return null;
    for (let k = 0; k < names.length; k++) if (offsets[k] > offsets[k + 1]) return null;
    return { names: uniqueMorphNames(names), offsets, vertices, deltas, normalDeltas };
}
