// LOD groups drawn as their octahedral impostor (core/scene/nodes/lodGroupNode.ts `impostor`): a placed model
// past its impostor distance, which shows none of its mesh levels. They are drawn the way a foliage layer draws
// its far plants (render/foliage.ts `_drawOctahedralImpostors`, geometryFoliageImpostor.wgsl), batched by the
// atlas they share, one instance matrix each. Pure: the packing and the per-batch look, without a GPU.

import type { LodGroupNode, LodImpostor } from '../../core/scene/nodes/lodGroupNode';
import { ModelNode } from '../../core/scene/nodes/modelNode';
import type { Node } from '../../core/scene/nodes/node';

/** One batch's key: groups drawing the same atlas, captured the same way, share one instanced draw. */
export function lodImpostorKey(imp: LodImpostor): string {
    const { frames, radius, center } = imp.info;
    return `${imp.textureId}|${imp.normalId}|${frames}|${radius}|${center[0]},${center[1]},${center[2]}`;
}

/** What a batch of impostors draws with besides the atlas: the coarsest level's look, as a foliage layer has it. */
export interface LodImpostorLook {
    /** The highest leaf translucency among the coarsest level's materials. */
    translucency: number;
    /** The highest wet response and snow cover among them, 0..1. */
    wet: number;
    snow: number;
    /** Half the coarsest level's mean horizontal span (model units), at most the capture radius; 0 unknown. */
    crown: number;
}

/** The look of `group`'s impostor, from its last level (the one the impostor replaces). */
export function lodImpostorLook(group: Pick<LodGroupNode, 'children' | 'impostor'>): LodImpostorLook {
    const level = group.children[group.children.length - 1] as Node | undefined;
    let translucency = 0, wet = 0, snow = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const visit = (node: Node) => {
        if (node instanceof ModelNode && node.model) {
            for (const m of node.model.materials) {
                translucency = Math.max(translucency, Number(m.properties.get('translucency') ?? 0) || 0);
                wet = Math.max(wet, Number(m.properties.get('wetResponse') ?? 0) || 0);
                snow = Math.max(snow, Number(m.properties.get('snowCover') ?? 0) || 0);
            }
            const b = node.model.geometry?.boundingBox;
            if (b) {
                minX = Math.min(minX, b.min[0]); maxX = Math.max(maxX, b.max[0]);
                minZ = Math.min(minZ, b.min[2]); maxZ = Math.max(maxZ, b.max[2]);
            }
        }
        for (const child of node.children) visit(child as Node);
    };
    if (level) visit(level);
    let crown = maxX > minX && maxZ > minZ ? ((maxX - minX) + (maxZ - minZ)) / 4 : 0;
    const cap = group.impostor?.info.radius;
    if (cap && cap > 0) crown = Math.min(crown, cap);
    return { translucency, wet: Math.min(1, wet), snow: Math.min(1, snow), crown };
}

/** A group to draw: its impostor and the matrix its level-0 subtree (where the atlas was captured) sits at. */
export interface LodImpostorInstance {
    impostor: LodImpostor;
    /** Column-major 4x4. */
    matrix: ArrayLike<number>;
}

export interface LodImpostorPack {
    impostor: LodImpostor;
    /** `count` column-major matrices, back to back. */
    matrices: Float32Array;
    count: number;
}

/** Instances by batch key, in first-seen order, each batch's matrices packed back to back. */
export function packLodImpostors(instances: Iterable<LodImpostorInstance>): Map<string, LodImpostorPack> {
    const lists = new Map<string, { impostor: LodImpostor; mats: ArrayLike<number>[] }>();
    for (const inst of instances) {
        const key = lodImpostorKey(inst.impostor);
        let list = lists.get(key);
        if (!list) lists.set(key, list = { impostor: inst.impostor, mats: [] });
        list.mats.push(inst.matrix);
    }
    const out = new Map<string, LodImpostorPack>();
    for (const [key, { impostor, mats }] of lists) {
        const matrices = new Float32Array(mats.length * 16);
        mats.forEach((m, i) => { for (let k = 0; k < 16; k++) matrices[i * 16 + k] = m[k]; });
        out.set(key, { impostor, matrices, count: mats.length });
    }
    return out;
}

/** Whether two packed matrix runs hold the same numbers (an unchanged batch is not uploaded again). */
export function sameMatrices(a: Float32Array | null, b: Float32Array): boolean {
    if (!a || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
