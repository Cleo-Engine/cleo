// Which baked occlusion map each model wears: what the GI Volumes' occlusion maps (render/gi/occlusionMaps.ts,
// part of the `gi` feature) hand the core draw path (render/modelDraw.ts) without the core importing them. Per
// node, the five numbers its per-object record carries in t6..t7 (graphics/objectData.ts): the lightmap uvs'
// scale.xy and offset.xy in the atlas, and the atlas layer + 1.

const records = new WeakMap<object, Float32Array>();
let version = 0;

export const BakedOcclusion = {
    /** Give `node` its map (`record`: sx, sy, ox, oy, layer + 1), or take it away (null). */
    set(node: object, record: ArrayLike<number> | null): void {
        if (!record) {
            if (records.delete(node)) version++;
            return;
        }
        const known = records.get(node);
        if (known && known[0] === record[0] && known[1] === record[1] && known[2] === record[2]
            && known[3] === record[3] && known[4] === record[4]) return;
        records.set(node, Float32Array.from(record as ArrayLike<number>).subarray(0, 5));
        version++;
    },
    /** `node`'s map record, or null when it has none. */
    get(node: object): Float32Array | null {
        return records.get(node) ?? null;
    },
    /** Bumped whenever an assignment changes. */
    get version(): number { return version; },
};
