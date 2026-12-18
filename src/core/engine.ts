import { claimFeatures } from './features/registry';
import { EngineContext } from './engineContext';
import { Renderer } from "../graphics/renderer";
import { InputSystem } from "../input/inputSystem";
import type { PhysicsStepper } from '../physics/ports';
import { PhysicsSystem } from "../physics/physicsSystem";
import { describePhysicsCapabilities } from "../physics/pal/capabilities";
import { AISystem } from "../ai/aiSystem";
import { Logger } from "./logger";
import { Scene } from "./scene/scene";
import { engineEventBus, authoring } from "./eventBus";
import { frameHistory, gpuProfiler } from "../graphics/gpuProfiler";
import { frameStats } from "../graphics/renderStats";
import { engineStats, frameAccount } from "./engineStats";
import { TimeDilation, type DilateOptions } from "./timeDilation";
import { releaseDevice, setDevice } from "../graphics/rhi/deviceHandle";
import { NullDevice } from "../graphics/rhi/null/nullDevice";

interface CleoConfig {
  graphics?: {
    clearColor?: number[];
    shadowMapSize?: number;
    bloom?: boolean;
    /** Use deferred shading for opaque geometry (default true). Set false for the legacy forward path. */
    deferred?: boolean;
    /** Max distance covered by the directional cascaded shadow maps (default 100). */
    shadowDistance?: number;
    /**
     * Which graphics API to ask for (default 'webgl2'). A request, not a guarantee — see
     * `Renderer.backendFallbackReason`. Read once, when the device is acquired.
     */
    backend?: 'webgl2' | 'webgpu';
    /**
     * The shader programs to build at boot, written by publish from what the application uses (see
     * `programUsage.ts`). Absent builds every program (unless `lazyPrograms`). Anything missing from the
     * list is still built on first use, with a warning.
     */
    programs?: readonly string[];
    /** Use build-time program variants even without a `programs` list. A testing switch. */
    shaderVariants?: boolean;
    /**
     * Build only the core and editor programs at boot, and each project's own before its scene shows
     * (`Renderer.ensurePrograms`); anything else is built on first use. Studio's, whose one engine opens
     * project after project. Ignored with `programs`.
     */
    lazyPrograms?: boolean;
    /**
     * Pipeline recipes to build ahead of use (WebGPU), recorded in Studio and written by publish. See
     * graphics/shaderOptimizer/pipelineRecipes.ts.
     */
    pipelines?: readonly unknown[];
  },
  physics?: {
    gravity?: number[];
    /** Cap on physics substeps per frame. See `PhysicsSystem.maxSubsteps`. */
    maxSubsteps?: number;
    /** Metres from the camera past which dynamic bodies freeze. See `PhysicsSystem.simulationRange`. */
    simulationRange?: number;
    /** The most reacting bodies (powered ragdolls) at once. See `PhysicsSystem.maxPoweredRagdolls`. */
    maxPoweredRagdolls?: number;
    /**
     * Run the physics step in a Web Worker: 'on', 'auto' (when it pays) or 'off' (the default). Needs the
     * host to have set `PhysicsSystem.workerFactory`; without one the step stays on the main thread.
     */
    worker?: 'off' | 'on' | 'auto';
    /**
     * The physics engine to simulate with: 'jolt' (the default), 'rapier' or 'cannon'. A request this build
     * cannot run, or whose library fails to load, runs on cannon with the reason logged; see
     * `PhysicsSystem.backendFallbackReason`.
     */
    backend?: string;
    /** The project's collision layer names, index 0 being layer 1. See `PhysicsSystem.layerNames`. */
    layers?: readonly string[];
  }
  runtime?: {
    /** Longest frame delta the loop reports, seconds. See `CleoEngine.maxFrameDelta`. */
    maxFrameDelta?: number;
  }
  /**
   * No renderer, no canvas, no DOM: the engine simulates and draws nothing. GPU resources are made on a
   * {@link NullDevice}, so scenes with models parse and animate as usual. The loop is detached from the
   * start; the host advances it with {@link CleoEngine.stepFrame}. For the NetSync dedicated host
   * (docs/design/netsync.md §7) and other headless tools.
   */
  headless?: boolean;
}

/**
 * Longest frame delta, in seconds, the loop will report. Below 10 fps the whole application slows down rather
 * than taking bigger steps.
 *
 * Application time and wall-clock time diverge across a tab-out, GC pause or breakpoint — a `this.after(5, ...)`
 * spanning a 30s tab-out fires ~5s AFTER the tab returns. Physics advances by exactly this delta as well
 * (PhysicsSystem.update, in substeps of at most 1/60 s), so the simulation and the scripts never
 * disagree about how much time passed; that is why the cap is 0.1 s and not a third of a second — that
 * much in one frame is twenty physics substeps of work.
 */
const MAX_DELTA = 0.1;

/** Options for {@link CleoEngine.initialize}. */
export interface EngineInitializeOptions {
  /**
   * Called as initialization advances, for a loading screen: `device` (acquiring the GPU), `shaders`
   * (each program built, ~80 of them) and `physics`. With it, shader compilation yields to the browser
   * every few programs so the page can repaint; without it nothing changes.
   */
  onProgress?: (phase: 'device' | 'shaders' | 'physics', done: number, total: number) => void;
}

export class CleoEngine {
  private _lastTimestamp: number = performance.now();
  private _maxFrameDelta: number = MAX_DELTA;
  private _timeSinceStart: number = 0;
  private _ready: boolean = false;
  private _initializing: Promise<void> | null = null;
  private _cancelStartup?: (error: Error) => void;
  private _closed = false;
  private _frameDepth = 0;
  private _inputBound = false;
  private _listening = false;
  /** @internal */
  public readonly context = new EngineContext(InputSystem.instance);
  /** The application clock's speed: the time scale times any hit-stop running. See timeDilation.ts. */
  private _dilation = new TimeDilation();
  /** The last frame's delta before the time scale, and the scale it ran at. */
  private _unscaledDelta = 0;
  private _frameTimeScale = 1;

  private _viewport!: HTMLElement;
  /** Null when {@link headless}. */
  private _renderer: Renderer | null;
  private readonly _headless: boolean;
  private _physicsSystem: PhysicsSystem;
  private _aiSystem: AISystem = new AISystem();

  private _scene?: Scene;

  private _paused: boolean = true;

  /** True while the host steps the engine itself ({@link detachLoop}): no frame is scheduled. */
  private _loopDetached = false;
  /** The pending animation frame, so {@link detachLoop} can cancel it. */
  private _rafHandle: number | null = null;
  private _loop: (() => void) | null = null;
  private _runPending = false;

  /** Why {@link initialize} failed, or null. See {@link initializeError}. */
  private _initializeError: Error | null = null;

  public onUpdate: (delta: number, time: number) => void;
  public onPreInitialize: () => Promise<void>;
  public onPostInitialize: () => void;

  public static eventEmitter = engineEventBus;

  // Authoring gate for property-level SCENE_CHANGED events (the kinds fired from every setter). Default
  // false, so Play mode and a published application pay nothing. STRUCTURAL changes (add/remove/visible) ignore
  // it — the Scene relies on those for correctness. Delegates to `authoring.enabled` in eventBus.ts.
  public static get authoringMode(): boolean { return authoring.enabled; }
  public static set authoringMode(value: boolean) { authoring.enabled = value; }

  // The one engine running in this process; how the script-facing App facade reaches it (app.ts).
  private static _instance: CleoEngine | null = null;
  public static get instance(): CleoEngine | null { return CleoEngine._instance; }

  /**
   * The longest frame delta, in seconds, the loop reports (default 0.1 — see MAX_DELTA). A project option:
   * lower keeps the simulation finer on slow machines at the cost of the application running slower than real
   * time there; higher keeps real time at the cost of larger steps. Clamped to [1/240, 0.5].
   */
  public get maxFrameDelta(): number { return this._maxFrameDelta; }
  public set maxFrameDelta(seconds: number) {
    if (Number.isFinite(seconds)) this._maxFrameDelta = Math.min(0.5, Math.max(1 / 240, seconds));
  }

  constructor(config?: CleoConfig) {
    this._headless = !!config?.headless;
    // A headless engine is stepped by its host: there is no animation frame to schedule.
    this._loopDetached = this._headless;
    this._renderer = this._headless ? null : new Renderer({ clearColor: config?.graphics?.clearColor,
                                    shadowMapResolution: config?.graphics?.shadowMapSize,
                                    bloom: config?.graphics?.bloom,
                                    deferred: config?.graphics?.deferred,
                                    shadowDistance: config?.graphics?.shadowDistance,
                                    backend: config?.graphics?.backend,
                                    programs: config?.graphics?.programs,
                                    shaderVariants: config?.graphics?.shaderVariants,
                                    lazyPrograms: config?.graphics?.lazyPrograms,
                                    pipelines: config?.graphics?.pipelines });
    this._physicsSystem = new PhysicsSystem({
      gravity: config?.physics?.gravity || [0, -9.81, 0],
      backend: config?.physics?.backend,
      layers: config?.physics?.layers,
    });
    if (config?.physics?.maxSubsteps) this._physicsSystem.maxSubsteps = config.physics.maxSubsteps;
    if (config?.physics?.simulationRange) this._physicsSystem.simulationRange = config.physics.simulationRange;
    if (typeof config?.physics?.maxPoweredRagdolls === 'number') this._physicsSystem.maxPoweredRagdolls = config.physics.maxPoweredRagdolls;
    if (config?.physics?.worker) this._physicsSystem.setWorkerMode(config.physics.worker);
    if (config?.runtime?.maxFrameDelta) this.maxFrameDelta = config.runtime.maxFrameDelta;

    this.onUpdate = () => {};
    this.onPreInitialize = async () => {};
    this.onPostInitialize = () => {};

    this.context.lifetime.own(claimFeatures());
    CleoEngine._instance = this;
  }

  /**
   * Acquire the graphics device and bring the engine up. Awaitable because device acquisition is
   * asynchronous; nothing may construct a GPU resource — a Texture, a Mesh, a Material's shader —
   * until this has resolved. Idempotent, and also called by `run()` for embedders that never awaited it.
   *
   * Concurrent callers share the first caller's progress options and promise. On failure the engine
   * rolls back its resources, sets {@link initializeError} and permits retry. Host hooks must clean up
   * their own side effects. After {@link shutdown}, initialization always rejects.
   */
  public initialize(options: EngineInitializeOptions = {}): Promise<void> {
    if (this._closed) return Promise.reject(new Error('Engine has shut down'));
    if (this._initializing) return this._initializing;
    if (this._ready) return Promise.resolve();
    // Defer the first callback until the shared promise is visible, including to reentrant hosts.
    this._initializing = new Promise<void>((resolve, reject) => {
      this._cancelStartup = reject;
      void Promise.resolve().then(() => this._initializeOnce(options)).then(resolve, reject);
    });
    return this._initializing;
  }

  private _requireOpen(): void {
    if (this._closed) throw new Error('Engine has shut down');
  }

  private async _initializeOnce(options: EngineInitializeOptions): Promise<void> {
    try {
      this._requireOpen();
      const onProgress = options.onProgress;
      const report: EngineInitializeOptions['onProgress'] = onProgress && ((phase, done, total) => {
        this._requireOpen();
        onProgress(phase, done, total);
        this._requireOpen();
      });
      // The physics backend's library, if it has one to load (a WASM engine), loads while the GPU comes up.
      const physicsLoaded = this._physicsSystem.load();

      const renderer = this._renderer;
      if (renderer) {
        // Before InputSystem, which binds its listeners to the canvas, and before anything else touches
        // the GPU.
        report?.('device', 0, 1);
        await renderer.initialize();
        this._requireOpen();
        this.context.device = renderer.device;
        report?.('device', 1, 1);

        this._inputBound = true;
        InputSystem.initialize(renderer.canvas);
        window.addEventListener('resize', this._onWindowResize);
        this._listening = true;

        // With someone watching, compile in slices so the page can repaint between them; without, the
        // plain synchronous path every embedder has always taken.
        if (report) await renderer.preInitializeAsync((done, total) => report('shaders', done, total));
        else renderer.preInitialize();
      } else {
        // Headless: meshes, textures and programs are still made (a model parses, an animator poses), on a
        // device that keeps nothing.
        this.context.device = new NullDevice();
        setDevice(this.context.device);
      }
      this._requireOpen();
      await this.onPreInitialize();
      this._requireOpen();

      report?.('physics', 0, 1);
      await physicsLoaded;
      this._requireOpen();
      this._physicsSystem.initialize();
      const physics = this._physicsSystem;
      if (physics.backendFallbackReason)
        Logger.warn(`Physics runs on ${physics.backend} instead of ${physics.requestedBackend}: ${physics.backendFallbackReason}`, 'Runtime');
      if (physics.capabilities) Logger.info(`Physics ready — ${describePhysicsCapabilities(physics.capabilities)}`, 'Runtime');
      this.onPostInitialize();
      this._requireOpen();
      report?.('physics', 1, 1);

      this._initializeError = null;
      this._ready = true;
      Logger.info('Engine Ready')
    } catch (e) {
      if (!this._closed) {
        this._initializeError = e instanceof Error ? e : new Error(String(e));
        this._runPending = false;
        this._releaseSystems(true);
      }
      throw e;
    } finally {
      this._initializing = null;
      this._cancelStartup = undefined;
    }
  }

  /**
   * The error that stopped {@link initialize}, or null. A host that awaits `initialize()` gets it as a
   * rejection instead; `run()` is fire-and-forget, so this is that path's only signal.
   */
  public get initializeError(): Error | null { return this._initializeError; }

  public run(): void {
    if (this._closed || this._loop || this._runPending) return;
    if (this._ready) return this._startLoop();
    this._runPending = true;
    void this.initialize().then(() => {
      this._runPending = false;
      this._startLoop();
    }).catch(e => { if (!this._closed) Logger.error(e); });
  }

  private _startLoop(): void {
    if (!this._ready || this._closed || this._loopDetached || this._loop) return;
    // _lastTimestamp is set at CONSTRUCTION, which can be long before run(); without this reset the
    // whole gap is charged to the first frame's delta.
    this._lastTimestamp = performance.now();
    // The closure identifies this chain even after a detach/attach inside a frame.
    const loop = () => this._gameLoop(loop);
    this._loop = loop;
    loop();
  }

  /** Whether the loop is detached and the host steps the engine with {@link stepFrame}. */
  public get loopDetached(): boolean { return this._loopDetached; }

  /**
   * Stop scheduling frames: from here the host advances the engine itself with {@link stepFrame}. A movie
   * render does this so every frame is exactly 1/fps of application time, however long it took to draw.
   */
  public detachLoop(): void {
    this._loopDetached = true;
    this._loop = null;
    if (this._rafHandle != null) cancelAnimationFrame(this._rafHandle);
    this._rafHandle = null;
  }

  /** Give the frame loop back after {@link detachLoop}. The first frame's delta starts from now. */
  public attachLoop(): void {
    if (this._closed || !this._loopDetached || this._headless) return;
    this._loopDetached = false;
    if (this._ready) this._startLoop();
  }

  /**
   * Advance the engine by exactly `unscaledDt` seconds of real time — input, physics, the scene, then
   * (unless `render` is false) a frame — the way the loop does, but with no wall clock and no clamp. The
   * time scale and hit-stops apply to it as they do to a live frame. For a host that detached the loop.
   */
  public stepFrame(unscaledDt: number, options?: { render?: boolean }): void {
    if (this._closed) return;
    const dt = Number.isFinite(unscaledDt) ? Math.max(0, unscaledDt) : 0;
    this._tick(dt, options?.render !== false, false);
  }

  /**
   * Render the current state once, with no step: the same moment drawn again (a movie settling its light,
   * or taking another sample of a frame).
   */
  public renderFrame(): void {
    if (!this._closed && this._scene) this._renderer?.render(this._scene);
  }

  /** Final and idempotent. Disposes the current scene. Release it first to retain ownership. */
  public shutdown(): void {
    if (this._closed) return;
    this._closed = true;
    this._ready = false;
    this._runPending = false;
    this.detachLoop();
    this._cancelStartup?.(new Error('Engine has shut down'));
    this._cancelStartup = undefined;
    this._initializing = null;
    if (!this._frameDepth) this._finishShutdown();
  }

  private _finishShutdown(): void {
    const scene = this._scene;
    this._scene = undefined;
    this.context.closeAttachment();
    if (scene) scene.ai = undefined;
    this._cleanup(() => scene?.dispose());
    this.context.lifetime.close();
    this._cleanup(() => this._aiSystem.clear());
    this._releaseSystems(false);
    if (CleoEngine._instance === this) CleoEngine._instance = null;
  }

  private _cleanup(release: () => void): void {
    try { release(); } catch (e) { Logger.error(e); }
  }

  private _releaseSystems(retry: boolean): void {
    this._cleanup(() => retry ? this._physicsSystem.rollbackInitialization() : this._physicsSystem.dispose());
    if (this._listening) {
      this._listening = false;
      this._cleanup(() => window.removeEventListener('resize', this._onWindowResize));
    }
    if ((this._inputBound || this.context.device) && CleoEngine.instance === this) {
      this._inputBound = false;
      this._cleanup(() => this.context.input.dispose());
    }
    const renderer = this._renderer;
    if (renderer) {
      this._cleanup(() => renderer.dispose());
      if (retry) this._renderer = renderer.forRetry();
    }
    const gpu = this.context.device;
    this.context.device = undefined;
    if (gpu && !renderer) this._cleanup(() => releaseDevice(gpu));
  }

  private _gameLoop(loop: () => void): void {
    if (this._loopDetached || !this._ready || this._loop !== loop) return;
    this._rafHandle = null;
    try {
      // Clamped at the source, not per-consumer: _timeSinceStart accumulates this same value, so
      // physics, timers, node.update, onUpdate and `time` stay on one clock. See MAX_DELTA.
      const unscaled = Math.min((performance.now() - this._lastTimestamp) / 1000, this._maxFrameDelta);
      this._tick(unscaled, true, true);
      if (this._loop === loop) this._rafHandle = requestAnimationFrame(loop);
    } catch (e) {
      if (this._loop === loop) this._loop = null;
      Logger.error(e);
    }
  }

  /**
   * One frame: the body of the loop, shared by the rAF loop and {@link stepFrame}. `live` is the rAF loop,
   * the only caller whose wall-clock period means anything to the frame statistics.
   */
  private _tick(unscaled: number, render: boolean, live: boolean): void {
    this._frameDepth++;
    try {
      this._advanceFrame(unscaled, render, live, this._physicsSystem);
    } finally {
      if (--this._frameDepth === 0 && this._closed) this._finishShutdown();
    }
  }

  private _advanceFrame(unscaled: number, render: boolean, live: boolean, stepper: PhysicsStepper): void {
    const currentTimestamp = performance.now();
    // The time scale applies to everything that SIMULATES — physics, timers, scripts, animators, particles
    // — and not to input, camera rigs or UI, which keep the frame's real delta. A dilation (a hit-stop)
    // counts down in real time, and not while paused.
    const scale = this._paused ? this._dilation.scale : this._dilation.update(unscaled);
    const deltaTime = unscaled * scale;
    this._unscaledDelta = unscaled;
    this._frameTimeScale = scale;

    // FIRST in the frame: poll the pads, step the gestures, resolve every action. Nothing downstream
    // may read a half-built action table, and physics is downstream. Runs even while paused — a
    // paused application still has to see the action that unpauses it, and Studio's camera map is live
    // in edit mode. What pausing gates is DELIVERY to scripts, which Scene.update already handles.
    // Each phase timed here, by the loop that runs it — see core/engineStats.ts for what that fixed.
    let mark = performance.now();
    this.context.input.beginFrame(unscaled);
    if (this._closed) return;
    let now = performance.now();
    const inputMs = now - mark;
    let physicsMs = 0, sceneMs = 0, renderMs = 0;

    if (!this._paused) {
      mark = now;
      stepper.update(deltaTime, scale);
      if (this._closed) return;
      now = performance.now();
      physicsMs += now - mark;
      this._timeSinceStart += deltaTime * 1000;
    }

    const scene = this._scene;
    if (scene) {
      mark = now;
      scene.update(deltaTime, this._timeSinceStart, this._paused, unscaled);
      if (this._closed) return;
      now = performance.now();
      sceneMs = now - mark;
      // After every script, before the render: with the physics worker, this frame's changes and its
      // step go out now, and the worker steps while this thread renders. Nothing inline.
      // The scale the NEXT frame starts at goes with it: a hit-stop landed in this frame's scripts has
      // already lowered it, so the worker's step reaches only as far as that frame will go.
      if (!this._paused && this._scene === scene) {
        mark = now;
        stepper.endFrame(deltaTime, this._dilation.scale);
        if (this._closed) return;
        now = performance.now();
        physicsMs += now - mark;
      }
      mark = now;
      // The render clock's rate, should the project ask effects to follow the application's speed
      // (RenderSettings.effectsFollowTimeScale): this frame's scale, real time while paused.
      this._renderer?.setEffectsTimeScale(this._paused ? 1 : scale);
      if (render && this._scene === scene) this._renderer?.render(scene);
      if (this._closed) return;
      renderMs = performance.now() - mark;
    } else {
      // Nothing to draw, but textures may be streaming in for the scene to come (a player's boot waits on them).
      this._renderer?.pumpTextures();
    }

    this.onUpdate(deltaTime, this._timeSinceStart);
    if (this._closed) return;
    if (!live) {
      this.context.input.endFrame();
      return;
    }

    // Sampled here, in the loop that owns the clock: the Studio panels that read it unmount when
    // hidden. Unclamped wall-clock on purpose — a 300ms hitch is precisely what a p95 should show.
    frameHistory.push({
      frameMs: currentTimestamp - this._lastTimestamp,
      cpuRenderMs: frameStats.frameMs,
      gpuMs: gpuProfiler.totalMs,
    });

    engineStats.periodMs = currentTimestamp - this._lastTimestamp;
    engineStats.inputMs = inputMs;
    engineStats.physicsMs = physicsMs;
    engineStats.sceneMs = sceneMs;
    engineStats.renderMs = renderMs;
    this._lastTimestamp = currentTimestamp;
    // LAST: clear the per-frame accumulators. Must be the END and not the start — DOM events land
    // between rAF callbacks, so clearing here is what makes "everything that arrived during this
    // frame is visible during this frame" true. Same reason resetMouseVelocity sat here.
    this.context.input.endFrame();
    engineStats.loopMs = performance.now() - currentTimestamp;
    // The first turn has no previous one to measure an interval from.
    if (engineStats.periodMs < 1000) frameAccount.add(engineStats, frameStats.frameMs);
  }

  public setViewport(viewport: HTMLElement) {
    this._viewport = viewport;
    if (this._renderer) this._renderer.viewport = viewport;
  }

  public setScene(scene: Scene) {
    this._requireOpen();
    if (this._scene && this._scene !== scene) {
      this._scene.ai = undefined;
      this.context.detach(false);
      if (this._closed) return;
    }
    this._scene = scene;
    // Time scale and hit-stops belong to the scene that set them: never carried into the next one, or back
    // into Studio when Play stops.
    this._dilation.clear();
    this._dilation.base = 1;
    scene.update(0, 0, true);
    if (this._closed || this._scene !== scene) return;
    this._physicsSystem.scene = scene;
    // Binding CLEARS, which is the whole reason it goes through the system rather than being assigned:
    // Studio calls setScene on every tab switch, and per-scene AI state must not ride along.
    this._aiSystem.setScene(scene);
    scene.ai = this._aiSystem;
  }

  /**
   * Let go of the scene, keeping the engine: the loop runs on with nothing to step or draw until
   * {@link setScene}. The host owns the detached scene and must dispose it when done.
   */
  public releaseScene(): void {
    if (this._closed) return;
    this.context.detach(true);
    // The scene's GI volumes and light-probe work stop with it (and stop being reported as under way).
    this._renderer?.releaseSceneWork();
    this._dilation.clear();
    this._dilation.base = 1;
    this._physicsSystem.releaseScene();
    this._aiSystem.clear();
    if (this._scene) this._scene.ai = undefined;
    this._scene = undefined;
  }

  /**
   * Simulate with another physics backend from here on (a world cannot change engines, so this is a new
   * PhysicsSystem): built and loaded on `backend`, given the old one's settings, bound to the scene if there is
   * one, and the old one disposed. For a host that opens another project in the same engine. Resolves once the
   * new world is running; a backend that cannot load falls back to cannon, as at startup.
   */
  public async replacePhysics(options: { backend?: string }): Promise<PhysicsSystem> {
    this._requireOpen();
    const old = this._physicsSystem;
    const next = new PhysicsSystem({ gravity: old.gravity, backend: options.backend, layers: old.layerNames });
    next.maxSubsteps = old.maxSubsteps;
    next.simulationRange = old.simulationRange;
    next.maxPoweredRagdolls = old.maxPoweredRagdolls;
    next.simulationOrigins = old.simulationOrigins;
    next.profileStep = old.profileStep;
    try {
      await next.load();
      this._requireOpen();
      if (old !== this._physicsSystem) throw new Error('Physics replacement superseded');
      next.initialize();
      next.setWorkerMode(old.workerMode);
    } catch (e) {
      this._cleanup(() => next.dispose());
      throw e;
    }
    this._physicsSystem = next;
    old.dispose();
    if (this._scene) next.scene = this._scene;
    if (next.backendFallbackReason)
      Logger.warn(`Physics runs on ${next.backend} instead of ${next.requestedBackend}: ${next.backendFallbackReason}`, 'Runtime');
    if (next.capabilities) Logger.info(`Physics ready — ${describePhysicsCapabilities(next.capabilities)}`, 'Runtime');
    return next;
  }

  public onResize(): void {
    this._renderer?.resize();
  }

  /** The window's resize listener, one function so shutdown can take it off again. */
  private readonly _onWindowResize = () => this.onResize();

  /** Undefined before setScene, after releaseScene and after shutdown. */
  public get scene(): Scene | undefined { return this._scene; }
  public get viewport(): HTMLElement { return this._viewport; }

  /**
   * Where the view Studio works through sits on screen, in client (CSS) pixels: the editing pane of a
   * split viewport (`Renderer.setViewLayout`), else the whole viewport element. Pointer tools turn a mouse
   * position into a ray against this rectangle and `scene.activeCamera`, so they work in whichever pane
   * is being edited.
   */
  public viewRect(): DOMRect {
    const renderer = this.renderer;
    const pane = renderer.editingPaneRect;
    if (!pane) return this._viewport ? this._viewport.getBoundingClientRect() : new DOMRect();
    const canvas = renderer.canvas;
    const box = canvas.getBoundingClientRect();
    // Canvas pixels are CSS pixels as the renderer sizes them; scaled anyway, in case a host styles it.
    const sx = canvas.width > 0 ? box.width / canvas.width : 1;
    const sy = canvas.height > 0 ? box.height / canvas.height : 1;
    return new DOMRect(box.left + pane.x * sx, box.top + pane.y * sy, pane.w * sx, pane.h * sy);
  }
  /** The renderer. Throws on a {@link headless} engine, which has none: check that first. */
  public get renderer(): Renderer {
    if (!this._renderer) throw new Error('This engine runs headless: it has no renderer.');
    return this._renderer;
  }
  /** True for an engine made with `headless: true`: no renderer, no DOM, stepped by its host. */
  public get headless(): boolean { return this._headless; }
  /** The action-mapping input system: `engine.input.pressed('Jump')`, map enable/disable, rebinding. */
  public get input(): InputSystem { return this.context.input; }
  public get isPaused(): boolean { return this._paused; }
  public set isPaused(paused: boolean) {
    // Resuming is a menu closing: a click on the application may take the cursor again (Input.releaseMouse held it).
    if (this._paused && !paused) this.context.input.endCursorHold();
    this._paused = paused;
  }
  public get physics(): PhysicsSystem { return this._physicsSystem; }
  /** Navigation: which navmesh answers a path query, and what those queries cost. */
  public get ai(): AISystem { return this._aiSystem; }
  /** Milliseconds of unpaused application time since the engine started — the same clock onUpdate's `time` gets. */
  public get timeSinceStart(): number { return this._timeSinceStart; }

  /**
   * How fast application time runs: 1 is real time, 0.5 half speed, 0 stops the simulation while scripts still
   * get onUpdate (with a delta of 0). Multiplies with any running {@link dilate}.
   */
  public get timeScale(): number { return this._dilation.base; }
  public set timeScale(scale: number) { this._dilation.base = scale; }
  /** The scale the last frame ran at: the time scale times any dilation (a hit-stop) in progress. */
  public get effectiveTimeScale(): number { return this._frameTimeScale; }
  /** The last frame's delta in seconds before the time scale: what input, camera rigs and UI step by. */
  public get unscaledDelta(): number { return this._unscaledDelta; }
  /**
   * Slow application time to `scale` for `seconds` of REAL time, then return to the time scale (easing back over
   * the last `easeOut` share of it). Overlapping calls keep the slower scale and the later end.
   */
  public dilate(scale: number, seconds: number, options?: DilateOptions): void { this._dilation.dilate(scale, seconds, options); }
  /** End any running dilation now (the time scale stays). */
  public clearDilation(): void { this._dilation.clear(); }
}
