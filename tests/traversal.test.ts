import { describe, it, expect } from 'vitest';
import { findTraversal, type TraversalWorld } from '../src/core/control/traversal';

// What a character finds in front of it to go over, measured by casts through the world: a hurdle to hop, a wall to
// vault, a ledge to climb onto, and what it leaves alone (a step, a wall too high, one met too obliquely). The world
// here is boxes on a floor, cast against exactly.

type Box = [number, number, number, number, number, number];   // min x, y, z, max x, y, z
const FLOOR: Box = [-50, -0.3, -50, 50, 0, 50];
const BODY = { id: 'me' } as never;

function world(boxes: Box[], floors: Box[] = [FLOOR]): TraversalWorld {
    return {
        raycast(from, to) {
            const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
            const len = Math.hypot(d[0], d[1], d[2]);
            let best: { t: number; axis: number; sign: number } | null = null;
            for (const b of [...floors, ...boxes]) {
                let t0 = 0, t1 = 1, axis = -1, sign = 0;
                let inside = true;
                for (let a = 0; a < 3; a++) {
                    if (Math.abs(d[a]) < 1e-12) { if (from[a] < b[a] || from[a] > b[a + 3]) { t0 = 2; break; } continue; }
                    let n = (b[a] - from[a]) / d[a], f = (b[a + 3] - from[a]) / d[a];
                    const s = n < f ? -1 : 1;
                    if (n > f) [n, f] = [f, n];
                    if (n > t0) { t0 = n; axis = a; sign = s; inside = false; }
                    t1 = Math.min(t1, f);
                }
                if (inside || axis < 0 || t0 > t1 || t0 > 1) continue;
                if (!best || t0 < best.t) best = { t: t0, axis, sign };
            }
            if (!best) return null;
            const normal = [0, 0, 0] as [number, number, number];
            normal[best.axis] = best.sign;
            const point = [from[0] + d[0] * best.t, from[1] + d[1] * best.t, from[2] + d[2] * best.t];
            return { point, normal, distance: best.t * len, body: {} as never, node: null } as never;
        },
    };
}

const at = (z = 0, speed = 0, direction: [number, number] = [0, 1]) => ({ position: [0, 0, z], direction, body: BODY, speed });

describe('finding something to go over', () => {
    it('hops a hurdle, vaults a wall and climbs onto a ledge, by its height and depth', () => {
        const hurdle = findTraversal(world([[-1.5, 0, 1, 1.5, 0.45, 1.2]]), at());
        expect(hurdle?.kind).toBe('hop');
        expect(hurdle?.target.height).toBeCloseTo(0.45, 2);
        expect(hurdle?.target.depth).toBeCloseTo(0.15, 1);
        expect(hurdle?.target.land).toBeCloseTo(0, 2);
        expect(hurdle?.distance).toBeCloseTo(1, 2);
        expect(hurdle?.inReach).toBe(true);
        const wall = findTraversal(world([[-1.5, 0, 1, 1.5, 1, 1.4]]), at());
        expect(wall?.kind).toBe('vault');
        expect(wall?.target.height).toBeCloseTo(1, 2);
        expect(wall?.target.yaw).toBeCloseTo(0, 3);
        const ledge = findTraversal(world([[-1.5, 0, 1, 1.5, 0.8, 4]]), at());
        expect(ledge?.kind).toBe('mantle');
        expect(ledge?.target.height).toBeCloseTo(0.8, 2);
        expect(ledge?.target.depth).toBeGreaterThanOrEqual(1.9);
        // On far enough to stand, short of nothing: the contact's stand-off plus how far onto it it climbs.
        expect(ledge?.target.after).toBeGreaterThan(0.6);
        // The hips stand off the face as the hands meet the top.
        expect(ledge?.target.distance).toBeCloseTo(1 - 0.4, 2);
    });

    it('vaults a wall onto lower ground beyond, and climbs onto one with no ground beyond to land on', () => {
        const wall: Box = [-1.5, 0, 1, 1.5, 1, 1.4];
        const lower = findTraversal(world([wall], [[-50, -0.3, -50, 50, 0, 1.4], [-50, -1, 1.4, 50, -0.6, 50]]), at());
        expect(lower?.kind).toBe('vault');
        expect(lower?.target.land).toBeCloseTo(-0.6, 2);
        const deep = findTraversal(world([[-1.5, 0, 1, 1.5, 1, 1.8]], [[-50, -0.3, -50, 50, 0, 1]]), at());
        expect(deep?.kind).toBe('mantle');
        expect(deep?.target.land).toBeUndefined();
        // Up onto it, short of its far edge.
        expect(deep!.target.after!).toBeLessThan(0.4 + 0.8);
    });

    it('looks further ahead the faster it goes, and says when what it found is not yet in reach', () => {
        const boxes: Box[] = [[-1.5, 0, 3, 1.5, 1, 3.4]];
        expect(findTraversal(world(boxes), at())).toBeNull();
        // At 4 m/s it looks half a second further: the wall 3 m on is in reach.
        const running = findTraversal(world(boxes), at(0, 4));
        expect(running?.kind).toBe('vault');
        expect(running?.inReach).toBe(true);
        // Looking further still (a Jump held for it), standing: found, but not yet in reach.
        expect(findTraversal(world(boxes), at(0, 0), {}, 2)?.inReach).toBe(false);
        expect(findTraversal(world(boxes), at(1.8))?.inReach).toBe(true);
    });

    it('leaves alone a step, a wall too high, and one met too far off square', () => {
        expect(findTraversal(world([[-1.5, 0, 1, 1.5, 0.2, 1.4]]), at())).toBeNull();
        expect(findTraversal(world([[-1.5, 0, 1, 1.5, 3, 1.4]]), at())).toBeNull();
        const s = Math.sin(70 * Math.PI / 180), c = Math.cos(70 * Math.PI / 180);
        expect(findTraversal(world([[-5, 0, 1, 5, 1, 1.4]]), at(0, 0, [s, c]))).toBeNull();
        // At 40 degrees off square it still goes over, the slant said.
        const s2 = Math.sin(40 * Math.PI / 180), c2 = Math.cos(40 * Math.PI / 180);
        const oblique = findTraversal(world([[-5, 0, 1, 5, 1, 1.4]]), at(0, 0, [s2, c2]));
        expect(oblique?.kind).toBe('vault');
        expect(Math.abs(oblique!.target.slant!)).toBeCloseTo(40, 0);
    });

    it('leaves out its own body', () => {
        const mine = { id: 'mine' } as never;
        const w: TraversalWorld = {
            raycast: (from, to, o) => (o?.ignore === mine ? world([[-1.5, 0, 1, 1.5, 1, 1.4]]).raycast(from, to, o) : null),
        };
        expect(findTraversal(w, { ...at(), body: mine })?.kind).toBe('vault');
    });
});
