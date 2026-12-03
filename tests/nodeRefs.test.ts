import { describe, it, expect } from 'vitest';
import { NODE_REF_KEYS, rewriteNodeJsonRefs, rewriteNodeTreeRefs, nodeJsonRefs, rewriteLiveNodeRefs } from '../src/core/scene/nodeRefs';
import { remapNodeRefs, regenerateNodeIds } from '../src/core/scene/nodeJson';
import { Node } from '../src/core/scene/nodes/node';
import { CameraRigNode } from '../src/core/scene/nodes/cameraRigNode';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { Camera } from '../src/core/camera';
import { ControllerNode } from '../src/core/scene/nodes/controllerNode';
import { UIRootNode } from '../src/core/scene/nodes/ui/uiRoot';
import { VehicleNode } from '../src/core/scene/nodes/vehicleNode';
import { WaterVolumeNode } from '../src/core/scene/nodes/waterVolumeNode';
import { SequenceNode } from '../src/core/scene/nodes/sequenceNode';

// One list of the places a node stores ANOTHER node's id. Copying, rebuilding and diffing all rewrite through it;
// each used to keep a list of its own, and every list missed some field, which then kept pointing at the node a copy
// was made FROM. Each field is pinned here, on a serialized node and on a live one.

const map = new Map([['old', 'new'], ['old2', 'new2']]);
const swap = (id: string) => map.get(id) ?? id;

describe('rewriteNodeJsonRefs — every field of a serialized node', () => {
    it.each(NODE_REF_KEYS)('top-level %s', key => {
        const json: any = { id: 'n', [key]: 'old' };
        rewriteNodeJsonRefs(json, swap);
        expect(json[key]).toBe('new');
    });

    it('a UI root\'s anchor inside its ui payload', () => {
        const json: any = { id: 'n', type: 'uiRoot', ui: { uiTargetId: 'old', space: 'world' } };
        rewriteNodeJsonRefs(json, swap);
        expect(json.ui).toEqual({ uiTargetId: 'new', space: 'world' });
    });

    it('a river\'s surface node inside its waterVolume payload', () => {
        const json: any = { id: 'n', type: 'waterVolume', waterVolume: { surfaceNodeId: 'old', depth: 2 } };
        rewriteNodeJsonRefs(json, swap);
        expect(json.waterVolume.surfaceNodeId).toBe('new');
    });

    it('a camera rig\'s collision ignore list', () => {
        const json: any = { id: 'n', collisionIgnoreIds: ['old', 'elsewhere', 'old2'] };
        rewriteNodeJsonRefs(json, swap);
        expect(json.collisionIgnoreIds).toEqual(['new', 'elsewhere', 'new2']);
    });

    it('a sequence player\'s bindings, and only a sequence player\'s', () => {
        const seq: any = { id: 'n', type: 'sequence', bindings: { hero: 'old', extra: 'elsewhere' } };
        rewriteNodeJsonRefs(seq, swap);
        expect(seq.bindings).toEqual({ hero: 'new', extra: 'elsewhere' });
        const other: any = { id: 'n', type: 'node', bindings: { hero: 'old' } };
        rewriteNodeJsonRefs(other, swap);
        expect(other.bindings.hero).toBe('old');
    });

    it('a socket attachment\'s target, but never the parent relationship', () => {
        const byId: any = { id: 'n', socketAttachment: { target: 'old', socket: 'hand_r' } };
        rewriteNodeJsonRefs(byId, swap);
        expect(byId.socketAttachment).toEqual({ target: 'new', socket: 'hand_r' });
        const parent: any = { id: 'n', socketAttachment: { target: 'parent', socket: 'hand_r' } };
        rewriteNodeJsonRefs(parent, () => 'WRONG');
        expect(parent.socketAttachment.target).toBe('parent');
    });

    it('an animator variable binding by id, but never a relationship', () => {
        const json: any = {
            id: 'n', type: 'model',
            stateMachine: {
                parameters: [
                    { name: 'a', type: 'variable', default: 0, variable: { nodeRef: 'old', varName: 'hp', varType: 'number' } },
                    { name: 'b', type: 'variable', default: 0, variable: { nodeRef: 'self', varName: 'hp', varType: 'number' } },
                    { name: 'c', type: 'variable', default: 0, variable: { nodeRef: 'bodied', varName: 'speed', varType: 'number' } },
                    { name: 'd', type: 'float', default: 0 },
                ],
            },
        };
        rewriteNodeJsonRefs(json, id => id === 'old' ? 'new' : 'WRONG');
        expect(json.stateMachine.parameters.map((p: any) => p.variable?.nodeRef)).toEqual(['new', 'self', 'bodied', undefined]);
    });

    it('leaves empty values, other keys and the children alone', () => {
        const json: any = { id: 'old', name: 'old', followId: '', lookAtId: null, children: [{ id: 'c', followId: 'old' }] };
        rewriteNodeJsonRefs(json, () => 'WRONG');
        expect(json).toEqual({ id: 'old', name: 'old', followId: '', lookAtId: null, children: [{ id: 'c', followId: 'old' }] });
    });

    it('rewriteNodeTreeRefs walks the children', () => {
        const json: any = { id: 'a', children: [{ id: 'b', followId: 'old', children: [{ id: 'c', hitchTarget: 'old2' }] }] };
        rewriteNodeTreeRefs(json, swap);
        expect(json.children[0].followId).toBe('new');
        expect(json.children[0].children[0].hitchTarget).toBe('new2');
    });

    it('nodeJsonRefs lists what a node points at, without changing it', () => {
        const json: any = { id: 'n', followId: 'a', ui: { uiTargetId: 'b' }, socketAttachment: { target: 'parent', socket: 's' } };
        expect(nodeJsonRefs(json)).toEqual(['a', 'b']);
        expect(json.followId).toBe('a');
    });
});

describe('remapNodeRefs and regenerateNodeIds use the whole list', () => {
    it('a copied car keeps towing its copied trailer, and a copied sword its copied hand', () => {
        const json: any = {
            id: 'root', name: 'Rig', type: 'node',
            children: [
                { id: 'car', name: 'Car', type: 'node', children: [] },
                { id: 'trailer', name: 'Trailer', type: 'vehicle', hitchTarget: 'car', children: [] },
                { id: 'sword', name: 'Sword', type: 'node', socketAttachment: { target: 'car', socket: 'hand_r' }, children: [] },
                { id: 'outside', name: 'Follower', type: 'cameraRig', followId: 'player-in-scene', children: [] },
            ],
        };
        const ids = new Map<string, string>();
        regenerateNodeIds(json, ids, old => `${old}-copy`);
        expect(json.children[1].hitchTarget).toBe('car-copy');
        expect(json.children[2].socketAttachment.target).toBe('car-copy');
        // A reference to a node outside the copied subtree means "that one", and survives.
        expect(json.children[3].followId).toBe('player-in-scene');
    });

    it('remapNodeRefs only rewrites ids in its map', () => {
        const json: any = { id: 'a', followId: 'old', lookAtId: 'kept' };
        remapNodeRefs(json, new Map([['old', 'new']]));
        expect(json).toEqual({ id: 'a', followId: 'new', lookAtId: 'kept' });
    });
});

describe('rewriteLiveNodeRefs — every field of a live node', () => {
    it('camera rig pins and its collision ignore list', () => {
        const rig = new CameraRigNode('rig');
        rig.followId = 'old';
        rig.lookAtId = 'elsewhere';
        rig.collisionIgnoreIds = ['old2', 'elsewhere'];
        expect(rewriteLiveNodeRefs(rig, swap)).toBe(true);
        expect(rig.followId).toBe('new');
        expect(rig.lookAtId).toBe('elsewhere');
        expect(rig.collisionIgnoreIds).toEqual(['new2', 'elsewhere']);
    });

    it('a camera\'s focus target', () => {
        const cam = new CameraNode('cam', new Camera({}));
        cam.focusTargetId = 'old';
        rewriteLiveNodeRefs(cam, swap);
        expect(cam.focusTargetId).toBe('new');
    });

    it('a controller\'s character, aim source and navmesh', () => {
        const brain = new ControllerNode('brain') as any;
        brain.controlledId = 'old';
        brain.aimSourceId = 'old2';
        brain.navMeshId = 'old';
        rewriteLiveNodeRefs(brain, swap);
        expect([brain.controlledId, brain.aimSourceId, brain.navMeshId]).toEqual(['new', 'new2', 'new']);
    });

    it('a UI root\'s world anchor', () => {
        const ui = new UIRootNode('UI', 'world');
        ui.uiTargetId = 'old';
        rewriteLiveNodeRefs(ui, swap);
        expect(ui.uiTargetId).toBe('new');
    });

    it('a vehicle\'s hitch', () => {
        const trailer = new VehicleNode('trailer');
        trailer.hitchTarget = 'old';
        rewriteLiveNodeRefs(trailer, swap);
        expect(trailer.hitchTarget).toBe('new');
    });

    it('a river\'s surface node', () => {
        const water = new WaterVolumeNode('river', { surfaceNodeId: 'old' } as any);
        rewriteLiveNodeRefs(water, swap);
        expect(water.surfaceNodeId).toBe('new');
    });

    it('a sequence player\'s bindings', () => {
        const seq = new SequenceNode('tour', { bindings: { hero: 'old', extra: 'elsewhere' } });
        rewriteLiveNodeRefs(seq, swap);
        expect({ ...seq.bindings }).toEqual({ hero: 'new', extra: 'elsewhere' });
    });

    it('a socket attachment, but never the parent relationship', () => {
        const sword = new Node('sword');
        sword.socketAttachment = { target: 'old', socket: 'hand_r' };
        rewriteLiveNodeRefs(sword, swap);
        expect(sword.socketAttachment).toEqual({ target: 'new', socket: 'hand_r' });
        sword.socketAttachment = { target: 'parent', socket: 'hand_r' };
        rewriteLiveNodeRefs(sword, () => 'WRONG');
        expect(sword.socketAttachment?.target).toBe('parent');
    });

    it('an animator\'s variable bindings by id, in the machine the animator reads', () => {
        const machine = {
            parameters: [
                { name: 'a', type: 'variable', default: 0, variable: { nodeRef: 'old', varName: 'hp', varType: 'number' } },
                { name: 'b', type: 'variable', default: 0, variable: { nodeRef: 'parent', varName: 'hp', varType: 'number' } },
            ],
        };
        const model = { animator: { getStateMachine: () => machine } };
        expect(rewriteLiveNodeRefs(model, id => id === 'old' ? 'new' : 'WRONG')).toBe(true);
        expect(machine.parameters.map(p => p.variable.nodeRef)).toEqual(['new', 'parent']);
    });

    it('reports no change, and writes nothing, when no reference moves', () => {
        const rig = new CameraRigNode('rig');
        rig.followId = 'kept';
        expect(rewriteLiveNodeRefs(rig, swap)).toBe(false);
        expect(rig.followId).toBe('kept');
    });
});
