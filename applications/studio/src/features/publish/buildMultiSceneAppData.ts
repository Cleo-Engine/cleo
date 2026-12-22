import { Scene, TextureManager, AudioManager, GiBakeRegistry, FEATURES, featureApiNames, isVideoTextureId, videoIdOfTexture } from 'cleo'
import type { RenderSettings, InputMap, AudioProjectSettings } from 'cleo'
import { isDefaultInputMap, isDefaultAudioProjectSettings, parseSurface, surfaceSampleIds } from 'cleo'
import { projectSettingsConfig, excludedScenesOf, splashOf, splashScreenSpec, splashTextureIds } from '../options/projectSettings'
import type { ProjectSettings } from '../options/projectSettings'
import { buildAppData, bakeTemplates, attachScriptModules, injectSaveFields } from './buildAppData'
import { publishedGraphics, publishedStartScene, shipsScene } from './publishChoices'
import { buildScriptGraphCtx, importClosure } from '../../utils/scriptGraph'
import { compressTerrainData, compressTilemapData } from './terrainImages'
import { stripDimensionData, stampSceneDimension } from './stripDimensionData'
import { featureStripRules, stripFeatureNodes, stripFeatureSettings } from './featureStrip'
import { featureUsage, disabledFeatureUses, type FeatureUsage } from './featureUsage'
import { collectPublishedTextureIds, collectPublishedSoundIds, collectGiBakeIds } from '../../utils/references'
import { getScan } from '../../utils/scanStore'
import type { ScanKind } from '../../utils/scanAssets'
import type { AssetDeps, VideoPayloadSource } from './pack'
import { collectUiTextureIds } from './uiTextureIds'
import { collectPrograms } from './collectProgramUsage'
import { extractNodeState } from '../../utils/projectStorage'
import { migrateScenePhysics } from '../../utils/physicsMigration'
import { resyncScene } from '../../utils/sceneResync'
import { loadSceneData } from '../../utils/sceneStorage'
import type { SceneMeta } from '../../utils/sceneStorage'
import type { AssetLibs } from '../../utils/assetHash'
import { migrateLegacyUI } from '../../utils/uiMigration'
import type { ScriptAsset } from '../../utils/scripts'
import { deepClone } from '@cleo/app-kit/utils/deepClone'
import { sharedAnimationData } from './sharedAnimations'
import { buildFieldAssetTable, collectAssetTableTextureIds } from '../../utils/fieldAssets'
import { collectTextureIds } from '../../utils/nodeSubtree'
import { expandStoredScene } from '../../utils/storedScenes'
import { faceTextureIds, runtimeFaces } from '../../utils/faces'
import { shippedElementModels } from '../../utils/elementModelAssets'

// A multi-scene published application. The entry (main) scene runs first; scripts call
// App.loadScene(name|id) to switch at runtime. Textures are serialized ONCE at the top level (they are
// global) and every scene's tree goes through the same buildAppData path as a single-scene publish.
// Closed scenes are re-resolved against the current asset libraries first (resyncScene). Each scene
// carries its own render settings, which the player applies as it starts that scene: a dark interior
// and a daylit valley are not seen through one exposure.

export interface MultiSceneSources {
  mainSceneId: string
  openSceneId: string
  scenes: SceneMeta[]
  // The live, currently-open scene + its editor maps (so unsaved edits publish, as single-scene did).
  liveScene: Scene
  liveScripts: Map<string, string>
  libs: AssetLibs
  scriptAssets?: ScriptAsset[]
  /** Script asset id -> VFS path: turns on script modules (see AppDataSources.scriptPaths). */
  scriptPaths?: ReadonlyMap<string, string>
  settings?: RenderSettings
  /** The project's input action map. Written ONCE at the top level, never inside a scene's blob. */
  input?: InputMap
  /** Engine runtime + publish-window options; merged into `config` (see options/projectSettings). */
  projectSettings?: ProjectSettings
  /** The project's audio settings (the mixer, the spatial budget): `config.audio.mixer/spatial`, when not the defaults. */
  audio?: AudioProjectSettings
  /** The OPEN scene's live dimension. Its meta can be one save behind, and the live value is the truth. */
  liveDimension?: '2D' | '3D'
  /**
   * Pipeline recipes Studio recorded this session (Renderer.pipelineRecipes): the player builds them
   * while its loading screen is up, so a WebGPU application does not compile one on each first draw.
   */
  pipelines?: readonly unknown[]
  /**
   * The application uses features the project leaves out (Project ▸ Features): Publish asks what to do. Resolves to
   * the features to turn back on for this build (none: publish without them), or null to stop. Absent: the
   * build strips them without asking, as Play in window does to play what a publish would.
   */
  onDisabledFeatureUse?: (uses: FeatureUsage) => Promise<string[] | null>
  /**
   * Who the application is (Options ▸ Project ▸ Publishing): written into data.bin's manifest (pack.ts
   * `game`) for an updater to compare with what is installed, and the name and version the loading screens show. Play
   * in window passes it too, its app id empty.
   */
  app?: { name: string; version: string; appId: string }
  /**
   * The graphics API the application runs on, resolved by the caller (Options ▸ Project ▸ Publishing, its
   * "same as Studio" read as this Studio's own): written into config.graphics. Absent (Play in window): the player is
   * told at boot instead.
   */
  graphicsBackend?: 'webgpu' | 'webgl2'
}

/** The build was stopped at the features question (MultiSceneSources.onDisabledFeatureUse). */
export class PublishCanceledError extends Error {
  constructor() { super('Publish canceled') }
}

export async function buildMultiSceneAppData(src: MultiSceneSources): Promise<any> {
  const scenes: Record<string, { name: string; scene: any; render?: Partial<RenderSettings> }> = {}
  // The scenes the project leaves out of its published application (Options ▸ Project ▸ Publishing). The one
  // it starts with always ships.
  const startId = publishedStartScene(src.scenes.map(m => m.id), src.mainSceneId)
  const excluded = new Set(src.projectSettings ? excludedScenesOf(src.projectSettings.publish) : [])

  for (const meta of src.scenes) {
    if (!shipsScene(meta.id, startId, excluded)) continue
    if (meta.id === src.openSceneId) {
      // The open scene: serialize the live scene + live maps (includes unsaved edits).
      const gd = await buildAppData({
        scene: src.liveScene,
        scripts: src.liveScripts,
        scriptAssets: src.scriptAssets,
        useCache: true, // textures are embedded once below, not per scene
        bakeTileStamps: true,
      })
      scenes[meta.id] = { name: meta.name, scene: gd.scene, ...(src.settings ? { render: src.settings } : {}) }
      continue
    }

    // A closed scene: load its blob, parse a throwaway Scene, re-resolve its assets against the current
    // libraries, then serialize it the normal way.
    const data = await loadSceneData(meta.id)
    if (!data) continue
    const clone = deepClone({ scene: data.scene, ui: data.ui })
    // The copies it keeps as links, rebuilt from the current templates.
    const rebuiltCopies = expandStoredScene(clone, { templates: src.libs.templates, materials: src.libs.materials })
    // A scene never opened in this build still carries its UI as the legacy blob; without this it
    // publishes and runs with no HUD.
    migrateLegacyUI(clone.scene, clone.ui)
    const maps = { scripts: new Map<string, string>() }
    // Its legacy bodies and triggers as Collider and Trigger nodes, as opening it would make them.
    clone.scene = migrateScenePhysics(clone.scene, src.libs.templates)
    extractNodeState(clone.scene, maps)
    const tmp = new Scene()
    tmp.parse({ scene: clone.scene, textures: [] }, true) // useCache: textures already live in TextureManager
    resyncScene(tmp, maps, src.libs, data.assetHashes, data.assetHashVersion, rebuiltCopies)
    const gd = await buildAppData({
      scene: tmp,
      scripts: maps.scripts,
      scriptAssets: src.scriptAssets,
      useCache: true,
      bakeTileStamps: true,
    })
    scenes[meta.id] = { name: meta.name, scene: gd.scene, ...(data.config?.render ? { render: data.config.render } : {}) }
  }

  // Templates once, like textures: the runtime registry is global and a App.loadScene switch must not
  // invalidate what a script can still instantiate. Every template ships — a script may name any of them.
  // Baked before the strips below, which apply to templates too.
  const libs = src.libs as any
  const templates = bakeTemplates(src.libs.templates ?? [], src.libs.materials, src.scriptAssets,
    libs.animControllers && libs.boneMasks && libs.poseAssets
      ? { controllers: libs.animControllers, boneMasks: libs.boneMasks, poses: libs.poseAssets, animationFields: libs.animationFields ?? [], ...(libs.motionDatabases ? { motionDatabases: libs.motionDatabases } : {}) }
      : undefined)
  // Script modules ONCE for the whole application, like templates: a module's state lives across App.loadScene,
  // and two scenes importing the same helper must get the same instance. Every scene and template is
  // stamped with its scripts' paths in place, and the union of their import closures ships here.
  let modules: Record<string, string> | undefined
  if (src.scriptPaths && src.scriptAssets) {
    const all = { scene: { children: Object.values(scenes).map(e => e.scene) }, templates } as any
    attachScriptModules(all, src.scriptAssets, src.scriptPaths)
    if (all.modules) modules = all.modules
  }
  // The startup script (Options ▸ Project ▸ Publishing ▸ Splash and loading): a module the player runs as
  // the application starts, before anything loads. It ships with its imports like any other, keyed by its own module
  // id.
  const splash = src.projectSettings?.splash ? splashOf(src.projectSettings) : undefined
  const startupScript = splash?.startupScript && src.scriptPaths && src.scriptAssets
    ? startupModule(splash.startupScript, src.scriptAssets, src.scriptPaths)
    : undefined
  if (startupScript) modules = { ...(modules ?? {}), ...startupScript.modules }
  // Each script's `@save` fields, which the application's saves keep: after the paths above, so fields a script
  // inherits from a base-class script count too.
  const graph = src.scriptPaths && src.scriptAssets ? buildScriptGraphCtx(src.scriptPaths, src.scriptAssets) : undefined
  for (const entry of Object.values(scenes)) injectSaveFields(entry.scene, graph)
  for (const template of templates) injectSaveFields(template.node, graph)

  // The features the project leaves out (Project ▸ Features, src/modules/catalog.ts in the engine). An application
  // that still uses one is asked about first: turn it back on, or publish without it.
  let rules = featureStripRules(src.projectSettings?.features.disabled ?? [])
  const dimensionOf = (id: string) => (id === src.openSceneId ? (src.liveDimension ?? src.scenes.find(m => m.id === id)?.dimension) : src.scenes.find(m => m.id === id)?.dimension)
  const scanned = Object.fromEntries(Object.entries(scenes).map(([id, e]) => [id, { ...e, dimension: dimensionOf(id) }]))
  const uses = disabledFeatureUses(featureUsage({ scenes: scanned, templates, modules }), rules.enabled)
  if (uses.size && src.onDisabledFeatureUse) {
    const enable = await src.onDisabledFeatureUse(uses)
    if (!enable) throw new PublishCanceledError()
    if (enable.length) rules = featureStripRules((src.projectSettings?.features.disabled ?? []).filter(id => !enable.includes(id)))
  }

  // Discard the authoring each scene's dimension does not use. The ordering is load-bearing: the texture
  // filter below is driven off the SERIALIZED scenes, so a landscape stripped after it would still drag
  // its layer textures into the build.
  for (const meta of src.scenes) {
    const entry = scenes[meta.id]
    if (!entry) continue
    // An UNKNOWN dimension strips nothing: a scene saved before dimension became per-scene has none
    // recorded, and guessing wrong would delete the authoring the application is built around.
    const dimension = meta.id === src.openSceneId ? (src.liveDimension ?? meta.dimension) : meta.dimension
    if (dimension) {
      stripDimensionData(entry.scene, dimension)
      // ...and record it where the player's engine reads it.
      stampSceneDimension(entry.scene, dimension)
    }
  }
  // ...and the nodes and render settings of the features it leaves out, from the scenes and the templates,
  // for the same reason: what they reference must not be collected below. A scene's render settings can be
  // the renderer's own object, so each is copied before it changes.
  for (const entry of Object.values(scenes)) {
    stripFeatureNodes(entry.scene, rules)
    if (entry.render) { entry.render = { ...entry.render }; stripFeatureSettings(entry.render, rules) }
  }
  for (const t of templates) stripFeatureNodes((t as any).node, rules)

  // Bulk terrain and tilemap data (height field, splat map, tile grids) out of the JSON manifest and into
  // deflated byte arrays the packer moves into data.bin. Main thread: CompressionStream lives here.
  for (const entry of Object.values(scenes)) {
    await compressTerrainData(entry.scene)
    await compressTilemapData(entry.scene)
  }

  // Textures once, for the whole application, as raw compressed bytes the packer writes verbatim into data.bin.
  // Must run on the main thread — the canvas fallback inside needs a DOM. Narrowed to what the SERIALIZED
  // scenes and templates reference, so it must run AFTER bakeTemplates: a template can be a texture's
  // only referrer.
  const wanted = new Set<string>()
  for (const entry of Object.values(scenes)) collectPublishedTextureIds(entry.scene, wanted)
  for (const t of templates) collectPublishedTextureIds((t as any).node, wanted)
  // The application's one asset table: the materials and tilesets script fields name, each once, and so the
  // textures they draw.
  const assets = buildFieldAssetTable([...Object.values(scenes).map(e => e.scene), ...templates.map((t: any) => t.node)],
    { materials: src.libs.materials, tilesets: (src.libs as any).tilesets, spriteEffects: (src.libs as any).spriteEffects })
  collectAssetTableTextureIds(assets, wanted, collectTextureIds)
  // The faces' wrinkle maps: a face is not a node, so the walks above cannot see them.
  for (const f of src.libs.faces ?? []) for (const id of faceTextureIds(f)) wanted.add(id)
  // The colour-grading LUT is referenced by RenderSettings, not by any node, so the walks above
  // cannot see it. Without this the build ships a LUT id with no bytes behind it and the published
  // application runs ungraded, with nothing to say why.
  if (src.settings?.colorGradingLut) wanted.add(src.settings.colorGradingLut)
  // Same for a lens-dirt mask the project assigned. Leaving it null means the built-in overlay, which
  // is compiled into the engine and needs nothing here — only a texture the USER picked has bytes to
  // carry, and without this line it ships as an id with nothing behind it.
  if (src.settings?.lensDirtTexture) wanted.add(src.settings.lensDirtTexture)
  // The splash's images (its logo, background and intro cards), which no node references either: the player reads
  // them from data.bin when the page did not bring them (Play in window).
  if (splash) for (const id of splashTextureIds(splash)) wanted.add(id)
  // A video's picture is a texture with no bytes (`video:<id>`, written by the node playing it): what ships is the
  // video itself, below.
  for (const id of wanted) if (isVideoTextureId(id)) wanted.delete(id)

  let textureBytes: any[] = []
  try {
    // Empty means the walker found nothing to keep — more likely a walker bug than a textureless application,
    // so fall back to shipping everything.
    textureBytes = wanted.size > 0
      ? TextureManager.Instance.serializeTextureBytes(wanted)
      : TextureManager.Instance.serializeTextureBytes()
  } catch { textureBytes = [] }

  // Sounds, narrowed the same way: what the SERIALIZED scenes and templates actually play. A sample
  // nothing references is a file the player would download and never use.
  const wantedSounds = new Set<string>()
  for (const entry of Object.values(scenes)) collectPublishedSoundIds(entry.scene, wantedSounds)
  for (const t of templates) collectPublishedSoundIds((t as any).node, wantedSounds)
  // Every sound surface ships (they are small, and a script may name one), with the samples its footsteps and
  // impacts play.
  const surfaces = (src.libs.surfaces ?? []).map(s => parseSurface(s)).filter(s => !!s)
  for (const s of surfaces) for (const id of surfaceSampleIds(s!)) wantedSounds.add(id)

  let soundBytes: any[] = []
  try {
    // Unlike textures there is no ship-everything fallback: an application with no Sound nodes genuinely has no
    // audio to carry, and guessing would bloat every silent build with the project's whole sound library.
    soundBytes = wantedSounds.size > 0 ? AudioManager.Instance.serializeSoundBytes(wantedSounds) : []
  } catch { soundBytes = [] }

  const out: any = {
    version: 2,
    entry: src.mainSceneId in scenes ? src.mainSceneId : Object.keys(scenes)[0],
    scenes,
    templates,
    textureBytes,
  }
  // The Render Textures: a size each, so all of them, whether a scene names one or a script will.
  const renderTextures = TextureManager.Instance.renderTextures()
  if (renderTextures.length) out.renderTextures = renderTextures
  if (modules) out.modules = modules
  if (assets) out.assets = assets
  // The library's Element Models, when a binding shows one in an Element Model: a record may name any, so all ship, each
  // read only when a binding first names it (pack.ts writes each a record of its own).
  const elementModels = shippedElementModels([...Object.values(scenes).map(e => e.scene), ...templates.map((t: any) => t.node)], src.libs.models ?? [])
  if (elementModels.length) out.elementModels = elementModels
  const { animations, modelAnimations, retargets, postures } = sharedAnimationData(src.libs)
  if (retargets) out.retargets = retargets
  if (postures) out.postures = postures

  if (soundBytes.length) out.soundBytes = soundBytes
  // GI Volume bakes, narrowed like the sounds: the ones the serialized scenes' volumes name. A volume
  // whose bake is missing captures at runtime instead, so nothing here is required.
  const wantedBakes = new Set<string>()
  for (const entry of Object.values(scenes)) collectGiBakeIds(entry.scene, wantedBakes)
  // A template's volumes too: one a script spawns loads its capture like a placed one.
  for (const t of templates) collectGiBakeIds((t as any).node, wantedBakes)
  const giBakes: { id: string; bytes: Uint8Array }[] = []
  for (const id of wantedBakes) {
    const bytes = GiBakeRegistry.get(id)
    if (bytes) giBakes.push({ id, bytes })
  }
  if (giBakes.length) out.giBakes = giBakes
  // The scans the scenes and templates show (Point Clouds, Gaussian Splats), as their stored payloads: the packer
  // reads each into its parts (pack.ts readScanParts). A node whose asset is missing shows nothing.
  const wantedScans = new Map<string, ScanKind>()
  for (const entry of Object.values(scenes)) collectScanIds(entry.scene, wantedScans)
  collectScanIds(templates, wantedScans)
  const scans: { kind: ScanKind; id: string; blob: Blob }[] = []
  for (const [id, kind] of wantedScans) {
    const stored = await getScan(id)
    if (stored && stored.kind === kind) scans.push({ kind, id, blob: stored.blob })
  }
  if (scans.length) out.scans = scans
  // The videos the scenes and templates play, and those their materials name as a texture, as their stored files
  // with their captions: the packer stores each whole (pack.ts readVideoBytes). A node whose video is missing shows
  // black.
  const wantedVideos = new Set<string>()
  for (const entry of Object.values(scenes)) collectVideoIds(entry.scene, wantedVideos)
  collectVideoIds(templates, wantedVideos)
  if (assets) collectVideoIds(assets, wantedVideos)
  const videos: VideoPayloadSource[] = []
  for (const id of wantedVideos) {
    const stored = await getScan(id)
    if (!stored || stored.kind !== 'video') continue
    const asset = (src.libs.videoAssets ?? []).find(v => v.id === id)
    videos.push({ id, blob: stored.blob, mime: asset?.source?.format || stored.blob.type || 'video/mp4', ...(asset?.captions ? { captions: asset.captions } : {}) })
  }
  if (videos.length) out.videos = videos
  // The clips of the models the scenes and templates place, and no others: a model nothing places never plays.
  const placed = new Set<string>()
  for (const entry of Object.values(scenes)) collectModelIds(entry.scene, placed)
  for (const t of templates) collectModelIds((t as any).node, placed)
  const playedBy: Record<string, string[]> = Object.fromEntries(Object.entries(modelAnimations).filter(([id]) => placed.has(id)))
  const played = new Set(Object.values(playedBy).flat())
  const shippedAnimations = animations.filter((a: any) => played.has(a.id))
  if (shippedAnimations.length) { out.animations = shippedAnimations; out.modelAnimations = playedBy }

  // What the boot set and each scene need loaded before they start (layout version 3, pack.ts AssetDeps): the player
  // loads a scene's textures, sounds and clips with it and lets go of them once a scene that does not need them takes
  // its place. The boot set is what any scene may need: the templates' (a script may instantiate one anywhere), the
  // asset table's, the faces', the splash's, the surfaces' samples and the project's own render settings'.
  const shippedTextures = new Set(textureBytes.map((t: any) => t.id))
  const shippedSounds = new Set(soundBytes.map((a: any) => a.id))
  const shippedBakes = new Set(giBakes.map(b => b.id))
  const clipsOf = (models: Set<string>) => [...new Set([...models].flatMap(id => playedBy[id] ?? []))]
  const depsOf = (roots: unknown[], extraTextures: Iterable<string> = [], extraSounds: Iterable<string> = []): AssetDeps => {
    const t = new Set<string>(extraTextures), so = new Set<string>(extraSounds), b = new Set<string>(), m = new Set<string>()
    for (const root of roots) {
      collectPublishedTextureIds(root, t)
      collectPublishedSoundIds(root, so)
      collectGiBakeIds(root, b)
      collectModelIds(root, m)
    }
    return {
      textures: [...t].filter(id => shippedTextures.has(id)),
      sounds: [...so].filter(id => shippedSounds.has(id)),
      animations: clipsOf(m),
      giBakes: [...b].filter(id => shippedBakes.has(id)),
    }
  }
  const bootTextures = new Set<string>()
  collectAssetTableTextureIds(assets, bootTextures, collectTextureIds)
  for (const f of src.libs.faces ?? []) for (const id of faceTextureIds(f)) bootTextures.add(id)
  if (src.settings?.colorGradingLut) bootTextures.add(src.settings.colorGradingLut)
  if (src.settings?.lensDirtTexture) bootTextures.add(src.settings.lensDirtTexture)
  if (splash) for (const id of splashTextureIds(splash)) bootTextures.add(id)
  const bootSounds = new Set<string>()
  for (const s of surfaces) for (const id of surfaceSampleIds(s!)) bootSounds.add(id)
  const sceneDeps: Record<string, AssetDeps> = {}
  for (const [id, entry] of Object.entries(scenes)) {
    // A scene's own render settings name its colour-grading LUT and lens dirt, which no node does.
    const own = [entry.render?.colorGradingLut, entry.render?.lensDirtTexture].filter((v): v is string => typeof v === 'string' && !!v)
    sceneDeps[id] = depsOf([entry.scene], own)
  }
  out.deps = { boot: depsOf(templates.map((t: any) => t.node), bootTextures, bootSounds), scenes: sceneDeps }
  // The textures a UI image shows, whose images the player keeps (the scenes are not in a version 3 index to look in).
  const uiTextures = new Set<string>()
  for (const entry of Object.values(scenes)) collectUiTextureIds(entry.scene, uiTextures)
  for (const t of templates) collectUiTextureIds((t as any).node, uiTextures)
  if (uiTextures.size) out.uiTextures = [...uiTextures]
  // One config for the whole application. `render` is per-project here even though a scene blob carries its
  // own copy; `input` is project-wide by design and has no per-scene form at all.
  const config: Record<string, any> = {}
  if (src.settings) {
    config.graphics = { clearColor: src.settings.clearColor }
    config.render = { ...src.settings }
    stripFeatureSettings(config.render, rules)
  }
  // An application without the Input feature takes no input: it ships no input map, and the player binds none.
  if (src.input && !isDefaultInputMap(src.input) && rules.enabled.has('input')) config.input = src.input
  if (src.projectSettings) Object.assign(config, projectSettingsConfig(src.projectSettings))
  // The mixer and the spatial budget. Absent, the player configures the defaults: the four built-in buses at unity.
  if (src.audio && !isDefaultAudioProjectSettings(src.audio)) {
    config.audio = { ...(config.audio ?? {}), mixer: src.audio.mixer, spatial: src.audio.spatial, environment: src.audio.environment, captions: src.audio.captions }
  }
  // The sound surfaces and the default, whenever there are any: the player configures its surface library from them.
  if (surfaces.length) {
    config.audio = { ...(config.audio ?? {}), surfaces, defaultSurface: src.audio?.defaultSurface ?? null }
  }
  // Every face, whenever there are any (they are small, and Face nodes, models and skeletons name them by id): the
  // player fills its face library from them. Each pose binding carries the bones of the pose it names, as Studio runs it.
  if (src.libs.faces?.length) config.faces = runtimeFaces(src.libs.faces, src.libs.poseAssets ?? [])
  // The features the application was built with, for the player (and the shaders publish picks: see publishClient).
  config.features = [...rules.enabled].sort()
  // The script names of the features it goes without (each a chunk the player does not load), with the feature's
  // name: a script that imports one gets the reason rather than undefined.
  const absentApi: Record<string, string> = {}
  for (const f of FEATURES) if (!rules.enabled.has(f.id)) for (const name of featureApiNames(f.id)) absentApi[name] = f.label
  if (Object.keys(absentApi).length) config.absentApi = absentApi
  // The shader programs the application uses: the player builds only these at boot (see collectPrograms).
  if (src.projectSettings?.publish.onlyUsedShaders !== false)
    (config.graphics ??= {}).programs = collectPrograms(out, config.render, (src.scriptAssets ?? []).map(a => a.source))
  if (src.pipelines?.length) (config.graphics ??= {}).pipelines = src.pipelines
  // The graphics API it runs on (the player starts the engine on it), and whether it ships its WebGL 2 shaders:
  // without, the player asks for WebGPU and says so where there is none.
  const graphicsChoice = publishedGraphics(src.graphicsBackend, src.projectSettings?.publish.webgl2Fallback)
  if (Object.keys(graphicsChoice).length) Object.assign((config.graphics ??= {}), graphicsChoice)
  if (Object.keys(config).length > 0) out.config = config
  if (src.app) out.app = { name: src.app.name, version: src.app.version, appId: src.app.appId }
  // How the application's loading screens look and the cards it starts with, images named by texture id (data.bin's). A
  // publish also writes them into the page (publishClient), which the player prefers; this is for a pack alone.
  if (splash) {
    const spec = splashScreenSpec(splash)
    if (Object.keys(spec.style).length || spec.cards.length || spec.madeWithCleo) out.splash = spec
  }
  if (startupScript) out.startupScript = startupScript.id
  return out
}

/**
 * The startup script as a module: its id (where it lives, `/Boot/Startup`) and the sources the application needs to run
 * it, its own and its imports'. Undefined when the asset is gone or the explorer has not indexed it (no path, so no
 * id).
 */
/**
 * Every scan a serialized tree's Point Cloud, Gaussian Splats and Volume Scan nodes show, by asset id, into `out` (a
 * Volume Scan's sequence included). What a Data Binding has them show at an address is read there while the
 * application runs, and packs nothing.
 */
export function collectScanIds(value: unknown, out: Map<string, ScanKind>, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 512) return
  if (Array.isArray(value)) { for (const v of value) collectScanIds(v, out, depth + 1); return }
  const node = value as Record<string, unknown>
  if (node.type === 'pointCloud' && typeof node.pointCloudId === 'string' && node.pointCloudId) out.set(node.pointCloudId, 'pointCloud')
  if (node.type === 'splats' && typeof node.splatsId === 'string' && node.splatsId) out.set(node.splatsId, 'splats')
  if (node.type === 'volumeScan' && typeof node.volumeId === 'string' && node.volumeId) out.set(node.volumeId, 'volumeScan')
  if (node.type === 'volumeScan' && Array.isArray(node.volumeSequence))
    for (const id of node.volumeSequence) if (typeof id === 'string' && id) out.set(id, 'volumeScan')
  for (const key of Object.keys(node)) {
    const v = node[key]
    if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) collectScanIds(v, out, depth + 1)
  }
}

/**
 * Every video a serialized tree plays, by asset id, into `out`: what its Video and UI Video nodes play (`videoId`),
 * and what its materials and textures name as a video's picture (`video:<id>`, a screen another node plays it on).
 */
export function collectVideoIds(value: unknown, out: Set<string>, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 512 || ArrayBuffer.isView(value)) return
  if (Array.isArray(value)) { for (const v of value) collectVideoIds(v, out, depth + 1); return }
  const node = value as Record<string, unknown>
  for (const key of Object.keys(node)) {
    const v = node[key]
    if (typeof v === 'string') {
      const shown = videoIdOfTexture(v)
      if (shown) out.add(shown)
      else if (key === 'videoId' && v) out.add(v)
    } else if (v && typeof v === 'object') collectVideoIds(v, out, depth + 1)
  }
}

/** Every model asset a serialized tree places (its nodes' `__modelId`, or the legacy `__meshId`), into `out`. */
export function collectModelIds(node: any, out: Set<string>, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 512) return
  const id = node.variables?.__modelId?.value ?? node.variables?.__meshId?.value
  if (typeof id === 'string' && id) out.add(id)
  for (const child of (node.children ?? [])) collectModelIds(child, out, depth + 1)
}

export function startupModule(
  assetId: string, scriptAssets: readonly ScriptAsset[], scriptPaths: ReadonlyMap<string, string>,
): { id: string; modules: Record<string, string> } | undefined {
  const ctx = buildScriptGraphCtx(scriptPaths, scriptAssets)
  const asset = scriptAssets.find(a => a.id === assetId)
  const id = ctx.pathOf(assetId)
  if (!asset || !id) return undefined
  const { modules } = importClosure([{ source: asset.source, path: id }], ctx)
  return { id, modules: { [id]: asset.source, ...Object.fromEntries([...modules].map(([key, a]) => [key, a.source])) } }
}

