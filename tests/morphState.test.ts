import { describe, it, expect, beforeAll } from 'vitest';
import { mat4, quat } from 'gl-matrix';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { AnimatedModel, morphOnlyJoints, morphOnlySkin, type Animation } from '../src/animation/animatedModel';
import { morphTargetsFromDense } from '../src/animation/morphTargets';
import { MorphState, inBetweenGroups, isInBetweenName } from '../src/animation/morphState';
import { ModelNode, setMorphs } from '../src/core/scene/nodes/modelNode';
import { Node } from '../src/core/scene/nodes/node';
import { keyableProperties } from '../src/sequencer/keyable';
import { compilePropertyPath } from '../src/core/properties/propertyPath';

/**
 * A model's morph weights, by name: defaults < animation curves < held values (setMorph) < this frame's writes
 * (`morphs.set`, a Sequencer track), resolved once a frame; saved per placement; keyable as `morphs.<name>`; the
 * bounds grow by what the weights can move.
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

const morphs = () => {
    const jaw = new Float32Array(12); jaw[1 * 3 + 1] = -0.5;           // vertex 1 down by half a unit
    const smile = new Float32Array(12); smile[2 * 3] = 0.25;
    return morphTargetsFromDense(['jawOpen', 'smile'], [jaw, smile], null, 4);
};
const TALK: Animation = { name: 'Talk', samplers: [], channels: [], curves: [{ name: 'jawOpen', input: [0, 1], output: [0, 1], interpolation: 'LINEAR' }] };

function face(): ModelNode {
    const g = new Geometry([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [], [0, 0, 1, 0, 1, 1, 0, 1], undefined, undefined, [0, 1, 2, 0, 2, 3], true);
    const j = morphOnlyJoints(4);
    const model = new AnimatedModel(g, Material.PBR({}), morphOnlySkin(), j.jointIndices, j.jointWeights, [TALK]);
    model.morphTargets = morphs();
    model.morphDefaults = { smile: 0.2 };
    return new ModelNode('Face', model);
}

describe('MorphState', () => {
    it('resolves defaults < curves < held < this frame, and drops the frame writes', () => {
        const s = new MorphState();
        s.sync(morphs());
        expect(s.resolve({ smile: 0.2 }, null)).toBe(true);
        expect(Array.from(s.weights)).toEqual([0, expect.closeTo(0.2, 6)] as any);
        expect(s.resolve({ smile: 0.2 }, null)).toBe(false);            // nothing changed
        s.overrides.set('smile', 0.5);
        expect(s.resolve({ smile: 0.2 }, new Map([['smile', 0.3], ['jawOpen', 0.4]]))).toBe(true);
        expect(s.weightOf('smile')).toBeCloseTo(0.5, 6);
        expect(s.weightOf('jawOpen')).toBeCloseTo(0.4, 6);
        s.writeFrame('smile', 1, 5);
        s.resolve({}, null, 5);
        expect(s.weightOf('smile')).toBe(1);
        s.resolve({}, null, 6);                                         // the tick after: still live (written before its update)
        expect(s.weightOf('smile')).toBe(1);
        s.resolve({}, null, 7);
        expect(s.weightOf('smile')).toBe(0.5);                          // gone; the held value stays
        expect(s.weightOf('nothing')).toBe(0);
    });

    it('adds the drivers over the held value, kept within 0..1 unless the base went past', () => {
        const s = new MorphState();
        s.sync(morphs());
        s.drivers.set('jawOpen', 0.3);
        s.resolve({}, new Map([['jawOpen', 0.4]]));
        expect(s.weightOf('jawOpen')).toBeCloseTo(0.7, 6);              // the curve's 0.4 plus the driver's 0.3
        s.drivers.set('jawOpen', 0.9);
        s.resolve({}, new Map([['jawOpen', 0.4]]));
        expect(s.weightOf('jawOpen')).toBe(1);                          // capped at 1
        s.resolve({}, new Map([['jawOpen', 1.5]]));
        expect(s.weightOf('jawOpen')).toBe(1.5);                        // an authored 1.5 is not cut back
        s.overrides.set('smile', 0.2);
        s.drivers.set('smile', -0.5);
        s.resolve({}, null);
        expect(s.weightOf('smile')).toBe(0);                            // and not below 0
        s.drivers.clear();
        s.resolve({}, null);
        expect(s.weightOf('smile')).toBeCloseTo(0.2, 6);
    });

    it('keeps weights by name when the morphs are replaced', () => {
        const s = new MorphState();
        s.sync(morphs());
        s.overrides.set('smile', 0.7);
        s.resolve({}, null);
        const swapped = morphTargetsFromDense(['smile', 'blink'], [new Float32Array(12), new Float32Array(12)], null, 4);
        s.sync(swapped);
        expect(s.weightOf('smile')).toBeCloseTo(0.7, 6);
        expect(s.names).toEqual(['smile', 'blink']);
    });
});

describe('ModelNode morphs', () => {
    it('setMorph holds a value over the animation until cleared', () => {
        const node = face();
        node.animator!.playAnimationByName('Talk', true, false);
        node.animator!.seek(0.5);
        node.resolveMorphs();
        expect(node.getMorph('jawOpen')).toBeCloseTo(0.5, 5);
        expect(node.getMorph('smile')).toBeCloseTo(0.2, 6);
        node.setMorph('jawOpen', 0.9);
        expect(node.getMorph('jawOpen')).toBe(0.9);
        node.resolveMorphs();
        expect(node.morphState!.weightOf('jawOpen')).toBeCloseTo(0.9, 6);
        node.setMorph('jawOpen', null);
        node.resolveMorphs();
        expect(node.getMorph('jawOpen')).toBeCloseTo(0.5, 5);
        expect(node.morphNames).toEqual(['jawOpen', 'smile']);
    });

    it('morphs.set holds for this tick only; get reads what is drawn', () => {
        const node = face();
        node.morphs.set('smile', 0.6);
        expect(node.morphs.get('smile')).toBe(0.6);
        node.resolveMorphs();
        node.resolveMorphs();                                           // a second render of the same tick agrees
        expect(node.morphState!.weightOf('smile')).toBeCloseTo(0.6, 6);
        node.update(1 / 60, 0); node.update(1 / 60, 0);                // two ticks without a write
        node.resolveMorphs();
        expect(node.morphs.get('smile')).toBeCloseTo(0.2, 6);
        expect(node.morphs.has('smile')).toBe(true);
        expect(node.morphs.has('nope')).toBe(false);
        expect([...node.morphs.keys()]).toEqual(['jawOpen', 'smile']);
    });

    it('saves held values per placement, and reads them back', () => {
        const node = face();
        node.setMorph('smile', 0.75);
        const payload = (node as any)._serializePayload();
        expect(payload.morphOverrides).toEqual({ smile: 0.75 });
        expect((face() as any)._serializePayload().morphOverrides).toBeUndefined();
        const root = new Node('root');
        ModelNode.parse(root, { ...payload, name: 'Face', id: 'x', type: 'model', children: [] });
        const back = root.children[0] as ModelNode;
        expect(back.getMorph('smile')).toBe(0.75);
    });

    it('grows its bounds by what the weights can move', () => {
        const node = face();
        node.resolveMorphs();
        const before = node.getBoundingBox().min[1];
        node.setMorph('jawOpen', 1);
        node.resolveMorphs();
        expect(node.getBoundingBox().min[1]).toBeLessThan(before - 0.4);
    });

    it('setMorphs holds a value on every model under a node', () => {
        const root = new Node('Character');
        const a = face(), b = face();
        root.addChild(a); a.addChild(b);
        expect(setMorphs(root, 'smile', 1)).toBe(2);
        expect(b.getMorph('smile')).toBe(1);
    });
});

describe('morphs on a Sequencer track', () => {
    it('lists morphs.<name> as keyable and writes this frame through the path', () => {
        const node = face();
        node.resolveMorphs();
        const props = keyableProperties(node);
        const jaw = props.find(p => p.path === 'morphs.jawOpen')!;
        expect(jaw).toMatchObject({ valueType: 'number', value: 0 });
        const accessor = compilePropertyPath(node, 'morphs.jawOpen');
        accessor.set(0.4);
        node.resolveMorphs();
        expect(node.morphState!.weightOf('jawOpen')).toBeCloseTo(0.4, 6);
        node.update(1 / 60, 0); node.update(1 / 60, 0);                // the sequence stopped writing
        node.resolveMorphs();
        expect(node.morphState!.weightOf('jawOpen')).toBe(0);
    });
});

describe('in-between shapes', () => {
    const three = () => morphTargetsFromDense(['smile', 'smile@40', 'frown'],
        [new Float32Array(12), new Float32Array(12), new Float32Array(12)], null, 4);

    it('groups a morph with its in-betweens, and leaves a lone `@` name alone', () => {
        expect(inBetweenGroups(['smile', 'smile@40', 'smile@70', 'frown', 'x@50'])).toEqual([
            { final: 0, points: [{ k: 1, at: 0.4 }, { k: 2, at: 0.7 }] },
        ]);
        expect(isInBetweenName('smile@40', ['smile'])).toBe(true);
        expect(isInBetweenName('x@50', new Set(['smile']))).toBe(false);
    });

    it('spreads a morph’s weight over its shapes: up to the in-between, then on to the full shape', () => {
        const s = new MorphState();
        s.sync(three());
        const drawn = () => Array.from(s.drawnWeights).map(v => Math.round(v * 1000) / 1000);
        s.overrides.set('smile', 0.2); s.resolve({}, null);
        expect(drawn()).toEqual([0, 0.5, 0]);          // half-way to the in-between at 0.4
        s.overrides.set('smile', 0.4); s.resolve({}, null);
        expect(drawn()).toEqual([0, 1, 0]);
        s.overrides.set('smile', 0.7); s.resolve({}, null);
        expect(drawn()).toEqual([0.5, 0.5, 0]);        // half-way from the in-between to the full shape
        s.overrides.set('smile', 1); s.resolve({}, null);
        expect(drawn()).toEqual([1, 0, 0]);
        expect(s.weightOf('smile')).toBe(1);            // the weight set stays readable by name
    });

    it('draws the weights as they are when a mesh has no in-betweens', () => {
        const s = new MorphState();
        s.sync(morphs());
        expect(s.drawnWeights).toBe(s.weights);
    });

    it('adds bone-driven corrective weights like a face’s drivers', () => {
        const s = new MorphState();
        s.sync(morphs());
        s.correctives = new Map([['smile', 0.4]]);
        s.overrides.set('smile', 0.8);
        s.resolve({}, null);
        expect(s.weightOf('smile')).toBe(1);
        s.overrides.delete('smile');
        s.resolve({}, null);
        expect(s.weightOf('smile')).toBeCloseTo(0.4, 6);
    });
});
