import { describe, expect, it } from 'vitest';
import { mat4 } from 'gl-matrix';
import { capSpriteScreenSize, clampSpriteScreenSize, planIconStacks, ICON_STACK_MIN, type StackedScreenIcon } from '../src/graphics/render/sprites2d';
import { fanOutScreenIcons, screenIconGroups, screenSizeClampFactor } from '../src/core/math';
import { Camera } from '../src/core/camera';

/**
 * SpriteNode.maxScreenSize, the cap on how tall a sprite draws (Studio's viewport icons, 0.5 m
 * billboards from a small raster that blurred when the camera came close). The renderer shrinks the
 * quad's model matrix once it would draw taller than the cap, in perspective by view depth and in
 * orthographic by the view's height, so a 2D zoom is capped too.
 */

const cap = (camera: Camera, m: mat4, maxCssPx: number, cssHeight = 1000) => {
    capSpriteScreenSize(m, maxCssPx, camera, cssHeight);
    return Math.hypot(m[4], m[5], m[6]);
};

/** A 0.5 m quad `distance` in front of a camera at the origin looking down -Z. */
const quadAt = (distance: number) => {
    const m = mat4.create();
    mat4.translate(m, m, [0, 0, -distance]);
    mat4.scale(m, m, [0.5, 0.5, 0.5]);
    return m;
};

const pixelsTall = (worldHeight: number, distance: number, fov = 60, cssHeight = 1000) =>
    worldHeight * cssHeight / (2 * distance * Math.tan(fov * Math.PI / 360));

describe('sprite screen-size cap', () => {
    const perspective = () => new Camera({ type: 'perspective', fov: 60, near: 0.1, far: 1000 });

    it('leaves a sprite drawn smaller than the cap alone', () => {
        // 0.5 m at 20 m with fov 60 on a 1000 px view is about 22 px.
        expect(cap(perspective(), quadAt(20), 64)).toBeCloseTo(0.5, 6);
    });

    it('shrinks a close sprite to exactly the cap', () => {
        const height = cap(perspective(), quadAt(1), 64);
        expect(height).toBeLessThan(0.5);
        expect(pixelsTall(height, 1)).toBeCloseTo(64, 3);
    });

    it('keeps the position, only the 3×3 scales', () => {
        const m = quadAt(1);
        cap(perspective(), m, 64);
        expect([m[12], m[13], m[14], m[15]]).toEqual([0, 0, -1, 1]);
    });

    it('caps an orthographic view by its height, so zooming in 2D stops growing it', () => {
        const ortho = new Camera({ type: 'orthographic', left: -1, right: 1, top: 1, bottom: -1, near: 0.1, far: 100 });
        // 0.5 m of a 2 m tall view on 1000 px is 250 px: capped to 64 px, i.e. 0.128 m.
        expect(cap(ortho, quadAt(5), 64)).toBeCloseTo(0.128, 6);
    });

    it('does nothing without a measurable canvas', () => {
        expect(cap(perspective(), quadAt(1), 64, 0)).toBeCloseTo(0.5, 6);
    });
});

// SpriteNode.minScreenSize: Studio's viewport icons stay readable across a whole scene, however far away.
describe('sprite screen-size floor', () => {
    const perspective = () => new Camera({ type: 'perspective', fov: 60, near: 0.1, far: 1000 });
    const clamp = (camera: Camera, m: mat4, min: number, max: number, cssHeight = 1000) => {
        clampSpriteScreenSize(m, min, max, camera, cssHeight);
        return Math.hypot(m[4], m[5], m[6]);
    };

    it('grows a far sprite to exactly the floor, keeping where it stands', () => {
        const m = quadAt(200);
        const height = clamp(perspective(), m, 24, 64);
        expect(height).toBeGreaterThan(0.5);
        expect(pixelsTall(height, 200)).toBeCloseTo(24, 3);
        expect([m[12], m[13], m[14]]).toEqual([0, 0, -200]);
    });

    it('leaves one between the floor and the cap alone, and still caps a close one', () => {
        expect(clamp(perspective(), quadAt(20), 16, 64)).toBeCloseTo(0.5, 6);      // about 22 px
        expect(pixelsTall(clamp(perspective(), quadAt(1), 24, 64), 1)).toBeCloseTo(64, 3);
    });

    it('floors an orthographic view by its height', () => {
        const ortho = new Camera({ type: 'orthographic', left: -100, right: 100, top: 100, bottom: -100, near: 0.1, far: 100 });
        // 0.5 m of a 200 m tall view on 1000 px is 2.5 px: floored to 24 px, 4.8 m.
        expect(clamp(ortho, quadAt(5), 24, 64)).toBeCloseTo(4.8, 6);
    });

    it('is a plain factor in core/math', () => {
        expect(screenSizeClampFactor(10, 24, 64)).toBeCloseTo(2.4);
        expect(screenSizeClampFactor(128, 24, 64)).toBeCloseTo(0.5);
        expect(screenSizeClampFactor(40, 24, 64)).toBe(1);
        expect(screenSizeClampFactor(10, 0, 64)).toBe(1);
        expect(screenSizeClampFactor(0, 24, 64)).toBe(1);
    });
});

// Icons on one spot (a scene's environment nodes, all at the origin) spread into a row, each clickable.
describe('fanning out icons on one spot', () => {
    it('leaves icons apart from each other where they are', () => {
        const shift = fanOutScreenIcons([{ x: 0, y: 0, size: 24 }, { x: 100, y: 0, size: 24 }], 4);
        expect([...shift]).toEqual([0, 0, 0, 0]);
    });

    it('lays a group out as a centred row, in the order given', () => {
        const at = { x: 500, y: 300, size: 24 };
        const shift = fanOutScreenIcons([at, { ...at }, { ...at }, { x: 900, y: 50, size: 24 }], 4);
        // Three 24 px icons 4 px apart: 80 px wide, centred on 500.
        expect([shift[0], shift[2], shift[4]]).toEqual([-28, 0, 28]);
        expect([shift[1], shift[3], shift[5]]).toEqual([0, 0, 0]);
        expect([shift[6], shift[7]]).toEqual([0, 0]);
    });

    it('wraps a crowd into a block where it stands, not a row across the view', () => {
        const crowd = Array.from({ length: 12 }, (_, i) => ({ x: 400 + i * 3, y: 200, size: 28 }));
        const shift = fanOutScreenIcons(crowd, 4);
        const placed = crowd.map((c, i) => [c.x + shift[2 * i], c.y + shift[2 * i + 1]]);
        // ceil(sqrt(24)) = 5 columns, so three rows: 5, 5 and a short last row of 2.
        const perRow = new Map<number, number>();
        for (const p of placed) perRow.set(Math.round(p[1]), (perRow.get(Math.round(p[1])) ?? 0) + 1);
        expect([...perRow.values()]).toEqual([5, 5, 2]);
        // Every icon on its own cell, the block about the crowd's centre.
        expect(new Set(placed.map(p => p.join(','))).size).toBe(12);
        const ys = placed.map(p => p[1]), xs = placed.map(p => p[0]);
        expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(200, 6);
        expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(416.5, 6);
    });

    it('merges two crowds whose blocks would overlap, so no icon covers another', () => {
        const a = Array.from({ length: 6 }, () => ({ x: 300, y: 200, size: 28 }));
        const b = Array.from({ length: 6 }, () => ({ x: 340, y: 210, size: 28 }));
        const all = [...a, ...b];
        const shift = fanOutScreenIcons(all, 4);
        const placed = all.map((c, i) => [c.x + shift[2 * i], c.y + shift[2 * i + 1]]);
        for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++)
            expect(Math.abs(placed[i][0] - placed[j][0]) >= 28 || Math.abs(placed[i][1] - placed[j][1]) >= 28, `${i} ${j}`).toBe(true);
    });

    it('groups icons that merely overlap, through a chain of them, around their mean centre', () => {
        const shift = fanOutScreenIcons([{ x: 0, y: 0, size: 20 }, { x: 10, y: 4, size: 20 }, { x: 20, y: 8, size: 20 }], 0);
        const placed = [0, 1, 2].map(i => [i * 10 + shift[2 * i], i * 4 + shift[2 * i + 1]]);
        expect(placed).toEqual([[-10, 4], [10, 4], [30, 4]]);
    });
});

// A crowd of three or more icons on one spot is one "+n" badge until the pointer is on it; then it fans out, and
// folds back once the pointer leaves the block it fanned out into.
describe('crowds of icons collapse into a badge', () => {
    const crowdAt = (x: number, y: number, n: number, from = 0): StackedScreenIcon[] =>
        Array.from({ length: n }, (_, i) => ({ x, y, size: 28, depth: 10 + i, key: `n${String(from + i).padStart(2, '0')}` }));
    const plan = (icons: StackedScreenIcon[], pointer: { x: number; y: number } | null, open: string | null = null) =>
        planIconStacks(icons, screenIconGroups(icons, 4), pointer, open, count => count >= ICON_STACK_MIN);

    it('groups every icon exactly once, a lone one on its own', () => {
        const icons = [...crowdAt(100, 100, 3), { x: 600, y: 100, size: 28, depth: 5, key: 'z' }];
        const groups = screenIconGroups(icons, 4);
        expect(groups.map(g => g.length).sort()).toEqual([1, 3]);
        expect(groups.flat().sort()).toEqual([0, 1, 2, 3]);
    });

    it('fans out only the groups it is given', () => {
        const icons = crowdAt(100, 100, 3);
        expect([...fanOutScreenIcons(icons, 4, undefined, [])]).toEqual([0, 0, 0, 0, 0, 0]);
        expect(fanOutScreenIcons(icons, 4, undefined, [[0, 1, 2]])[0]).toBe(-32);
    });

    it("collapses three or more into one badge at their centre, drawn at the nearest one's depth", () => {
        const icons = crowdAt(200, 150, 4);
        const { stacks, fanned, open } = plan(icons, null);
        expect(stacks).toHaveLength(1);
        expect(stacks[0]).toMatchObject({ members: [0, 1, 2, 3], x: 200, y: 150, size: 28, lead: 0 });
        expect(fanned).toEqual([]);
        expect(open).toBeNull();
    });

    it('still fans out a pair, and a crowd it has no badge for', () => {
        const pair = crowdAt(200, 150, 2);
        expect(plan(pair, null).fanned).toEqual([[0, 1]]);
        const icons = crowdAt(200, 150, 5);
        const none = planIconStacks(icons, screenIconGroups(icons, 4), null, null, () => false);
        expect(none.stacks).toEqual([]);
        expect(none.fanned).toEqual([[0, 1, 2, 3, 4]]);
    });

    it('opens the badge under the pointer, by the smallest owner id in it', () => {
        const icons = [...crowdAt(200, 150, 4, 10), ...crowdAt(700, 150, 3, 0)];
        const { stacks, fanned, open } = plan(icons, { x: 205, y: 145 });
        expect(open).toBe('n10');
        expect(fanned).toEqual([[0, 1, 2, 3]]);
        expect(stacks.map(s => s.members)).toEqual([[4, 5, 6]]);
    });

    it('keeps it open while the pointer is over the fanned-out block, and folds it once the pointer leaves', () => {
        const icons = crowdAt(200, 150, 4);
        // Four 28 px icons 4 px apart: a 128 px row centred on 200, so its last icon stands at 248.
        const onLast = plan(icons, { x: 248, y: 150 }, 'n00');
        expect(onLast.open).toBe('n00');
        expect(onLast.stacks).toEqual([]);
        // Past the row and its padding: closed now, collapsed again next frame.
        expect(plan(icons, { x: 290, y: 150 }, 'n00').open).toBeNull();
        expect(plan(icons, null, 'n00').open).toBeNull();
        expect(plan(icons, { x: 290, y: 150 }, null).stacks).toHaveLength(1);
    });
});
