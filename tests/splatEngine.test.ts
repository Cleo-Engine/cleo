import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/features';
import { vec3 } from 'gl-matrix';
import { Scene } from '../src/core/scene/scene';
import { SplatNode } from '../src/core/scene/nodes/splatNode';
import { setPayloadResolver, resetPayloadSources, memoryPayloadSource } from '../src/core/assets/payloadSources';
import {
    toHalf, fromHalf, covarianceOf, transformCovariance, partLayout, shCoefficients, shTexels, SPLATS_VERSION, IDENTITY_BASIS,
    type SplatsHeader,
} from '../src/splats/container';
import { sortSplats, sortScratch } from '../src/splats/sort';
import { evaluateSh, shBasisFunctions, dcToColor, colorToDc, bandOf } from '../src/splats/sh';
import { SPLATS_PAYLOAD } from '../src/splats/stream';

// The Gaussian Splats node's engine half: the part layout, half floats, covariances, the harmonics, the back to
// front sort, reading the parts, and picking.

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
    it('orders splats far to near along the view', () => {
        const count = 1000;
        const centres = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) { centres[i * 4] = Math.sin(i) * 10; centres[i * 4 + 1] = 0; centres[i * 4 + 2] = -((i * 7919) % count) * 0.01; }
        const order = new Uint32Array(count);
        const ahead = sortSplats(centres, 4, count, [0, 0, 1], [0, 0, -1], order, sortScratch(count));
        expect(ahead).toBe(count);
        expect(new Set(order).size).toBe(count);
        const depth = (i: number) => 1 - centres[i * 4 + 2];
        for (let k = 1; k < count; k++) expect(depth(order[k - 1]) + 1e-3).toBeGreaterThanOrEqual(depth(order[k]));
    });
});

describe('the Gaussian Splats node', () => {
    const header: SplatsHeader = {
        version: SPLATS_VERSION, count: 3, shDegree: 0, shRanges: [], shBasis: [...IDENTITY_BASIS],
        bounds: { min: [-1, 0, -1], max: [1, 1, 1] }, origin: [0, 0, 0], partCounts: [3],
    };
    const part = (() => {
        const layout = partLayout(3, 0);
        const bytes = new Uint8Array(layout.total);
        const centres = new Float32Array(bytes.buffer, layout.centres.o, 12);
        centres.set([-1, 0, 0, 1, 1, 1, 1, 0.5, 0, 0, 1, 0.001]);
        return bytes;
    })();

    beforeEach(() => {
        resetPayloadSources();
        setPayloadResolver(SPLATS_PAYLOAD, async id => (id === 'room' ? memoryPayloadSource(header, [part]) : null));
    });

    it('reads its parts, sorts them for the view, and picks a splat', async () => {
        const scene = new Scene();
        SplatNode.parse(scene.root, {
            id: 's', name: 'Room', type: 'splats', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {},
            splatsId: 'room', brightness: 1.5,
        });
        const node = scene.root.children[0] as SplatNode;
        node.updateTransforms();
        expect(scene.splatNodes.has(node)).toBe(true);
        node.prepareView([0, 0, 10], [0, 0, -1]);
        for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0));
        expect(node.stream.status).toBe('ready');
        expect(node.loadedSplats).toBe(3);
        const uploads = node.stream.takeUploads();
        expect(uploads).toHaveLength(1);
        expect(node.stream.takeUploads()).toHaveLength(0);
        node.prepareView([0, 0, 10], [0, 0, -1]);
        // No worker in a test: the sort runs here, far (z = 0) before near (z = 1).
        expect([...node.sorter.order!].slice(-1)).toEqual([2]);
        const hit = node.raycastNode(vec3.fromValues(1, 1, 10), [0, 0, -1], 100);
        expect(hit?.instance).toBe(1);
        // Too faint to pick: the splat at z = 1 has opacity 0.001.
        expect(node.raycastNode(vec3.fromValues(0, 0, 10), [0, 0, -1], 100)).toBeNull();
        const saved = await node.serialize();
        expect(saved.splatsId).toBe('room');
        expect(saved.brightness).toBe(1.5);
    });
});
