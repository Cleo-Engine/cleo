import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeviceSampler } from '../src/input/deviceSampler';
import { createDeviceSnapshot, createResolveState, resolveFrame } from '../src/input/resolveActions';
import type { DeviceSnapshot, ResolveState } from '../src/input/resolveActions';
import { createVirtualState, layoutVirtualControls, stepVirtualControls } from '../src/input/virtualControls';
import type { InputActionMap, VirtualControl } from '../src/input/actionMap';
import { InputSystem } from '../src/input/inputSystem';

// A tap shorter than a frame used to vanish: the key went into the held set on keydown and out again on keyup,
// both before the next frame read it. At 60 fps that is any tap under 17 ms, and at the 30-40 ms frames of a heavy
// scene it is an ordinary quick press. These pin that every path a press can take now sees it.

const FRAME = 1 / 60;

const MAP: InputActionMap = {
    name: 'Gameplay',
    enabled: true,
    actions: [
        { name: 'Jump', kind: 'button', bindings: [{ id: 'space', source: { device: 'key', code: 'Space' } }] },
        { name: 'Fire', kind: 'button', bindings: [{ id: 'lmb', source: { device: 'mouse', button: 'left' } }] },
        { name: 'Tap', kind: 'button', bindings: [{ id: 'btn', source: { device: 'virtual', control: 'tapBtn' } }] },
    ],
};

function snapshot(overrides: Partial<DeviceSnapshot> = {}): DeviceSnapshot {
    return { ...createDeviceSnapshot(), ...overrides };
}

function step(snap: DeviceSnapshot, prev: ResolveState) {
    return resolveFrame([MAP], new Set(['Gameplay']), snap, prev, FRAME);
}

const key = (code: string, timeStamp?: number) =>
    ({ code, repeat: false, ctrlKey: false, metaKey: false, target: null, timeStamp, preventDefault: vi.fn() });

type Handlers = DeviceSampler & {
    _onKeyDown(e: unknown): void; _onKeyUp(e: unknown): void;
    _onMouseDown(e: unknown): void; _onMouseUp(e: unknown): void; _onBlur(): void;
};

describe('the device sampler keeps a tap inside one frame', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('reports a key pressed and released before the frame as pressed and released, not held', () => {
        const sampler = new DeviceSampler() as Handlers;
        sampler._onKeyDown(key('Space'));
        sampler._onKeyUp(key('Space'));
        const snap = sampler.sample(FRAME);
        expect(snap.keys.has('Space')).toBe(false);
        expect(snap.keysPressed.has('Space')).toBe(true);
        expect(snap.keysReleased.has('Space')).toBe(true);
        expect(snap.edges.map(e => e.down)).toEqual([true, false]);
        // The next frame starts empty.
        const next = sampler.sample(FRAME);
        expect(next.keysPressed.size).toBe(0);
        expect(next.edges).toHaveLength(0);
    });

    it('dates each edge by the event, falling back to now for a missing or implausible stamp', () => {
        const sampler = new DeviceSampler() as Handlers;
        const now = performance.now();
        sampler._onKeyDown(key('KeyD', now - 12.5));
        sampler._onKeyUp(key('KeyD'));
        sampler._onKeyDown(key('KeyF', now + 60_000));    // an implausible stamp: not trusted
        const edges = sampler.sample(FRAME).edges;
        expect(edges[0].time).toBe(now - 12.5);
        expect(edges[1].time).toBeGreaterThanOrEqual(now);
        expect(edges[2].time).toBeGreaterThanOrEqual(now);
    });

    it('a held key repeating does not press again', () => {
        const sampler = new DeviceSampler() as Handlers;
        sampler._onKeyDown(key('KeyJ'));
        sampler.sample(FRAME);
        sampler._onKeyDown({ ...key('KeyJ'), repeat: true });
        sampler._onKeyDown(key('KeyJ'));                  // a second non-repeat keydown for a key already down
        const snap = sampler.sample(FRAME);
        expect(snap.keysPressed.size).toBe(0);
        expect(snap.edges).toHaveLength(0);
    });

    it('lets everything held go on blur, as releases', () => {
        const sampler = new DeviceSampler() as Handlers;
        sampler._onKeyDown(key('KeyK'));
        sampler.sample(FRAME);
        sampler._onBlur();
        const snap = sampler.sample(FRAME);
        expect(snap.keys.size).toBe(0);
        expect(snap.keysReleased.has('KeyK')).toBe(true);
        expect(snap.edges).toEqual([expect.objectContaining({ down: false, source: { device: 'key', code: 'KeyK' } })]);
    });
});

describe('the resolver reads a tap as started, then released', () => {
    it('a key tapped inside one frame starts on that frame and releases on the next', () => {
        let prev = createResolveState();
        const tapped = step(snapshot({ keysPressed: new Set(['Space']), keysReleased: new Set(['Space']) }), prev);
        expect(tapped.states.get('Jump')!.started).toBe(true);
        expect(tapped.states.get('Jump')!.released).toBe(false);
        prev = tapped.next;
        const after = step(snapshot(), prev);
        expect(after.states.get('Jump')!.released).toBe(true);
        expect(after.states.get('Jump')!.pressed).toBe(false);
    });

    it('a mouse-bound action sees a click inside one frame', () => {
        const prev = createResolveState();
        const clicked = step(snapshot({ mousePressed: new Set(['left'] as const), mouseReleased: new Set(['left'] as const) }), prev);
        expect(clicked.states.get('Fire')!.started).toBe(true);
    });

    it('an on-screen button tapped inside one batch reads as pressed for that frame', () => {
        const control: VirtualControl = { id: 'tapBtn', kind: 'button', x: 0.5, y: 0.5, radius: 0.1 };
        const layouts = layoutVirtualControls([control], 1000, 1000);
        const step1 = stepVirtualControls(createVirtualState(), layouts, [
            { id: 1, x: 500, y: 500, phase: 'down', time: 100 },
            { id: 1, x: 500, y: 500, phase: 'up', time: 108 },
        ]);
        expect(step1.readings.get('tapBtn')!.pressed).toBe(true);
        expect(step1.edges).toEqual([
            { source: { device: 'virtual', control: 'tapBtn' }, down: true, time: 100 },
            { source: { device: 'virtual', control: 'tapBtn' }, down: false, time: 108 },
        ]);
        const resolved = step(snapshot({ virtual: step1.readings }), createResolveState());
        expect(resolved.states.get('Tap')!.started).toBe(true);
        const step2 = stepVirtualControls(step1.state, layouts, []);
        expect(step2.readings.get('tapBtn')!.pressed).toBe(false);
        expect(step2.edges).toHaveLength(0);
    });

    it('a second finger on a held button is no new edge', () => {
        const control: VirtualControl = { id: 'tapBtn', kind: 'button', x: 0.5, y: 0.5, radius: 0.1 };
        const layouts = layoutVirtualControls([control], 1000, 1000);
        const held = stepVirtualControls(createVirtualState(), layouts, [{ id: 1, x: 500, y: 500, phase: 'down', time: 1 }]);
        const second = stepVirtualControls(held.state, layouts, [
            { id: 2, x: 505, y: 500, phase: 'down', time: 2 },
            { id: 2, x: 505, y: 500, phase: 'up', time: 3 },
        ]);
        expect(second.edges).toHaveLength(0);
        expect(second.readings.get('tapBtn')!.pressed).toBe(true);
    });
});

describe('InputSystem with quick taps', () => {
    const sys = InputSystem.instance;
    const device = () => (sys as unknown as { _device: Handlers })._device;
    afterEach(() => { sys.cancelRebind(); sys.resetState(); });

    it('a rebind capture takes a key tapped inside one frame', async () => {
        sys.setMap({ version: 1, maps: [MAP], virtualControls: [], touch: {} });
        const captured = sys.beginRebind();
        device()._onKeyDown(key('KeyQ'));
        device()._onKeyUp(key('KeyQ'));
        sys.beginFrame(FRAME);
        sys.endFrame();
        await expect(captured).resolves.toEqual({ device: 'key', code: 'KeyQ' });
    });

    it('delivers no stale changes while a rebind listens', () => {
        sys.setMap({ version: 1, maps: [MAP], virtualControls: [], touch: {} });
        device()._onKeyDown(key('Space'));
        sys.beginFrame(FRAME);
        expect(sys.changedThisFrame.map(c => c.action)).toContain('Jump');
        sys.endFrame();
        void sys.beginRebind(source => source.device === 'gamepad');    // nothing on the keyboard ends it
        sys.beginFrame(FRAME);
        expect(sys.changedThisFrame).toHaveLength(0);
        expect(sys.presses('Jump')).toHaveLength(0);
        sys.endFrame();
        device()._onKeyUp(key('Space'));
    });

    it('Input.presses reports the tap with its own time, and started fires', () => {
        sys.setMap({ version: 1, maps: [MAP], virtualControls: [], touch: {} });
        const at = performance.now() - 7;
        device()._onKeyDown(key('Space', at));
        device()._onKeyUp(key('Space', at + 3));
        sys.beginFrame(FRAME);
        expect(sys.started('Jump')).toBe(true);
        expect(sys.presses('Jump')).toEqual([
            { time: at, down: true, device: 'key' },
            { time: at + 3, down: false, device: 'key' },
        ]);
        expect(sys.presses('Gameplay/Jump')).toHaveLength(2);
        expect(sys.edgesThisFrame).toHaveLength(2);
        expect(sys.frameTime).toBeGreaterThanOrEqual(at + 3);
        sys.endFrame();
        sys.beginFrame(FRAME);
        expect(sys.released('Jump')).toBe(true);
        expect(sys.presses('Jump')).toHaveLength(0);
        sys.endFrame();
    });
});
