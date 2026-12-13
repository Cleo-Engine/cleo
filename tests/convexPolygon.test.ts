import { describe, it, expect } from 'vitest';
import { convexHull2D, isConvexPolygon, simplifyConvexPolygon } from '../src/core/math';

// Convex outlines as flat xy pairs: whether one is convex (a tile's collider must be), and the same outline cut down
// to a few corners (an outline read from a sprite's pixels).

const area = (p: readonly number[]) => {
    let a = 0;
    for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; a += p[i] * p[j + 1] - p[j] * p[i + 1]; }
    return a / 2;
};

describe('isConvexPolygon', () => {
    it('accepts a convex outline either way round, straight corners included', () => {
        const box = [0, 0, 1, 0, 1, 1, 0, 1];
        expect(isConvexPolygon(box)).toBe(true);
        expect(isConvexPolygon([0, 1, 1, 1, 1, 0, 0, 0])).toBe(true);
        expect(isConvexPolygon([0, 0, 0.5, 0, 1, 0, 1, 1, 0, 1])).toBe(true);
        expect(isConvexPolygon([0, 0, 1, 0, 0, 1])).toBe(true);
    });

    it('refuses a notch, a bow tie, a star that goes round twice, and too few corners', () => {
        expect(isConvexPolygon([0, 0, 0.5, 0.3, 1, 0, 0.5, 1])).toBe(false);
        expect(isConvexPolygon([0, 0, 1, 1, 1, 0, 0, 1])).toBe(false);
        const star: number[] = [];
        for (let i = 0; i < 5; i++) { const a = (i * 2 * 2 * Math.PI) / 5; star.push(Math.cos(a), Math.sin(a)); }
        expect(isConvexPolygon(star)).toBe(false);
        expect(isConvexPolygon([0, 0, 1, 0])).toBe(false);
        expect(isConvexPolygon([0, 0, 0, 0, 1, 1])).toBe(false);
    });
});

describe('simplifyConvexPolygon', () => {
    it('drops the corners that cost the least area, keeping the order', () => {
        // A box with a barely cut corner: the cut's two corners go first.
        const cut = [0, 0, 1, 0, 1, 0.99, 0.99, 1, 0, 1];
        const out = simplifyConvexPolygon(cut, 4);
        expect(out).toHaveLength(8);
        expect(isConvexPolygon(out)).toBe(true);
        expect(area(out)).toBeGreaterThan(0.98);
    });

    it('cuts a circle down to the corners asked for, never below three', () => {
        const circle: number[] = [];
        for (let i = 0; i < 64; i++) circle.push(Math.cos((i / 64) * 2 * Math.PI), Math.sin((i / 64) * 2 * Math.PI));
        const eight = simplifyConvexPolygon(circle, 8);
        expect(eight).toHaveLength(16);
        expect(isConvexPolygon(eight)).toBe(true);
        expect(area(eight)).toBeGreaterThan(2.5);
        expect(simplifyConvexPolygon(circle, 1)).toHaveLength(6);
    });

    it('works on what convexHull2D gives, once flattened', () => {
        const hull = convexHull2D([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2], [1, 0]]).flat();
        expect(isConvexPolygon(hull)).toBe(true);
        expect(simplifyConvexPolygon(hull, 8)).toEqual(hull);
    });
});
