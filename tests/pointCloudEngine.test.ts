import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/features';
import { mat4, vec3 } from 'gl-matrix';
import { Scene } from '../src/core/scene/scene';
import { PointCloudNode } from '../src/core/scene/nodes/pointCloudNode';
import { setPayloadResolver, resetPayloadSources, memoryPayloadSource } from '../src/core/assets/payloadSources';
import {
    buildOctree, levelSpacing, writePoint, readPoint, quantize, dequantize, POINT_STRIDE, POINT_CLOUD_VERSION,
    type PointCloudHeader,
} from '../src/pointClouds/container';
import { selectNodes, projectedSpacing } from '../src/pointClouds/lod';
import { POINT_CLOUD_PAYLOAD } from '../src/pointClouds/streamer';
import { surfaceDensity } from '../src/pointClouds/density';

// The Point Cloud node's engine half: the octree its asset describes, which nodes a view chooses within a budget,
// reading them through the payload source, and picking a point.

/** A root of side 8 at the origin with two children (octants 0 and 1), each point given by the test. */
function cloud(points: { root: number[][]; c0: number[][]; c1: number[][] }) {
    const header: PointCloudHeader = {
        version: POINT_CLOUD_VERSION, count: points.root.length + points.c0.length + points.c1.length,
        root: { min: [0, 0, 0], size: 8 }, bounds: { min: [0, 0, 0], max: [8, 4, 4] }, origin: [500000.25, 12, -4100000.5],
        attributes: { color: true, intensity: true, classification: true }, intensityRange: [0, 1000], classes: { 2: 3, 6: 2 },
        spacing: 0.5, nodes: { mask: [0b11, 0, 0], count: [points.root.length, points.c0.length, points.c1.length] },
    };
    const tree = buildOctree(header);
    const pack = (list: number[][], node: number) => {
        const bytes = new Uint8Array(list.length * POINT_STRIDE);
        list.forEach((p, i) => writePoint(bytes, i, tree[node].min, tree[node].size, p[0], p[1], p[2], p[3] ?? 500, 200, 100, 50, p[4] ?? 2));
        return bytes;
    };
    return { header, tree, parts: [pack(points.root, 0), pack(points.c0, 1), pack(points.c1, 2)] };
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe('the point cloud octree', () => {
    it('lays the children out by octant, each half its parent', () => {
        const { tree } = cloud({ root: [[1, 1, 1]], c0: [[1, 1, 1]], c1: [[5, 1, 1]] });
        expect(tree.map(n => [n.level, n.parent, n.size])).toEqual([[0, -1, 8], [1, 0, 4], [1, 0, 4]]);
        expect(tree[1].min).toEqual([0, 0, 0]);
        expect(tree[2].min).toEqual([4, 0, 0]);
        expect(tree[0].children.slice(0, 2)).toEqual([1, 2]);
        expect(levelSpacing({ spacing: 0.5 }, 2)).toBe(0.125);
    });

    it('refuses a table that claims more children than it has', () => {
        const { header } = cloud({ root: [[1, 1, 1]], c0: [], c1: [] });
        header.nodes.mask[1] = 1;
        expect(() => buildOctree(header)).toThrow(/damaged/);
    });

    it('quantizes inside a node to within a 65535th of its side', () => {
        for (const v of [0, 0.3, 3.999, 4]) {
            expect(Math.abs(dequantize(quantize(v, 0, 4), 0, 4) - v)).toBeLessThanOrEqual(4 / 65535);
        }
        const bytes = new Uint8Array(POINT_STRIDE);
        writePoint(bytes, 0, [0, 0, 0], 4, 1, 2, 3, 70000, 9, 8, 7, 6);
        const p = readPoint(bytes, 0, [0, 0, 0], 4);
        expect(p.intensity).toBe(65535);
        expect(p.color).toEqual([9, 8, 7]);
        expect(p.classification).toBe(6);
        expect(p.position[1]).toBeCloseTo(2, 3);
    });
});

describe('how densely a node\'s points lie', () => {
    /** A level sheet across a node of side `size`, its points `step` apart. */
    function sheet(size: number, step: number): Uint8Array {
        const n = Math.floor(size / step);
        const bytes = new Uint8Array(n * n * POINT_STRIDE);
        for (let i = 0; i < n * n; i++) {
            writePoint(bytes, i, [0, 0, 0], size, (i % n + 0.5) * step, size * 0.4, (Math.floor(i / n) + 0.5) * step, 0, 0, 0, 0, 0);
        }
        return bytes;
    }

    it('measures the spacing of a surface, whatever its size, dense or sparse', () => {
        for (const [size, step] of [[8, 0.05], [8, 0.4], [100, 1], [0.5, 0.01]]) {
            const spacing = 1 / Math.sqrt(surfaceDensity(sheet(size, step), size));
            expect(spacing / step, `${step} m in a node of ${size} m`).toBeGreaterThan(0.75);
            expect(spacing / step, `${step} m in a node of ${size} m`).toBeLessThan(1.25);
        }
    });

    it('says nothing of an empty node', () => {
        expect(surfaceDensity(new Uint8Array(0), 8)).toBe(0);
        expect(surfaceDensity(sheet(8, 1), 0)).toBe(0);
    });
});

describe('choosing nodes for a view', () => {
    const { header, tree } = cloud({ root: [[1, 1, 1], [2, 2, 2]], c0: [[1, 1, 1]], c1: [[5, 1, 1], [6, 1, 1], [7, 1, 1]] });
    const everywhere = { eye: [4, 2, -20], projScale: 1000, inView: () => true };

    it('wants the root first and draws nothing before it is loaded', () => {
        const s = selectNodes(header, tree, everywhere, () => false, { budget: 100, minSpacingPx: 1 });
        expect(s.draw).toEqual([]);
        expect(s.want).toEqual([0]);
    });

    it('refines a loaded node, biggest on screen first, within the budget', () => {
        const all = selectNodes(header, tree, everywhere, () => true, { budget: 100, minSpacingPx: 1 });
        expect(all.draw[0]).toBe(0);
        expect(new Set(all.draw)).toEqual(new Set([0, 1, 2]));
        expect(all.points).toBe(6);
        // Nearer child 0 (one point) fits beside the root's two; child 1's three do not.
        const tight = selectNodes(header, tree, { ...everywhere, eye: [1, 2, -20] }, () => true, { budget: 3, minSpacingPx: 1 });
        expect(tight.points).toBe(3);
        expect(tight.draw).toEqual([0, 1]);
    });

    it('stops once the points are close enough on screen, and skips what is out of view', () => {
        const far = { ...everywhere, eye: [4, 2, -1e6] };
        expect(projectedSpacing(header, tree[0], far)).toBeLessThan(1);
        expect(selectNodes(header, tree, far, () => true, { budget: 100, minSpacingPx: 1 }).draw).toEqual([0]);
        const leftOnly = { ...everywhere, inView: (min: readonly number[]) => min[0] < 4 };
        expect(selectNodes(header, tree, leftOnly, () => true, { budget: 100, minSpacingPx: 1 }).draw.sort()).toEqual([0, 1]);
    });
});

describe('the Point Cloud node', () => {
    let reads: number[] = [];
    const data = cloud({ root: [[1, 1, 1], [3, 3, 3]], c0: [[1.5, 1.5, 1.5]], c1: [[5, 1, 1, 900, 6]] });

    beforeEach(() => {
        reads = [];
        resetPayloadSources();
        setPayloadResolver(POINT_CLOUD_PAYLOAD, async id => {
            if (id !== 'scan') return null;
            const source = memoryPayloadSource(data.header, data.parts);
            return { header: source.header, read: part => { reads.push(part); return source.read(part); } };
        });
    });

    function placed() {
        const scene = new Scene();
        PointCloudNode.parse(scene.root, {
            id: 'pc', name: 'Site', type: 'pointCloud', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {},
            pointCloudId: 'scan', colorMode: 'classification', pointBudget: 5000, hiddenClasses: [9],
        });
        const node = scene.root.children[0] as PointCloudNode;
        node.updateTransforms();
        return { scene, node };
    }

    const view = { eye: [4, 2, -10], projScale: 1000, orthographic: false, inView: () => true };

    it('reads its header, then the nodes the view asks for, a frame at a time', async () => {
        const { node } = placed();
        node.chooseNodes(view, 1);
        await flush();
        expect(node.stream.status).toBe('ready');
        expect(node.getBoundingBox().max[0]).toBe(8);
        // Cropped, its box is what the crop leaves: what a view fitted to it frames.
        node.cropEnabled = true;
        node.cropMax = [2, 10, 10];
        expect(node.getBoundingBox().max[0]).toBe(2);
        node.cropEnabled = false;
        expect(node.getBoundingBox().max[0]).toBe(8);
        node.chooseNodes(view, 2);
        await flush();
        expect(reads).toEqual([0]);
        node.chooseNodes(view, 3);
        await flush();
        node.chooseNodes(view, 4);
        expect(new Set(reads)).toEqual(new Set([0, 1, 2]));
        expect(new Set(node.drawn)).toEqual(new Set([0, 1, 2]));
        expect(node.drawnPoints).toBe(4);
        expect(node.loadedPoints).toBe(4);
    });

    it('gives a node its level\'s spacing until it is read, then what its points measure, kept within sight of it', async () => {
        const { node } = placed();
        node.chooseNodes(view, 1);
        await flush();
        const nominal = levelSpacing(data.header, 1);
        expect(node.stream.spacingOf(1)).toBe(nominal);
        for (let f = 2; f < 5; f++) { node.chooseNodes(view, f); await flush(); }
        // Three points in an eight-metre scan: far sparser than the level says, and never more than four times it.
        expect(node.stream.spacingOf(1)).toBeGreaterThan(nominal);
        expect(node.stream.spacingOf(1)).toBeLessThanOrEqual(nominal * 4);
    });

    it('is outlined as the box its points fill, once its asset is read', async () => {
        const { node } = placed();
        expect(node.selectionBox(mat4.create())).toBeNull();
        node.chooseNodes(view, 1);
        await flush();
        node.setPosition([10, 0, 0]).updateTransforms();
        const box = node.selectionBox(mat4.create())!;
        const corner = (s: number) => [...vec3.transformMat4(vec3.create(), [s, s, s], box)].map(v => Number(v.toFixed(4)));
        expect(corner(-0.5)).toEqual([10, 0, 0]);
        expect(corner(0.5)).toEqual([18, 4, 4]);
    });

    it('picks the point a ray passes nearest and tells what it is', async () => {
        const { node } = placed();
        // With no renderer here nothing says its content is complete, and a waiting node cannot be picked: say it.
        node.contentReveal.follow(node.contentKey);
        node.contentReveal.reveal(node);
        for (let f = 0; f < 4; f++) { node.chooseNodes(view, f); await flush(); }
        const origin = vec3.fromValues(5, 1, -10);
        const hit = node.raycastNode(origin, [0, 0, 1], 100);
        expect(hit).not.toBeNull();
        expect(hit!.t).toBeCloseTo(11, 2);
        const info = node.pointInfo(hit!.instance)!;
        expect(info.classification).toBe(6);
        expect(info.intensity).toBe(900);
        expect(info.world[0]).toBeCloseTo(5, 3);
        expect(node.raycastNode(vec3.fromValues(20, 20, -10), [0, 0, 1], 100)).toBeNull();
    });

    it('saves and reads back what it draws with', async () => {
        const { node } = placed();
        node.edlStrength = 2.5;
        node.cropEnabled = true;
        const saved = await node.serialize();
        expect(saved.pointCloudId).toBe('scan');
        expect(saved.colorMode).toBe('classification');
        expect(saved.hiddenClasses).toEqual([9]);
        const scene = new Scene();
        PointCloudNode.parse(scene.root, saved);
        const back = scene.root.children[0] as PointCloudNode;
        expect(back.edlStrength).toBe(2.5);
        expect(back.cropEnabled).toBe(true);
        expect(back.classColors).toHaveLength(32);
        expect(scene.pointClouds.has(back)).toBe(true);
    });

    it('shows nothing for an asset the host does not have', async () => {
        const { node } = placed();
        node.pointCloudId = 'gone';
        node.chooseNodes(view, 1);
        await flush();
        expect(node.stream.status).toBe('missing');
        expect(node.chooseNodes(view, 2)).toEqual([]);
    });
});
