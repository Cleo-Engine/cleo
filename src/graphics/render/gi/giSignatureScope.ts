/**
 * The SCOPED parts of a GI bake's geometry signature (giBakeFormat.ts SCOPED SIGNATURE): what of the Instanced Models
 * and the landscape's plants lies within a volume's reach, hashed so that nothing outside it -- a prop placed across
 * the map, a meadow painted elsewhere -- makes the bake stale, and so that the order instances happen to be stored in
 * (an erase elsewhere reorders them) does not either. Pure: no GPU, no node classes (duck-typed), tested on its own.
 */

/** A world-space box: the volume's own, grown by how far its rays reach. */
export interface ReachBox {
    min: [number, number, number];
    max: [number, number, number];
}

/** The box `box` grown by `reach` metres on every side. */
export function reachBox(box: { min: ArrayLike<number>; max: ArrayLike<number> }, reach: number): ReachBox {
    return {
        min: [box.min[0] - reach, box.min[1] - reach, box.min[2] - reach],
        max: [box.max[0] + reach, box.max[1] + reach, box.max[2] + reach],
    };
}

export function inReach(b: ReachBox, x: number, y: number, z: number): boolean {
    return x >= b.min[0] && x <= b.max[0] && y >= b.min[1] && y <= b.max[1] && z >= b.min[2] && z <= b.max[2];
}

/**
 * An order-independent hash of a set of instances: each one's numbers (quantized to 1e-4, as GiSignature does) hashed
 * on its own, the hashes then summed and xor-ed with the count. The same instances in any order hash the same.
 */
export class InstanceSetHash {
    public count = 0;
    private _sum = 0;
    private _xor = 0;

    public add(values: ArrayLike<number>): this {
        let h = 0x811c9dc5;
        for (let i = 0; i < values.length; i++) {
            const v = values[i];
            const q = Number.isFinite(v) ? Math.round(v * 1e4) : 0;
            const lo = q | 0, hi = Math.floor(q / 4294967296) | 0;
            h = Math.imul(h ^ lo, 0x01000193) >>> 0;
            h = Math.imul(h ^ hi, 0x01000193) >>> 0;
        }
        // One more round so instances whose numbers differ in one place do not cancel in the sum.
        h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
        this._sum = (this._sum + h) >>> 0;
        this._xor = (this._xor ^ Math.imul(h, 0x9e3779b1)) >>> 0;
        this.count++;
        return this;
    }

    /** count, sum, xor: what goes into the signature. */
    public get value(): [number, number, number] { return [this.count, this._sum, this._xor]; }
}

/**
 * An Instanced Model's instances whose world pivot is within `reach`: each one's world position, and its own rotation
 * and scale. `records` are the node's (InstancedModelNode.getRecords: position 3, rotation quaternion 4, scale 1, in
 * its own space), `world` its world transform.
 */
export function instancesInReach(records: ArrayLike<number>, count: number, stride: number, world: ArrayLike<number>,
                                 reach: ReachBox): InstanceSetHash {
    const set = new InstanceSetHash();
    const m = world;
    const one = new Array<number>(3 + Math.max(0, stride - 3)).fill(0);
    for (let i = 0; i < count; i++) {
        const b = i * stride;
        const lx = records[b], ly = records[b + 1], lz = records[b + 2];
        const x = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
        const y = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
        const z = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
        if (!inReach(reach, x, y, z)) continue;
        one[0] = x; one[1] = y; one[2] = z;
        for (let k = 3; k < stride; k++) one[k] = records[b + k];
        set.add(one);
    }
    return set;
}

/** What `foliageInReach` needs of a foliage layer (terrain/foliage.ts FoliageLayer). */
export interface FoliageInstances {
    readonly count: number;
    forEachInstanceNear(x: number, z: number, radius: number,
                        cb: (index: number, ix: number, iy: number, iz: number, yaw: number, scale: number) => void): void;
}

/** A foliage layer's plants whose base is within `reach` (world space, as the layer keeps them): position, yaw, scale. */
export function foliageInReach(layer: FoliageInstances, reach: ReachBox): InstanceSetHash {
    const set = new InstanceSetHash();
    if (!(layer.count > 0)) return set;
    // The disc round the box's footprint, then the box itself.
    const cx = (reach.min[0] + reach.max[0]) / 2, cz = (reach.min[2] + reach.max[2]) / 2;
    const radius = Math.hypot(reach.max[0] - reach.min[0], reach.max[2] - reach.min[2]) / 2;
    const one = [0, 0, 0, 0, 0];
    layer.forEachInstanceNear(cx, cz, radius, (_i, x, y, z, yaw, scale) => {
        if (!inReach(reach, x, y, z)) return;
        one[0] = x; one[1] = y; one[2] = z; one[3] = yaw; one[4] = scale;
        set.add(one);
    });
    return set;
}
