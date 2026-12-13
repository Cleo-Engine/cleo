import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

// The loading screen is DOM; what matters here is whether a load opens it.
vi.mock('../src/core/screens/loadingScreen', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/core/screens/loadingScreen')>();
    return { ...actual, openScreen: vi.fn(() => ({ update: vi.fn(), close: vi.fn(async () => {}) })) };
});

import { Game, setGameHost, type GameHost, type PreparedScene } from '../src/core/game';
import { openScreen } from '../src/core/screens/loadingScreen';
import { Scene } from '../src/core/scene/scene';
import { parseRuntimeScene, resetSaveSession } from '../src/core/save/session';

// Game.preloadScene builds a scene while the player is still somewhere else (a trigger in the room before the
// door), and Game.loadScene then enters it at once, with no loading screen. One still building shows the screen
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
    Game.maxPreloadedScenes = 1;
});

afterEach(() => setGameHost(null));

describe('Game.preloadScene', () => {
    it('builds the scene ahead, and loadScene then enters it at once with no loading screen', async () => {
        const game = makeHost();
        setGameHost(game.host);
        const progress: number[] = [];
        expect(await Game.preloadScene('Crypt', { onProgress: f => progress.push(f) })).toBe(true);
        expect(Game.isSceneReady('Crypt')).toBe(true);
        expect(progress.at(-1)).toBe(1);

        await Game.loadScene('Crypt', { loadingScreen: { title: 'The Crypt' } });
        expect(game.log.built).toEqual(['b']);
        expect(game.log.entered).toEqual([{ id: 'b', prepared: true }]);
        expect(openScreen).not.toHaveBeenCalled();
        // Entered: it is no longer held.
        expect(Game.isSceneReady('Crypt')).toBe(false);
        expect(game.log.disposed).toEqual([]);
    });

    it('joins a build already under way instead of starting another', async () => {
        const game = makeHost();
        setGameHost(game.host);
        game.hold();
        const first = Game.preloadScene('Crypt');
        const second = Game.preloadScene('b');
        game.release();
        expect(await first).toBe(true);
        expect(await second).toBe(true);
        expect(game.log.built).toEqual(['b']);
    });

    it('shows the loading screen while a preload is still building, waits for it, and enters what it built', async () => {
        const game = makeHost();
        setGameHost(game.host);
        game.hold();
        void Game.preloadScene('Crypt');
        const seen: number[] = [];
        const off = Game.onLoadProgress(f => seen.push(f));
        const loading = Game.loadScene('Crypt');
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
        void Game.preloadScene('Crypt');
        const loading = Game.loadScene('Crypt', { loadingScreen: false });
        game.release();
        await loading;
        expect(openScreen).not.toHaveBeenCalled();
        expect(game.log.entered).toEqual([{ id: 'b', prepared: true }]);
    });

    it('holds one scene at a time by default: asking for another lets the first go', async () => {
        const game = makeHost();
        setGameHost(game.host);
        await Game.preloadScene('Crypt');
        await Game.preloadScene('Tower');
        expect(game.log.disposed).toEqual(['b']);
        expect(Game.isSceneReady('Crypt')).toBe(false);
        expect(Game.isSceneReady('Tower')).toBe(true);

        Game.maxPreloadedScenes = 2;
        await Game.preloadScene('Crypt');
        expect(Game.isSceneReady('Crypt') && Game.isSceneReady('Tower')).toBe(true);
        Game.maxPreloadedScenes = 1;
        expect(game.log.disposed).toEqual(['b', 'c']);
    });

    it('builds again a scene the save session moved on from since it was preloaded', async () => {
        const game = makeHost();
        setGameHost(game.host);
        await Game.preloadScene('Crypt');
        resetSaveSession(); // a save loaded, or a new game
        await Game.loadScene('Crypt');
        expect(game.log.disposed).toEqual(['b']);
        expect(game.log.entered).toEqual([{ id: 'b', prepared: false }]);
        expect(game.log.built).toEqual(['b', 'b']);
    });

    it('does nothing for the scene being played, an unknown one, a host that cannot, or with preloading off', async () => {
        const game = makeHost();
        setGameHost(game.host);
        expect(await Game.preloadScene('Valley')).toBe(false);
        expect(await Game.preloadScene('Nowhere')).toBe(false);
        Game.maxPreloadedScenes = 0;
        expect(await Game.preloadScene('Crypt')).toBe(false);
        expect(game.log.built).toEqual([]);

        setGameHost(makeHost({ preload: false }).host);
        Game.maxPreloadedScenes = 1;
        expect(await Game.preloadScene('Crypt')).toBe(false);
    });

    it('throws at the call when no game is running, as loadScene does', () => {
        setGameHost(null);
        expect(() => Game.preloadScene('Crypt')).toThrow(/only available while the game is running/);
    });

    it('lets go of what it holds when asked, and when the game stops', async () => {
        const game = makeHost();
        setGameHost(game.host);
        await Game.preloadScene('Crypt');
        Game.releasePreload('Crypt');
        expect(game.log.disposed).toEqual(['b']);

        await Game.preloadScene('Tower');
        setGameHost(null);
        expect(game.log.disposed).toEqual(['b', 'c']);
    });

    it('stops a build under way that is let go, and disposes what it built', async () => {
        const game = makeHost();
        setGameHost(game.host);
        game.hold();
        const pending = Game.preloadScene('Crypt');
        Game.releasePreload();
        game.release();
        expect(await pending).toBe(false);
        expect(Game.isSceneReady('Crypt')).toBe(false);
    });
});
