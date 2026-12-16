import { mat4, quat, vec3 } from 'gl-matrix';
import { GlbBuilder } from './glbBuilder';
import { writeAttributes } from './glbAttributes';
import { createGlbMaterials, type GlbTexture } from './glbMaterials';
import { partMaterialIds, partMaterials, studioModelParts, type StudioClip, type StudioMaterial } from '../creatorLibrary/studioModels';

// A Studio model (its stored node subtree: creatorLibrary/studioModels.ts) written as one .glb: what the Motion Creator
// takes a Studio model in as (a Character, exactly as a file would come: the review, Rig mode for a static one, the
// stage, Studio's sync all read it as they read an upload), and what Studio exports a model asset as.
//
//   - the skeleton: every node its skin names (joints, their ancestors), at the SAME node indices the model was
//     imported with -- the skeleton's identity in both apps (Studio's rig, the clips' targets) is by index and name;
//   - per part, one mesh: positions, normals, uvs (V back to glTF's), tangents, joints and weights, one primitive
//     per submesh with its material, its morphs as sparse targets named in `extras.targetNames`. A skinned part
//     binds the skin; an unskinned one is placed where it sits in the model;
//   - the materials, by the names of the library materials the parts link (else the part's): base colour, the
//     metal/roughness map when one texture holds both, normal, occlusion, emissive, their images embedded. What a
//     .glb cannot say exactly (two separate metal and roughness maps, a cel or custom material) the Creator's Material
//     assets carry instead: `materials` returns each written material's engine form, to make them from;
//   - the clips Studio holds on this skeleton, as animations on those node indices.

export type { GlbTexture };

export interface StudioModelGlbInput {
  nodeJson: unknown;
  textures: readonly GlbTexture[];
  materials: readonly StudioMaterial[];
  clips: readonly StudioClip[];
}

export interface StudioModelGlb {
  glb: Uint8Array;
  /**
   * Each material written (by its name in the file), as Studio has it: the library material the parts link
   * (`Material.serialize()`), else the part's own; texture slots hold Studio's texture ids.
   */
  materials: { name: string; material: Record<string, unknown> }[];
}

type Json = Record<string, any>;

const f32 = (a: unknown): Float32Array => (a instanceof Float32Array ? a : Float32Array.from((a ?? []) as ArrayLike<number>));
const u32 = (a: unknown): Uint32Array => (a instanceof Uint32Array ? a : Uint32Array.from((a ?? []) as ArrayLike<number>));
const entries = <V>(a: unknown): [number, V][] => (Array.isArray(a) ? a.filter(e => Array.isArray(e) && e.length === 2) as [number, V][] : []);

/** A node's local matrix from its stored transform (position, Euler rotation in degrees, scale). */
function localMatrix(n: Json): mat4 {
  const p = Array.isArray(n.position) ? n.position : [0, 0, 0];
  const r = Array.isArray(n.rotation) ? n.rotation : [0, 0, 0];
  const s = Array.isArray(n.scale) ? n.scale : [1, 1, 1];
  const q = quat.fromEuler(quat.create(), r[0] ?? 0, r[1] ?? 0, r[2] ?? 0);
  return mat4.fromRotationTranslationScale(mat4.create(), q, p as vec3, s as vec3);
}

/** Each part with its matrix relative to the model's root (the root's own placement left out). */
function partsWithMatrices(nodeJson: unknown): { part: Json; matrix: mat4 }[] {
  const out: { part: Json; matrix: mat4 }[] = [];
  const walk = (n: Json, parent: mat4, isRoot: boolean) => {
    const m = isRoot ? mat4.clone(parent) : mat4.multiply(mat4.create(), parent, localMatrix(n));
    if (n.model?.geometry) out.push({ part: n, matrix: m });
    for (const c of Array.isArray(n.children) ? n.children : []) if (c && typeof c === 'object') walk(c, m, false);
  };
  if (nodeJson && typeof nodeJson === 'object') walk(nodeJson as Json, mat4.create(), true);
  // Same set as studioModelParts, in the same order.
  const parts = studioModelParts(nodeJson);
  return parts.map(p => out.find(o => o.part === p)!).filter(Boolean);
}

function trs(m: mat4 | Float32Array): Record<string, number[]> {
  const t = vec3.create(), r = quat.create(), s = vec3.create();
  mat4.getTranslation(t, m as mat4);
  mat4.getScaling(s, m as mat4);
  // A mirrored matrix keeps its handedness in the scale.
  if (mat4.determinant(m as mat4) < 0) s[0] = -s[0];
  const unscaled = mat4.clone(m as mat4);
  for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) unscaled[c * 4 + k] /= s[c] || 1;
  mat4.getRotation(r, unscaled);
  quat.normalize(r, r);
  const out: Record<string, number[]> = {};
  if (Array.from(t).some(v => Math.abs(v) > 1e-9)) out.translation = Array.from(t);
  if (Math.abs(r[3] - 1) > 1e-9) out.rotation = Array.from(r);
  if (Array.from(s).some(v => Math.abs(v - 1) > 1e-7)) out.scale = Array.from(s);
  return out;
}

const realSkin = (part: Json) => {
  const m = part.model;
  return m.skin && !m.skin.morphOnly && Array.isArray(m.skin.joints) && m.skin.joints.length && m.jointIndices && m.jointWeights ? m.skin as Json : null;
};

/** The model as a .glb (see the top of this file). */
export function studioModelGlb(input: StudioModelGlbInput): StudioModelGlb {
  const g = new GlbBuilder();
  g.json.asset.generator = 'Cleo Creator (from Cleo Studio)';
  const parts = partsWithMatrices(input.nodeJson);
  const nodes: Json[] = (g.json.nodes = []);

  // The skeleton: its nodes at their own indices (gaps kept, as empty nodes).
  const skins = parts.map(p => realSkin(p.part)).filter((s): s is Json => !!s);
  const names = new Map<number, string>(), parents = new Map<number, number>(), rest = new Map<number, Float32Array>();
  const used = new Set<number>();
  for (const s of skins) {
    for (const [i, n] of entries<string>(s.nodeNames)) { names.set(i, n); used.add(i); }
    for (const [c, p] of entries<number>(s.nodeParents)) { parents.set(c, p); used.add(c); used.add(p); }
    for (const [i, m] of entries<ArrayLike<number>>(s.nodeTransforms)) { rest.set(i, f32(m)); used.add(i); }
    for (const j of s.joints) used.add(j.nodeIndex);
  }
  const boneCount = used.size ? Math.max(...used) + 1 : 0;
  for (let i = 0; i < boneCount; i++) nodes.push({ name: names.get(i) ?? `node_${i}`, ...(rest.has(i) ? trs(rest.get(i)!) : {}) });
  for (const [c, p] of parents) if (p >= 0 && p < boneCount && c < boneCount && c !== p) (nodes[p].children ??= []).push(c);
  const roots = [...Array(boneCount).keys()].filter(i => used.has(i) && !(parents.has(i) && parents.get(i)! >= 0 && parents.get(i)! < boneCount));

  // One glTF skin per distinct joint list.
  const skinIndex = new Map<string, number>();
  const skinOf = (s: Json): number => {
    const key = s.joints.map((j: Json) => j.nodeIndex).join(',');
    let k = skinIndex.get(key);
    if (k !== undefined) return k;
    const ibm = new Float32Array(s.joints.length * 16);
    s.joints.forEach((j: Json, i: number) => ibm.set(f32(j.inverseBindMatrix).subarray(0, 16), i * 16));
    const skeleton = typeof s.skeleton === 'number' && s.skeleton >= 0 && s.skeleton < boneCount ? s.skeleton : undefined;
    (g.json.skins ??= []).push({ ...(s.name ? { name: s.name } : {}), joints: s.joints.map((j: Json) => j.nodeIndex), inverseBindMatrices: g.accessor(ibm, 'MAT4'),
                                ...(skeleton !== undefined ? { skeleton } : {}) });
    k = g.json.skins.length - 1;
    skinIndex.set(key, k);
    return k;
  };

  // Materials, by name; images embedded once each.
  const library = new Map(input.materials.map(m => [m.id, m]));
  const glbMaterials = createGlbMaterials(g, input.textures);
  const written: StudioModelGlb['materials'] = [];
  /** `m` the part's own material (what the file gets), `asset` the library material it links (what the asset gets). */
  const materialFor = (m: Json, name: string, asset: Json): number => {
    const { index, isNew } = glbMaterials.materialFor(m, name);
    if (isNew) written.push({ name, material: asset });
    return index;
  };

  // The parts.
  const meshNodes: number[] = [];
  const taken = new Set<string>();
  for (const { part, matrix } of parts) {
    const m = part.model;
    const geo = m.geometry;
    const positions = f32(geo.positions);
    const count = positions.length / 3;
    if (!count) continue;
    const attributes = writeAttributes(g, {
      positions, normals: f32(geo.normals), uvs: f32(geo.texCoords ?? geo.uvs), tangents: f32(geo.tangents), bitangents: f32(geo.bitangents),
    });
    const skin = realSkin(part);
    if (skin) {
      const joints = new Uint16Array(count * 4);
      const ji = f32(m.jointIndices);
      for (let i = 0; i < Math.min(joints.length, ji.length); i++) joints[i] = Math.max(0, Math.round(ji[i]));
      attributes.JOINTS_0 = g.accessor(joints, 'VEC4', { target: 34962 });
      attributes.WEIGHTS_0 = g.accessor(f32(m.jointWeights).slice(0, count * 4), 'VEC4', { target: 34962 });
    }
    // Morphs: sparse, shared by every primitive of the part.
    const morphs = m.morphs as Json | undefined;
    const targetNames: string[] = Array.isArray(morphs?.names) ? morphs!.names.map(String) : [];
    const targets: Json[] = [];
    if (targetNames.length) {
      const offsets = u32(morphs!.offsets), vertices = u32(morphs!.vertices), deltas = f32(morphs!.deltas);
      const normalDeltas = morphs!.normalDeltas ? f32(morphs!.normalDeltas) : null;
      for (let k = 0; k < targetNames.length; k++) {
        const from = offsets[k], to = offsets[k + 1];
        const at = vertices.subarray(from, to);
        const t: Json = { POSITION: g.sparseAccessor(count, 'VEC3', at, deltas.subarray(from * 3, to * 3), { minMax: true }) };
        if (normalDeltas) t.NORMAL = g.sparseAccessor(count, 'VEC3', at, normalDeltas.subarray(from * 3, to * 3));
        targets.push(t);
      }
    }
    // One primitive per submesh, each with its material.
    const indices = u32(geo.indices);
    const mats = partMaterials(part);
    const ids = partMaterialIds(part);
    const ranges: { start: number; count: number }[] = Array.isArray(m.submeshes) && m.submeshes.length === mats.length && mats.length > 1
      ? m.submeshes : [{ start: 0, count: indices.length }];
    const primitives = ranges.map((r, i) => {
      const mat = mats[i] ?? mats[0];
      const linked = ids[i] ? library.get(ids[i]!) : undefined;
      const label = linked?.name || (ranges.length > 1 ? `${part.name ?? 'Part'} ${i + 1}` : String(part.name ?? 'Part'));
      return {
        attributes, indices: g.accessor(indices.slice(r.start, r.start + r.count), 'SCALAR', { target: 34963 }),
        ...(mat ? { material: materialFor(mat, label, linked?.material ?? mat) } : {}),
        ...(targets.length ? { targets } : {}),
      };
    });
    let name = String(part.name ?? 'Part');
    for (let i = 2; taken.has(name); i++) name = `${part.name ?? 'Part'} ${i}`;
    taken.add(name);
    (g.json.meshes ??= []).push({ name, primitives, ...(targetNames.length ? { weights: targetNames.map(() => 0), extras: { targetNames } } : {}) });
    const mesh = g.json.meshes.length - 1;
    nodes.push({ name, mesh, ...(skin ? { skin: skinOf(skin) } : trs(matrix)) });
    meshNodes.push(nodes.length - 1);
  }

  // The clips on this skeleton: their channels on the same node indices.
  const PATH: Record<string, 'VEC3' | 'VEC4'> = { translation: 'VEC3', rotation: 'VEC4', scale: 'VEC3' };
  for (const clip of input.clips) {
    const samplers: Json[] = [], channels: Json[] = [];
    const samplerOf = new Map<number, number>();
    for (const ch of clip.channels) {
      const type = PATH[ch.targetPath];
      const s = clip.samplers[ch.samplerIndex];
      if (!type || !s || ch.targetNodeIndex < 0 || ch.targetNodeIndex >= boneCount || !s.input?.length) continue;
      let si = samplerOf.get(ch.samplerIndex);
      if (si === undefined) {
        samplers.push({ input: g.accessor(Float32Array.from(s.input), 'SCALAR', { minMax: true }), output: g.accessor(Float32Array.from(s.output), type),
                        interpolation: ['LINEAR', 'STEP', 'CUBICSPLINE'].includes(s.interpolation) ? s.interpolation : 'LINEAR' });
        si = samplers.length - 1;
        samplerOf.set(ch.samplerIndex, si);
      }
      channels.push({ sampler: si, target: { node: ch.targetNodeIndex, path: ch.targetPath } });
    }
    if (channels.length) (g.json.animations ??= []).push({ name: clip.name, samplers, channels });
  }

  g.json.scenes = [{ nodes: [...roots, ...meshNodes] }];
  g.json.scene = 0;
  return { glb: g.build(), materials: written };
}
