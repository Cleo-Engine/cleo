import type { ExportFile } from './generator';
import { sidecar } from './generator';

// A Material asset of the Creator library (kind 'material', /Materials): one material as the engine writes it
// (`Material.serialize()`), its maps carried beside it as image files rather than by texture id -- texture ids are
// only names inside one page's TextureManager, and the Creator's change on every reload -- so the asset reopens the
// same anywhere, and Studio rebuilds it with ids of its own (creatorSync `upsertMaterial`).
//
//   files: <stem>.material.json  { version, material (texture slots empty), textures: { slot: { file, config } } }
//          <image files>         the maps' original bytes, named after the image the material drew
//          <stem>.json           the sidecar (core/generator.ts), output: { material, textures }
//
// The document is the same JSON (what reopening it in the Creator reads), plus where it came from. Pure: the caller
// reads the bytes out of, and puts them back into, the TextureManager (`materialFiles`, `materialFromFiles` take
// those as functions), so this is tested without a GPU.

export const MATERIAL_ASSET_VERSION = 1;

/** One map of the material: the image file it draws, and how the texture was set up (colour space, wrapping...). */
export interface MaterialMapRef {
  file: string;
  config?: Record<string, unknown>;
}

export interface MaterialAssetJson {
  version: number;
  /** `Material.serialize()`, every texture slot emptied (the maps are in `textures`). */
  material: Record<string, unknown>;
  /** Slot (as `serialize` names it) -> its map. */
  textures: Record<string, MaterialMapRef>;
}

/** What a Material asset's document holds: the material, and the character material it was made from, if any. */
export interface MaterialAssetDoc extends MaterialAssetJson {
  source?: { characterId?: string; materialName?: string };
}

/** The bytes of a texture of the page, or null (a built-in, a map with none kept). */
export type TextureBytesOf = (textureId: string) => { bytes: Uint8Array; mime: string; config?: Record<string, unknown> } | null;

const EXT: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/bmp': '.bmp', 'image/tga': '.tga', 'image/x-tga': '.tga', 'image/tiff': '.tif' };

/** A file name for a texture id: its last path part, made safe, with an extension for its type, unique among `taken`. */
export function mapFileName(textureId: string, mime: string, taken: Set<string>): string {
  const base = (textureId.split(/[\\/]/).pop() ?? 'map').replace(/\s*\(\d+\)$/, '').replace(/[^\w.\- ]+/g, '_').trim() || 'map';
  const ext = EXT[mime.toLowerCase()] ?? '';
  const stem = ext && base.toLowerCase().endsWith(ext) ? base.slice(0, -ext.length) : base.replace(/\.(png|jpe?g|webp|bmp|tga|tiff?)$/i, '');
  let name = `${stem}${ext || '.png'}`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext || '.png'}`;
  taken.add(name.toLowerCase());
  return name;
}

/** A file stem for the asset's name. */
export function materialStem(name: string): string {
  return name.trim().replace(/[^\w\- ]+/g, '_').replace(/\s+/g, '_') || 'material';
}

/**
 * A serialized material and its maps as the asset's JSON and image files. Two slots drawing the same texture share
 * one file; a map whose bytes are not kept is left out (its slot stays empty).
 */
export function materialToAsset(serialized: Record<string, unknown>, bytesOf: TextureBytesOf): { json: MaterialAssetJson; images: ExportFile[] } {
  const slots = { ...((serialized.textures as Record<string, string | null | undefined>) ?? {}) };
  const textures: Record<string, MaterialMapRef> = {};
  const images: ExportFile[] = [];
  const byId = new Map<string, string>();
  const taken = new Set<string>();
  for (const [slot, id] of Object.entries(slots)) {
    if (!id) continue;
    let file = byId.get(id);
    if (!file) {
      const src = bytesOf(id);
      if (!src) continue;
      file = mapFileName(id, src.mime, taken);
      byId.set(id, file);
      images.push({ name: file, mime: src.mime, bytes: src.bytes });
      textures[slot] = { file, ...(src.config ? { config: src.config } : {}) };
      continue;
    }
    const first = Object.values(textures).find(t => t.file === file);
    textures[slot] = { file, ...(first?.config ? { config: first.config } : {}) };
  }
  const emptied = Object.fromEntries(Object.keys(slots).map(k => [k, null]));
  return { json: { version: MATERIAL_ASSET_VERSION, material: { ...serialized, textures: emptied }, textures }, images };
}

/**
 * The asset's files: the JSON, its images and the sidecar Studio builds it from (`extra` joins its output: a material
 * made from a Studio project's names that project, which its sync leaves out).
 */
export function materialAssetFiles(name: string, json: MaterialAssetJson, images: ExportFile[], extra: Record<string, unknown> = {}): ExportFile[] {
  const stem = materialStem(name);
  const jsonName = `${stem}.material.json`;
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const side = sidecar('material', { name }, 0, { name, material: jsonName, textures: images.map(i => i.name), ...extra });
  return [{ name: jsonName, mime: 'application/json', bytes: enc(json) }, ...images, { ...side, name: `${stem}.json` }];
}

/**
 * The serialized material back, its maps registered by `register(file, config)` (which returns the texture id it
 * used, or null when the file is missing): what `Material.parse` takes.
 */
export function materialFromAsset(json: MaterialAssetJson, register: (file: string, config?: Record<string, unknown>) => string | null): Record<string, unknown> {
  const slots: Record<string, string | null> = { ...((json.material.textures as Record<string, string | null>) ?? {}) };
  const ids = new Map<string, string | null>();
  for (const [slot, ref] of Object.entries(json.textures ?? {})) {
    if (!ref?.file) continue;
    if (!ids.has(ref.file)) ids.set(ref.file, register(ref.file, ref.config));
    slots[slot] = ids.get(ref.file) ?? null;
  }
  return { ...json.material, textures: slots };
}

/** A parsed asset JSON, or null when the bytes are not one. */
export function readMaterialAsset(raw: unknown): MaterialAssetJson | null {
  const j = raw as Partial<MaterialAssetJson> | null;
  if (!j || typeof j !== 'object' || typeof j.material !== 'object' || !j.material) return null;
  return { version: typeof j.version === 'number' ? j.version : MATERIAL_ASSET_VERSION, material: j.material, textures: (j.textures as Record<string, MaterialMapRef>) ?? {} };
}
