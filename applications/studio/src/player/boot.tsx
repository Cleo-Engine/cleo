import { featureFactory, bringAutoloads, CleoEngine, PhysicsSystem, TextureManager, AudioManager, parseSoundSettings, setAppHost, setScriptProvider, setScriptModuleProvider, Logger, InputSystem, shaderStats, nextFrame, GiBakeRegistry, installShaderLibrary, shadersAreLibraryHandles, restrictFeatures, setAbsentFeatureNames, setSaveStore, beginSaveSessionFrom, createBridgeSaveStore, createIndexedDbSaveStore, registeredTemplates, precompileTemplateScripts, mountSpawnWarmup, particleCopiesOf, openScreen, setAppIdentity, setBaseScreenStyle, setScreenAssets, setImageResolver, setBaseStartCards, startCards, Splash, resolveScriptModule, addScriptModuleSources, loadPlayerPrefs, mountCaptions, faceLibrary, parseFaceDef, adoptResidentMeshes, uploadSceneMeshes, setDataSourceConfig, setMapSourceConfig, setWorkerFactory, setRenderLayerNames } from 'cleo';
import { REMOTE_CONTENT_WORKER, installRawScanBuilders } from './remote/rawScans';
import { installRemoteModels } from './remote/remoteModels';
import type { BackendKind, LoadProgressListener, SaveStore, SaveDocument, Scene, LoadingScreenStyle, SplashCard, FaceDef, PreparedScene } from 'cleo';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, type AppPageInfo } from 'cleo/core/screens/cleoPage';
import { mountVirtualControls } from './virtualControls';
import { collectUiTextureIds, bootDeps, sceneDeps, type DataHeader } from './unpack';
import { buildAppScene, installAppContent, releaseSceneContent } from './appContent';
import { Residency } from './assetResidency';
import { installVideoSources } from './videoSources';
import type { DataBinSource } from './dataBinSource';
import { showError, setLoadingText, setBootProgress, setStartupView } from './pageStatus';
// The page status helpers, for the pages that import them from here (session.tsx).
export { showError, setLoadingText, hideLoadingWhenSmooth } from './pageStatus';
import { PLAYER_CONTRACT, type PackManifest } from '../features/publish/pack';
import { physicsBackendOverride, physicsWorkerOverride } from '../features/options/projectSettings';

// The data-driven runtime for a packed Cleo application (data.bin: every scene, mesh and texture), shared by the
// two pages that run one. data.bin is read a range at a time from a DataBinSource (dataBinSource.ts): the header and
// manifest before boot, then what the boot set needs (its textures, sounds and clips), then each scene's chunks,
// textures, sounds and clips as it loads, let go of again once a scene that does not need them has taken its place
// (assetResidency.ts). Nothing here holds the whole file, and what is read is let go once the engine has it
// (TextureManager.setRetention, a fresh copy of a scene's JSON per visit). A data.bin before version 3 lists no
// scene's needs: its boot set is everything, as it always was (unpack.ts normalizeLegacy).
//
//   - index.tsx, the PUBLISHED player (public/player/app.js), silent, its scripts precompiled;
//   - session.tsx, Play in window (play.html), which runs Studio's application in a process of its own, with
//     the Logger on and scripts compiled from source.
// It mirrors Studio's play lifecycle (Scene.parse -> setScene -> run -> scene.start). The UI is scene
// nodes, painted into #ui-root.
//
// Must not import the physics worker itself: the published player starts physics-worker.js, its build's
// second entry, and Studio's play window Studio's own worker module. Each page passes its factory.

export interface PlayerBootOptions {
  /** Where data.bin is read from. */
  source: DataBinSource;
  /** Its header and manifest, read before the engine loads (the shaders are installed from it). */
  header: DataHeader;
  /** Keep the engine Logger on. A shipped application runs silent; Play in window forwards it to Studio. */
  logging?: boolean;
  /** The graphics API to ask for, over the pack's. Play in window passes Studio's own preference. */
  graphicsBackend?: BackendKind;
  /** Makes the physics worker (PhysicsSystem.workerFactory), for the project's Physics thread option. */
  physicsWorkerFactory: () => Worker;
  /** Makes the worker Gaussian Splats nodes sort their splats in (engine src/splats/sorter.ts); absent: they sort here. */
  splatSortWorkerFactory?: () => Worker;
  /**
   * Makes the worker content read from a URL is built and parsed in (./remote/remoteContentWorker.ts): capture files,
   * glTF models. Absent: they are refused.
   */
  remoteContentWorkerFactory?: () => Worker;
  /**
   * Loads and installs the engine's optional features the application was built with (`config.features`): the published
   * player's, each a chunk of its own (src/modules/loaders.ts). Absent where the whole engine is already
   * installed (Play in window), which then restricts itself to the application's features instead.
   */
  loadFeatures?: (ids: readonly string[]) => Promise<void>;
  /** Called after each scene has started: the entry scene and every App.loadScene. */
  onSceneStarted?: (name: string) => void;
  /** A last edit to every scene's JSON before it is parsed (Play in window: the scripts saved since it started). */
  prepareScene?: (sceneJson: any) => void;
  /**
   * Where the application's saves go. Defaults to the desktop shell's files (`window.cleoSaves`) when the page has
   * them, else IndexedDB under the application's namespace (`config.saves`). Play in window passes Studio's Play
   * store, which its Saves panel reads.
   */
  saveStore?: SaveStore;
  /** A save to start from instead of a fresh application (Play from save): its scene is the one that starts. */
  startFromSave?: () => Promise<SaveDocument | null>;
  /**
   * Where Cleo's logo and the brand typeface are served for the loading screens: a published application has
   * cleo/logo.png and cleo/outfit.ttf beside it (Publish writes them); Play in window passes Studio's own brand files.
   */
  screenAssets?: { logo: string; logoPixels: string; font?: string };
  /** A failure past boot: a scene switch that threw. Defaults to {@link showError}. */
  onError?: (err: unknown) => void;
  /**
   * Build every shader a scene can draw with, what it can spawn included, before it starts (default true): under the
   * loading screen, not on the first frame something appears (a gun's first shot). False starts it at once.
   */
  prepareShaders?: boolean;
  /**
   * Join a NetSync host instead of playing alone (docs/design/netsync.md, phase 9): the application's scene is loaded
   * as a follower of the host's, this player's character predicted here.
   */
  netsync?: PlayerNetSync;
}

/** Where an application's NetSync host is, and how to join it (a join ticket from the allocator, or Play › Multiplayer). */
export interface PlayerNetSync {
  endpoint: import('cleo/netsync/index').HostEndpoint;
  connectOptions?: import('cleo/netsync/index').ConnectOptions;
  name?: string;
  token?: string;
  /** A worse network than the real one, simulated on this side (Play › Multiplayer's per-player conditions). */
  conditions?: import('cleo/netsync/index').LinkConditions;
  /** Called once joined, with the client (the debugger reads it). */
  onJoined?: (client: import('cleo/netsync/index').NetSyncClient) => void;
}

export interface PlayerHandle {
  engine: CleoEngine;
  /** The running scene's name. */
  currentSceneName(): string;
}

/** Texture and sound reads in flight at once: enough to keep the decoders busy, few enough not to hold them all. */
const ASSET_READS = 6;

/** A colour-grading LUT strip (N tiles of N x N, see colorGrading.lutSizeOf), whose image the grading pass reads. */
function isLutShaped(width: number, height: number): boolean {
  return height >= 2 && height <= 64 && width === height * height;
}

const NEEDS_WEBGPU =
  'This application needs WebGPU, which this browser or graphics card does not provide.\n\n' +
  'Try a current Chrome or Edge, or update the graphics driver. (The application was published without its\n' +
  'WebGL 2 shaders: Options ▸ Project ▸ WebGL 2 fallback.)';

/** Throw the reason a WebGPU-only application cannot run here, if it cannot: no WebGPU, or no adapter for it. */
async function requireWebGPU(): Promise<void> {
  const gpu = (navigator as any).gpu;
  const adapter = gpu ? await gpu.requestAdapter().catch(() => null) : null;
  if (!adapter) throw new Error(NEEDS_WEBGPU);
}

/** The graphics and physics the engine started on, to the console, with why when either is not the one asked for. */
function reportBackends(engine: CleoEngine, graphicsAsked: string | undefined): void {
  const renderer = engine.renderer, physics = engine.physics;
  console.info(`[Cleo] graphics: ${renderer.backend}, physics: ${physics.backend}`);
  if (renderer.backendFallbackReason)
    console.warn(`[Cleo] graphics runs on ${renderer.backend} instead of ${graphicsAsked ?? 'webgpu'}: ${renderer.backendFallbackReason}`);
  if (physics.backendFallbackReason)
    console.warn(`[Cleo] physics runs on ${physics.backend} instead of ${physics.requestedBackend}: ${physics.backendFallbackReason}`);
}

/** Boot the application in `buffer` and start its entry scene. Resolves once that scene has started. */
export async function bootPlayer(options: PlayerBootOptions): Promise<PlayerHandle> {
  // Before anything else, so nothing logs past a shipped application's switch-off.
  // Uncaught crashes still surface through showError, which is Logger-independent.
  Logger.setEnabled(!!options.logging);
  const fail = options.onError ?? showError;

  const { source, header } = options;
  const data = header.manifest;
  // The buffer source's reads are views onto the one resident file: which geometries a scene has had, so a
  // later reader copies (readChunkSet). Owning sources start afresh per read and ignore it.
  const claimed = new Set<string>();

  // Refuse a data.bin from a packer newer than this bundle. Only a NEWER pack is fatal; an older one
  // carries no `contract` field at all. A throw, not Logger: Logger is off by now in a shipped application.
  if (typeof data.contract === 'number' && data.contract > PLAYER_CONTRACT)
    throw new Error(
      `This application was published for application format v${data.contract}, but this player only understands ` +
      `v${PLAYER_CONTRACT}. Rebuild the player ("npm run build:player") and publish again.`
    );

  // The published player's shaders are handles onto the library the application carries (src/graphics/
  // shaderLibrary.ts), and they are read from the moment the engine starts. Play in window's are inline.
  if (data.shaders) installShaderLibrary(data.shaders);
  else if (shadersAreLibraryHandles())
    throw new Error('This data.bin carries no shaders: it was packed for another player. Publish it again.');
  // An application published without its WebGL 2 shaders (Options ▸ Project ▸ WebGL 2 fallback off) needs WebGPU:
  // said here, before the engine would fall back to a WebGL 2 it has no shaders for.
  if (data?.config?.graphics?.webgl2 === false) await requireWebGPU();

  // The engine's optional features this application was built with (Project ▸ Features), before anything parses or the
  // engine is built: a feature's node types, scene lists and render subsystems come from them. Play in window runs
  // the whole engine, restricted to the same set, so it plays what a publish ships.
  const features: readonly string[] | undefined = Array.isArray(data?.config?.features) ? data.config.features : undefined;
  if (features) {
    if (options.loadFeatures) await options.loadFeatures(features);
    else restrictFeatures(features);
  }
  // Script names of the features the application goes without, which then say so rather than read undefined.
  setAbsentFeatureNames(data?.config?.absentApi ?? null);

  // The loading screens and intro cards (src/core/screens): the application's name and version, the project's Splash
  // and loading settings (from the page Publish wrote, else the pack's), Cleo's logo, and texture images read from
  // data.bin. Then the startup script, which may restyle or replace all of it, and the start-up screen, opened over
  // the one the page shows (#cleo-loading) so the two are one element where they look alike.
  const packedTextures = new Map((data.textures ?? []).map(t => [t.id, t]));
  const readTexture = (t: { o: number; l: number; mime: string }) => source.readBlob(header.blobStart + t.o, t.l, t.mime);
  const pageInfo = (window as any).CLEO_APP_INFO as AppPageInfo | undefined;
  const packSplash = ((data as any).splash ?? {}) as { style?: LoadingScreenStyle; cards?: SplashCard[]; madeWithCleo?: boolean };
  const splash = pageInfo ?? packSplash;
  const appInfo = ((data as any).app ?? {}) as { name?: string; version?: string };
  setAppIdentity({
    name: pageInfo?.name || appInfo.name || data?.config?.window?.title || document.title,
    version: pageInfo?.version ?? appInfo.version ?? '',
  });
  setScreenAssets(options.screenAssets ?? { ...CLEO_LOGO_FILES, font: CLEO_BRAND_FONT.font });
  setBaseScreenStyle((splash.style ?? null) as LoadingScreenStyle | null);
  setBaseStartCards((splash.cards ?? null) as SplashCard[] | null, { madeWithCleo: !!splash.madeWithCleo });
  // Textures encoded for the GPU (KTX2, features/publish/ktx2Textures.ts) are transcoded by a part of the player's
  // own, loaded only when some texture is one. Installed before anything asks for a texture's image.
  if ((data.textures ?? []).some(t => t.mime === 'image/ktx2'))
    await import('./ktx2Transcoder').then(m => m.installKtx2Transcoder(),
      e => Logger.warn(`The KTX2 transcoder did not load, so textures encoded for the GPU are not drawn: ${e?.message ?? e}`, 'Player'));
  setImageResolver(async id => {
    const t = packedTextures.get(id);
    if (!t) return null;
    // A KTX2 texture is shown as a PNG of its level 0: no browser decodes KTX2.
    const blob = t.mime === 'image/ktx2' ? await TextureManager.Instance.decodableBlob(id, await readTexture(t)) : await readTexture(t);
    return blob ? URL.createObjectURL(blob) : null;
  });
  // Script modules (shared code scripts import), keyed by module id: a published application's precompiled, a pack that
  // kept its sources' (Play in window) registered too. Evaluated lazily on first import and kept for the whole
  // session, so a module's state survives App.loadScene. Set here, before anything imports one: the startup script.
  setScriptModuleProvider(id => ((window as any).CLEO_APP_MODULES ?? {})[id]);
  addScriptModuleSources(data.modules);
  const startupScript = (data as any).startupScript;
  if (typeof startupScript === 'string' && startupScript) {
    try { resolveScriptModule(startupScript); }
    catch (e) { console.error(`The startup script ${startupScript} failed, so the application starts without it:`, e); }
  }
  setStartupView(openScreen('startup', {}, document.body, { adopt: document.getElementById('cleo-loading') }));
  // The application's intro cards play over the start-up screen while loading goes on behind them; the first scene
  // starts once they have ended.
  const introCards = Splash.play(startCards()).catch(() => { /* cards never hold the application back */ });

  // Startup shader profile: every program's build time is recorded (shaderStats) and readable from
  // devtools as CLEO_SHADER_STATS. `?shaderProfile` (the desktop build: launch with --shader-profile)
  // also finishes the GPU after each build, so queued driver work is charged to the right program.
  (window as any).CLEO_SHADER_STATS = shaderStats;
  if (new URLSearchParams(location.search).has('shaderProfile')) shaderStats.syncEach = true;

  // The project's Physics thread option (config.physics.worker) needs a way to make the worker; where one
  // cannot start, the step stays on the main thread.
  PhysicsSystem.workerFactory = options.physicsWorkerFactory;
  if (options.splatSortWorkerFactory) setWorkerFactory('splatSort', options.splatSortWorkerFactory);
  if (options.remoteContentWorkerFactory) {
    setWorkerFactory(REMOTE_CONTENT_WORKER, options.remoteContentWorkerFactory);
    installRawScanBuilders();
    installRemoteModels();
  }
  const graphics = data?.config?.graphics ?? { clearColor: [0, 0, 0, 1] };
  // The graphics API: the one the page asks for (Play in window: Studio's), else the one the application was published
  // to run on (Options ▸ Project ▸ Publishing). A WebGPU-only application asks for WebGPU whatever the page
  // prefers: it has no WebGL 2 shaders to fall back on. An application from before either runs on the engine's default.
  const backend = graphics.webgl2 === false ? 'webgpu' : (options.graphicsBackend ?? graphics.backend);
  const engine = new CleoEngine({
    graphics: backend ? { ...graphics, backend } : graphics,
    // Gravity, max substeps, the physics backend, and the frame-delta cap: the project's engine options
    // (Options ▸ Engine). `?physicsBackend=` asks for another backend, for a comparison.
    physics: { ...(data?.config?.physics ?? {}), backend: physicsBackendOverride() ?? data?.config?.physics?.backend },
    runtime: data?.config?.runtime ?? {},
  });
  // `?physicsWorker=off|on|auto` (or localStorage.cleo_physics_worker) overrides the project's choice here.
  const workerOverride = physicsWorkerOverride();
  if (workerOverride) engine.physics.setWorkerMode(workerOverride);
  // The project's mixer and spatial budget, before any scene parses (absent: the four built-in buses at unity), then
  // its output volume and window title (Options ▸ Engine / Project). Older builds carry none of them.
  AudioManager.Instance.configure(data?.config?.audio ?? {});
  // The application's faces (`config.faces`), before any scene parses: Face nodes, models and skeletons name them by
  // id.
  faceLibrary.set((Array.isArray(data?.config?.faces) ? data.config.faces : []).map(parseFaceDef).filter((f: FaceDef | null): f is FaceDef => !!f));
  // The application's live data sources (`config.data.sources`, the Live data feature), before a binding reads one.
  setDataSourceConfig(data?.config?.data?.sources ?? []);
  // Its own map sources (`config.data.maps`, the Map tiles feature).
  setMapSourceConfig(data?.config?.data?.maps ?? []);
  // The render layers' names (the engine's renderLayers.ts), which its scripts find layers by. Absent: none named.
  setRenderLayerNames(Array.isArray(data?.config?.renderLayers) ? data.config.renderLayers : null);
  const masterVolume = data?.config?.audio?.masterVolume;
  if (typeof masterVolume === 'number') AudioManager.Instance.mixer.masterVolume = masterVolume;
  const title = data?.config?.window?.title;
  if (typeof title === 'string' && title.trim()) document.title = title.trim();

  // Where Saves writes (Options ▸ Project ▸ General ▸ Saves). A desktop application's shell lends it a folder of
  // files; a web application keeps them on its origin, under its own namespace, so two applications served from one
  // site do not read each other's.
  const saves = data?.config?.saves ?? {};
  const bridge = (window as any).cleoSaves;
  const saveStore = options.saveStore ?? (bridge
    ? createBridgeSaveStore(bridge)
    : createIndexedDbSaveStore({ dbName: 'cleo-saves', namespace: String(saves.namespace || title || 'app') }));
  setSaveStore(saveStore, { appVersion: typeof saves.version === 'number' ? saves.version : 0 });
  // The player's own preferences (captions, today), kept in the same storage: read before anything shows.
  await loadPlayerPrefs();

  // Everything below this line constructs or resizes GPU resources, so the device must exist first.
  // With a progress callback the engine takes the yielding boot path: shaders compile in parallel (when
  // the driver allows) while the loading screen stays live and counts them.
  setBootProgress('device', 0, 'Starting the graphics');
  await engine.initialize({
    onProgress: (phase, done, total) => {
      if (phase === 'shaders') setBootProgress('device', 0.1 + 0.9 * (total > 0 ? done / total : 1), `Compiling shaders ${done} / ${total}`);
    },
  });
  setBootProgress('textures', 0, 'Loading…');
  // What the application runs on, said even with the Logger off (a shipped application's): a backend it fell back from
  // would otherwise go unnoticed.
  reportBackends(engine, backend);

  engine.renderer.applyRenderSettings(data?.config?.render);
  // Before engine.run(), so frame one already has bindings. An older build's bin carries no
  // `config.input`; parseInputMap reads that as the shipped defaults rather than as no bindings at all.
  InputSystem.instance.setMap(data?.config?.input);
  // An application built without the Input feature (Project ▸ Features; config.features lists what it was built with,
  // absent on older builds) takes no input: every action map off, no pointer capture, no touch controls.
  const takesInput = !Array.isArray(data?.config?.features) || data.config.features.includes('input');
  if (!takesInput) for (const map of InputSystem.instance.map.maps) InputSystem.instance.disableMap(map.name);

  const viewport = document.getElementById('app-viewport');
  if (!viewport) throw new Error('Missing #app-viewport element');
  engine.setViewport(viewport);
  engine.input.preventDefault = true;
  // As Studio's Play does: a click on the application captures the mouse (mouse-look is gated on the lock),
  // and the UI/Cancel action lets it go again. Not inside a page that embeds the application (Options ▸ Project ▸
  // Embedding): there a click picks, and the page keeps its pointer.
  const embedded = data?.config?.embed?.enabled === true && window.parent !== window;
  InputSystem.instance.pointerLockOnClick = takesInput && !embedded;
  InputSystem.instance.onAction('UI/Cancel', state => {
    if (state.started) InputSystem.instance.releasePointerLock();
  });

  // `getScene` must stay a FUNCTION: App.loadScene replaces engine.scene wholesale.
  const uiRoot = document.getElementById('ui-root');
  if (uiRoot) {
    // The application's UI nodes, drawn by React: a part of the player of its own, loaded only by an application built
    // with the UI feature (or an older one, which lists no features). This file holds no JSX, or the JSX runtime would
    // bring React back into every application.
    if (!features || features.includes('ui')) (await import('./uiHost')).mountUILayer(uiRoot, () => engine.scene ?? null);
    // The touch controls (plain DOM), on a device with a touch screen.
    mountVirtualControls(uiRoot, takesInput ? InputSystem.instance.map.virtualControls : []);
    // The captions (plain DOM): what is said and heard, when the player has them on.
    mountCaptions(uiRoot);
    // The layout pass anchors to #ui-root, not the canvas, which may be render-scaled.
    const pushViewport = () => {
      const rect = uiRoot.getBoundingClientRect();
      engine.scene?.setUIViewport(rect.width, rect.height, window.devicePixelRatio || 1);
    };
    pushViewport();
    new ResizeObserver(pushViewport).observe(uiRoot);
  }

  engine.isPaused = false;
  engine.run();

  // Where the application's chunks are, for the scenes and templates (appContent.ts, shared with the NetSync host).
  const content = { source, header, claimed };
  // What a texture keeps once its image is on the GPU: neither its encoded bytes nor, mostly, its decoded image.
  // Kept: the images something reads after upload — a UI image shows its texture's (as an <img>), the colour
  // grading pass reads a LUT strip's. Anything else asked for later (a script pointing a UI image elsewhere)
  // is read from data.bin and decoded again (TextureManager.ensureImage).
  const uiTextures = new Set<string>(data.uiTextures ?? []);
  if (!data.uiTextures) {
    // Before version 3 the scenes are in the manifest to find them in.
    for (const entry of Object.values(data.scenes ?? {})) if (entry.scene) collectUiTextureIds(entry.scene, uiTextures);
    for (const t of (data.templates ?? [])) collectUiTextureIds(t.node, uiTextures);
  }
  TextureManager.Instance.setRetention({
    keep: (id, width, height) => uiTextures.has(id) || isLutShaped(width, height),
    reload: async id => { const t = packedTextures.get(id); return t ? readTexture(t) : null; },
  });

  // The textures cameras draw into have no file: registered here, before any scene names one, and kept.
  for (const t of data.renderTextures ?? []) TextureManager.Instance.addRenderTexture(t.width, t.height, t.config, t.id);

  // Textures and sounds are referenced by id. Each is loaded when the boot set or a scene that needs it does
  // (assetResidency.ts), a few reads at a time, and let go of once no scene alive needs it. A KTX2 texture is streamed
  // (TextureManager.addStreamedTexture): allocated from its index in the manifest, its preview read as one range of
  // data.bin (from disk on desktop, by HTTP Range on the web), its finer levels after the scene starts, as the
  // streamer's budget allows. Until the entry scene has started, previews alone: the finer levels would share the
  // connection with the scene.
  TextureManager.Instance.streamer.previewsOnly = true;
  const packedSounds = new Map((data.sounds ?? []).map(a => [a.id, a]));
  const reads = limiter(ASSET_READS);
  /** Texture `id` registered, resolving once its image (or its KTX2 preview) is on the GPU; nothing for an unknown id. */
  const loadTexture = (id: string): Promise<void> => {
    const t = packedTextures.get(id);
    if (!t) return Promise.resolve();
    if (t.mime === 'image/ktx2' && t.ktx2) {
      const at = header.blobStart + t.o;
      return TextureManager.Instance.addStreamedTexture(t.ktx2, { read: (offset, length) => source.read(at + offset, length) },
                                                        t.config, t.id).loaded.then(() => {});
    }
    return TextureManager.Instance.addTextureFromBlob(reads(() => readTexture(t)), t.config, t.id).loaded.then(() => {});
  };
  /** Sound `id` read and registered: before a scene that plays it is parsed, so a Sound node finds its sample. */
  const loadSound = async (id: string): Promise<void> => {
    const a = packedSounds.get(id);
    if (!a || AudioManager.Instance.hasSound(id)) return;
    try {
      const blob = await reads(() => source.readBlob(header.blobStart + a.o, a.l, a.mime));
      AudioManager.Instance.addSoundFromBlob(blob, a.mime, parseSoundSettings(a.settings), a.id);
    } catch { /* skip a sound the browser cannot take */ }
  };
  const textures = new Residency({ load: loadTexture, release: id => TextureManager.Instance.releaseTexture(id) });
  const sounds = new Residency({ load: loadSound, release: id => AudioManager.Instance.removeSound(id) });
  /** Who holds what the running scene needs: its owner token (see ownerFor). */
  let currentOwner = 'boot';
  // What a script names that no scene lists is loaded the moment it is asked for, held by the scene running then, and
  // said in the console (the Logger is off in a published application): it shows a moment late.
  const lateWarned = new Set<string>();
  const warnLate = (kind: string, id: string) => {
    if (lateWarned.has(`${kind}:${id}`)) return;
    lateWarned.add(`${kind}:${id}`);
    console.warn(`[Cleo] ${kind} "${id}" was loaded when a script asked for it, so it showed late: no scene lists it. Name it in a field of a script on the scene that uses it to load it with that scene.`);
  };
  TextureManager.Instance.setTextureLoader(id => {
    if (!packedTextures.has(id) || textures.holds(id)) return false;
    warnLate('Texture', id);
    textures.adopt(currentOwner, id, loadTexture(id));
    return true;
  });
  AudioManager.Instance.setSoundLoader(id => {
    if (!packedSounds.has(id)) return null;
    warnLate('Sound', id);
    const loaded = loadSound(id);
    sounds.adopt(currentOwner, id, loaded);
    return loaded.then(() => AudioManager.Instance.hasSound(id));
  });
  // For the browser's console and automated checks, beside window.CLEO_DATA_BIN: what the streamer holds and reads,
  // and which textures and sounds are loaded.
  (window as any).CLEO_TEXTURE_STREAM = () => TextureManager.Instance.streamer.stats();
  (window as any).CLEO_RESIDENT = () => ({
    textures: [...packedTextures.keys()].filter(id => textures.holds(id)),
    sounds: [...packedSounds.keys()].filter(id => sounds.holds(id)),
  });

  /**
   * Hold what scene `id` needs (or the boot set's, for `boot`) for `owner`: its sounds first, which must be registered
   * before it is parsed, then its textures, which it waits for before it starts. With Options ▸ Project ▸
   * Publishing ▸ Load everything at start, the boot set holds every scene's too, and nothing is let go.
   */
  const holdAssets = (owner: string, deps: { textures?: string[]; sounds?: string[] }, progress?: boolean) => {
    const soundsIn = sounds.hold(owner, deps.sounds ?? []);
    const ids = deps.textures ?? [];
    let done = 0;
    const texturesIn = Promise.all(ids.map(id => textures.hold(owner, [id]).then(() => {
      if (progress) setBootProgress('textures', ++done / ids.length, `Loading textures ${done} / ${ids.length}`);
    }))).then(() => {});
    return { sounds: soundsIn, textures: texturesIn };
  };
  const everything = data.config?.loading === 'all';
  const boot = bootDeps(header);
  const bootNeeds = everything ? mergeDeps(boot, ...Object.keys(data.scenes ?? {}).map(id => sceneDeps(header, id))) : boot;
  const bootHeld = holdAssets('boot', bootNeeds, true);
  // Sounds are registered BEFORE any scene is parsed, so a SoundNode resolving `sampleId` finds its sample present.
  await bootHeld.sounds;
  /** Let `owner` go of what it held: the textures, sounds and clips no scene alive and not the boot set needs. */
  const dropOwner = (owner: string): void => {
    if (owner === 'boot' || everything) return;
    textures.drop(owner);
    sounds.drop(owner);
    releaseSceneContent(content, owner);
  };
  let builds = 0;
  const ownerFor = (id: string) => `scene:${id}#${++builds}`;

  // Templates and script module sources, once for the session (appContent.ts, shared with the NetSync host).
  // A template's GI bakes stay registered for the session; a scene's come and go with it (startScene).
  const permanentBakes = await installAppContent(content);
  // The videos stay where they are in data.bin until one plays (videoSources.ts).
  installVideoSources(content, header.manifest as PackManifest);
  let sceneBakes: string[] = [];
  /** The GI bakes of each scene built ahead of time (App.preloadScene), kept until it is entered or let go. */
  const preparedBakes = new Map<Scene, string[]>();
  /** Who holds the textures, sounds and clips of each scene built ahead of time. */
  const preparedOwners = new Map<Scene, string>();
  /** The textures the running scene waits for (and a NetSync peer before it joins). */
  let sceneTextures: Promise<void> = bootHeld.textures;
  /** Delete those of `candidates` no scene alive uses: the running one, a template, or one built ahead. */
  const dropUnusedBakes = (candidates: Iterable<string>): void => {
    const live = new Set<string>([...permanentBakes, ...sceneBakes]);
    for (const ids of preparedBakes.values()) for (const id of ids) live.add(id);
    for (const bakeId of candidates) if (!live.has(bakeId)) GiBakeRegistry.delete(bakeId);
  };
  // Template scripts compiled now rather than on their first spawn. Only a pack that kept its sources (Play in window)
  // has any: a published application's are functions already.
  precompileTemplateScripts(registeredTemplates().map(t => t.node));

  /**
   * Every shader `scene` draws with, and what it can spawn (each template, and its own particle systems, none of which
   * play before it starts), built before it starts: a template only a script instantiates otherwise built its shaders
   * the frame it first appeared, and a GPU particle system or a decal held the whole window for seconds doing it (the
   * Sandbox's first shot). The entry scene waits for its textures first: a material drawn without them is not the
   * pipeline it will draw with. Never fails the start.
   */
  const prepareForStart = async (scene: Scene, first: boolean, onProgress?: LoadProgressListener): Promise<void> => {
    if (options.prepareShaders === false) return;
    if (first) await sceneTextures;
    let warmup: ReturnType<typeof mountSpawnWarmup> | null = null;
    try {
      warmup = mountSpawnWarmup(scene, [...registeredTemplates().map(t => t.node), ...await particleCopiesOf(scene, false)]);
      const report = await engine.renderer.prepareShaders(scene, {
        ...(warmup.count ? { warmup } : {}),
        timeoutMs: first ? 120_000 : 30_000,
        onProgress: (done, total) => {
          if (total <= 0) return;
          onProgress?.(0.8 + 0.1 * Math.min(1, done / total), 'Compiling shaders');
          if (first) setLoadingText(`Compiling shaders ${Math.min(done, total)} / ${total}`);
        },
      });
      Logger.info(`[shaders] ${report.built} built before the scene started${warmup.count ? ` (${warmup.count} it can spawn)` : ''}`, 'Player');
    } catch (e) {
      Logger.warn(`[shaders] preparing the scene failed: ${(e as Error)?.message ?? e}`, 'Player');
    } finally {
      warmup?.dispose();
    }
  };
  let started = 0;

  // How the engine finds a node's precompiled script: consulted whenever a node has no `script`
  // source, including nodes created later by scene.instantiate (matched through their __sourceId). (The script
  // modules' provider was set before the startup script ran.)
  setScriptProvider(id => ((window as any).CLEO_APP_SCRIPTS ?? {})[id]);

  const table = data.scenes ?? {};
  let currentId = data.entry in table ? data.entry : Object.keys(table)[0];

  const resolve = (nameOrId: string): string | undefined => {
    if (table[nameOrId]) return nameOrId;
    return Object.keys(table).find(id => table[id].name === nameOrId);
  };

  // Async because terrain splat/height payloads are DEFLATE-compressed and DecompressionStream
  // has no synchronous form.
  /**
   * Build scene `id` and start it; with `hold`, leave it unstarted and return what starts it (a NetSync peer's). With
   * `ready` (App.preloadScene's, built by prepareScene below), enter that instead of building, and start it at once.
   */
  const startScene = async (id: string, onProgress?: LoadProgressListener, prepare?: (json: any) => void, hold?: boolean,
                            ready?: PreparedScene): Promise<(() => void) | void> => {
    const entry = table[id];
    if (!entry) { ready?.dispose(); Logger.warn(`loadScene: no scene "${id}"`, 'Player'); return; }
    currentId = id;
    // Each stage yields a frame so a loading screen's bar paints before the next one blocks.
    const stage = async (fraction: number, name: string) => {
      if (!onProgress) return;
      onProgress(fraction, name);
      await nextFrame();
    };
    // Read when the scene loads, so an unvisited scene's meshes are never touched. Into a fresh copy of its
    // JSON, every visit: the manifest's stays refs only, and what this one is inflated with goes with it once
    // the engine has parsed it (and with the engine's objects, once the scene is disposed).
    let built: { scene: Scene; giBakeIds: string[] } | null;
    let owner: string;
    let held: Promise<void>;
    if (ready) {
      built = { scene: ready.scene, giBakeIds: preparedBakes.get(ready.scene) ?? [] };
      preparedBakes.delete(ready.scene);
      owner = preparedOwners.get(ready.scene) ?? ownerFor(id);
      preparedOwners.delete(ready.scene);
      held = Promise.resolve();
    } else {
      // Its textures, sounds and clips: the sounds before it is parsed, the textures before it starts.
      owner = ownerFor(id);
      const assets = holdAssets(owner, sceneDeps(header, id), started === 0);
      await assets.sounds;
      held = assets.textures;
      built = await buildAppScene(content, id, stage, json => { options.prepareScene?.(json); prepare?.(json); }, { owner });
    }
    if (!built) { dropOwner(owner); return; }
    const { scene } = built;
    // The scene's own look (exposure, shadows, post), as Studio shows it. An application published before
    // scenes carried one keeps the boot settings throughout.
    engine.renderer.applyRenderSettings(entry.render);
    const outgoing = engine.scene;
    // The application's autoloads: made in its first scene, carried alive into every one after (before the one left
    // goes).
    bringAutoloads(scene, outgoing ?? null, Array.isArray(data?.config?.autoloads) ? data.config.autoloads : []);
    // The project's UI theme, before the scene's UI first draws (the UI feature's; absent without it).
    if (!outgoing && data?.config?.uiTheme) featureFactory<(theme: unknown) => void>('uiTheme')?.(data.config.uiTheme);
    // Its string tables, in the language that best fits the player's own.
    if (!outgoing && data?.config?.strings)
      featureFactory<(tables: unknown, languages: readonly string[]) => void>('uiStrings')?.(data.config.strings, navigator.languages ?? [navigator.language]);
    // What it shares with the scene being left takes the mesh that scene uploaded, before that scene goes: the
    // models both place carry over instead of being uploaded again on the first frame.
    adoptResidentMeshes(scene.root);
    engine.setScene(scene);
    // The scene we just replaced is gone for good: release its GPU meshes, terrain bodies and its
    // permanent SCENE_CHANGED subscription. Without this an application that switches scenes leaks a full set
    // every time.
    if (outgoing && outgoing !== scene) outgoing.dispose();
    // The captures of the scene just left go with it, unless this one, a template or a scene built ahead uses them.
    const left = sceneBakes;
    sceneBakes = built.giBakeIds;
    dropUnusedBakes(left);
    // ...and so do its textures, sounds and clips, unless this one, the boot set or a scene built ahead needs them.
    const leftOwner = currentOwner;
    currentOwner = owner;
    if (leftOwner !== owner) dropOwner(leftOwner);
    sceneTextures = Promise.all([bootHeld.textures, held]).then(() => {});
    // The new scene needs the viewport before its first layout, or the HUD resolves against the
    // previous scene's box for one frame.
    const uiBox = document.getElementById('ui-root')?.getBoundingClientRect();
    if (uiBox) scene.setUIViewport(uiBox.width, uiBox.height, window.devicePixelRatio || 1);
    // A script that paused before switching (a menu) must not land in a frozen scene.
    engine.isPaused = false;
    // A NetSync peer's scene (`hold`) too: NetSyncClient.join builds it BEFORE it contacts the host, so this runs with
    // no session yet to keep alive. Skipped, the compiles only moved to the first live frames, where the host's
    // silence watchdog closes a peer that stalls.
    const first = started++ === 0;
    const start = () => {
      if (engine.scene !== scene) return;
      scene.start();
      options.onSceneStarted?.(entry.name);
    };
    if (ready && !first && !hold) {
      // Built ahead, its meshes up: the switch is what the player sees, so it starts now. No shader sweep, whose frames
      // draw everything at every level of detail where the player is looking: the pipelines the application recorded
      // were built at boot, and anything else builds as it is first drawn.
      onProgress?.(0.9, 'Starting');
      start();
      return;
    }
    await sceneTextures;
    await prepareForStart(scene, first, onProgress);
    onProgress?.(0.9, 'Starting');
    if (hold) return start;
    // The intro cards the application plays as it starts: its first scene opens as they end, not behind them.
    if (first) await introCards;
    await new Promise<void>(resolve => setTimeout(resolve, 100));
    start();
  };

  /**
   * Build scene `id` without entering it (App.preloadScene): read and parsed as startScene would, then its meshes
   * uploaded a few milliseconds a frame, all while the running scene plays on.
   */
  const prepareScene = async (id: string, prep: { onProgress?: LoadProgressListener; signal: AbortSignal }): Promise<PreparedScene | null> => {
    if (!table[id]) return null;
    const { onProgress, signal } = prep;
    const stage = async (fraction: number, name: string) => { onProgress?.(fraction * 0.7, name); await nextFrame(); };
    // Its textures, sounds and clips, held for it as it is built: the scene that enters it has them.
    const owner = ownerFor(id);
    const assets = holdAssets(owner, sceneDeps(header, id));
    await assets.sounds;
    // Sliced: a preload runs while the application plays, so no step of it may hold a frame up for long.
    const built = await buildAppScene(content, id, stage, json => options.prepareScene?.(json), { signal, sliced: true, owner });
    if (!built) { dropOwner(owner); return null; }
    const { scene } = built;
    preparedBakes.set(scene, built.giBakeIds);
    preparedOwners.set(scene, owner);
    let disposed = false;
    const prepared: PreparedScene = {
      id,
      scene,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        const bakes = preparedBakes.get(scene) ?? [];
        preparedBakes.delete(scene);
        const held = preparedOwners.get(scene);
        preparedOwners.delete(scene);
        scene.dispose();
        dropUnusedBakes(bakes);
        if (held) dropOwner(held);
      },
    };
    if (signal.aborted) { prepared.dispose(); return null; }
    await assets.textures;
    if (signal.aborted) { prepared.dispose(); return null; }
    await uploadSceneMeshes(scene, {
      signal,
      onProgress: (done, total) => onProgress?.(0.7 + 0.3 * (total > 0 ? done / total : 1), 'Uploading models'),
    });
    if (signal.aborted) { prepared.dispose(); return null; }
    return prepared;
  };

  setAppHost({
    loadScene: (nameOrId: string, loadOptions?: { onProgress?: LoadProgressListener; prepared?: PreparedScene }) => {
      const id = resolve(nameOrId);
      const ready = loadOptions?.prepared;
      if (!id) { ready?.dispose(); Logger.warn(`loadScene: unknown scene "${nameOrId}"`, 'Player'); return; }
      engine.physics.clear();
      // Held keys and in-flight gestures only — NOT the map. Un-binding the application between scenes would
      // leave the next one dead.
      engine.input.resetState();
      if (ready && ready.id !== id) ready.dispose();
      return startScene(id, loadOptions?.onProgress, undefined, undefined, ready?.id === id ? ready : undefined).then(() => {}, fail);
    },
    currentSceneName: () => table[currentId]?.name ?? '',
    sceneNames: () => Object.values(table).map(s => s.name),
    resolveScene: (nameOrId: string) => resolve(nameOrId) ?? null,
    prepareScene,
  });

  const scriptCount = Object.keys((window as any).CLEO_APP_SCRIPTS || {}).length;
  const moduleCount = Object.keys(data.modules ?? {}).length;
  Logger.info(`scenes=${Object.keys(table).length} textures=${data.textures?.length ?? 0} sounds=${data.sounds?.length ?? 0} geometries=${Object.keys(data.geometries ?? {}).length} scriptsInFile=${scriptCount} moduleSources=${moduleCount} source=${source.kind}`, 'Player');

  // Play from save: the session is the save's, and its scene is the one that opens.
  const startDoc = options.startFromSave
    ? await options.startFromSave().catch(e => { Logger.error(`Play from save: ${(e as Error)?.message ?? e}`, 'Player'); return null; })
    : null;
  if (startDoc) {
    beginSaveSessionFrom(startDoc);
    const from = resolve(startDoc.scene.id) ?? resolve(startDoc.scene.name);
    if (from) currentId = from;
    else Logger.warn(`Play from save: the save's scene "${startDoc.scene.name || startDoc.scene.id}" is not in this application; starting at the entry scene.`, 'Player');
  }

  // The entry scene is read while the textures are; the application starts once both are in, so it opens with every
  // texture on the GPU.
  if (options.netsync) {
    // Online: the scene is the host's, loaded as its follower once joined.
    const net = options.netsync;
    const contentHash = (data as any).contentHash;
    if (typeof contentHash !== 'string')
      throw new Error('This data.bin carries no content hash, which a NetSync host checks players against. Publish it again.');
    setLoadingText('Joining…');
    const { NetSyncClient } = await import('cleo/netsync/index');
    let client: Awaited<ReturnType<typeof NetSyncClient.join>>;
    try {
      [client] = await Promise.all([
        NetSyncClient.join({
          endpoint: net.endpoint, connectOptions: net.connectOptions, name: net.name, token: net.token, contentHash,
          conditions: net.conditions,
          physics: engine.physics,
          loadScene: async (name, prepare) => {
            const start = await startScene((name && resolve(name)) || currentId, undefined, prepare, true);
            const scene = engine.scene;
            // Every texture in before joining: decoding them holds the page's thread, and the host waits only so long
            // for a joining player to speak.
            await sceneTextures;
            if (!start || !scene || engine.scene !== scene) throw new Error('The requested scene is unavailable while joining the host.');
            return { scene, start };
          },
        }),
        bootHeld.textures,
      ]);
    } finally {
      TextureManager.Instance.streamer.previewsOnly = false;
    }
    Logger.info(`joined a NetSync host as peer ${client.session.peerId} over ${client.session.linkKind}`, 'Player');
    // For the browser's console and automated checks (the NetSync debugger panel reads the same client).
    (window as any).CLEO_NETSYNC = client;
    net.onJoined?.(client);
    return { engine, currentSceneName: () => table[currentId]?.name ?? '' };
  }
  try {
    await startScene(currentId, (fraction, stage) => setBootProgress('scene', fraction, stage));
  } finally {
    TextureManager.Instance.streamer.previewsOnly = false;
  }
  return { engine, currentSceneName: () => table[currentId]?.name ?? '' };
}

/** At most `n` of the functions it is given run at once; the rest wait their turn. */
function limiter(n: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (running >= n) await new Promise<void>(resolve => waiting.push(resolve));
    running++;
    try { return await fn(); } finally { running--; waiting.shift()?.(); }
  };
}

/** Every id any of `deps` lists, once. */
function mergeDeps(...deps: { textures?: string[]; sounds?: string[]; animations?: string[] }[]): { textures: string[]; sounds: string[]; animations: string[] } {
  const join = (key: 'textures' | 'sounds' | 'animations') => [...new Set(deps.flatMap(d => d[key] ?? []))];
  return { textures: join('textures'), sounds: join('sounds'), animations: join('animations') };
}
