import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/features';
import { vec3 } from 'gl-matrix';
import { Scene } from '../src/core/scene/scene';
import { SplatNode } from '../src/core/scene/nodes/splatNode';
import { setPayloadResolver, resetPayloadSources, memoryPayloadSource } from '../src/core/assets/payloadSources';
import {
    toHalf, fromHalf, covarianceOf, transformCovariance, partLayout, shCoefficients, shTexels, splatTree, isSplatsHeader,
    isOldSplatsHeader, SPLATS_VERSION, SPLAT_PAGE, IDENTITY_BASIS, type SplatsHeader,
} from '../src/splats/container';
import { sortSplatSets, sortScratch } from '../src/splats/sort';
import { selectSplatNodes, projectedCell } from '../src/splats/lod';
import { SplatSorter } from '../src/splats/sorter';
import { evaluateSh, shBasisFunctions, dcToColor, colorToDc, bandOf } from '../src/splats/sh';
import { SplatStream, SPLATS_PAYLOAD } from '../src/splats/stream';

// The Gaussian Splats node's engine half: the part layout, half floats, covariances, the harmonics, the back to
// front sort, the tree of detail levels and which nodes a view draws, reading them, letting them go, and picking.

describe('splat arithmetic', () => {
    it('packs half floats to within their precision', () => {
        for (const v of [0, 1, -2.5, 0.1, 1e-5, 65504, 1e-8]) {
            const back = fromHalf(toHalf(v));
            expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(Math.abs(v) * 1e-3, 6e-8));
        }
        expect(fromHalf(toHalf(1e9))).toBe(Infinity);
    });

    it('builds a covariance from scales and a rotation, and turns it with a frame', () => {
        // No rotation: the scales squared on the diagonal.
        expect(covarianceOf(1, 2, 3, 1, 0, 0, 0)).toEqual([1, 0, 0, 4, 0, 9]);
        // A quarter turn about Z swaps x and y.
        const s = Math.SQRT1_2;
        const turned = covarianceOf(1, 2, 3, s, 0, 0, s);
        expect(turned[0]).toBeCloseTo(4, 6);
        expect(turned[3]).toBeCloseTo(1, 6);
        expect(turned[5]).toBeCloseTo(9, 6);
        // The Z-up to Y-up frame (x, z, -y) moves the z variance onto y.
        const zUp = [1, 0, 0, 0, 0, -1, 0, 1, 0];
        const t = transformCovariance([1, 0, 0, 4, 0, 9], zUp);
        expect(t[0]).toBeCloseTo(1, 6);
        expect(t[3]).toBeCloseTo(9, 6);
        expect(t[5]).toBeCloseTo(4, 6);
    });

    it('lays a part out section after section', () => {
        const layout = partLayout(10, 3);
        expect(shCoefficients(3)).toBe(15);
        expect(shTexels(3)).toBe(12);
        expect(shTexels(0)).toBe(0);
        expect(layout.covariance.o).toBe(160);
        expect(layout.colour.o).toBe(320);
        expect(layout.harmonics.o).toBe(360);
        expect(layout.total).toBe(360 + 480);
    });

    it('evaluates the harmonics as the colour pass does', () => {
        expect(dcToColor(colorToDc(0.3))).toBeCloseTo(0.3, 9);
        expect(shBasisFunctions(0, 0, 1, 3)).toHaveLength(15);
        // Band 1 along +z: only the second coefficient counts.
        expect(evaluateSh(0.5, [0, 1, 0], [0, 0, 1], 1)).toBeCloseTo(0.5 + 0.4886025119029199, 9);
        // Degree 0 ignores every coefficient.
        expect(evaluateSh(0.5, [1, 1, 1], [1, 0, 0], 0)).toBe(0.5);
        expect([1, 3, 4, 8, 9, 15].map(bandOf)).toEqual([1, 1, 2, 2, 3, 3]);
    });
});

describe('the back to front sort', () => {
    it('orders the splats of several nodes far to near along the view, as places in the pool', () => {
        const count = 1000;
        const centres = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) { centres[i * 4] = Math.sin(i) * 10; centres[i * 4 + 1] = 0; centres[i * 4 + 2] = -((i * 7919) % count) * 0.01; }
        // Two nodes: the first 600 splats in page 3, the other 400 in page 1.
        const a = { centres: centres.subarray(0, 600 * 4), count: 600, pages: [3] };
        const b = { centres: centres.subarray(600 * 4), count: 400, pages: [1] };
        const order = new Uint32Array(count);
        const written = sortSplatSets([a, b], [0, 0, 1], [0, 0, -1], order, sortScratch(count));
        expect(written).toBe(count);
        expect(new Set(order).size).toBe(count);
        const centreOf = (place: number) => {
            const page = Math.floor(place / SPLAT_PAGE), j = place % SPLAT_PAGE;
            return page === 3 ? j : 600 + j;
        };
        for (const place of order) expect([3, 1]).toContain(Math.floor(place / SPLAT_PAGE));
        const depth = (place: number) => 1 - centres[centreOf(place) * 4 + 2];
        for (let k = 1; k < count; k++) expect(depth(order[k - 1]) + 1e-3).toBeGreaterThanOrEqual(depth(order[k]));
    });

    it('maps a node past one page onto each of its pages', () => {
        const count = SPLAT_PAGE + 10;
        const centres = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) centres[i * 4 + 2] = -i;
        const order = new Uint32Array(count);
        sortSplatSets([{ centres, count, pages: [7, 2] }], [0, 0, 1], [0, 0, -1], order, sortScratch(count));
        // The farthest is the last splat, the tenth of the second page (page 2).
        expect(order[0]).toBe(2 * SPLAT_PAGE + 9);
        expect(order[count - 1]).toBe(7 * SPLAT_PAGE);
    });
});

/**
 * A capture of three nodes: a root of 2 merged splats over two leaves (3 and 2 splats), the left leaf at x < 0, the
 * right one at x > 0. Merged cells 0.5 m.
 */
function capture() {
    const header: SplatsHeader = {
        version: SPLATS_VERSION, count: 5, shDegree: 0, shRanges: [], shBasis: [...IDENTITY_BASIS],
        bounds: { min: [-2, 0, -1], max: [2, 1, 1] }, origin: [0, 0, 0], partCounts: [2, 3, 2],
        nodes: { parent: [-1, 0, 0], cell: [0.5, 0, 0], bounds: [-2, 0, -1, 2, 1, 1, -2, 0, -1, 0, 1, 1, 0, 0, -1, 2, 1, 1] },
    };
    const part = (centres: number[]) => {
        const n = centres.length / 4;
        const bytes = new Uint8Array(partLayout(n, 0).total);
        new Float32Array(bytes.buffer, 0, n * 4).set(centres);
        return bytes;
    };
    const parts = [
        part([-1, 0.5, 0, 1, 1, 0.5, 0, 1]),
        part([-1.5, 0.5, 0, 1, -1, 0.5, 0, 1, -0.5, 0.5, 0, 0.001]),
        part([1, 0.5, 0, 1, 1.5, 1, 0, 1]),
    ];
    return { header, parts };
}

describe('the tree of detail levels', () => {
    const { header } = capture();
    const tree = splatTree(header);
    const all = () => true;
    const view = (eye: number[], inView: (i: number) => boolean = all) => ({ eye, projScale: 1000, inView });

    it('reads the tree, and turns away a capture from before it', () => {
        expect(isSplatsHeader(header)).toBe(true);
        expect(tree.roots).toEqual([0]);
        expect(tree.children[0]).toEqual([1, 2]);
        expect(isSplatsHeader({ ...header, version: 1 })).toBe(false);
        expect(isOldSplatsHeader({ ...header, version: 1 })).toBe(true);
        expect(isSplatsHeader({ ...header, nodes: { ...header.nodes, parent: [1, -1, 0] } })).toBe(false);
    });

    it('draws the root far away, and its leaves close up', () => {
        expect(projectedCell(header, 1, view([0, 0, 50]))).toBe(0);
        const far = selectSplatNodes(header, tree, view([0, 0, 5000]), all, { budget: 100, thresholdPx: 1.5 });
        expect(far).toEqual({ draw: [0], want: [], keep: [], splats: 2 });
        const near = selectSplatNodes(header, tree, view([0, 0, 5]), all, { budget: 100, thresholdPx: 1.5 });
        expect(new Set(near.draw)).toEqual(new Set([1, 2]));
        expect(near.splats).toBe(5);
    });

    it('keeps the root until every child in view has arrived, and wants them', () => {
        const some = selectSplatNodes(header, tree, view([0, 0, 5]), i => i !== 2, { budget: 100, thresholdPx: 1.5 });
        expect(some.draw).toEqual([0]);
        expect(some.want).toEqual([2]);
        // The leaf that came already is kept for when its sibling does.
        expect(some.keep).toEqual([1]);
        const nothing = selectSplatNodes(header, tree, view([0, 0, 5]), () => false, { budget: 100, thresholdPx: 1.5 });
        expect(nothing).toEqual({ draw: [], want: [0], keep: [], splats: 0 });
    });

    it('swaps a node for its children only while they fit in the room beside what is drawn', () => {
        // Each node a page of room: the root and both leaves need three while the leaves load.
        const page = () => SPLAT_PAGE;
        const tight = selectSplatNodes(header, tree, view([0, 0, 5]), () => false, { budget: 100, thresholdPx: 1.5, room: 2 * SPLAT_PAGE, cost: page });
        expect(tight.want).toEqual([0]);
        const held = selectSplatNodes(header, tree, view([0, 0, 5]), all, { budget: 100, thresholdPx: 1.5, room: 2 * SPLAT_PAGE, cost: page });
        expect(held).toEqual({ draw: [0], want: [], keep: [], splats: 2 });
        const roomy = selectSplatNodes(header, tree, view([0, 0, 5]), all, { budget: 100, thresholdPx: 1.5, room: 3 * SPLAT_PAGE, cost: page });
        expect(new Set(roomy.draw)).toEqual(new Set([1, 2]));
    });

    it('stays coarse past the budget, and leaves out what is not in view', () => {
        expect(selectSplatNodes(header, tree, view([0, 0, 5]), all, { budget: 4, thresholdPx: 1.5 }).draw).toEqual([0]);
        // Only the left half in view: the root gives way to its left leaf alone.
        const left = selectSplatNodes(header, tree, view([0, 0, 5], i => i !== 2), all, { budget: 100, thresholdPx: 1.5 });
        expect(left.draw).toEqual([1]);
    });
});

describe('the Gaussian Splats node', () => {
    const { header, parts } = capture();
    let reads: number[] = [];

    beforeEach(() => {
        reads = [];
        resetPayloadSources();
        setPayloadResolver(SPLATS_PAYLOAD, async id => {
            if (id !== 'room') return null;
            const source = memoryPayloadSource(header, parts);
            return { header: source.header, read: part => { reads.push(part); return source.read(part); } };
        });
        SplatSorter.gpu = true;
    });

    const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); };
    const view = (z: number) => ({ eye: [0, 0, z], forward: [0, 0, -1], projScale: 1000, orthographic: false, inView: () => true });

    function placed() {
        const scene = new Scene();
        SplatNode.parse(scene.root, {
            id: 's', name: 'Room', type: 'splats', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {},
            splatsId: 'room', brightness: 1.5, splatBudget: 50_000, detail: 2,
        });
        const node = scene.root.children[0] as SplatNode;
        node.updateTransforms();
        return { scene, node };
    }

    it('reads its root, then the leaves a close view wants, and hands each over once', async () => {
        const { scene, node } = placed();
        expect(scene.splatNodes.has(node)).toBe(true);
        node.chooseNodes(view(5), 1);
        await flush();
        expect(node.stream.status).toBe('ready');
        node.chooseNodes(view(5), 2);
        await flush();
        expect(reads).toEqual([0]);
        node.chooseNodes(view(5), 3);
        await flush();
        expect(new Set(reads)).toEqual(new Set([0, 1, 2]));
        expect(new Set(node.chooseNodes(view(5), 4))).toEqual(new Set([1, 2]));
        expect(node.drawnSplats).toBe(5);
        expect(node.loadedSplats).toBe(7);
        expect(node.stream.takeUploads().map(u => u.node).sort()).toEqual([0, 1, 2]);
        expect(node.stream.takeUploads()).toHaveLength(0);
    });

    it('sorts what it draws for the view, and picks a splat of it', async () => {
        const { node } = placed();
        // With no renderer here nothing says its content is complete, and a waiting node cannot be picked: say it.
        node.contentReveal.follow(node.contentKey);
        node.contentReveal.reveal(node);
        for (let f = 1; f < 5; f++) { node.chooseNodes(view(10), f); await flush(); }
        const drawn = node.drawnNodes;
        const sets = drawn.map((n, k) => ({ node: n, count: header.partCounts[n], pages: new Uint32Array([k]) }));
        const local = node.localView([0, 0, 10], [0, 0, -1]);
        // No worker in a test: the sort runs here.
        node.sorter.update(node.stream, sets, drawn.join(), local.eye, local.forward);
        expect(node.sorter.orderCount).toBe(5);
        const hit = node.raycastNode(vec3.fromValues(1.5, 1, 10), [0, 0, -1], 100);
        expect(hit && Math.floor(hit.instance / 2 ** 20)).toBe(2);
        // Too faint to pick: the third splat of the left leaf has opacity 0.001.
        expect(node.raycastNode(vec3.fromValues(-0.5, 0.5, 10), [0, 0, -1], 100)).toBeNull();
        const saved = await node.serialize();
        expect(saved.splatsId).toBe('room');
        expect(saved.brightness).toBe(1.5);
        expect(saved.splatBudget).toBe(50_000);
        expect(saved.detail).toBe(2);
    });

    it('shows its colours as captured unless told to take the scene\'s light, and saves only that choice', async () => {
        const { scene, node } = placed();
        // A node saved before the choice existed: its colours as captured, and saved again as it was.
        expect(node.colours).toBe('exact');
        expect('colours' in (await node.serialize())).toBe(false);
        node.colours = 'scene';
        const saved = await node.serialize();
        expect(saved.colours).toBe('scene');
        SplatNode.parse(scene.root, { ...saved, id: 's2' });
        expect((scene.root.children[1] as SplatNode).colours).toBe('scene');
        SplatNode.parse(scene.root, { ...saved, id: 's3', colours: 'neon' });
        expect((scene.root.children[2] as SplatNode).colours).toBe('exact');
    });

    it('lets go of what no view drew when it runs out of room, and says what it let go of', async () => {
        const { node } = placed();
        // Room for two nodes, a page each: the root and one leaf.
        node.stream.capacity = 2 * SPLAT_PAGE;
        // Seeing only one half: the root spans both, each leaf one.
        const half = (skip: number) => ({ ...view(10), inView: (min: ArrayLike<number>, max: ArrayLike<number>) => (skip === 2 ? min[0] < -0.5 : max[0] > 0.5) });
        for (let f = 1; f < 5; f++) { node.chooseNodes(half(2), f); await flush(); }
        expect(node.drawnNodes).toEqual([1]);
        expect(node.stream.takeUploads().map(u => u.node).sort()).toEqual([0, 1]);
        // The right half: the left leaf, not drawn any more, goes to make room for the right one.
        for (let f = 5; f < 9; f++) { node.chooseNodes(half(1), f); await flush(); }
        expect(node.drawnNodes).toEqual([2]);
        expect(node.stream.resident(1)).toBe(false);
        expect(node.stream.takeEvictions()).toEqual([1]);
        expect(node.loadedSplats).toBe(4);
    });

    it('reads again what the renderer let go of', async () => {
        const { node } = placed();
        for (let f = 1; f < 5; f++) { node.chooseNodes(view(10), f); await flush(); }
        node.stream.takeUploads();
        node.stream.forgetUploaded();
        expect(node.loadedSplats).toBe(0);
        reads = [];
        for (let f = 5; f < 9; f++) { node.chooseNodes(view(10), f); await flush(); }
        expect(new Set(reads)).toEqual(new Set([0, 1, 2]));
    });
});

describe('a capture larger than its room', () => {
    it('settles once the view holds still: reads stop, nothing it draws is let go of', async () => {
        // A full octree four levels deep over a 16 m cube: merged nodes of 3000 splats, leaves of 1000 to 10000.
        const parent: number[] = [], cell: number[] = [], bounds: number[] = [], counts: number[] = [];
        const add = (up: number, min: number[], size: number, depth: number): void => {
            const i = parent.length;
            parent.push(up); cell.push(depth < 4 ? size / 32 : 0);
            bounds.push(min[0], min[1], min[2], min[0] + size, min[1] + size, min[2] + size);
            counts.push(depth < 4 ? 3000 : 1000 + ((i * 7919) % 9000));
            if (depth < 4) for (let o = 0; o < 8; o++) {
                add(i, [min[0] + (o & 1 ? size / 2 : 0), min[1] + (o & 2 ? size / 2 : 0), min[2] + (o & 4 ? size / 2 : 0)], size / 2, depth + 1);
            }
        };
        add(-1, [-8, -8, -8], 16, 0);
        const header: SplatsHeader = {
            version: SPLATS_VERSION, count: 0, shDegree: 0, shRanges: [], shBasis: [...IDENTITY_BASIS],
            bounds: { min: [-8, -8, -8], max: [8, 8, 8] }, origin: [0, 0, 0], partCounts: counts, nodes: { parent, cell, bounds },
        };
        const parts = counts.map(n => new Uint8Array(partLayout(n, 0).total));
        resetPayloadSources();
        setPayloadResolver(SPLATS_PAYLOAD, async () => memoryPayloadSource(header, parts));
        const stream = new SplatStream();
        stream.setAsset('city');
        const flush = async () => { for (let k = 0; k < 3; k++) await new Promise(r => setTimeout(r, 0)); };
        await flush();
        // Room for 300 pages: far less than the 585 nodes' 600-odd.
        stream.capacity = 300 * SPLAT_PAGE;
        const view = { eye: [0, 0, 12], projScale: 1000, inView: () => true };
        let selection = stream.select(view, { budget: 2_000_000, thresholdPx: 1.5 }, 0);
        for (let f = 1; f <= 120; f++) {
            selection = stream.select(view, { budget: 2_000_000, thresholdPx: 1.5 }, f);
            stream.takeUploads();
            stream.takeEvictions();
            await flush();
        }
        const reads = stream.reads, evictions = stream.evictions;
        for (let f = 121; f <= 160; f++) { stream.select(view, { budget: 2_000_000, thresholdPx: 1.5 }, f); await flush(); }
        expect(stream.reads).toBe(reads);
        expect(stream.evictions).toBe(evictions);
        expect(selection.want).toEqual([]);
        // Well past the root, within the room.
        expect(selection.draw.length).toBeGreaterThan(64);
        expect(selection.draw.every(i => stream.resident(i))).toBe(true);
    }, 60_000);
});

