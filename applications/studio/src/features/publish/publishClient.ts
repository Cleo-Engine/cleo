import { Logger, programModules, FEATURES, fillAppPage } from 'cleo';
import { extractScripts, buildScriptsSource } from './extractScripts';
import { PLAYER_CONTRACT } from './pack';
import { runPublishJob } from '../../workers/workerClient';
import type { PublishFiles, PlayerTemplates } from '../../workers/projectJobs';
import type { PublishWindowSettings } from '../options/projectSettings';
import { isSafePlayerPath, playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from './playerManifest';
import { selectShaders, type ShaderLibraryJson } from './shaderSelection';
import { withAppHead, type AppIconFiles } from './appIcons';
import { cleoLogoFiles, type SplashFiles } from './splashFiles';
import { MEDIA_WORKER_FILE, MEDIA_WORKER_SOURCE } from './mediaWorker';
import { ktx2ContextOf, planKtx2 } from './ktx2Textures';
import type { TextureBytes } from './losslessTextures';

// Re-exported so callers keep importing the publish types from the publish module.
export type { PublishFiles } from '../../workers/projectJobs';

export interface PublishResult {
  ok: boolean;
  path?: string;
  canceled?: boolean;
  error?: string;
}

/** What a desktop publish tells the shell, beside the files. */
export interface DesktopPublishOptions {
  installer: boolean;
  /** The application's name: the shell saves the build in a folder of that name inside the one picked. */
  name?: string;
  window?: PublishWindowSettings;
  /** The application's data folder under the player's app data (Options ▸ Project ▸ Saves). */
  savesFolder?: string;
  /** The application's app id (Options ▸ Project ▸ Publishing ▸ App id): every installer of it shares it. */
  appId?: string;
  /** The application's version (Options ▸ Project ▸ Publishing ▸ Version): its package's and its installer's. */
  version?: string;
}

/** What the page and its files say about the application beyond its data: its title, its icon and its splash. */
export interface PublishExtras {
  /** The page's `<title>`. */
  title?: string;
  /** icon.png + icon.ico (appIcons.ts), when the project has an icon. */
  icons?: AppIconFiles | null;
  /**
   * The start-up splash written into the page, and its images (splashFiles.ts). Absent: Cleo's own, under the
   * page's title, with Cleo's logo files.
   */
  splash?: SplashFiles | null;
  /** What the build is doing while it runs ("Compressing textures (3/12)"), for the publish task's step. */
  onProgress?: (detail: string) => void;
  /**
   * CREDITS.txt, written beside index.html (and beside a desktop application's executable): who made the downloaded
   * assets the application ships (features/assetSources/credits.ts). Absent or empty: no file.
   */
  credits?: string;
}

/**
 * The files as the shell takes them: every pack already staged (`packsStage`, see {@link stagePacks}) and named here
 * without its bytes, or, from a shell that cannot stage, each with its bytes.
 */
export type ShellFiles = Omit<PublishFiles, 'packs'> & { packs: { file: string; bytes?: ArrayBuffer }[]; packsStage?: string };

// Exposed by the Electron preload (window.cleoDesktop) when running in the desktop app.
export interface DesktopBridge {
  // `name` is the application's name: the shell saves the build in a folder of that name inside the one picked.
  publishWeb: (files: ShellFiles, options?: { name?: string }) => Promise<PublishResult>;
  publishDesktop: (files: ShellFiles, options: DesktopPublishOptions) => Promise<PublishResult>;
  /** A folder of the shell's to stage pack files in, by its token (absent from an older shell). */
  publishStage?: () => Promise<string>;
  /** Write one pack file into the stage `stage`. */
  publishStagePack?: (stage: string, file: string, bytes: ArrayBuffer) => Promise<boolean>;
}

/**
 * Hand the packs to the shell one at a time, each let go of once it is written, and name them in the files the publish
 * call carries. Every crossing of the bridge copies what it carries (contextBridge, then IPC), so one call with all of
 * a large application's packs held them two and three times over at once, and could run the page out of memory.
 */
export async function stagePacks(bridge: DesktopBridge, files: PublishFiles): Promise<ShellFiles> {
  if (!bridge.publishStage || !bridge.publishStagePack || !files.packs.length) return files;
  const stage = await bridge.publishStage();
  const names: { file: string }[] = [];
  for (const pack of files.packs) {
    await bridge.publishStagePack(stage, pack.file, pack.bytes);
    names.push({ file: pack.file });
    (pack as { bytes?: ArrayBuffer }).bytes = undefined;
  }
  return { ...files, packs: names, packsStage: stage };
}

export function getDesktopBridge(): DesktopBridge | undefined {
  return (typeof window !== 'undefined') ? (window as any).cleoDesktop : undefined;
}

export function isDesktop(): boolean {
  return !!getDesktopBridge();
}

/** The embedding page's script, beside an application published with embedding on (docs/scripting/embedding.md). */
export const EMBED_SDK_FILE = 'cleo-embed.js';

const STALE_PLAYER_HINT =
  'Run "npm run build:player" (repo root), then reload Studio.';

// Load the prebuilt player templates (`npm run build:player` into public/player/, served same-origin by
// both the dev server and the production editor build): index.html and the player modules this application needs.
// build.json says which those are -- the core every application ships, plus the chunks of each optional part it
// uses (its physics backend: only a Rapier application carries Rapier, only a Jolt application Jolt). See
// vite.player.config.ts and playerManifest.ts.
// public/player/ is git-ignored and no build step depends on it, so a bundle can silently drift behind
// the packer; the contract check stops the publish instead. See pack.ts PLAYER_CONTRACT.
async function loadPlayerTemplates(config: any, app: { ktx2?: boolean } = {}): Promise<PlayerTemplates & { build: PlayerBuild }> {
  let htmlRes: Response, buildRes: Response;
  try {
    [htmlRes, buildRes] = await Promise.all([fetch('player/index.html'), fetch('player/build.json')]);
  } catch (e) {
    throw new Error(`Player bundle not reachable. ${STALE_PLAYER_HINT}`);
  }
  if (!htmlRes.ok)
    throw new Error(`Player bundle not found. ${STALE_PLAYER_HINT}`);

  // No build.json at all means a bundle built before the guard existed; treated as a mismatch.
  let build: PlayerBuild | undefined;
  if (buildRes.ok) {
    try { build = await buildRes.json(); } catch { /* treat as unstamped */ }
  }
  if (build?.contract !== PLAYER_CONTRACT || !Array.isArray(build.core))
    throw new Error(
      `Player bundle is out of date: it was built for application format v${build?.contract ?? 1}, but this Studio ` +
      `produces v${PLAYER_CONTRACT}. Publishing now would ship an application missing features the packer ` +
      `emits (terrain shape, animation fields). ${STALE_PLAYER_HINT}`
    );

  const wanted = playerFilesFor(build, playerFeaturesFor(config, build, app));
  const unsafe = wanted.find(f => !isSafePlayerPath(f));
  if (unsafe) throw new Error(`The player's build.json names an unexpected file "${unsafe}". ${STALE_PLAYER_HINT}`);
  // An application published with Options ▸ Project ▸ Publishing ▸ Embedding on also ships the script its embedding
  // page loads (src/player/embed/sdk.ts, built beside the player by vite.embed.config.ts).
  const shipped = config?.embed?.enabled === true ? [...wanted, EMBED_SDK_FILE] : wanted;
  const texts = await Promise.all(shipped.map(async file => {
    const res = await fetch(`player/${file}`).catch(() => null);
    if (!res?.ok) throw new Error(`Player bundle is incomplete: player/${file} is missing. ${STALE_PLAYER_HINT}`);
    return [file, await res.text()] as const;
  }));

  return { indexHtml: withModulePreloads(await htmlRes.text(), build, wanted), files: Object.fromEntries(texts), build };
}

/**
 * The shaders this application ships, from the player's shader library (shaders.json beside it): every module's base
 * program, the variants its program list names, and the GLSL only when it may run on WebGL 2. See
 * shaderSelection.ts.
 */
async function loadShaderLibrary(build: PlayerBuild, config: any): Promise<ShaderLibraryJson> {
  const file = build.shaders?.file;
  const res = file ? await fetch(`player/${file}`).catch(() => null) : null;
  if (!res?.ok) throw new Error(`Player bundle is incomplete: its shader library is missing. ${STALE_PLAYER_HINT}`);
  const library = (await res.json())?.modules as ShaderLibraryJson | undefined;
  if (!library) throw new Error(`The player's shader library cannot be read. ${STALE_PLAYER_HINT}`);
  // The shader modules of the features the application was built without (config.features, buildMultiSceneAppData).
  const built: string[] | undefined = config?.features;
  const leaveOut = new Set(built ? FEATURES.filter(f => !built.includes(f.id)).flatMap(f => f.shaderModules ?? []) : []);
  return selectShaders(library, {
    programs: config?.graphics?.programs,
    programModules: programModules(),
    webgl2: config?.graphics?.webgl2 !== false,
    leaveOut,
  });
}

/**
 * Assemble a publish, doing the expensive part in the project worker.
 * Script extraction stays here because wrapping each script needs the engine's buildFactoryBody;
 * obfuscation, geometry dedupe, packing and zipping run off-thread. `data` is cloned into the worker,
 * so the packer's mutations never reach the caller's object.
 */
async function assemble(data: any, zip: boolean, extras: PublishExtras = {}) {
  // Whether some texture will be encoded for the GPU, which ships the transcoder part. Decided before encoding (the
  // worker's), so a texture that then fails to encode leaves the part shipped and unused, never the other way.
  const context = ktx2ContextOf(data);
  const ktx2 = (Array.isArray(data?.textureBytes) ? data.textureBytes : [])
    .some((t: TextureBytes) => !!t?.bytes?.length && !!planKtx2(t, context));
  const { build, ...loaded } = await loadPlayerTemplates(data?.config, { ktx2 });
  // The page as this application's: its title, its icon when it ships one, and its splash (the start-up screen it shows
  // before anything has loaded, src/core/screens/cleoPage.ts), with the images that splash shows.
  const icons = extras.icons ?? undefined;
  const splash: SplashFiles = extras.splash ?? { page: { name: extras.title?.trim() || 'Cleo App', version: '' }, images: await cleoLogoFiles() };
  const indexHtml = fillAppPage(withAppHead(loaded.indexHtml, { title: extras.title, icon: !!icons }), splash.page);
  // An application that plays videos ships the media worker a web build plays them through (mediaWorker.ts).
  const files = Array.isArray(data?.videos) && data.videos.length ? { ...loaded.files, [MEDIA_WORKER_FILE]: MEDIA_WORKER_SOURCE } : loaded.files;
  const templates = { ...loaded, files, indexHtml };
  // Into the pack's manifest (pack.ts): the player's shaders read it.
  data.shaderLibrary = await loadShaderLibrary(build, data?.config);
  const { scripts, paths, modules } = extractScripts(data); // strips node scripts and modules out of `data`
  const scriptsSource = buildScriptsSource(scripts, paths, modules);

  const output = await runPublishJob({
    data, scriptsSource, templates, zip, images: splash.images,
    ...(icons ? { icons } : {}),
    ...(extras.credits ? { credits: extras.credits } : {}),
  }, extras.onProgress);
  for (const warning of output.warnings) Logger.warn(warning, 'Publish');
  for (const note of output.notes ?? []) Logger.info(note, 'Publish');
  return output;
}

/** Build the published file set (used by the desktop bridge, which writes them itself). */
export async function assemblePublishFiles(data: any, extras: PublishExtras = {}): Promise<PublishFiles> {
  const { files } = await assemble(data, false, extras);
  if (!files) throw new Error('Publish produced no files');
  return files;
}

// Web publish. Desktop -> native folder write. Browser -> .zip download.
export async function publishWeb(data: any, name?: string, extras: PublishExtras = {}): Promise<string> {
  const bridge = getDesktopBridge();
  extras = { title: name, ...extras };

  if (bridge) {
    const files = await stagePacks(bridge, await assemblePublishFiles(data, extras));
    const res = await bridge.publishWeb(files, { name });
    if (res.canceled) return 'Publish canceled';
    if (!res.ok) throw new Error(res.error || 'Publish failed');
    return `Published web build to ${res.path}`;
  }

  // Browser fallback: the worker also zips, so the main thread only wraps the bytes and downloads.
  const { zip } = await assemble(data, true, extras);
  if (!zip) throw new Error('Publish produced no archive');

  const blob = new Blob([zip], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const file = (name ?? '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'cleo-app';
  a.download = `${file}.zip`;
  a.click();
  URL.revokeObjectURL(url);
  return `Downloaded ${file}.zip (unzip and serve over HTTP)`;
}

// Desktop publish (Electron only). Scaffolds a runnable Electron application, optionally packaged into
// a native installer via electron-builder.
export async function publishDesktop(
  data: any,
  options: DesktopPublishOptions,
  extras: Pick<PublishExtras, 'icons' | 'splash' | 'onProgress' | 'credits'> = {},
): Promise<string> {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('Desktop publishing is only available in the Cleo desktop app.');
  const files = await stagePacks(bridge, await assemblePublishFiles(data, { title: options.window?.title?.trim() || options.name, ...extras }));
  // The window settings travel to the desktop shell, which writes them next to the application's main.js
  // (window size, fullscreen, title) and names the installer after the title; the app id and version go into
  // its package and its installer.
  const res = await bridge.publishDesktop(files, {
    installer: options.installer, name: options.name, window: options.window, savesFolder: options.savesFolder,
    appId: options.appId, version: options.version,
  });
  if (res.canceled) return 'Publish canceled';
  if (!res.ok) throw new Error(res.error || 'Publish failed');
  return `Published desktop build to ${res.path}`;
}
