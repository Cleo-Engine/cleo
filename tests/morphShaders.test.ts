import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { morphLayouts, geometryAttributesFor, MORPH_RESULT_STRIDE } from '../src/graphics/rhi/vertexLayouts';

/**
 * Morphs reach every skinned vertex stage: each reads this frame's morph result as a vertex input (slot 3, the
 * velocity programs last frame's at 4), added before skinning, and a mesh without morphs binds zeros. A skinned
 * stage that forgot it would draw a talking face's shadow (or its motion) with a closed mouth.
 */

const ROOT = join(__dirname, '../src/graphics/shaders/wgsl');
const wgslFiles = (): { name: string; source: string }[] => {
    const out: { name: string; source: string }[] = [];
    for (const dir of [ROOT, join(ROOT, 'chunks')])
        for (const f of readdirSync(dir)) if (f.endsWith('.wgsl')) out.push({ name: f, source: readFileSync(join(dir, f), 'utf8') });
    return out;
};

describe('morphs in the skinned vertex stages', () => {
    it('every stage that skins (declares bone ids) reads the morph result', () => {
        const skinning = wgslFiles().filter(f => /@location\(\d+\)\s+boneIds/.test(f.source));
        expect(skinning.length).toBeGreaterThanOrEqual(8);
        for (const f of skinning) expect(f.source, f.name).toMatch(/@location\(\d+\)\s+morphPosition: vec3<f32>/);
    });

    it('the velocity stages also read last frame’s', () => {
        for (const f of wgslFiles().filter(f => f.name.startsWith('objectVelocity') && /boneIds/.test(f.source)))
            expect(f.source, f.name).toMatch(/prevMorphPosition/);
    });

    it('morph inputs never collide with another location in their stage', () => {
        for (const f of wgslFiles()) {
            for (const fn of f.source.split('@vertex').slice(1)) {
                const head = fn.slice(0, fn.indexOf('{'));
                if (!/morphPosition/.test(head)) continue;
                // Count per preprocessor branch is beyond this check; the Basic/lit branches of the tint caster
                // differ, so only stages without #if are checked here.
                if (/#if/.test(head)) continue;
                const locations = [...head.matchAll(/@location\((\d+)\)/g)].map(m => Number(m[1]));
                expect(new Set(locations).size, f.name).toBe(locations.length);
            }
        }
    });
});

describe('morph vertex layouts', () => {
    it('lays the morph result out at the locations a program declares', () => {
        const lit = morphLayouts([{ name: 'a_position', location: 0 }, { name: 'a_morphPosition', location: 7 }, { name: 'a_morphNormal', location: 8 }]);
        expect(lit).toHaveLength(1);
        expect(lit[0].arrayStride).toBe(MORPH_RESULT_STRIDE);
        expect(lit[0].attributes.map(a => [a.shaderLocation, a.offset])).toEqual([[7, 0], [8, 12]]);
        const velocity = morphLayouts([{ name: 'a_morphPosition', location: 4 }, { name: 'a_prevMorphPosition', location: 5 }]);
        expect(velocity).toHaveLength(2);
        expect(velocity[1].attributes[0]).toMatchObject({ shaderLocation: 5, offset: 0 });
        expect(morphLayouts([{ name: 'a_position', location: 0 }])).toEqual([]);
    });

    it('never packs a morph input into the interleaved model vertex', () => {
        expect(geometryAttributesFor([{ name: 'a_position' }, { name: 'a_morphPosition' }, { name: 'a_morphNormal' }])).toEqual(['position']);
    });
});
