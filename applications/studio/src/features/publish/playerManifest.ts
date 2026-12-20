// What a published application copies from the prebuilt player (public/player/): the files build.json says every
// application carries, and those of each optional part the application needs. vite.player.config.ts writes build.json
// from the bundle's chunk graph; this reads it. Pure, so tests can check a selection without a built player.
import { resolvePhysicsBackendRequest } from 'cleo';

/** One optional part of the player (a physics backend), as build.json lists it. */
export interface PlayerBuildFeature {
  /** Every file it adds to an application, the chunks it shares with other parts included. */
  files: string[];
  bytes: number;
  /** The other parts it loads. */
  deps: string[];
}

/** public/player/build.json: the PlayerManifest of vite.player.config.ts. */
export interface PlayerBuild {
  contract: number;
  builtAt: string;
  /** The page's module entry (game.js). */
  entry: string;
  /** The physics worker's module entry. */
  worker: string;
  core: string[];
  coreBytes: number;
  features: Record<string, PlayerBuildFeature>;
  /** The shader library beside the player (shaders.json), and each module's size. */
  shaders?: {
    file: string;
    bytes: number;
    modules: Record<string, { bytes: number; glslBytes: number; variants?: Record<string, { bytes: number; glslBytes: number }> }>;
  };
}

/**
 * The parts an application needs, from its published config: the physics backend it was made with, and the engine's
 * optional features it was built with (`config.features`) that have code of their own in this player. A feature
 * with none (screen-space reflections, WebGL 2 fallback: shaders and data only) has no part.
 */
export function playerFeaturesFor(config: any, build?: Pick<PlayerBuild, 'features'>, game: { ktx2?: boolean } = {}): string[] {
  const out: string[] = [];
  // The backend the player will run: a config naming none (or one this build lacks) runs on the default, Jolt,
  // so it needs Jolt's part as much as one that names it.
  const backend = resolvePhysicsBackendRequest(config?.physics?.backend).kind;
  if (backend === 'rapier') out.push('physics-rapier');
  if (backend === 'jolt') out.push('physics-jolt');
  if (build && Array.isArray(config?.features)) {
    for (const id of config.features) if (typeof id === 'string' && build.features[id]) out.push(id);
    // The UI layer (React) draws the UI feature's nodes: a part of the player's own (src/player/uiHost.tsx).
    if (config.features.includes('gameUi') && build.features['ui-host']) out.push('ui-host');
    // The IFC reader an Element Model bound to an IFC file reads with (src/player/remote/remoteIfc.ts).
    if (config.features.includes('elements') && build.features['ifc-reader']) out.push('ifc-reader');
  }
  // The page bridge (src/player/embed/bridge.ts), for an application published with Options ▸ Project ▸ Publishing ▸
  // Embedding on.
  if (build && config?.embed?.enabled === true && build.features['embed']) out.push('embed');
  // The KTX2 transcoder (src/player/ktx2Transcoder.ts), for an application with textures encoded for the GPU.
  if (build && game.ktx2 && build.features['ktx2-transcoder']) out.push('ktx2-transcoder');
  return out;
}

/** Each named part and every part it loads, in a stable order. Throws on a part the build does not have. */
export function playerFeatureClosure(build: PlayerBuild, features: readonly string[]): string[] {
  const out = new Set<string>();
  const visit = (id: string) => {
    if (out.has(id)) return;
    if (!build.features[id]) throw new Error(`The player has no "${id}" part. Rebuild it with "npm run build:player".`);
    out.add(id);
    for (const dep of build.features[id].deps) visit(dep);
  };
  features.forEach(visit);
  return [...out].sort();
}

/** Every player file an application with these parts ships: the core, then each part's files, without repeats. */
export function playerFilesFor(build: PlayerBuild, features: readonly string[]): string[] {
  const files = new Set(build.core);
  for (const id of playerFeatureClosure(build, features)) for (const f of build.features[id].files) files.add(f);
  return [...files];
}

/** A shipped player path is a plain relative path inside the application's folder: the desktop shell writes it there. */
export function isSafePlayerPath(file: string): boolean {
  return /^(?:[\w-]+\/)*[\w-][\w.-]*\.js$/.test(file) && !file.split('/').some(part => part.startsWith('.'));
}

/** Parts the page never loads itself: a worker imports them on demand (src/player/remote/remoteIfc.ts). */
const ON_DEMAND_PARTS: readonly string[] = ['ifc-reader']

/**
 * index.html with a <link rel="modulepreload"> for every module the page will load besides its entry, where
 * the page leaves room for them (<!--CLEO_PRELOADS-->). Without them the browser finds each chunk only once
 * the one importing it has arrived and parsed: a waterfall of round trips before the first frame. The
 * worker's entry is left out; the worker fetches it itself.
 */
export function withModulePreloads(indexHtml: string, build: PlayerBuild, files: readonly string[]): string {
  // A part a worker loads only when it needs it (the IFC reader, megabytes of WebAssembly) is shipped, not preloaded,
  // past the files it shares with a part the page loads.
  const onDemand = new Set(ON_DEMAND_PARTS.flatMap(id => build.features[id]?.files ?? []))
  for (const [id, part] of Object.entries(build.features)) if (!ON_DEMAND_PARTS.includes(id)) for (const f of part.files) onDemand.delete(f)
  const links = files
    .filter(f => f.endsWith('.js') && f !== build.entry && f !== build.worker && !onDemand.has(f))
    .map(f => `<link rel="modulepreload" href="${f}">`)
    .join('\n    ');
  return indexHtml.replace('<!--CLEO_PRELOADS-->', links);
}
