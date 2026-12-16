// Cleo materials written as glTF's metallic-roughness materials, their images embedded once each: what the model and
// the scene writers share (modelGlb.ts, sceneGlb.ts).
//
// Base colour, opacity, metal and roughness, the base colour map, a metal/roughness map when one image holds both,
// normal, occlusion and emissive maps, double-sided, a cutout's MASK and a transparent material's BLEND. What a .glb
// cannot say (two separate metal and roughness maps, a cel or custom material) is left out.

import type { GlbBuilder } from './glbBuilder';

/** A texture's bytes, by the id the materials name it with. */
export interface GlbTexture {
  id: string;
  bytes: Uint8Array;
  mime: string;
}

type Json = Record<string, any>;

/** The image types a glTF reader takes: PNG and JPEG by the core, WebP through EXT_texture_webp. */
const WEBP = 'image/webp';

export interface GlbMaterials {
  /** The index of material `m` written under `name` (once per name and content), and whether this call wrote it. */
  materialFor(m: Json, name: string): { index: number; isNew: boolean };
  /** The index of the texture drawing image `id`, written once; undefined when its bytes are not known. */
  textureIndex(id: unknown): number | undefined;
}

export function createGlbMaterials(g: GlbBuilder, textures: readonly GlbTexture[]): GlbMaterials {
  const byTexture = new Map(textures.map(t => [t.id, t]));
  const imageOf = new Map<string, number>();
  const materialIndex = new Map<string, number>();

  const textureIndex = (id: unknown): number | undefined => {
    if (typeof id !== 'string' || !id) return undefined;
    const src = byTexture.get(id);
    if (!src) return undefined;
    let tex = imageOf.get(id);
    if (tex === undefined) {
      const image = g.image(src.bytes, src.mime, id.split(/[\\/]/).pop());
      if (src.mime === WEBP) {
        (g.json.textures ??= []).push({ extensions: { EXT_texture_webp: { source: image } } });
        const used = (g.json.extensionsUsed ??= []) as string[];
        if (!used.includes('EXT_texture_webp')) used.push('EXT_texture_webp');
      } else {
        (g.json.textures ??= []).push({ source: image });
      }
      tex = g.json.textures.length - 1;
      imageOf.set(id, tex);
    }
    return tex;
  };

  const materialFor = (m: Json, name: string): { index: number; isNew: boolean } => {
    const key = `${name}\u0001${JSON.stringify(m)}`;
    const have = materialIndex.get(key);
    if (have !== undefined) return { index: have, isNew: false };
    const t = (m.textures ?? {}) as Json;
    const color = (m.baseColor ?? m.color ?? m.diffuse ?? [1, 1, 1]) as number[];
    const pbr: Json = {
      baseColorFactor: [color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, typeof m.opacity === 'number' ? m.opacity : 1],
      metallicFactor: typeof m.metallic === 'number' ? m.metallic : 0,
      roughnessFactor: typeof m.roughness === 'number' ? m.roughness : 1,
    };
    const base = textureIndex(t.baseColorTexture ?? t.texture ?? t.diffuseMap);
    if (base !== undefined) pbr.baseColorTexture = { index: base };
    // One map holding both (an ORM or a glTF metal/roughness map): as the file had it. Two maps: left out.
    if (t.metallicMap && t.metallicMap === t.roughnessMap) { const mr = textureIndex(t.metallicMap); if (mr !== undefined) pbr.metallicRoughnessTexture = { index: mr }; }
    const out: Json = { name, pbrMetallicRoughness: pbr };
    const normal = textureIndex(t.normalMap);
    if (normal !== undefined) out.normalTexture = { index: normal };
    const ao = textureIndex(t.occlusionMap);
    if (ao !== undefined) out.occlusionTexture = { index: ao };
    const emissive = textureIndex(t.emissiveMap);
    if (emissive !== undefined) out.emissiveTexture = { index: emissive };
    if (Array.isArray(m.emissiveFactor) && m.emissiveFactor.some((v: number) => v > 0)) out.emissiveFactor = m.emissiveFactor.slice(0, 3);
    const cfg = (m.config ?? {}) as Json;
    if (cfg.side === 'double' || cfg.side === 'both') out.doubleSided = true;
    if (typeof m.alphaCutoff === 'number') { out.alphaMode = 'MASK'; out.alphaCutoff = m.alphaCutoff; }
    else if (cfg.transparent) out.alphaMode = 'BLEND';
    (g.json.materials ??= []).push(out);
    const index = g.json.materials.length - 1;
    materialIndex.set(key, index);
    return { index, isNew: true };
  };

  return { materialFor, textureIndex };
}
