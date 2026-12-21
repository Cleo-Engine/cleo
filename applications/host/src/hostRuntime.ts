// The application a dedicated host runs (docs/design/netsync.md §7): a published application (data.bin), loaded the way
// the browser player loads it (applications/studio/src/player/appContent.ts) onto a headless engine — no renderer,
// no audio, no DOM — and stepped at a fixed tick rate.
//
// What the player does and the host leaves out: textures, sounds, the renderer and its settings, the UI layer,
// touch controls, the window title, the shader library. What the host does that the player does not: it owns
// time (FixedTicker, deadline-driven), keeps per-tick timings, and never waits on a frame.

import { bringAutoloads, CleoEngine, GiBakeRegistry, Logger, InputSystem, restrictFeatures, setAbsentFeatureNames, setAppHost, setSaveStore, createMemorySaveStore, setScriptProvider, setScriptModuleProvider, resetScriptModules, setDataSourceConfig } from 'cleo';
import type { Scene } from 'cleo';
import { FixedTicker, realScheduler, type Scheduler } from '../../../src/netsync';
import { bufferSource, packsSource } from '../../studio/src/player/dataBinSource';
import { readDataHeader } from '../../studio/src/player/unpack';
import { buildAppScene, installAppContent, type AppContentSource } from '../../studio/src/player/appContent';
import { PLAYER_CONTRACT } from '../../studio/src/features/publish/pack';

/**
 * A published application, as files: data.bin, the pack files beside it when it keeps its data in packs (a packed
 * data.bin, layout version 3: `packs/<hash>.bin`), and, when its scripts were extracted at publish, app.scripts.js.
 */
export interface HostAppFiles {
    bin: ArrayBuffer | Uint8Array;
    /** Each pack file by its path beside data.bin (`packs/<hash>.bin`), or what reads one. */
    packs?: ReadonlyMap<string, Uint8Array> | ((file: string) => Uint8Array);
    /** The text of app.scripts.js. Absent for a pack that kept its scripts in the scenes (Play in window). */
    scripts?: string;
}

export interface HostRuntimeOptions {
    /** Simulation rate, Hz. Default 30. */
    tickRate?: number;
    /** Overrides the application's physics backend ('jolt', 'rapier', 'cannon'). */
    physicsBackend?: string;
    /** Keep the engine's Logger on. Default off, as a shipped application runs. */
    logging?: boolean;
    /**
     * How often AI agents perceive and probe for obstacles, in ticks, and how many path searches a tick may run
     * (Scene.aiDetail). Default 3, 2 and 1: a host with 50 agents could not afford every tick
     * (docs/design/netsync.md §7). { perceiveEvery: 1, probeEvery: 1 } keeps single-player behaviour exactly.
     */
    aiDetail?: { perceiveEvery: number; probeEvery: number; pathsPerFrame?: number };
    /**
     * Animators posed at a reduced rate by distance to the nearest player, foot IK off (the host draws nothing;
     * sockets and root motion still work). Default true.
     */
    animationLod?: boolean;
    scheduler?: Scheduler;
}

/** Per-tick timings, ms of host CPU for one tick (input, physics, scripts, animation). */
export interface TickStats {
    ticks: number;
    /** Ticks dropped because the host fell more than a few ticks behind. */
    skipped: number;
    lastMs: number;
    meanMs: number;
    p95Ms: number;
    maxMs: number;
}

const STATS_WINDOW = 300;

export class HostRuntime {
    /** Called before every tick, with the tick number (remote players' commands are applied here). */
    public onBeforeTick: ((tick: number) => void) | null = null;
    /** Called after every tick, with the tick number (the NetSync sync layer hooks in here). */
    public onTick: ((tick: number) => void) | null = null;
    /** Called after each scene has started (the entry scene and every App.loadScene). */
    public onSceneStarted: ((name: string) => void) | null = null;
    /** Where the players are (their characters): animation level of detail and the physics simulation range
     *  measure from them. None: every animation is far, and no body freezes for range. */
    public focusPoints: (() => ArrayLike<number>[]) | null = null;
    private _aiDetail: { perceiveEvery: number; probeEvery: number; pathsPerFrame?: number } = { perceiveEvery: 3, probeEvery: 2, pathsPerFrame: 1 };
    private _animationLod = true;

    private readonly _ticker: FixedTicker;
    private readonly _lifetime = new AbortController();
    private readonly _durations: number[] = [];
    private _ticks = 0;
    private _currentId = '';
    private _permanentBakes = new Set<string>();

    private constructor(
        public readonly engine: CleoEngine,
        private readonly _content: AppContentSource,
        public readonly tickRate: number,
        scheduler: Scheduler,
    ) {
        this._ticker = new FixedTicker(tickRate, (tick) => this._tick(tick), scheduler);
    }

    /** Load a published application onto a headless engine and start its entry scene (not ticking yet: see {@link start}). */
    public static async open(files: HostAppFiles, options: HostRuntimeOptions = {}): Promise<HostRuntime> {
        Logger.setEnabled(!!options.logging);
        const bytes = files.bin instanceof Uint8Array ? files.bin : new Uint8Array(files.bin);
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const source = bufferSource(buffer);
        const packOf = (file: string): Uint8Array => {
            const bytes = typeof files.packs === 'function' ? files.packs(file) : files.packs?.get(file);
            if (!bytes) throw new Error(`The application's pack file ${file} is missing: copy the packs/ folder beside data.bin.`);
            return bytes;
        };
        const header = await readDataHeader(source, null, {
            openPacks: packs => packsSource(packs, pack => {
                const bytes = packOf(pack.file);
                return bufferSource(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, false);
            }),
        });
        const data = header.manifest as any;
        if (typeof data.contract === 'number' && data.contract > PLAYER_CONTRACT) {
            throw new Error(`This application was published for player contract v${data.contract}; this host understands v${PLAYER_CONTRACT}.`);
        }

        // The engine's optional features the application was built with, and the names of the ones it went without.
        if (Array.isArray(data.config?.features)) restrictFeatures(data.config.features);
        setAbsentFeatureNames(data.config?.absentApi ?? null);

        const tickRate = options.tickRate ?? 30;
        const physics = { ...(data.config?.physics ?? {}) };
        if (options.physicsBackend) physics.backend = options.physicsBackend;
        // Main thread: the host has no other work for that thread, and a worker would add a tick of latency.
        delete physics.worker;
        const engine = new CleoEngine({ headless: true, physics, runtime: data.config?.runtime ?? {} });
        // Saves made on the host stay in memory (a host's application state is the session, not a save slot).
        setSaveStore(createMemorySaveStore(), { appVersion: typeof data.config?.saves?.version === 'number' ? data.config.saves.version : 0 });
        await engine.initialize();
        // Scripts may read actions; on the host nothing is ever pressed (remote players' input arrives in phase 4).
        InputSystem.instance.setMap(data.config?.input);
        // The application's live data sources (the Live data feature), before a binding reads one, as the player sets them.
        setDataSourceConfig(data.config?.data?.sources ?? []);

        // A new application: no script module evaluated for an application this process ran before may carry over.
        resetScriptModules();
        const content: AppContentSource = { source: header.source, header, claimed: new Set() };
        const runtime = new HostRuntime(engine, content, tickRate, options.scheduler ?? realScheduler);
        // A host has no camera: the application's simulation range is measured from the players' characters instead,
        // so a crate far from every player rests frozen (none connected: nothing freezes).
        engine.physics.simulationOrigins = () => runtime.focusPoints?.() ?? [];
        if (options.aiDetail) runtime._aiDetail = { ...options.aiDetail };
        runtime._animationLod = options.animationLod !== false;
        runtime._permanentBakes = await installAppContent(content);
        runtime._installScripts(files.scripts);

        const table = data.scenes ?? {};
        setAppHost({
            loadScene: (nameOrId: string) => {
                const id = runtime._resolve(nameOrId);
                if (!id) { Logger.warn(`loadScene: unknown scene "${nameOrId}"`, 'Host'); return; }
                engine.physics.clear();
                return runtime._startScene(id);
            },
            currentSceneName: () => table[runtime._currentId]?.name ?? '',
            sceneNames: () => Object.values(table).map((s: any) => s.name),
        });
        await runtime._startScene(data.entry in table ? data.entry : Object.keys(table)[0]);
        return runtime;
    }

    public get scene(): Scene {
        const scene = this.engine.scene;
        if (!scene) throw new Error('The host has no active scene.');
        return scene;
    }
    /** The application's fingerprint from its manifest (players compare it to join), or null for a pack too old to carry one. */
    public get contentHash(): string | null { return (this._content.header.manifest as any).contentHash ?? null; }
    public get sceneName(): string { return (this._content.header.manifest as any).scenes?.[this._currentId]?.name ?? ''; }
    public get running(): boolean { return this._ticker.running; }
    /** The application's config block from its manifest (`config.netsync` holds its NetSync settings). */
    public get config(): Record<string, any> { return (this._content.header.manifest as any).config ?? {}; }
    /** The application's first scene's name. */
    public get entrySceneName(): string {
        const data = this._content.header.manifest as any;
        const table = data.scenes ?? {};
        const id = data.entry in table ? data.entry : Object.keys(table)[0];
        return table[id]?.name ?? '';
    }

    /** Switch to the scene named (or with the id) `nameOrId`, as App.loadScene does: from its authored state. */
    public async loadScene(nameOrId: string): Promise<void> {
        const id = this._resolve(nameOrId);
        if (!id) throw new Error(`The application has no scene "${nameOrId}".`);
        this.engine.physics.clear();
        await this._startScene(id);
    }

    /**
     * Start ticking in real time. `originMs` is the scheduler time tick 0 was due — pass the NetSync session's
     * start, so tick numbers here and on the session clock (HostSession.tick()) are the same ticks.
     */
    public start(originMs?: number): void {
        if (!this._ticker.running) this._ticker.start(originMs, this._ticks);
    }

    public stop(): void { this._ticker.stop(); }

    /** Run `count` ticks now, as fast as possible (tests, benchmarks, fast-forward). */
    public step(count: number = 1): void {
        for (let i = 0; i < count; i++) this._tick(this._ticks);
    }

    public stats(): TickStats {
        const d = [...this._durations].sort((a, b) => a - b);
        const n = d.length;
        const round = (v: number) => Math.round(v * 1000) / 1000;
        return {
            ticks: this._ticks,
            skipped: this._ticker.skipped,
            lastMs: round(this._durations[n - 1] ?? 0),
            meanMs: round(n ? d.reduce((a, b) => a + b, 0) / n : 0),
            p95Ms: round(n ? d[Math.min(n - 1, Math.floor(n * 0.95))] : 0),
            maxMs: round(n ? d[n - 1] : 0),
        };
    }

    /** Stop and let go of the scene and the physics world. */
    public dispose(): void {
        if (this._lifetime.signal.aborted) return;
        this._lifetime.abort();
        this.stop();
        setAppHost(null);
        this.engine.shutdown();
    }

    private _tick(tick: number): void {
        this.onBeforeTick?.(tick);
        const t0 = performance.now();
        this._applyDetail();
        this.engine.stepFrame(1 / this.tickRate, { render: false });
        const ms = performance.now() - t0;
        this._durations.push(ms);
        if (this._durations.length > STATS_WINDOW) this._durations.shift();
        this._ticks = tick + 1;
        this.onTick?.(tick);
    }

    /** The AI detail on the scene, and each animator's level of detail from its distance to the nearest player. */
    private _applyDetail(): void {
        const scene = this.engine.scene;
        if (!scene) return;
        scene.aiDetail = this._aiDetail;
        if (!this._animationLod) return;
        const focus = this.focusPoints?.() ?? [];
        for (const node of scene.nodes as Set<any>) {
            if (node.nodeType !== 'model' || !node.animator) continue;
            const at = node.worldPosition;
            let d = Infinity;
            for (const f of focus) d = Math.min(d, Math.hypot(at[0] - f[0], at[1] - f[1], at[2] - f[2]));
            // As the renderer would for a model no camera sees: every 2nd frame near a player, every 4th beyond.
            node.cameraVisible = false;
            node.cameraDistance = d;
        }
    }

    private _resolve(nameOrId: string): string | undefined {
        const table = (this._content.header.manifest as any).scenes ?? {};
        if (table[nameOrId]) return nameOrId;
        return Object.keys(table).find((id) => table[id].name === nameOrId);
    }

    private _sceneBakes: string[] = [];

    private async _startScene(id: string): Promise<void> {
        const built = await buildAppScene(this._content, id, undefined, undefined, { signal: this._lifetime.signal });
        if (this._lifetime.signal.aborted) {
            built?.scene.dispose();
            return;
        }
        if (!built) throw new Error(`The application has no scene "${id}".`);
        this._currentId = id;
        const outgoing = this.engine.scene;
        // The application's autoloads: made in its first scene, carried alive into every one after (before the one left
        // goes).
        const autoloads = (this._content.header.manifest as any).config?.autoloads;
        bringAutoloads(built.scene, outgoing ?? null, Array.isArray(autoloads) ? autoloads : []);
        this.engine.setScene(built.scene);
        if (outgoing && outgoing !== built.scene) outgoing.dispose();
        // The GI captures of the scene just left go with it, unless the new one or a template uses them too.
        for (const bakeId of this._sceneBakes) if (!this._permanentBakes.has(bakeId) && !built.giBakeIds.includes(bakeId)) GiBakeRegistry.delete(bakeId);
        this._sceneBakes = built.giBakeIds;
        this.engine.isPaused = false;
        built.scene.start();
        this.onSceneStarted?.(this.sceneName);
    }

    /**
     * app.scripts.js assigns each node's compiled script to `window.CLEO_APP_SCRIPTS[id]` (and each module to
     * `window.CLEO_APP_MODULES[id]`). Run here with `window` bound to a plain object rather than a global one:
     * engine code reads `typeof window` to tell a browser from Node, and a global would lie to it. Run in this
     * realm (not node:vm), so what a script builds is the same Array and Float32Array the engine checks for.
     */
    private _installScripts(code: string | undefined): void {
        const holder: { CLEO_APP_SCRIPTS: Record<string, unknown>; CLEO_APP_MODULES: Record<string, unknown> } = {
            CLEO_APP_SCRIPTS: {}, CLEO_APP_MODULES: {},
        };
        if (code) new Function('window', code)(holder);
        setScriptProvider((id: string) => holder.CLEO_APP_SCRIPTS[id] as any);
        setScriptModuleProvider((id: string) => holder.CLEO_APP_MODULES[id] as any);
    }
}
