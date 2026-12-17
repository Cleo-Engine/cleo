import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

// The loading screen is DOM; what matters here is whether a load opens it.
vi.mock('../src/core/screens/loadingScreen', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/core/screens/loadingScreen')>();
    return { ...actual, openScreen: vi.fn(() => ({ update: vi.fn(), close: vi.fn(async () => {}) })) };
});

import { App, setGameHost, type GameHost, type PreparedScene } from '../src/core/app';
import { openScreen } from '../src/core/screens/loadingScreen';
import { CleoEngine } from '../src/core/engine';
import { Scene } from '../src/core/scene/scene';
import { parseRuntimeScene, resetSaveSession } from '../src/core/save/session';

// App.preloadScene builds a scene while the player is still somewhere else (a trigger in the room before the
// door), and App.loadScene then enters it at once, with no loading screen. One still building shows the screen
// and is waited for, not built twice; one held is let go when another is asked for (one at a time by default),
// and one the save session has moved on from since is built again.

const SCENES: Record<string, string> = { a: 'Valley', b: 'Crypt', c: 'Tower' };

/** A host of three scenes, building each on request, holding builds back while `gate` is set. */
function makeHost(options: { preload?: boolean } = {}) {
    const log = {
        built: [] as string[],
        entered: [] as { id: string; prepared: boolean }[],
        disposed: [] as string[],
    };
    let current = 'a';
    let gate: Promise<void> | null = null;
    let open: (() => void) | null = null;
    const resolve = (nameOrId: string) => (SCENES[nameOrId] ? nameOrId : Object.keys(SCENES).find(id => SCENES[id] === nameOrId) ?? null);
    const host: GameHost = {
        async loadScene(nameOrId, opts) {
            const id = resolve(nameOrId)!;
            if (!opts?.prepared) {
                log.built.push(id);
                opts?.onProgress?.(0.5, 'Building the scene');
            }
            log.entered.push({ id, prepared: !!opts?.prepared });
            current = id;
        },
        currentSceneName: () => SCENES[current],
        sceneNames: () => Object.values(SCENES),
        resolveScene: resolve,
    };
    if (options.preload !== false) {
        host.prepareScene = async (id, { onProgress, signal }) => {
            log.built.push(id);
            onProgress?.(0.4, 'Unpacking models');
            if (gate) await gate;
            if (signal.aborted) return null;
            const scene = new Scene();
            parseRuntimeScene(scene, { scene: { id: 'root', name: 'root', type: 'node', children: [] }, textures: [] }, id, true);
            const prepared: PreparedScene = { id, scene, dispose: () => { log.disposed.push(id); } };
            return prepared;
        };
    }
    return {
        host,
        log,
        hold() { gate = new Promise(r => { open = r; }); },
        release() { gate = null; open?.(); },
    };
}

beforeEach(() => {
    resetSaveSession();
    vi.mocked(openScreen).mockClear();
    App.maxPreloadedScenes = 1;
});

afterEach(() => setGameHost(null));

describe('App.preloadScene', () => {
    it('cancels pending work on a switch, retains ready scenes and rejects late results after reattachment', async () => {
        const engine = new CleoEngine({ headless: true });
        const a = new Scene(), b = new Scene();
        const game = makeHost();
        setGameHost(game.host);
        try {
            engine.setScene(a);
            App.maxPreloadedScenes = 2;
            expect(await App.preloadScene('Tower')).toBe(true);
            let complete!: () => void;
            const progress = vi.fn(), dispose = vi.fn();
            const original = game.host.prepareScene;
            game.host.prepareScene = async (id, { onProgress }) => {
                await new Promise<void>(resolve => { complete = resolve; });
                onProgress?.(0.9, 'Late');
                return { id, scene: a, dispose };
            };
            const pending = App.preloadScene('Crypt', { onProgress: progress });
            const load = App.loadScene('Crypt', { loadingScreen: false });
            engine.setScene(a);
            expect(engine.context.preloads.entry('b')).toBeDefined();
            engine.setScene(b);
            expect(a.physics).toBeUndefined();
            expect(a.ai).toBeUndefined();
            game.host.prepareScene = original;
            expect(await App.preloadScene('Crypt')).toBe(true);
            expect(await pending).toBe(false);
            await load;
            expect(game.log.entered).toEqual([]);
            expect(App.isSceneReady('Tower')).toBe(true);
            engine.releaseScene();
            expect(b.physics).toBeUndefined();
            expect(game.log.disposed.sort()).toEqual(['b', 'c']);
            engine.setScene(a);
            complete();
            await Promise.resolve();
            await Promise.resolve();
            expect(dispose).toHaveBeenCalledOnce();
            expect(progress).not.toHaveBeenCalled();
            expect(App.isSceneReady('Crypt')).toBe(false);
        } finally {
            engine.shutdown();
            a.dispose();
            b.dispose();
        }
    });

    it('builds the scene ahead, and loadScene then enters it at once with no loading screen', async () => {
        const game = makeHost();
        setGameHost(game.host);
        const progress: number[] = [];
        expect(await App.preloadScene('Crypt', { onProgress: f => progress.push(f) })).toBe(true);
        expect(App.isSceneReady('Crypt')).toBe(true);
        expect(progress.at(-1)).toBe(1);

        await App.loadScene('Crypt', { loadingScreen: { title: 'The Crypt' } });
        expect(game.log.built).toEqual(['b']);
        expect(game.log.entered).toEqual([{ id: 'b', prepared: true }]);
        expect(openScreen).not.toHaveBeenCalled();
        // Entered: it is no longer held.
        expect(App.isSceneReady('Crypt')).toBe(false);
        expect(game.log.disposed).toEqual([]);
    });

    it('joins a build already under way instead of starting another', async () => {
        const game = makeHost();
        setGameHost(game.host);
        game.hold();
        const first = App.preloadScene('Crypt');
        const second = App.preloadScene('b');
        game.release();
        expect(await first).toBe(true);
        expect(await second).toBe(true);
        expect(game.log.built).toEqual(['b']);
    });

    it('shows the loading screen while a preload is still building, waits for it, and enters what it built', async () => {
        const game = makeHost();
        setGameHost(game.host);
        game.hold();
        void App.preloadScene('Crypt');
        const seen: number[] = [];
        const off = App.onLoadProgress(f => seen.push(f));
        const loading = App.loadScene('Crypt');
        await Promise.resolve();
        expect(openScreen).toHaveBeenCalledTimes(1);
        game.release();
        await loading;
        off();
        expect(game.log.built).toEqual(['b']);
        expect(game.log.entered).toEqual([{ id: 'b', prepared: true }]);
        expect(seen.at(-1)).toBe(1);
        for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    });

    it('keeps the screen down for a preload still building when the load says so', async () => {
        const game = makeHost();
        setGameHost(game.host);
        game.hold();
        void App.preloadScene('Crypt');
        const loading = App.loadScene('Crypt', { loadingScreen: false });
        game.release();
        await loading;
        expect(openScreen).not.toHaveBeenCalled();
        expect(game.log.entered).toEqual([{ id: 'b', prepared: true }]);
    });

    it('holds one scene at a time by default: asking for another lets the first go', async () => {
        const game = makeHost();
        setGameHost(game.host);
        await App.preloadScene('Crypt');
        await App.preloadScene('Tower');
        expect(game.log.disposed).toEqual(['b']);
        expect(App.isSceneReady('Crypt')).toBe(false);
        expect(App.isSceneReady('Tower')).toBe(true);

        App.maxPreloadedScenes = 2;
        await App.preloadScene('Crypt');
        expect(App.isSceneReady('Crypt') && App.isSceneReady('Tower')).toBe(true);
        App.maxPreloadedScenes = 1;
        expect(game.log.disposed).toEqual(['b', 'c']);
    });

    it('builds again a scene the save session moved on from since it was preloaded', async () => {
        const game = makeHost();
        setGameHost(game.host);
        await App.preloadScene('Crypt');
        resetSaveSession(); // a save loaded, or a new application
        await App.loadScene('Crypt');
        expect(game.log.disposed).toEqual(['b']);
        expect(game.log.entered).toEqual([{ id: 'b', prepared: false }]);
        expect(game.log.built).toEqual(['b', 'b']);
    });

    it('does nothing for the scene being played, an unknown one, a host that cannot, or with preloading off', async () => {
        const game = makeHost();
        setGameHost(game.host);
        expect(await App.preloadScene('Valley')).toBe(false);
        expect(await App.preloadScene('Nowhere')).toBe(false);
        App.maxPreloadedScenes = 0;
        expect(await App.preloadScene('Crypt')).toBe(false);
        expect(game.log.built).toEqual([]);

        setGameHost(makeHost({ preload: false }).host);
        App.maxPreloadedScenes = 1;
        expect(await App.preloadScene('Crypt')).toBe(false);
    });

    it('throws at the call when no application is running, as loadScene does', () => {
        setGameHost(null);
        expect(() => App.preloadScene('Crypt')).toThrow(/works only while the application runs/);
    });

    it('lets go of what it holds when asked, and when the game stops', async () => {
        const game = makeHost();
        setGameHost(game.host);
        await App.preloadScene('Crypt');
        App.releasePreload('Crypt');
        expect(game.log.disposed).toEqual(['b']);

        await App.preloadScene('Tower');
        setGameHost(null);
        expect(game.log.disposed).toEqual(['b', 'c']);
    });

    it('stops a build under way that is let go, and disposes what it built', async () => {
        const game = makeHost();
        setGameHost(game.host);
        game.hold();
        const pending = App.preloadScene('Crypt');
        App.releasePreload();
        game.release();
        expect(await pending).toBe(false);
        expect(App.isSceneReady('Crypt')).toBe(false);
    });
});
