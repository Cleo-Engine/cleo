// What a packed Cleo application (data.bin) puts into the engine before a scene runs, with no renderer, audio or DOM in
// it: the templates scripts can instantiate, the script modules, and each scene built as a Scene ready to start.
//
// Shared by the browser player (boot.tsx, which adds textures, sounds, the renderer and the page around it) and
// the NetSync dedicated host (applications/host), which runs the same application headless. One implementation, so the
// host simulates exactly the scene the players see.

import { Scene, Logger, GiBakeRegistry, registerTemplates, addScriptModuleSources, parseRuntimeScene, parseRuntimeSceneSliced, registerAssetTable, SharedGeometry, parseGeometry, nextFrame, setPayloadResolver, setElementModelAssetResolver } from 'cleo';
import type { PackManifest } from '../features/publish/pack';
import type { DataBinSource } from './dataBinSource';
import { inflateSceneGeometry, inflateTerrainData, inflateTilemapData, readChunkSet, collectSceneRefs, keySharedModels, readSceneJson, readRecord, sceneDeps, bootDeps, loadAnimationAssets, releaseAnimationAssets, type DataHeader, type SceneRefs } from './unpack';
import { Residency } from './assetResidency';
import { attachSharedAnimations, attachSharedAnimationSteps, attachTemplateAnimations } from './animations';
import { decodeChunk } from './chunkDecode';

/** Where an application's bytes are, and which geometry chunks have already been handed to the engine (see readChunkSet). */
export interface AppContentSource {
  /** Where the chunks are read from: the header's own source (DataHeader.source). */
  source: DataBinSource;
  header: DataHeader;
  /** Shared across reads, so a buffer-backed source copies a geometry the engine already holds a view of. */
  claimed: Set<string>;
  /** Whose animation clips are loaded (a version 3 pack reads each asset's when a scene needs it): made on first use. */
  animations?: Residency;
}

/** The animation clips loaded for each owner (the boot set, each scene built), and read when one first needs them. */
function animationsOf(at: AppContentSource): Residency {
  at.animations ??= new Residency({
    load: id => loadAnimationAssets(at.header, [id]),
    release: id => releaseAnimationAssets(at.header, [id]),
  });
  return at.animations;
}

/**
 * Let `owner` (what {@link buildAppScene} returned) go of the clips its scene needed: those no other scene alive and
 * not the boot set needs are let go of, and read again by the next scene that does.
 */
export function releaseSceneContent(at: AppContentSource, owner: string): void {
  at.animations?.drop(owner);
}

/** Hand the clips `from` holds to `to` (a scene built ahead of time, entered under another owner). */
export function transferSceneContent(at: AppContentSource, from: string, to: string): void {
  at.animations?.transfer(from, to);
}

/**
 * Templates once, globally: the registry backs scene.instantiate and must survive a App.loadScene switch.
 * Geometry is inflated eagerly — a script may instantiate one at any moment — and the application's shared clips are
 * baked into each subtree BEFORE it is registered: the registry entry is the master `Scene.instantiate`
 * deep-copies, and nothing revisits it after a spawn. Also registers the script module sources a pack that kept
 * its scripts (Play in window) carries.
 *
 * Returns the ids of the GI bakes the templates use, which stay registered for the whole session.
 */
export async function installAppContent(at: AppContentSource): Promise<Set<string>> {
  const data = at.header.manifest as PackManifest & Record<string, any>;
  const templateRefs: SceneRefs = { chunks: [], giBakeIds: [] };
  for (const t of (data.templates ?? [])) {
    const refs = collectSceneRefs(t.node, data, { data: false });
    templateRefs.chunks.push(...refs.chunks);
    templateRefs.giBakeIds.push(...refs.giBakeIds);
  }
  // The templates' clips (and any the boot set needs) before they are baked into the templates below.
  const [templateChunks] = await Promise.all([
    readChunkSet(at.source, at.header, templateRefs, at.claimed),
    animationsOf(at).hold('boot', bootDeps(at.header).animations ?? []),
  ]);
  for (const t of (data.templates ?? [])) inflateSceneGeometry(t.node, templateChunks);
  const permanentBakes = new Set<string>();
  for (const b of templateChunks.giBakes) { GiBakeRegistry.set(b.id, b.bytes); permanentBakes.add(b.id); }
  attachTemplateAnimations(data.templates, data);
  registerTemplates(data.templates);
  // The materials and tilesets script fields name (`skin: Material`), each once: parsed when a field asks.
  registerAssetTable(data.assets);
  // A pack whose scripts were NOT extracted (Play in window) keeps each node's `script` source, which the
  // engine compiles at parse, and carries the module SOURCES here, which it compiles on first import.
  addScriptModuleSources(data.modules);
  installScanSources(at, data);
  installElementModelAssets(at, data);
  return permanentBakes;
}

/**
 * Let a Data Binding show the application's Element Model assets by id or name (pack.ts `elementModels`): each read
 * when one first names it, its record and its geometry, which no scene loads.
 */
export function installElementModelAssets(at: AppContentSource, data: PackManifest): void {
  const list = data.elementModels ?? [];
  if (!list.length) { setElementModelAssetResolver(null); return; }
  setElementModelAssetResolver(async (key, signal) => {
    const entry = list.find(e => e.id === key) ?? list.find(e => e.name === key);
    if (!entry) return null;
    // A fresh copy for this read: inflating writes the geometry into it.
    const node = entry.node !== undefined ? structuredClone(entry.node) : entry.body ? await readRecord(at.header, entry.body) : null;
    if (!node || signal?.aborted) return null;
    const chunks = await readChunkSet(at.source, at.header, collectSceneRefs(node, data, { data: false }), at.claimed);
    if (signal?.aborted) return null;
    inflateSceneGeometry(node, chunks);
    return node.elementModel ?? null;
  });
}

/**
 * Let the application's Point Clouds and Gaussian Splats read their scans out of data.bin while the scene runs: each
 * node asks for its asset by id, and every part it asks for after is one range read of the session's source (never
 * read before the scene, unlike its other chunks: a cloud reads only the octree nodes its view needs).
 */
export function installScanSources(at: AppContentSource, data: PackManifest): void {
  for (const kind of ['pointCloud', 'splats', 'volumeScan'] as const) {
    const scans = (data.scans ?? []).filter(s => s.kind === kind);
    setPayloadResolver(kind, async id => {
      const scan = scans.find(s => s.id === id);
      if (!scan) return null;
      return {
        header: scan.header,
        read: async (part: number) => {
          const ref = scan.parts[part];
          if (!ref) throw new Error(`The application has no part ${part} of scan ${id}`);
          return decodeChunk(await at.source.read(at.header.blobStart + ref.o, ref.l), ref);
        },
      };
    });
  }
}

/** A stage of {@link buildAppScene}, for a loading screen: resolve when it may go on. */
export type SceneBuildStage = (fraction: number, name: string) => Promise<void>;

/**
 * Build scene `id` as a Scene, parsed but not started: its JSON copied fresh (the manifest's stays refs only, and a
 * version 3 pack's is read from its record), the clips its characters play loaded for `options.owner`,
 * its geometry, terrain and tilemap chunks read and inflated, its GI captures registered, parsed through the save
 * session (a scene the player comes back to has its Saved nodes put back), and the shared clips retargeted onto
 * its characters. Returns null when the application has no such scene, or when `signal` aborted before it was parsed.
 *
 * Its static models take their geometry by key (SharedGeometry): one another live scene has (the one being played,
 * one built ahead of time) is neither read nor decoded again, and the models drawing it share one mesh.
 */
export async function buildAppScene(
  at: AppContentSource, id: string, stage?: SceneBuildStage,
  /** A last edit to the inflated scene JSON before it is parsed (a NetSync peer making the host's bodies followers). */
  prepare?: (sceneJson: any) => void,
  options: {
    signal?: AbortSignal;
    /**
     * Build it a few milliseconds a frame (Scene.parseSliced), for a scene built while another plays
     * (App.preloadScene): `budgetMs` a slice, 4 by default.
     */
    sliced?: boolean | { budgetMs?: number };
    /**
     * Who holds the clips the scene needs (`scene:<id>` by default): {@link releaseSceneContent} lets them go when the
     * scene is left.
     */
    owner?: string;
  } = {},
): Promise<{ scene: Scene; giBakeIds: string[]; owner: string } | null> {
  const data = at.header.manifest as PackManifest & Record<string, any>;
  const entry = data.scenes?.[id];
  if (!entry) return null;
  const { signal } = options;
  const owner = options.owner ?? `scene:${id}`;
  await stage?.(0.1, 'Loading scene data');
  // Its clips while its JSON and chunks are read: they are attached after it is parsed.
  const clips = animationsOf(at).hold(owner, sceneDeps(at.header, id).animations ?? []);
  const json = await readSceneJson(at.header, id);
  if (json === undefined) { releaseSceneContent(at, owner); return null; }
  // Held for the whole build: a geometry found resident now stays so even if its other users go meanwhile.
  const shared = SharedGeometry.hold(keySharedModels(json));
  try {
    const refs = collectSceneRefs(json, data, { resident: key => shared.resident(key) });
    const [chunks] = await Promise.all([readChunkSet(at.source, at.header, refs, at.claimed), clips]);
    if (signal?.aborted) { releaseSceneContent(at, owner); return null; }
    await stage?.(0.3, 'Unpacking models');
    inflateSceneGeometry(json, chunks, {
      resident: key => shared.resident(key),
      provide: (key, arrays) => shared.provide(key, () => parseGeometry(arrays)),
    });
    await stage?.(0.45, 'Unpacking terrain');
    await inflateTerrainData(json, chunks);
    await inflateTilemapData(json, chunks);
    await stage?.(0.6, 'Building the scene');
    if (signal?.aborted) { releaseSceneContent(at, owner); return null; }
    // This scene's GI captures, before its volumes parse: a volume loads its capture instead of capturing again.
    for (const b of chunks.giBakes) GiBakeRegistry.set(b.id, b.bytes);
    prepare?.(json);
    const scene = new Scene();
    // Through the save session: a scene the player comes back to (or a loaded save's) has its Saved nodes
    // and @save fields put back as it is built. Textures are already registered.
    if (options.sliced) {
      const budgetMs = typeof options.sliced === 'object' ? options.sliced.budgetMs : undefined;
      if (!await parseRuntimeSceneSliced(scene, { scene: json, textures: [] }, id, true, { signal, budgetMs })) {
        scene.dispose();
        releaseSceneContent(at, owner);
        return null;
      }
      // Shared clips are not in the serialized scene by design; retarget after parse, before start. A model a frame.
      for (const _ of attachSharedAnimationSteps(scene, data)) {
        await nextFrame();
        if (signal?.aborted) { scene.dispose(); releaseSceneContent(at, owner); return null; }
      }
    } else {
      parseRuntimeScene(scene, { scene: json, textures: [] }, id, true);
      // Shared clips are not in the serialized scene by design; retarget after parse, before start.
      attachSharedAnimations(scene, data);
    }
    Logger.info(`scene "${entry.name}" nodes=${[...scene.nodes].length}`, 'Player');
    return { scene, giBakeIds: chunks.giBakes.map(b => b.id), owner };
  } finally {
    // Parsed: every model that wanted a geometry holds it now. What none took goes.
    shared.release();
  }
}
