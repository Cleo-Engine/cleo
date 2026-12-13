import { Loader, Material, TextureManager } from 'cleo';
import { getCreatorAsset, getCreatorFiles, moveCreatorAsset, type CreatorAssetMeta } from '@cleo/app-kit/creatorLibrary';
import type { RiggedParse } from '../core/riggedImport';
import { createCreatorAsset } from '../core/useCreatorAsset';
import {
  materialAssetFiles, materialFromAsset, materialToAsset, readMaterialAsset, type MaterialAssetDoc, type TextureBytesOf,
} from '../core/materialAsset';

// A character's materials as Material assets (core/materialAsset.ts): made from the file's own at import, filed under
// /Materials/<character>, and put on the stage's parts in place of the file's own, so an edit to one (the Material
// tab, another window) shows on the character and travels with it to Studio.

/** The folder a character's materials go in, under /Materials. */
export const materialFolderOf = (characterName: string) => characterName.replace(/[\\/]+/g, ' ').trim() || 'Character';

/** The texture ids a material draws, per `serialize()`. */
const textureIdsOf = (serialized: Record<string, unknown>) =>
  Object.values((serialized.textures as Record<string, string | null>) ?? {}).filter((v): v is string => !!v);

/** The page's bytes of a texture, with its set-up. */
export const pageTextureBytes: TextureBytesOf = id => {
  const tm = TextureManager.Instance;
  const src = tm.getSource(id);
  if (!src) return null;
  const config = tm.getTexture(id)?.config as Record<string, unknown> | undefined;
  return { bytes: src.bytes, mime: src.mime, ...(config ? { config: { ...config } } : {}) };
};

/**
 * One Material asset per material the model's meshes use, made from the file (its maps read through the
 * engine's loader, so an .fbx's embedded and recovered maps come along). Returns material name -> asset id; names
 * repeated in the file get " (2)", " (3)"...
 */
export async function makeCharacterMaterials(characterId: string, characterName: string, parse: RiggedParse, files: File[]): Promise<Record<string, string>> {
  const used = new Set(parse.parsed.meshes.map(m => m.materialIndex));
  if (!used.size) return {};
  const tm = TextureManager.Instance;
  const before = new Set(tm.textures.keys());
  const materials = Loader.assembleGltfMaterials(parse.parsed, files, undefined, parse.recovered);
  await tm.whenLoaded();
  const out: Record<string, string> = {};
  const names = new Set<string>();
  const folder = materialFolderOf(characterName);
  try {
    for (const [i, mat] of materials.entries()) {
      if (!used.has(i) || !mat) continue;
      const source = parse.parsed.materials[i]?.name || `Material ${i + 1}`;
      let name = source;
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${source} (${n})`;
      names.add(name.toLowerCase());
      const { json, images } = materialToAsset(mat.serialize(), pageTextureBytes);
      const doc: MaterialAssetDoc = { ...json, source: { characterId, materialName: source } };
      const id = await createCreatorAsset('material', name, doc, materialAssetFiles(name, json, images));
      await moveCreatorAsset(id, folder);
      if (!(source in out)) out[source] = id;
    }
  } finally {
    // The textures were read only to be written out: the stage registers the assets' own when it shows them.
    for (const id of tm.textures.keys()) if (!before.has(id)) tm.removeTexture(id);
  }
  return out;
}

/** A new Material asset: Studio's default (PBR, roughness 0.5), no maps. Returns its id. */
export async function newMaterialAsset(name = 'Material', folder = ''): Promise<string> {
  const { json, images } = materialToAsset(Material.PBR({ roughness: 0.5 }).serialize(), () => null);
  const id = await createCreatorAsset('material', name, json, materialAssetFiles(name, json, images));
  if (folder) await moveCreatorAsset(id, folder);
  return id;
}

/** Where a Material asset's maps live in the page's TextureManager: stable, so a re-apply replaces, never piles up. */
const stageTextureId = (assetId: string, file: string) => `creator.mat.${assetId}/${file}`;

/**
 * A Material asset as a live engine material, its maps registered under stable ids (the previous registration of
 * the same file removed first). Null when the asset is gone or is not a material.
 */
export async function loadMaterialAsset(assetId: string): Promise<{ material: Material; meta: CreatorAssetMeta } | null> {
  const meta = await getCreatorAsset(assetId);
  if (!meta || meta.deleted || meta.kind !== 'material') return null;
  const json = readMaterialAsset(meta.doc);
  if (!json) return null;
  const files = await getCreatorFiles(assetId, meta.fileNames);
  const byName = new Map(files.map(f => [f.name, f]));
  const tm = TextureManager.Instance;
  const reads: Promise<void>[] = [];
  const serialized = materialFromAsset(json, (file, config) => {
    const f = byName.get(file);
    if (!f) return null;
    const id = stageTextureId(assetId, file);
    reads.push(f.blob.arrayBuffer().then(buf => {
      tm.removeTexture(id);
      tm.addTextureFromBytes(new Uint8Array(buf), f.mime || 'image/png', { wrapping: 'repeat', ...(config as object) }, id);
    }));
    return id;
  });
  await Promise.all(reads);
  return { material: Material.parse(serialized), meta };
}

/** The ids `loadMaterialAsset` gave an asset's maps (to release them). */
export function releaseMaterialTextures(assetId: string): void {
  const tm = TextureManager.Instance;
  const prefix = `creator.mat.${assetId}/`;
  for (const id of [...tm.textures.keys()]) if (id.startsWith(prefix)) tm.removeTexture(id);
}

export { textureIdsOf };
