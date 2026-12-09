import { describe, expect, it, beforeAll } from 'vitest';
import { Material, CustomMaterial } from '../src/graphics/material';
import { AnimatedModel } from '../src/animation/animatedModel';
import { Geometry } from '../src/core/geometry';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';

/**
 * A material's Translucent shadow option (`config.translucentShadow`, graphics/translucentShadow.ts), through every
 * copy of serialize and parse: Material's and AnimatedModel's own. Off by default and stored only when on, so every
 * material saved before it existed (and every one without it) keeps its bytes, and with them its asset hash. A
 * custom material is never offered it.
 */

beforeAll(() => {
    // AnimatedModel uploads its buffers when it is built; a stub context takes them (see celMaterial.test.ts).
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key]
            : objects.has(key) ? () => ({ id: ++n })
            : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const roundTrip = (m: Material) => Material.parse(JSON.parse(JSON.stringify(m.serialize())));
const triangle = () => new Geometry([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 0, 1], [0, 1, 2]);

describe('Translucent shadow option', () => {
    it('is off by default and not written out', () => {
        for (const m of [Material.PBR(), Material.BlinnPhong({}), Material.Basic({}), Material.Cel()]) {
            expect(m.config.translucentShadow, m.type).toBeUndefined();
            expect('translucentShadow' in m.serialize().config, m.type).toBe(false);
        }
    });

    it('stays off for a material saved before it existed', () => {
        const legacy = { type: 'pbr', baseColor: [1, 1, 1], config: { side: 'front', castShadow: true, transparent: true } };
        const m = Material.parse(legacy);
        expect(m.config.translucentShadow).toBeUndefined();
        expect('translucentShadow' in m.serialize().config).toBe(false);
    });

    it('keeps an on through a save and a load, on every shading model', () => {
        const on = { transparent: true, translucentShadow: true };
        for (const m of [Material.PBR({}, on), Material.BlinnPhong({}, on), Material.Basic({}, on), Material.Cel({}, on)]) {
            expect(m.serialize().config.translucentShadow, m.type).toBe(true);
            expect(roundTrip(m).config.translucentShadow, m.type).toBe(true);
        }
    });

    it('keeps an on set after the material was made, and drops the key when switched off, as the editor does', () => {
        const m = Material.PBR({}, { transparent: true });
        m.config.translucentShadow = true;
        expect(roundTrip(m).config.translucentShadow).toBe(true);
        delete m.config.translucentShadow;
        expect('translucentShadow' in m.serialize().config).toBe(false);
    });

    it('is never written by a custom material', () => {
        const m = CustomMaterial.Create('pbr', 'forward', { transparent: true });
        (m.config as { translucentShadow?: boolean }).translucentShadow = true;
        expect('translucentShadow' in m.serialize().config).toBe(false);
    });

    it("goes through a skinned model's own copy of serialize and parse", () => {
        const on = new AnimatedModel(triangle(), Material.PBR({}, { transparent: true, translucentShadow: true }));
        expect(AnimatedModel.parse(JSON.parse(JSON.stringify(on.serialize()))).material.config.translucentShadow).toBe(true);
        const off = new AnimatedModel(triangle(), Material.PBR());
        const json = off.serialize();
        expect(JSON.stringify(json)).not.toContain('translucentShadow');
        expect(AnimatedModel.parse(JSON.parse(JSON.stringify(json))).material.config.translucentShadow).toBeUndefined();
    });
});
