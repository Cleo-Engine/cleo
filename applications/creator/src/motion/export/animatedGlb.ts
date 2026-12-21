// A motion written out with its character as one animated .glb: the character's meshes, materials, skeleton and
// morphs, and one clip that moves the bones and the face. Opens in a 3D package, a viewer or another engine; Studio
// imports it as a model with its clip.
//
// The character is read again from its own files (riggedImport.ts: an .fbx's morphs made right), so the file is
// the character as it was given, not the stage's display copy:
//
//   - the nodes: every joint of its skins, the bones unskinned parts hang from, the clip's targets, and their
//     ancestors, at their rest transforms (the original node indices mapped onto the written ones);
//   - per mesh part, one mesh: positions, normals, uvs, tangents, joints and weights (a skinned part), its
//     material as the file had it (skinnedGlb.ts), and its morphs as SPARSE targets (only the vertices a morph
//     moves are stored), named in `extras.targetNames`, their default weights in `weights`. A part the file placed
//     under a bone stays under it; one placed in the scene keeps its place;
//   - the clip: the baked bone channels, and per mesh whose morphs the motion moves, a `weights` channel sampled at
//     the motion's frame rate. The face's control curves (`jawOpen`, `happy`...) go through the face made from
//     the character's morph names, as the stage's Face does (faceLibrary's Standard face), and add to the morph
//     weights; a curve that names a morph and no control is that morph's weight; a morph's in-between shapes are
//     spread (morphState.ts), since a file carries the weight of every shape.

import { mat4, quat, vec3 } from 'gl-matrix';
import type { GltfMeshDescriptor, GltfParseResult } from 'cleo/graphics/utils/gltfLoader';
import type { Skin } from 'cleo/animation/animatedModel';
import type { MorphTargets } from 'cleo/animation/morphTargets';
import { decomposeTRS } from 'cleo/core/math';
import { sampleCurve } from 'cleo/animation/curveNodes';
import { inBetweenGroups, spreadInBetweens } from 'cleo/animation/morphState';
import { faceLibrary } from 'cleo/animation/face/faceLibrary';
import { STANDARD_FACE_ID } from 'cleo/animation/face/faceAuto';
import { createFaceOutput } from 'cleo/animation/face/faceDef';
import { GlbBuilder } from '@cleo/app-kit/gltf/glbBuilder';
import { parseRiggedDescriptors, type RiggedParse } from '../../core/riggedImport';
import { writeAttributes, writeMaterials } from '../rig/skinnedGlb';
import type { BakedClip } from '../bakeMotion';

export interface AnimatedGlbInput {
  /** The character's files (a model and its .bin and textures), or the parse of them. */
  files: File[];
  parse?: RiggedParse;
  /** The motion, baked on the character's rig (bakeMotion.ts): its channels name the file's own nodes. */
  clip: BakedClip;
  /** Frames a second the morph weights are sampled at. */
  fps: number;
}

const ROOT_PARENT = -1;

/** The rest TRS of a node matrix (a mirrored one keeps its negative scale). */
function trsOf(m: mat4 | readonly number[]): { translation: number[]; rotation: number[]; scale: number[] } {
  const t = vec3.create(), r = quat.create(), s = vec3.create();
  decomposeTRS(m as mat4, t, r, s);
  quat.normalize(r, r);
  return { translation: Array.from(t), rotation: Array.from(r), scale: Array.from(s) };
}

/** Only what differs from the identity, as glTF wants it. */
function compactTRS(trs: { translation: number[]; rotation: number[]; scale: number[] }): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  if (trs.translation.some(v => Math.abs(v) > 1e-9)) out.translation = trs.translation;
  if (Math.abs(trs.rotation[3] - 1) > 1e-9 || trs.rotation.slice(0, 3).some(v => Math.abs(v) > 1e-9)) out.rotation = trs.rotation;
  if (trs.scale.some(v => Math.abs(v - 1) > 1e-7)) out.scale = trs.scale;
  return out;
}

/** The skin a part is bound to, unless it is the reader's stand-in for a part that has morphs and no skin. */
function realSkinOf(parsed: GltfParseResult, mesh: GltfMeshDescriptor): Skin | null {
  if (!mesh.jointIndices || !mesh.jointWeights || mesh.skinIndex === undefined) return null;
  const skin = parsed.skins[mesh.skinIndex];
  return skin && !skin.morphOnly ? skin : null;
}

/** A morph target as two sparse accessors (position and, when the mesh has them, normal deltas). */
function writeTarget(g: GlbBuilder, targets: MorphTargets, k: number, vertexCount: number): Record<string, number> {
  const from = targets.offsets[k], to = targets.offsets[k + 1];
  const at = targets.vertices.subarray(from, to);
  const out: Record<string, number> = {
    POSITION: g.sparseAccessor(vertexCount, 'VEC3', at, targets.deltas.subarray(from * 3, to * 3), { minMax: true }),
  };
  if (targets.normalDeltas) out.NORMAL = g.sparseAccessor(vertexCount, 'VEC3', at, targets.normalDeltas.subarray(from * 3, to * 3));
  return out;
}

export async function writeAnimatedGlb(input: AnimatedGlbInput): Promise<Uint8Array> {
  const { parsed, recovered } = input.parse ?? await parseRiggedDescriptors(input.files);
  const { clip } = input;
  const graph = parsed.skins.find(s => s && !s.morphOnly && s.nodeTransforms);
  const parentOf = (node: number) => graph?.nodeParents?.get(node) ?? ROOT_PARENT;
  const g = new GlbBuilder();

  // --- The nodes: joints, bones parts hang from, the clip's targets, and their ancestors ---
  const keep = new Set<number>();
  const add = (node: number) => {
    for (let at = node, guard = 0; at !== ROOT_PARENT && !keep.has(at) && guard < 100000; at = parentOf(at), guard++) {
      if (!graph?.nodeTransforms?.has(at)) break;
      keep.add(at);
    }
  };
  for (const skin of parsed.skins) if (skin && !skin.morphOnly) for (const j of skin.joints) add(j.nodeIndex);
  for (const m of parsed.meshes) if (m.bone && !realSkinOf(parsed, m)) add(m.bone.node);
  for (const ch of clip.channels) add(ch.targetNodeIndex);
  const order = [...keep].sort((a, b) => a - b);
  const indexOf = new Map(order.map((node, i) => [node, i]));
  const children = new Map<number, number[]>();
  g.json.nodes = order.map(node => ({
    name: graph?.nodeNames?.get(node) ?? `Node ${node}`,
    ...compactTRS(trsOf(graph!.nodeTransforms!.get(node)!)),
  }));
  const roots: number[] = [];
  order.forEach((node, i) => {
    const p = indexOf.get(parentOf(node));
    if (p === undefined) roots.push(i);
    else { let list = children.get(p); if (!list) children.set(p, list = []); list.push(i); }
  });
  const childOf = (parent: number, child: number) => { let list = children.get(parent); if (!list) children.set(parent, list = []); list.push(child); };

  // --- The skins ---
  const skinOut = new Map<Skin, number>();
  const skinIndex = (skin: Skin): number => {
    let index = skinOut.get(skin);
    if (index !== undefined) return index;
    const ibm = new Float32Array(skin.joints.length * 16);
    skin.joints.forEach((j, i) => ibm.set(j.inverseBindMatrix, i * 16));
    const skins = (g.json.skins ??= []) as unknown[];
    index = skins.length;
    skins.push({
      ...(skin.name ? { name: skin.name } : {}),
      joints: skin.joints.map(j => indexOf.get(j.nodeIndex)!),
      inverseBindMatrices: g.accessor(ibm, 'MAT4'),
    });
    skinOut.set(skin, index);
    return index;
  };

  // --- The materials, as the file had them ---
  const materialOf = await writeMaterials(g, {
    json: parsed.materialJson ?? [], textureImages: parsed.textureImages ?? [], images: parsed.images,
    imageNames: parsed.imageNames, recovered, embedded: parsed.embedded,
  }, input.files, parsed.meshes.map(m => m.materialIndex));

  // --- The meshes ---
  g.json.meshes = [];
  const meshNodes: { node: number; mesh: GltfMeshDescriptor; vertexCount: number }[] = [];
  parsed.meshes.forEach((mesh, mi) => {
    const geo = mesh.geometry;
    const count = geo.positions.length / 3;
    const attributes = writeAttributes(g, geo);
    const skin = realSkinOf(parsed, mesh);
    if (skin) {
      const joints = new Uint16Array(mesh.jointIndices!.length);
      for (let i = 0; i < joints.length; i++) joints[i] = mesh.jointIndices![i];
      attributes.JOINTS_0 = g.accessor(joints, 'VEC4', { target: 34962 });
      attributes.WEIGHTS_0 = g.accessor(Float32Array.from(mesh.jointWeights!), 'VEC4', { target: 34962 });
    }
    const indices = geo.indices;
    const material = materialOf.get(mesh.materialIndex);
    const primitive: Record<string, unknown> = {
      attributes, indices: g.accessor(count <= 0xffff ? Uint16Array.from(indices) : Uint32Array.from(indices), 'SCALAR', { target: 34963 }),
      ...(material !== undefined ? { material } : {}),
    };
    const out: Record<string, unknown> = { name: mesh.name, primitives: [primitive] };
    const targets = mesh.morph?.targets;
    if (targets?.names.length) {
      primitive.targets = targets.names.map((_, k) => writeTarget(g, targets, k, count));
      out.weights = targets.names.map(n => mesh.morph!.defaults[n] ?? 0);
      out.extras = { targetNames: [...targets.names] };
    }
    g.json.meshes.push(out);

    // Its node: a skinned part at the root (the skeleton places it), an unskinned one under its bone or where the
    // file put it.
    const node = g.json.nodes.length;
    const bone = !skin && mesh.bone ? indexOf.get(mesh.bone.node) : undefined;
    const place = skin ? {} : bone !== undefined ? compactTRS(trsOf(mesh.bone!.offset))
      : mesh.transform ? compactTRS({ translation: mesh.transform.translation, rotation: mesh.transform.rotation, scale: mesh.transform.scale }) : {};
    g.json.nodes.push({ name: mesh.name, mesh: mi, ...place, ...(skin ? { skin: skinIndex(skin) } : {}) });
    if (bone !== undefined) childOf(bone, node); else roots.push(node);
    if (targets?.names.length) meshNodes.push({ node, mesh, vertexCount: count });
  });
  for (const [parent, list] of children) g.json.nodes[parent].children = list;

  // --- The clip ---
  const samplers: Record<string, unknown>[] = [];
  const channels: Record<string, unknown>[] = [];
  const inputs = new Map<readonly number[], number>();
  const inputOf = (times: readonly number[]) => {
    let a = inputs.get(times);
    if (a === undefined) { a = g.accessor(Float32Array.from(times), 'SCALAR', { minMax: true }); inputs.set(times, a); }
    return a;
  };
  clip.channels.forEach(ch => {
    const node = indexOf.get(ch.targetNodeIndex);
    const s = clip.samplers[ch.samplerIndex];
    if (node === undefined || !s?.input.length) return;
    channels.push({ sampler: samplers.length, target: { node, path: ch.targetPath } });
    samplers.push({ input: inputOf(s.input), output: g.accessor(Float32Array.from(s.output), ch.targetPath === 'rotation' ? 'VEC4' : 'VEC3'), interpolation: 'LINEAR' });
  });
  writeWeights(g, clip, input.fps, meshNodes, samplers, channels);
  if (channels.length) g.json.animations = [{ name: clip.name, samplers, channels }];

  g.json.scenes = [{ nodes: roots }];
  g.json.scene = 0;
  return g.build();
}

/** Per mesh whose morphs the motion moves, a `weights` channel sampled at `fps` (see the top of this file). */
function writeWeights(g: GlbBuilder, clip: BakedClip, fps: number, meshes: { node: number; mesh: GltfMeshDescriptor }[],
                      samplers: Record<string, unknown>[], channels: Record<string, unknown>[]): void {
  const curves = clip.curves ?? [];
  if (!curves.length || !meshes.length) return;
  const names = [...new Set(meshes.flatMap(m => m.mesh.morph!.targets.names))].sort();
  const face = faceLibrary.resolve(STANDARD_FACE_ID, names);
  const controls = curves.filter(c => face?.controls.has(c.name));
  const raw = curves.filter(c => !face?.controls.has(c.name));
  const moved = new Set<string>([...raw.map(c => c.name), ...(controls.length && face ? face.morphNames : [])]);

  let end = 0;
  for (const c of curves) if (c.input.length) end = Math.max(end, c.input[c.input.length - 1]);
  for (const s of clip.samplers) if (s.input.length) end = Math.max(end, s.input[s.input.length - 1]);
  const step = 1 / Math.max(1, fps);
  const frames = Math.max(2, Math.round(end / step) + 1);
  const times = Array.from({ length: frames }, (_, i) => Math.min(end, i * step));
  times[frames - 1] = end;

  const out = createFaceOutput();
  const values = new Map<string, number>();
  const rawAt = new Map<string, number>();
  const tracks = meshes
    .map(m => {
      const t = m.mesh.morph!.targets;
      const groups = inBetweenGroups(t.names);
      // An in-between moves when the shape it belongs to does.
      const touches = t.names.some((n, k) => moved.has(n) || groups.some(gr => gr.points.some(p => p.k === k) && moved.has(t.names[gr.final])));
      return touches ? { ...m, names: t.names, defaults: m.mesh.morph!.defaults, groups, data: new Float32Array(frames * t.names.length) } : null;
    })
    .filter(<T,>(x: T | null): x is T => !!x);
  if (!tracks.length) return;

  const w = new Float32Array(Math.max(...tracks.map(t => t.names.length)));
  times.forEach((time, f) => {
    values.clear();
    rawAt.clear();
    for (const c of controls) values.set(c.name, sampleCurve(c, time));
    for (const c of raw) rawAt.set(c.name, sampleCurve(c, time));
    if (face && values.size) face.evaluate(values, out); else { out.morphs.clear(); out.bones.clear(); }
    for (const tr of tracks) {
      const n = tr.names.length;
      for (let k = 0; k < n; k++) {
        const name = tr.names[k];
        const base = rawAt.get(name) ?? tr.defaults[name] ?? 0;
        const driven = out.morphs.get(name) ?? 0;
        w[k] = driven ? Math.max(0, Math.min(Math.max(1, base), base + driven)) : base;
      }
      for (const group of tr.groups) spreadInBetweens(group, w[group.final], w);
      tr.data.set(w.subarray(0, n), f * n);
    }
  });
  const input = g.accessor(Float32Array.from(times), 'SCALAR', { minMax: true });
  for (const tr of tracks) {
    channels.push({ sampler: samplers.length, target: { node: tr.node, path: 'weights' } });
    samplers.push({ input, output: g.accessor(tr.data, 'SCALAR'), interpolation: 'LINEAR' });
  }
}
