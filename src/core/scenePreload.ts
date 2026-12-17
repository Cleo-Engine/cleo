// Scenes built ahead of time (App.preloadScene): read, unpacked, parsed and uploaded while the player is still
// somewhere else, then held, inert, until App.loadScene enters them. An unstarted scene does nothing: its scripts'
// listeners bind at spawn, its sounds play from onStart, its bodies join the physics world only once the engine
// takes it, and the renderer draws only the engine's scene.
//
// The host builds (GameHost.prepareScene); this module keeps what it built: how many at once (one by default, the
// oldest let go first), joining a build already under way, and checking a held scene is still the one the player
// would come back to (sceneMemoryIsCurrent) before it is entered.

import type { Scene } from './scene/scene';
import { Logger } from './logger';

/** Progress of a scene load: 0..1, and a short name for the stage it is in. */
export type LoadProgressListener = (fraction: number, stage: string) => void;

/** A scene a host built ahead of time: parsed and uploaded, not started, not on the engine. */
export interface PreparedScene {
    /** The scene's id in the application's scene table. */
    readonly id: string;
    readonly scene: Scene;
    /** Let it go without entering it: its meshes, bodies and baked data go, unless another scene shares them. */
    dispose(): void;
}

/** How a host builds a scene ahead of time: reporting its stages, giving up when `signal` aborts. */
export type PrepareSceneFn = (onProgress: LoadProgressListener, signal: AbortSignal) => Promise<PreparedScene | null>;

/** One scene being built ahead of time, or built and waiting. */
export interface PreloadEntry {
    readonly id: string;
    /** Resolves true once the scene is ready, false when the build failed or was let go. */
    readonly signal: AbortSignal;
    readonly done: Promise<boolean>;
    /** The scene, once built. */
    readonly prepared: PreparedScene | null;
    /** The build's progress so far. */
    readonly fraction: number;
    readonly stage: string;
    /** Listen to the build's progress from here on. Returns the unsubscribe. */
    onProgress(listener: LoadProgressListener): () => void;
}

let stamps = 0;

class Entry implements PreloadEntry {
    public prepared: PreparedScene | null = null;
    public fraction = 0;
    public stage = '';
    public readonly abort = new AbortController();
    public get signal(): AbortSignal { return this.abort.signal; }
    public readonly listeners = new Set<LoadProgressListener>();
    /** When it was last asked for: the oldest goes first when there is no room. */
    public stamp = ++stamps;
    public done: Promise<boolean> = Promise.resolve(false);

    constructor(public readonly id: string) {}

    public onProgress(listener: LoadProgressListener): () => void {
        if (this.signal.aborted) return () => {};
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    public readonly report: LoadProgressListener = (fraction, stage) => {
        if (this.signal.aborted) return;
        this.fraction = fraction;
        this.stage = stage;
        for (const listener of [...this.listeners]) {
            if (!this.listeners.has(listener)) continue;
            try { listener(fraction, stage); } catch { /* a listener's failure is not the build's */ }
        }
    };
}

/** The scenes built ahead of time. One cache per engine. */
export class ScenePreloads {
    private _max = 1;
    private readonly _entries = new Map<string, Entry>();

    /** How many scenes may be held at once: one by default. 0 turns preloading off (and lets go of every one). */
    public get max(): number { return this._max; }
    public set max(count: number) {
        this._max = Math.max(0, Math.floor(Number.isFinite(count) ? count : 1));
        this._evict(this._max);
    }

    /** The scene `id` being built or waiting, if any. */
    public entry(id: string): PreloadEntry | undefined {
        return this._entries.get(id);
    }

    /** Whether scene `id` is built and waiting. */
    public isReady(id: string): boolean {
        return !!this._entries.get(id)?.prepared;
    }

    /**
     * Build scene `id` ahead of time with `build`, or join the build already under way (or done) for it. Makes room
     * first, letting the oldest go. Resolves true once it is ready, false when the build failed, was let go, or
     * preloading is off.
     */
    public request(id: string, build: PrepareSceneFn, listener?: LoadProgressListener): Promise<boolean> {
        const existing = this._entries.get(id);
        if (existing) {
            existing.stamp = ++stamps;
            if (listener) {
                if (existing.prepared) listener(1, '');
                else existing.listeners.add(listener);
            }
            return existing.done;
        }
        if (this._max <= 0) return Promise.resolve(false);
        this._evict(this._max - 1);

        const entry = new Entry(id);
        if (listener) entry.listeners.add(listener);
        this._entries.set(id, entry);
        // A host may be waiting on a read it cannot abort. Release its waiters immediately,
        // then dispose any result the host eventually hands back.
        const cancelled = new Promise<false>(resolve => {
            entry.signal.addEventListener('abort', () => resolve(false), { once: true });
        });
        const built = (async () => {
            let prepared: PreparedScene | null = null;
            try {
                prepared = await build(entry.report, entry.abort.signal);
            } catch (e) {
                if (!entry.abort.signal.aborted) Logger.error(`Preloading scene '${id}' failed: ${(e as Error)?.message ?? e}`, 'Game');
            }
            if (entry.abort.signal.aborted || this._entries.get(id) !== entry || !prepared) {
                entry.listeners.clear();
                prepared?.dispose();
                if (this._entries.get(id) === entry) this._entries.delete(id);
                return false;
            }
            entry.prepared = prepared;
            entry.report(1, '');
            entry.listeners.clear();
            return !entry.signal.aborted;
        })();
        entry.done = Promise.race([built, cancelled]);
        return entry.done;
    }

    /**
     * Take the built scene `id` to enter it: it leaves the cache. Null when it is not built yet, or when the save
     * session changed what the player left in it since (it is let go then, and the scene must be built again).
     */
    public take(id: string, sceneMemoryIsCurrent: (scene: Scene) => boolean): PreparedScene | null {
        const entry = this._entries.get(id);
        if (!entry?.prepared) return null;
        this._entries.delete(id);
        const prepared = entry.prepared;
        if (sceneMemoryIsCurrent(prepared.scene)) return prepared;
        prepared.dispose();
        return null;
    }

    /** Only completed builds transfer to the next attachment. */
    public cancelPending(): void {
        for (const entry of [...this._entries.values()]) {
            if (!entry.prepared && this._entries.get(entry.id) === entry) this.release(entry.id);
        }
    }

    /** Let go of scene `id`, or of every one: a build under way stops, a built scene is disposed. */
    public release(id?: string): void {
        for (const [key, entry] of [...this._entries]) {
            if (id !== undefined && key !== id) continue;
            if (this._entries.get(key) !== entry) continue;
            this._entries.delete(key);
            entry.listeners.clear();
            entry.abort.abort();
            try { entry.prepared?.dispose(); } catch (error) { Logger.error(error); }
        }
    }

    /** Let go of the oldest until at most `keep` remain. */
    private _evict(keep: number): void {
        while (this._entries.size > Math.max(0, keep)) {
            let oldest: Entry | null = null;
            for (const entry of this._entries.values()) if (!oldest || entry.stamp < oldest.stamp) oldest = entry;
            if (!oldest) return;
            this.release(oldest.id);
        }
    }
}
