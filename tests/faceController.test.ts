import { describe, it, expect, beforeAll } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { AnimatedModel, morphOnlyJoints, morphOnlySkin, type Skin } from '../src/animation/animatedModel';
import { morphTargetsFromDense } from '../src/animation/morphTargets';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { Node } from '../src/core/scene/nodes/node';
import { autoFaceProfile, FACE_CHANNELS, type FaceProfile } from '../src/animation/faceProfile';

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

    it('holds a slot for its placement, under what scripts set, saved with its node', async () => {
        const { root, head } = character();
        root.face!.life.blink = false; root.face!.life.eyes = false;
        root.face!.hold('jawOpen', 0.4);
        root.update(0.016, 0);
        expect(weight(head, 'jawOpen')).toBeCloseTo(0.4, 6);
        root.face!.set('jawOpen', 0.3, 0);
        root.update(0.016, 0);
        expect(weight(head, 'jawOpen')).toBeCloseTo(0.7, 6);
        const json = await root.serialize();
        expect(json.faceHeld).toEqual({ jawOpen: 0.4 });
        const scene = new Node('Scene');
        Node.parse(scene, { ...json, children: [] });
        expect(scene.children[0].face!.held.get('jawOpen')).toBeCloseTo(0.4, 6);
        root.face!.hold('jawOpen', null);
        expect((await root.serialize()).faceHeld).toBeUndefined();
    });
});

/**
 * A look turns the head part of the way and the eye bones the rest, whatever way the rig's own bone axes point: the
 * face looks along the model's +Z at rest. A rig here: hips, neck, a head rolled 90 degrees in its bind, two eyes
 * pitched in theirs, and a lid bone the eyes are not.
 */
describe('FaceController on bones', () => {
    const BONES: [string, string | null, [number, number, number], quat][] = [
        ['Hips', null, [0, 1, 0], quat.create()],
        ['Neck', 'Hips', [0, 1.5, 0], quat.create()],
        ['Head', 'Neck', [0, 1.6, 0], quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2)],
        ['Eye_L', 'Head', [0.03, 1.7, 0.08], quat.setAxisAngle(quat.create(), [1, 0, 0], -Math.PI / 2)],
        ['Eye_R', 'Head', [-0.03, 1.7, 0.08], quat.setAxisAngle(quat.create(), [1, 0, 0], -Math.PI / 2)],
        ['Eyelid_L', 'Head', [0.03, 1.72, 0.09], quat.create()],
    ];
    const index = (name: string) => BONES.findIndex(b => b[0] === name);

    function rig(): { root: Node; body: ModelNode; restOf: (bone: string) => mat4 } {
        const globals = BONES.map(([, , p, r]) => mat4.fromRotationTranslation(mat4.create(), r, p));
        const nodeParents = new Map<number, number>(), nodeTransforms = new Map<number, mat4>(), nodeNames = new Map<number, string>();
        const joints = BONES.map(([name, parent], i) => {
            const p = parent ? index(parent) : -1;
            nodeTransforms.set(i, p >= 0 ? mat4.multiply(mat4.create(), mat4.invert(mat4.create(), globals[p]), globals[i]) : mat4.clone(globals[i]));
            nodeNames.set(i, name);
            if (p >= 0) nodeParents.set(i, p);
            return { nodeIndex: i, inverseBindMatrix: mat4.invert(mat4.create(), globals[i]), ...(p >= 0 ? { parentIndex: p } : {}) };
        });
        const skin: Skin = { joints, nodeParents, nodeTransforms, nodeNames, skeleton: 0 };
        const model = Object.create(AnimatedModel.prototype) as AnimatedModel;
        Object.assign(model, { _skin: skin, _animations: [], _materials: [], _submeshes: [], skinnedCloth: null });
        const body = new ModelNode('Body', model);
        const root = new Node('Character');
        root.addChild(body);
        root.updateTransforms();
        body.animator!.update(0);
        return { root, body, restOf: bone => globals[index(bone)] };
    }

    /** Where a bone's turn since rest points the face's ahead (+Z), and its yaw and pitch, degrees. */
    function facing(body: ModelNode, restOf: (bone: string) => mat4, bone: string) {
        const now = body.animator!.getJointModelMatrix(index(bone))!;
        const turn = mat4.multiply(mat4.create(), now, mat4.invert(mat4.create(), restOf(bone)));
        const ahead = vec3.normalize(vec3.create(), vec3.transformMat4(vec3.create(), [0, 0, 1], mat4.fromRotationTranslation(mat4.create(), mat4.getRotation(quat.create(), turn), [0, 0, 0])));
        return { ahead, yaw: Math.atan2(ahead[0], ahead[2]) * 180 / Math.PI, pitch: Math.asin(ahead[1]) * 180 / Math.PI };
    }

    function run(root: Node, body: ModelNode, seconds: number) {
        for (let i = 0; i < seconds * 60; i++) { root.update(1 / 60, 0); body.animator!.update(1 / 60); }
    }

    function face(root: Node, profile: Partial<FaceProfile> = {}) {
        root.faceProfile = { version: 1, slots: {}, ...profile };
        root.face!.life.blink = false; root.face!.life.eyes = false;
        return root.face!;
    }

    it('turns the head part of the way and the eyes the rest, toward a target on its left and up', () => {
        const { root, body, restOf } = rig();
        const target = new Node('Target'); target.setPosition([4, 3.7, 4]); target.updateTransforms();
        face(root).lookAt(target);
        run(root, body, 2);
        const head = facing(body, restOf, 'Head');
        const eye = facing(body, restOf, 'Eye_L');
        // The head takes its share (0.35 of 45 degrees, of the pitch too); held there, never fed back into itself.
        expect(head.yaw).toBeCloseTo(45 * 0.35, 0);
        expect(head.pitch).toBeGreaterThan(5);
        run(root, body, 2);
        expect(facing(body, restOf, 'Head').yaw).toBeCloseTo(45 * 0.35, 0);
        // The eyes look straight at the target from where they are.
        const eyes = vec3.transformMat4(vec3.create(), [0, 0, 0], body.animator!.getJointModelMatrix(index('Eye_L'))!);
        const toward = vec3.normalize(vec3.create(), vec3.subtract(vec3.create(), [4, 3.7, 4], eyes));
        expect(vec3.dot(eye.ahead, toward)).toBeGreaterThan(Math.cos(1.5 * Math.PI / 180));
        expect(facing(body, restOf, 'Eye_R').yaw).toBeCloseTo(eye.yaw, 0);
        // The lid is no eye: it turns only with the head.
        expect(facing(body, restOf, 'Eyelid_L').yaw).toBeCloseTo(head.yaw, 1);
    });

    it('lets go when told to look ahead, and in an authoring view', () => {
        const { root, body, restOf } = rig();
        const f = face(root);
        f.lookAt([-4, 1.7, 4]);
        run(root, body, 1);
        expect(facing(body, restOf, 'Eye_R').yaw).toBeLessThan(-30);
        f.lookAt(null);
        run(root, body, 4);
        expect(Math.abs(facing(body, restOf, 'Head').yaw)).toBeLessThan(0.01);
        expect(Math.abs(facing(body, restOf, 'Eye_R').yaw)).toBeLessThan(0.01);
        expect((body.animator as any)._faceTurns).toBeNull();

        f.lookAt([-4, 1.7, 4]);
        run(root, body, 1);
        (root as any)._scene = { animationsEnabled: false };
        run(root, body, 0.1);
        expect((body.animator as any)._faceTurns).toBeNull();
    });

    it('turns no eye bones when its gaze is the morphs, and no head when it follows none', () => {
        const { root, body, restOf } = rig();
        face(root, { gaze: 'morphs', headFollow: 0 }).lookAt([4, 1.7, 4]);
        run(root, body, 1);
        expect(Math.abs(facing(body, restOf, 'Head').yaw)).toBeLessThan(0.01);
        expect(Math.abs(facing(body, restOf, 'Eye_L').yaw)).toBeLessThan(0.01);
    });

    it('takes its bones by name where the names do not say', () => {
        const { root, body, restOf } = rig();
        face(root, { headFollow: 0, bones: { eyeLeft: 'Eyelid_L' } }).lookAt([4, 1.7, 4]);
        run(root, body, 1);
        expect(facing(body, restOf, 'Eyelid_L').yaw).toBeGreaterThan(20);
        expect(Math.abs(facing(body, restOf, 'Eye_L').yaw)).toBeLessThan(0.01);
    });
});
