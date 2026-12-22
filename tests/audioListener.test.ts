import { afterEach, describe, expect, it } from 'vitest';
import { vec3 } from 'gl-matrix';
import { Audio } from '../src/audio/audioApi';
import { AudioManager } from '../src/audio/audioManager';
import { Camera } from '../src/core/camera';
import { Scene } from '../src/core/scene/scene';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { ListenerNode } from '../src/core/scene/nodes/listenerNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';

function sceneWithEars() {
    const scene = new Scene();
    const camera = new CameraNode('camera', new Camera());
    camera.setPosition([0, 5, -10]);
    const first = new ListenerNode('first');
    first.setPosition([1, 0, 0]);
    const second = new ListenerNode('second', { facing: 'camera' });
    second.setPosition([2, 0, 0]).setRotation([0, 90, 0]);
    scene.addNodes(camera, first, second);
    return { scene, camera, first, second };
}
const heardFrom = () => [...AudioManager.Instance.listenerPosition].map(v => Math.round(v * 1000) / 1000);

afterEach(() => { Audio.listener = null; });

describe('the listener', () => {
    it('is the script\'s choice, else the first active Listener, else the camera', () => {
        const { scene, first, second } = sceneWithEars();
        scene.update(1 / 60, 0, false);
        expect(heardFrom()).toEqual([1, 0, 0]);
        Audio.listener = second;
        expect(second.isCurrent).toBe(true);
        scene.update(1 / 60, 0, false);
        expect(heardFrom()).toEqual([2, 0, 0]);
        second.active = false;
        expect(scene.audioListener).toBe(first);
        first.active = false;
        expect(scene.audioListener).toBeNull();
        scene.update(1 / 60, 0, false);
        expect(heardFrom()).toEqual([0, 5, -10]);
    });

    it('passes over a chosen one that left the scene', () => {
        const { scene, first, second } = sceneWithEars();
        second.makeCurrent();
        expect(scene.audioListener).toBe(second);
        second.remove();
        scene.update(1 / 60, 0, false);
        expect(scene.audioListener).toBe(first);
    });

    it('faces as the camera when asked to', () => {
        const { scene, camera, first, second } = sceneWithEars();
        camera.setRotation([0, 180, 0]);
        Audio.listener = second;
        scene.update(1 / 60, 0, false);
        expect(vec3.distance(AudioManager.Instance.listenerForward as vec3, camera.worldForward)).toBeLessThan(1e-5);
        second.facing = 'node';
        scene.update(1 / 60, 0, false);
        expect(vec3.distance(AudioManager.Instance.listenerForward as vec3, second.worldForward)).toBeLessThan(1e-5);
        void first;
    });

    it('saves only what differs from the defaults', async () => {
        const { scene, first, second } = sceneWithEars();
        expect((await first.serialize()).listener).toEqual({});
        const json = await second.serialize();
        expect(json.listener).toEqual({ facing: 'camera' });
        parseNodeJson(scene.root, { ...json, id: 'copy' });
        expect((scene.getNodeById('copy') as ListenerNode).facing).toBe('camera');
    });
});
