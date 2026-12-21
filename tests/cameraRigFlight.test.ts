import { describe, it, expect } from 'vitest';
import '../src/core/engine';
import { Node } from '../src/core/scene/nodes/node';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { Camera } from '../src/core/camera';
import { CameraRigNode } from '../src/core/scene/nodes/cameraRigNode';
import { blendRigPose, rigPoseFor, type RigPose } from '../src/core/cameraRigMath';
import { Scene } from '../src/core/scene/scene';

// CameraRigNode.flyTo: the eased flight a viewer's buttons and an embedding page use. A rig rewrites its camera every
// frame, so a camera moved from outside the rig is moved back at once: a flight must move the RIG (pivot, aim, arm).

const FRAME = 1 / 60;

describe('rigPoseFor', () => {
    it('puts the pivot on the target, the arm on the distance, the aim along the view', () => {
        const pose = rigPoseFor([0, 3, -4], [0, 0, 0]);
        expect(pose.pivot).toEqual([0, 0, 0]);
        expect(pose.armLength).toBeCloseTo(5, 10);
        // Looking along +Z and down (positive pitch is down).
        expect(pose.yaw).toBeCloseTo(0, 10);
        expect(pose.pitch).toBeCloseTo(Math.asin(3 / 5) * 180 / Math.PI, 8);
    });
});

describe('blendRigPose', () => {
    const at = (yaw: number): RigPose => ({ pivot: [0, 0, 0], yaw, pitch: 0, armLength: 1 });

    it('eases in and out, ending exactly on the target', () => {
        const from: RigPose = { pivot: [0, 0, 0], yaw: 0, pitch: 10, armLength: 2 };
        const to: RigPose = { pivot: [10, 0, 0], yaw: 90, pitch: 30, armLength: 6 };
        const out = at(0);
        blendRigPose(out, from, to, 0.5);
        expect(out.pivot[0]).toBeCloseTo(5, 10);
        expect(out.yaw).toBeCloseTo(45, 10);
        // Eased: a tenth of the time covers less than a tenth of the way.
        blendRigPose(out, from, to, 0.1);
        expect(out.pivot[0]).toBeLessThan(1);
        blendRigPose(out, from, to, 1);
        expect(out).toEqual({ pivot: [10, 0, 0], yaw: 90, pitch: 30, armLength: 6 });
    });

    it('turns the short way round', () => {
        const out = at(0);
        blendRigPose(out, at(170), at(-170), 0.5);
        expect(Math.abs(out.yaw)).toBeCloseTo(180, 8);
        blendRigPose(out, at(170), at(-170), 0.25);
        expect(out.yaw).toBeGreaterThan(170);
    });
});

function rig(name = 'rig'): { rig: CameraRigNode; camera: CameraNode } {
    const r = new CameraRigNode(name);
    r.collisionEnabled = false;
    const camera = new CameraNode('camera', new Camera({ type: 'perspective' }));
    r.addChild(camera);
    r.updateTransforms(null);
    return { rig: r, camera };
}

function run(r: CameraRigNode, seconds: number): void {
    for (let t = 0; t < seconds; t += FRAME) r.lateUpdate(FRAME, false);
}

describe('CameraRigNode.flyTo', () => {
    it('flies the pivot, aim and arm, and resolves on landing', async () => {
        const { rig: r, camera } = rig();
        r.lateUpdate(FRAME, false);
        let landed = false;
        const flight = r.flyTo([0, 3, -4], [2, 0, 0], 0.5).then(() => { landed = true; });
        expect(r.flying).toBe(true);
        run(r, 0.25);
        expect(r.flying).toBe(true);
        expect(r.pivotPosition[0]).toBeGreaterThan(0.3);
        expect(r.pivotPosition[0]).toBeLessThan(1.7);
        run(r, 0.3);
        await flight;
        expect(landed).toBe(true);
        expect(r.flying).toBe(false);
        expect([...r.worldPosition].map(v => +v.toFixed(6))).toEqual([2, 0, 0]);
        expect(r.armLength).toBeCloseTo(Math.hypot(2, 3, 4), 6);
        // The camera sits at the eye.
        const eye = camera.worldPosition;
        expect(eye[0]).toBeCloseTo(0, 5);
        expect(eye[1]).toBeCloseTo(3, 5);
        expect(eye[2]).toBeCloseTo(-4, 5);
    });

    it('jumps with no time to take', async () => {
        const { rig: r, camera } = rig();
        await r.flyTo([5, 0, 0], [0, 0, 0], 0);
        r.lateUpdate(FRAME, false);
        expect(camera.worldPosition[0]).toBeCloseTo(5, 5);
        expect(r.yaw).toBeCloseTo(-90, 6);
    });

    it('stops where it is, and a new flight ends the old one', async () => {
        const { rig: r } = rig();
        r.lateUpdate(FRAME, false);
        let first = 'flying';
        void r.flyTo([0, 0, -10], [10, 0, 0], 1).then(() => { first = 'ended'; });
        run(r, 0.4);
        const second = r.flyTo([0, 0, -2], [0, 0, 0], 1);
        await Promise.resolve();
        expect(first).toBe('ended');
        run(r, 0.2);
        r.stopFlight();
        await second;
        expect(r.flying).toBe(false);
        const held = r.worldPosition[0];
        run(r, 0.5);
        expect(r.worldPosition[0]).toBe(held);
    });

    it('keeps following a followed node: only the aim and the arm fly', async () => {
        const { rig: r, camera } = rig();
        // In a scene: a followed node is found through it.
        const scene = new Scene();
        const target = new Node('target');
        const world = new Node('world');
        world.addChild(target);
        world.addChild(r);
        scene.root.addChild(world);
        target.setPosition([1, 0, 1]);
        r.followOffset = [0, 0, 0] as any;
        r.followDamping = [0, 0, 0] as any;
        r.follow = target;
        world.updateTransforms(null);
        r.lateUpdate(FRAME, false);
        const flight = r.flyTo([1, 4, -2], [99, 99, 99], 0.3);
        run(r, 0.4);
        await flight;
        // The pivot is still the followed node, the camera at the eye looking at it.
        expect(r.pivotPosition[0]).toBeCloseTo(1, 6);
        expect(r.pivotPosition[2]).toBeCloseTo(1, 6);
        expect(camera.worldPosition[1]).toBeCloseTo(4, 4);
        expect(camera.worldPosition[2]).toBeCloseTo(-2, 4);
    });

    it('lands at once when stepped paused (snap)', async () => {
        const { rig: r } = rig();
        r.lateUpdate(FRAME, false);
        const flight = r.flyTo([0, 0, -3], [7, 0, 0], 2);
        r.lateUpdate(FRAME, true);
        await flight;
        expect(r.flying).toBe(false);
        expect(r.worldPosition[0]).toBeCloseTo(7, 6);
    });
});
