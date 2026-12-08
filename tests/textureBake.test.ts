import { describe, expect, it } from 'vitest';
import { bakeSpecGloss, bakeSpecularLevel, bakeTransmissionOpacity, blankImage, f0OfIor, linearToSrgbByte,
         reflectanceOfF0, reflectanceOfSpecular, solveMetallic, specGlossTexel, srgbToLinear } from '../src/graphics/utils/textureBake';

/**
 * The maps an import bakes for what has no engine slot (graphics/utils/textureBake.ts): spec/gloss to metal/rough by
 * the solveMetallic conversion, KHR_materials_specular to a specular level, a transmission texture to an opacity map.
 */

describe('spec/gloss to metal/rough', () => {
    it('reads a dielectric (a 4% grey specular) as metallic 0 with its diffuse as the base colour', () => {
        const t = specGlossTexel([0.5, 0.2, 0.1], [0.04, 0.04, 0.04], 0.75);
        expect(t.metallic).toBe(0);
        expect(t.roughness).toBeCloseTo(0.25);
        // The diffuse, scaled by the energy the 4% specular did not take.
        expect(t.baseColor[0]).toBeCloseTo(0.5 * 0.96 / 0.96, 3);
    });

    it('reads a gold specular over a black diffuse as a metal of that colour', () => {
        const gold: [number, number, number] = [1.0, 0.766, 0.336];
        const t = specGlossTexel([0, 0, 0], gold, 1);
        expect(t.metallic).toBeGreaterThan(0.95);
        for (let i = 0; i < 3; i++) expect(t.baseColor[i]).toBeCloseTo(gold[i], 1);
        expect(t.roughness).toBe(0);
    });

    it('solves no metal below a dielectric\'s own specular', () => {
        expect(solveMetallic(0.5, 0.02, 0.98)).toBe(0);
    });

    it('bakes a texture pair texel by texel, the diffuse alpha kept', () => {
        const diffuse = blankImage(2, 1, [128, 64, 32, 100]);
        const specGloss = blankImage(2, 1, [255, 196, 86, 255]);   // gold-ish, glossy
        specGloss.data.set([10, 10, 10, 128], 4);                  // second texel: a dielectric, half gloss
        const out = bakeSpecGloss(diffuse, specGloss, [1, 1, 1, 1], [1, 1, 1], 1);
        expect(out.baseColor.width).toBe(2);
        expect(out.baseColor.data[3]).toBe(100);
        expect(out.metallicRoughness.data[2]).toBeGreaterThan(200);   // texel 0: metal
        expect(out.metallicRoughness.data[6]).toBe(0);                // texel 1: not
        expect(out.metallicRoughness.data[5]).toBe(Math.round((1 - 128 / 255) * 255));
    });
});

describe('KHR_materials_specular to a specular level', () => {
    it('puts the default (index 1.5, specular 1, white) at the neutral 0.5', () => {
        expect(reflectanceOfSpecular(1.5, 1, [1, 1, 1])).toBeCloseTo(0.5);
        expect(reflectanceOfF0(f0OfIor(1.5))).toBeCloseTo(0.5);
    });

    it('scales with the specular factor and the colour\'s strongest channel, and stops at its range', () => {
        expect(reflectanceOfSpecular(1.5, 0.25, [1, 1, 1])).toBeCloseTo(0.25);
        expect(reflectanceOfSpecular(1.5, 1, [0.5, 0.2, 0.1])).toBeCloseTo(Math.sqrt(0.5) * 0.5);
        expect(reflectanceOfSpecular(3, 10, [1, 1, 1])).toBe(1);
        expect(reflectanceOfSpecular(1.5, 0, [1, 1, 1])).toBe(0);
    });

    it('bakes the strength from alpha and the colour from rgb', () => {
        const strength = blankImage(1, 1, [0, 0, 0, 64]);
        const out = bakeSpecularLevel(strength, null, 1.5, 1, [1, 1, 1]);
        expect(out.data[0] / 255).toBeCloseTo(0.5 * Math.sqrt(64 / 255), 1);
    });
});

describe('a transmission texture to an opacity map', () => {
    it('is opaque where nothing transmits and clear where all of it does', () => {
        const t = blankImage(3, 1, [0, 0, 0, 255]);
        t.data.set([255, 0, 0, 255], 4);
        t.data.set([128, 0, 0, 255], 8);
        const out = bakeTransmissionOpacity(t, 1);
        expect([out.data[0], out.data[4], out.data[8]]).toEqual([255, 0, 127]);
        const half = bakeTransmissionOpacity(t, 0.5);
        expect(half.data[4]).toBe(128);
    });
});

describe('colour encoding', () => {
    it('round-trips an sRGB byte through linear', () => {
        for (const b of [0, 17, 128, 200, 255]) expect(linearToSrgbByte(srgbToLinear(b))).toBe(b);
    });
});
