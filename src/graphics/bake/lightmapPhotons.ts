// The light that reaches a lighting bake's texels straight from the lamps' bounce and from glowing surfaces
// (bake/lightmapGather.ts), as photons.
//
// Why: both come from small, very bright places. A fire's embers shine hundreds of times brighter than a lamp-lit
// wall, from a few triangles, and the bounce of a lamp comes mostly off the patch of wall right beside it (its light
// falls off with the square of the distance). A texel's gather rays seldom strike either -- measured in the Dungeon,
// 1% of the rays carried 99% of the light -- so a gathered map is speckled however it is blurred. Photons start AT
// those places instead:
//   - from a lamp (tracePhotons): it strikes a surface, the GPU lights that point with the lamp exactly as the probes
//     and the frame do (lightmapRadiance.wgsl, kind 3), and it bounces once and leaves that light where it lands;
//   - from a glowing triangle (traceEmitterPhotons): its light is known here, and it leaves it where it first lands.
// A texel's share is then what landed round it (photonIrradiance). The gather rays carry everything else: the sun,
// the sky, the area lights and the probes' further bounces.
//
// Pure and deterministic, for workers and tests.

import { BakeTracer, type RayOwner } from './bakeBvh';
import { hash01 } from './occlusionBake';
import { PALETTE_STRIDE } from './lightmapGather';
import { octEncode } from '../../core/math';

/** What a photon's first hit is to the GPU gather (the `w` of a hit position): lit by one lamp alone. */
export const HIT_PHOTON = 3;

/** A lamp photons are shot from (a point or spot light the bake takes). */
export interface PhotonLight {
    /** Its index in the bake light grid (what the shaders' `cleoLight` reads). */
    index: number;
    position: [number, number, number];
    /** Unit direction a spot points; ignored for a point light. */
    direction: [number, number, number];
    /** Cosine of the half-angle photons are shot within: -1 for a point light (the whole sphere). */
    cone: number;
    /** How far its light reaches. */
    range: number;
}

/** One lamp's photons: their first hits for the GPU to light, and where each bounces to. */
export interface PhotonBatch {
    count: number;
    /** First hits as GPU gather records (bake/lightmapGather.ts LightmapHits layout, w = HIT_PHOTON). */
    position: Float32Array;
    a: Uint8Array;
    b: Uint8Array;
    /** rg: the lamp's grid index, low and high byte. */
    c: Uint8Array;
    /** The surface each photon stands for at its first hit (m^2): its solid angle x distance^2 / cos. */
    area: Float32Array;
    /** Where it lands after its bounce: position xyz, normal xyz (facing the photon). */
    landing: Float32Array;
}

/** Off a surface before a bounce, and never more than a texel would allow. */
const BOUNCE_BIAS = 0.01;
/** A grazing first hit stands for a long thin patch; past this the patch is capped (its light is noise). */
const MIN_COS = 0.1;

/**
 * Shoot `count` photons from `light` into the scene `tracer` holds (`palette` its materials), each bounced once
 * off its first (front) hit to a landing on a front face within `distance`. Photons that miss, strike a back face
 * or bounce off into nothing are dropped: what they would have lit is darkness.
 */
export function tracePhotons(tracer: BakeTracer, light: PhotonLight, count: number, palette: Float32Array,
                             distance: number, seed = 0): PhotonBatch {
    const owner: RayOwner = { group: -1, level: 0 };
    const sphere = !(light.cone > -1 + 1e-6);
    const cosMax = sphere ? -1 : Math.max(-1, Math.min(1, light.cone));
    const grid = Math.max(1, Math.round(Math.sqrt(count)));
    const solidAngle = 2 * Math.PI * (1 - cosMax);
    const dOmega = solidAngle / (grid * grid);
    const [ax, ay, az] = light.direction;
    // A frame round the spot's axis (Frisvad / Duff et al.).
    const sign = az >= 0 ? 1 : -1;
    const fa = -1 / (sign + az), fb = ax * ay * fa;
    const t1 = [1 + sign * ax * ax * fa, sign * fb, -sign * ax], t2 = [fb, sign + ay * ay * fa, -ay];
    const { tris, materials } = tracer.bvh;
    const materialCount = Math.floor(palette.length / PALETTE_STRIDE);

    const position: number[] = [], a: number[] = [], b: number[] = [], c: number[] = [], area: number[] = [], landing: number[] = [];
    const r1 = hash01(light.index, seed, 0x51ed270b), r2 = hash01(light.index, seed, 0x2c1b3c6d);
    const [ox, oy, oz] = light.position;
    for (let s = 0; s < grid * grid; s++) {
        let u = ((s % grid) + 0.5) / grid + r1, v = (Math.floor(s / grid) + 0.5) / grid + r2;
        u -= Math.floor(u); v -= Math.floor(v);
        // Uniform over the sphere or the cone: cos theta uniform in [cosMax, 1].
        const cosT = 1 - u * (1 - cosMax), sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT)), phi = 2 * Math.PI * v;
        const lx = sinT * Math.cos(phi), ly = sinT * Math.sin(phi), lz = cosT;
        let dx: number, dy: number, dz: number;
        if (sphere) { dx = lx; dy = ly; dz = lz; }
        else {
            dx = t1[0] * lx + t2[0] * ly + ax * lz;
            dy = t1[1] * lx + t2[1] * ly + ay * lz;
            dz = t1[2] * lx + t2[2] * ly + az * lz;
        }
        const t = tracer.nearest(ox, oy, oz, dx, dy, dz, Math.max(1e-3, light.range), owner);
        if (t === Infinity || tracer.back) continue;
        const tri = tracer.tri, q = tri * 9;
        let nx = tris[q + 4] * tris[q + 8] - tris[q + 5] * tris[q + 7];
        let ny = tris[q + 5] * tris[q + 6] - tris[q + 3] * tris[q + 8];
        let nz = tris[q + 3] * tris[q + 7] - tris[q + 4] * tris[q + 6];
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        const px = ox + dx * t, py = oy + dy * t, pz = oz + dz * t;
        const cosI = Math.max(MIN_COS, -(dx * nx + dy * ny + dz * nz));

        // The bounce: cosine-weighted round the surface's normal.
        const bu = hash01(s, seed + light.index * 7919, 0x9e3779b9), bv = hash01(s, seed + light.index * 7919, 0x85ebca6b);
        const sg = nz >= 0 ? 1 : -1;
        const ba = -1 / (sg + nz), bb = nx * ny * ba;
        const tx = 1 + sg * nx * nx * ba, ty = sg * bb, tz = -sg * nx;
        const bx = bb, by = sg + ny * ny * ba, bz = -ny;
        const rr = Math.sqrt(bu), bphi = 2 * Math.PI * bv;
        const cx = rr * Math.cos(bphi), cy = rr * Math.sin(bphi), cz = Math.sqrt(Math.max(0, 1 - bu));
        const ex = tx * cx + bx * cy + nx * cz, ey = ty * cx + by * cy + ny * cz, ez = tz * cx + bz * cy + nz * cz;
        const sx = px + nx * BOUNCE_BIAS, sy = py + ny * BOUNCE_BIAS, sz = pz + nz * BOUNCE_BIAS;
        const t2nd = tracer.nearest(sx, sy, sz, ex, ey, ez, distance, owner);
        if (t2nd === Infinity || tracer.back) continue;
        const q2 = tracer.tri * 9;
        let mx = tris[q2 + 4] * tris[q2 + 8] - tris[q2 + 5] * tris[q2 + 7];
        let my = tris[q2 + 5] * tris[q2 + 6] - tris[q2 + 3] * tris[q2 + 8];
        let mz = tris[q2 + 3] * tris[q2 + 7] - tris[q2 + 4] * tris[q2 + 6];
        const len2 = Math.hypot(mx, my, mz) || 1;
        mx /= len2; my /= len2; mz /= len2;

        position.push(px, py, pz, HIT_PHOTON);
        const m = materials.length ? materials[tri] : 0;
        const p = (m < materialCount ? m : 0) * PALETTE_STRIDE;
        const albedo = (k: number) => Math.round(Math.sqrt(Math.max(0, Math.min(1, materialCount ? palette[p + k] : 0.35))) * 255);
        a.push(albedo(0), albedo(1), albedo(2), 255);
        const n = octEncode([nx, ny, nz]);
        b.push(Math.round((n[0] * 0.5 + 0.5) * 255), Math.round((n[1] * 0.5 + 0.5) * 255), 128, 128);
        c.push(light.index & 255, (light.index >> 8) & 255, 0, 0);
        area.push(dOmega * t * t / cosI);
        landing.push(sx + ex * t2nd, sy + ey * t2nd, sz + ez * t2nd, mx, my, mz);
    }
    return {
        count: area.length, position: new Float32Array(position), a: new Uint8Array(a), b: new Uint8Array(b), c: new Uint8Array(c),
        area: new Float32Array(area), landing: new Float32Array(landing),
    };
}

/** Photons shot from the scene's glowing surfaces: where each lands, and the light it carries there (rgb). */
export interface EmitterPhotons {
    count: number;
    /** Position xyz, normal xyz (facing the photon). */
    landing: Float32Array;
    power: Float32Array;
}

/**
 * Shoot `count` photons from every glowing triangle `tracer` holds (`palette` emissive > 0), chosen by how much
 * light each gives off (pi x radiance x area), from a point on its front face in a cosine-weighted direction, to
 * where each first lands on a front face within `distance`. Each carries an equal share of all the light (rgb per
 * its triangle's colour), so the light that lands is the light they give off, less what escapes.
 */
export function traceEmitterPhotons(tracer: BakeTracer, palette: Float32Array, count: number, distance: number,
                                    seed = 0): EmitterPhotons {
    const { tris, materials } = tracer.bvh;
    const materialCount = Math.floor(palette.length / PALETTE_STRIDE);
    const emitters: number[] = [], cdf: number[] = [];
    let total = 0;
    const lumOf = (p: number) => 0.2126 * palette[p + 3] + 0.7152 * palette[p + 4] + 0.0722 * palette[p + 5];
    if (materials.length && materialCount) {
        const n = Math.floor(tris.length / 9);
        for (let i = 0; i < n; i++) {
            const m = materials[i];
            if (m >= materialCount) continue;
            const lum = lumOf(m * PALETTE_STRIDE);
            if (!(lum > 0)) continue;
            const q = i * 9;
            const cx = tris[q + 4] * tris[q + 8] - tris[q + 5] * tris[q + 7];
            const cy = tris[q + 5] * tris[q + 6] - tris[q + 3] * tris[q + 8];
            const cz = tris[q + 3] * tris[q + 7] - tris[q + 4] * tris[q + 6];
            const area = 0.5 * Math.hypot(cx, cy, cz);
            if (!(area > 0)) continue;
            total += Math.PI * lum * area;
            emitters.push(i);
            cdf.push(total);
        }
    }
    if (!emitters.length || !(total > 0) || count <= 0) return { count: 0, landing: new Float32Array(0), power: new Float32Array(0) };
    const landing: number[] = [], power: number[] = [];
    const owner: RayOwner = { group: -1, level: 0 };
    for (let s = 0; s < count; s++) {
        // Which triangle, by its share of the light.
        const pick = hash01(s, seed, 0x1b873593) * total;
        let lo = 0, hi = cdf.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < pick) lo = mid + 1; else hi = mid; }
        const i = emitters[lo], q = i * 9, p = materials[i] * PALETTE_STRIDE;
        // Every photon carries total / count of luminance, in its triangle's colour.
        const share = total / count / lumOf(p);
        let u = hash01(s, seed, 0x85ebca6b), v = hash01(s, seed, 0xc2b2ae35);
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        let nx = tris[q + 4] * tris[q + 8] - tris[q + 5] * tris[q + 7];
        let ny = tris[q + 5] * tris[q + 6] - tris[q + 3] * tris[q + 8];
        let nz = tris[q + 3] * tris[q + 7] - tris[q + 4] * tris[q + 6];
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        const ox = tris[q] + tris[q + 3] * u + tris[q + 6] * v + nx * BOUNCE_BIAS;
        const oy = tris[q + 1] + tris[q + 4] * u + tris[q + 7] * v + ny * BOUNCE_BIAS;
        const oz = tris[q + 2] + tris[q + 5] * u + tris[q + 8] * v + nz * BOUNCE_BIAS;
        const du = hash01(s, seed, 0x27d4eb2f), dv = hash01(s, seed, 0x165667b1);
        const sg = nz >= 0 ? 1 : -1;
        const ba = -1 / (sg + nz), bb = nx * ny * ba;
        const tx = 1 + sg * nx * nx * ba, ty = sg * bb, tz = -sg * nx;
        const bx = bb, by = sg + ny * ny * ba, bz = -ny;
        const rr = Math.sqrt(du), phi = 2 * Math.PI * dv;
        const cx = rr * Math.cos(phi), cy = rr * Math.sin(phi), cz = Math.sqrt(Math.max(0, 1 - du));
        const dx = tx * cx + bx * cy + nx * cz, dy = ty * cx + by * cy + ny * cz, dz = tz * cx + bz * cy + nz * cz;
        const t = tracer.nearest(ox, oy, oz, dx, dy, dz, distance, owner);
        if (t === Infinity || tracer.back) continue;
        const q2 = tracer.tri * 9;
        const mx = tris[q2 + 4] * tris[q2 + 8] - tris[q2 + 5] * tris[q2 + 7];
        const my = tris[q2 + 5] * tris[q2 + 6] - tris[q2 + 3] * tris[q2 + 8];
        const mz = tris[q2 + 3] * tris[q2 + 7] - tris[q2 + 4] * tris[q2 + 6];
        const len2 = Math.hypot(mx, my, mz) || 1;
        landing.push(ox + dx * t, oy + dy * t, oz + dz * t, mx / len2, my / len2, mz / len2);
        power.push(palette[p + 3] * share, palette[p + 4] * share, palette[p + 5] * share);
    }
    return { count: power.length / 3, landing: new Float32Array(landing), power: new Float32Array(power) };
}

/**
 * The first-bounce light the photons leave on each texel, as E/pi (rgb): `landing` (position, normal; 6 floats a
 * photon) and `power` (the flux each carries after its bounce, rgb) pooled from every lamp; `positions` and
 * `normals` the texels'. A texel takes the photons that landed within `radius` (per texel) of it on a surface
 * facing its way, through a cone filter (Jensen), so the edge of the disc does not show.
 */
export function photonIrradiance(landing: Float32Array, power: Float32Array, positions: Float32Array, normals: Float32Array,
                                 radius: Float32Array): Float32Array {
    const photons = Math.floor(power.length / 3), texels = Math.floor(positions.length / 3);
    const out = new Float32Array(texels * 3);
    if (!photons || !texels) return out;
    let maxR = 0;
    for (let t = 0; t < texels; t++) maxR = Math.max(maxR, radius[t]);
    const cell = Math.max(1e-3, maxR);
    // The photons sorted by grid cell (numeric keys: the cell's coordinates offset into one range).
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < photons; i++) {
        const x = Math.floor(landing[i * 6] / cell), y = Math.floor(landing[i * 6 + 1] / cell), z = Math.floor(landing[i * 6 + 2] / cell);
        minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
    const sx = maxX - minX + 1, sy = maxY - minY + 1;
    const keyOf = (x: number, y: number, z: number) => (x - minX) + sx * ((y - minY) + sy * (z - minZ));
    const keys = new Float64Array(photons);
    const order = new Uint32Array(photons);
    for (let i = 0; i < photons; i++) {
        keys[i] = keyOf(Math.floor(landing[i * 6] / cell), Math.floor(landing[i * 6 + 1] / cell), Math.floor(landing[i * 6 + 2] / cell));
        order[i] = i;
    }
    order.sort((a, b) => keys[a] - keys[b]);
    const spans = new Map<number, [number, number]>();
    for (let k = 0; k < photons;) {
        const key = keys[order[k]];
        let e = k + 1;
        while (e < photons && keys[order[e]] === key) e++;
        spans.set(key, [k, e]);
        k = e;
    }
    for (let t = 0; t < texels; t++) {
        const px = positions[t * 3], py = positions[t * 3 + 1], pz = positions[t * 3 + 2];
        const nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2];
        const r = radius[t], r2 = r * r;
        const cx = Math.floor(px / cell), cy = Math.floor(py / cell), cz = Math.floor(pz / cell);
        let sr = 0, sg = 0, sb = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const x = cx + dx, y = cy + dy, z = cz + dz;
            if (x < minX || x > maxX || y < minY || y > maxY || z < minZ || z > maxZ) continue;
            const span = spans.get(keyOf(x, y, z));
            if (!span) continue;
            for (let k = span[0]; k < span[1]; k++) {
                const i = order[k];
                const ex = landing[i * 6] - px, ey = landing[i * 6 + 1] - py, ez = landing[i * 6 + 2] - pz;
                const d2 = ex * ex + ey * ey + ez * ez;
                if (d2 >= r2) continue;
                const facing = nx * landing[i * 6 + 3] + ny * landing[i * 6 + 4] + nz * landing[i * 6 + 5];
                if (facing < 0.5) continue;
                // On this surface, not on one a little in front of or behind it.
                const off = ex * nx + ey * ny + ez * nz;
                if (Math.abs(off) > r * 0.25) continue;
                const w = 1 - Math.sqrt(d2) / r;
                sr += power[i * 3] * w; sg += power[i * 3 + 1] * w; sb += power[i * 3 + 2] * w;
            }
        }
        // The cone filter's normalization (1 - 2/3k with k = 1): E = sum / (pi r^2 / 3); stored as E / pi.
        const norm = 3 / (Math.PI * r2) / Math.PI;
        out[t * 3] = sr * norm; out[t * 3 + 1] = sg * norm; out[t * 3 + 2] = sb * norm;
    }
    return out;
}
