import { describe, it, expect, beforeAll } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { AnimatedModel, morphOnlyJoints, morphOnlySkin } from '../src/animation/animatedModel';
import { morphTargetsFromDense } from '../src/animation/morphTargets';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { Node } from '../src/core/scene/nodes/node';
import { autoFaceProfile, FACE_CHANNELS } from '../src/animation/faceProfile';

/**
 * A face on a character's node drives the morph models under it by slot: what a script sets, faded; a living face's
 * blinks, the same on every part (head and lashes close together); where the eyes look; saved with the node.
 */

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

/** A quad model whose morphs are `names` (each moves vertex 0). */
function part(name: string, names: readonly string[]): ModelNode {
    const g = new Geometry([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [], [0, 0, 1, 0, 1, 1, 0, 1], undefined, undefined, [0, 1, 2, 0, 2, 3], true);
    const j = morphOnlyJoints(4);
    const model = new AnimatedModel(g, Material.PBR({}), morphOnlySkin(), j.jointIndices, j.jointWeights, []);
    model.morphTargets = morphTargetsFromDense([...names], names.map(() => { const d = new Float32Array(12); d[1] = 0.1; return d; }), null, 4);
    return new ModelNode(name, model);
}

function character() {
    const root = new Node('Character');
    const head = part('Head', FACE_CHANNELS);
    const lashes = part('Lashes', ['eyeBlinkLeft', 'eyeBlinkRight']);
    root.addChild(head); root.addChild(lashes);
    root.updateTransforms();
    root.faceProfile = autoFaceProfile([...FACE_CHANNELS])!;
    return { root, head, lashes };
}
const weight = (m: ModelNode, name: string) => { m.resolveMorphs(); return m.morphState!.weightOf(name); };

describe('FaceController', () => {
    it('fades a slot a script sets, through the profile, onto every model that has its morphs', () => {
        const { root, head, lashes } = character();
        root.face!.life.blink = false; root.face!.life.eyes = false;
        root.face!.set('blink', 1, 0.2);
        root.update(0.1, 0);
        expect(weight(head, 'eyeBlinkLeft')).toBeCloseTo(0.5, 5);
        expect(weight(lashes, 'eyeBlinkLeft')).toBeCloseTo(0.5, 5);
        root.update(0.1, 0);
        expect(weight(head, 'eyeBlinkRight')).toBeCloseTo(1, 5);
        root.face!.clear('blink', 0);
        root.update(0.016, 0);
        expect(weight(lashes, 'eyeBlinkRight')).toBe(0);
        expect(head.morphState!.drivers.size).toBe(0);
    });

    it('is found from any node of the character', () => {
        const { root, head } = character();
        expect(head.face).toBe(root.face);
        const above = new Node('Above'); above.addChild(root);
        expect(above.face).toBe(root.face);
    });

    it('blinks on its own where animation runs, every part together, and not in an authoring view', () => {
        const { root, head, lashes } = character();
        const seen: number[] = [];
        for (let i = 0; i < 60 * 8; i++) {
            root.update(1 / 60, 0);
            const h = weight(head, 'eyeBlinkLeft'), l = weight(lashes, 'eyeBlinkLeft');
            expect(h).toBeCloseTo(l, 6);
            seen.push(h);
        }
        expect(Math.max(...seen)).toBeGreaterThan(0.9);                       // it blinked, shut
        expect(seen.filter(v => v === 0).length).toBeGreaterThan(seen.length * 0.8); // and mostly had its eyes open

        const authoring = character();
        (authoring.root as any)._scene = { animationsEnabled: false };
        for (let i = 0; i < 60 * 8; i++) authoring.root.update(1 / 60, 0);
        expect(weight(authoring.head, 'eyeBlinkLeft')).toBe(0);
    });

    it('looks toward a target on its left, and ahead again when let go', () => {
        const { root, head } = character();
        root.face!.life.blink = false;
        const target = new Node('Target'); target.setPosition([5, 0, 5]); target.updateTransforms();
        root.face!.lookAt(target);
        for (let i = 0; i < 60; i++) root.update(1 / 60, 0);
        expect(weight(head, 'eyeLookOutLeft')).toBeGreaterThan(0.6);         // its left eye turns out, to its left
        expect(weight(head, 'eyeLookInRight')).toBeGreaterThan(0.6);
        expect(weight(head, 'eyeLookOutRight')).toBe(0);
        root.face!.lookAt(null);
        root.face!.life.eyes = false;
        for (let i = 0; i < 30; i++) root.update(1 / 60, 0);
        expect(weight(head, 'eyeLookOutLeft')).toBe(0);
    });

    it('is saved with its node, and taking the profile away takes its weights off', async () => {
        const { root, head } = character();
        root.face!.life.blink = false; root.face!.life.eyes = false;
        root.face!.set('jawOpen', 1, 0);
        root.update(0.016, 0);
        expect(weight(head, 'jawOpen')).toBe(1);
        const json = await root.serialize();
        expect(json.face.slots.jawOpen.morphs).toEqual([['jawOpen', 1]]);
        root.faceProfile = null;
        expect(weight(head, 'jawOpen')).toBe(0);
        expect(root.face).toBeNull();
    });
});
