// A receiver's INDIRECT LIGHT, baked into its lightmap uv set (light bakes phase 2). The CPU half: for every texel
// of the receiver's lighting map, cosine-weighted rays into the scene's static triangles (bake/bakeBvh.ts), and
// what each one met -- where, facing what, of what colour, glowing how much -- written as the GI Volumes' own hit
// cache (chunks/giCommon.wgsl) plus the hit's position. The GPU half (render/gi/lightmapGather.ts) lights those
// hits exactly as the volume's probes light theirs (chunks/giHitLight.wgsl) and averages each texel's rays: with
// cosine-weighted rays the mean radiance IS the irradiance over pi.
//
// Then {@link finishLightmap}: texels inside geometry filled from their neighbours, a wide blur along the surface,
// gutters. The blur is what makes a few dozen rays a texel enough: in a room lit by lamps nearly all the bounce
// comes off the small patches of wall right beside them, which a texel's rays seldom strike (measured in the
// Dungeon: 1% of the rays carried 99% of the light), so each texel alone is speckled -- and indirect light changes
// slowly, so averaging it over neighbours that lie on the same surface (by position and normal, which also keeps
// it from crossing between charts) costs nothing a probe grid ever had.
//
// Pure and deterministic, for workers and tests.

import { BakeTracer, type BakeBvhData, type RayOwner } from './bakeBvh';
import type { UvRaster } from './uvRaster';
import { hash01, fillInside, dilateTexels } from './occlusionBake';
import { encodeRGBE } from '../shProject';
import { octEncode } from '../../core/math';

/** Floats a palette material takes: albedo x (1 - metallic) rgb, then emissive rgb (absolute, linear). */
export const PALETTE_STRIDE = 6;

/** What a ray met (the `w` of {@link LightmapHits.position}). */
export const HIT_MISS = 0;
export const HIT_BACK = 1;
export const HIT_FRONT = 2;

/** Texels a lighting map's values are pushed out into the empty ones round its charts. */
const LIGHTING_GUTTER = 2;
/** The blur's reach, in texels each way, and its spatial falloff (texels). */
const BLUR_RADIUS = 3;
const BLUR_SIGMA = 2;
/** Neighbours further off the texel's surface than this many texel sizes, or turned further, weigh nothing. */
const BLUR_POSITION_SIGMA = 1.5;
const BLUR_NORMAL_POWER = 8;
/** As bake/occlusionBake.ts: a texel whose rays mostly hit back faces is inside something solid. */
const INSIDE_SHARE = 0.5;

export interface GatherSettings {
    /** Rays a texel casts; rounded to a square (stratified on a grid). */
    rays: number;
    /** How far a ray looks: the volume's max ray distance. A ray that meets nothing sees the sky. */
    distance: number;
    /** False: the hits glow nothing (photons from the glowing surfaces carry their light instead). */
    emissive?: boolean;
}

/** The rays one receiver's lighting map cast, for the GPU to light. */
export interface LightmapHits {
    width: number;
    height: number;
    /** Rays per texel (a square). */
    rays: number;
    /** The covered texels (indices into width x height), in order: ray block k belongs to texels[k]. */
    texels: Uint32Array;
    /** Unit world normal of each listed texel (3 a texel), for the blur. */
    normals: Float32Array;
    /** World position of each listed texel (3 a texel), for the blur. */
    positions: Float32Array;
    /** World size of a texel on this receiver. */
    texelWorldSize: number;
    /** 1 where a listed texel is inside geometry (filled from its neighbours later). */
    inside: Uint8Array;
    /** Per ray: the hit's world position (a miss: the ray's direction), w = HIT_MISS / HIT_BACK / HIT_FRONT. */
    position: Float32Array;
    /** Per ray, chunks/giCommon.wgsl hit A: rgb = sqrt(albedo x (1 - metallic)), a = 255 front / 128 back / 0 miss. */
    a: Uint8Array;
    /** Per ray: rg = the hit's oct normal x 0.5 + 0.5, ba = the ray direction's, as bytes. */
    b: Uint8Array;
    /** Per ray: the hit's emissive, RGBE (chunks/giCommon.wgsl hit C). */
    c: Uint8Array;
}

/** `rays` as the square the strata make. */
export function gatherRays(rays: number): number {
    const grid = Math.max(1, Math.round(Math.sqrt(Math.max(1, rays))));
    return grid * grid;
}

/**
 * Cast one receiver's rays: `raster` is its surface at its lighting map's size (bake/uvRaster.ts), `owner` its LOD
 * group and level for the tracer's rule, `palette` the bake's materials ({@link PALETTE_STRIDE} floats each, indexed
 * by the BVH's `materials`). `seed` decorrelates the patterns of different receivers.
 */
export function gatherLightmapHits(tracer: BakeTracer, bvh: BakeBvhData, raster: UvRaster, owner: RayOwner,
                                   palette: Float32Array, settings: GatherSettings, seed = 0): LightmapHits {
    const { width, height, covered, position, normal } = raster;
    let count = 0;
    for (let k = 0; k < covered.length; k++) if (covered[k]) count++;
    const grid = Math.max(1, Math.round(Math.sqrt(Math.max(1, settings.rays))));
    const rays = grid * grid;
    const distance = Math.max(1e-3, settings.distance);
    const texels = new Uint32Array(count), normals = new Float32Array(count * 3), inside = new Uint8Array(count);
    const positions = new Float32Array(count * 3);
    const P = new Float32Array(count * rays * 4);
    const A = new Uint8Array(count * rays * 4), B = new Uint8Array(count * rays * 4), C = new Uint8Array(count * rays * 4);
    // Off the surface by half a texel at most, and never more than 5 cm: a lighting texel is large, and pushing
    // rays far out would step them past the wall a corner texel sits against.
    const bias = Math.max(0.002, Math.min(0.05, raster.texelWorldSize * 0.5 + 0.001));
    const { tris, materials } = bvh;
    const materialCount = Math.floor(palette.length / PALETTE_STRIDE);

    let listed = 0;
    for (let texel = 0; texel < covered.length; texel++) {
        if (!covered[texel]) continue;
        const k = listed++;
        texels[k] = texel;
        const o = texel * 3;
        const nx = normal[o], ny = normal[o + 1], nz = normal[o + 2];
        normals[k * 3] = nx; normals[k * 3 + 1] = ny; normals[k * 3 + 2] = nz;
        positions[k * 3] = position[o]; positions[k * 3 + 1] = position[o + 1]; positions[k * 3 + 2] = position[o + 2];
        const sign = nz >= 0 ? 1 : -1;
        const a = -1 / (sign + nz), b = nx * ny * a;
        const tx = 1 + sign * nx * nx * a, ty = sign * b, tz = -sign * nx;
        const bx = b, by = sign + ny * ny * a, bz = -ny;
        const ox = position[o] + nx * bias, oy = position[o + 1] + ny * bias, oz = position[o + 2] + nz * bias;
        const r1 = hash01(texel, seed, 0x2545f491), r2 = hash01(texel, seed, 0x9e3779b9);
        let backs = 0;
        for (let s = 0; s < rays; s++) {
            let u = ((s % grid) + 0.5) / grid + r1, v = (Math.floor(s / grid) + 0.5) / grid + r2;
            u -= Math.floor(u); v -= Math.floor(v);
            const r = Math.sqrt(u), phi = 2 * Math.PI * v;
            const lx = r * Math.cos(phi), ly = r * Math.sin(phi), lz = Math.sqrt(Math.max(0, 1 - u));
            const dx = tx * lx + bx * ly + nx * lz, dy = ty * lx + by * ly + ny * lz, dz = tz * lx + bz * ly + nz * lz;
            const t = tracer.nearest(ox, oy, oz, dx, dy, dz, distance, owner);
            const w = (k * rays + s) * 4;
            const dirOct = octEncode([dx, dy, dz]);
            B[w + 2] = Math.round((dirOct[0] * 0.5 + 0.5) * 255);
            B[w + 3] = Math.round((dirOct[1] * 0.5 + 0.5) * 255);
            if (t === Infinity) {
                P[w] = dx; P[w + 1] = dy; P[w + 2] = dz; P[w + 3] = HIT_MISS;
                B[w] = 128; B[w + 1] = 128;
                continue;
            }
            P[w] = ox + dx * t; P[w + 1] = oy + dy * t; P[w + 2] = oz + dz * t;
            if (tracer.back) {
                backs++;
                P[w + 3] = HIT_BACK;
                A[w + 3] = 128;
                B[w] = 128; B[w + 1] = 128;
                continue;
            }
            P[w + 3] = HIT_FRONT;
            // The face's own normal, which faces the ray on a front hit (det > 0 in the tracer).
            const tri = tracer.tri, q = tri * 9;
            const e1x = tris[q + 3], e1y = tris[q + 4], e1z = tris[q + 5];
            const e2x = tris[q + 6], e2y = tris[q + 7], e2z = tris[q + 8];
            let hx = e1y * e2z - e1z * e2y, hy = e1z * e2x - e1x * e2z, hz = e1x * e2y - e1y * e2x;
            const len = Math.hypot(hx, hy, hz) || 1;
            hx /= len; hy /= len; hz /= len;
            const nOct = octEncode([hx, hy, hz]);
            B[w] = Math.round((nOct[0] * 0.5 + 0.5) * 255);
            B[w + 1] = Math.round((nOct[1] * 0.5 + 0.5) * 255);
            const m = materials.length ? materials[tri] : 0;
            if (m < materialCount) {
                const p = m * PALETTE_STRIDE;
                A[w] = Math.round(Math.sqrt(Math.max(0, Math.min(1, palette[p]))) * 255);
                A[w + 1] = Math.round(Math.sqrt(Math.max(0, Math.min(1, palette[p + 1]))) * 255);
                A[w + 2] = Math.round(Math.sqrt(Math.max(0, Math.min(1, palette[p + 2]))) * 255);
                if (settings.emissive !== false) {
                    const e = encodeRGBE(palette[p + 3], palette[p + 4], palette[p + 5]);
                    C[w] = e[0]; C[w + 1] = e[1]; C[w + 2] = e[2]; C[w + 3] = e[3];
                }
            }
            A[w + 3] = 255;
        }
        inside[k] = backs > rays * INSIDE_SHARE ? 1 : 0;
    }
    return { width, height, rays, texels, normals, positions, texelWorldSize: raster.texelWorldSize, inside, position: P, a: A, b: B, c: C };
}

/**
 * A receiver's lighting map from its gathered texels: `irradiance` holds E/pi (rgb, absolute) for each texel
 * `hits.texels` lists. Texels inside geometry take their neighbours' light, the rest are blurred along the surface
 * (see the file comment), and the charts' edges are pushed {@link LIGHTING_GUTTER} texels out. Returns rgb a texel
 * over the whole width x height (0 where nothing reaches).
 */
export function finishLightmap(hits: Pick<LightmapHits, 'width' | 'height' | 'texels' | 'normals' | 'positions' | 'texelWorldSize' | 'inside'>,
                               irradiance: Float32Array): Float32Array {
    const { width, height, texels } = hits;
    const n = width * height;
    const values = new Float32Array(n * 3);
    const state = new Uint8Array(n);
    const normal = new Float32Array(n * 3);
    const position = new Float32Array(n * 3);
    for (let k = 0; k < texels.length; k++) {
        const t = texels[k];
        state[t] = hits.inside[k] ? 2 : 1;
        for (let c = 0; c < 3; c++) {
            normal[t * 3 + c] = hits.normals[k * 3 + c];
            position[t * 3 + c] = hits.positions[k * 3 + c];
        }
        if (!hits.inside[k]) for (let c = 0; c < 3; c++) values[t * 3 + c] = Math.max(0, irradiance[k * 3 + c] || 0);
    }
    fillInside(values, 3, state, width, height, 0);
    const smoothed = surfaceBlur(values, state, normal, position, Math.max(1e-4, hits.texelWorldSize), width, height);
    const filled = dilateTexels(smoothed, 3, state, width, height, LIGHTING_GUTTER);
    for (let t = 0; t < n; t++) if (!filled[t]) { smoothed[t * 3] = 0; smoothed[t * 3 + 1] = 0; smoothed[t * 3 + 2] = 0; }
    return smoothed;
}

/**
 * A wide blur of the baked texels (`state` 1) over the neighbours that lie on the same surface: weighted by their
 * distance in the map, by how far apart they are in the world (in texel sizes) and by how their normals agree.
 * Two charts packed side by side are far apart in the world, so neither takes the other's light.
 */
function surfaceBlur(values: Float32Array, state: Uint8Array, normal: Float32Array, position: Float32Array,
                     texelSize: number, width: number, height: number): Float32Array {
    const out = new Float32Array(values);
    const spatial = new Float64Array((2 * BLUR_RADIUS + 1) ** 2);
    for (let dy = -BLUR_RADIUS; dy <= BLUR_RADIUS; dy++)
        for (let dx = -BLUR_RADIUS; dx <= BLUR_RADIUS; dx++)
            spatial[(dy + BLUR_RADIUS) * (2 * BLUR_RADIUS + 1) + dx + BLUR_RADIUS] = Math.exp(-(dx * dx + dy * dy) / (2 * BLUR_SIGMA * BLUR_SIGMA));
    const reach = BLUR_POSITION_SIGMA * texelSize;
    const inv2 = 1 / (2 * reach * reach);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const k = y * width + x;
            if (state[k] !== 1) continue;
            let r = 0, g = 0, b = 0, weight = 0;
            const nx = normal[k * 3], ny = normal[k * 3 + 1], nz = normal[k * 3 + 2];
            const px = position[k * 3], py = position[k * 3 + 1], pz = position[k * 3 + 2];
            for (let dy = -BLUR_RADIUS; dy <= BLUR_RADIUS; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= height) continue;
                for (let dx = -BLUR_RADIUS; dx <= BLUR_RADIUS; dx++) {
                    const xx = x + dx;
                    if (xx < 0 || xx >= width) continue;
                    const j = yy * width + xx;
                    if (state[j] !== 1) continue;
                    const facing = nx * normal[j * 3] + ny * normal[j * 3 + 1] + nz * normal[j * 3 + 2];
                    if (facing <= 0) continue;
                    // Off the plane of this texel's surface, and along it, against where the map says it is.
                    const ex = position[j * 3] - px, ey = position[j * 3 + 1] - py, ez = position[j * 3 + 2] - pz;
                    const off = ex * nx + ey * ny + ez * nz;
                    const along = Math.max(0, ex * ex + ey * ey + ez * ez - off * off) - (dx * dx + dy * dy) * texelSize * texelSize;
                    const w = spatial[(dy + BLUR_RADIUS) * (2 * BLUR_RADIUS + 1) + dx + BLUR_RADIUS]
                        * Math.pow(facing, BLUR_NORMAL_POWER) * Math.exp(-(off * off + Math.max(0, along)) * inv2);
                    r += values[j * 3] * w; g += values[j * 3 + 1] * w; b += values[j * 3 + 2] * w;
                    weight += w;
                }
            }
            if (weight > 0) { out[k * 3] = r / weight; out[k * 3 + 1] = g / weight; out[k * 3 + 2] = b / weight; }
        }
    return out;
}
