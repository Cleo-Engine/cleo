// An Element Model's batches made from its elements' pieces (src/elements): by PLACE rather than by colour, so a
// batch is a compact part of the building that the camera can leave out when it does not see it, and of a size the
// GPU takes in one draw. Colour no longer decides the batch: each element's own colour rides with its index range
// (`colors`), and the element programs draw it from its vertices' look (graphics/elementStates.ts). Only how
// see-through a piece is still splits batches — glass draws in its own pass, with the batch material's opacity.
//
// Pure: no engine, no GL. Used by the IFC import (Studio, and a bound element model read at runtime) and by tests.

/** One piece of an element: its triangles in model space (metres, Y up), and the colour its source gives it. */
export interface ElementPiece {
    element: number;
    /** Linear rgb and opacity, 0..1. */
    color: readonly [number, number, number, number];
    positions: Float32Array;
    normals: Float32Array;
    /** Into this piece's own vertices. */
    indices: Uint32Array;
}

/** A batch: its pieces' vertices one after another, each element's run of indices, and each run's colour. */
export interface ElementBatch {
    /** The batch material's colour and opacity: the first piece's (its glass's opacity, for a see-through batch). */
    color: [number, number, number, number];
    positions: Float32Array;
    normals: Float32Array;
    indices: Uint32Array;
    /** [element, first index, index count] triples, by first index. */
    ranges: Uint32Array;
    /** Each range's colour: r, g, b, a bytes (in that order in memory), one word a range. */
    colors: Uint32Array;
    /** Its box, in model space. */
    min: [number, number, number];
    max: [number, number, number];
}

export interface BatchOptions {
    /** Vertices a batch holds at most (a piece larger than this is a batch of its own). Default 262 144. */
    maxVertices?: number;
    /** Elements a batch holds at most. Default 65 536. */
    maxElements?: number;
}

/** A piece placed for batching; `piece` is let go of once its batch holds a copy. */
interface Placed { piece: ElementPiece | null; element: number; color: number; cx: number; cy: number; cz: number; vertices: number }

/** A piece's colour as four bytes in memory order (r, g, b, a), one little-endian word. */
export function packColor(c: readonly number[]): number {
    const b = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
    return (b(c[0]) | (b(c[1]) << 8) | (b(c[2]) << 16) | (b(c[3] ?? 1) << 24)) >>> 0;
}

/** The colour of a packed word, 0..1. */
export function unpackColor(word: number): [number, number, number, number] {
    return [(word & 255) / 255, ((word >>> 8) & 255) / 255, ((word >>> 16) & 255) / 255, ((word >>> 24) & 255) / 255];
}

/** Whether a piece of this opacity is drawn as glass, and with which opacity (in tenths: a batch holds one). */
function glassClass(alpha: number): number {
    return alpha < 0.99 ? Math.max(1, Math.round(alpha * 10)) : 0;
}

/** Batch `pieces` by place: see-through ones apart, each group split along its longest side until it fits. */
export function batchElements(pieces: readonly ElementPiece[], options: BatchOptions = {}): ElementBatch[] {
    const batcher = new ElementBatcher(options);
    for (const piece of pieces) batcher.add(piece);
    return batcher.finish();
}

/**
 * Batches pieces handed in one at a time, as a reader makes them (batchElements, for pieces already in a list). It
 * keeps the only reference to each piece, and lets go of it as soon as a batch holds its copy: building the batches
 * then needs little more memory than the pieces did, where a list of pieces held to the end needs twice as much.
 */
export class ElementBatcher {
    private readonly maxVertices: number;
    private readonly maxElements: number;
    private groups = new Map<number, Placed[]>();
    private _pieces = 0;
    private _vertices = 0;

    constructor(options: BatchOptions = {}) {
        this.maxVertices = Math.max(1, options.maxVertices ?? 262_144);
        this.maxElements = Math.max(1, options.maxElements ?? 65_536);
    }

    /** Pieces and vertices taken so far. */
    get pieces(): number { return this._pieces; }
    get vertices(): number { return this._vertices; }

    /** Takes `piece` (it must not be changed after). One with no triangles is left out. */
    add(piece: ElementPiece): void {
        const n = piece.positions.length / 3;
        if (n === 0 || piece.indices.length === 0) return;
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        const p = piece.positions;
        for (let i = 0; i < p.length; i += 3) {
            if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i];
            if (p[i + 1] < y0) y0 = p[i + 1]; if (p[i + 1] > y1) y1 = p[i + 1];
            if (p[i + 2] < z0) z0 = p[i + 2]; if (p[i + 2] > z1) z1 = p[i + 2];
        }
        const key = glassClass(piece.color[3]);
        let group = this.groups.get(key);
        if (!group) this.groups.set(key, group = []);
        group.push({ piece, element: piece.element, color: packColor(piece.color), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: (z0 + z1) / 2, vertices: n });
        this._pieces++;
        this._vertices += n;
    }

    /** The batches; the batcher is empty after. */
    finish(): ElementBatch[] {
        const groups = this.groups;
        this.groups = new Map();
        this._pieces = this._vertices = 0;
        const out: ElementBatch[] = [];
        for (const key of [...groups.keys()].sort((a, b) => a - b)) {
            const group = groups.get(key)!;
            groups.delete(key);
            split(group, this.maxVertices, this.maxElements, out);
        }
        return out;
    }
}

function split(placed: Placed[], maxVertices: number, maxElements: number, out: ElementBatch[]): void {
    let vertices = 0;
    const elements = new Set<number>();
    for (const p of placed) { vertices += p.vertices; elements.add(p.element); }
    if (placed.length <= 1 || (vertices <= maxVertices && elements.size <= maxElements)) { out.push(build(placed)); return; }
    // Along the longest side of the pieces' centres, at the median: two halves of about the same size.
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const p of placed) {
        if (p.cx < x0) x0 = p.cx; if (p.cx > x1) x1 = p.cx;
        if (p.cy < y0) y0 = p.cy; if (p.cy > y1) y1 = p.cy;
        if (p.cz < z0) z0 = p.cz; if (p.cz > z1) z1 = p.cz;
    }
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const axis: 'cx' | 'cy' | 'cz' = dx >= dy && dx >= dz ? 'cx' : dy >= dz ? 'cy' : 'cz';
    // An element's pieces stay together where they can: by centre, then by element.
    placed.sort((a, b) => a[axis] - b[axis] || a.element - b.element);
    // The median by vertices, not by count: a few large pieces and many small ones split fairly.
    let half = 0, at = 0;
    while (at < placed.length - 1 && half + placed[at].vertices <= vertices / 2) half += placed[at++].vertices;
    at = Math.max(1, at);
    const rest = placed.splice(at);
    split(placed, maxVertices, maxElements, out);
    split(rest, maxVertices, maxElements, out);
}

function build(placed: Placed[]): ElementBatch {
    // By element, so an element's pieces of one colour are one range.
    placed.sort((a, b) => a.element - b.element || a.color - b.color);
    let vertexCount = 0, indexCount = 0;
    for (const p of placed) { vertexCount += p.vertices; indexCount += p.piece!.indices.length; }
    const positions = new Float32Array(vertexCount * 3), normals = new Float32Array(vertexCount * 3);
    const indices = new Uint32Array(indexCount);
    const ranges: number[] = [], colors: number[] = [];
    const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    const first = placed[0].piece!.color;
    let v = 0, k = 0;
    for (const p of placed) {
        const piece = p.piece!;
        positions.set(piece.positions, v * 3);
        normals.set(piece.normals, v * 3);
        for (let i = 0; i < piece.positions.length; i++) {
            const a = i % 3, x = piece.positions[i];
            if (x < min[a]) min[a] = x;
            if (x > max[a]) max[a] = x;
        }
        const start = k;
        for (let i = 0; i < piece.indices.length; i++) indices[k++] = v + piece.indices[i];
        v += piece.positions.length / 3;
        const n = ranges.length;
        // The element's run continues when this piece follows its last one in the same colour.
        if (n && ranges[n - 3] === p.element && ranges[n - 2] + ranges[n - 1] === start && colors[colors.length - 1] === p.color) ranges[n - 1] += piece.indices.length;
        else { ranges.push(p.element, start, piece.indices.length); colors.push(p.color); }
        // Its batch holds a copy now: let it go.
        p.piece = null;
    }
    return {
        color: [first[0], first[1], first[2], first[3]], positions, normals, indices,
        ranges: Uint32Array.from(ranges), colors: Uint32Array.from(colors), min, max,
    };
}
