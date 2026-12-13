// One stroke of the weight brush, from the press to the release: the weights being painted (a working copy, by
// slot), the model posed as it is on screen (cpuSkin.ts) to pick on, and what each dab changed, so the stroke is
// one undo step. Pure: the workspace hands it the pose and shows what it returns.

import { vec3 } from 'gl-matrix';
import { applyDab, brushFalloff, mirrorBoneOf, weldsWithin, type BrushMode } from './brush';
import { skinWelds, weldBvh, type WeldMesh } from './cpuSkin';
import type { RigBone, Vec3 } from './rigDoc';
import type { WeightPatch } from './rigHistory';
import { newWeldWeights, type WeldGraph } from './smoothWeights';
import { cloneWeights, readPairs, slotStreams, type SlotWeights } from './weightsFile';
import type { JointStreams } from './nearestWeights';
import type { BVH } from 'cleo/core/bvh';

export interface BrushSettings {
  mode: BrushMode;
  /** Metres. */
  radius: number;
  /** 0..1 per dab at the centre. */
  strength: number;
  mirror: boolean;
  /** Only vertices facing the view. */
  frontOnly: boolean;
}

export const DEFAULT_BRUSH: BrushSettings = { mode: 'add', radius: 0.06, strength: 0.35, mirror: true, frontOnly: true };

export interface PaintInput {
  mesh: WeldMesh;
  graph: WeldGraph;
  /** Each weld's mirror image, or null (no mirroring possible). */
  mirror: Int32Array | null;
  parts: readonly { weld: Uint32Array }[];
  bones: readonly RigBone[];
  jointOf: ReadonlyMap<string, number>;
  /** The weights as they are, by slot, and the bone of each slot; null: start from `fallback` (by joint). */
  weights: SlotWeights | null;
  table: readonly string[] | null;
  fallback: readonly JointStreams[];
  /** The skinning matrices of the pose on screen, or null (at rest). */
  mats: Float32Array | null;
}

export class PaintSession {
  readonly weights: SlotWeights;
  readonly table: string[];
  /** The weights were not stored before this stroke (it starts from the quick, nearest-bone ones). */
  readonly fresh: boolean;
  private readonly before: SlotWeights;
  private readonly changed = new Set<number>();
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array;
  private readonly bvh: BVH;
  private readonly partsOfWeld: Map<number, number[]>;

  constructor(private readonly input: PaintInput) {
    const { mesh, parts, bones } = input;
    if (input.weights && input.table) {
      this.weights = cloneWeights(input.weights);
      this.table = [...input.table];
      this.fresh = false;
    } else {
      // From the quick weights: by joint, which is by bone order, so the table is the bones.
      this.weights = newWeldWeights(mesh.pos.length / 3);
      parts.forEach((p, pi) => {
        const s = input.fallback[pi];
        for (let v = 0; v < p.weld.length; v++) {
          const w = p.weld[v];
          for (let k = 0; k < 4; k++) {
            const wt = s.weights[v * 4 + k];
            this.weights.joint[w * 4 + k] = wt > 0 ? s.indices[v * 4 + k] : -1;
            this.weights.weight[w * 4 + k] = wt > 0 ? wt : 0;
          }
        }
      });
      this.table = bones.map(b => b.id);
      this.fresh = true;
    }
    this.before = cloneWeights(this.weights);
    // The pose on screen, for picking: the weights by joint skin the weld mesh.
    if (input.mats) {
      const byJoint = cloneWeights(this.weights);
      const jointOfSlot = this.table.map(id => input.jointOf.get(id) ?? 0);
      for (let i = 0; i < byJoint.joint.length; i++) if (byJoint.joint[i] >= 0) byJoint.joint[i] = jointOfSlot[byJoint.joint[i]] ?? 0;
      const posed = skinWelds(mesh, byJoint, input.mats);
      this.pos = posed.pos; this.nrm = posed.nrm;
    } else { this.pos = mesh.pos; this.nrm = mesh.nrm; }
    this.bvh = weldBvh(this.pos, mesh.tris);
    this.partsOfWeld = new Map();
  }

  /** Where a ray (a pointer, from the camera) meets the posed model, and the weld nearest that point. */
  hit(origin: ArrayLike<number>, dir: ArrayLike<number>): { point: Vec3; weld: number } | null {
    const h = this.bvh.raycast(vec3.fromValues(origin[0], origin[1], origin[2]), vec3.fromValues(dir[0], dir[1], dir[2]));
    if (!h) return null;
    const tri = h.triangle * 3, t = this.input.mesh.tris;
    let best = t[tri], bd = Infinity;
    for (let c = 0; c < 3; c++) {
      const w = t[tri + c];
      const d = (this.pos[w * 3] - h.point[0]) ** 2 + (this.pos[w * 3 + 1] - h.point[1]) ** 2 + (this.pos[w * 3 + 2] - h.point[2]) ** 2;
      if (d < bd) { bd = d; best = w; }
    }
    return { point: [h.point[0], h.point[1], h.point[2]], weld: best };
  }

  /** The bone with the most weight at a weld (by id). */
  boneAt(weld: number): string | null {
    let best = -1, bw = 0;
    for (let k = 0; k < 4; k++) { const s = this.weights.joint[weld * 4 + k], w = this.weights.weight[weld * 4 + k]; if (s >= 0 && w > bw) { bw = w; best = s; } }
    return best >= 0 ? this.table[best] ?? null : null;
  }

  /** A slot for a bone: its own, or a new one. */
  private slotOf(id: string): number {
    const i = this.table.indexOf(id);
    if (i >= 0) return i;
    this.table.push(id);
    return this.table.length - 1;
  }

  /** One dab of `bone` at `centre`, seen from `eye`. Returns the parts whose vertices changed. */
  dab(centre: Vec3, bone: string, s: BrushSettings, eye: ArrayLike<number>): Set<number> {
    const parentOf = (id: string) => this.input.bones.find(b => b.id === id)?.parent ?? id;
    const facing = (w: number) => {
      const dx = eye[0] - this.pos[w * 3], dy = eye[1] - this.pos[w * 3 + 1], dz = eye[2] - this.pos[w * 3 + 2];
      return dx * this.nrm[w * 3] + dy * this.nrm[w * 3 + 1] + dz * this.nrm[w * 3 + 2] > 0;
    };
    const within = weldsWithin(this.pos, centre, s.radius, s.frontOnly ? facing : undefined);
    const amount = within.dist.map(d => s.strength * brushFalloff(d, s.radius));
    const dab = (welds: number[], id: string) =>
      applyDab(this.weights, welds, amount, { mode: s.mode, slot: this.slotOf(id), fallbackSlot: this.slotOf(parentOf(id)), strength: s.strength }, this.input.graph);
    const changed = dab(within.welds, bone);
    if (s.mirror && this.input.mirror) {
      const other = mirrorBoneOf(this.input.bones, bone);
      const mirrored = within.welds.map(w => this.input.mirror![w]);
      // Welds on the middle line mirror onto themselves: one dab is enough there.
      const keep = mirrored.map((m, i) => (m >= 0 && m !== within.welds[i] ? m : -1));
      const welds = keep.filter(m => m >= 0);
      const amounts = keep.map((m, i) => (m >= 0 ? amount[i] : -1)).filter(a => a >= 0);
      changed.push(...applyDab(this.weights, welds, amounts, { mode: s.mode, slot: this.slotOf(other), fallbackSlot: this.slotOf(parentOf(other)), strength: s.strength }, this.input.graph));
    }
    const parts = new Set<number>();
    for (const w of changed) { this.changed.add(w); for (const p of this.partsOf(w)) parts.add(p); }
    return parts;
  }

  private partsOf(weld: number): number[] {
    if (!this.partsOfWeld.size) this.input.parts.forEach((p, pi) => { for (const w of p.weld) { const l = this.partsOfWeld.get(w); if (!l) this.partsOfWeld.set(w, [pi]); else if (!l.includes(pi)) l.push(pi); } });
    return this.partsOfWeld.get(weld) ?? [];
  }

  /** A part's streams as the engine draws them now. */
  streams(part: number): JointStreams {
    return slotStreams([this.input.parts[part]], this.weights, this.table.map(id => this.input.jointOf.get(id) ?? -1))[0];
  }

  /** What the stroke changed, before and after; null when nothing did. */
  patch(): WeightPatch | null {
    if (!this.changed.size) return null;
    const welds = Uint32Array.from([...this.changed].sort((a, b) => a - b));
    return { welds, before: readPairs(this.before, welds), after: readPairs(this.weights, welds) };
  }
}

/** Heat colours for one bone: each vertex's u on a ramp, (0.5 + 255 w) / 256 (its weight for the bone, all slots naming it). */
export function heatUvs(parts: readonly { weld: Uint32Array }[], w: SlotWeights, table: readonly string[], bone: string): Float32Array[] {
  const of = table.map(id => id === bone);
  return parts.map(p => {
    const uvs = new Float32Array(p.weld.length * 2);
    for (let v = 0; v < p.weld.length; v++) {
      const id = p.weld[v];
      let s = 0;
      for (let k = 0; k < 4; k++) { const slot = w.joint[id * 4 + k]; if (slot >= 0 && of[slot]) s += w.weight[id * 4 + k]; }
      uvs[v * 2] = (0.5 + 255 * Math.min(1, s)) / 256;
      uvs[v * 2 + 1] = 0.5;
    }
    return uvs;
  });
}
