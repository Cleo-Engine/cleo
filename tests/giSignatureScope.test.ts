import { describe, expect, it } from 'vitest';
import { mat4 } from 'gl-matrix';
import { InstanceSetHash, foliageInReach, inReach, instancesInReach, reachBox, type FoliageInstances } from '../src/graphics/render/gi/giSignatureScope';

const STRIDE = 8;

/** Instanced-model records (x, y, z, qx, qy, qz, qw, scale) for these positions. */
function records(positions: [number, number, number][]): Float32Array {
    const out = new Float32Array(positions.length * STRIDE);
    positions.forEach((p, i) => out.set([p[0], p[1], p[2], 0, 0, 0, 1, 1], i * STRIDE));
    return out;
}

/** A foliage layer over these plants (x, y, z, yaw, scale), queried as terrain/foliage.ts does. */
function layer(plants: [number, number, number, number, number][]): FoliageInstances {
    return {
        count: plants.length,
        forEachInstanceNear(x, z, radius, cb) {
            plants.forEach((p, i) => { if ((p[0] - x) ** 2 + (p[2] - z) ** 2 <= radius * radius) cb(i, p[0], p[1], p[2], p[3], p[4]); });
        },
    };
}

describe('GI signature scoped to a volume\'s reach', () => {
    const reach = reachBox({ min: [0, 0, 0], max: [10, 4, 10] }, 5);

    it('grows the volume\'s box by the reach on every side', () => {
        expect(reach).toEqual({ min: [-5, -5, -5], max: [15, 9, 15] });
        expect(inReach(reach, 14, 0, -4)).toBe(true);
        expect(inReach(reach, 16, 0, 0)).toBe(false);
    });

    it('hashes a set of instances the same in any order, and tells a moved one', () => {
        const a = new InstanceSetHash().add([1, 2, 3]).add([4, 5, 6]);
        const b = new InstanceSetHash().add([4, 5, 6]).add([1, 2, 3]);
        expect(a.value).toEqual(b.value);
        const moved = new InstanceSetHash().add([1, 2, 3]).add([4, 5, 6.01]);
        expect(moved.value).not.toEqual(a.value);
        // Below the 1e-4 quantum is float noise, not a move.
        expect(new InstanceSetHash().add([1, 2, 3.000001]).add([4, 5, 6]).value).toEqual(a.value);
    });

    it('counts only an Instanced Model\'s instances in reach, through its transform', () => {
        const near = records([[2, 0, 2], [8, 0, 3]]);
        const both = records([[2, 0, 2], [8, 0, 3], [500, 0, 500]]);
        const id = mat4.create();
        const inNear = instancesInReach(near, 2, STRIDE, id, reach);
        expect(inNear.count).toBe(2);
        // A prop placed across the map changes nothing here.
        expect(instancesInReach(both, 3, STRIDE, id, reach).value).toEqual(inNear.value);
        // Moving the node moves its instances out of reach.
        const away = mat4.fromTranslation(mat4.create(), [1000, 0, 0]);
        expect(instancesInReach(near, 2, STRIDE, away, reach).count).toBe(0);
        // The order instances are stored in does not matter.
        expect(instancesInReach(records([[8, 0, 3], [2, 0, 2]]), 2, STRIDE, id, reach).value).toEqual(inNear.value);
        // A turned or scaled instance is a change the capture sees.
        const turned = near.slice();
        turned[STRIDE + 7] = 2;
        expect(instancesInReach(turned, 2, STRIDE, id, reach).value).not.toEqual(inNear.value);
    });

    it('counts only a foliage layer\'s plants in reach', () => {
        const here = layer([[1, 0, 1, 0.5, 1], [9, 0, 9, 1, 1.2]]);
        const elsewhereToo = layer([[1, 0, 1, 0.5, 1], [9, 0, 9, 1, 1.2], [300, 0, 300, 0, 1], [-200, 0, 40, 2, 1]]);
        const inHere = foliageInReach(here, reach);
        expect(inHere.count).toBe(2);
        expect(foliageInReach(elsewhereToo, reach).value).toEqual(inHere.value);
        // A plant painted in reach is a change.
        expect(foliageInReach(layer([[1, 0, 1, 0.5, 1], [9, 0, 9, 1, 1.2], [3, 0, 3, 0, 1]]), reach).value).not.toEqual(inHere.value);
        // Above the reach (a corner of the disc the query uses, outside the box) is not counted.
        expect(foliageInReach(layer([[15, 30, 15, 0, 1]]), reach).count).toBe(0);
        expect(foliageInReach(layer([]), reach).count).toBe(0);
    });
});
