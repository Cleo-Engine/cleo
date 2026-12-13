import './helpers/features';
import { describe, it, expect } from 'vitest';
import { CharacterBody2DNode } from '../src/core/scene/nodes/characterBody2DNode';
import { Camera2DNode } from '../src/core/scene/nodes/camera2DNode';
import { Body2DNode } from '../src/core/scene/nodes/body2DNode';
import { CHARACTER_BODY_2D_PRESETS, CAMERA_2D_PRESETS, BODY_2D_PRESETS } from '../src/core/scene/nodes/presets2D';
import { LOCOMOTION_2D_DEFAULTS } from '../src/physics2d/locomotion2d';

// The 2D nodes' presets: each sets the feel and leaves what is the scene's own (a body's box and layer, a camera's
// target, pixels and resolution), and none leaves the previous one's fields behind.

describe('2D presets', () => {
    it('makes the Platformer body the class defaults', () => {
        const body = new CharacterBody2DNode('hero');
        body.walkSpeed = 3; body.movement = 'fly';
        expect(body.applyPreset('platformer')).toBe(true);
        const fresh = new CharacterBody2DNode('fresh');
        for (const key of Object.keys(CHARACTER_BODY_2D_PRESETS[0].options))
            expect((body as any)[key], key).toEqual((fresh as any)[key]);
        expect(body.walkSpeed).toBe(LOCOMOTION_2D_DEFAULTS.walkSpeed);
    });

    it('moves a top-down body and a flyer on both axes without one-way platforms, keeping its box and layer', () => {
        const body = new CharacterBody2DNode('hero');
        body.size = [1, 1]; body.layer = 4;
        body.applyPreset('topDown');
        expect([body.movement, body.oneWayPlatforms]).toEqual(['fly', false]);
        body.applyPreset('flyer');
        expect(body.movement).toBe('fly');
        expect(body.acceleration).toBeLessThan(LOCOMOTION_2D_DEFAULTS.acceleration);
        expect([body.size, body.layer]).toEqual([[1, 1], 4]);
        body.applyPreset('platformer');
        expect([body.movement, body.oneWayPlatforms]).toEqual(['walk', true]);
    });

    it("sets a Camera 2D's follow and leaves its target, pixels and resolution", () => {
        const camera = new Camera2DNode('cam');
        camera.followTarget = 'hero'; camera.pixelsPerUnit = 32; camera.referenceResolution = [320, 180];
        camera.applyPreset('fixedRoom');
        expect([camera.damping, camera.deadzone, camera.confineToRooms]).toEqual([0, [0, 0], true]);
        camera.applyPreset('platformerFollow');
        expect(camera.lookAhead).toBeGreaterThan(0);
        expect(camera.deadzone).toEqual([2, 1.5]);
        expect([camera.followTarget, camera.pixelsPerUnit, camera.referenceResolution]).toEqual(['hero', 32, [320, 180]]);
    });

    it("makes a Collider 2D a platform, a one-way ledge or a crate, and leaves its layers", () => {
        const collider = new Body2DNode('c', [2, 0.5]);
        collider.layer = 2; collider.mask = 5;
        collider.applyPreset('crate');
        expect([collider.size, collider.kind, collider.mass]).toEqual([[1, 1], 'solid', 10]);
        collider.applyPreset('oneWay');
        expect([collider.kind, collider.mass]).toEqual(['oneWay', 0]);
        collider.applyPreset('platform');
        expect([collider.size, collider.kind]).toEqual([[4, 0.5], 'solid']);
        expect([collider.layer, collider.mask]).toEqual([2, 5]);
    });

    it('copies arrays, so a node never shares one with the table', () => {
        const a = new Body2DNode('a', [1, 1]);
        a.applyPreset('crate');
        a.size[0] = 9;
        expect(BODY_2D_PRESETS.find(p => p.id === 'crate')!.options.size).toEqual([1, 1]);
        const cam = new Camera2DNode('cam');
        cam.applyPreset('topDown');
        cam.deadzone[0] = 7;
        expect(CAMERA_2D_PRESETS.find(p => p.id === 'topDown')!.options.deadzone).toEqual([1, 1]);
    });

    it('refuses an unknown id', () => {
        expect(new CharacterBody2DNode('x').applyPreset('nope')).toBe(false);
    });
});
