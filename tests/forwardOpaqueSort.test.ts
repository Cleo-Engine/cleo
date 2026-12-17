import { describe, expect, it } from 'vitest';
import { vec3 } from 'gl-matrix';
import { ForwardOpaqueSort, orderGroupsNearFirst, type ForwardSortable } from '../src/graphics/render/forwardSort';

type Fake = ForwardSortable & { name: string; shader: string | null };

const materials: Record<string, object> = { a: { m: 'a' }, b: { m: 'b' } };
const model = (name: string, shader: string | null, material: 'a' | 'b', distance: number): Fake => ({
    name, shader,
    model: { material: materials[material] },
    getBoundingSphere: () => ({ center: vec3.fromValues(0, 0, -distance), radius: 0.5 }),
});
const eye = vec3.create();
const shaderOf = (n: Fake) => n.shader;
const names = (q: Fake[]) => q.map(n => n.name);

describe('the forward opaque sort', () => {
    it('groups by program, then material, then draws near to far', () => {
        const sort = new ForwardOpaqueSort<Fake>();
        // First-seen programs and materials get the smaller ids, as in the geometry pass.
        const queue = [
            model('pbr-a-far', 'pbr', 'a', 80),
            model('cel-a-near', 'cel', 'a', 2),
            model('pbr-b-near', 'pbr', 'b', 1),
            model('pbr-a-near', 'pbr', 'a', 3),
            model('cel-b-mid', 'cel', 'b', 20),
        ];
        sort.sort(queue, queue.length, eye, 1000, shaderOf);
        expect(names(queue)).toEqual(['pbr-a-near', 'pbr-a-far', 'pbr-b-near', 'cel-a-near', 'cel-b-mid']);
    });

    it('keeps the scene order between draws in the same depth bucket', () => {
        const sort = new ForwardOpaqueSort<Fake>();
        const queue = ['first', 'second', 'third'].map(n => model(n, 'pbr', 'a', 10));
        sort.sort(queue, queue.length, eye, 1000, shaderOf);
        expect(names(queue)).toEqual(['first', 'second', 'third']);
    });

    it('sorts only the prefix, so the selected tail stays after the regular opaques', () => {
        const sort = new ForwardOpaqueSort<Fake>();
        const queue = [model('far', 'pbr', 'a', 90), model('near', 'pbr', 'a', 1), model('selected-far', 'pbr', 'a', 500), model('selected-near', 'pbr', 'a', 0.5)];
        sort.sort(queue, 2, eye, 1000, shaderOf);
        expect(names(queue)).toEqual(['near', 'far', 'selected-far', 'selected-near']);
    });

    it('puts a draw with no program first and leaves short queues alone', () => {
        const sort = new ForwardOpaqueSort<Fake>();
        const queue = [model('drawn', 'pbr', 'a', 1), model('skipped', null, 'a', 50)];
        sort.sort(queue, queue.length, eye, 1000, shaderOf);
        expect(names(queue)).toEqual(['skipped', 'drawn']);
        const one = [model('only', 'pbr', 'a', 1)];
        sort.sort(one, 1, eye, 1000, () => { throw new Error('not keyed'); });
        expect(names(one)).toEqual(['only']);
    });

    it('reuses its records frame to frame and holds no node between frames', () => {
        const sort = new ForwardOpaqueSort<Fake>();
        for (let frame = 0; frame < 3; frame++) {
            const queue = [model('b', 'pbr', 'a', 9), model('a', 'pbr', 'a', 1)];
            sort.sort(queue, 2, eye, 1000, shaderOf);
            expect(names(queue)).toEqual(['a', 'b']);
        }
        const pool = (sort as unknown as { _pool: { node: unknown }[] })._pool;
        expect(pool.length).toBe(2);
        expect(pool.every(r => r.node === null)).toBe(true);
    });
});

describe('the instance group depth order', () => {
    it('orders whole groups by their nearest member, singletons included, and keeps ties first-seen', () => {
        const groups = new Map<number, Fake[]>([
            [10, [model('far-1', 'pbr', 'a', 60), model('far-2', 'pbr', 'a', 70)]],
            [20, [model('single-near', 'pbr', 'a', 2)]],
            [30, [model('mixed-far', 'pbr', 'a', 90), model('mixed-near', 'pbr', 'a', 5)]],
            [40, [model('tie', 'pbr', 'a', 60)]],
        ]);
        const order = [10, 20, 30, 40];
        orderGroupsNearFirst(order, groups, eye, new Map());
        expect(order).toEqual([20, 30, 10, 40]);
        // The batches themselves are untouched.
        expect(names(groups.get(30)!)).toEqual(['mixed-far', 'mixed-near']);
    });
});
