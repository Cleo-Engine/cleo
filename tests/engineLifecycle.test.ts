import { afterEach, describe, expect, it, vi } from 'vitest';
import { CleoEngine } from '../src/core/engine';
import type { Scene } from '../src/core/scene/scene';
import { frameHistory } from '../src/graphics/gpuProfiler';
import { Renderer } from '../src/graphics/renderer';
import { device } from '../src/graphics/rhi/deviceHandle';
import { NullDevice } from '../src/graphics/rhi/null/nullDevice';
import { InputSystem } from '../src/input/inputSystem';
import { PhysicsSystem } from '../src/physics/physicsSystem';
import * as worlds from '../src/physics/pal/createWorld';
import { LoopbackPort } from '../src/physics/worker/ports';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}

function scene() {
    return { update: vi.fn(), dispose: vi.fn(), nodes: [], landscapes: [], tilemaps: [] } as unknown as Scene;
}

const engines: CleoEngine[] = [];
function make(headless = true) {
    const engine = new CleoEngine({ headless, physics: { backend: 'cannon' } });
    engines.push(engine);
    return engine;
}

function browser() {
    const pending = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { pending.set(id, cb); return id++; });
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => pending.delete(handle));
    const add = vi.fn(), remove = vi.fn();
    vi.stubGlobal('window', { addEventListener: add, removeEventListener: remove });
    vi.stubGlobal('document', { createElement: () => ({ style: {} }) });
    const bind = vi.spyOn(InputSystem, 'initialize').mockImplementation(() => {});
    const unbind = vi.spyOn(InputSystem.instance, 'dispose');
    const acquire = vi.spyOn(Renderer.prototype as any, '_acquireDevice').mockImplementation(async () => new NullDevice());
    vi.spyOn(Renderer.prototype as any, '_allocateTargets').mockImplementation(() => {});
    const shaders = vi.spyOn(Renderer.prototype, 'preInitialize').mockImplementation(() => {});
    vi.spyOn(Renderer.prototype, 'preInitializeAsync').mockImplementation(async () => {});
    const engine = make(false);
    engine.onUpdate = vi.fn();
    return { engine, pending, add, remove, bind, unbind, acquire, shaders };
}

afterEach(() => {
    try { for (const engine of engines.splice(0)) engine.shutdown(); }
    finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});

describe('CleoEngine lifecycle', () => {
    it('shares one startup, runs one loop and rejects stale callbacks even after reattachment', async () => {
        const { engine, pending, add, bind, acquire, shaders } = browser();
        const gate = deferred<void>();
        engine.onPreInitialize = vi.fn(() => gate.promise);
        engine.onPostInitialize = vi.fn();
        const world = vi.spyOn(engine.physics, 'initialize');
        const first = engine.initialize();
        engine.run();
        engine.run();
        expect(engine.initialize()).toBe(first);
        gate.resolve();
        await first;
        engine.run();
        for (const stage of [acquire, bind, add, shaders, engine.onPreInitialize, world, engine.onPostInitialize, engine.onUpdate])
            expect(stage).toHaveBeenCalledTimes(1);
        expect(pending.size).toBe(1);
        const stale = pending.get(0)!;
        engine.detachLoop();
        expect(pending.size).toBe(0);
        engine.attachLoop();
        stale(1);
        expect(engine.onUpdate).toHaveBeenCalledTimes(2);
        expect([...pending.keys()]).toEqual([1]);
        const last = pending.get(1)!;
        engine.shutdown();
        last(2);
        engine.run();
        engine.stepFrame(1);
        engine.renderFrame();
        expect(pending.size).toBe(0);
        expect(engine.onUpdate).toHaveBeenCalledTimes(2);
    });

    it('publishes the promise before reporting progress', async () => {
        const { engine } = browser();
        let nested: Promise<void> | undefined;
        const first = engine.initialize({ onProgress: () => { nested ??= engine.initialize(); } });
        await first;
        expect(nested).toBe(first);
    });

    it.each(['device', 'shader', 'pre', 'physics', 'post'])('rolls back a %s failure and can retry', async stage => {
        const { engine, add, remove, unbind, acquire, shaders, pending } = browser();
        const failure = new Error(stage);
        const fail = () => { throw failure; };
        if (stage === 'device') acquire.mockRejectedValueOnce(failure);
        if (stage === 'shader') shaders.mockImplementationOnce(fail);
        if (stage === 'pre') engine.onPreInitialize = vi.fn().mockRejectedValueOnce(failure);
        if (stage === 'physics') vi.spyOn(worlds, 'createPhysicsWorld').mockImplementationOnce(fail);
        if (stage === 'post') engine.onPostInitialize = vi.fn().mockImplementationOnce(fail);
        const canvas = engine.renderer.canvas;
        const first = engine.initialize();
        engine.run();
        await expect(first).rejects.toBe(failure);
        expect(engine.initializeError).toBe(failure);
        expect(engine.physics.capabilities).toBeNull();
        expect(remove.mock.calls).toEqual(add.mock.calls);
        expect(unbind).toHaveBeenCalledTimes(stage === 'device' ? 0 : 1);
        await engine.initialize();
        expect(engine.renderer.canvas).toBe(canvas);
        expect(engine.initializeError).toBeNull();
        expect(engine.physics.capabilities).not.toBeNull();
        expect(pending.size).toBe(0);
        engine.shutdown();
        expect(remove.mock.calls).toEqual(add.mock.calls);
    });

    it('makes shutdown final with or without an attached scene', async () => {
        const cold = make();
        cold.shutdown();
        cold.shutdown();
        await expect(cold.initialize()).rejects.toThrow(/shut down/i);
        expect(() => cold.setScene(scene())).toThrow(/shut down/i);
        for (const release of [true, false]) {
            const engine = make();
            await engine.initialize();
            const a = scene(), b = scene();
            engine.setScene(a);
            engine.setScene(b);
            engine.setScene(b);
            if (release) engine.releaseScene();
            engine.shutdown();
            engine.shutdown();
            expect(a.dispose).not.toHaveBeenCalled();
            expect(b.dispose).toHaveBeenCalledTimes(release ? 0 : 1);
            expect(engine.scene).toBeUndefined();
            expect(engine.physics.capabilities).toBeNull();
            expect(CleoEngine.instance).toBeNull();
        }
    });

    it('drops an abandoned device without overwriting the next engine', async () => {
        const { engine, acquire, pending, bind } = browser();
        const gate = deferred<NullDevice>();
        acquire.mockReturnValueOnce(gate.promise);
        const first = engine.initialize();
        engine.run();
        await vi.waitFor(() => expect(acquire).toHaveBeenCalled());
        engine.shutdown();
        await expect(first).rejects.toThrow(/shut down/i);
        const next = make();
        await next.initialize();
        const current = device;
        const abandoned = new NullDevice();
        const destroy = vi.spyOn(abandoned, 'destroy');
        gate.resolve(abandoned);
        await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
        expect(CleoEngine.instance).toBe(next);
        expect(device).toBe(current);
        expect(bind).not.toHaveBeenCalled();
        expect(pending.size).toBe(0);
    });

    it('cancels a pending hook and ignores a late physics replacement', async () => {
        const engine = make();
        const gate = deferred<void>();
        engine.onPreInitialize = vi.fn(() => gate.promise);
        engine.onPostInitialize = vi.fn();
        const first = engine.initialize();
        await vi.waitFor(() => expect(engine.onPreInitialize).toHaveBeenCalled());
        engine.shutdown();
        gate.resolve();
        await expect(first).rejects.toThrow(/shut down/i);
        expect(engine.onPostInitialize).not.toHaveBeenCalled();
        const next = make();
        await next.initialize();
        const old = next.physics;
        const load = deferred<void>();
        vi.spyOn(PhysicsSystem.prototype, 'load').mockReturnValueOnce(load.promise);
        const replacement = next.replacePhysics({ backend: 'cannon' });
        next.shutdown();
        load.resolve();
        await expect(replacement).rejects.toThrow(/shut down/i);
        expect(next.physics).toBe(old);
        expect(old.capabilities).toBeNull();
    });

    it('never creates a world after shutdown while the backend is loading', async () => {
        const engine = make();
        const gate = deferred<void>();
        vi.spyOn(engine.physics, 'load').mockReturnValue(gate.promise);
        const build = vi.spyOn(engine.physics, 'initialize');
        const atPhysics = deferred<void>();
        const first = engine.initialize({ onProgress: phase => { if (phase === 'physics') atPhysics.resolve(); } });
        await atPhysics.promise;
        engine.shutdown();
        await expect(first).rejects.toThrow(/shut down/i);
        gate.resolve();
        await gate.promise;
        expect(build).not.toHaveBeenCalled();
    });

    it('retains the active physics world if replacement fails', async () => {
        const engine = make();
        await engine.initialize();
        const old = engine.physics;
        vi.spyOn(worlds, 'createPhysicsWorld').mockImplementationOnce(() => { throw new Error('world failed'); });
        await expect(engine.replacePhysics({ backend: 'cannon' })).rejects.toThrow('world failed');
        expect(engine.physics).toBe(old);
        expect(old.capabilities).not.toBeNull();
    });

    it('keeps a pre-boot scene bound to physics across a retry', async () => {
        const engine = make();
        const active = scene();
        engine.setScene(active);
        engine.onPostInitialize = vi.fn().mockImplementationOnce(() => { throw new Error('post'); });
        await expect(engine.initialize()).rejects.toThrow('post');
        const create = vi.spyOn(worlds, 'createPhysicsWorld');
        await engine.initialize();
        const step = vi.spyOn(create.mock.results[0].value, 'step');
        engine.isPaused = false;
        engine.stepFrame(1 / 60);
        expect(step).toHaveBeenCalledOnce();
        expect(active.dispose).not.toHaveBeenCalled();
    });

    it('releases the warming worker on failure and the replacement on shutdown', async () => {
        const engine = make();
        const ports: LoopbackPort[] = [];
        engine.physics.setWorkerMode('on', () => {
            const port = new LoopbackPort({ delayFrames: 10 });
            vi.spyOn(port, 'dispose');
            ports.push(port);
            return port;
        });
        engine.onPostInitialize = vi.fn().mockImplementationOnce(() => { throw new Error('post'); });
        await expect(engine.initialize()).rejects.toThrow('post');
        expect(ports[0].dispose).toHaveBeenCalledOnce();
        expect(ports[0].onMessage).toBeNull();
        await engine.initialize();
        engine.shutdown();
        expect(ports[1].dispose).toHaveBeenCalledOnce();
        expect(ports[1].onMessage).toBeNull();
    });

    it('waits for the scene callback to unwind and skips the rest of the frame', async () => {
        const engine = make();
        await engine.initialize();
        const active = scene();
        engine.setScene(active);
        engine.isPaused = false;
        const end = vi.spyOn(engine.physics, 'endFrame');
        engine.onUpdate = vi.fn();
        let attachedDuringUpdate = false;
        vi.mocked(active.update).mockImplementation(() => {
            engine.shutdown();
            attachedDuringUpdate = engine.scene === active && engine.physics.capabilities !== null;
        });
        engine.stepFrame(1 / 60);
        expect(attachedDuringUpdate).toBe(true);
        expect(end).not.toHaveBeenCalled();
        expect(engine.onUpdate).not.toHaveBeenCalled();
        expect(active.dispose).toHaveBeenCalledTimes(1);
        expect(engine.physics.capabilities).toBeNull();
    });

    it('finishes cleanup after a broken scene disposer and releases a device only once', async () => {
        const { engine, unbind } = browser();
        await engine.initialize();
        const destroy = vi.spyOn(device, 'destroy');
        const active = scene();
        vi.mocked(active.dispose).mockImplementation(() => { throw new Error('scene cleanup failed'); });
        engine.setScene(active);
        engine.shutdown();
        engine.shutdown();
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(unbind).toHaveBeenCalledTimes(1);
        expect(engine.physics.capabilities).toBeNull();
        expect(device).toBeUndefined();
    });

    it('scopes device access across headless, graphical and headless boots', async () => {
        const first = make();
        await first.initialize();
        const gpu = first.context.device;
        expect(gpu).toBe(device);
        first.shutdown();
        const { engine } = browser();
        await engine.initialize();
        expect(engine.context.device).toBe(device);
        expect(device).not.toBe(gpu);
        expect(first.context.device).toBeUndefined();
        engine.shutdown();
        expect(engine.context.device).toBeUndefined();
        const last = make();
        await last.initialize();
        expect(last.context.device).toBe(device);
        expect(last.context.lifetime.signal.aborted).toBe(false);
        expect(first.context.lifetime.signal.aborted).toBe(true);
    });

    it('clamps only live frames and records statistics only for those frames', async () => {
        const { engine, pending } = browser();
        await engine.initialize();
        const sample = vi.spyOn(frameHistory, 'push');
        const update = vi.fn();
        engine.onUpdate = update;
        engine.isPaused = false;
        engine.maxFrameDelta = 0.1;
        engine.stepFrame(0.5);
        expect(update).toHaveBeenCalledWith(0.5, 500);
        expect(sample).not.toHaveBeenCalled();
        const clock = vi.spyOn(performance, 'now').mockReturnValue(3000);
        engine.run();
        expect(sample).toHaveBeenCalledOnce();
        sample.mockClear();
        clock.mockReturnValue(3500);
        pending.get(0)!();
        expect(update).toHaveBeenLastCalledWith(0.1, 600);
        expect(sample).toHaveBeenCalledOnce();
    });

    it('can shut down inside a frame without scheduling another', async () => {
        const { engine, pending } = browser();
        await engine.initialize();
        engine.onUpdate = () => engine.shutdown();
        engine.run();
        expect(pending.size).toBe(0);
        expect(engine.physics.capabilities).toBeNull();
    });
});
