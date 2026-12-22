// A map tile's surface: a grid of points laid on the Earth where the tile is, each at its height, with a skirt hanging
// from the edges. Two neighbours drawn at different zooms do not meet along their edge (tens of metres apart in
// mountains); the skirt closes the gap from below. Every tile has the same grid, so they all share one index buffer.

import { sampleHeight, type HeightTile } from "./heights";
import { latitudeOf, longitudeOf, type MapFrame } from "./geo";

/** Squares along a tile's side. */
export const TILE_SEGMENTS = 32;
const SIDE = TILE_SEGMENTS + 1;
const GRID_POINTS = SIDE * SIDE;
export const TILE_VERTICES = GRID_POINTS + 4 * SIDE;
/** A vertex: position relative to the tile's centre (3 floats), place in the tile (2 floats), normal (4 signed bytes). */
export const TILE_VERTEX_STRIDE = 24;
/** The skirt's drop as a share of the tile's width, with heights and without (where only the Earth's curve parts tiles). */
const SKIRT_SHARE = 0.03;
const FLAT_SKIRT_SHARE = 0.002;

/** The heights a tile is laid on: a terrain tile, its own or an ancestor's, and the part of it the tile covers. */
export interface TileHeights {
    tile: HeightTile;
    /** The tile's north-west corner in the terrain tile (0..1), and its side there. */
    u: number;
    v: number;
    span: number;
}

export interface TileMesh {
    /** {@link TILE_VERTICES} vertices of {@link TILE_VERTEX_STRIDE} bytes. */
    vertices: ArrayBuffer;
    /** The tile's centre in the map's frame, which the vertices are relative to: a double, so far tiles stay sharp. */
    centre: [number, number, number];
    /** Its box in the map's frame. */
    min: [number, number, number];
    max: [number, number, number];
}

/** How heights stand in the scene: `base` (metres above sea level) stays where it is, the rest stretches from it. */
export function standingHeight(height: number, base: number, exaggeration: number): number {
    return base + (height - base) * exaggeration;
}

let indices: Uint16Array | null = null;

/** The triangles every tile shares: its grid, then its four skirts. */
export function tileIndices(): Uint16Array {
    if (indices) return indices;
    const out: number[] = [];
    // Counter-clockwise seen from above: x east, z south.
    const quad = (a: number, b: number, c: number, d: number) => out.push(a, c, b, b, c, d);
    for (let j = 0; j < TILE_SEGMENTS; j++) {
        for (let i = 0; i < TILE_SEGMENTS; i++) {
            const a = j * SIDE + i;
            quad(a, a + 1, a + SIDE, a + SIDE + 1);
        }
    }
    for (let edge = 0; edge < 4; edge++) {
        for (let i = 0; i < TILE_SEGMENTS; i++) {
            const s = GRID_POINTS + edge * SIDE + i;
            quad(edgePoint(edge, i), edgePoint(edge, i + 1), s, s + 1);
        }
    }
    return indices = Uint16Array.from(out);
}

/** The grid point `i` along edge `edge`: north, south, west, east. */
function edgePoint(edge: number, i: number): number {
    if (edge === 0) return i;
    if (edge === 1) return TILE_SEGMENTS * SIDE + i;
    if (edge === 2) return i * SIDE;
    return i * SIDE + TILE_SEGMENTS;
}

const sinLon = new Float64Array(SIDE), cosLon = new Float64Array(SIDE);
const heightsAt = new Float64Array((SIDE + 2) * (SIDE + 2));
const points = new Float64Array(TILE_VERTICES * 3);

/**
 * Lay tile `z`/`x`/`y` in `frame`. `heights`: what it stands on (null: sea level). `base` and `exaggeration`: how
 * its heights stand (see {@link standingHeight}). `width`: how wide the tile is on the ground, metres.
 */
export function buildTileMesh(frame: MapFrame, z: number, x: number, y: number, heights: TileHeights | null,
                              base: number, exaggeration: number, width: number): TileMesh {
    const step = 1 / TILE_SEGMENTS;
    for (let i = 0; i < SIDE; i++) {
        const lon = longitudeOf(x + i * step, z) * (Math.PI / 180);
        sinLon[i] = Math.sin(lon); cosLon[i] = Math.cos(lon);
    }
    // The heights one step past every edge too, so the normals of two neighbours agree along it.
    const wide = SIDE + 2;
    for (let j = -1; j <= SIDE; j++) {
        for (let i = -1; i <= SIDE; i++) {
            const h = heights ? sampleHeight(heights.tile, heights.u + i * step * heights.span, heights.v + j * step * heights.span) : 0;
            heightsAt[(j + 1) * wide + i + 1] = standingHeight(h, base, exaggeration);
        }
    }
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    const p = [0, 0, 0];
    const drop = width * (heights ? SKIRT_SHARE * Math.max(1, exaggeration) : FLAT_SKIRT_SHARE);
    const put = (index: number, column: number, sinLat: number, cosLat: number, height: number) => {
        frame.toLocalFast(sinLat, cosLat, sinLon[column], cosLon[column], height, p);
        for (let a = 0; a < 3; a++) {
            points[index * 3 + a] = p[a];
            // The box is the ground's: a skirt is not part of what the tile covers.
            if (index >= GRID_POINTS) continue;
            if (p[a] < min[a]) min[a] = p[a];
            if (p[a] > max[a]) max[a] = p[a];
        }
    };
    const sinLat = new Float64Array(SIDE), cosLat = new Float64Array(SIDE);
    for (let j = 0; j < SIDE; j++) {
        const lat = latitudeOf(y + j * step, z) * (Math.PI / 180);
        sinLat[j] = Math.sin(lat); cosLat[j] = Math.cos(lat);
        for (let i = 0; i < SIDE; i++) put(j * SIDE + i, i, sinLat[j], cosLat[j], heightsAt[(j + 1) * wide + i + 1]);
    }
    for (let edge = 0; edge < 4; edge++) {
        for (let i = 0; i < SIDE; i++) {
            const at = edgePoint(edge, i);
            const row = Math.floor(at / SIDE), column = at % SIDE;
            put(GRID_POINTS + edge * SIDE + i, column, sinLat[row], cosLat[row], heightsAt[(row + 1) * wide + column + 1] - drop);
        }
    }

    const centre: [number, number, number] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const vertices = new ArrayBuffer(TILE_VERTICES * TILE_VERTEX_STRIDE);
    const floats = new Float32Array(vertices);
    const bytes = new Int8Array(vertices);
    const run = 2 * step * width;
    for (let index = 0; index < TILE_VERTICES; index++) {
        const at = index < GRID_POINTS ? index : edgePoint(Math.floor((index - GRID_POINTS) / SIDE), (index - GRID_POINTS) % SIDE);
        const row = Math.floor(at / SIDE), column = at % SIDE;
        const f = index * (TILE_VERTEX_STRIDE / 4);
        floats[f] = points[index * 3] - centre[0];
        floats[f + 1] = points[index * 3 + 1] - centre[1];
        floats[f + 2] = points[index * 3 + 2] - centre[2];
        floats[f + 3] = column * step;
        floats[f + 4] = row * step;
        // The slope to the east and to the south; a skirt's points take their edge's, so it shades as the edge does.
        const h = (row + 1) * wide + column + 1;
        const nx = -(heightsAt[h + 1] - heightsAt[h - 1]) / run, nz = -(heightsAt[h + wide] - heightsAt[h - wide]) / run;
        const length = Math.hypot(nx, 1, nz);
        const b = index * TILE_VERTEX_STRIDE + 20;
        bytes[b] = Math.round((nx / length) * 127);
        bytes[b + 1] = Math.round((1 / length) * 127);
        bytes[b + 2] = Math.round((nz / length) * 127);
    }
    return { vertices, centre, min, max };
}

/**
 * Where a ray meets a tile's surface, as a distance along it (`dir` a unit vector, both in the map's frame), or null.
 * The skirts are left out: they are not ground.
 */
export function raycastTile(mesh: TileMesh, origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): number | null {
    let t0 = 0, t1 = maxT;
    for (let a = 0; a < 3; a++) {
        if (Math.abs(dir[a]) < 1e-12) { if (origin[a] < mesh.min[a] || origin[a] > mesh.max[a]) return null; continue; }
        let near = (mesh.min[a] - origin[a]) / dir[a], far = (mesh.max[a] - origin[a]) / dir[a];
        if (near > far) { const s = near; near = far; far = s; }
        if (near > t0) t0 = near;
        if (far < t1) t1 = far;
        if (t0 > t1) return null;
    }
    const v = new Float32Array(mesh.vertices);
    const stride = TILE_VERTEX_STRIDE / 4;
    const ox = origin[0] - mesh.centre[0], oy = origin[1] - mesh.centre[1], oz = origin[2] - mesh.centre[2];
    const index = tileIndices();
    let best: number | null = null;
    // Möller and Trumbore's test, against the grid's triangles.
    for (let i = 0; i < TILE_SEGMENTS * TILE_SEGMENTS * 6; i += 3) {
        const a = index[i] * stride, b = index[i + 1] * stride, c = index[i + 2] * stride;
        const e1x = v[b] - v[a], e1y = v[b + 1] - v[a + 1], e1z = v[b + 2] - v[a + 2];
        const e2x = v[c] - v[a], e2y = v[c + 1] - v[a + 1], e2z = v[c + 2] - v[a + 2];
        const px = dir[1] * e2z - dir[2] * e2y, py = dir[2] * e2x - dir[0] * e2z, pz = dir[0] * e2y - dir[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const sx = ox - v[a], sy = oy - v[a + 1], sz = oz - v[a + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < -1e-6 || u > 1 + 1e-6) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const w = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
        if (w < -1e-6 || u + w > 1 + 1e-6) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t >= 0 && t <= maxT && (best === null || t < best)) best = t;
    }
    return best;
}
