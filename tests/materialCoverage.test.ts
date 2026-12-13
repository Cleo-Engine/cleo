import { describe, expect, it, beforeAll } from 'vitest';
import { Material, OPT_IN_CONFIG_KEYS, optInConfig } from '../src/graphics/material';
import { AnimatedModel } from '../src/animation/animatedModel';
import { Geometry } from '../src/core/geometry';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { COVERAGE_BITS, coverageMapsOf, masksCutout, masksOpacity } from '../src/graphics/materialCoverage';
import { ModelDraw } from '../src/graphics/render/modelDraw';
import { DEPTH_TEST, DEPTH_WRITE } from '../src/graphics/render/pipelineCache';

/**
 * A transparent surface's coverage maps (graphics/materialCoverage.ts), its depth write, and the glTF map rule and
 * specular map of a PBR material: the material half of the import rules' output. Every switch is opt-in, stored only
 * when on, through every copy of serialize and parse, so a material saved before them keeps its bytes and its look.
 */

beforeAll(() => {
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

describe('the coverage maps', () => {
    it('are none on an opaque surface, whatever its switches say', () => {
        const m = Material.PBR({ textures: { baseColorTexture: 'base', mask: 'mask' }, alphaCutoff: 0 },
                               { alphaFromTexture: true, opacityFromMask: true });
        expect(coverageMapsOf(m)).toBe(0);
        expect(masksOpacity(m)).toBe(false);
        expect(masksCutout(m)).toBe(true);
    });

    it('take the base texture alpha and the opacity map only when switched on', () => {
        const plain = Material.PBR({ textures: { baseColorTexture: 'base', mask: 'mask' } }, { transparent: true });
        expect(coverageMapsOf(plain)).toBe(0);
        const both = Material.PBR({ textures: { baseColorTexture: 'base', mask: 'mask' }, alphaCutoff: 0 },
                                  { transparent: true, alphaFromTexture: true, opacityFromMask: true });
        expect(coverageMapsOf(both)).toBe(COVERAGE_BITS.textureAlpha | COVERAGE_BITS.opacityMap);
        // An opacity map does not cut: a cutout then reads the base colour's alpha.
        expect(masksCutout(both)).toBe(false);
    });

    it('needs the textures they name', () => {
        const none = Material.PBR({}, { transparent: true, alphaFromTexture: true, opacityFromMask: true });
        expect(coverageMapsOf(none)).toBe(0);
    });

    it('read the base texture flag of each shading model', () => {
        const on = { transparent: true, alphaFromTexture: true };
        expect(coverageMapsOf(Material.BlinnPhong({ textures: { base: 't' } }, on))).toBe(COVERAGE_BITS.textureAlpha);
        expect(coverageMapsOf(Material.Cel({ textures: { base: 't' } }, on))).toBe(COVERAGE_BITS.textureAlpha);
        // Basic always multiplies its texture's alpha: the bit is not its to set.
        expect(coverageMapsOf(Material.Basic({ texture: 't' }, on))).toBe(0);
    });
});

describe('the opt-in config keys', () => {
    it('are off and absent by default, on every shading model', () => {
        for (const m of [Material.PBR(), Material.BlinnPhong({}), Material.Basic({}), Material.Cel()])
            for (const key of OPT_IN_CONFIG_KEYS) {
                expect(m.config[key], `${m.type} ${key}`).toBeUndefined();
                expect(key in m.serialize().config, `${m.type} ${key}`).toBe(false);
            }
    });

    it('survive a save and a load when on', () => {
        const on = { transparent: true, alphaFromTexture: true, opacityFromMask: true, depthWrite: true };
        for (const m of [Material.PBR({}, on), Material.BlinnPhong({}, on), Material.Basic({}, on), Material.Cel({}, on)]) {
            const back = roundTrip(m);
            for (const key of ['alphaFromTexture', 'opacityFromMask', 'depthWrite'] as const)
                expect(back.config[key], `${m.type} ${key}`).toBe(true);
        }
    });

    it('read only a literal true', () => {
        expect(optInConfig({ depthWrite: 1, alphaFromTexture: 'yes', opacityFromMask: true })).toEqual({ opacityFromMask: true });
        expect(optInConfig(null)).toEqual({});
    });

    it('survive AnimatedModel\'s own copy of the material JSON', () => {
        const mat = Material.PBR({ factorsScaleMaps: true, reflectance: 0.3, textures: { mask: 'm', specularMap: 's' }, alphaCutoff: 0 },
                                 { transparent: true, opacityFromMask: true, depthWrite: true });
        const model = new AnimatedModel(triangle(), mat, undefined, new Float32Array(12), new Float32Array(12), []);
        const back = AnimatedModel.parse(JSON.parse(JSON.stringify(model.serialize())));
        const m = back.material;
        expect(m.config.opacityFromMask).toBe(true);
        expect(m.config.depthWrite).toBe(true);
        expect(m.properties.get('factorsScaleMaps')).toBe(true);
        expect(m.properties.get('reflectance')).toBeCloseTo(0.3);
        expect(m.textures.get('maskMap')).toBe('m');
        expect(m.textures.get('specularMap')).toBe('s');
        expect(m.properties.get('alphaCutoff')).toBe(0);
    });

    it('leave a skinned material without them as it was written', () => {
        const model = new AnimatedModel(triangle(), Material.PBR(), undefined, new Float32Array(12), new Float32Array(12), []);
        const json = model.serialize().material ?? model.serialize().materials?.[0];
        expect('factorsScaleMaps' in json).toBe(false);
        expect('reflectance' in json).toBe(false);
    });
});

describe('the glTF map rule and the specular map', () => {
    it('are off and absent on a material that never had them', () => {
        const json = Material.PBR({ textures: { metallicMap: 'm' } }).serialize();
        expect('factorsScaleMaps' in json).toBe(false);
        expect(json.textures.specularMap).toBeUndefined();
        const legacy = Material.parse({ type: 'pbr', metallic: 0.3, textures: { metallicMap: 'm' } });
        expect(legacy.properties.get('factorsScaleMaps')).toBe(false);
    });

    it('round-trip when on', () => {
        const m = Material.PBR({ factorsScaleMaps: true, textures: { specularMap: 'spec' } });
        const back = roundTrip(m);
        expect(back.properties.get('factorsScaleMaps')).toBe(true);
        expect(back.properties.get('hasSpecularMap')).toBe(true);
        expect(back.textures.get('specularMap')).toBe('spec');
    });
});

describe('depth write', () => {
    it('turns the transparent queue\'s test-only state into a writing one for a transparent material that asks', () => {
        const glass = Material.PBR({}, { transparent: true, depthWrite: true });
        expect(ModelDraw.depthFor(DEPTH_TEST, glass)).toBe(DEPTH_WRITE);
    });

    it('leaves every other draw as the caller set it', () => {
        expect(ModelDraw.depthFor(DEPTH_TEST, Material.PBR({}, { transparent: true }))).toBe(DEPTH_TEST);
        // Not transparent: the switch means nothing.
        expect(ModelDraw.depthFor(DEPTH_TEST, Material.PBR({}, { depthWrite: true }))).toBe(DEPTH_TEST);
        expect(ModelDraw.depthFor(DEPTH_WRITE, Material.PBR({}, { transparent: true }))).toBe(DEPTH_WRITE);
    });
});
