import { describe, expect, it } from 'vitest';
import {
    castsTranslucentShadow, shadowTintOf, transmitted, thinLensCrossing, tintAnimates, TintLayerAllocator,
    TINT_IDLE_FRAMES, type TintMaterial,
} from '../src/graphics/translucentShadow';
import { EXTRA_BITS } from '../src/graphics/materialExtras';

/**
 * Translucent Shadow's material half (graphics/translucentShadow.ts): who casts one, what it is drawn with, the
 * transmittance rule and the thin-lens model as the shaders compute them, and the tint atlas's layers.
 */

function material(type: string, props: Record<string, unknown> = {}, config: TintMaterial['config'] = {},
                  textures: Record<string, string> = {}): TintMaterial {
    return {
        type,
        properties: new Map(Object.entries(props)),
        textures: new Map(Object.entries(textures)),
        config: { castShadow: true, transparent: true, translucentShadow: true, ...config },
    };
}

const near = (a: readonly number[], b: readonly number[], eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe('who casts a translucent shadow', () => {
    it('needs the option, a shadow at all, and something to let light through', () => {
        expect(castsTranslucentShadow(material('pbr', { opacity: 0.3 }))).toBe(true);
        expect(castsTranslucentShadow(material('pbr', {}, { translucentShadow: false }))).toBe(false);
        expect(castsTranslucentShadow(material('pbr', {}, { castShadow: false }))).toBe(false);
        expect(castsTranslucentShadow(material('pbr', {}, { wireframe: true }))).toBe(false);
        // Opaque: only through Translucency, which only PBR has.
        expect(castsTranslucentShadow(material('pbr', {}, { transparent: false }))).toBe(false);
        expect(castsTranslucentShadow(material('pbr', { translucency: 0.4 }, { transparent: false }))).toBe(true);
        expect(castsTranslucentShadow(material('cel', { translucency: 0.4 }, { transparent: false }))).toBe(false);
    });

    it('is never a custom, terrain or unknown material', () => {
        for (const type of ['custom:abc', 'terrain', 'spriteLit', 'whatever'])
            expect(castsTranslucentShadow(material(type)), type).toBe(false);
        for (const type of ['pbr', 'blinn_phong', 'blinn_phongSkinned', 'cel', 'celSkinned', 'basic', 'basicSkinned'])
            expect(castsTranslucentShadow(material(type)), type).toBe(true);
    });
});

describe('what it is drawn with', () => {
    it('reads each model its own colour and texture', () => {
        expect(shadowTintOf(material('pbr', { baseColor: [0.2, 0.4, 0.6], hasBaseColorTexture: true }, {},
                                     { baseColorTexture: 'tex' }))).toMatchObject({ family: 'lit', baseColor: [0.2, 0.4, 0.6], colorTexture: 'tex' });
        expect(shadowTintOf(material('blinn_phong', { diffuse: [1, 0, 0], hasBaseTexture: true }, {}, { baseTexture: 'b' })))
            .toMatchObject({ model: 'blinn_phong', baseColor: [1, 0, 0], colorTexture: 'b' });
        expect(shadowTintOf(material('celSkinned', { diffuse: [0, 1, 0] }))).toMatchObject({ model: 'cel', colorTexture: null });
        // Basic is authored in sRGB, as its shader decodes it; its texture's alpha is part of its coverage.
        const basic = shadowTintOf(material('basic', { color: [0.5, 1, 0], hasTexture: true, opacity: 0.4 }, {}, { texture: 't' }))!;
        expect(basic.family).toBe('basic');
        expect(near(basic.baseColor, [Math.pow(0.5, 2.2), 1, 0])).toBe(true);
        expect(basic.textureAlpha).toBe(true);
        expect(basic.coverage).toBeCloseTo(0.4);
    });

    it('covers wholly while not transparent, and by its opacity while it is', () => {
        expect(shadowTintOf(material('pbr', { opacity: 0.25 }))!.coverage).toBeCloseTo(0.25);
        expect(shadowTintOf(material('pbr', { opacity: 0.25, translucency: 0.5 }, { transparent: false }))!.coverage).toBe(1);
    });

    it('takes the transparency extras only while transparent, and only those its model draws', () => {
        const extras = EXTRA_BITS.refraction | EXTRA_BITS.fresnelOpacity;
        const on = shadowTintOf(material('pbr', { extrasMask: extras, refractThickness: 0.2, translucency: 0.5 }))!;
        expect(on.refraction).not.toBeNull();
        expect(on.fresnel).not.toBeNull();
        const opaque = shadowTintOf(material('pbr', { extrasMask: extras, translucency: 0.5 }, { transparent: false }))!;
        expect(opaque.refraction).toBeNull();
        expect(opaque.fresnel).toBeNull();
        // Basic draws no Fresnel opacity, and never lenses: it has no normal to bend light by.
        const basic = shadowTintOf(material('basic', { extrasMask: extras, refractThickness: 0.5, refractIor: 2 }))!;
        expect(basic.fresnel).toBeNull();
        expect(basic.refraction!.lens).toBe(false);
        expect(basic.refraction!.ior).toBe(1);
    });

    it('lenses a lit solid, not a thin sheet', () => {
        const solid = shadowTintOf(material('pbr', { extrasMask: EXTRA_BITS.refraction, refractThickness: 0.15 }))!;
        const sheet = shadowTintOf(material('pbr', { extrasMask: EXTRA_BITS.refraction, refractThickness: 0 }))!;
        expect(solid.refraction!.lens).toBe(true);
        expect(sheet.refraction!.lens).toBe(false);
    });

    it('absorbs over the thickness as the surface does (Beer-Lambert)', () => {
        const t = shadowTintOf(material('pbr', {
            extrasMask: EXTRA_BITS.refraction, refractAbsorbColor: [0.5, 0.25, 1], refractThickness: 2, refractAbsorbDistance: 1,
        }))!;
        expect(near(t.refraction!.absorb, [0.25, 0.0625, 1])).toBe(true);
    });

    it('spreads its dispersion as the surface does', () => {
        const t = shadowTintOf(material('pbr', { extrasMask: EXTRA_BITS.refraction, refractIor: 2.42, refractDispersion: 0.9 }))!;
        expect(t.refraction!.spread).toBeCloseTo((2.42 - 1) * 0.25 * 0.9);
    });

    it('changes its key when anything it is drawn with does', () => {
        const a = shadowTintOf(material('pbr', { opacity: 0.3 }))!.key;
        expect(shadowTintOf(material('pbr', { opacity: 0.3 }))!.key).toBe(a);
        expect(shadowTintOf(material('pbr', { opacity: 0.31 }))!.key).not.toBe(a);
        expect(shadowTintOf(material('pbr', { opacity: 0.3, baseColor: [1, 0, 0] }))!.key).not.toBe(a);
    });

    it('animates only an unfrozen ripple on a lensing solid', () => {
        const ripple = (props: Record<string, unknown>) => shadowTintOf(material('pbr', {
            extrasMask: EXTRA_BITS.refraction, refractThickness: 0.5, refractRipple: 0.3, refractRippleSpeed: 1, ...props,
        }))!;
        expect(tintAnimates(ripple({}), true)).toBe(true);
        expect(tintAnimates(ripple({ refractRippleStatic: true }), true)).toBe(false);
        expect(tintAnimates(ripple({ refractRippleSpeed: 0 }), true)).toBe(false);
        expect(tintAnimates(ripple({ refractThickness: 0 }), true)).toBe(false);
        expect(tintAnimates(ripple({}), false)).toBe(false);
    });
});

describe('the light that gets past', () => {
    it('is grey by the opacity without translucency', () => {
        const t = shadowTintOf(material('pbr', { opacity: 0.5, baseColor: [1, 0, 0] }))!;
        expect(near(transmitted(t), [0.5, 0.5, 0.5])).toBe(true);
    });

    it('is coloured by the translucency through the covered part', () => {
        const t = shadowTintOf(material('pbr', { opacity: 0.5, baseColor: [1, 0, 0], translucency: 0.8 }))!;
        expect(near(transmitted(t), [0.5 + 0.5 * 0.8, 0.5, 0.5])).toBe(true);
        // An opaque leaf lets only its translucency through, in its own colour.
        const leaf = shadowTintOf(material('pbr', { baseColor: [0.2, 0.6, 0.1], translucency: 0.5 }, { transparent: false }))!;
        expect(near(transmitted(leaf), [0.1, 0.3, 0.05])).toBe(true);
    });

    it('is tinted by a refracting surface, less what it reflects, and left to the caustics by a solid', () => {
        const props = { extrasMask: EXTRA_BITS.refraction, opacity: 0, baseColor: [0.5, 1, 1], refractIor: 1.5 };
        const sheet = shadowTintOf(material('pbr', { ...props, refractThickness: 0 }))!;
        expect(near(transmitted(sheet), [0.48, 0.96, 0.96], 1e-3)).toBe(true);
        const solid = shadowTintOf(material('pbr', { ...props, refractThickness: 0.2 }))!;
        expect(near(transmitted(solid), [0, 0, 0])).toBe(true);
        expect(near(transmitted(solid, 1, false), [0.48, 0.96, 0.96], 1e-3)).toBe(true);
    });

    it('darkens toward the rim with Fresnel opacity', () => {
        const t = shadowTintOf(material('pbr', { extrasMask: EXTRA_BITS.fresnelOpacity, opacity: 0, fresnelEdgeOpacity: 1, fresnelPower: 2 }))!;
        expect(transmitted(t, 1)[0]).toBeCloseTo(1);
        expect(transmitted(t, 0)[0]).toBeCloseTo(0);
        expect(transmitted(t, 0.5)[0]).toBeCloseTo(0.75);
    });
});

describe('the thin-lens model', () => {
    it('focuses a ball where a ball lens does, n R / (2 (n - 1)) from its centre', () => {
        for (const n of [1.33, 1.5, 2.42]) {
            const f = thinLensCrossing(1, n, 0.01);
            expect(Math.abs(f - n / (2 * (n - 1))) / (n / (2 * (n - 1))), String(n)).toBeLessThan(0.01);
        }
    });

    it('focuses the rim shorter than the middle (spherical aberration), and red past blue', () => {
        expect(thinLensCrossing(1, 1.5, 0.6)).toBeLessThan(thinLensCrossing(1, 1.5, 0.05));
        expect(thinLensCrossing(1, 1.5 - 0.05, 0.1)).toBeGreaterThan(thinLensCrossing(1, 1.5 + 0.05, 0.1));
    });

    it('matches the shader: the deviation doubled about the refracted ray, from the mid-plane', async () => {
        const { readFileSync } = await import('node:fs');
        const { join } = await import('node:path');
        const src = readFileSync(join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl', 'chunks',
                                      'translucentShadowCaster.wgsl'), 'utf-8');
        expect(src).toMatch(/let xtD = normalize\(2\.0 \* dot\(xtI, xtD1\) \* xtD1 - xtI\);/);
        expect(src).toMatch(/let xtO = xtP \+ xtI \* max\(dot\(u_tintView\.u_tintBound\.xyz - xtP, xtI\), 0\.0\);/);
    });
});

describe('the tint atlas layers', () => {
    it('grows to fit what the views want, and gives each view a layer of its own', () => {
        const a = new TintLayerAllocator();
        expect(a.assign(0, true)).toBe(-1);   // nothing allocated yet
        expect(a.assign(4, true)).toBe(-1);
        expect(a.plan()).toBe(2);
        a.reset(2);
        const l0 = a.assign(0, true), l4 = a.assign(4, true);
        expect(new Set([l0, l4])).toEqual(new Set([0, 1]));
        expect(a.assign(1, true)).toBe(-1);   // full until the next plan
        expect(a.plan()).toBe(4);
    });

    it('keeps a view on its layer from frame to frame, and through a frame it is held', () => {
        const a = new TintLayerAllocator();
        a.assign(0, true); a.assign(1, true); a.reset(a.plan());
        const l1 = a.assign(1, true);
        a.assign(0, true);
        expect(a.plan()).toBe(2);
        expect(a.assign(1, true)).toBe(l1);
        expect(a.hold(0)).toBeGreaterThanOrEqual(0);
        expect(a.plan()).toBe(2);
        expect(a.layerOf(0)).toBeGreaterThanOrEqual(0);
    });

    it('lets go of a view nobody touched, and of the atlas once nothing has wanted one for a while', () => {
        const a = new TintLayerAllocator();
        a.assign(5, true); a.reset(a.plan());
        expect(a.assign(5, true)).toBe(0);
        a.plan();
        a.plan();   // view 5 untouched for a frame
        expect(a.layerOf(5)).toBe(-1);
        let capacity = a.capacity;
        for (let f = 0; f <= TINT_IDLE_FRAMES && capacity > 0; f++) capacity = a.plan();
        expect(capacity).toBe(0);
    });

    it('never asks for more than eight layers', () => {
        const a = new TintLayerAllocator();
        for (let v = 0; v < 8; v++) a.assign(v, true);
        expect(a.plan()).toBe(8);
    });
});
