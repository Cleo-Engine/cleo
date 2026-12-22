// A scene, or a part of one, written as one .glb: what Studio's "Export as glTF" writes for the open scene or the
// selected nodes, for another tool to open (a 3D package, a viewer, another engine, a digital twin's platform).
//
// - Every node keeps its place in the hierarchy, its name and its transform.
// - A model is a mesh: positions, normals, uvs, tangents, one primitive per submesh with its material
//   (glbMaterials.ts). A skinned model is written as it stands in its bind pose, without its skin.
// - An Instanced Model is its prototype once, drawn at every copy through EXT_mesh_gpu_instancing.
// - A light is a KHR_lights_punctual light, a camera a glTF camera. Both look along a node's -Z in glTF and along +Z
//   in Cleo, so each sits on a child node turned half a turn.
// - A node's variables (but Studio's own, `__…`) and groups go into its `extras`, so ids that link a part to its
//   data (an asset tag, a sensor id) travel with it: `extras.assetId`, `extras.cleoGroups`, `extras.cleoType`.
//
// Pure: Cleo's serialized node JSON in, bytes out.

import { quat } from 'gl-matrix';
import { GlbBuilder } from './glbBuilder';
import { writeAttributes } from './glbAttributes';
import { createGlbMaterials, type GlbTexture } from './glbMaterials';

export interface SceneGlbInput {
  /** The nodes to write (each with its subtree), as `Node.serialize()` gives them. Written side by side at the root. */
  roots: readonly unknown[];
  /** The bytes of the textures their materials draw, by id. */
  textures: readonly GlbTexture[];
  /** The library materials parts link (`__materialId`), so a material is named as the library names it. */
  materials?: readonly { id: string; name: string }[];
  generator?: string;
}

type Json = Record<string, any>;

const f32 = (a: unknown): Float32Array => (a instanceof Float32Array ? a : Float32Array.from((a ?? []) as ArrayLike<number>));
const u32 = (a: unknown): Uint32Array => (a instanceof Uint32Array ? a : Uint32Array.from((a ?? []) as ArrayLike<number>));
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** Half a turn about Y, as [x, y, z, w]: what a light or camera's child node turns by (Cleo looks along +Z, glTF -Z). */
const HALF_TURN_Y = [0, 1, 0, 0];

/** A node's transform as glTF's translation, rotation and scale, each left out where it is the identity. */
function trsOf(n: Json): Json {
  const out: Json = {};
  const p = Array.isArray(n.position) ? n.position : null;
  if (p && p.some((v: number) => Math.abs(v) > 1e-9)) out.translation = [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
  const r = Array.isArray(n.rotation) ? n.rotation : null;
  if (r && r.some((v: number) => Math.abs(v) > 1e-9)) {
    const q = quat.fromEuler(quat.create(), r[0] ?? 0, r[1] ?? 0, r[2] ?? 0);
    out.rotation = Array.from(q);
  }
  const s = Array.isArray(n.scale) ? n.scale : null;
  if (s && s.some((v: number) => Math.abs(v - 1) > 1e-7)) out.scale = [s[0] ?? 1, s[1] ?? 1, s[2] ?? 1];
  return out;
}

/** What a node carries for whoever reads the file: its variables (Studio's own left out), groups and Cleo type. */
function extrasOf(n: Json): Json | null {
  const out: Json = {};
  if (isObject(n.variables)) {
    for (const [name, v] of Object.entries(n.variables)) {
      if (name.startsWith('__') || !isObject(v)) continue;
      const value = (v as Json).value;
      if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') out[name] = value;
      else if (Array.isArray(value) && value.every(x => typeof x === 'number')) out[name] = [...value];
    }
  }
  if (Array.isArray(n.groups) && n.groups.length) out.cleoGroups = n.groups.filter((g: unknown) => typeof g === 'string');
  if (typeof n.type === 'string' && n.type !== 'node' && n.type !== 'model') out.cleoType = n.type;
  return Object.keys(out).length ? out : null;
}

/** The node JSON of every model a node draws: its own `model`. */
function modelOf(n: Json): Json | null {
  return isObject(n.model) && isObject(n.model.geometry) ? n.model : null;
}

/** Light intensity in glTF's terms: lux for a directional light; candela (lumens over 4π) for a point or spot. */
function lightOf(n: Json): Json | null {
  const l = isObject(n.light) ? n.light : null;
  const type = n.lightType;
  if (!l || (type !== 'directional' && type !== 'point' && type !== 'spotlight')) return null;
  const color = Array.isArray(l.color) ? l.color.slice(0, 3) : [1, 1, 1];
  const intensity = typeof l.intensity === 'number' ? l.intensity : 1;
  if (type === 'directional') return { type: 'directional', color, intensity, name: n.name };
  const out: Json = { type: type === 'spotlight' ? 'spot' : 'point', color, intensity: intensity / (4 * Math.PI), name: n.name };
  if (typeof l.range === 'number' && l.range > 0) out.range = l.range;
  if (type === 'spotlight') {
    const inner = typeof l.cutOff === 'number' ? l.cutOff : 30;
    const outer = typeof l.outerCutOff === 'number' ? Math.max(inner + 0.01, l.outerCutOff) : inner + 5;
    out.spot = { innerConeAngle: (inner * Math.PI) / 180, outerConeAngle: Math.min(Math.PI / 2, (outer * Math.PI) / 180) };
  }
  return out;
}

function cameraOf(n: Json): Json | null {
  const c = isObject(n.camera) ? n.camera : null;
  if (!c) return null;
  if (c.type === 'orthographic') {
    const xmag = Math.max(1e-3, Math.abs(((c.right ?? 1) - (c.left ?? -1)) / 2));
    const ymag = Math.max(1e-3, Math.abs(((c.top ?? 1) - (c.bottom ?? -1)) / 2));
    return { type: 'orthographic', name: n.name, orthographic: { xmag, ymag, znear: Math.max(0, c.near ?? 0.1), zfar: Math.max((c.near ?? 0.1) + 1e-3, c.far ?? 1000) } };
  }
  const near = Math.max(1e-4, c.near ?? 0.1);
  return { type: 'perspective', name: n.name, perspective: { yfov: ((c.fov ?? 60) * Math.PI) / 180, znear: near, zfar: Math.max(near + 1e-3, c.far ?? 1000) } };
}

/** Decode an Instanced Model's copies: eight floats each (position, rotation as a quaternion, scale). */
function instancesOf(p: Json): Float32Array {
  const raw = p.instances;
  if (raw instanceof Float32Array) return raw;
  if (typeof raw !== 'string' || !raw) return new Float32Array(0);
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 4));
}

/** The scene (or the nodes) as a .glb (see the top of this file). */
export function sceneGlb(input: SceneGlbInput): Uint8Array {
  const g = new GlbBuilder();
  g.json.asset.generator = input.generator ?? 'Cleo Studio';
  const nodes: Json[] = (g.json.nodes = []);
  const materials = createGlbMaterials(g, input.textures);
  const libraryName = new Map((input.materials ?? []).map(m => [m.id, m.name]));
  const extensions = new Set<string>();

  /** One mesh from Cleo models (each a geometry with its material or materials), each model's submeshes primitives. */
  const meshOf = (models: Json[], name: string, linkedMaterialId: unknown, offset?: number[]): number | null => {
    const primitives: Json[] = [];
    for (const model of models) {
      const geo = model.geometry;
      if (!isObject(geo)) continue;
      let positions = f32(geo.positions);
      const count = positions.length / 3;
      if (!count) continue;
      if (offset && offset.some(v => v !== 0)) {
        positions = Float32Array.from(positions);
        for (let i = 0; i < positions.length; i += 3) { positions[i] -= offset[0]; positions[i + 1] -= offset[1]; positions[i + 2] -= offset[2]; }
      }
      const attributes = writeAttributes(g, {
        positions, normals: f32(geo.normals), uvs: f32(geo.texCoords ?? geo.uvs), tangents: f32(geo.tangents), bitangents: f32(geo.bitangents),
        ...(geo.lightmapUVs ? { lightmapUVs: f32(geo.lightmapUVs) } : {}),
      });
      const indices = u32(geo.indices);
      const mats: Json[] = Array.isArray(model.materials) && model.materials.length ? model.materials : model.material ? [model.material] : [];
      const ranges: { start: number; count: number }[] = Array.isArray(model.submeshes) && model.submeshes.length === mats.length && mats.length > 1
        ? model.submeshes : [{ start: 0, count: indices.length }];
      ranges.forEach((r, i) => {
        const mat = mats[i] ?? mats[0];
        const label = (typeof linkedMaterialId === 'string' && libraryName.get(linkedMaterialId)) || (ranges.length > 1 ? `${name} ${i + 1}` : name);
        primitives.push({
          attributes,
          indices: g.accessor(indices.slice(r.start, r.start + r.count), 'SCALAR', { target: 34963 }),
          ...(mat ? { material: materials.materialFor(mat, label).index } : {}),
        });
      });
    }
    if (!primitives.length) return null;
    (g.json.meshes ??= []).push({ name, primitives });
    return g.json.meshes.length - 1;
  };

  const write = (n: Json): number => {
    const index = nodes.length;
    const out: Json = { name: typeof n.name === 'string' ? n.name : 'Node', ...trsOf(n) };
    nodes.push(out);
    const extras = extrasOf(n);
    if (extras) out.extras = extras;
    const children: number[] = [];

    const model = modelOf(n);
    if (model) {
      const mesh = meshOf([model], out.name, n.variables?.__materialId?.value);
      if (mesh !== null) out.mesh = mesh;
    }

    // An Instanced Model: its prototype's first level once, at every copy.
    const im = isObject(n.instancedModel) ? n.instancedModel : null;
    if (im && isObject(im.prototype) && Array.isArray(im.prototype.models)) {
      const records = instancesOf(im);
      const copies = Math.floor(records.length / 8);
      const mesh = meshOf(im.prototype.models, String(im.prototype.name ?? out.name), undefined, Array.isArray(im.prototype.pivot) ? im.prototype.pivot : undefined);
      if (mesh !== null && copies > 0) {
        const t = new Float32Array(copies * 3), r = new Float32Array(copies * 4), s = new Float32Array(copies * 3);
        for (let i = 0; i < copies; i++) {
          const o = i * 8;
          t.set(records.subarray(o, o + 3), i * 3);
          r.set(records.subarray(o + 3, o + 7), i * 4);
          s.fill(records[o + 7] || 1, i * 3, i * 3 + 3);
        }
        out.mesh = mesh;
        out.extensions = { EXT_mesh_gpu_instancing: { attributes: {
          TRANSLATION: g.accessor(t, 'VEC3'), ROTATION: g.accessor(r, 'VEC4'), SCALE: g.accessor(s, 'VEC3'),
        } } };
        extensions.add('EXT_mesh_gpu_instancing');
      }
    }

    const light = n.type === 'light' ? lightOf(n) : null;
    if (light) {
      const lights = ((g.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] }).lights as Json[];
      lights.push(light);
      children.push(nodes.length);
      nodes.push({ name: `${out.name} (light)`, rotation: HALF_TURN_Y, extensions: { KHR_lights_punctual: { light: lights.length - 1 } } });
      extensions.add('KHR_lights_punctual');
    }

    // A physical camera saves the vertical angle its lens gives, as any camera's `camera.fov`. A wide
    // camera, which glTF has no form for, is the 90 degrees ahead of it.
    const camera = n.type === 'camera' || n.type === 'physicalCamera' || n.type === 'wideCamera' ? cameraOf(n) : null;
    if (camera) {
      (g.json.cameras ??= []).push(camera);
      children.push(nodes.length);
      nodes.push({ name: `${out.name} (camera)`, rotation: HALF_TURN_Y, camera: g.json.cameras.length - 1 });
    }

    for (const c of Array.isArray(n.children) ? n.children : []) if (isObject(c)) children.push(write(c));
    if (children.length) out.children = children;
    return index;
  };

  const roots = input.roots.filter(isObject).map(write);
  g.json.scenes = [{ nodes: roots }];
  g.json.scene = 0;
  if (extensions.size) g.json.extensionsUsed = [...new Set([...(g.json.extensionsUsed ?? []), ...extensions])];
  return g.build();
}
