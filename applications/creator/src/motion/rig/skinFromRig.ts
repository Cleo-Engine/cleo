// The skeleton made here, as the engine's Skin: what the stage poses the model with, what the export writes into
// the .glb, and what every clip and pose of the character names as its source skeleton.
//
// Laid out exactly as the exported .glb's nodes (rig/skinnedGlb.ts): joint i is node i, parents first, no
// armature above the root, `skeleton` 0. So the skin Studio reads back from the .glb has the same joints,
// parents and inverse bind matrices as the one the Creator's clips carry, and both land on ONE rig there (its
// fingerprint is those three).
//
// Each bone's own axes follow Mixamo's convention: +Y down the bone, toward the child it leads to (a bone with
// several children leads to the one in the middle, or the one that carries on its line); Z toward the
// character's front where that is not along the bone, else up. A bone with no children keeps its parent's axes.
// The rest pose is the bind pose: `nodeTransforms` are the locals (in float32, as a .glb stores them), the
// inverse bind matrices the inverses of their products, so a figure at rest draws the mesh exactly as it came.

import { mat3, mat4, quat, vec3 } from 'gl-matrix';
import type { Skin } from 'cleo/animation/animatedModel';
import type { RigBone, Vec3 } from './rigDoc';

/** A joint's segments: head to each child's head. */
export type BoneSegments = { a: Vec3; b: Vec3 }[];

export interface RigSkin {
  skin: Skin;
  /** Joint index by bone id. */
  jointOf: Map<string, number>;
  /**
   * Each joint's segments, from its head to the head of each child: the body it moves. A joint with several
   * children owns the space between them (the hips the pelvis, the hand its palm); an end owns none.
   */
  segments: BoneSegments[];
  /** Each joint's rotation at rest, model space. */
  rest: quat[];
  /** Each joint's local rest translation and rotation, in float32: exactly what `nodeTransforms` is made of. */
  locals: { t: vec3; r: quat }[];
}

/** For each bone (by index), the child it leads to, or -1. `bones` parents first. */
export function leadChildren(bones: RigBone[]): number[] {
  const index = new Map(bones.map((b, i) => [b.id, i]));
  const kids: number[][] = bones.map(() => []);
  bones.forEach((b, i) => { const p = b.parent === null ? -1 : index.get(b.parent) ?? -1; if (p >= 0) kids[p].push(i); });
  const size = new Array<number>(bones.length).fill(1);
  for (let i = bones.length - 1; i >= 0; i--) for (const k of kids[i]) size[i] += size[k];
  const centreX = bones[0]?.head[0] ?? 0;
  const tol = 1e-3 + 0.002 * spanOf(bones);
  const central = (i: number) => Math.abs(bones[i].head[0] - centreX) <= tol;
  return bones.map((b, i) => {
    const ks = kids[i];
    if (!ks.length) return -1;
    if (ks.length === 1) return ks[0];
    // In the middle of the body, a child in the middle too (the spine up to the neck, not a collarbone).
    if (central(i)) { const c = ks.filter(central); if (c.length) return c.reduce((a, k) => (size[k] > size[a] ? k : a)); }
    // Else the child in the middle of the way they all go (the hand to its middle finger).
    const mean = vec3.create();
    for (const k of ks) { const d = normalized(sub(bones[k].head, b.head)); if (d) vec3.add(mean, mean, d); }
    if (vec3.length(mean) < 1e-6) return ks.reduce((a, k) => (size[k] > size[a] ? k : a));
    vec3.normalize(mean, mean);
    let best = ks[0], bestDot = -Infinity;
    for (const k of ks) { const d = normalized(sub(bones[k].head, b.head)); const dt = d ? vec3.dot(d, mean) : -2; if (dt > bestDot) { bestDot = dt; best = k; } }
    return best;
  });
}

function spanOf(bones: RigBone[]): number {
  let lo = Infinity, hi = -Infinity;
  for (const b of bones) { lo = Math.min(lo, b.head[1]); hi = Math.max(hi, b.head[1]); }
  return Number.isFinite(lo) ? hi - lo : 1;
}

const sub = (a: ArrayLike<number>, b: ArrayLike<number>) => vec3.fromValues(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function normalized(v: vec3): vec3 | null { const l = vec3.length(v); return l > 1e-9 ? vec3.scale(v, v, 1 / l) : null; }

/** A bone's rest rotation: +Y along `dir`, Z toward the front (or up, when the bone points front or back). */
export function boneFrame(dir: vec3): quat {
  const y = vec3.normalize(vec3.create(), dir);
  const ref = Math.abs(y[2]) > 0.9 ? vec3.fromValues(0, 1, 0) : vec3.fromValues(0, 0, 1);
  const x = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), y, ref));
  const z = vec3.cross(vec3.create(), x, y);
  const m = mat3.fromValues(x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]);
  return quat.normalize(quat.create(), quat.fromMat3(quat.create(), m));
}

/** The engine Skin of `bones` (parents first, as normaliseBones leaves them), and what the weights need. */
export function buildRigSkin(bones: RigBone[], name = 'Rig'): RigSkin {
  const index = new Map(bones.map((b, i) => [b.id, i]));
  const parentOf = bones.map(b => (b.parent === null ? -1 : index.get(b.parent) ?? -1));
  const lead = leadChildren(bones);
  // Model-space rest rotations.
  const rest: quat[] = [];
  bones.forEach((b, i) => {
    const c = lead[i];
    const dir = c >= 0 ? normalized(sub(bones[c].head, b.head)) : null;
    rest.push(dir ? boneFrame(dir) : parentOf[i] >= 0 ? quat.clone(rest[parentOf[i]]) : quat.create());
  });
  // Locals in float32 (as stored), their products the bind globals, inverted for the inverse binds.
  const nodeTransforms = new Map<number, mat4>(), nodeParents = new Map<number, number>(), nodeNames = new Map<number, string>();
  const globals: mat4[] = [];
  const joints: Skin['joints'] = [];
  const locals: { t: vec3; r: quat }[] = [];
  bones.forEach((b, i) => {
    const p = parentOf[i];
    const parentRot = p >= 0 ? rest[p] : quat.create();
    const inv = quat.invert(quat.create(), parentRot);
    const r = quat.normalize(quat.create(), quat.multiply(quat.create(), inv, rest[i]));
    const t = vec3.transformQuat(vec3.create(), p >= 0 ? sub(b.head, bones[p].head) : vec3.fromValues(b.head[0], b.head[1], b.head[2]), inv);
    const local = mat4.fromRotationTranslation(mat4.create(), r, t);
    locals.push({ t, r });
    nodeTransforms.set(i, local);
    nodeNames.set(i, b.name);
    if (p >= 0) nodeParents.set(i, p);
    const g = p >= 0 ? mat4.multiply(mat4.create(), globals[p], local) : mat4.clone(local);
    globals.push(g);
    joints.push({ nodeIndex: i, inverseBindMatrix: mat4.invert(mat4.create(), g) ?? mat4.create(), ...(p >= 0 ? { parentIndex: p } : {}) });
  });
  const segments: BoneSegments[] = bones.map(() => []);
  bones.forEach((b, i) => { const p = parentOf[i]; if (p >= 0) segments[p].push({ a: [...bones[p].head] as Vec3, b: [...b.head] as Vec3 }); });
  return {
    skin: { name, joints, skeleton: 0, nodeParents, nodeTransforms, nodeNames },
    jointOf: new Map(bones.map((b, i) => [b.id, i])), segments, rest, locals,
  };
}
