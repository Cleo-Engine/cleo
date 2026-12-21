import { vec3 } from 'gl-matrix';
import { DrawSortKeys } from '../shaderOptimizer/drawSort';

/** What the sort reads of a forward model: its bounds and the material its first submesh draws with. */
export interface ForwardSortable {
    getBoundingSphere(): { center: vec3; radius: number };
    readonly model: { readonly material: object };
}

interface Record_<T> { node: T; key: number; index: number }

/**
 * The forward pipeline's opaque order (render/forwardPass.ts): program, then material, then near to far, as the
 * geometry pass orders the G-buffer (shaderOptimizer/drawSort.ts). Sorts a prefix of a queue in place, so a tail
 * the caller appends after the regular opaques (the selected models) keeps its place. Stable: equal keys keep the
 * scene's order. Records are reused across frames.
 */
export class ForwardOpaqueSort<T extends ForwardSortable> {
    private readonly _keys = new DrawSortKeys();
    private readonly _pool: Record_<T>[] = [];
    private readonly _list: Record_<T>[] = [];

    /**
     * Order `queue[0 .. count)`. `shaderOf` is the program the draw will use, the same function the draw calls,
     * so a node is keyed by the variant it actually binds (skinned, parallax, extras); null sorts it first, as
     * nothing (it draws nothing).
     */
    public sort(queue: T[], count: number, eye: vec3, far: number, shaderOf: (node: T) => string | null): void {
        const n = Math.min(count, queue.length);
        if (n < 2) return;
        const list = this._list;
        list.length = 0;
        for (let i = 0; i < n; i++) {
            const node = queue[i];
            let record = this._pool[i];
            if (!record) { record = { node, key: 0, index: 0 }; this._pool.push(record); }
            const shader = shaderOf(node);
            const s = node.getBoundingSphere();
            const depth = Math.max(0, vec3.distance(eye, s.center) - s.radius);
            record.node = node;
            record.index = i;
            record.key = shader === null ? -1 : this._keys.key(shader, node.model.material, depth, far);
            list.push(record);
        }
        list.sort(ForwardOpaqueSort._byKey);
        for (let i = 0; i < n; i++) queue[i] = list[i].node;
        // Nothing held past the frame: the pool keeps its records, not the nodes in them.
        for (let i = 0; i < n; i++) (list[i] as { node: T | null }).node = null;
        list.length = 0;
    }

    private static _byKey(a: Record_<unknown>, b: Record_<unknown>): number {
        return a.key - b.key || a.index - b.index;
    }
}

/**
 * The deferred instancing experiment (render/geometryPass.ts): reorder intact instance groups, singletons included,
 * by their nearest member, nearest group first. Batches stay whole; only the order between them changes. Stable:
 * groups at the same distance keep their first-seen order. `depths` is scratch the caller keeps.
 */
export function orderGroupsNearFirst<T extends { getBoundingSphere(): { center: vec3; radius: number } }>(
    order: number[], groups: ReadonlyMap<number, readonly T[]>, eye: vec3, depths: Map<number, number>): void {
    if (order.length < 2) return;
    depths.clear();
    for (const key of order) {
        let nearest = Infinity;
        for (const node of groups.get(key) ?? []) {
            const s = node.getBoundingSphere();
            nearest = Math.min(nearest, Math.max(0, vec3.distance(eye, s.center) - s.radius));
        }
        depths.set(key, nearest);
    }
    // Array.prototype.sort is stable, so equal depths keep their first-seen order.
    order.sort((a, b) => depths.get(a)! - depths.get(b)!);
}
