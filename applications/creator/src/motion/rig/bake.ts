// A static model baked into the character's own space, the space everything in the Rigger works in: each
// part's node transform applied, stood up and turned to face +Z, scaled to metres, and set on the floor over
// the origin. What the skeleton is fitted to, the weights are made on, the stage draws and the export writes.
//
// The parts come from the glTF descriptors (riggedImport.ts `parseRiggedDescriptors`): uvs already in the
// engine's convention (V flipped, texture transforms folded in), a mirrored node already folded into its
// geometry. Two repairs on the way:
//
//   - vertices that are exact copies of one another are merged. An .fbx comes through assimp in its verbose
//     form, three vertices per triangle, and a mesh that shares nothing smooths nothing: neither the normals
//     nor the weights would blend across an edge.
//   - a part without normals gets them, smoothed across the positions it shares.
//
// Across parts, every vertex also gets a WELD id: vertices at one position (to a hair) share it, whatever part
// or uv seam they are on. Weights made or painted per weld id never split a seam when the figure bends.
//
// Deterministic: the same file and settings give the same arrays, in the same order, every time -- the
// weights file is stored against them (`key`).

import { mat3, mat4, quat, vec3 } from 'gl-matrix';
import type { GltfMeshDescriptor } from 'cleo/graphics/utils/gltfLoader';
import { UNIT_SCALE, type RigUnits, type Upright } from './rigDoc';

export const BAKE_VERSION = 1;

export interface BakeOptions {
  turn: number;
  upright: Upright;
  units: RigUnits;
  floor: boolean;
}

export interface RigPart {
  /** Stable for a file: its place among the file's mesh parts. */
  key: string;
  name: string;
  /** Index into the parse's materials. */
  materialIndex: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  /** Empty when the file has none: Geometry derives them. */
  tangents: Float32Array;
  bitangents: Float32Array;
  lightmapUVs?: Float32Array;
  indices: Uint32Array;
  /** Each vertex's weld id (shared by every vertex at its position, across parts). */
  weld: Uint32Array;
}

export interface RigBake {
  parts: RigPart[];
  /** How many weld ids there are. */
  weldCount: number;
  /** The scale applied to reach metres. */
  unitScale: number;
  /** Model-space bounds of the baked parts. */
  min: [number, number, number];
  max: [number, number, number];
  /** Standing height, metres. */
  height: number;
  vertexCount: number;
  /** Identifies these exact vertices: the weights file is kept against it. */
  key: string;
}

/** The orientation the options ask for: stood up, then turned about Y. */
export function orientation(turn: number, upright: Upright): mat4 {
  const up = mat4.create();
  const q = Math.PI / 2;
  if (upright === 'x+') mat4.fromXRotation(up, q);
  else if (upright === 'x-') mat4.fromXRotation(up, -q);
  else if (upright === 'z+') mat4.fromZRotation(up, q);
  else if (upright === 'z-') mat4.fromZRotation(up, -q);
  else if (upright === 'flip') mat4.fromXRotation(up, Math.PI);
  return mat4.multiply(mat4.create(), mat4.fromYRotation(mat4.create(), (((turn % 4) + 4) % 4) * q), up);
}

/** A model's units from its size: a figure hundreds of units tall was made in centimetres, thousands in millimetres. */
export function detectUnitScale(extent: number): number {
  return extent > 2000 ? 0.001 : extent > 20 ? 0.01 : 1;
}

/** The parts of a parsed static model, baked (see the header). Parts with no triangles are left out. */
export function bakeParts(meshes: readonly GltfMeshDescriptor[], opts: BakeOptions): RigBake {
  const o = orientation(opts.turn, opts.upright);
  const sources = meshes.map((m, i) => ({ m, i }))
    .filter(({ m }) => m.geometry.positions.length >= 9 && (m.geometry.indices.length >= 3 || m.geometry.positions.length >= 9));
  const nodeOf = (m: GltfMeshDescriptor) => {
    const t = m.transform;
    const n = t ? mat4.fromRotationTranslationScale(mat4.create(), t.rotation as unknown as quat, t.translation as unknown as vec3, t.scale as unknown as vec3)
      : mat4.create();
    return mat4.multiply(n, o, n);
  };

  // The extent once stood up, for the units and the floor.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const p = vec3.create();
  for (const { m } of sources) {
    const a = nodeOf(m), pos = m.geometry.positions;
    for (let v = 0; v < pos.length; v += 3) {
      vec3.transformMat4(p, vec3.set(p, pos[v], pos[v + 1], pos[v + 2]), a);
      for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
    }
  }
  if (!sources.length) { lo.fill(0); hi.fill(0); }
  const extent = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const unitScale = opts.units === 'auto' ? detectUnitScale(extent) : UNIT_SCALE[opts.units];
  const offset: [number, number, number] = opts.floor
    ? [-(lo[0] + hi[0]) / 2 * unitScale, -lo[1] * unitScale, -(lo[2] + hi[2]) / 2 * unitScale] : [0, 0, 0];
  const place = mat4.multiply(mat4.create(), mat4.fromTranslation(mat4.create(), offset), mat4.fromScaling(mat4.create(), [unitScale, unitScale, unitScale]));

  const parts: RigPart[] = sources.map(({ m, i }) => bakeOne(m, i, mat4.multiply(mat4.create(), place, nodeOf(m))));
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let vertexCount = 0;
  for (const part of parts) {
    vertexCount += part.positions.length / 3;
    for (let v = 0; v < part.positions.length; v += 3)
      for (let k = 0; k < 3; k++) { const x = part.positions[v + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  }
  if (!parts.length) { min.fill(0); max.fill(0); }
  const height = Math.max(1e-6, max[1] - min[1]);
  const weldCount = weldParts(parts, Math.max(max[0] - min[0], height, max[2] - min[2]));
  return { parts, weldCount, unitScale, min, max, height, vertexCount, key: bakeKey(parts) };
}

function bakeOne(m: GltfMeshDescriptor, index: number, xf: mat4): RigPart {
  const g = m.geometry;
  const count = g.positions.length / 3;
  const indices = g.indices.length ? g.indices : Uint32Array.from({ length: count }, (_, i) => i);
  const hasNormals = g.normals.length === count * 3, hasUvs = g.uvs.length === count * 2;
  // Tangents mean nothing without the normals they were made against (the reader's bitangents need them too).
  const hasTangents = hasNormals && g.tangents.length === count * 3 && g.bitangents.length === count * 3;
  const hasLightmap = !!g.lightmapUVs && g.lightmapUVs.length === count * 2;

  // Merge exact copies (every attribute equal, bit for bit); first occurrence wins, order kept.
  const streams: [Float32Array, number][] = [[g.positions, 3]];
  if (hasNormals) streams.push([g.normals, 3]);
  if (hasUvs) streams.push([g.uvs, 2]);
  if (hasTangents) streams.push([g.tangents, 3], [g.bitangents, 3]);
  if (hasLightmap) streams.push([g.lightmapUVs!, 2]);
  const { keep, remap } = dedupe(count, streams);
  const n = keep.length;
  const gather = (src: Float32Array, k: number) => {
    const out = new Float32Array(n * k);
    for (let v = 0; v < n; v++) for (let c = 0; c < k; c++) out[v * k + c] = src[keep[v] * k + c];
    return out;
  };
  const tris = new Uint32Array(indices.length - (indices.length % 3));
  for (let t = 0; t < tris.length; t++) tris[t] = remap[indices[t]];

  const positions = gather(g.positions, 3);
  const nrm = mat3.normalFromMat4(mat3.create(), xf) ?? mat3.create();
  const lin = mat3.fromMat4(mat3.create(), xf);
  const v3 = vec3.create();
  for (let v = 0; v < positions.length; v += 3) {
    vec3.transformMat4(v3, vec3.set(v3, positions[v], positions[v + 1], positions[v + 2]), xf);
    positions[v] = v3[0]; positions[v + 1] = v3[1]; positions[v + 2] = v3[2];
  }
  const direct = (src: Float32Array, m3: mat3) => {
    for (let v = 0; v < src.length; v += 3) {
      vec3.normalize(v3, vec3.transformMat3(v3, vec3.set(v3, src[v], src[v + 1], src[v + 2]), m3));
      src[v] = v3[0]; src[v + 1] = v3[1]; src[v + 2] = v3[2];
    }
    return src;
  };
  const normals = hasNormals ? direct(gather(g.normals, 3), nrm) : smoothNormals(positions, tris);
  const tangents = hasTangents ? direct(gather(g.tangents, 3), lin) : new Float32Array(0);
  const bitangents = hasTangents ? direct(gather(g.bitangents, 3), lin) : new Float32Array(0);
  return {
    key: `p${index}`, name: m.name || `Part ${index + 1}`, materialIndex: m.materialIndex,
    positions, normals, uvs: hasUvs ? gather(g.uvs, 2) : new Float32Array(n * 2), tangents, bitangents,
    ...(hasLightmap ? { lightmapUVs: gather(g.lightmapUVs!, 2) } : {}),
    indices: tris, weld: new Uint32Array(n),
  };
}

/** Exact-duplicate vertices folded together: `keep` the source vertex of each kept one, `remap` each source vertex's new index. */
export function dedupe(count: number, streams: [Float32Array, number][]): { keep: Uint32Array; remap: Uint32Array } {
  const words = streams.map(([a]) => new Uint32Array(a.buffer, a.byteOffset, a.length));
  const hashOf = (v: number) => {
    let h = 0x811c9dc5;
    for (let s = 0; s < words.length; s++) {
      const w = words[s], k = streams[s][1];
      for (let c = 0; c < k; c++) { h ^= w[v * k + c]; h = Math.imul(h, 0x01000193); }
    }
    return h >>> 0;
  };
  const same = (a: number, b: number) => {
    for (let s = 0; s < words.length; s++) {
      const w = words[s], k = streams[s][1];
      for (let c = 0; c < k; c++) if (w[a * k + c] !== w[b * k + c]) return false;
    }
    return true;
  };
  const buckets = new Map<number, number[]>();
  const remap = new Uint32Array(count);
  const keep: number[] = [];
  for (let v = 0; v < count; v++) {
    const h = hashOf(v);
    const list = buckets.get(h);
    let found = -1;
    if (list) for (const k of list) if (same(keep[k], v)) { found = k; break; }
    if (found < 0) {
      found = keep.length;
      keep.push(v);
      if (list) list.push(found); else buckets.set(h, [found]);
    }
    remap[v] = found;
  }
  return { keep: Uint32Array.from(keep), remap };
}

/** Area-weighted normals, smoothed across vertices that share a position. */
export function smoothNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = positions.length / 3;
  const group = groupByPosition(positions, 0);
  const acc = new Float32Array(n * 3);
  const a = vec3.create(), b = vec3.create(), c = vec3.create(), e1 = vec3.create(), e2 = vec3.create(), f = vec3.create();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const [i, j, k] = [indices[t], indices[t + 1], indices[t + 2]];
    vec3.set(a, positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    vec3.set(b, positions[j * 3], positions[j * 3 + 1], positions[j * 3 + 2]);
    vec3.set(c, positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]);
    vec3.cross(f, vec3.subtract(e1, b, a), vec3.subtract(e2, c, a));
    for (const v of [i, j, k]) { const g = group[v]; acc[g * 3] += f[0]; acc[g * 3 + 1] += f[1]; acc[g * 3 + 2] += f[2]; }
  }
  const out = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) {
    const g = group[v];
    vec3.normalize(f, vec3.set(f, acc[g * 3], acc[g * 3 + 1], acc[g * 3 + 2]));
    if (!vec3.length(f)) vec3.set(f, 0, 1, 0);
    out[v * 3] = f[0]; out[v * 3 + 1] = f[1]; out[v * 3 + 2] = f[2];
  }
  return out;
}

/** Each vertex's group: the first vertex at its position (to `eps`; 0 for exact equality). */
function groupByPosition(positions: Float32Array, eps: number): Uint32Array {
  const n = positions.length / 3;
  const out = new Uint32Array(n);
  const seen = new Map<string, number>();
  const q = (x: number) => (eps > 0 ? Math.round(x / eps) : x);
  for (let v = 0; v < n; v++) {
    const key = `${q(positions[v * 3])},${q(positions[v * 3 + 1])},${q(positions[v * 3 + 2])}`;
    const g = seen.get(key);
    if (g === undefined) { seen.set(key, v); out[v] = v; } else out[v] = g;
  }
  return out;
}

/** Weld ids across every part (positions within a millionth of the model's size share one). Returns the count. */
function weldParts(parts: RigPart[], size: number): number {
  const eps = Math.max(size, 1e-6) * 1e-6;
  const seen = new Map<string, number>();
  for (const part of parts) {
    const pos = part.positions;
    for (let v = 0; v < part.weld.length; v++) {
      const key = `${Math.round(pos[v * 3] / eps)},${Math.round(pos[v * 3 + 1] / eps)},${Math.round(pos[v * 3 + 2] / eps)}`;
      let id = seen.get(key);
      if (id === undefined) { id = seen.size; seen.set(key, id); }
      part.weld[v] = id;
    }
  }
  return seen.size;
}

/** The bake's identity: its version, and every part's vertex count and positions, hashed. */
export function bakeKey(parts: readonly RigPart[]): string {
  let h = 0x811c9dc5 ^ BAKE_VERSION;
  const mix = (x: number) => { h ^= x; h = Math.imul(h, 0x01000193); };
  mix(parts.length);
  for (const part of parts) {
    mix(part.positions.length);
    const w = new Uint32Array(part.positions.buffer, part.positions.byteOffset, part.positions.length);
    for (let i = 0; i < w.length; i++) mix(w[i]);
  }
  return `${BAKE_VERSION}:${parts.map(p => p.positions.length / 3).join('.')}:${(h >>> 0).toString(36)}`;
}
