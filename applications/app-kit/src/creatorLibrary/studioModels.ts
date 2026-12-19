// A Studio project's models, read from Studio's own storage for the Creator (Motion ▸ + Add ▸ From a Studio
// project…): a model downloaded or imported in Studio becomes a Character without importing its files again.
//
// Studio keeps each project's data in its IndexedDB database `cleo`, every key under `p:<project>:`
// (studio utils/storageKeys.ts, projectScope.ts); a desktop folder project is cached there as Studio last opened it.
// What this reads, and nothing else:
//   kv        p:<project>:cleo_model:<id>   one ModelAsset: nodeJson (the model's node subtree: parts, geometry,
//                                            skin, morphs, materials embedded, `__materialId` links), textureIds,
//                                            rigId, provenance, thumbnail
//             p:<project>:cleo_textures     TextureAsset[]: a texture id -> the image holding its bytes
//             p:<project>:cleo_materials    MaterialAsset[]: the library materials parts link
//             p:<project>:cleo_rigs         RigAsset[]
//             p:<project>:cleo_animation:<id>  one AnimationAsset: the clips on the model's own skeleton (a project
//                                            Studio has not opened since keeps them as one cleo_animations array)
//   textures  p:<project>:<imageId>         { blob, mime, config }: an image's bytes
//
// It runs where that database is: the Creator's own page when it shares Studio's origin (the desktop app, the dev
// server), else Studio's storage frame (frame.ts), which serves it through the library backend's `studioModels`
// and `studioModel`. Read only: nothing here writes Studio's data.

import { idbGet, idbKeysByPrefix, idbStoreGet, TEXTURE_STORE } from '../utils/idb';

/** A model of a Studio project, as the picker lists it. */
export interface StudioModelSummary {
  id: string;
  name: string;
  /** A skinned part: posable at once. Otherwise it is rigged in the Creator. */
  rigged: boolean;
  /** Face shapes (morph targets) over every part. */
  morphs: number;
  parts: number;
  /** Clips Studio holds on its own skeleton. */
  clips: number;
  /** Where it came from (an asset source's name and the asset's), when an asset source brought it. */
  source?: string;
  thumbnail?: string;
  /** Changes whenever the model does (its parts, materials, skeleton): what a linked Character compares. */
  stamp: string;
}

export interface StudioTexture {
  id: string;
  /** Its name in Studio's explorer, when it has one. */
  name?: string;
  blob: Blob;
  mime: string;
  config?: Record<string, unknown>;
}

export interface StudioMaterial {
  id: string;
  name: string;
  /** `Material.serialize()`, texture slots holding texture ids (see `textures`). */
  material: Record<string, unknown>;
}

/** A clip as Studio stores it: glTF-like samplers and channels on the skeleton's node indices. */
export interface StudioClip {
  name: string;
  samplers: { input: number[]; output: number[]; interpolation: string }[];
  channels: { samplerIndex: number; targetNodeIndex: number; targetPath: string }[];
}

export interface StudioModelRecord {
  summary: StudioModelSummary;
  nodeJson: unknown;
  /** The bytes of every texture its parts and materials draw. */
  textures: StudioTexture[];
  /** The library materials its parts link, by id. */
  materials: StudioMaterial[];
  clips: StudioClip[];
}

/** Studio's storage keys this reads (one place; studio tests check them against Studio's own key functions). */
export const studioKeys = {
  project: (pid: string) => `p:${pid}:`,
  modelPrefix: (pid: string) => `p:${pid}:cleo_model:`,
  model: (pid: string, id: string) => `p:${pid}:cleo_model:${id}`,
  animationPrefix: (pid: string) => `p:${pid}:cleo_animation:`,
  library: (pid: string, name: 'textures' | 'materials' | 'rigs' | 'animations') => `p:${pid}:cleo_${name}`,
  image: (pid: string, imageId: string) => `p:${pid}:${imageId}`,
};

type Json = Record<string, any>;

/** Every part (a node with a model) of a model's subtree, depth first, with its parents' path. */
export function studioModelParts(nodeJson: unknown): Json[] {
  const out: Json[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const node = n as Json;
    if (node.model && typeof node.model === 'object' && node.model.geometry) out.push(node);
    for (const c of Array.isArray(node.children) ? node.children : []) walk(c);
  };
  walk(nodeJson);
  return out;
}

/** The materials a part's model carries (one per submesh). */
export function partMaterials(part: Json): Json[] {
  const m = part.model ?? {};
  const list = Array.isArray(m.materials) && m.materials.length ? m.materials : m.material ? [m.material] : [];
  return list.filter((x: unknown) => x && typeof x === 'object');
}

/** The library material ids a part links (`__materialId`, or `__materialIds` for one per submesh). */
export function partMaterialIds(part: Json): (string | null)[] {
  const vars = part.variables;
  const read = (name: string): unknown => {
    if (!vars) return undefined;
    if (Array.isArray(vars)) { const v = vars.find((x: Json) => x?.name === name); return v?.value ?? v?.defaultValue; }
    const v = vars[name];
    return v && typeof v === 'object' && 'value' in v ? v.value : v;
  };
  const many = read('__materialIds');
  if (typeof many === 'string') {
    try { const ids = JSON.parse(many); if (Array.isArray(ids)) return ids.map(x => (typeof x === 'string' && x ? x : null)); } catch { /* not a list */ }
  }
  const one = read('__materialId');
  return [typeof one === 'string' && one ? one : null];
}

/** The texture ids a material draws. */
function materialTextureIds(material: Json): string[] {
  const t = material.textures;
  return t && typeof t === 'object' ? Object.values(t).filter((v): v is string => typeof v === 'string' && !!v) : [];
}

/** FNV-1a over a string, as hex. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const lengthOf = (a: unknown) => (a && typeof (a as ArrayLike<number>).length === 'number' ? (a as ArrayLike<number>).length : 0);
const sample = (a: unknown) => {
  const n = lengthOf(a);
  if (!n) return '';
  const arr = a as ArrayLike<number>;
  const at = [0, 1, 2, Math.floor(n / 2), n - 3, n - 2, n - 1].filter(i => i >= 0 && i < n);
  return at.map(i => Number(arr[i]).toFixed(5)).join(',');
};

/**
 * A model's stamp: what a Character made from it compares to see that it changed in Studio. Its parts' shapes
 * (sizes and a sample of positions), morph names, skeleton, placement and materials; cheap on megabytes of mesh.
 */
export function studioModelStamp(asset: Json): string {
  const parts = studioModelParts(asset.nodeJson).map(p => {
    const m = p.model;
    return [p.name, p.position, p.rotation, p.scale, lengthOf(m.geometry?.positions), sample(m.geometry?.positions), lengthOf(m.geometry?.indices),
            m.morphs?.names ?? [], lengthOf(m.skin?.joints), partMaterials(p), partMaterialIds(p)];
  });
  return hash(JSON.stringify([asset.name, asset.rigId ?? null, asset.textureIds ?? [], parts]));
}

/** The summary of a stored model (its clips counted by the caller, who has the libraries). */
export function summariseStudioModel(asset: Json, clips = 0): StudioModelSummary {
  const parts = studioModelParts(asset.nodeJson);
  const p = asset.provenance as { sourceName?: string; name?: string } | undefined;
  return {
    id: String(asset.id), name: String(asset.name ?? asset.id),
    rigged: parts.some(x => !!x.model.skin && !x.model.skin.morphOnly && lengthOf(x.model.jointIndices) > 0),
    morphs: parts.reduce((n, x) => n + (Array.isArray(x.model.morphs?.names) ? x.model.morphs.names.length : 0), 0),
    parts: parts.length, clips,
    ...(p?.sourceName ? { source: p.name ? `${p.sourceName}: ${p.name}` : p.sourceName } : {}),
    ...(typeof asset.thumbnail === 'string' && asset.thumbnail ? { thumbnail: asset.thumbnail } : {}),
    stamp: studioModelStamp(asset),
  };
}

/** The clips of the animations made on the model's own skeleton (same rig), by animation. */
export function clipsOnRig(rigId: string | undefined, animations: readonly Json[]): StudioClip[] {
  if (!rigId) return [];
  const out: StudioClip[] = [];
  for (const a of animations) {
    if (a?.rigId !== rigId || !Array.isArray(a.clips)) continue;
    for (const c of a.clips) if (c && Array.isArray(c.samplers) && Array.isArray(c.channels)) out.push({ name: String(c.name ?? a.name), samplers: c.samplers, channels: c.channels });
  }
  return out;
}

/**
 * A project's animation assets: one record per key, as Studio stores them, or the single array of a project Studio has
 * not opened since it began doing so.
 */
async function readStudioAnimations(projectId: string): Promise<Json[]> {
  const keys = await idbKeysByPrefix(studioKeys.animationPrefix(projectId));
  if (!keys.length) return (await idbGet<Json[]>(studioKeys.library(projectId, 'animations'))) ?? [];
  const out: Json[] = [];
  for (const key of keys) { const a = await idbGet<Json>(key); if (a) out.push(a); }
  return out.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Every model of a Studio project, or those of `ids`. Empty when it has none (or is not in this origin's storage). */
export async function listStudioModels(projectId: string, ids?: readonly string[]): Promise<StudioModelSummary[]> {
  const keys = ids ? ids.map(id => studioKeys.model(projectId, id)) : await idbKeysByPrefix(studioKeys.modelPrefix(projectId));
  if (!keys.length) return [];
  const animations = await readStudioAnimations(projectId);
  const out: StudioModelSummary[] = [];
  for (const key of keys) {
    const asset = await idbGet<Json>(key);
    if (!asset?.nodeJson || asset.lodSource) continue;
    out.push(summariseStudioModel(asset, clipsOnRig(asset.rigId, animations).length));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** One model with what it needs to become a Character: its subtree, textures' bytes, linked materials and clips. */
export async function readStudioModel(projectId: string, modelId: string): Promise<StudioModelRecord | null> {
  const asset = await idbGet<Json>(studioKeys.model(projectId, modelId));
  if (!asset?.nodeJson) return null;
  const parts = studioModelParts(asset.nodeJson);
  const library = (await idbGet<Json[]>(studioKeys.library(projectId, 'materials'))) ?? [];
  const linked = new Set(parts.flatMap(p => partMaterialIds(p)).filter((x): x is string => !!x));
  const materials: StudioMaterial[] = library.filter(m => linked.has(m?.id) && m.material)
    .map(m => ({ id: String(m.id), name: String(m.name ?? m.id), material: m.material }));
  // Every texture a part or a linked material draws.
  const ids = new Set<string>([...(asset.textureIds ?? []), ...parts.flatMap(p => partMaterials(p).flatMap(materialTextureIds)),
                               ...materials.flatMap(m => materialTextureIds(m.material))]);
  const textureAssets = (await idbGet<Json[]>(studioKeys.library(projectId, 'textures'))) ?? [];
  const byId = new Map(textureAssets.map(t => [t?.id, t]));
  const textures: StudioTexture[] = [];
  for (const id of ids) {
    const src = byId.get(id)?.source;
    const imageId = src?.kind === 'image' ? src.imageId : src?.kind === 'pack' ? src.bakedImageId ?? id : id;
    const stored = await idbStoreGet<Json>(TEXTURE_STORE, studioKeys.image(projectId, imageId))
      ?? (imageId !== id ? await idbStoreGet<Json>(TEXTURE_STORE, studioKeys.image(projectId, id)) : undefined);
    const name = byId.get(id)?.name;
    if (stored?.blob instanceof Blob) textures.push({ id, ...(typeof name === 'string' && name ? { name } : {}), blob: stored.blob,
                                                      mime: String(stored.mime || stored.blob.type || 'image/png'), ...(stored.config ? { config: stored.config } : {}) });
  }
  const animations = await readStudioAnimations(projectId);
  const clips = clipsOnRig(asset.rigId, animations);
  return { summary: summariseStudioModel(asset, clips.length), nodeJson: asset.nodeJson, textures, materials, clips };
}
