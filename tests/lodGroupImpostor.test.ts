import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { vec3 } from 'gl-matrix';
import './helpers/features';
import { Node } from '../src/core/scene/nodes/node';
import { LodGroupNode, parseLodImpostor, type LodImpostor } from '../src/core/scene/nodes/lodGroupNode';
import { lodImpostorKey, packLodImpostors, sameMatrices } from '../src/graphics/render/lodImpostors';

// A placed model that came with an octahedral impostor (Cleo Creator's trees) draws it past its distance in place
// of every mesh level, as a foliage layer draws its far plants. The group hides its levels there, with the levels'
// hysteresis, and only when this engine draws impostors (the Landscape feature's foliage passes).

const imp: LodImpostor = { distance: 50, textureId: 'tree__impostor', normalId: 'tree__impostor_n', info: { frames: 8, radius: 6, center: [0, 5, 0] } };

function group(): { lod: LodGroupNode; levels: Node[] } {
    const lod = new LodGroupNode('tree');
    lod.distances = [0, 10, 20];
    lod.impostor = { ...imp };
    const levels = [new Node('LOD0'), new Node('LOD1'), new Node('LOD2')];
    for (const level of levels) lod.addChild(level);
    return { lod, levels };
}
const shown = (levels: Node[]) => levels.map(l => l.visible);
const at = (z: number) => vec3.fromValues(0, 0, z);

describe('an LOD group with an impostor', () => {
    let before = false;
    beforeEach(() => { before = LodGroupNode.impostorsDrawn; LodGroupNode.impostorsDrawn = true; });
    afterEach(() => { LodGroupNode.impostorsDrawn = before; });

    it('hides every level past the impostor distance, and shows them again only inside 0.9 of it', () => {
        const { lod, levels } = group();
        lod.updateLod(at(30));
        expect(shown(levels)).toEqual([false, false, true]);
        expect(lod.impostorActive).toBe(false);
        lod.updateLod(at(60));
        expect(shown(levels)).toEqual([false, false, false]);
        expect(lod.impostorActive).toBe(true);
        // Inside the distance but not yet inside the hysteresis: still the impostor.
        lod.updateLod(at(48));
        expect(lod.impostorActive).toBe(true);
        lod.updateLod(at(40));
        expect(lod.impostorActive).toBe(false);
        expect(shown(levels)).toEqual([false, false, true]);
    });

    it('draws nothing past the cull distance, impostor included', () => {
        const { lod, levels } = group();
        lod.cullDistance = 80;
        lod.updateLod(at(100));
        expect(shown(levels)).toEqual([false, false, false]);
        expect(lod.impostorActive).toBe(false);
    });

    it('keeps its last level where no impostor is drawn (a game without the Landscape feature)', () => {
        LodGroupNode.impostorsDrawn = false;
        const { lod, levels } = group();
        lod.updateLod(at(60));
        expect(lod.impostorActive).toBe(false);
        expect(shown(levels)).toEqual([false, false, true]);
    });

    it('serializes its impostor and reads it back, and reads none from a group saved without one', async () => {
        const { lod } = group();
        const json = await lod.serialize();
        expect(json.impostor).toEqual({ distance: 50, textureId: 'tree__impostor', normalId: 'tree__impostor_n', info: { frames: 8, radius: 6, center: [0, 5, 0] } });
        expect(parseLodImpostor(json.impostor)).toEqual(imp);
        const plain = new LodGroupNode('rock');
        expect((await plain.serialize()).impostor).toBeUndefined();
        expect(parseLodImpostor(undefined)).toBeNull();
        expect(parseLodImpostor({ ...json.impostor, normalId: '' })).toBeNull();
    });
});

describe('impostor batches', () => {
    it('pack the groups sharing an atlas into one run of matrices, in order', () => {
        const m = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
        const other: LodImpostor = { ...imp, textureId: 'pine__impostor' };
        const packed = packLodImpostors([{ impostor: imp, matrix: m(1) }, { impostor: other, matrix: m(2) }, { impostor: { ...imp }, matrix: m(3) }]);
        expect([...packed.keys()]).toEqual([lodImpostorKey(imp), lodImpostorKey(other)]);
        const first = packed.get(lodImpostorKey(imp))!;
        expect(first.count).toBe(2);
        expect([first.matrices[12], first.matrices[28]]).toEqual([1, 3]);
        expect(sameMatrices(first.matrices, new Float32Array(first.matrices))).toBe(true);
        expect(sameMatrices(null, first.matrices)).toBe(false);
    });

    it('keep groups captured differently apart', () => {
        const wider: LodImpostor = { ...imp, info: { ...imp.info, radius: 7 } };
        expect(lodImpostorKey(wider)).not.toBe(lodImpostorKey(imp));
    });
});
