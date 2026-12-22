import { describe, expect, it } from 'vitest';
import { vec3 } from 'gl-matrix';
import { Camera } from '../src/core/camera';
import { Raycaster } from '../src/core/raycaster';
import { projectWideToScreen } from '../src/core/uiLayout';
import {
    WIDE_FACES, WIDE_LENS_DEFAULTS, wideDirection, wideFaceOf, wideFacesNeeded, wideProject, wideShape, type WideLens,
} from '../src/core/wideProjection';
import { isCameraType } from '../src/core/scene/nodes/nodeType';
import { WideCameraNode } from '../src/core/scene/nodes/wideCameraNode';
import { Scene } from '../src/core/scene/scene';

const lens = (over: Partial<WideLens> = {}): WideLens => ({ ...WIDE_LENS_DEFAULTS, background: [0, 0, 0], ...over });

const LENSES: [string, WideLens][] = [
    ['even angles', lens({ angle: 220 })],
    ['even areas', lens({ mapping: 'equalArea', angle: 300 })],
    ['keep shapes', lens({ mapping: 'stereographic', angle: 240 })],
    ['a filled fisheye', lens({ frame: 'full', angle: 180 })],
    ['a panorama', lens({ projection: 'panoramic', angle: 200 })],
    ['a panorama with its own height', lens({ projection: 'panoramic', angle: 360, verticalAngle: 100 })],
    ['360', lens({ projection: 'spherical' })],
];

describe('the projections', () => {
    it.each(LENSES)('%s: a point of the picture and the direction it shows lead back to each other', (_name, l) => {
        for (const aspect of [16 / 9, 1, 0.6]) {
            const s = wideShape(l, aspect), d = [0, 0, 0], back = [0, 0];
            let held = 0;
            for (let x = -0.95; x < 1; x += 0.19) for (let y = -0.95; y < 1; y += 0.19) {
                if (!wideDirection(s, x, y, d)) continue;
                held++;
                expect(Math.hypot(d[0], d[1], d[2])).toBeCloseTo(1, 5);
                expect(wideProject(s, d[0] * 7, d[1] * 7, d[2] * 7, back)).toBe(true);
                expect(back[0]).toBeCloseTo(x, 4);
                expect(back[1]).toBeCloseTo(y, 4);
            }
            expect(held).toBeGreaterThan(20);
        }
    });

    it('look ahead at their centre, and a 180 degree fisheye sees straight sideways at its rim', () => {
        const d = [0, 0, 0];
        for (const [, l] of LENSES) {
            wideDirection(wideShape(l, 1.5), 0, 0, d);
            expect(d[2]).toBeCloseTo(-1, 6);
        }
        wideDirection(wideShape(lens(), 2), 0.5, 0, d);
        expect(d[0]).toBeCloseTo(1, 5);
        wideDirection(wideShape(lens(), 2), 0, 1, d);
        expect(d[1]).toBeCloseTo(1, 5);
    });

    it('do not hold what is past a fisheye, outside its circle or behind a panorama', () => {
        const s = wideShape(lens(), 2), out = [0, 0], d = [0, 0, 0];
        expect(wideProject(s, 0, 0, 1, out)).toBe(false);
        expect(wideDirection(s, 0.9, 0, d)).toBe(false);
        expect(d[0]).toBeCloseTo(1, 5);
        expect(wideProject(wideShape(lens({ projection: 'panoramic' }), 2), 0.1, 0, 1, out)).toBe(false);
        expect(wideProject(wideShape(lens({ projection: 'spherical' }), 2), 0.1, 0, 1, out)).toBe(true);
    });
});

describe('the views round the camera', () => {
    it('are right-handed, and each direction falls on the one that looks nearest to it', () => {
        for (const [i, f] of WIDE_FACES.entries()) {
            const right = vec3.cross(vec3.create(), f.forward as any, f.up as any);
            expect([...right].map(v => v + 0)).toEqual([...f.right].map(v => v + 0));
            expect(wideFaceOf(...(f.forward as [number, number, number]))).toBe(i);
        }
    });

    it('are only those the picture shows', () => {
        expect(wideFacesNeeded(wideShape(lens({ angle: 60 }), 1))).toEqual([0]);
        expect(wideFacesNeeded(wideShape(lens({ angle: 180 }), 1))).toEqual([0, 1, 2, 3, 4]);
        expect(wideFacesNeeded(wideShape(lens({ angle: 360 }), 1))).toEqual([0, 1, 2, 3, 4, 5]);
        expect(wideFacesNeeded(wideShape(lens({ projection: 'panoramic', angle: 180, verticalAngle: 60 }), 3))).toEqual([0, 1, 2]);
    });

    it.each(LENSES)('%s: every point of the picture falls on one that is drawn', (_name, l) => {
        const s = wideShape(l, 1.7), needed = new Set(wideFacesNeeded(s)), d = [0, 0, 0];
        for (let i = 0; i < 400; i++) for (let j = 0; j < 400; j++)
            if (wideDirection(s, (i + 0.5) / 200 - 1, (j + 0.5) / 200 - 1, d) && !needed.has(wideFaceOf(d[0], d[1], d[2])))
                throw new Error(`face ${wideFaceOf(d[0], d[1], d[2])} is missing`);
    });
});

describe('pointing through a Wide Camera', () => {
    it.each(LENSES)('%s: the ray through where a point is drawn passes through the point', (_name, l) => {
        const camera = new Camera({ type: 'perspective' });
        camera.wide = l;
        camera.position = [3, 2, -1];
        camera.eye = [4, 2.5, 0.5];
        const [w, h] = [800, 500];
        for (const offset of [[5, 1, 6], [2, -1, 3], [1, 2, 4]]) {
            const point = vec3.add(vec3.create(), camera.position, offset as any);
            const at = projectWideToScreen(camera, point, w, h);
            if (!at.inFront) continue;
            const ray = Raycaster.screenToRay(at.x, at.y, w, h, camera);
            const hit = vec3.scaleAndAdd(vec3.create(), ray.origin, ray.direction, at.distance);
            expect(vec3.distance(hit, point)).toBeLessThan(1e-3);
        }
    });
});

describe('the node', () => {
    it('is a camera, and saves only what was changed', async () => {
        expect(isCameraType('wideCamera')).toBe(true);
        const plain = await new WideCameraNode('wide').serialize();
        expect(plain.type).toBe('wideCamera');
        expect(plain.wideCamera).toEqual({});
        const node = new WideCameraNode('wide');
        node.projection = 'panoramic'; node.angle = 500; node.verticalAngle = 90; node.faceSize = 512; node.background = [0.1, 0, 0];
        node.output = 'tex';
        expect(node.angle).toBe(360);
        const json = await node.serialize();
        const scene = new Scene();
        WideCameraNode.parse(scene.root, json);
        const back = scene.root.children.find(n => n instanceof WideCameraNode) as WideCameraNode;
        expect([back.projection, back.angle, back.verticalAngle, back.faceSize, back.background, back.output])
            .toEqual(['panoramic', 360, 90, 512, [0.1, 0, 0], 'tex']);
        expect(back.camera.wide?.projection).toBe('panoramic');
    });

    it('refuses what is not a choice', () => {
        const node = new WideCameraNode('wide');
        (node as any).projection = 'cube'; (node as any).mapping = 'x'; node.angle = NaN;
        expect([node.projection, node.mapping, node.angle]).toEqual(['fisheye', 'equidistant', 180]);
    });
});
