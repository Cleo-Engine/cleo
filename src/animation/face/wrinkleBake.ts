import type { FaceDef } from './faceDef';
import type { MorphTargets } from '../morphTargets';

// -------------------------------------------------------------------------------------------------
// Wrinkle maps made from a head's own face shapes, for a character that ships none (faceDef.ts `wrinkles`):
//
//   - the REGION MASK: each of the four regions (red, green, blue, alpha) is where the morphs its controls drive move
//     the skin, rasterised into the mesh's UV layout, softened;
//   - CREASES: where those morphs SQUEEZE the skin (edges they shorten), soft fold lines across the squeeze, written
//     as a tangent-space normal map over the head's own (or a flat one): the wrinkled map the regions fade in.
//
// Pure: meshes in (positions, UVs, triangles, morphs), RGBA8 pixels out, so it is tested without a GPU. Pixels are
// rows top-down as an image file holds them; the engine's UVs have v up (its glTF reader flips v) and images are
// flipped on upload by default, so UV (u, v) is pixel (u * width, (1 - v) * height).
// -------------------------------------------------------------------------------------------------

/** A mesh the face moves: its rest shape, its UV layout and its morphs (local space, as the model holds them). */
export interface WrinkleBakeMesh {
    positions: Float32Array;
    uvs: Float32Array;
    indices: Uint32Array;
    morphs: MorphTargets;
}

/** Per region, the morphs its controls drive (by name) and at what weight. */
export type WrinkleRegionMorphs = Map<string, number>[];

/**
 * Each region's morphs: its controls followed through the face (a control's morphs, and the controls it drives, at
 * their weights). `face` is a resolved face (everything it extends folded in: `faceLibrary.resolve(...).def`).
 */
export function wrinkleRegionMorphs(face: Pick<FaceDef, 'controls'>, regions: readonly (readonly string[])[]): WrinkleRegionMorphs {
    const out: WrinkleRegionMorphs = [];
    for (let r = 0; r < 4; r++) {
        const morphs = new Map<string, number>();
        const visit = (control: string, weight: number, depth: number) => {
            const def = face.controls[control];
            if (!def || depth > 6 || !weight) return;
            for (const [name, w] of def.morphs ?? []) morphs.set(name, (morphs.get(name) ?? 0) + Math.abs(w * weight));
            for (const [next, w] of def.controls ?? []) visit(next, w * weight, depth + 1);
        };
        for (const c of regions[r] ?? []) visit(c, 1, 0);
        out.push(morphs);
    }
    return out;
}

export interface WrinkleBakeOptions {
    width: number;
    height: number;
    /** How far (in pixels) a region's edge is softened; default 1/128 of the width, at least 2. */
    soften?: number;
}

/** Each region's per-vertex amount for one mesh: the length its morphs move the vertex, weighted. */
function regionAmounts(mesh: WrinkleBakeMesh, regions: WrinkleRegionMorphs): Float32Array[] {
    const n = mesh.positions.length / 3;
    const m = mesh.morphs;
    const index = new Map(m.names.map((name, k) => [name, k]));
    return regions.map(morphs => {
        const a = new Float32Array(n);
        for (const [name, w] of morphs) {
            const k = index.get(name);
            if (k === undefined) continue;
            for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) {
                const v = m.vertices[e];
                if (v >= n) continue;
                a[v] += w * Math.hypot(m.deltas[e * 3], m.deltas[e * 3 + 1], m.deltas[e * 3 + 2]);
            }
        }
        return a;
    });
}

/**
 * Fill every triangle of `mesh` in UV space: `shade(px, py, i0, i1, i2, b0, b1, b2)` for each pixel centre inside
 * (its corners' vertex indices and barycentric weights). Pixels outside 0..1 UV are skipped.
 */
function rasterise(mesh: WrinkleBakeMesh, width: number, height: number,
                   shade: (pixel: number, i0: number, i1: number, i2: number, b0: number, b1: number, b2: number) => void): void {
    const { uvs, indices } = mesh;
    for (let t = 0; t + 2 < indices.length; t += 3) {
        const i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2];
        const x0 = uvs[i0 * 2] * width, y0 = (1 - uvs[i0 * 2 + 1]) * height;
        const x1 = uvs[i1 * 2] * width, y1 = (1 - uvs[i1 * 2 + 1]) * height;
        const x2 = uvs[i2 * 2] * width, y2 = (1 - uvs[i2 * 2 + 1]) * height;
        const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
        if (!area || !Number.isFinite(area)) continue;
        const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)));
        const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)));
        for (let py = minY; py <= maxY; py++) {
            const cy = py + 0.5;
            for (let px = minX; px <= maxX; px++) {
                const cx = px + 0.5;
                const b0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) / area;
                const b1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) / area;
                const b2 = 1 - b0 - b1;
                if (b0 < -1e-6 || b1 < -1e-6 || b2 < -1e-6) continue;
                shade(py * width + px, i0, i1, i2, b0, b1, b2);
            }
        }
    }
}

/** Grow covered pixels into uncovered ones (`covered` 0/1), `steps` rings out, so a UV seam does not draw a dark line. */
function dilate(values: Float32Array[], covered: Uint8Array, width: number, height: number, steps: number): void {
    const sums = new Float64Array(values.length);
    const near = (p: number, visit: (q: number) => void) => {
        const x = p % width, y = (p - x) / width;
        if (x > 0) visit(p - 1);
        if (x < width - 1) visit(p + 1);
        if (y > 0) visit(p - width);
        if (y < height - 1) visit(p + width);
    };
    // The first ring: uncovered pixels beside a covered one.
    let ring: number[] = [];
    const queued = new Uint8Array(covered.length);
    for (let p = 0; p < covered.length; p++) {
        if (!covered[p]) continue;
        near(p, q => { if (!covered[q] && !queued[q]) { queued[q] = 1; ring.push(q); } });
    }
    for (let s = 0; s < steps && ring.length; s++) {
        for (const p of ring) {
            let n = 0;
            sums.fill(0);
            near(p, q => {
                if (covered[q] !== 1) return;
                n++;
                for (let c = 0; c < values.length; c++) sums[c] += values[c][q];
            });
            if (n) for (let c = 0; c < values.length; c++) values[c][p] = sums[c] / n;
        }
        for (const p of ring) covered[p] = 1;
        const next: number[] = [];
        for (const p of ring) near(p, q => { if (!covered[q] && !queued[q]) { queued[q] = 1; next.push(q); } });
        ring = next;
    }
}

/** A separable box blur of radius `r`, twice (close to a Gaussian), in place. */
function blur(values: Float32Array, width: number, height: number, r: number): void {
    if (r < 1) return;
    const tmp = new Float32Array(values.length);
    const pass = (src: Float32Array, dst: Float32Array, horizontal: boolean) => {
        const len = horizontal ? width : height, lines = horizontal ? height : width;
        for (let l = 0; l < lines; l++) {
            const at = (i: number) => (horizontal ? l * width + i : i * width + l);
            let sum = 0;
            for (let i = -r; i <= r; i++) sum += src[at(Math.min(len - 1, Math.max(0, i)))];
            for (let i = 0; i < len; i++) {
                dst[at(i)] = sum / (2 * r + 1);
                sum += src[at(Math.min(len - 1, i + r + 1))] - src[at(Math.max(0, i - r))];
            }
        }
    };
    for (let k = 0; k < 2; k++) { pass(values, tmp, true); pass(tmp, values, false); }
}

/**
 * The region mask: red, green, blue and alpha each 1 where that region's morphs move the skin most, fading to 0
 * where they do not. Each region is scaled to its own strongest movement, so a subtle region still reaches full.
 */
export function bakeWrinkleMask(meshes: readonly WrinkleBakeMesh[], regions: WrinkleRegionMorphs, options: WrinkleBakeOptions): Uint8Array {
    const { width, height } = options;
    const soften = Math.max(2, Math.round(options.soften ?? width / 128));
    const channels = [0, 1, 2, 3].map(() => new Float32Array(width * height));
    const covered = new Uint8Array(width * height);
    for (const mesh of meshes) {
        const amounts = regionAmounts(mesh, regions);
        // The strongest movement per region: the mask is relative to it. A region gets 1 at 60% of its strongest.
        const scale = amounts.map(a => { let max = 0; for (const v of a) if (v > max) max = v; return max > 0 ? 1 / (0.6 * max) : 0; });
        rasterise(mesh, width, height, (p, i0, i1, i2, b0, b1, b2) => {
            covered[p] = 1;
            for (let r = 0; r < 4; r++) {
                if (!scale[r]) continue;
                const a = amounts[r];
                const v = Math.min(1, (a[i0] * b0 + a[i1] * b1 + a[i2] * b2) * scale[r]);
                if (v > channels[r][p]) channels[r][p] = v;
            }
        });
    }
    dilate(channels, covered, width, height, soften * 2);
    for (const c of channels) blur(c, width, height, soften);
    const out = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++)
        for (let r = 0; r < 4; r++) out[p * 4 + r] = Math.round(Math.max(0, Math.min(1, channels[r][p])) * 255);
    return out;
}

export interface WrinkleCreaseOptions extends WrinkleBakeOptions {
    /** The head's own normal map (RGBA8, same size), the creases are written over; absent: flat. */
    base?: Uint8Array;
    /** Fold lines across each region's squeezed area; default 5. */
    lines?: number;
    /** How steep a fold at full squeeze is, 0..1; default 0.6. */
    depth?: number;
}

/** Each triangle's squeeze in UV space, as a tensor per vertex (xx, xy, yy), for the deltas `d` (per vertex xyz). */
function squeezeTensors(mesh: WrinkleBakeMesh, d: Float32Array): { xx: Float32Array; xy: Float32Array; yy: Float32Array } {
    const n = mesh.positions.length / 3;
    const { positions: P, uvs: U, indices: I } = mesh;
    const xx = new Float32Array(n), xy = new Float32Array(n), yy = new Float32Array(n);
    // The rest and moved metrics of a triangle in UV (G = J^T J, J: UV -> 3D). The smaller generalised eigenvalue of
    // (moved, rest) is the squared stretch along its eigenvector; under 1 is a squeeze.
    const metric = (a: number, b: number, c: number, moved: boolean, out: number[]) => {
        const at = (v: number, k: number) => P[v * 3 + k] + (moved ? d[v * 3 + k] : 0);
        const e1x = at(b, 0) - at(a, 0), e1y = at(b, 1) - at(a, 1), e1z = at(b, 2) - at(a, 2);
        const e2x = at(c, 0) - at(a, 0), e2y = at(c, 1) - at(a, 1), e2z = at(c, 2) - at(a, 2);
        const u1 = U[b * 2] - U[a * 2], v1 = U[b * 2 + 1] - U[a * 2 + 1];
        const u2 = U[c * 2] - U[a * 2], v2 = U[c * 2 + 1] - U[a * 2 + 1];
        const det = u1 * v2 - u2 * v1;
        if (!det) return false;
        const i00 = v2 / det, i01 = -u2 / det, i10 = -v1 / det, i11 = u1 / det;
        const jux = e1x * i00 + e2x * i10, juy = e1y * i00 + e2y * i10, juz = e1z * i00 + e2z * i10;
        const jvx = e1x * i01 + e2x * i11, jvy = e1y * i01 + e2y * i11, jvz = e1z * i01 + e2z * i11;
        out[0] = jux * jux + juy * juy + juz * juz;
        out[1] = jux * jvx + juy * jvy + juz * jvz;
        out[2] = jvx * jvx + jvy * jvy + jvz * jvz;
        return true;
    };
    const g0 = [0, 0, 0], g1 = [0, 0, 0];
    const moves = (v: number) => d[v * 3] !== 0 || d[v * 3 + 1] !== 0 || d[v * 3 + 2] !== 0;
    for (let t = 0; t + 2 < I.length; t += 3) {
        const a = I[t], b = I[t + 1], c = I[t + 2];
        if (!moves(a) && !moves(b) && !moves(c)) continue;
        if (!metric(a, b, c, false, g0) || !metric(a, b, c, true, g1)) continue;
        const det0 = g0[0] * g0[2] - g0[1] * g0[1];
        if (!(det0 > 0)) continue;
        // M = G0^-1 G1: real, positive eigenvalues (both symmetric positive definite).
        const m00 = (g0[2] * g1[0] - g0[1] * g1[1]) / det0, m01 = (g0[2] * g1[1] - g0[1] * g1[2]) / det0;
        const m10 = (g0[0] * g1[1] - g0[1] * g1[0]) / det0, m11 = (g0[0] * g1[2] - g0[1] * g1[1]) / det0;
        const tr = m00 + m11, disc = Math.sqrt(Math.max(0, (m00 - m11) * (m00 - m11) / 4 + m01 * m10));
        const low = tr / 2 - disc;
        const squeeze = 1 - Math.sqrt(Math.max(0, low));
        if (!(squeeze > 1e-4)) continue;
        let ex = m01, ey = low - m00;
        if (Math.abs(ex) + Math.abs(ey) < 1e-12) { ex = low - m11; ey = m10; }
        if (Math.abs(ex) + Math.abs(ey) < 1e-12) { ex = m00 <= m11 ? 1 : 0; ey = m00 <= m11 ? 0 : 1; }
        const el = Math.hypot(ex, ey);
        ex /= el; ey /= el;
        for (const v of [a, b, c]) { xx[v] += squeeze * ex * ex; xy[v] += squeeze * ex * ey; yy[v] += squeeze * ey * ey; }
    }
    return { xx, xy, yy };
}

/** The main direction of a 2x2 symmetric tensor (its larger eigenvalue's eigenvector), unit length. */
function principal(a: number, b: number, c: number): [number, number] {
    const tr = a + c, disc = Math.sqrt(Math.max(0, (a - c) * (a - c) / 4 + b * b));
    let dx = b, dy = tr / 2 + disc - a;
    if (Math.abs(dx) + Math.abs(dy) < 1e-12) { dx = a >= c ? 1 : 0; dy = a >= c ? 0 : 1; }
    const l = Math.hypot(dx, dy);
    return [dx / l, dy / l];
}

const smoothstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * The wrinkled normal map: the base normal map with soft fold lines where each region's morphs squeeze the skin.
 * Each region folds one way, across its overall squeeze (a raised brow squeezes the forehead upward: lines along it;
 * frowning squeezes between the brows sideways: lines up and down), `lines` of them across the area it squeezes,
 * deepest where it squeezes most and fading out at its edges. Where nothing is squeezed it is the base unchanged.
 */
export function generateWrinkleCreases(meshes: readonly WrinkleBakeMesh[], regions: WrinkleRegionMorphs, options: WrinkleCreaseOptions): Uint8Array {
    const { width, height } = options;
    const lines = Math.max(1, options.lines ?? 5);
    const depth = Math.max(0, Math.min(1, options.depth ?? 0.6));
    const soften = Math.max(2, Math.round(options.soften ?? width / 128));
    // The fold's slope, summed over the regions (tangent space x, y).
    const nx = new Float32Array(width * height), ny = new Float32Array(width * height);
    const sigma = 0.14;
    for (const morphs of regions) {
        // How much this region squeezes each pixel, and its overall direction (area-summed tensor).
        const amount = new Float32Array(width * height);
        const covered = new Uint8Array(width * height);
        let sxx = 0, sxy = 0, syy = 0;
        for (const mesh of meshes) {
            const n = mesh.positions.length / 3;
            const m = mesh.morphs;
            const index = new Map(m.names.map((name, k) => [name, k]));
            const d = new Float32Array(n * 3);
            let any = false;
            for (const [name, w] of morphs) {
                const k = index.get(name);
                if (k === undefined) continue;
                for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) {
                    const v = m.vertices[e];
                    if (v >= n) continue;
                    d[v * 3] += w * m.deltas[e * 3]; d[v * 3 + 1] += w * m.deltas[e * 3 + 1]; d[v * 3 + 2] += w * m.deltas[e * 3 + 2];
                    any = true;
                }
            }
            if (!any) continue;
            const t = squeezeTensors(mesh, d);
            const per = new Float32Array(n);
            let max = 0;
            for (let v = 0; v < n; v++) { per[v] = t.xx[v] + t.yy[v]; max = Math.max(max, per[v]); sxx += t.xx[v]; sxy += t.xy[v]; syy += t.yy[v]; }
            if (!max) continue;
            // Each region to its own strongest squeeze, as the mask is.
            const k = 1 / (0.6 * max);
            rasterise(mesh, width, height, (p, i0, i1, i2, b0, b1, b2) => {
                covered[p] = 1;
                const a = (per[i0] * b0 + per[i1] * b1 + per[i2] * b2) * k;
                if (a > amount[p]) amount[p] = Math.min(1, a);
            });
        }
        if (!(sxx + syy > 0)) continue;
        dilate([amount], covered, width, height, soften * 2);
        blur(amount, width, height, soften);
        const [dx, dy] = principal(sxx, sxy, syy);
        // Its lines across the extent of what it squeezes, along the direction.
        let lo = Infinity, hi = -Infinity;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            if (amount[y * width + x] < 0.25) continue;
            const s = ((x + 0.5) / width) * dx + (1 - (y + 0.5) / height) * dy;
            if (s < lo) lo = s;
            if (s > hi) hi = s;
        }
        if (!(hi > lo)) continue;
        const frequency = lines / (hi - lo);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const p = y * width + x;
            const fade = smoothstep(0.1, 0.7, amount[p]);
            if (!fade) continue;
            const s = (((x + 0.5) / width) * dx + (1 - (y + 0.5) / height) * dy - lo) * frequency;
            const f = s - Math.floor(s) - 0.5;
            // A valley each period (a Gaussian profile); its slope, scaled to about 1 at its steepest.
            const slope = (f / sigma) * Math.exp(-(f * f) / (2 * sigma * sigma)) * 1.65;
            const tilt = depth * fade * slope;
            nx[p] -= tilt * dx; ny[p] -= tilt * dy;
        }
    }

    const out = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++) {
        // Nothing folded here: the base as it is.
        if (!nx[p] && !ny[p]) {
            if (options.base) out.set(options.base.subarray(p * 4, p * 4 + 4), p * 4);
            else { out[p * 4] = 128; out[p * 4 + 1] = 128; out[p * 4 + 2] = 255; out[p * 4 + 3] = 255; }
            continue;
        }
        // Over the base: its normal's slopes plus the fold's (a detail blend), renormalised.
        let bx = 0, by = 0, bz = 1;
        if (options.base) {
            bx = options.base[p * 4] / 127.5 - 1; by = options.base[p * 4 + 1] / 127.5 - 1; bz = Math.max(1e-3, options.base[p * 4 + 2] / 127.5 - 1);
        }
        const rx = bx / bz + nx[p], ry = by / bz + ny[p];
        const l = Math.hypot(rx, ry, 1);
        out[p * 4] = Math.round((rx / l * 0.5 + 0.5) * 255);
        out[p * 4 + 1] = Math.round((ry / l * 0.5 + 0.5) * 255);
        out[p * 4 + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
        out[p * 4 + 3] = 255;
    }
    return out;
}

/** A flat tangent-space normal map (RGBA8): what a head without one wears, so wrinkles have a map to go over. */
export function flatNormalPixels(width: number, height: number): Uint8Array {
    const out = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++) { out[p * 4] = 128; out[p * 4 + 1] = 128; out[p * 4 + 2] = 255; out[p * 4 + 3] = 255; }
    return out;
}
