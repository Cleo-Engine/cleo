// Edits to a skeleton made here, each a new rig (nothing is changed in place): a bone grown from another,
// deleted, renamed, hung from another bone, moved (alone or with what hangs from it), or a chain mirrored onto
// the other side. The rules every edit keeps: one root, a tree (no bone under its own descendant), names
// unique, at most MAX_BONES.
//
// A skeleton edit leaves the weights where they are (they name bones by id): a rig that was bound is marked
// stale, its weights still bending the mesh but worth making again.

import { mirrorBoneName } from 'cleo/animation/boneNames';
import { MAX_BONES, newBoneId, normaliseBones, uniqueName, type CharacterRig, type RigBone, type Vec3 } from './rigDoc';

/** The rig with new bones: normalised, its state moved on, its weights marked stale. */
function withBones(rig: CharacterRig, bones: RigBone[]): CharacterRig {
  const next = normaliseBones(bones);
  const ids = new Set(next.map(b => b.id));
  const rigid = Object.fromEntries(Object.entries(rig.rigid).filter(([, b]) => ids.has(b)));
  const state = !next.length ? 'pending' : rig.state === 'pending' ? 'skeleton' : rig.state;
  return { ...rig, bones: next, rigid, state, ...(rig.weights ? { stale: true } : {}) };
}

/** Every bone below `id`, not `id` itself. */
export function descendants(bones: readonly RigBone[], id: string): Set<string> {
  const out = new Set<string>();
  let frontier = [id];
  while (frontier.length) {
    const next: string[] = [];
    for (const b of bones) if (b.parent !== null && frontier.includes(b.parent) && !out.has(b.id)) { out.add(b.id); next.push(b.id); }
    frontier = next;
  }
  return out;
}

/** A new bone hanging from `parentId` with its head at `head` (null parent: the first bone of an empty skeleton). */
export function addBone(rig: CharacterRig, parentId: string | null, head: Vec3, name?: string): { rig: CharacterRig; id: string | null } {
  if (rig.bones.length >= MAX_BONES) return { rig, id: null };
  if (parentId === null && rig.bones.length) return { rig, id: null };
  if (parentId !== null && !rig.bones.some(b => b.id === parentId)) return { rig, id: null };
  const id = newBoneId();
  const taken = new Set(rig.bones.map(b => b.name));
  const bone: RigBone = { id, name: uniqueName(name ?? (parentId === null ? 'Root' : 'Bone'), taken), parent: parentId, head: [...head] as Vec3 };
  return { rig: withBones(rig, [...rig.bones, bone]), id };
}

/**
 * The bone gone; what hung from it hangs from its parent. The root goes only when one bone hangs from it, which
 * becomes the root. Returns the rig unchanged when the bone cannot go.
 */
export function deleteBone(rig: CharacterRig, id: string): CharacterRig {
  const bone = rig.bones.find(b => b.id === id);
  if (!bone) return rig;
  const children = rig.bones.filter(b => b.parent === id);
  if (bone.parent === null && children.length > 1) return rig;
  const bones = rig.bones.filter(b => b.id !== id).map(b => (b.parent === id ? { ...b, parent: bone.parent } : b));
  // What it moved goes with its parent: rigid parts bound to it, and its weights (the slots naming it).
  const heir = bone.parent ?? children[0]?.id ?? id;
  const rigid = Object.fromEntries(Object.entries(rig.rigid).map(([k, v]) => [k, v === id ? heir : v]));
  const weights = rig.weights ? { ...rig.weights, bones: rig.weights.bones.map(b => (b === id ? heir : b)) } : undefined;
  return withBones({ ...rig, rigid, ...(weights ? { weights } : {}) }, bones);
}

export function renameBone(rig: CharacterRig, id: string, name: string): CharacterRig {
  const n = name.trim();
  if (!n || !rig.bones.some(b => b.id === id)) return rig;
  const taken = new Set(rig.bones.filter(b => b.id !== id).map(b => b.name));
  const unique = uniqueName(n, taken);
  return { ...rig, bones: rig.bones.map(b => (b.id === id ? { ...b, name: unique } : b)) };
}

/** `id` hung from `parentId` instead; refused when that is the bone itself or below it, or when it would leave two roots. */
export function reparent(rig: CharacterRig, id: string, parentId: string): CharacterRig {
  const bone = rig.bones.find(b => b.id === id);
  if (!bone || id === parentId || bone.parent === null || !rig.bones.some(b => b.id === parentId)) return rig;
  if (descendants(rig.bones, id).has(parentId)) return rig;
  return withBones(rig, rig.bones.map(b => (b.id === id ? { ...b, parent: parentId } : b)));
}

/** The bone's head moved to `head`; with `subtree`, everything below it moves the same. */
export function moveJoint(rig: CharacterRig, id: string, head: Vec3, subtree = false): CharacterRig {
  const bone = rig.bones.find(b => b.id === id);
  if (!bone) return rig;
  const d: Vec3 = [head[0] - bone.head[0], head[1] - bone.head[1], head[2] - bone.head[2]];
  const moving = subtree ? descendants(rig.bones, id) : new Set<string>();
  moving.add(id);
  return withBones(rig, rig.bones.map(b => (moving.has(b.id) ? { ...b, head: [b.head[0] + d[0], b.head[1] + d[1], b.head[2] + d[2]] as Vec3 } : b)));
}

/** Several joints moved at once (a fit, a drag's end): head by id. */
export function moveJoints(rig: CharacterRig, heads: ReadonlyMap<string, Vec3>): CharacterRig {
  return withBones(rig, rig.bones.map(b => (heads.has(b.id) ? { ...b, head: [...heads.get(b.id)!] as Vec3 } : b)));
}

/** The name a bone's mirror image takes: Left/Right, .L/.R and the like swapped; else `name.R` (or `.L`). */
export function mirroredName(name: string, head: Vec3, centreX: number): string {
  return mirrorBoneName(name) ?? `${name}.${head[0] >= centreX ? 'R' : 'L'}`;
}

/**
 * The chain from `id` down copied onto the other side of the body (reflected across x = the root's x): a bone
 * whose mirror name exists already is moved there instead. The copy hangs from the mirror of the chain's parent
 * when there is one, else from the same parent.
 */
export function mirrorChain(rig: CharacterRig, id: string): CharacterRig {
  const root = rig.bones.find(b => b.parent === null);
  const top = rig.bones.find(b => b.id === id);
  if (!root || !top || top.parent === null) return rig;
  const cx = root.head[0];
  const chain = [top, ...rig.bones.filter(b => descendants(rig.bones, id).has(b.id))];
  const byName = new Map(rig.bones.map(b => [b.name, b]));
  const bones = rig.bones.map(b => ({ ...b }));
  const find = (bid: string) => bones.find(b => b.id === bid)!;
  const copyOf = new Map<string, string>();
  for (const b of chain) {
    const name = mirroredName(b.name, b.head, cx);
    const head: Vec3 = [2 * cx - b.head[0], b.head[1], b.head[2]];
    const existing = byName.get(name);
    if (existing && existing.id !== b.id) { find(existing.id).head = head; copyOf.set(b.id, existing.id); continue; }
    if (bones.length >= MAX_BONES) break;
    const parent = b.id === top.id
      ? (() => { const p = rig.bones.find(x => x.id === top.parent)!; const mp = byName.get(mirroredName(p.name, p.head, cx)); return mp && mp.id !== p.id ? mp.id : p.id; })()
      : copyOf.get(b.parent!) ?? b.parent!;
    const nid = newBoneId();
    bones.push({ id: nid, name: uniqueName(name, new Set(bones.map(x => x.name))), parent, head });
    copyOf.set(b.id, nid);
  }
  return withBones(rig, bones);
}
