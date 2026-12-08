// A receiver's AMBIENT OCCLUSION baked into its lightmap uv set: for every texel, how much of the hemisphere over
// the surface is open within `distance`, by tracing cosine-weighted rays against the scene's static triangles
// (bake/bakeBvh.ts). Independent of every light, so it stays right as the sun moves and the GI relights.
//
// What the renderer does with it: the G-buffer multiplies it into the surface's ambient occlusion
// (pbrGBuffer.wgsl), which darkens everything indirect -- ambient, sky, GI Volume probes, light probes, the
// screen-space bounce -- and leaves direct light and emission alone.
//
// Pure and deterministic (the same scene bakes the same bytes), for workers and tests.

import { BakeTracer, type RayOwner } from './bakeBvh';
import type { UvRaster } from './uvRaster';

export interface OcclusionSettings {
    /** Rays per texel. */
    samples: number;
    /** How far, in world units, an occluder still darkens: beyond it a surface is open. */
    distance: number;
}

/** A receiver's baked map: one byte a texel, 255 fully open. */
export interface OcclusionMap {
    width: number;
    height: number;
    data: Uint8Array;
}

/** Texels a covered texel's value is pushed into the uncovered ones around it, so filtering at a chart's edge
 *  never pulls in the empty space between charts. */
const GUTTER = 3;
/**
 * A texel whose rays hit back faces more often than this is inside something solid. Half: from behind a
 * single-sided wall, however close, a texel sees its back over at most half its hemisphere, while a texel inside
 * a closed mesh sees nothing else.
 */
const INSIDE_SHARE = 0.5;

/**
 * Bake one receiver: `raster` is its surface (bake/uvRaster.ts), `owner` its LOD group and level for the
 * tracer's rule. `seed` decorrelates the sample patterns of different receivers.
 */
export function bakeOcclusion(tracer: BakeTracer, raster: UvRaster, owner: RayOwner, settings: OcclusionSettings, seed = 0): OcclusionMap {
    const { width, height, covered, position, normal } = raster;
    const texels = width * height;
    const ao = new Float32Array(texels);
    // 0 uncovered, 1 baked, 2 inside geometry (filled from its neighbours).
    const state = new Uint8Array(texels);
    const samples = Math.max(1, Math.round(settings.samples));
    const distance = Math.max(1e-4, settings.distance);
    // Stratified on a grid, rotated per texel (Cranley-Patterson): no banding, and no two texels alike.
    const grid = Math.max(1, Math.round(Math.sqrt(samples)));
    const strata = grid * grid;
    // Off the surface by a little more than its texel's own size, so the neighbouring triangles of a curved or
    // faceted surface do not shadow it, and never less than a millimetre or two.
    const bias = Math.max(0.002, Math.min(distance * 0.05, raster.texelWorldSize * 0.5 + 0.001));

    for (let texel = 0; texel < texels; texel++) {
        if (!covered[texel]) continue;
        const o = texel * 3;
        const nx = normal[o], ny = normal[o + 1], nz = normal[o + 2];
        // An orthonormal frame round the normal (Frisvad / Duff et al.).
        const sign = nz >= 0 ? 1 : -1;
        const a = -1 / (sign + nz), b = nx * ny * a;
        const tx = 1 + sign * nx * nx * a, ty = sign * b, tz = -sign * nx;
        const bx = b, by = sign + ny * ny * a, bz = -ny;
        const ox = position[o] + nx * bias, oy = position[o + 1] + ny * bias, oz = position[o + 2] + nz * bias;

        const r1 = hash01(texel, seed, 0x9e3779b9), r2 = hash01(texel, seed, 0x85ebca6b);
        let blocked = 0, backs = 0;
        for (let s = 0; s < strata; s++) {
            let u = ((s % grid) + 0.5) / grid + r1, v = (Math.floor(s / grid) + 0.5) / grid + r2;
            u -= Math.floor(u); v -= Math.floor(v);
            // Cosine-weighted hemisphere.
            const r = Math.sqrt(u), phi = 2 * Math.PI * v;
            const lx = r * Math.cos(phi), ly = r * Math.sin(phi), lz = Math.sqrt(Math.max(0, 1 - u));
            const dx = tx * lx + bx * ly + nx * lz, dy = ty * lx + by * ly + ny * lz, dz = tz * lx + bz * ly + nz * lz;
            const t = tracer.nearest(ox, oy, oz, dx, dy, dz, distance, owner);
            if (t === Infinity) continue;
            if (tracer.back) backs++;
            const f = 1 - t / distance;
            blocked += f * f;
        }
        if (backs > strata * INSIDE_SHARE) { state[texel] = 2; continue; }
        ao[texel] = 1 - blocked / strata;
        state[texel] = 1;
    }

    fillInside(ao, 1, state, width, height, 1);
    const smoothed = smoothTexels(ao, 1, state, normal, width, height);
    const filled = dilateTexels(smoothed, 1, state, width, height, GUTTER);
    const data = new Uint8Array(texels);
    for (let k = 0; k < texels; k++)
        data[k] = filled[k] ? Math.round(Math.min(1, Math.max(0, smoothed[k])) * 255) : 255;
    return { width, height, data };
}

/**
 * Texels inside geometry (`state` 2) take the mean of their baked neighbours (`state` 1), growing in until none
 * is left; `channels` values a texel. Shared by the occlusion and the lighting maps (bake/lightmapGather.ts).
 * A receiver wholly inside something has nothing to grow from: its texels take `open`.
 */
export function fillInside(values: Float32Array, channels: number, state: Uint8Array, width: number, height: number, open: number): void {
    for (let pass = 0; pass < 64; pass++) {
        let left = 0;
        const fills: { k: number; v: number[] }[] = [];
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
                const k = y * width + x;
                if (state[k] !== 2) continue;
                const sum = new Array<number>(channels).fill(0);
                let n = 0;
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++) {
                        const xx = x + dx, yy = y + dy;
                        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
                        const j = yy * width + xx;
                        if (state[j] !== 1) continue;
                        for (let c = 0; c < channels; c++) sum[c] += values[j * channels + c];
                        n++;
                    }
                if (n) fills.push({ k, v: sum.map(v => v / n) }); else left++;
            }
        for (const { k, v } of fills) { for (let c = 0; c < channels; c++) values[k * channels + c] = v[c]; state[k] = 1; }
        if (!fills.length || !left) {
            if (left) for (let k = 0; k < state.length; k++) if (state[k] === 2) {
                for (let c = 0; c < channels; c++) values[k * channels + c] = open;
                state[k] = 1;
            }
            return;
        }
    }
}

/** A 3x3 blur over baked texels facing the same way: noise down, chart edges and creases kept. */
export function smoothTexels(values: Float32Array, channels: number, state: Uint8Array, normal: Float32Array,
                             width: number, height: number): Float32Array {
    const out = new Float32Array(values);
    const sum = new Float64Array(channels);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const k = y * width + x;
            if (state[k] !== 1) continue;
            sum.fill(0);
            let weight = 0;
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx, yy = y + dy;
                    if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
                    const j = yy * width + xx;
                    if (state[j] !== 1) continue;
                    const facing = normal[k * 3] * normal[j * 3] + normal[k * 3 + 1] * normal[j * 3 + 1] + normal[k * 3 + 2] * normal[j * 3 + 2];
                    if (facing < 0.9) continue;
                    const w = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
                    for (let c = 0; c < channels; c++) sum[c] += values[j * channels + c] * w;
                    weight += w;
                }
            if (weight) for (let c = 0; c < channels; c++) out[k * channels + c] = sum[c] / weight;
        }
    return out;
}

/**
 * Push the baked texels (`state` 1) `rings` texels out into the empty ones, in place, so filtering at a chart's
 * edge never pulls in the empty space between charts. Returns which texels hold a value.
 */
export function dilateTexels(values: Float32Array, channels: number, state: Uint8Array, width: number, height: number,
                             rings: number): Uint8Array {
    const texels = width * height;
    const filled = new Uint8Array(texels);
    for (let k = 0; k < texels; k++) filled[k] = state[k] === 1 ? 1 : 0;
    for (let ring = 0; ring < rings; ring++) {
        const add: { k: number; v: number[] }[] = [];
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
                const k = y * width + x;
                if (filled[k]) continue;
                const sum = new Array<number>(channels).fill(0);
                let n = 0;
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++) {
                        const xx = x + dx, yy = y + dy;
                        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
                        const j = yy * width + xx;
                        if (!filled[j]) continue;
                        for (let c = 0; c < channels; c++) sum[c] += values[j * channels + c];
                        n++;
                    }
                if (n) add.push({ k, v: sum.map(v => v / n) });
            }
        for (const { k, v } of add) { for (let c = 0; c < channels; c++) values[k * channels + c] = v[c]; filled[k] = 1; }
    }
    return filled;
}

/** A hash of (texel, seed, salt) to [0, 1). */
export function hash01(texel: number, seed: number, salt: number): number {
    let h = Math.imul(texel ^ salt, 0x27d4eb2d) ^ Math.imul(seed + 0x165667b1, 0x9e3779b1);
    h ^= h >>> 15; h = Math.imul(h, 0x85ebca77);
    h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae3d);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

/**
 * A receiver's map size for `density` texels a world unit: its world surface area over the share of [0, 1]^2
 * its lightmap charts cover (`uvArea`) is the world area one side of the map spans. Square, a multiple of 4,
 * clamped to [8, 512].
 */
export function receiverResolution(worldArea: number, uvArea: number, density: number): number {
    const span = Math.sqrt(Math.max(0, worldArea) / Math.max(0.05, Math.min(1, uvArea)));
    const side = Math.ceil(span * Math.max(0.1, density));
    return Math.min(512, Math.max(8, Math.ceil(side / 4) * 4));
}

/** The world area of a mesh (positions in world space) and the area its lightmap uvs cover. */
export function surfaceAreas(positions: Float32Array, lightmapUVs: Float32Array, indices: Uint32Array): { world: number; uv: number } {
    let world = 0, uv = 0;
    for (let t = 0; t + 2 < indices.length; t += 3) {
        const a = indices[t], b = indices[t + 1], c = indices[t + 2];
        const e1x = positions[b * 3] - positions[a * 3], e1y = positions[b * 3 + 1] - positions[a * 3 + 1], e1z = positions[b * 3 + 2] - positions[a * 3 + 2];
        const e2x = positions[c * 3] - positions[a * 3], e2y = positions[c * 3 + 1] - positions[a * 3 + 1], e2z = positions[c * 3 + 2] - positions[a * 3 + 2];
        world += 0.5 * Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
        const ux = lightmapUVs[b * 2] - lightmapUVs[a * 2], uy = lightmapUVs[b * 2 + 1] - lightmapUVs[a * 2 + 1];
        const vx = lightmapUVs[c * 2] - lightmapUVs[a * 2], vy = lightmapUVs[c * 2 + 1] - lightmapUVs[a * 2 + 1];
        uv += 0.5 * Math.abs(ux * vy - uy * vx);
    }
    return { world, uv };
}
