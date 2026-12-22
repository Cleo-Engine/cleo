import { describe, expect, it } from 'vitest';
import './helpers/features';
import { Camera } from '../src/core/camera';
import { Scene } from '../src/core/scene/scene';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { PhysicalCameraNode } from '../src/core/scene/nodes/physicalCameraNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { chooseOutputs, outputDue, type OutputCandidate } from '../src/graphics/render/cameraOutputs';

// Cameras that draw into a Render Texture (CameraNode.output): which draw in a frame, which the screen may show, and
// what they save. Their pictures are checked on a GPU by tools/viewSmoke.mjs.

const candidate = (o: Partial<OutputCandidate> = {}): OutputCandidate =>
    ({ update: 'seen', interval: 2, requested: false, drawnAt: 0, seenAt: -1, ...o });

const camera = (scene: Scene, name: string, output: string | null = null): CameraNode => {
    const node = new CameraNode(name, new Camera({}));
    node.active = true;
    node.output = output;
    scene.root.addChild(node);
    return node;
};

describe('when a camera draws into its texture', () => {
    it('draws its first picture at once, but a manual one', () => {
        for (const update of ['seen', 'always', 'interval'] as const) expect(outputDue(candidate({ update, drawnAt: -1 }), 5)).toBe(true);
        expect(outputDue(candidate({ update: 'manual', drawnAt: -1 }), 5)).toBe(false);
    });

    it('draws while something shows it, and not while nothing does', () => {
        expect(outputDue(candidate({ seenAt: 99 }), 100)).toBe(true);
        expect(outputDue(candidate({ seenAt: 90 }), 100)).toBe(false);
        expect(outputDue(candidate({ seenAt: -1 }), 1)).toBe(false);
    });

    it('draws every few frames, or when a script asks', () => {
        expect(outputDue(candidate({ update: 'interval', interval: 4, drawnAt: 97 }), 100)).toBe(false);
        expect(outputDue(candidate({ update: 'interval', interval: 4, drawnAt: 96 }), 100)).toBe(true);
        expect(outputDue(candidate({ update: 'manual', requested: true }), 100)).toBe(true);
    });

    it('draws at most so many in a frame: those asked for, then the longest waiting', () => {
        const all = [7, 3, 9, 5].map(drawnAt => candidate({ update: 'always', drawnAt }));
        const asked = candidate({ update: 'manual', requested: true, drawnAt: 10 });
        expect(chooseOutputs([...all, asked], 11, 2).map(c => c.drawnAt)).toEqual([10, 3]);
        expect(chooseOutputs(all, 11, 0)).toEqual([]);
        // Every one gets its turn.
        const turns = new Set<number>();
        const cams = all.map(c => ({ ...c }));
        for (let frame = 11; frame < 13; frame++) for (const c of chooseOutputs(cams, frame, 2)) { c.drawnAt = frame; turns.add(cams.indexOf(c)); }
        expect(turns.size).toBe(4);
    });
});

describe('a camera with an output', () => {
    it('is not the camera the screen shows, unless a script pins it', () => {
        const scene = new Scene();
        const monitor = camera(scene, 'monitor', 'feed');
        expect(scene.activeCamera).not.toBe(monitor);
        const eyes = camera(scene, 'eyes');
        expect(scene.activeCamera).toBe(eyes);
        scene.setActiveCamera(monitor);
        expect(scene.activeCamera).toBe(monitor);
    });

    it('is asked for one picture at a time', () => {
        const node = new CameraNode('c', new Camera({}));
        node.capture();
        expect(node.captureRequested).toBe(true);
        node.captured();
        expect(node.captureRequested).toBe(false);
    });

    it('saves where it draws and when, and nothing at the defaults', async () => {
        for (const make of [() => new CameraNode('c', new Camera({})), () => new PhysicalCameraNode('c')]) {
            const node = make();
            expect((await node.serialize() as any).output).toBeUndefined();
            node.output = 'feed';
            node.outputUpdate = 'interval';
            node.outputInterval = 5;
            const json = JSON.parse(JSON.stringify(await node.serialize()));
            expect(json.output).toEqual({ textureId: 'feed', update: 'interval', interval: 5 });
            const scene = new Scene();
            parseNodeJson(scene.root, json);
            const back = scene.getNodeById(node.id) as CameraNode;
            expect([back.output, back.outputUpdate, back.outputInterval]).toEqual(['feed', 'interval', 5]);
        }
    });
});
