// Which baked maps each model wears: what the GI Volumes' baked maps (render/gi/occlusionMaps.ts, part of the `gi`
// feature) hand the core draw path (render/modelDraw.ts) without the core importing them. Per node, the numbers its
// per-object record carries (graphics/objectData.ts):
//   0..3  the lightmap uvs' scale.xy and offset.xy in the OCCLUSION atlas (t6)
//   4     the occlusion atlas layer + 1 (t7.x)
//   5..6  the lightmap uvs' offset.xy in the LIGHTING atlas, whose scale is the occlusion one (t7.yz), when it has one
//   7     the lighting atlas layer + 1, 0 without (t7.w)
//   8     the baked light's multiplier, the volume's intensity (t4.w)

/** Floats a record holds. */
export const BAKED_RECORD_FLOATS = 9;

const records = new WeakMap<object, Float32Array>();
let version = 0;

export const BakedOcclusion = {
    /** Give `node` its maps (`record`, see the file comment; 5 floats for occlusion alone), or take them away (null). */
    set(node: object, record: ArrayLike<number> | null): void {
        if (!record) {
            if (records.delete(node)) version++;
            return;
        }
        const next = new Float32Array(BAKED_RECORD_FLOATS);
        for (let i = 0; i < Math.min(record.length, BAKED_RECORD_FLOATS); i++) next[i] = record[i];
        const known = records.get(node);
        if (known && known.every((v, i) => v === next[i])) return;
        records.set(node, next);
        version++;
    },
    /** `node`'s map record, or null when it has none. */
    get(node: object): Float32Array | null {
        return records.get(node) ?? null;
    },
    /** Bumped whenever an assignment changes. */
    get version(): number { return version; },
};
