import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Specular antialiasing from a normal map's own mips (Toksvig): far away, a mip texel averages the bumps
// under it, comes back shorter than unit length, and the spread it lost goes into the roughness, so rock
// across the valley stays as rough as it is up close. `normalMapRoughness` and `normalMapMipWeight` in
// chunks/modelVarying.wgsl, ported here so their shape can be asserted without a GPU.
//
// Only what a mip averaged away counts: a full-resolution texel of an 8-bit or JPEG map is not unit length
// (a "flat" texel's blue at 254 is 0.992 long), and reading that rounding as lost spread broke a mirror into
// hard-edged patches of sharp and blurred reflection (Poly Haven's Ornate Mirror 01).

const THRESHOLD = 0.25;
const LENGTH_TOLERANCE = 6 / 255;
function normalMapRoughness(pr: number, rawLength: number, strength = 1, mipWeight = 1): number {
    const r = Math.min(Math.max(rawLength / (1 - LENGTH_TOLERANCE), 1e-3), 1);
    const variance = (1 - r) / r * strength * strength * mipWeight;
    const kernel = Math.min(2 * variance, THRESHOLD);
    const alpha = pr * pr;
    return Math.sqrt(Math.sqrt(Math.min(Math.max(alpha * alpha + kernel, 0), 1)));
}
function normalMapMipWeight(dx: [number, number], dy: [number, number], size: [number, number]): number {
    const tx = [dx[0] * size[0], dx[1] * size[1]], ty = [dy[0] * size[0], dy[1] * size[1]];
    const footprint = Math.max(tx[0] ** 2 + tx[1] ** 2, ty[0] ** 2 + ty[1] ** 2);
    return Math.min(Math.max(0.5 * Math.log2(Math.max(footprint, 1e-8)), 0), 1);
}
/** The length of a texel decoded from 8-bit channels (r, g, b), as the shaders read it. */
const texelLength = (r: number, g: number, b: number) => Math.hypot(...[r, g, b].map(c => c / 255 * 2 - 1));
const wgsl = (f: string) => readFileSync(`src/graphics/shaders/wgsl/${f}`, 'utf8');

describe('normalMapRoughness', () => {
    it('leaves a full-resolution texel alone, however 8 bits or JPEG rounded it', () => {
        for (const pr of [0, 0.05, 0.3, 0.5, 0.9]) {
            expect(normalMapRoughness(pr, 1, 1, 0)).toBeCloseTo(pr, 9);
            // A mirror's "flat" texels as the Ornate Mirror's JPEG stores them: blue 254 and 248.
            expect(normalMapRoughness(pr, texelLength(128, 128, 254), 1, 0)).toBeCloseTo(pr, 9);
            expect(normalMapRoughness(pr, texelLength(129, 126, 248), 1, 0)).toBeCloseTo(pr, 9);
        }
        // A texel longer than unit (8-bit rounding) is clamped, never sharpened.
        expect(normalMapRoughness(0.5, 1.01)).toBeCloseTo(0.5, 9);
    });

    it('ignores what the encoding leaves in a mip, so a mirror stays a mirror far away too', () => {
        // Up to three 8-bit steps of z, which a mip's average keeps: JPEG never rounds blue above 255.
        for (const blue of [255, 254, 253, 252]) expect(normalMapRoughness(0, texelLength(128, 128, blue)), String(blue)).toBe(0);
        // Past it the shortening is measured from there: a real spread still widens a mirror, more as it grows.
        expect(normalMapRoughness(0, texelLength(128, 128, 251))).toBeGreaterThan(0);
        expect(normalMapRoughness(0, texelLength(128, 128, 240))).toBeGreaterThan(normalMapRoughness(0, texelLength(128, 128, 251)));
        expect(normalMapRoughness(0, 0.99 * (1 - 6 / 255))).toBeLessThan(normalMapRoughness(0, 0.98 * (1 - 6 / 255)));
        // What the filter did before: the same texel made a mirror read at roughness 0.35.
        const before = Math.sqrt(Math.sqrt(2 * (1 - texelLength(128, 128, 254)) / texelLength(128, 128, 254)));
        expect(before).toBeGreaterThan(0.3);
    });

    it('roughens as the mip averages the bumps away, and never past the geometric filter\'s threshold', () => {
        let previous = 0;
        for (const r of [1, 0.99, 0.97, 0.93, 0.85, 0.7, 0.5, 0.2]) {
            const pr = normalMapRoughness(0.5, r);
            expect(pr).toBeGreaterThanOrEqual(previous);
            previous = pr;
        }
        // Capped where the kernel is: alpha^2 + 0.25.
        expect(normalMapRoughness(0.5, 0.01)).toBeCloseTo(Math.pow(0.0625 + THRESHOLD, 0.25), 9);
        // Rock at roughness 0.5 seen from far, its normals averaged to 0.9: well out of mirror territory.
        expect(normalMapRoughness(0.5, 0.9)).toBeGreaterThan(0.65);
        expect(normalMapRoughness(0.5, 0.85)).toBeGreaterThan(0.7);
        // Half-way into the first mip, half the spread.
        expect(normalMapRoughness(0.2, 0.9, 1, 0.5)).toBeGreaterThan(0.2);
        expect(normalMapRoughness(0.2, 0.9, 1, 0.5)).toBeLessThan(normalMapRoughness(0.2, 0.9, 1, 1));
    });

    it('scales with the normal strength: a map drawn flat loses no spread', () => {
        expect(normalMapRoughness(0.4, 0.8, 0)).toBeCloseTo(0.4, 9);
        expect(normalMapRoughness(0.4, 0.95, 0.5)).toBeLessThan(normalMapRoughness(0.4, 0.95, 1));
    });
});

describe('normalMapMipWeight', () => {
    const size: [number, number] = [1024, 1024];
    it('is 0 at full resolution and magnified, 1 from the first mip on', () => {
        // One texel per pixel, and a texel spread over 4 pixels: up close.
        expect(normalMapMipWeight([1 / 1024, 0], [0, 1 / 1024], size)).toBeCloseTo(0, 9);
        expect(normalMapMipWeight([0.25 / 1024, 0], [0, 0.25 / 1024], size)).toBe(0);
        // Two texels per pixel is mip 1, eight is mip 3.
        expect(normalMapMipWeight([2 / 1024, 0], [0, 2 / 1024], size)).toBeCloseTo(1, 9);
        expect(normalMapMipWeight([8 / 1024, 0], [0, 1 / 1024], size)).toBe(1);
        // Half-way into the first mip.
        expect(normalMapMipWeight([Math.SQRT2 / 1024, 0], [0, 1 / 1024], size)).toBeCloseTo(0.5, 9);
    });
});

describe('the shaders', () => {
    it('match the port, and the terrain, G-buffer and forward paths all apply it', () => {
        const fn = wgsl('chunks/modelVarying.wgsl');
        expect(fn).toContain('fn normalMapRoughness(perceptualRoughness: f32, rawLength: f32, strength: f32, mipWeight: f32, enabled: i32) -> f32');
        expect(fn).toContain('const NORMAL_MAP_LENGTH_TOLERANCE: f32 = 6.0 / 255.0;');
        expect(fn).toContain('let r = clamp(rawLength / (1.0 - NORMAL_MAP_LENGTH_TOLERANCE), 1e-3, 1.0);');
        expect(fn).toContain('let variance = (1.0 - r) / r * strength * strength * mipWeight;');
        expect(fn).toContain('fn normalMapMipWeight(dx: vec2<f32>, dy: vec2<f32>, size: vec2<f32>) -> f32');
        expect(fn).toContain('return clamp(0.5 * log2(max(footprint, 1e-8)), 0.0, 1.0);');
        const terrain = wgsl('chunks/terrainStack.wgsl');
        expect(terrain).toContain('let mipWeight = normalMapMipWeight(gx, gy, vec2<f32>(textureDimensions(u_surfNormal_texture, 0)));');
        expect(terrain).toContain('surfRoughness = normalMapRoughness(surfRoughness, length(tn), blend.z, mipWeight, u_terrain.u_specularAA);');
        for (const f of ['chunks/pbrGBuffer.wgsl', 'chunks/pbrForward.wgsl']) {
            const src = wgsl(f);
            expect(src, f).toContain('cleoNormalMapLength = length(n);');
            expect(src, f).toContain('cleoNormalMapMip = normalMapMipWeight(ddx, ddy, vec2<f32>(textureDimensions(u_material_normalMap_texture, 0)));');
            expect(src, f).toContain('normalMapRoughness(roughness, cleoNormalMapLength, 1.0, cleoNormalMapMip, u_material.specularAA)');
        }
    });
});

// An 8-bit map cannot store a flat 0 (127.5): it rounds to 127 or 128, and JPEG flips texels between the two in
// blocks, which a mirror shows as its reflection breaking up into patches. `normalMapDeadZone` reads both as 0.
const FLAT_ZONE = 1 / 255;
const deadZone = (c: number) => Math.sign(c) * Math.max(Math.abs(c) - FLAT_ZONE, 0);
const decode = (byte: number) => byte / 255 * 2 - 1;

describe('normalMapDeadZone', () => {
    it("reads an 8-bit map's flat, rounded either way, as flat", () => {
        expect(deadZone(decode(127))).toBeCloseTo(0, 6);
        expect(deadZone(decode(128))).toBeCloseTo(0, 6);
        // Filtered between the two (a magnified texel edge, a mip of both): still flat.
        expect(Math.abs(deadZone((decode(127) + decode(128)) / 2))).toBe(0);
        expect(Math.abs(deadZone(0.75 * decode(127) + 0.25 * decode(128)))).toBe(0);
    });

    it('moves real detail in by the half-step, continuously and in order', () => {
        expect(deadZone(decode(129))).toBeCloseTo(2 / 255, 6);
        expect(deadZone(decode(126))).toBeCloseTo(-2 / 255, 6);
        let previous = -Infinity;
        for (let x = -1; x <= 1; x += 1 / 1024) {
            const y = deadZone(x);
            expect(y).toBeGreaterThanOrEqual(previous);
            expect(Math.abs(y - x)).toBeLessThanOrEqual(FLAT_ZONE + 1e-9);
            previous = y;
        }
    });

    it('is the shader, applied at every surface normal-map decode, after Toksvig has read the raw length', () => {
        const fn = wgsl('chunks/modelVarying.wgsl');
        expect(fn).toContain('const NORMAL_MAP_FLAT_ZONE: f32 = 1.0 / 255.0;');
        expect(fn).toContain('let xy = sign(n.xy) * max(abs(n.xy) - vec2<f32>(NORMAL_MAP_FLAT_ZONE), vec2<f32>(0.0));');
        for (const f of ['chunks/pbrGBuffer.wgsl', 'chunks/pbrForward.wgsl']) {
            const src = wgsl(f);
            const length = src.indexOf('cleoNormalMapLength = length(n);');
            const flat = src.indexOf('n = normalize(normalMapDeadZone(n));');
            expect(length, f).toBeGreaterThan(0);
            expect(flat, f).toBeGreaterThan(length);
        }
        expect(wgsl('chunks/uvProjection.wgsl')).toContain('return normalize(frame * normalize(normalMapDeadZone(texel * 2.0 - 1.0)));');
        for (const f of ['chunks/blinnPhongForward.wgsl', 'chunks/blinnPhongGBuffer.wgsl', 'chunks/celForward.wgsl'])
            expect(wgsl(f), f).toContain('n = normalize(normalMapDeadZone(n * 2.0 - 1.0));');
        const terrain = wgsl('chunks/terrainStack.wgsl');
        expect(terrain).toContain('let flatN = normalMapDeadZone(tn);');
        expect(terrain).toContain('normalMapRoughness(surfRoughness, length(tn), blend.z, mipWeight, u_terrain.u_specularAA)');
        expect(wgsl('chunks/terrainWeather.wgsl')).toContain('let tn = normalMapDeadZone(texel.rgb * 2.0 - 1.0);');
    });
});
