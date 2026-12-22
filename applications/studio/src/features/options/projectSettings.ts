// Project options that are not assets: how the engine runs this application, and how a published build presents
// itself. Project-wide (every scene shares them), stored under their own key like the input map, carried
// in bundles, and written into the published application's `config`.
//
// Pure data + tolerant parsing, so the player, the publish builders and the tests can share it.

import type { UITheme, UIStringTables } from 'cleo';
import { DEFAULT_EMBED_CONFIG, parseEmbedConfig, type EmbedConfig } from '../../player/embed/protocol';

export interface EngineRuntimeSettings {
  /** World gravity, m/s². */
  gravity: [number, number, number];
  /** Cap on physics substeps per frame (PhysicsSystem.maxSubsteps). */
  maxSubsteps: number;
  /**
   * Metres from the camera past which dynamic bodies are frozen in place (PhysicsSystem.simulationRange).
   * 0 = unlimited. A body's own Simulation setting can opt out or override it.
   */
  simulationRange: number;
  /**
   * The most reacting bodies (powered ragdolls) simulating at once (PhysicsSystem.maxPoweredRagdolls): a flinch past
   * it makes no ragdoll (the hit still counts), a fall takes the place of the farthest flinch. Stored only once set:
   * absent, {@link DEFAULT_REACTING_BODIES} (so a project saved before it is not rewritten on opening).
   */
  maxPoweredRagdolls?: number;
  /**
   * Where the physics step runs (PhysicsSystem.setWorkerMode): 'on' in a Web Worker (the default; a device
   * that cannot run one steps on the main thread instead), 'off' on the main thread, 'auto' moves it to the
   * worker once the application's physics is heavy enough to gain from it.
   */
  physicsWorker: PhysicsWorkerSetting;
  /**
   * The physics engine the application simulates with (the engine's `physics.backend` config). Project-wide, not
   * per machine: backends do not simulate alike, so the application must play the same everywhere. Jolt by default.
   * Read when the project opens; one this build cannot run falls back to cannon, with the reason logged.
   */
  physicsBackend: PhysicsBackendSetting;
  /** Longest frame delta the loop reports, seconds (CleoEngine.maxFrameDelta). */
  maxFrameDelta: number;
  /** Output volume, 0..1: after the mixer's master bus (howler's own volume). Kept as `masterVolume` for old files. */
  masterVolume: number;
}

export type PhysicsWorkerSetting = 'off' | 'on' | 'auto';
const PHYSICS_WORKER_SETTINGS: PhysicsWorkerSetting[] = ['off', 'on', 'auto'];

/** The engine's PhysicsBackendRequest (pal/backendSelect.ts), spelled out so this module stays free of `cleo`. */
export type PhysicsBackendSetting = 'cannon' | 'rapier' | 'jolt';
const PHYSICS_BACKEND_SETTINGS: PhysicsBackendSetting[] = ['cannon', 'rapier', 'jolt'];

/**
 * The graphics API a published application runs on. `editor`: the one this Studio runs on (Options > Engine > Renderer,
 * a choice of this machine's), read when the application is published.
 */
export type PublishGraphicsSetting = 'editor' | 'webgpu' | 'webgl2';
const PUBLISH_GRAPHICS_SETTINGS: PublishGraphicsSetting[] = ['editor', 'webgpu', 'webgl2'];

export interface PublishWindowSettings {
  /** The application's name: window / tab title, installer product name and published folder name. Empty = the project name. */
  title: string;
  /** Desktop window size at launch, in logical pixels. */
  width: number;
  height: number;
  /** Desktop build starts fullscreen. */
  fullscreen: boolean;
  /** The player may resize the desktop window. */
  resizable: boolean;
  /**
   * Build only the shader programs the application uses (programUsage.ts in the engine) instead of all of
   * them, which is most of a first launch's wait. Off is the escape hatch if an application ever hits one the
   * list missed often enough to matter; it still runs either way.
   */
  onlyUsedShaders: boolean;
  /**
   * Ship the WebGL 2 versions of the application's shaders, so it also runs where WebGPU does not. Off: a WebGPU-only
   * application, a fifth or so of its shader text lighter, which tells a player without WebGPU so.
   */
  webgl2Fallback: boolean;
  /**
   * The graphics API the application runs on (see PublishGraphicsSetting). Absent: 'editor'. Optional, and kept absent
   * by the parse when the file does not say it, as `excludedScenes` is: a project saved before these existed opens with
   * nothing to write back (tools/exampleKit/editorNormalize.mjs), its file unchanged until one is set.
   */
  graphicsBackend?: PublishGraphicsSetting;
  /**
   * Scenes left out of the published application, by id: a new scene ships unless taken out here. The start scene
   * always ships, whatever this says. Absent: none.
   */
  excludedScenes?: string[];
  /**
   * Load every scene's textures, sounds and clips as the application starts and keep them, rather than each scene's
   * with it (the default, which lets go of what the next scene does not use). For an application whose scripts name
   * many assets no scene places. Optional and kept absent when the file does not say it, as `excludedScenes` is.
   */
  loadEverythingAtStart?: boolean;
}

/** The graphics API setting a project's publish asks for, its default filled in. */
export const publishGraphicsOf = (p: PublishWindowSettings): PublishGraphicsSetting => p.graphicsBackend ?? 'editor';
/** The scenes a project's publish leaves out, its default filled in. */
export const excludedScenesOf = (p: PublishWindowSettings): string[] => p.excludedScenes ?? [];

/**
 * Who the published application is, as against how its window looks (`publish`): what an installer, an update and a
 * player's machine know it by. Kept out of `publish` on purpose: that block is the published window's options,
 * sent to the application whole, and "Reset publish options" sets it back to the defaults, which must never mint the
 * application a new identity.
 */
export interface ProjectIdentitySettings {
  /**
   * The application's own version, semver (`1.0.0`, `1.2.0-beta.1`): its installer's and its package's, and written
   * into data.bin. Raise it for every release; an update is a higher version. Not the save version (`saves.version`).
   */
  version: string;
  /**
   * The application's app id, reverse-DNS (`com.studio.game`): what Windows installs it under (its uninstaller
   * entry and taskbar grouping), macOS's bundle id, and what an update must match to install over it. Empty until
   * frozen: a new project gets one, an older one keeps what its installers were built with (`legacyAppId`) from
   * its next publish. Changing it later makes the next installer a different app.
   */
  appId: string;
  /** The image asset (texture id) the application's icon is made from: window, executable, installer, favicon. Empty: Cleo's. */
  icon: string;
  /** The project's cover image (texture id): its card in the project browser. Empty: the main scene's thumbnail. */
  cover: string;
}

/**
 * The engine features this project's applications leave out (Project ▸ Features; the catalog is the engine's
 * src/modules/catalog.ts). A DISABLED list, so a feature the engine gains later is on in every project until
 * someone turns it off.
 */
export interface ProjectFeatureSettings {
  disabled: string[];
}

/**
 * Studio addons this project turns on (Project ▸ Addons; the built-in ones are in features/addons). Per
 * project: they travel with the project's bundle.
 */
export interface ProjectAddonSettings {
  enabled: string[];
  /** Each addon's own settings, by addon id: whatever it keeps. */
  settings: Record<string, unknown>;
}

/**
 * How the application's saves are kept (`Saves`, src/core/save). Per project: every build of the application must
 * agree, or a player's saves would vanish on an update.
 */
export interface ProjectSaveSettings {
  /**
   * The application's own save version, written into every save. Raise it when the application's saved data changes
   * shape; `Saves.onMigrate` then upgrades older saves as they load.
   */
  version: number;
  /**
   * Where a published application keeps its saves: the folder under the player's app data on the desktop
   * (`<app data>/<folder>/saves`), the storage namespace on the web. Empty: the application's title, or the
   * project's name. Set it before the first release and keep it: changing it loses players' saves.
   */
  folder: string;
}

/**
 * Online play (NetSync, docs/design/netsync.md): what the application's dedicated host reads from it (`config.netsync`;
 * the host's own flags and environment win) and where its published web page asks for a host to join.
 */
export interface ProjectNetSyncSettings {
  /** The application is played online: published with its NetSync settings, and its page joins through the allocator. */
  enabled: boolean;
  /** Host ticks per second. */
  tickRate: number;
  /** Players per session. */
  maxPeers: number;
  /** The template each joining player gets a copy of, when the level has no free player character. */
  playerTemplate: string;
  /** Where those copies appear (spread out by player). */
  spawn: [number, number, number];
  /** How far players' carried props and shot claims are trusted: co-op (loosely) or versus (tightly). */
  trust: 'coop' | 'versus';
  /** The allocator's URL (https://play.example.com): the published page asks it for a host. Empty: none. */
  allocator: string;
  /** The game mode the page asks the allocator for, when its address names none. */
  mode: string;
}

export interface ProjectSettings {
  /**
   * The settings' format. 2: the physics worker became the default. A stored 'off' from before that is the
   * old default rather than a choice, so it reads as 'on'. 3: features and addons. A project from before
   * reads as every feature on and the Claude Code addon on, which is what it had. 4: the MCP server is an addon of
   * its own, which Claude Code needs; a version-3 project with Claude Code on gets it, as the link was part of it.
   * 5: Jolt became the default physics backend; a stored 'cannon' from before reads as 'jolt'. 6: collision layer
   * names, absent before and read as the engine's defaults. 7: the application's identity (version, app id, icon,
   * cover); a project from before reads as version 1.0.0 with no app id (frozen at its next publish from the title its
   * installers were built with), no icon and no cover.
   */
  version: number;
  engine: EngineRuntimeSettings;
  publish: PublishWindowSettings;
  /** Read tolerantly: a project from before reads as `1.0.0`, no app id, icon or cover. */
  identity: ProjectIdentitySettings;
  features: ProjectFeatureSettings;
  addons: ProjectAddonSettings;
  /** Read tolerantly: a project from before saves existed reads as version 0 and the derived folder. */
  saves: ProjectSaveSettings;
  /**
   * The names of the project's 16 collision layers (the engine's collisionLayers.ts), index 0 being layer 1: one
   * table for its 3D and its 2D physics alike (Options ▸ Project ▸ Layers). The first four are the
   * engine's and fixed: Default, Ragdoll, See Through, No Camera. An empty name shows as "Layer N". Every layer
   * picker shows them; an application's scripts find layers by them (`physics.layer('Enemies')`).
   */
  collisionLayers: string[];
  /**
   * The names of the project's 32 RENDER layers (the engine's renderLayers.ts), index 0 being layer 1: what a node
   * is on, what a camera draws (Renders) and is lit by (Lit by), apart from the collision layers (Options ▸ Project ▸
   * Layers). The first is the engine's and fixed: Default. An empty name shows as "Layer N". The render layer
   * pickers show them; an application's scripts find layers by them (`renderLayer('Night vision')`). Absent until one
   * is named, and kept absent by the parse when the file does not say it, so a project saved before render layers
   * opens with nothing to write back: read it through {@link renderLayersOf}.
   */
  renderLayers?: string[];
  /** Read tolerantly: a project from before NetSync reads as offline with the defaults. */
  netsync: ProjectNetSyncSettings;
  /**
   * The application's splash and loading screens and its intro cards (Options ▸ Project ▸ Publishing ▸
   * Splash and loading). Absent until one is set, and kept absent by the parse when the file does not say it, so a
   * project saved before it existed opens with nothing to write back: read it through {@link splashOf}.
   */
  splash?: ProjectSplashSettings;
  /**
   * The application's autoloads: templates (by id, in order) it makes once when it starts and carries into every scene
   * after, alive (the engine's autoloads.ts; Options ▸ Project ▸ Publishing ▸ Autoloads). Absent until one
   * is set, and kept absent by the parse when the file does not say it.
   */
  autoloads?: string[];
  /**
   * The application's UI theme (the engine's uiTheme.ts; Options ▸ Project ▸ UI theme): named styles every UI element
   * can point at, the tokens they read, the fonts the application loads. Absent until one is set, and kept absent by
   * the parse when the file does not say it.
   */
  uiTheme?: UITheme;
  /**
   * The application's string tables (the engine's uiStrings.ts; Options ▸ Project ▸ Text): its languages, which run
   * right to left, and each key's text in each. Absent until one is set, and kept absent by the parse when the file
   * does not say it.
   */
  strings?: UIStringTables;
  /**
   * How the project's 2D art is made (Options ▸ Project ▸ General ▸ 2D): what a new tileset, sprite, Camera 2D and
   * tilemap start from, and the pixel size Studio's 2D view zooms and snaps by. Absent until one is set, and kept
   * absent by the parse when the file does not say it: read it through {@link twoDOf}.
   */
  twoD?: ProjectTwoDSettings;
  /**
   * Whether a web page may embed the published application and drive it, which pages, and what they may do (Options ▸
   * Project ▸ Embedding; the player's embed/ folder). Absent until it is turned on once, and kept absent by the parse
   * when the file does not say it: read it through {@link embedOf}.
   */
  embed?: EmbedConfig;
  /**
   * The application's live data sources (Options ▸ Project ▸ Data; the Live data feature, src/data in the engine):
   * where each reads its readings from and how. Published as `config.data.sources`, minus nothing secret (a token is
   * never kept here). Absent until one is made, and kept absent by the parse when the file does not say it: read it
   * through {@link dataSourcesOf}. The map sources of its own that Map Tiles nodes draw are here too (`config.data.maps`,
   * {@link mapSourcesOf}).
   */
  data?: ProjectDataSettings;
}

/** The project's live data (see ProjectSettings.data). */
export interface ProjectDataSettings {
  /** Each source's settings, as the engine's parseDataSourceDef reads them (Studio edits them through it). */
  sources: DataSourceSettings[];
  /** Each map source's, as the engine's parseMapSourceDef reads them. Absent until one is made. */
  maps?: MapSourceSettings[];
}

/** A map source as kept here: the engine reads the rest of it (src/mapTiles/sources.ts). */
export type MapSourceSettings = { id: string; name: string } & Record<string, unknown>;

/** The project's own map sources (see ProjectDataSettings.maps): none until one is made. The open ones are the engine's. */
export const mapSourcesOf = (s: { data?: ProjectDataSettings } | null | undefined): MapSourceSettings[] => s?.data?.maps ?? [];

/** A data source as kept here: the engine reads the rest of it (src/data/source.ts). */
export type DataSourceSettings = { id: string; name: string; fields: { name: string }[] } & Record<string, unknown>;

/** The project's data sources (see ProjectSettings.data): none until one is made. */
export const dataSourcesOf = (s: { data?: ProjectDataSettings } | null | undefined): DataSourceSettings[] => s?.data?.sources ?? [];

/** `raw` as the project's data sources: each one an object with an id and a name, its fields a list. */
function parseDataSettings(raw: unknown): ProjectDataSettings {
  const list = Array.isArray((raw as any)?.sources) ? (raw as any).sources as unknown[] : [];
  const seen = new Set<string>();
  const sources: DataSourceSettings[] = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const o = s as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id || typeof o.name !== 'string' || !o.name.trim() || seen.has(o.id)) continue;
    seen.add(o.id);
    sources.push({ ...o, id: o.id, name: o.name, fields: Array.isArray(o.fields) ? (o.fields as { name: string }[]).filter(f => f && typeof f.name === 'string') : [] });
  }
  const maps: MapSourceSettings[] = [];
  const mapIds = new Set<string>();
  for (const m of Array.isArray((raw as any)?.maps) ? (raw as any).maps as unknown[] : []) {
    const o = m as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !o.id || typeof o.name !== 'string' || !o.name.trim() || mapIds.has(o.id)) continue;
    mapIds.add(o.id);
    maps.push({ ...o, id: o.id, name: o.name });
  }
  return { sources, ...(maps.length ? { maps } : {}) };
}

/** The project's embedding settings (see ProjectSettings.embed): off, with no page allowed, until set. */
export const embedOf = (s: { embed?: EmbedConfig }): EmbedConfig => s.embed ?? DEFAULT_EMBED_CONFIG;

/** The project's 2D defaults (see ProjectSettings.twoD). */
export interface ProjectTwoDSettings {
  /** Art pixels in one world unit: a new tileset's and Camera 2D's, the 2D view's pixel zoom and pixel snap. */
  pixelsPerUnit: number;
  /** Pixel art: images import unfiltered with no mipmaps, and the 2D view zooms by whole-pixel steps. */
  pixelArt: boolean;
  /** How a new tilemap orders the sprites among its tiles: side view (a platformer) or by their Y (top-down). */
  spriteOrder: 'side' | 'topDown';
}

export const DEFAULT_TWO_D_SETTINGS: ProjectTwoDSettings = { pixelsPerUnit: 16, pixelArt: true, spriteOrder: 'side' };

/** A project's 2D defaults, Cleo's where it has none. */
export const twoDOf = (s: { twoD?: ProjectTwoDSettings }): ProjectTwoDSettings => s.twoD ?? DEFAULT_TWO_D_SETTINGS;

/** Stored 2D settings read tolerantly: anything missing or malformed is Cleo's default. */
export function parseTwoDSettings(raw: unknown): ProjectTwoDSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as any;
  const d = DEFAULT_TWO_D_SETTINGS;
  const ppu = typeof o.pixelsPerUnit === 'number' && Number.isFinite(o.pixelsPerUnit)
    ? Math.min(4096, Math.max(1, Math.round(o.pixelsPerUnit))) : d.pixelsPerUnit;
  return {
    pixelsPerUnit: ppu,
    pixelArt: typeof o.pixelArt === 'boolean' ? o.pixelArt : d.pixelArt,
    spriteOrder: o.spriteOrder === 'topDown' ? 'topDown' : 'side',
  };
}

/** One intro card: an image (a texture asset's id), a line of text, and how long it stays. */
export interface SplashCardSetting {
  image: string;
  text: string;
  seconds: number;
}

/**
 * How an application's loading screens look (its start-up splash and its scene switches), the intro cards it plays as
 * it starts, and its startup script. Empty strings are Cleo's defaults: Studio's own splash, with the application's
 * name and version. The engine's LoadingScreen and Splash APIs start from these, and the startup script can change
 * them.
 */
export interface ProjectSplashSettings {
  /** The heading. Empty: CLEO ENGINE. */
  title: string;
  /** Under it. Empty: the application's name and version, `Name (1.0.2)`. */
  subtitle: string;
  /** CSS colours (#rrggbb). Empty: Cleo's. */
  background: string;
  textColor: string;
  accent: string;
  /** A picture covering the screen: a texture asset's id, or empty for none. */
  backgroundImage: string;
  /** The logo that fills with progress: Cleo's, an image of the project's (`logoImage`), or none (a plain bar). */
  logo: 'cleo' | 'image' | 'none';
  logoImage: string;
  /** Played as the application starts, one after another, before its first scene. */
  cards: SplashCardSetting[];
  /** A "Made with Cleo Engine" card first. */
  madeWithCleo: boolean;
  /** A script asset's id: the module run as the application starts, before anything loads. Empty: none. */
  startupScript: string;
}

export const DEFAULT_SPLASH_SETTINGS: ProjectSplashSettings = {
  title: '', subtitle: '', background: '', textColor: '', accent: '', backgroundImage: '',
  logo: 'cleo', logoImage: '', cards: [], madeWithCleo: false, startupScript: '',
};

/** A project's splash settings, Cleo's defaults where it has none. */
export const splashOf = (s: { splash?: ProjectSplashSettings }): ProjectSplashSettings => s.splash ?? DEFAULT_SPLASH_SETTINGS;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const SPLASH_LOGOS: readonly ProjectSplashSettings['logo'][] = ['cleo', 'image', 'none'];

/** Stored splash settings read tolerantly: anything missing or malformed is Cleo's default. */
export function parseSplashSettings(raw: unknown): ProjectSplashSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as any;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const color = (v: unknown) => (typeof v === 'string' && HEX_COLOR.test(v) ? v.toLowerCase() : '');
  const texture = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : '');
  const cards = Array.isArray(o.cards) ? o.cards.slice(0, 16).map((c: any) => ({
    image: texture(c?.image),
    text: text(c?.text, 200),
    seconds: num(c?.seconds, 2.5, 0.5, 30),
  })) : [];
  return {
    title: text(o.title, 80),
    subtitle: text(o.subtitle, 120),
    background: color(o.background),
    textColor: color(o.textColor),
    accent: color(o.accent),
    backgroundImage: texture(o.backgroundImage),
    logo: SPLASH_LOGOS.includes(o.logo) ? o.logo : 'cleo',
    logoImage: texture(o.logoImage),
    cards,
    madeWithCleo: o.madeWithCleo === true,
    startupScript: texture(o.startupScript),
  };
}

/**
 * The settings as the engine's loading screen style and start-up cards (LoadingScreen, Splash): only what differs
 * from Cleo's default, each image named by `imageOf` (a published page: its file beside index.html; a pack: the
 * texture id, which the player reads from data.bin).
 */
export function splashScreenSpec(sp: ProjectSplashSettings, imageOf: (textureId: string) => string = id => id): {
  style: Record<string, unknown>; cards: { image?: string; text?: string; seconds: number }[]; madeWithCleo: boolean;
} {
  const style: Record<string, unknown> = {};
  if (sp.title) style.title = sp.title;
  if (sp.subtitle) style.subtitle = sp.subtitle;
  if (sp.background) style.background = sp.background;
  if (sp.textColor) style.textColor = sp.textColor;
  if (sp.accent) style.accent = sp.accent;
  if (sp.backgroundImage) style.backgroundImage = imageOf(sp.backgroundImage);
  if (sp.logo === 'none') style.logo = null;
  else if (sp.logo === 'image' && sp.logoImage) style.logo = imageOf(sp.logoImage);
  const cards = sp.cards
    .filter(c => c.image || c.text.trim())
    .map(c => ({ ...(c.image ? { image: imageOf(c.image) } : {}), ...(c.text.trim() ? { text: c.text.trim() } : {}), seconds: c.seconds }));
  return { style, cards, madeWithCleo: sp.madeWithCleo };
}

/** The texture ids the splash settings show (the images a publish writes beside the page). */
export function splashTextureIds(sp: ProjectSplashSettings): string[] {
  const ids = [sp.backgroundImage, sp.logo === 'image' ? sp.logoImage : '', ...sp.cards.map(c => c.image)];
  return [...new Set(ids.filter(Boolean))];
}

export const PROJECT_SETTINGS_VERSION = 7;

/** How many collision layers a project names (the engine's LAYER_COUNT). */
export const COLLISION_LAYER_COUNT = 16;
/** The engine's own layers, first in the table, their names fixed (the engine's DEFAULT_LAYER_NAMES). */
export const BUILT_IN_COLLISION_LAYERS: readonly string[] = ['Default', 'Ragdoll', 'See Through', 'No Camera'];
/** Longest name a collision layer may have (the engine's LAYER_NAME_MAX). */
export const COLLISION_LAYER_NAME_MAX = 32;

/** A stored collision layer table, read tolerantly: always 16 names, the engine's four fixed (see collisionLayers). */
export function parseCollisionLayers(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: COLLISION_LAYER_COUNT }, (_, i) => {
    if (i < BUILT_IN_COLLISION_LAYERS.length) return BUILT_IN_COLLISION_LAYERS[i];
    const v = list[i];
    return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, COLLISION_LAYER_NAME_MAX) : '';
  });
}

export const RENDER_LAYER_COUNT = 32;
/** Longest name a render layer may have (the engine's RENDER_LAYER_NAME_MAX). */
export const RENDER_LAYER_NAME_MAX = 32;

/** A stored render layer table, read tolerantly: always 32 names, the first "Default" (the engine's renderLayers.ts). */
export function parseRenderLayers(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: RENDER_LAYER_COUNT }, (_, i) => {
    if (i === 0) return 'Default';
    const v = list[i];
    return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, RENDER_LAYER_NAME_MAX) : '';
  });
}

/** Whether a render layer table names nothing but Default: a project that never named one saves and publishes none. */
export function renderLayersUnnamed(names: readonly string[]): boolean {
  return names.every((name, i) => i === 0 || !name?.trim());
}

const DEFAULT_RENDER_LAYERS: readonly string[] = Object.freeze(parseRenderLayers(null));

/** The project's render layer names (see ProjectSettings.renderLayers): Default and 31 unnamed until one is named. */
export const renderLayersOf = (s: { renderLayers?: string[] }): readonly string[] => s.renderLayers ?? DEFAULT_RENDER_LAYERS;

/** The addons a project from before addons had: the Claude Code panel and its agent link were always there. */
export const LEGACY_ADDONS: readonly string[] = ['mcp-server', 'claude-code'];

/** Reacting bodies (Options ▸ Engine ▸ Physics) where a project has not set it: PhysicsSystem.maxPoweredRagdolls' default. */
export const DEFAULT_REACTING_BODIES = 6;

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = {
  version: PROJECT_SETTINGS_VERSION,
  engine: { gravity: [0, -9.81, 0], maxSubsteps: 8, simulationRange: 0, physicsWorker: 'on', physicsBackend: 'jolt', maxFrameDelta: 0.1, masterVolume: 1 },
  publish: { title: '', width: 1280, height: 720, fullscreen: false, resizable: true, onlyUsedShaders: true, webgl2Fallback: true },
  identity: { version: '1.0.0', appId: '', icon: '', cover: '' },
  features: { disabled: [] },
  addons: { enabled: [...LEGACY_ADDONS], settings: {} },
  saves: { version: 0, folder: '' },
  collisionLayers: parseCollisionLayers(null),
  netsync: { enabled: false, tickRate: 30, maxPeers: 16, playerTemplate: '', spawn: [0, 1, 0], trust: 'coop', allocator: '', mode: '' },
};

/** What a save folder may be called: no path separators, nothing Windows refuses in a folder name. */
export function cleanSaveFolder(raw: string): string {
  return raw.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 64);
}

/** The folder a published application's saves go in (see ProjectSaveSettings.folder), never empty. */
export function resolveSaveFolder(s: ProjectSettings, projectName: string): string {
  return cleanSaveFolder(s.saves.folder) || cleanSaveFolder(s.publish.title) || cleanSaveFolder(projectName) || 'Cleo App';
}

const ID = /^[\w.-]{1,64}$/;

/** An application version: semver, with an optional pre-release (`1.0.0`, `2.1.3-beta.2`). Build metadata is not allowed. */
const APP_VERSION_FORMAT = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;
/** A reverse-DNS application id: two segments or more, the first starting with a letter (`com.studio.game`). */
const APP_ID = /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/;
const APP_ID_MAX = 128;
/** The app id prefix Cleo has always given applications (app-kit/desktop/appTemplates.js `appIdFor`). */
export const LEGACY_APP_ID_PREFIX = 'com.cleo.game.';
/** A new project's app id begins with this. */
export const APP_ID_PREFIX = 'com.cleo.app.';

/** An application version as typed, or '' when it is not one. */
export function cleanAppVersion(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim().replace(/^v/i, '') : '';
  return v.length <= 64 && APP_VERSION_FORMAT.test(v) ? v : '';
}

/** An app id as typed, or '' when it is not one. */
export function cleanAppId(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  return v.length <= APP_ID_MAX && APP_ID.test(v) ? v : '';
}

/** The published application's name: the title, else the project's name (what MenuBar publishes under). */
export function resolveAppName(s: ProjectSettings, projectName: string): string {
  return s.publish.title.trim() || projectName.trim();
}

/**
 * The app id an application's installers were built with before it had one of its own: the shell made it from the
 * application's name (`com.cleo.game.` + its letters and digits). Kept for a project that predates identity, so its
 * next installer still installs over the last one. Mirrors appTemplates.js `appIdFor` (tests/desktopAppProtocol).
 */
export function legacyAppId(appName: string): string {
  const slug = String(appName || '').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'cleogame';
  return LEGACY_APP_ID_PREFIX + slug;
}

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/** A new project's app id: its name's letters and a random tail, so two projects called the same never collide. */
export function newAppId(name: string, random: () => number = Math.random): string {
  const slug = String(name || '').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 40) || 'app';
  let tail = '';
  for (let i = 0; i < 6; i++) tail += BASE36[Math.min(35, Math.floor(random() * 36))];
  return `${APP_ID_PREFIX}${slug}.${tail}`;
}

/** The app id a publish uses: the project's own, else the one its installers had (`legacyAppId`). */
export function resolveAppId(s: ProjectSettings, projectName: string): string {
  return cleanAppId(s.identity.appId) || legacyAppId(resolveAppName(s, projectName));
}
const idList = (v: unknown): string[] | null =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && ID.test(x)))] : null;

const num = (v: unknown, d: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;

/** A stored blob read tolerantly: anything missing or malformed falls back to the default. */
export function parseProjectSettings(raw: unknown): ProjectSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as any;
  const e = o.engine ?? {}, p = o.publish ?? {}, f = o.features ?? {}, a = o.addons ?? {}, sv = o.saves ?? {}, ns = o.netsync ?? {};
  const id = o.identity ?? {};
  const d = DEFAULT_PROJECT_SETTINGS;
  const version = typeof o.version === 'number' && Number.isFinite(o.version) ? o.version : 1;
  // Before version 2 every project stored 'off' whether or not anyone chose it: it was the default.
  const worker: PhysicsWorkerSetting = PHYSICS_WORKER_SETTINGS.includes(e.physicsWorker)
    ? (version < 2 && e.physicsWorker === 'off' ? 'on' : e.physicsWorker)
    : d.engine.physicsWorker;
  // Before version 5 cannon was the default, and every stored project had it written back whether or not anyone
  // chose it: those move to Jolt, the default since. A project set to Rapier stays on Rapier.
  const backend: PhysicsBackendSetting = PHYSICS_BACKEND_SETTINGS.includes(e.physicsBackend)
    ? (version < 5 && e.physicsBackend === 'cannon' ? 'jolt' : e.physicsBackend)
    : d.engine.physicsBackend;
  const g = Array.isArray(e.gravity) && e.gravity.length === 3 && e.gravity.every((x: unknown) => typeof x === 'number' && Number.isFinite(x))
    ? [e.gravity[0], e.gravity[1], e.gravity[2]] as [number, number, number]
    : [...d.engine.gravity] as [number, number, number];
  return {
    version: PROJECT_SETTINGS_VERSION,
    engine: {
      gravity: g,
      maxSubsteps: Math.round(num(e.maxSubsteps, d.engine.maxSubsteps, 1, 32)),
      simulationRange: num(e.simulationRange, d.engine.simulationRange, 0, 100000),
      ...(typeof e.maxPoweredRagdolls === 'number' ? { maxPoweredRagdolls: Math.round(num(e.maxPoweredRagdolls, DEFAULT_REACTING_BODIES, 0, 64)) } : {}),
      physicsWorker: worker,
      physicsBackend: backend,
      maxFrameDelta: num(e.maxFrameDelta, d.engine.maxFrameDelta, 1 / 240, 0.5),
      masterVolume: num(e.masterVolume, d.engine.masterVolume, 0, 1),
    },
    publish: {
      title: typeof p.title === 'string' ? p.title.slice(0, 120) : d.publish.title,
      width: Math.round(num(p.width, d.publish.width, 320, 7680)),
      height: Math.round(num(p.height, d.publish.height, 240, 4320)),
      fullscreen: typeof p.fullscreen === 'boolean' ? p.fullscreen : d.publish.fullscreen,
      resizable: typeof p.resizable === 'boolean' ? p.resizable : d.publish.resizable,
      onlyUsedShaders: typeof p.onlyUsedShaders === 'boolean' ? p.onlyUsedShaders : d.publish.onlyUsedShaders,
      webgl2Fallback: typeof p.webgl2Fallback === 'boolean' ? p.webgl2Fallback : d.publish.webgl2Fallback,
      // Only when the file has them (see PublishWindowSettings.graphicsBackend).
      ...(p.graphicsBackend !== undefined
        ? { graphicsBackend: PUBLISH_GRAPHICS_SETTINGS.includes(p.graphicsBackend) ? p.graphicsBackend : 'editor' } : {}),
      ...(p.excludedScenes !== undefined ? { excludedScenes: idList(p.excludedScenes) ?? [] } : {}),
      ...(p.loadEverythingAtStart !== undefined ? { loadEverythingAtStart: p.loadEverythingAtStart === true } : {}),
    },
    identity: {
      version: cleanAppVersion(id.version) || d.identity.version,
      appId: cleanAppId(id.appId),
      icon: typeof id.icon === 'string' && ID.test(id.icon) ? id.icon : '',
      cover: typeof id.cover === 'string' && ID.test(id.cover) ? id.cover : '',
    },
    features: { disabled: idList(f.disabled) ?? [] },
    addons: {
      // Before version 3 there were no addons, and the Claude Code panel was always on. In version 3 the agent link
      // was part of Claude Code; since 4 it is the MCP server addon, which Claude Code needs.
      enabled: version < 3 ? [...LEGACY_ADDONS] : withLinkOf3(version, idList(a.enabled) ?? [...d.addons.enabled]),
      settings: a.settings && typeof a.settings === 'object' && !Array.isArray(a.settings) ? { ...a.settings } : {},
    },
    saves: {
      version: Math.round(num(sv.version, d.saves.version, 0, 1_000_000)),
      folder: typeof sv.folder === 'string' ? cleanSaveFolder(sv.folder) : d.saves.folder,
    },
    // Kept under `engine` for a while before it had a page of its own.
    collisionLayers: parseCollisionLayers(o.collisionLayers ?? e.collisionLayers),
    netsync: {
      enabled: ns.enabled === true,
      tickRate: Math.round(num(ns.tickRate, d.netsync.tickRate, 10, 120)),
      maxPeers: Math.round(num(ns.maxPeers, d.netsync.maxPeers, 1, 64)),
      playerTemplate: typeof ns.playerTemplate === 'string' ? ns.playerTemplate.slice(0, 200) : '',
      spawn: Array.isArray(ns.spawn) && ns.spawn.length === 3 && ns.spawn.every((x: unknown) => typeof x === 'number' && Number.isFinite(x))
        ? [ns.spawn[0], ns.spawn[1], ns.spawn[2]] : [...d.netsync.spawn] as [number, number, number],
      trust: ns.trust === 'versus' ? 'versus' : 'coop',
      allocator: typeof ns.allocator === 'string' ? ns.allocator.trim().slice(0, 500) : '',
      mode: typeof ns.mode === 'string' ? ns.mode.trim().slice(0, 64) : '',
    },
    // Only when the file has it (see ProjectSettings.splash).
    ...(o.splash !== undefined ? { splash: parseSplashSettings(o.splash) } : {}),
    ...(Array.isArray(o.autoloads)
      ? { autoloads: [...new Set((o.autoloads as unknown[]).filter((id): id is string => typeof id === 'string' && !!id))].slice(0, 64) }
      : {}),
    // Only when the file has it (see ProjectSettings.twoD).
    ...(o.twoD !== undefined ? { twoD: parseTwoDSettings(o.twoD) } : {}),
    // Likewise (see ProjectSettings.renderLayers).
    ...(o.renderLayers !== undefined ? { renderLayers: parseRenderLayers(o.renderLayers) } : {}),
    // Kept as written; the engine reads it tolerantly when it is applied (setUITheme).
    ...(o.uiTheme !== undefined ? { uiTheme: (o.uiTheme && typeof o.uiTheme === 'object' ? o.uiTheme : {}) as UITheme } : {}),
    // Likewise (setUIStrings).
    ...(o.strings !== undefined ? { strings: (o.strings && typeof o.strings === 'object' ? o.strings : {}) as UIStringTables } : {}),
    // Only when the file has it (see ProjectSettings.embed).
    ...(o.embed !== undefined ? { embed: parseEmbedConfig(o.embed) } : {}),
    // Likewise (see ProjectSettings.data).
    ...(o.data !== undefined ? { data: parseDataSettings(o.data) } : {}),
  };
}

/** A version-3 addon list: Claude Code then carried the agent link, the MCP server addon's since version 4. */
function withLinkOf3(version: number, enabled: string[]): string[] {
  return version === 3 && enabled.includes('claude-code') && !enabled.includes('mcp-server') ? ['mcp-server', ...enabled] : enabled;
}

export function isDefaultProjectSettings(s: ProjectSettings): boolean {
  return JSON.stringify(parseProjectSettings(s)) === JSON.stringify(DEFAULT_PROJECT_SETTINGS);
}

/**
 * The parts of a published application's `config` these settings own. Merged into the config the publish
 * builders write; the player reads `physics` and `runtime` into the engine constructor and applies
 * `audio` and `window` at boot.
 */
export function projectSettingsConfig(s: ProjectSettings): Record<string, any> {
  return {
    // The backend always: an application keeps the one it was made with even if the engine's default changes.
    physics: {
      gravity: [...s.engine.gravity], maxSubsteps: s.engine.maxSubsteps, simulationRange: s.engine.simulationRange,
      maxPoweredRagdolls: s.engine.maxPoweredRagdolls ?? DEFAULT_REACTING_BODIES,
      worker: s.engine.physicsWorker, backend: s.engine.physicsBackend,
      layers: [...s.collisionLayers],
    },
    runtime: { maxFrameDelta: s.engine.maxFrameDelta },
    // The render layers' names, for the scripts that find layers by them (the engine's renderLayers.ts): only once
    // one is named, so an application that never named one carries nothing new.
    ...(renderLayersUnnamed(renderLayersOf(s)) ? {} : { renderLayers: parseRenderLayers(renderLayersOf(s)) }),
    audio: { masterVolume: s.engine.masterVolume },
    // Saves: the version every save records, and (web) the namespace saves are kept under. An empty one
    // falls back to the window title in the player.
    saves: { version: s.saves.version, namespace: cleanSaveFolder(s.saves.folder) },
    // Publish-time switches, not something the running application reads (the graphics API and the WebGL 2 fallback
    // reach it through config.graphics, see buildMultiSceneAppData; the scenes left out are simply not in it).
    window: (({ onlyUsedShaders: _shaders, webgl2Fallback: _webgl2, graphicsBackend: _graphics, excludedScenes: _scenes, loadEverythingAtStart: _all, ...w }) => w)(s.publish),
    // How the player loads the scenes' textures, sounds and clips (player/boot.tsx): each with its scene unless told.
    ...(s.publish.loadEverythingAtStart ? { loading: 'all' } : {}),
    // Online play: the host reads these (its flags and environment win), the page reads allocator and mode.
    // The templates the application makes once and carries into every scene (the engine's autoloads.ts).
    ...(s.autoloads?.length ? { autoloads: [...s.autoloads] } : {}),
    // The UI theme: the player hands it to the engine before the first scene draws its UI.
    ...(s.uiTheme ? { uiTheme: s.uiTheme } : {}),
    // The string tables: the player picks the language closest to the player's own.
    ...(s.strings?.locales?.length ? { strings: s.strings } : {}),
    // The live data sources (the Live data feature): the player hands them to the engine before the first scene.
    // And the project's own map sources (the Map tiles feature), which go the same way.
    ...(s.data?.sources?.length || s.data?.maps?.length ? { data: {
      ...(s.data.sources?.length ? { sources: s.data.sources.map(source => ({ ...source })) } : {}),
      ...(s.data.maps?.length ? { maps: s.data.maps.map(map => ({ ...map })) } : {}),
    } } : {}),
    // Embedding (the player's embed/bridge.ts): only in an application that allows it, so others ship none of the
    // bridge.
    ...(s.embed?.enabled ? { embed: {
      enabled: true, allowedOrigins: [...s.embed.allowedOrigins], permissions: { ...s.embed.permissions },
    } } : {}),
    ...(s.netsync.enabled ? { netsync: {
      tickRate: s.netsync.tickRate, maxPeers: s.netsync.maxPeers, spawn: [...s.netsync.spawn], trust: s.netsync.trust,
      ...(s.netsync.playerTemplate ? { playerTemplate: s.netsync.playerTemplate } : {}),
      ...(s.netsync.allocator ? { allocator: s.netsync.allocator } : {}),
      ...(s.netsync.mode ? { mode: s.netsync.mode } : {}),
    } } : {}),
  };
}

/** The structural slice of the engine these settings drive, so this module stays free of `cleo` imports. */
export interface EngineRuntimeTarget {
  maxFrameDelta: number;
  physics: {
    gravity: [number, number, number]; maxSubsteps: number; simulationRange: number;
    maxPoweredRagdolls?: number;
    layerNames?: readonly string[];
    readonly workerMode?: PhysicsWorkerSetting;
    setWorkerMode?(mode: PhysicsWorkerSetting): void;
  } | null | undefined;
}

/** Where this machine's physics-thread override is stored (see physicsWorkerOverride). */
const PHYSICS_WORKER_OVERRIDE_KEY = 'cleo_physics_worker';

/**
 * A per-machine override of the project's physics thread, for when a worker misbehaves on one machine or
 * a test wants it forced: `?physicsWorker=off|on|auto` in the URL, else `localStorage.cleo_physics_worker`.
 * Null when neither is set (or there is no window: tests, workers).
 */
export function physicsWorkerOverride(): PhysicsWorkerSetting | null {
  return physicsWorkerOverrideSource()?.mode ?? null;
}

/** The override and where it comes from: the URL wins over storage (the Performance page's switch writes storage). */
export function physicsWorkerOverrideSource(): { mode: PhysicsWorkerSetting; from: 'url' | 'storage' } | null {
  const g = globalThis as any;
  try {
    const fromUrl = new URLSearchParams(g.location?.search ?? '').get('physicsWorker');
    if (fromUrl && (PHYSICS_WORKER_SETTINGS as string[]).includes(fromUrl)) return { mode: fromUrl as PhysicsWorkerSetting, from: 'url' };
    const stored = g.localStorage?.getItem?.(PHYSICS_WORKER_OVERRIDE_KEY);
    if (stored && (PHYSICS_WORKER_SETTINGS as string[]).includes(stored)) return { mode: stored as PhysicsWorkerSetting, from: 'storage' };
  } catch { /* no storage: no override */ }
  return null;
}

/** Store this machine's override, or clear it with null so the machine follows the project again. */
export function storePhysicsWorkerOverride(mode: PhysicsWorkerSetting | null): void {
  const storage = (globalThis as any).localStorage;
  try {
    if (mode) storage?.setItem?.(PHYSICS_WORKER_OVERRIDE_KEY, mode);
    else storage?.removeItem?.(PHYSICS_WORKER_OVERRIDE_KEY);
  } catch { /* no storage: nothing to keep it in */ }
}

/**
 * The physics backend asked for in the URL, `?physicsBackend=cannon|rapier|jolt`, over the project's: for a test
 * or a comparison. Read when an engine is constructed. Null when absent or unknown.
 */
export function physicsBackendOverride(): PhysicsBackendSetting | null {
  try {
    const fromUrl = new URLSearchParams((globalThis as any).location?.search ?? '').get('physicsBackend');
    return fromUrl && (PHYSICS_BACKEND_SETTINGS as string[]).includes(fromUrl) ? fromUrl as PhysicsBackendSetting : null;
  } catch { return null; }
}

/**
 * Push the runtime settings into a live engine (Studio does it on every change and at Play). Not the
 * physics backend: a world cannot change engines, so that one is read when an engine is constructed.
 */
export function applyEngineRuntime(
  engine: EngineRuntimeTarget,
  s: EngineRuntimeSettings,
  mixer?: { masterVolume: number } | null,
): void {
  engine.maxFrameDelta = s.maxFrameDelta;
  if (engine.physics) {
    engine.physics.gravity = [...s.gravity] as [number, number, number];
    engine.physics.maxSubsteps = s.maxSubsteps;
    engine.physics.simulationRange = s.simulationRange;
    engine.physics.maxPoweredRagdolls = s.maxPoweredRagdolls ?? DEFAULT_REACTING_BODIES;
    const mode = physicsWorkerOverride() ?? s.physicsWorker;
    if (engine.physics.setWorkerMode && engine.physics.workerMode !== mode) engine.physics.setWorkerMode(mode);
  }
  if (mixer) mixer.masterVolume = s.masterVolume;
}

/** Push the project's collision layer names into a live engine: its 3D physics and its scenes' 2D worlds read them. */
export function applyCollisionLayers(engine: EngineRuntimeTarget, names: readonly string[]): void {
  if (engine.physics) engine.physics.layerNames = [...names];
}
