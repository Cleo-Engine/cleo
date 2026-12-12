// A character rigged here, written out as a skinned .glb: what Studio imports as its model (and anyone can open
// in a 3D package or a game engine). The joints are nodes 0..n-1 parents first, the skin's root node 0, with exactly the
// local transforms and inverse bind matrices the Creator's own skin has (skinFromRig.ts), so the skin read back
// from the file is the one the character's clips and poses name: one rig in Studio for both.
//
// The geometry is the bake's (Y up, facing +Z, metres): positions, normals, uvs (their V flipped back to glTF's,
// the texture transform already in them), tangents with their handedness, a second uv set when there is one, and
// four joints and weights per vertex.
//
// The materials pass through as the file wrote them (the descriptor parse keeps each material's JSON,
// riggedImport.ts): their texture references re-pointed at the images embedded here, a texture transform taken
// out (the uvs carry it now). Maps an .fbx kept outside its glTF conversion (normal, occlusion, metal/roughness)
// fill the slots left empty. An image that cannot be found (an external file not uploaded) is left out, and its
// slot with it.

import type { AssimpTextureSlots } from 'cleo/graphics/utils/assimpLoader';
import type { GltfImageSource } from 'cleo/graphics/utils/gltfLoader';
import { GlbBuilder } from '../../core/glbContainer';
import type { RigBake } from './bake';
import type { JointStreams } from './nearestWeights';
import type { RigSkin } from './skinFromRig';

export interface SkinnedGlbMaterials {
  /** Per material slot of the parse (a part's `materialIndex`), the file's own material JSON; null: the default. */
  json: readonly (Record<string, unknown> | null)[];
  /** glTF texture index -> index into `images`. */
  textureImages: readonly (number | undefined)[];
  images: readonly GltfImageSource[];
  imageNames?: readonly (string | undefined)[];
  /** An .fbx's maps its conversion dropped, by material slot (file names). */
  recovered?: readonly (AssimpTextureSlots | undefined)[];
  /** Images embedded in an .fbx, by name. */
  embedded?: readonly { name: string; bytes: Uint8Array; mime: string }[];
}

export interface SkinnedGlbInput {
  bake: Pick<RigBake, 'parts'>;
  rigSkin: RigSkin;
  /** Each part's joint streams (4 per vertex). */
  joints: readonly JointStreams[];
  materials: SkinnedGlbMaterials;
  /** The uploaded files, for images the model names by file. */
  files: readonly File[];
}

const baseName = (s: string) => s.split(/[\\/]/).pop()!.toLowerCase();
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ktx2: 'image/ktx2', tga: 'image/x-tga' };
const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

export async function writeSkinnedGlb(input: SkinnedGlbInput): Promise<Uint8Array> {
  const { bake, rigSkin, joints, materials } = input;
  const g = new GlbBuilder();
  const skin = rigSkin.skin;
  const n = skin.joints.length;

  // --- The skeleton ---
  const children: number[][] = Array.from({ length: n }, () => []);
  skin.joints.forEach((j, i) => { if (j.parentIndex !== undefined) children[j.parentIndex].push(i); });
  g.json.nodes = skin.joints.map((j, i) => ({
    name: skin.nodeNames?.get(j.nodeIndex) ?? `Joint ${i}`,
    translation: Array.from(rigSkin.locals[i].t), rotation: Array.from(rigSkin.locals[i].r),
    ...(children[i].length ? { children: children[i] } : {}),
  }));
  const ibm = new Float32Array(n * 16);
  skin.joints.forEach((j, i) => ibm.set(j.inverseBindMatrix, i * 16));
  g.json.skins = [{ name: skin.name ?? 'Rig', joints: skin.joints.map((_, i) => i), inverseBindMatrices: g.accessor(ibm, 'MAT4'), skeleton: 0 }];

  // --- The materials and their images ---
  const materialOf = await writeMaterials(g, materials, input.files, bake.parts.map(p => p.materialIndex));

  // --- The meshes ---
  g.json.meshes = [];
  bake.parts.forEach((part, pi) => {
    const count = part.positions.length / 3;
    const attributes = writeAttributes(g, part);
    const j = joints[pi];
    attributes.JOINTS_0 = g.accessor(Uint16Array.from(j.indices), 'VEC4', { target: 34962 });
    attributes.WEIGHTS_0 = g.accessor(Float32Array.from(j.weights), 'VEC4', { target: 34962 });
    const indices = count <= 0xffff ? Uint16Array.from(part.indices) : Uint32Array.from(part.indices);
    const material = materialOf.get(part.materialIndex);
    g.json.meshes.push({ name: part.name, primitives: [{ attributes, indices: g.accessor(indices, 'SCALAR', { target: 34963 }), ...(material !== undefined ? { material } : {}) }] });
    g.json.nodes.push({ name: part.name, mesh: pi, skin: 0 });
  });
  g.json.scenes = [{ nodes: [0, ...bake.parts.map((_, i) => n + i)] }];
  g.json.scene = 0;
  return g.build();
}

/** The part of a mesh the attribute writer reads: the engine's geometry (V flipped, tangents and bitangents). */
export interface GlbGeometry {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  tangents: Float32Array;
  bitangents: Float32Array;
  lightmapUVs?: Float32Array;
}

/**
 * A primitive's vertex attributes, written: positions, normals, uvs (their V flipped back to glTF's), a second uv
 * set, and tangents with their handedness. Not the joints and weights.
 */
export function writeAttributes(g: GlbBuilder, part: GlbGeometry): Record<string, number> {
  const count = part.positions.length / 3;
  const attributes: Record<string, number> = {
    POSITION: g.accessor(part.positions, 'VEC3', { minMax: true, target: 34962 }),
    NORMAL: g.accessor(part.normals, 'VEC3', { target: 34962 }),
  };
  const flip = (uv: Float32Array) => { const out = Float32Array.from(uv); for (let i = 1; i < out.length; i += 2) out[i] = 1 - out[i]; return out; };
  if (part.uvs.length === count * 2) attributes.TEXCOORD_0 = g.accessor(flip(part.uvs), 'VEC2', { target: 34962 });
  if (part.lightmapUVs?.length === count * 2) attributes.TEXCOORD_1 = g.accessor(flip(part.lightmapUVs), 'VEC2', { target: 34962 });
  if (part.tangents.length === count * 3 && part.bitangents.length === count * 3) {
    // The reader builds the bitangent as cross(N, T) times the NEGATED w (it flips V): w is set so it comes back as ours.
    const t4 = new Float32Array(count * 4);
    for (let v = 0; v < count; v++) {
      const [nx, ny, nz] = [part.normals[v * 3], part.normals[v * 3 + 1], part.normals[v * 3 + 2]];
      const [tx, ty, tz] = [part.tangents[v * 3], part.tangents[v * 3 + 1], part.tangents[v * 3 + 2]];
      const cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
      const d = cx * part.bitangents[v * 3] + cy * part.bitangents[v * 3 + 1] + cz * part.bitangents[v * 3 + 2];
      t4[v * 4] = tx; t4[v * 4 + 1] = ty; t4[v * 4 + 2] = tz; t4[v * 4 + 3] = d < 0 ? 1 : -1;
    }
    attributes.TANGENT = g.accessor(t4, 'VEC4', { target: 34962 });
  }
  return attributes;
}

/**
 * The materials of the given parse slots, written as the file had them (see the top of this file), their images
 * embedded. Returns each slot's index among the written materials (a slot with the default material has none).
 */
export async function writeMaterials(g: GlbBuilder, materials: SkinnedGlbMaterials, files: readonly File[], partSlots: readonly number[]): Promise<Map<number, number>> {
  const imageIndex = new Map<string, number>();
  const textureOf = new Map<number, number>();
  g.json.textures = [];
  const fileBytes = async (name: string): Promise<{ bytes: Uint8Array; mime: string } | null> => {
    const inside = materials.embedded?.find(e => e.name.toLowerCase() === baseName(name));
    if (inside) return { bytes: inside.bytes, mime: inside.mime };
    const f = files.find(x => x.name.toLowerCase() === baseName(name));
    return f ? { bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type || mimeOf(f.name) } : null;
  };
  /** A texture for image bytes found by `key` (deduplicated), or null. */
  const textureFor = async (key: string, load: () => Promise<{ bytes: Uint8Array; mime: string; name?: string } | null>): Promise<number | null> => {
    let img = imageIndex.get(key);
    if (img === undefined) {
      const found = await load();
      if (!found) return null;
      img = g.image(found.bytes, found.mime, found.name);
      imageIndex.set(key, img);
    }
    const known = textureOf.get(img);
    if (known !== undefined) return known;
    const tex: number = g.json.textures.length;
    g.json.textures.push({ source: img });
    textureOf.set(img, tex);
    return tex;
  };
  const sourceImage = async (i: number) => {
    const src = materials.images[i];
    const name = materials.imageNames?.[i];
    if (!src) return null;
    if (src.kind === 'bytes') return { bytes: src.bytes, mime: src.mime, ...(name ? { name } : {}) };
    if (src.kind === 'file') { const f = await fileBytes(src.fileName); return f ? { ...f, ...(name ? { name } : {}) } : null; }
    return null;
  };
  /** The material's texture references, re-pointed (or dropped when their image is gone); transforms taken out. */
  const repoint = async (value: unknown): Promise<void> => {
    if (Array.isArray(value)) { for (const v of value) await repoint(v); return; }
    if (!value || typeof value !== 'object') return;
    const o = value as Record<string, unknown>;
    for (const key of Object.keys(o)) {
      const inner = o[key] as Record<string, unknown> | null;
      if (key.endsWith('Texture') && inner && typeof inner.index === 'number') {
        const img = materials.textureImages[inner.index];
        const tex = img === undefined ? null : await textureFor(`img:${img}`, () => sourceImage(img));
        if (tex === null) { delete o[key]; continue; }
        inner.index = tex;
        const ext = inner.extensions as Record<string, unknown> | undefined;
        if (ext) { delete ext.KHR_texture_transform; if (!Object.keys(ext).length) delete inner.extensions; }
        continue;
      }
      await repoint(inner);
    }
  };
  const slots = [...new Set(partSlots)];
  const materialOf = new Map<number, number>();
  g.json.materials = [];
  for (const slot of slots) {
    const source = materials.json[slot];
    if (!source) continue;
    const m = JSON.parse(JSON.stringify(source)) as Record<string, any>;
    await repoint(m);
    // What an .fbx kept beside its conversion, into the slots still empty.
    const rec = materials.recovered?.[slot];
    if (rec) {
      const fill = async (raw: string | undefined, set: (tex: number) => void) => {
        if (!raw) return;
        const tex = await textureFor(`file:${baseName(raw)}`, async () => { const f = await fileBytes(raw); return f ? { ...f, name: baseName(raw) } : null; });
        if (tex !== null) set(tex);
      };
      const pbr = (m.pbrMetallicRoughness ??= {}) as Record<string, any>;
      if (!pbr.baseColorTexture) await fill(rec.baseColorTexture, t => { pbr.baseColorTexture = { index: t }; });
      if (!m.normalTexture) await fill(rec.normalMap, t => { m.normalTexture = { index: t }; });
      if (!m.occlusionTexture) await fill(rec.occlusionMap, t => { m.occlusionTexture = { index: t }; });
      if (!pbr.metallicRoughnessTexture) await fill(rec.metallicRoughnessTexture, t => { pbr.metallicRoughnessTexture = { index: t }; });
    }
    materialOf.set(slot, g.json.materials.length);
    g.json.materials.push(m);
  }
  const used = new Set<string>();
  const collect = (v: unknown) => {
    if (Array.isArray(v)) { v.forEach(collect); return; }
    if (!v || typeof v !== 'object') return;
    for (const [k, inner] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'extensions' && inner && typeof inner === 'object') for (const e of Object.keys(inner)) used.add(e);
      collect(inner);
    }
  };
  collect(g.json.materials);
  if (used.size) g.json.extensionsUsed = [...used];
  if (!g.json.textures.length) delete g.json.textures;
  if (!g.json.materials.length) delete g.json.materials;
  return materialOf;
}
