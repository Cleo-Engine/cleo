import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDeviceSnapshot, createResolveState, resolveFrame } from '../src/input/resolveActions';
import type { DeviceSnapshot, InputEdge } from '../src/input/resolveActions';
import type { InputActionMap } from '../src/input/actionMap';
import { GamepadSampler } from '../src/input/gamepadSampler';

// Input.presses: each press and release of an action's buttons this frame, at the time the device reported it.
// What a rhythm game judges by; a frame is 16 ms or more, so `started` alone cannot tell a Perfect from a Great.

const FRAME = 1 / 60;

const LANES: InputActionMap = {
    name: 'Rhythm',
    enabled: true,
    actions: [
        {
            name: 'Lane1', kind: 'button', bindings: [
                { id: 'd', source: { device: 'key', code: 'KeyD' } },
                { id: 'f', source: { device: 'key', code: 'KeyF' } },
                { id: 'pad', source: { device: 'gamepad', button: 'dpadLeft' } },
            ],
        },
        {
            name: 'Save', kind: 'button', bindings: [
                { id: 'ctrlS', source: { device: 'key', code: 'KeyS' }, modifiers: [{ device: 'key', code: 'ControlLeft' }] },
            ],
        },
        { name: 'Crouch', kind: 'button', bindings: [{ id: 's', source: { device: 'key', code: 'KeyS' } }] },
        {
            name: 'Move', kind: 'vector', bindings: [
                { id: 'left', source: { device: 'key', code: 'ArrowLeft' }, part: 'left' },
                { id: 'right', source: { device: 'key', code: 'ArrowRight' }, part: 'right' },
            ],
        },
    ],
};

const edge = (code: string, down: boolean, time: number): InputEdge => ({ source: { device: 'key', code }, down, time });

function frame(edges: InputEdge[], held: string[] = [], enabled = ['Rhythm'], consumed?: Set<string>) {
    const pressed = new Set(edges.filter(e => e.down && e.source.device === 'key').map(e => (e.source as { code: string }).code));
    const snap: DeviceSnapshot = { ...createDeviceSnapshot(), keys: new Set(held), keysPressed: pressed, edges };
    return resolveFrame([LANES], new Set(enabled), snap, createResolveState(), FRAME, consumed);
}

describe('presses per action', () => {
    it('reports every press of every key bound to the action, in time order', () => {
        const result = frame([edge('KeyF', true, 12), edge('KeyD', true, 10), edge('KeyD', false, 14)], ['KeyF']);
        expect(result.presses.get('Lane1')).toEqual([
            { time: 10, down: true, device: 'key' },
            { time: 12, down: true, device: 'key' },
            { time: 14, down: false, device: 'key' },
        ]);
        expect(result.presses.get('Rhythm/Lane1')).toBe(result.presses.get('Lane1'));
    });

    it('carries the composite part a press came through', () => {
        const result = frame([edge('ArrowLeft', true, 3)], ['ArrowLeft']);
        expect(result.presses.get('Move')).toEqual([{ time: 3, down: true, device: 'key', part: 'left' }]);
    });

    it('hands back the shared empty map on a frame with no edges', () => {
        const a = frame([], ['KeyD']);
        const b = frame([]);
        expect(a.presses.size).toBe(0);
        expect(a.presses).toBe(b.presses);
    });

    it('a plain binding a modified one claims reports nothing, as it reads nothing', () => {
        const result = frame([edge('KeyS', true, 5)], ['ControlLeft', 'KeyS']);
        expect(result.presses.get('Save')).toHaveLength(1);
        expect(result.presses.get('Crouch')).toBeUndefined();
    });

    it('a consumed source reports nothing until let go', () => {
        const result = frame([edge('KeyD', true, 5)], ['KeyD'], ['Rhythm'], new Set(['key:KeyD']));
        expect(result.presses.get('Lane1')).toBeUndefined();
    });

    it('a disabled map reports nothing', () => {
        const result = frame([edge('KeyD', true, 5)], ['KeyD'], []);
        expect(result.presses.size).toBe(0);
    });
});

describe('gamepad edges', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    function stubPad(buttons: number[], timestamp: number) {
        const pad = {
            index: 0, id: 'pad', connected: true, timestamp,
            buttons: buttons.map(value => ({ value, pressed: value >= 0.5 })),
            axes: [0, 0, 0, 0],
        };
        vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    }

    it('dates a button crossing the press point by the pad timestamp, and reports the release', () => {
        const sampler = new GamepadSampler();
        const press = new Array(17).fill(0);
        stubPad(press, 900);
        sampler.poll(1000);
        expect(sampler.edges).toHaveLength(0);                    // the first sight of a pad is no press

        press[14] = 1;                                            // dpadLeft
        stubPad(press, 1004);
        sampler.poll(1010);
        expect(sampler.edges).toEqual([{ source: { device: 'gamepad', button: 'dpadLeft', player: 0 }, down: true, time: 1004 }]);

        press[14] = 0;
        stubPad(press, 1004);                                     // a pad that did not stamp the change
        sampler.poll(1026);
        expect(sampler.edges).toEqual([{ source: { device: 'gamepad', button: 'dpadLeft', player: 0 }, down: false, time: 1026 }]);
    });

    it('reaches an action bound to the button on any pad', () => {
        const snap: DeviceSnapshot = {
            ...createDeviceSnapshot(),
            gamepads: [{ connected: true, buttons: Object.assign(new Array(17).fill(0), { 14: 1 }), axes: [] }],
            edges: [{ source: { device: 'gamepad', button: 'dpadLeft', player: 0 }, down: true, time: 42 }],
        };
        const result = resolveFrame([LANES], new Set(['Rhythm']), snap, createResolveState(), FRAME);
        expect(result.presses.get('Lane1')).toEqual([{ time: 42, down: true, device: 'gamepad' }]);
        expect(result.states.get('Lane1')!.started).toBe(true);
    });
});
