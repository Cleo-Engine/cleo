import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The selection outline in two halves (render/postEffects.ts outlinePass): outlineDistance.wgsl finds each mask
 * row's nearest texel of each kind, and outlinePost.wgsl reads those down a column, where it used to read every mask
 * texel of a disc round every pixel (317 of them at R = 10, the whole screen over while a part was hovered).
 *
 * The shaders are checked as source; the arithmetic they share is checked here on the CPU, both ways round, on
 * random masks: the two halves must find what the one pass found, edges and ties included.
 */

const SHADERS = join(__dirname, '../src/graphics/shaders/wgsl');
const read = (name: string) => readFileSync(join(SHADERS, name), 'utf8').replace(/\r\n/g, '\n');
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const radiusOf = (source: string) => Number(/const R: i32 = (\d+);/.exec(source)?.[1]);

describe('outline shaders', () => {
    const post = code(read('outlinePost.wgsl'));
    const rows = code(read('outlineDistance.wgsl'));

    it('search the same radius', () => {
        expect(radiusOf(post)).toBe(10);
        expect(radiusOf(rows)).toBe(radiusOf(post));
    });

    it('walk a row, then a column, never the disc', () => {
        expect(rows.match(/for \(var x = -R; x <= R; x\+\+\)/g)).toHaveLength(1);
        expect(rows).not.toMatch(/for \(var y/);
        expect(post.match(/for \(var y = -R; y <= R; y\+\+\)/g)).toHaveLength(1);
        expect(post).not.toMatch(/for \(var x/);
    });

    it('read the rows at the binding after the local exposure', () => {
        expect(post).toMatch(/@binding\(8\) var u_rowDistance_texture/);
        const effects = readFileSync(join(__dirname, '../src/graphics/render/postEffects.ts'), 'utf8');
        expect(effects).toContain('this.localExposure.texture, rows.colors[0],');
    });
});

// ---- The arithmetic, as the shaders do it ---------------------------------------------------------------------

const R = 10;
const NONE = 1024;
type Mask = { w: number; h: number; r: Float32Array; g: Float32Array };
/** A mask texel through the clamping sampler both halves read it with. */
const at = (m: Mask, x: number, y: number) => {
    const i = Math.min(m.h - 1, Math.max(0, y)) * m.w + Math.min(m.w - 1, Math.max(0, x));
    return { r: m.r[i], g: m.g[i] };
};

/** The one pass this replaced: every texel of the disc. */
function disc(m: Mask, px: number, py: number) {
    let best = 1e9, bestValue = 0, bestHover = 1e9;
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
        const d2 = x * x + y * y;
        if (d2 > R * R || d2 === 0) continue;
        const t = at(m, px + x, py + y);
        if (t.r > 0.5 && (d2 < best || (d2 === best && t.r > bestValue))) { best = d2; bestValue = t.r; }
        if (t.g > 0.5 && d2 < bestHover) bestHover = d2;
    }
    return { best, primary: bestValue > 0.8, bestHover };
}

/** outlineDistance.wgsl: the nearest of each kind along a row. */
function rowsOf(m: Mask): Float32Array[] {
    const out = [new Float32Array(m.w * m.h), new Float32Array(m.w * m.h), new Float32Array(m.w * m.h)];
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
        let primary = NONE, other = NONE, hover = NONE;
        for (let dx = -R; dx <= R; dx++) {
            const t = at(m, x + dx, y), d = Math.abs(dx);
            if (t.r > 0.8) primary = Math.min(primary, d); else if (t.r > 0.5) other = Math.min(other, d);
            if (t.g > 0.5) hover = Math.min(hover, d);
        }
        out[0][y * m.w + x] = primary; out[1][y * m.w + x] = other; out[2][y * m.w + x] = hover;
    }
    return out;
}

/** outlinePost.wgsl: those rows down the column. */
function column(m: Mask, rows: Float32Array[], px: number, py: number) {
    const best = [1e9, 1e9, 1e9];
    for (let dy = -R; dy <= R; dy++) {
        const i = Math.min(m.h - 1, Math.max(0, py + dy)) * m.w + px;
        for (let k = 0; k < 3; k++) {
            const d2 = rows[k][i] * rows[k][i] + dy * dy;
            if (d2 <= R * R) best[k] = Math.min(best[k], d2);
        }
    }
    return { best: Math.min(best[0], best[1]), primary: best[0] <= best[1], bestHover: best[2] };
}

/** Deterministic noise, so a failure reproduces. */
function rng(seed: number) {
    return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}

describe('outline search, in two halves', () => {
    it('finds what the disc found, wherever its result is drawn', () => {
        for (let seed = 1; seed <= 6; seed++) {
            const random = rng(seed);
            const w = 37, h = 29;
            const m: Mask = { w, h, r: new Float32Array(w * h), g: new Float32Array(w * h) };
            // Blobs of the primary (1.0), another selected node (0.6) and a hovered part, the mask's max blend where
            // they overlap; some run off the edges, where the clamping sampler repeats the edge texel.
            for (let b = 0; b < 5; b++) {
                const cx = random() * w, cy = random() * h, rad = 1 + random() * 4;
                const value = random() < 0.5 ? 1 : 0.6, hover = random() < 0.3;
                for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                    if ((x - cx) ** 2 + (y - cy) ** 2 > rad * rad) continue;
                    const i = y * w + x;
                    if (hover) m.g[i] = 1; else m.r[i] = Math.max(m.r[i], value);
                }
            }
            const rows = rowsOf(m);
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                const t = at(m, x, y), one = disc(m, x, y), two = column(m, rows, x, y);
                // The border reads the nearest selection only outside the selection, and the hover's edge only off
                // the hovered part (outlinePost.wgsl): the disc never counted the pixel itself, and there it is moot.
                if (!(t.r > 0.5)) {
                    expect(two.best, `seed ${seed} at ${x},${y}`).toBe(one.best);
                    if (one.best < 1e9) expect(two.primary, `seed ${seed} at ${x},${y}`).toBe(one.primary);
                }
                if (!(t.g > 0.5)) expect(two.bestHover, `seed ${seed} at ${x},${y}`).toBe(one.bestHover);
            }
        }
    });
});
