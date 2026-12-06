import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOLIAGE_STARTER, Material, applyMaterialExtras, isFoliageMaterial, setMaterialExtra } from '../src/graphics/material';
import {
    EXTRAS, EXTRA_BITS, LIGHTING_EXTRAS_MASK, applyExtraPreset, extraSpec, extraValues, extrasFor, extrasMaskOf,
    extrasOfGltfExtensions, hasExtras, hasLightingExtras, isExtraOn, type ExtraId,
} from '../src/graphics/materialExtras';

describe('material extras from glTF', () => {
    it('reads the extensions that describe an extra', () => {
        const extras = extrasOfGltfExtensions({
            KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.1 },
            KHR_materials_anisotropy: { anisotropyStrength: 0.5, anisotropyRotation: Math.PI / 2 },
            KHR_materials_iridescence: { iridescenceFactor: 1 },
            KHR_materials_sheen: { sheenColorFactor: [1, 1, 1] },
        });
        expect(extras.clearcoat).toEqual({ coatAmount: 1, coatRoughness: 0.1 });
        expect(extras.anisotropy!.anisoRotation).toBeCloseTo(90);
        // The extension's own defaults where the file leaves them out.
        expect(extras.iridescence).toEqual({ iridStrength: 1, iridIor: 1.3, iridThicknessMin: 100, iridThicknessMax: 400 });
        expect(Object.keys(extras).sort()).toEqual(['anisotropy', 'clearcoat', 'iridescence']);
        // A zero factor is the extension switched off.
        expect(extrasOfGltfExtensions({ KHR_materials_clearcoat: { clearcoatFactor: 0 } })).toEqual({});
        const m = Material.PBR({});
        applyMaterialExtras(m, extras);
        expect(isExtraOn(m, 'clearcoat') && isExtraOn(m, 'anisotropy') && isExtraOn(m, 'iridescence')).toBe(true);
    });
});

// Material EXTRAS (graphics/materialExtras.ts): optional parts of a material's shaders, switched on one at a
// time. These pin the asset side: what is written, what comes back, and that a material which never used one
// keeps its exact bytes.

const shadings = () => [
    Material.PBR({}), Material.Default({}), Material.Cel({}),
];

describe('material extras', () => {
    it('writes nothing for a material with none on', () => {
        for (const m of [...shadings(), Material.Basic({})]) expect('extras' in m.serialize(), m.type).toBe(false);
    });

    it('round-trips every extra a shading model takes, with all its settings', () => {
        for (const m of shadings()) {
            const ids = extrasFor(m.type).map(e => e.id).filter(id => id !== 'foliage');
            expect(ids.length, m.type).toBeGreaterThan(0);
            for (const id of ids) setMaterialExtra(m, id, true);
            const json = m.serialize();
            for (const id of ids) {
                expect(json.extras[id].on, `${m.type} ${id}`).toBe(true);
                // FULL settings, not just the non-default ones: see the module header.
                for (const f of extraSpec(id).fields) expect(f.key in json.extras[id], `${id}.${f.key}`).toBe(true);
            }
            const back = Material.parse(json);
            expect(extrasMaskOf(back)).toBe(extrasMaskOf(m));
            for (const id of ids) expect(extraValues(back, id)).toEqual(extraValues(m, id));
        }
    });

    it('offers each shading model the extras it can draw', () => {
        expect(extrasFor('basic')).toEqual([]);
        expect(extrasFor('celSkinned').map(e => e.id)).toEqual(extrasFor('cel').map(e => e.id));
        expect(extrasFor('pbr').map(e => e.id)).toContain('foliage');
        expect(extrasFor('terrain')).toEqual([]);
        expect(extrasFor('custom:abc')).toEqual([]);
    });

    it('gives the material its bits, and takes them away again', () => {
        const m = Material.PBR({});
        const before = JSON.stringify(m.serialize());
        setMaterialExtra(m, 'subsurface', true);
        setMaterialExtra(m, 'dissolve', true);
        expect(extrasMaskOf(m)).toBe(EXTRA_BITS.subsurface | EXTRA_BITS.dissolve);
        expect(hasExtras(m)).toBe(true);
        expect(hasLightingExtras(m)).toBe(true);
        setMaterialExtra(m, 'subsurface', false);
        expect(hasLightingExtras(m)).toBe(false);
        expect(isExtraOn(m, 'dissolve')).toBe(true);
        setMaterialExtra(m, 'dissolve', false);
        expect(hasExtras(m)).toBe(false);
        // Off again: byte-identical to never having had one (the settings stay in memory only).
        expect(JSON.stringify(m.serialize())).toBe(before);
    });

    it('keeps the settings while off, so switching back on restores them', () => {
        const m = Material.Cel({});
        setMaterialExtra(m, 'clearcoat', true);
        applyExtraPreset(m, 'clearcoat', 'lacquer');
        setMaterialExtra(m, 'clearcoat', false);
        setMaterialExtra(m, 'clearcoat', true);
        expect(extraValues(m, 'clearcoat').coatRoughness).toBe(0.08);
    });

    it('reads an entry without on: true as off (an instance that switched its parent\'s extra off)', () => {
        const json = Material.PBR({}).serialize();
        json.extras = { subsurface: {}, clearcoat: { on: false, coatAmount: 1 }, wetness: { on: true } };
        const back = Material.parse(json);
        expect(isExtraOn(back, 'subsurface')).toBe(false);
        expect(isExtraOn(back, 'clearcoat')).toBe(false);
        expect(isExtraOn(back, 'wetness')).toBe(true);
        // ...and an entry carrying no settings takes the defaults for all of them.
        expect(extraValues(back, 'wetness').wetAmount).toBe(0.6);
    });

    it('clamps what it reads', () => {
        const json = Material.PBR({}).serialize();
        json.extras = { anisotropy: { on: true, anisoStrength: 4, anisoRotation: -90, anisoRadial: 'yes' },
                        subsurface: { on: true, sssColor: [2, -1, 'x'], sssPower: 0 } };
        const back = Material.parse(json);
        expect(extraValues(back, 'anisotropy')).toEqual({ anisoStrength: 1, anisoRotation: 270, anisoRadial: false });
        expect(extraValues(back, 'subsurface').sssColor).toEqual([2, 0, 0.22]);
        expect(extraValues(back, 'subsurface').sssPower).toBe(1);
    });

    it('keeps a PBR foliage material spelled as its type, and nothing in extras', () => {
        const m = Material.Foliage({}, undefined, FOLIAGE_STARTER);
        expect(isExtraOn(m, 'foliage')).toBe(true);
        const json = m.serialize();
        expect(json.type).toBe('foliage');
        expect('extras' in json).toBe(false);
        setMaterialExtra(m, 'foliage', false);
        expect(m.serialize().type).toBe('pbr');
        setMaterialExtra(m, 'foliage', true);
        expect(isFoliageMaterial(Material.parse(m.serialize()))).toBe(true);
    });

    it('has presets that set only its own settings', () => {
        for (const spec of EXTRAS) {
            const keys = new Set(spec.fields.map(f => f.key));
            const ids = new Set<string>();
            for (const p of spec.presets) {
                expect(ids.has(p.id), `${spec.id}.${p.id}`).toBe(false);
                ids.add(p.id);
                for (const k of Object.keys(p.options)) expect(keys.has(k), `${spec.id}.${p.id}.${k}`).toBe(true);
                const m = Material.PBR({});
                expect(applyExtraPreset(m, spec.id as ExtraId, p.id)).toBe(true);
            }
        }
        expect(extraSpec('subsurface').presets.map(p => p.id)).toEqual(['skin', 'wax', 'marble', 'jade', 'milk', 'soap', 'cream']);
    });

    it('marks the lighting extras, which need the G-buffer\'s extras target', () => {
        const lighting = EXTRAS.filter(e => e.group === 'lighting').reduce((a, e) => a | e.bit, 0);
        expect(lighting).toBe(LIGHTING_EXTRAS_MASK);
        const bits = EXTRAS.filter(e => e.id !== 'foliage').map(e => e.bit);
        expect(new Set(bits).size).toBe(bits.length);
        for (const b of bits) expect(b & (b - 1)).toBe(0);
    });

    it('is read and written by the skinned model\'s own material copy too', () => {
        // AnimatedModel re-implements material (de)serialization; without these a skinned mesh loses its extras.
        const source = readFileSync(join(__dirname, '../src/animation/animatedModel.ts'), 'utf-8');
        expect(source).toMatch(/parseExtras\(material, m\.extras\)/);
        expect(source).toMatch(/Object\.assign\(material, extrasJson\(mat\)\)/);
    });
});
