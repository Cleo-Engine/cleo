import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { AnimatedModel, morphOnlyJoints, morphOnlySkin, type Animation, type AnimationCurve, type Skin } from '../src/animation/animatedModel';
import { morphTargetsFromDense } from '../src/animation/morphTargets';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { Node } from '../src/core/scene/nodes/node';
import { FaceNode } from '../src/core/scene/nodes/faceNode';
import { FACE_CHANNELS } from '../src/animation/face/faceControls';
import { faceLibrary } from '../src/animation/face/faceLibrary';
import type { FaceDef } from '../src/animation/face/faceDef';
import { keyableProperties } from '../src/sequencer/keyable';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';

/**
 * A Face node drives every model under its parent, by name, as one face: a head, a beard beside it and the lashes
 * move together whatever model each came from; a nearer Face node keeps its own; the face is the node's asset, the
 * one its models link, or the Standard face made from their morph names. Clips' control curves are consumed by the
 * face and the rest are shared with every part; scripts, held controls, face clips, speech, the Sequencer and the
 * living face mix in layers; poses move bones; a look turns the head and eyes.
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
afterEach(() => faceLibrary.set([]));

const curve = (name: string, input: number[], output: number[]): AnimationCurve => ({ name, input, output, interpolation: 'LINEAR' });

/** A quad model whose morphs are `names` (each moves vertex 0), with `clips`. */
function part(name: string, names: readonly string[], clips: Animation[] = []): ModelNode {
    const g = new Geometry([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [], [0, 0, 1, 0, 1, 1, 0, 1], undefined, undefined, [0, 1, 2, 0, 2, 3], true);
    const j = morphOnlyJoints(4);
    const model = new AnimatedModel(g, Material.PBR({}), morphOnlySkin(), j.jointIndices, j.jointWeights, clips);
    model.morphTargets = morphTargetsFromDense([...names], names.map(() => { const d = new Float32Array(12); d[1] = 0.1; return d; }), null, 4);
    return new ModelNode(name, model);
}

/** A character: a head with the standard channels, a beard with a jaw, lashes with blinks, and its Face node. */
function character(headClips: Animation[] = []) {
    const root = new Node('Character');
    const head = part('Head', [...FACE_CHANNELS, 'Grin'], headClips);
    const beard = part('Beard', ['jawOpen', 'Beard_Bristle']);
    const lashes = part('Lashes', ['eyeBlinkLeft', 'eyeBlinkRight']);
    const face = new FaceNode('Face');
    root.addChild(head); root.addChild(beard); root.addChild(lashes); root.addChild(face);
    root.updateTransforms();
    return { root, head, beard, lashes, face, ctl: face.controller };
}
const weight = (m: ModelNode, name: string) => { m.resolveMorphs(); return m.morphState!.weightOf(name); };
/** One frame for every animator and then every face, as a scene does (`alive`: animation runs). */
function frame(root: Node, dt = 1 / 60, alive = false) {
    const walk = (n: Node) => { if (n instanceof ModelNode && n.animator) n.animator.update(dt); n.children.forEach(walk); };
    walk(root);
    const faces = (n: Node): FaceNode[] => [...(n instanceof FaceNode ? [n] : []), ...n.children.flatMap(faces)];
    for (const f of faces(root)) f.controller.update(dt, alive);
}
const face = (id: string, controls: FaceDef['controls'], extra: Partial<FaceDef> = {}): FaceDef => ({ version: 2, id, name: id, controls, ...extra });

describe('a Face node over a composed character', () => {
    it('moves every part with the morph, whatever model it came from, and is found from any of them', () => {
        const { root, head, beard, lashes, ctl } = character();
        ctl.set('jawOpen', 1, 0);
        frame(root);
        expect(weight(head, 'jawOpen')).toBe(1);
        expect(weight(beard, 'jawOpen')).toBe(1);
        // The Standard face makes a blink from the channels: head and lashes close together.
        ctl.set('blink', 0.5, 0);
        frame(root);
        expect(weight(head, 'eyeBlinkLeft')).toBeCloseTo(0.5);
        expect(weight(lashes, 'eyeBlinkLeft')).toBeCloseTo(0.5);
        expect(head.face).toBe(ctl);
        expect(root.face).toBe(ctl);
    });

    it('leaves a nearer face its own models, and only the first Face node under a parent drives it', () => {
        const { root, head, ctl } = character();
        const pet = new Node('Pet');
        const petHead = part('PetHead', ['jawOpen']);
        const petFace = new FaceNode('Face');
        pet.addChild(petHead); pet.addChild(petFace); root.addChild(pet);
        const second = new FaceNode('Face 2');
        root.addChild(second);
        root.updateTransforms();
        ctl.set('jawOpen', 1, 0);
        frame(root);
        expect(weight(head, 'jawOpen')).toBe(1);
        expect(weight(petHead, 'jawOpen')).toBe(0);
        expect(petHead.face).toBe(petFace.controller);
        expect(ctl.active).toBe(true);
        expect(second.controller.active).toBe(false);
        expect(ctl.report().morphModels).toEqual(['Head', 'Beard', 'Lashes']);
    });

    it('uses its own asset, else the face its models link, else the Standard face', () => {
        faceLibrary.set([face('npc', { happy: { morphs: [['Grin', 1]] } }), face('other', { happy: { morphs: [['mouthSmileLeft', 1]] } })]);
        const { root, head, face: node, ctl } = character();
        ctl.set('happy', 1, 0);
        frame(root);
        expect(ctl.asset).toBe('standard');
        expect(weight(head, 'Grin')).toBe(0);
        expect(weight(head, 'mouthSmileLeft')).toBeCloseTo(0.8);       // from the channels
        head.faceAsset = 'npc';
        ctl.rescan();
        frame(root);
        expect(ctl.asset).toBe('npc');
        expect(weight(head, 'Grin')).toBe(1);
        node.asset = 'other';
        frame(root);
        expect(ctl.asset).toBe('other');
        expect(weight(head, 'Grin')).toBe(0);
        expect(weight(head, 'mouthSmileLeft')).toBe(1);
        // An asset the library lost: the Standard face, rather than none.
        node.asset = 'gone';
        frame(root);
        expect(ctl.asset).toBe('standard');
    });

    it('follows an edit to its face at once', () => {
        faceLibrary.set([face('npc', { happy: { morphs: [['Grin', 0.5]] } })]);
        const { root, head, face: node, ctl } = character();
        node.asset = 'npc';
        ctl.set('happy', 1, 0);
        frame(root);
        expect(weight(head, 'Grin')).toBe(0.5);
        faceLibrary.upsert(face('npc', { happy: { morphs: [['Grin', 1]] } }));
        frame(root);
        expect(weight(head, 'Grin')).toBe(1);
    });
});

describe('curves', () => {
    it('consumes the control curves a clip plays and shares the rest with every part', () => {
        const talk: Animation = { name: 'Talk', samplers: [], channels: [], curves: [curve('jawOpen', [0, 1], [0.4, 0.4]), curve('Beard_Bristle', [0, 1], [0.7, 0.7])] };
        const { root, head, beard } = character([talk]);
        head.animator!.playAnimationByName('Talk', true, false);
        frame(root); frame(root);
        // Made by the face (not also played raw on the head, which would double it), on every part.
        expect(weight(head, 'jawOpen')).toBeCloseTo(0.4);
        expect(weight(beard, 'jawOpen')).toBeCloseTo(0.4);
        // Not a control: shared, so the beard follows a clip only the head plays.
        expect(weight(beard, 'Beard_Bristle')).toBeCloseTo(0.7);
    });

    it('plays a clip of control curves on the face, over the animation, and fades it when it ends', () => {
        const smile: Animation = { name: 'Smile', samplers: [], channels: [], curves: [curve('happy', [0, 0.5], [1, 1])] };
        // A model plays its first clip on its own: an idle one first, so only the face plays the smile.
        const { root, head, ctl } = character([{ name: 'Idle', samplers: [], channels: [] }, smile]);
        frame(root);
        expect(ctl.play('Missing')).toBe(false);
        expect(ctl.play('Smile', { fade: 0 })).toBe(true);
        frame(root);
        expect(weight(head, 'mouthSmileLeft')).toBeCloseTo(0.8);
        for (let i = 0; i < 60; i++) frame(root);
        expect(ctl.playing).toEqual([]);
        expect(weight(head, 'mouthSmileLeft')).toBe(0);
    });
});

describe('mixing', () => {
    it('adds held controls under a script\'s, and a Sequencer write goes over both for its frame', () => {
        const { root, head, face: node, ctl } = character();
        ctl.hold('jawOpen', 0.3);
        ctl.set('jawOpen', 0.2, 0);
        frame(root);
        expect(weight(head, 'jawOpen')).toBeCloseTo(0.5);
        node.controls.set('jawOpen', 0.9);
        frame(root);
        expect(weight(head, 'jawOpen')).toBeCloseTo(0.9);
        frame(root); frame(root);
        expect(weight(head, 'jawOpen')).toBeCloseTo(0.5);
        expect(node.controls.has('jawOpen')).toBe(true);
        expect(node.controls.get('jawOpen')).toBeCloseTo(0.5);
    });

    it('lets an expression hold back the blinks: blocked past half, blended below', () => {
        faceLibrary.set([face('f', {
            blink: { morphs: [['eyeBlinkLeft', 1]] },
            shocked: { morphs: [['eyeWideLeft', 1]], overrides: { blink: 'block' } },
            sleepy: { morphs: [['eyeSquintLeft', 1]], overrides: { blink: 'blend' } },
        })]);
        const run = (control: string, w: number) => {
            const { root, head, face: node, ctl } = character();
            node.asset = 'f';
            ctl.set(control, w, 0);
            let most = 0;
            for (let i = 0; i < 60 * 8; i++) { frame(root, 1 / 60, true); most = Math.max(most, weight(head, 'eyeBlinkLeft')); }
            return most;
        };
        expect(run('shocked', 1)).toBe(0);
        expect(run('sleepy', 0.5)).toBeCloseTo(0.5, 1);
        expect(run('sleepy', 0)).toBeGreaterThan(0.9);
    });

    it('eases the mouth back under speech and adds the visemes', () => {
        const { root, head, ctl } = character();
        ctl.set('jawOpen', 1, 0);
        ctl.setSpeech(new Map([['viseme_U', 1]]));
        frame(root);
        // jawOpen 1 eased back by 0.8, plus the viseme's own 0.2 of jaw.
        expect(weight(head, 'jawOpen')).toBeCloseTo(0.4, 5);
        expect(weight(head, 'mouthPucker')).toBeCloseTo(0.9);
        ctl.setSpeech(null);
        frame(root);
        expect(weight(head, 'jawOpen')).toBe(1);
    });
});

describe('life', () => {
    it('blinks every part together where animation runs, and not in an authoring view', () => {
        const { root, head, lashes } = character();
        const seen: number[] = [];
        for (let i = 0; i < 60 * 8; i++) {
            frame(root, 1 / 60, true);
            const h = weight(head, 'eyeBlinkLeft'), l = weight(lashes, 'eyeBlinkLeft');
            expect(h).toBeCloseTo(l, 6);
            seen.push(h);
        }
        expect(Math.max(...seen)).toBeGreaterThan(0.9);
        expect(seen.filter(v => v === 0).length).toBeGreaterThan(seen.length * 0.8);
        const still = character();
        for (let i = 0; i < 60 * 8; i++) frame(still.root, 1 / 60, false);
        expect(weight(still.head, 'eyeBlinkLeft')).toBe(0);
    });

    it('turns its blinking off for one character from its node', () => {
        const { root, head, face: node } = character();
        node.blink = false;
        let most = 0;
        for (let i = 0; i < 60 * 8; i++) { frame(root, 1 / 60, true); most = Math.max(most, weight(head, 'eyeBlinkLeft')); }
        expect(most).toBe(0);
    });

    it('looks with the look controls on a head without eye bones', () => {
        const { root, head, ctl } = character();
        ctl.life.blink = false;
        ctl.lookAt([5, 0, 5]);
        for (let i = 0; i < 60; i++) frame(root, 1 / 60, true);
        expect(weight(head, 'eyeLookOutLeft')).toBeGreaterThan(0.6);
        expect(weight(head, 'eyeLookInRight')).toBeGreaterThan(0.6);
        expect(weight(head, 'eyeLookOutRight')).toBe(0);
    });
});

describe('saving, and letting go', () => {
    it('saves its asset, its say over life and the held controls, and reads them back', async () => {
        const { face: node, ctl } = character();
        node.asset = 'npc'; node.eyeMovement = false;
        ctl.hold('happy', 0.4);
        const json = await node.serialize();
        expect(json.type).toBe('face');
        expect(json.face).toEqual({ asset: 'npc', eyeMovement: false, held: { happy: 0.4 } });
        const scene = new Node('Scene');
        parseNodeJson(scene, json);
        const back = scene.children[0] as FaceNode;
        expect(back).toBeInstanceOf(FaceNode);
        expect(back.asset).toBe('npc');
        expect(back.blink).toBeNull();
        expect(back.controller.held.get('happy')).toBe(0.4);
    });

    it('takes its weights off when it leaves, and a model leaving its scope loses them', () => {
        const { root, head, beard, face: node, ctl } = character();
        root.scene = { animationsEnabled: false, cancelTimers() {}, saveState: { participants: new Set() } } as any;
        ctl.set('jawOpen', 1, 0);
        frame(root);
        root.removeChild(beard);
        ctl.rescan();
        frame(root);
        expect(weight(beard, 'jawOpen')).toBe(0);
        root.removeChild(node);
        expect(weight(head, 'jawOpen')).toBe(0);
        expect(head.morphState!.consumed).toBeNull();
    });

    it('lists its controls as Sequencer paths', () => {
        const { root, face: node } = character();
        frame(root);
        const paths = keyableProperties(node).map(k => k.path);
        expect(paths).toContain('controls.jawOpen');
        expect(paths).toContain('controls.happy');
    });
});

/**
 * Bones: a face's poses move bones under the animation (a jaw), and a look turns the head part of the way and the
 * eye bones the rest, whatever way the rig's own bone axes point.
 */
describe('a face on bones', () => {
    const BONES: [string, string | null, [number, number, number], quat][] = [
        ['Hips', null, [0, 1, 0], quat.create()],
        ['Neck', 'Hips', [0, 1.5, 0], quat.create()],
        ['Head', 'Neck', [0, 1.6, 0], quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2)],
        ['Jaw', 'Head', [0, 1.62, 0.03], quat.create()],
        ['Eye_L', 'Head', [0.03, 1.7, 0.08], quat.setAxisAngle(quat.create(), [1, 0, 0], -Math.PI / 2)],
        ['Eye_R', 'Head', [-0.03, 1.7, 0.08], quat.setAxisAngle(quat.create(), [1, 0, 0], -Math.PI / 2)],
        ['Eyelid_L', 'Head', [0.03, 1.72, 0.09], quat.create()],
    ];
    const index = (name: string) => BONES.findIndex(b => b[0] === name);

    function rig() {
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
        const node = new FaceNode('Face');
        root.addChild(body); root.addChild(node);
        root.updateTransforms();
        body.animator!.update(0);
        return { root, body, node, ctl: node.controller, restOf: (bone: string) => globals[index(bone)] };
    }

    function facing(body: ModelNode, restOf: (bone: string) => mat4, bone: string) {
        const now = body.animator!.getJointModelMatrix(index(bone))!;
        const turn = mat4.multiply(mat4.create(), now, mat4.invert(mat4.create(), restOf(bone)));
        const ahead = vec3.normalize(vec3.create(), vec3.transformQuat(vec3.create(), [0, 0, 1], mat4.getRotation(quat.create(), turn)));
        return { ahead, yaw: Math.atan2(ahead[0], ahead[2]) * 180 / Math.PI, pitch: Math.asin(ahead[1]) * 180 / Math.PI };
    }

    function run(root: Node, seconds: number) {
        for (let i = 0; i < seconds * 60; i++) frame(root, 1 / 60, true);
    }

    it('poses a bone a control binds, over the animation', () => {
        const turn = quat.setAxisAngle(quat.create(), [1, 0, 0], 20 * Math.PI / 180);
        faceLibrary.set([face('jaw', { jawOpen: { poses: [{ bones: [{ bone: 'Jaw', rotation: [...turn] as [number, number, number, number] }], weight: 1 }] } })]);
        const { root, body, node, ctl, restOf } = rig();
        node.asset = 'jaw';
        ctl.set('jawOpen', 0.5, 0);
        frame(root); frame(root);
        const now = body.animator!.getJointModelMatrix(index('Jaw'))!;
        const delta = mat4.multiply(mat4.create(), now, mat4.invert(mat4.create(), restOf('Jaw')));
        expect(quat.getAxisAngle(vec3.create(), mat4.getRotation(quat.create(), delta)) * 180 / Math.PI).toBeCloseTo(10, 1);
        ctl.clear('jawOpen', 0);
        frame(root); frame(root);
        expect((body.animator as any)._faceOffsets).toBeNull();
    });

    it('turns the head part of the way and the eyes the rest, toward a target on its left and up', () => {
        const { root, body, ctl, restOf } = rig();
        ctl.life.blink = false; ctl.life.eyes = false;
        ctl.lookAt([4, 3.7, 4]);
        run(root, 2);
        const head = facing(body, restOf, 'Head');
        expect(head.yaw).toBeCloseTo(45 * 0.35, 0);
        expect(head.pitch).toBeGreaterThan(5);
        run(root, 2);
        expect(facing(body, restOf, 'Head').yaw).toBeCloseTo(45 * 0.35, 0);
        const eyes = vec3.transformMat4(vec3.create(), [0, 0, 0], body.animator!.getJointModelMatrix(index('Eye_L'))!);
        const toward = vec3.normalize(vec3.create(), vec3.subtract(vec3.create(), [4, 3.7, 4], eyes));
        expect(vec3.dot(facing(body, restOf, 'Eye_L').ahead, toward)).toBeGreaterThan(Math.cos(1.5 * Math.PI / 180));
        expect(facing(body, restOf, 'Eyelid_L').yaw).toBeCloseTo(head.yaw, 1);
        ctl.lookAt(null);
        run(root, 4);
        expect(Math.abs(facing(body, restOf, 'Eye_L').yaw)).toBeLessThan(0.01);
        expect((body.animator as any)._faceTurns).toBeNull();
    });

    it('takes its look from the face: the morphs and no head, or bones by name', () => {
        faceLibrary.set([
            face('still', {}, { look: { gaze: 'morphs', follow: 0 } }),
            face('lids', {}, { look: { follow: 0, bones: { eyeLeft: 'Eyelid_L' } } }),
        ]);
        const a = rig();
        a.node.asset = 'still';
        a.ctl.life.blink = false; a.ctl.life.eyes = false;
        a.ctl.lookAt([4, 1.7, 4]);
        run(a.root, 1);
        expect(Math.abs(facing(a.body, a.restOf, 'Head').yaw)).toBeLessThan(0.01);
        expect(Math.abs(facing(a.body, a.restOf, 'Eye_L').yaw)).toBeLessThan(0.01);
        const b = rig();
        b.node.asset = 'lids';
        b.ctl.life.blink = false; b.ctl.life.eyes = false;
        b.ctl.lookAt([4, 1.7, 4]);
        run(b.root, 1);
        expect(facing(b.body, b.restOf, 'Eyelid_L').yaw).toBeGreaterThan(20);
        expect(Math.abs(facing(b.body, b.restOf, 'Eye_L').yaw)).toBeLessThan(0.01);
    });
});

describe('wrinkle maps', () => {
    it('hands each model it moves its regions’ weights from the controls, and lets go of them', () => {
        faceLibrary.set([face('wrinkly', { browInnerUp: { morphs: [['browInnerUp', 1]] }, browDownLeft: { morphs: [['browDownLeft', 1]] } }, {
            wrinkles: { normal: 'wrinkleNormal', mask: 'wrinkleMask', base: 'headNormal', regions: [['browInnerUp'], ['browDownLeft', 'browDownRight'], [], []], strength: 0.5 },
        })]);
        const { root, head, beard, face: node, ctl } = character();
        node.asset = 'wrinkly';
        ctl.set('browInnerUp', 1, 0);
        ctl.set('browDownLeft', 0.6, 0);
        frame(root);
        expect(head.wrinkle).toMatchObject({ normal: 'wrinkleNormal', mask: 'wrinkleMask', base: 'headNormal' });
        expect(head.wrinkle!.weights.map(v => Math.round(v * 100) / 100)).toEqual([0.5, 0.3, 0, 0]);
        expect(beard.wrinkle).toBeTruthy();   // the renderer keeps it to the models whose normal map is `base`
        node.asset = null;
        frame(root);
        expect(head.wrinkle).toBeNull();
        faceLibrary.set([]);
    });
});
