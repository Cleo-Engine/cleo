// The runtime facade a user script reaches for session control: `import { App } from 'cleo'`.
// Scene switching goes through a host Studio's play mode / the player installs; with no host the
// scene members throw. Everything else forwards straight to CleoEngine.instance.

import { autoloadNode, autoloadNodes } from './scene/autoloads';
import type { Node } from './scene/nodes/node';
import { CleoEngine } from "./engine";
import { whenFramesSmooth } from "./loadingOverlay";
import { openScreen } from "./screens/loadingScreen";
import { Logger } from "./logger";
import type { RenderSettings } from "../graphics/renderer";
import type { SequenceNode, SequencePlayOptions } from "./scene/nodes/sequenceNode";
import { captureOutgoing, sceneMemoryIsCurrent } from "./save/session";
import { seededRandom } from "./math";
import type { NetEventTarget, SceneNet } from "./net/sceneNet";
import { setEventTransportResolver } from "./events/broker";
import { ScenePreloads, type LoadProgressListener, type PreparedScene } from "./scenePreload";
import { pageIsFullscreen, requestPageFullscreen } from "./fullscreen";

export type { LoadProgressListener, PreparedScene } from "./scenePreload";

// How an event sent `to` other machines finds its session: the scene of the node it is dispatched at (one process
// may run a host and its peers, each with a scene of its own), or, for a broadcast, the engine's current scene.
setEventTransportResolver((target) => {
  const net: SceneNet | null | undefined = (target as { scene?: { net?: SceneNet | null } | null } | null)?.scene?.net
    ?? CleoEngine.instance?.scene?.net;
  const send = net?.sendEvent;
  return send ? (channel, name, args, to, at, down) => send.call(net, channel, name, args, to, at as never, down) : null;
});

/** App.random's stream (see App.seedRandom). Seeded from the clock until an application seeds it. */
let randomStream: () => number = seededRandom((Date.now() ^ 0x5bd1e995) >>> 0);

export interface GameHost {
  /**
   * Switch the running application to another scene, by its name or id. Resolves once the new scene has
   * STARTED; reports its stages through `onProgress` along the way. With `prepared` (a scene this host built
   * ahead of time with {@link prepareScene}), enter that instead of building it.
   */
  loadScene(nameOrId: string, options?: { onProgress?: LoadProgressListener; prepared?: PreparedScene }): void | Promise<void>;
  /** The currently running scene's name. */
  currentSceneName(): string;
  /** Every scene name available to load at runtime. */
  sceneNames(): string[];
  /** The id of the scene `nameOrId` names, or null. A host that can preload has it. */
  resolveScene?(nameOrId: string): string | null;
  /**
   * Build scene `id` without entering it (App.preloadScene): read, unpacked, parsed and its meshes uploaded, not
   * started and not on the engine. Resolves with it, or null when there is no such scene or `signal` aborted.
   * Absent: the host cannot build ahead, and App.preloadScene does nothing.
   */
  prepareScene?(id: string, options: { onProgress?: LoadProgressListener; signal: AbortSignal }): Promise<PreparedScene | null>;
}

let host: GameHost | null = null;

/** The scenes built ahead of time (App.preloadScene). */
const standalone = new ScenePreloads();
function preloadCache(): ScenePreloads { return CleoEngine.instance?.context?.preloads ?? standalone; }
let hostVersion = 0;

/** Install (or clear, with null) the active application host. Called by Studio play loop / the player. */
export function setGameHost(h: GameHost | null): void {
  // A scene built ahead of time belongs to the host that built it.
  if (h !== host) {
    hostVersion++;
    CleoEngine.instance?.context?.preloads.release();
    standalone.release();
  }
  host = h;
}

function requireHost(): GameHost {
  if (!host) throw new Error('App scene control works only while the application runs (Play, or a published build).');
  return host;
}

const progressListeners = new Set<LoadProgressListener>();

/** What {@link App.movieRender} reports while Studio renders a sequence to video. */
export interface MovieRenderInfo {
  /** The Sequence node being filmed, and its name. */
  sequenceNodeId: string;
  sequenceName: string;
  width: number;
  height: number;
  fps: number;
}

let movieRender: MovieRenderInfo | null = null;

/** Host-facing: the movie being rendered, set before the scene starts and cleared after. */
export function setMovieRender(info: MovieRenderInfo | null): void {
  movieRender = info ? { ...info } : null;
}

export interface LoadSceneOptions {
  /**
   * Cover the switch with the application's loading screen, lifted once the new scene runs smoothly: Cleo's (the logo
   * filling with progress) unless the application restyled it or brought its own (`LoadingScreen`). `true`, or
   * `{ title }` to show under the heading in place of the application's name.
   *
   * A scene {@link App.preloadScene} has ready is entered at once, with no screen whatever this says. One still being
   * preloaded shows the screen until it is ready, unless this is `false`.
   */
  loadingScreen?: boolean | { title?: string };
}

/** What {@link App.preloadScene} takes. */
export interface PreloadSceneOptions {
  /** The build's progress: 0..1 and the stage it is in. */
  onProgress?: LoadProgressListener;
}

/**
 * @internal App.loadScene, with the choice of recording the scene being left into the save session's memory
 * (App.loadScene does; SaveGame.load does not: the scene it leaves is the past being undone).
 */
export function loadSceneInternal(nameOrId: string, options: LoadSceneOptions, opts: { capture: boolean }): Promise<void> {
  // Checked synchronously: a script that guards the call with try/catch (no host outside play) must see the
  // throw, not an unhandled rejection.
  const h = requireHost();
  // Before anything else, synchronously: the scene keeps running while the next one loads.
  if (opts.capture) captureOutgoing(h.currentSceneName());
  return runLoad(h, nameOrId, options);
}

/** How much of a load's bar a preload still under way fills; entering the scene it built is the rest. */
const PRELOAD_SHARE = 0.85;

function notifyProgress(fraction: number, stage: string): void {
  for (const listener of progressListeners) {
    try { listener(fraction, stage); } catch { /* a listener's failure is not the load's */ }
  }
}

async function runLoad(h: GameHost, nameOrId: string, options: LoadSceneOptions): Promise<void> {
  const id = h.resolveScene?.(nameOrId) ?? null;
  const preloads = preloadCache();
  const attachment = CleoEngine.instance?.context?.attachment.signal;
  const version = hostVersion;
  const current = () => version === hostVersion && !attachment?.aborted;
  const pending = id ? preloads.entry(id) : undefined;

  // Built ahead of time and still the scene the player would come back to: straight in, nothing to cover.
  if (id && pending?.prepared) {
    const prepared = preloads.take(id, sceneMemoryIsCurrent);
    if (prepared) {
      notifyProgress(0, 'Loading');
      if (!current()) { prepared.dispose(); return; }
      await h.loadScene(nameOrId, { prepared });
      notifyProgress(1, '');
      return;
    }
  }

  // A preload still under way (or one the save session made stale) shows the screen, unless the call says not to.
  const screen = options.loadingScreen ?? (pending ? true : undefined);
  const overlay = screen
    ? openScreen('scene', { title: typeof screen === 'object' ? screen.title : undefined, scene: nameOrId }, CleoEngine.instance?.viewport)
    : null;
  const report: LoadProgressListener = (fraction, stage) => {
    overlay?.update(fraction, stage);
    notifyProgress(fraction, stage);
  };
  report(0, 'Loading');
  try {
    let prepared: PreparedScene | null = null;
    if (id && pending && !pending.prepared) {
      // Wait for the build under way rather than starting another: its progress fills most of the bar.
      report(pending.fraction * PRELOAD_SHARE, pending.stage || 'Loading');
      const off = pending.onProgress((fraction, stage) => report(fraction * PRELOAD_SHARE, stage));
      try {
        const ready = await pending.done;
        if (!current() || pending.signal.aborted) return;
        if (ready) {
          if (preloads.entry(id) !== pending) return;
          prepared = preloads.take(id, sceneMemoryIsCurrent);
        }
      }
      finally { off(); }
    }
    if (!current()) { prepared?.dispose(); return; }
    const from = prepared ? PRELOAD_SHARE : 0;
    await h.loadScene(nameOrId, {
      onProgress: (fraction, stage) => report(from + (1 - from) * fraction, stage),
      ...(prepared ? { prepared } : {}),
    });
    report(1, '');
    if (overlay) await whenFramesSmooth();
  } finally {
    void overlay?.close();
  }
}

/** The scene `nameOrId` names on `h` when it can be preloaded, logging why when it cannot. */
function preloadTarget(h: GameHost, nameOrId: string): string | null {
  if (!h.prepareScene || !h.resolveScene) return null;
  const id = h.resolveScene(nameOrId);
  if (!id) {
    Logger.warn(`App.preloadScene: no scene '${nameOrId}'.`, 'Script');
    return null;
  }
  // Coming back into the scene being played rebuilds it from what the player leaves in it, which a copy built now
  // cannot know: there is nothing to build ahead.
  if (id === h.resolveScene(h.currentSceneName())) return null;
  return id;
}

export const App = {
  /**
   * A random number in [0, 1) from the application's own seeded stream. Gameplay rolls (loot, spread, AI choices)
   * belong on the host in a NetSync application (docs/design/netsync.md §6.9): roll there with this, and send peers the
   * result. Seed it with {@link seedRandom} to replay a run.
   */
  random(): number {
    return randomStream();
  },
  /** Restart {@link random}'s stream from `seed`: the same seed, the same numbers. */
  seedRandom(seed: number): void {
    randomStream = seededRandom(seed >>> 0);
  },

  /**
   * Load another scene by name or id. Resets scripts, physics, input and UI for the new scene, and
   * resolves once it has started (and, with a loading screen, once its first frames run smoothly).
   *
   *   await App.loadScene('Crypt', { loadingScreen: { title: 'The Crypt' } });
   *
   * The loading screen belongs to the host, not to either scene, so it stays up across the swap.
   *
   * The scene being left is remembered: its Saved nodes and `@save` fields come back as they were when the
   * player returns to it (see SaveGame).
   */
  loadScene(nameOrId: string, options: LoadSceneOptions = {}): Promise<void> {
    return loadSceneInternal(nameOrId, options, { capture: true });
  },
  /**
   * Build a scene now, while the player is still here, so that {@link loadScene} later enters it at once. Read,
   * unpacked, built and put on the GPU; not started, so nothing in it runs, plays or collides until then. Call it
   * when the player is heading that way: on entering the room before the door.
   *
   *   onTriggerEnter(other: Node) { if (other.isInGroup('player')) App.preloadScene('Crypt') }
   *
   * Resolves true once it is ready, false if it could not be (no such scene, the one being played, preloading off).
   * Asking again for a scene being built or built joins that build. {@link maxPreloadedScenes} (one by default) are
   * held at once: asking for another lets the oldest go. Switching scenes cancels pending builds. Ready scenes
   * stay cached until entered, evicted or released. Whatever both scenes place (a model, anywhere and at any
   * transform) is read and uploaded once and shared.
   *
   * A scene the player left, or a save loaded, since it was preloaded is built again when it is entered, so it comes
   * back as the player left it.
   */
  preloadScene(nameOrId: string, options: PreloadSceneOptions = {}): Promise<boolean> {
    const h = requireHost();
    const id = preloadTarget(h, nameOrId);
    if (!id) return Promise.resolve(false);
    const prepare = h.prepareScene!.bind(h);
    return preloadCache().request(id, (onProgress, signal) => prepare(id, { onProgress, signal }), options.onProgress);
  },
  /** Whether {@link preloadScene} has scene `nameOrId` ready, so {@link loadScene} would enter it at once. */
  isSceneReady(nameOrId: string): boolean {
    const id = host?.resolveScene?.(nameOrId);
    return !!id && preloadCache().isReady(id);
  },
  /** Let go of a preloaded scene (still being built, or ready), or, with no name, of every one. */
  releasePreload(nameOrId?: string): void {
    if (nameOrId === undefined) { preloadCache().release(); return; }
    const id = host?.resolveScene?.(nameOrId);
    if (id) preloadCache().release(id);
  },
  /**
   * How many scenes {@link preloadScene} holds at once: 1 by default. Each holds its own meshes and baked data in
   * memory beside the scene being played. 0 turns preloading off.
   */
  get maxPreloadedScenes(): number {
    return preloadCache().max;
  },
  set maxPreloadedScenes(count: number) {
    preloadCache().max = count;
  },
  /**
   * Listen to scene-load progress (0..1 and a stage name), for a loading UI of your own. Returns the
   * unsubscribe. Module-level, so it survives the switch it reports on.
   */
  onLoadProgress(listener: LoadProgressListener): () => void {
    progressListeners.add(listener);
    return () => { progressListeners.delete(listener); };
  },
  /** The name of the scene currently running. */
  get sceneName(): string {
    return host ? host.currentSceneName() : '';
  },
  /** Every scene name the running application can load. */
  sceneNames(): string[] {
    return host ? host.sceneNames() : [];
  },

  /**
   * The movie Studio is rendering, or null in a normal application. Set before the scene starts, so an application
   * that starts its cinematics from its own UI — a title menu's "Play intro" — can see in `onStart` which
   * sequence is being filmed and play it at once: nobody is there to press the button. Otherwise the
   * renderer plays the sequence itself.
   *
   *   if (App.movieRender?.sequenceNodeId === this.intro.id) this.playIntro()
   */
  get movieRender(): MovieRenderInfo | null {
    return movieRender;
  },

  /**
   * The application's autoload made from template `name` (its name or its id): one of the templates the project makes
   * once, when the application starts, and carries into every scene after (Options ▸ Project ▸ Published application ▸
   * Autoloads). Undefined before the application has started, or for a template that is not one.
   *
   *   const music = App.autoload<MusicDirectorNode>('Music Director')
   *   music?.play('Combat')
   */
  autoload<T extends Node = Node>(name: string): T | undefined {
    return autoloadNode(name) as T | undefined;
  },

  /** Every autoload of the application, in the order the project lists them. */
  get autoloads(): Node[] {
    return autoloadNodes();
  },

  /** Whether the application loop is paused (onUpdate stops running, physics stops stepping). */
  get isPaused(): boolean {
    return CleoEngine.instance?.isPaused ?? false;
  },
  /** Pauses the application loop: onUpdate stops firing, physics stops stepping, this.wait/after/every pause. */
  pause(): void {
    const engine = CleoEngine.instance;
    if (engine) engine.isPaused = true;
  },
  /** Resumes a paused application loop. */
  resume(): void {
    const engine = CleoEngine.instance;
    if (engine) engine.isPaused = false;
  },
  /** Pauses if running, resumes if paused. */
  togglePause(): void {
    const engine = CleoEngine.instance;
    if (engine) engine.isPaused = !engine.isPaused;
  },

  /** Milliseconds of unpaused application time since start — the same clock onUpdate's `time` argument uses. */
  get time(): number {
    return CleoEngine.instance?.timeSinceStart ?? 0;
  },

  /**
   * How fast application time runs: 1 real time, 0.5 half speed, 0 stops the simulation (scripts still get
   * onUpdate, with a delta of 0; unlike {@link pause}). Scales physics, timers, onUpdate's delta, animators,
   * particles and AI; input, camera rigs and UI keep real time. Resets to 1 when a scene loads.
   */
  get timeScale(): number {
    return CleoEngine.instance?.timeScale ?? 1;
  },
  set timeScale(scale: number) {
    const engine = CleoEngine.instance;
    if (engine) engine.timeScale = scale;
  },
  /** The scale the last frame actually ran at: {@link timeScale} times any slow motion or hit-stop in progress. */
  get effectiveTimeScale(): number {
    return CleoEngine.instance?.effectiveTimeScale ?? 1;
  },
  /** The last frame's delta in real seconds, before the time scale. */
  get unscaledDelta(): number {
    return CleoEngine.instance?.unscaledDelta ?? 0;
  },
  /**
   * Run application time at `scale` for `seconds` of REAL time, then back to {@link timeScale}, easing back over
   * the last `easeOut` share (default 0.3; 0 snaps). Overlapping calls keep the slower scale and the later end.
   *
   *   App.slowMotion(0.3, 1.5);   // a dramatic finisher
   */
  slowMotion(scale: number, seconds: number, options?: { easeOut?: number }): void {
    CleoEngine.instance?.dilate(scale, seconds, options);
  },
  /**
   * A hit-stop: application time drops to `scale` (default 0.2, 80% slower) for `seconds` of real time (default
   * 0.08), so a landed blow reads as heavy. The simulation never stops completely, so motion stays fluid.
   *
   *   App.hitStop();              // a light hit
   *   App.hitStop(0.14);          // a heavy one
   */
  hitStop(seconds: number = 0.08, scale: number = 0.2): void {
    // Two frames at least: on a slow machine 0.08 s is a single frame, which reads as a hitch, not a blow.
    CleoEngine.instance?.dilate(scale, seconds, { easeOut: 0.35, minFrames: 2 });
  },
  /** End any slow motion or hit-stop now ({@link timeScale} stays). */
  clearSlowMotion(): void {
    CleoEngine.instance?.clearDilation();
  },

  /** World gravity (m/s^2). Defaults to whatever the project config set; changeable at runtime. */
  get gravity(): [number, number, number] {
    return CleoEngine.instance?.physics.gravity ?? [0, -9.81, 0];
  },
  set gravity(g: [number, number, number]) {
    const engine = CleoEngine.instance;
    if (engine) engine.physics.gravity = g;
  },

  /**
   * The running scene's sequence player (a Sequence node) called `name`, or undefined.
   *
   *   App.sequence('Intro')?.pause();
   */
  sequence(name: string): SequenceNode | undefined {
    const scene = CleoEngine.instance?.scene;
    if (!scene) return undefined;
    for (const node of scene.sequences) if (node.name === name) return node;
    return undefined;
  },
  /**
   * Play the sequence called `name` from the start (or `options.from`), optionally binding its slots to other
   * nodes for this playback. Returns the player, whose `finished` resolves when it ends; undefined (with a
   * warning) when there is no such sequence.
   *
   *   await App.playSequence('Intro', { bindings: { Hero: this } })?.finished;
   */
  playSequence(name: string, options?: SequencePlayOptions): SequenceNode | undefined {
    const node = App.sequence(name);
    if (!node) {
      Logger.warn(`App.playSequence: no sequence named '${name}' in the running scene.`, 'Script');
      return undefined;
    }
    return node.play(options);
  },

  /** A snapshot of the current render/post-processing settings (exposure, bloom, motion blur, ...). */
  getRenderSettings(): RenderSettings | undefined {
    const engine = CleoEngine.instance;
    // A headless engine (the NetSync host) has no renderer and so no render settings.
    return engine && !engine.headless ? engine.renderer.getRenderSettings() : undefined;
  },
  /** Patch one or more render settings live — e.g. App.updateRenderSettings({ exposure: 1.5 }). */
  updateRenderSettings(settings: Partial<RenderSettings>): void {
    const engine = CleoEngine.instance;
    if (!engine || engine.headless) return;
    const renderer = engine.renderer;
    // `applyRenderSettings` resolves an absent tone mapper, bloom mode and Purkinje strength to their
    // defaults (a whole scene blob without one predates the setting), and likewise an absent exposure
    // compensation curve to none. A patch is not a scene: whatever is on now stays on.
    renderer.applyRenderSettings({
      toneMapper: renderer.toneMapper,
      bloomMode: renderer.bloomMode,
      purkinjeStrength: renderer.purkinjeStrength,
      exposureCompensationCurve: renderer.exposureCompensationCurve,
      ...settings,
    });
  },

  /** Whether the application fills the screen (see {@link setFullscreen}). */
  get isFullscreen(): boolean {
    return pageIsFullscreen();
  },
  /**
   * Fill the screen with the application, or leave fullscreen. In Studio's Play the view goes fullscreen with its UI;
   * a published application takes the whole page. A browser allows it only right after a click or a key press, so
   * call it from an input handler or a button's event (an `onUpdate` that saw the click this frame works too).
   * Resolves true once it is as asked, false when the browser refused (or a page that embeds the application does
   * not allow it).
   *
   *   @eventListener('ui:Pressed', { where: { name: 'Fullscreen' } })
   *   full() { void App.toggleFullscreen() }
   */
  setFullscreen(on: boolean): Promise<boolean> {
    const engine = CleoEngine.instance;
    const canvas = engine && !engine.headless ? engine.renderer.canvas : null;
    return requestPageFullscreen(on, canvas);
  },
  /** {@link setFullscreen} to the other state. */
  toggleFullscreen(): Promise<boolean> {
    return this.setFullscreen(!pageIsFullscreen());
  },
};

/**
 * The network, for code that is not a node's script (a node's script has `this.net`). In a single-player application
 * there is none: `Net.online` is false and `Net.isHost` true.
 */
export const Net = {
  /** In a NetSync session. */
  get online(): boolean {
    return !!CleoEngine.instance?.scene?.net;
  },
  /** This machine decides the application: the NetSync host, or any offline application. */
  get isHost(): boolean {
    const net = CleoEngine.instance?.scene?.net;
    return net ? net.role === 'host' : true;
  },
  /** This machine's PeerId: 0 on the host and offline. */
  get peerId(): number {
    return CleoEngine.instance?.scene?.net?.peerId ?? 0;
  },
  /** The session's game mode (`coop`, `deathmatch`…) on the host; '' on a peer and offline. */
  get mode(): string {
    return CleoEngine.instance?.scene?.net?.mode ?? '';
  },
  /**
   * Raise application event `name` with `payload` on other machines, where `@onEvent(name)` methods and GameEvents
   * listeners receive it. `to`: `'all'` (default: the host and every peer), `'peers'`, or `'host'`.
   * Offline it does nothing (there is no one else) — raise it locally with GameEvents.emit as usual.
   */
  emit(name: string, payload?: unknown, to: NetEventTarget = 'all'): void {
    CleoEngine.instance?.scene?.net?.emit(name, payload, to);
  },
};
