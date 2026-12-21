import { describe, it, expect } from 'vitest';
import { mat4, vec3 } from 'gl-matrix';
import './helpers/features';
import {
    apertureBoundary, apertureShape, cocRadiusPixels, cocScalePixels, depthOfFieldLimits, enclosingFrustum, ev100,
    filmHeightFor, focalLengthForFov, hyperfocalDistance, lensFrame, maxCocPixels, sensorFormatOf, sensorNoiseSigma,
    shutterFraction, type LensGeometry,
} from '../src/core/physicalCamera';
import { Camera } from '../src/core/camera';
import { Raycaster } from '../src/core/raycaster';
import { Node } from '../src/core/scene/nodes/node';
import { PhysicalCameraNode, PHYSICAL_CAMERA_DEFAULTS } from '../src/core/scene/nodes/physicalCameraNode';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { isCameraType, isPhysicalCamera } from '../src/core/scene/nodes/nodeType';
import { kelvinToRgb, whiteBalanceGains } from '../src/graphics/colorTemperature';
import { buildClusters, clusterIndex, type ClusterGrid } from '../src/graphics/clusters';
import { frustumCorners } from '../src/graphics/render/cullGhosts';
import { createProgramUsage, usageFromSceneJson } from '../src/graphics/programUsage';
import { physicalIris, physicalShutter, viewPhysicalCamera } from '../src/graphics/render/physicalView';
import { createFrameView } from '../src/graphics/render/frameView';

/**
 * The physical camera is a body and a lens in their own units, and the picture is derived from them. The
 * numbers pinned here are the ones a photographer can check against a light meter, a lens's depth-of-field
 * scale or a spec sheet: if they drift, the picture still looks plausible, so nothing else would notice.
 */

const FULL_FRAME_35: LensGeometry = {
    focalLength: 35, sensorWidth: 36, sensorHeight: 24, squeeze: 1, gateFit: 'fill', shiftX: 0, shiftY: 0,
};
const ASPECT_16_9 = 16 / 9;

describe('exposure', () => {
    it('meters sunny 16 at EV100 15', () => {
        // f/16, 1/125 s, ISO 100: the rule every light meter is calibrated round.
        expect(ev100(16, 1 / 125, 100)).toBeCloseTo(14.97, 2);
        // The camera's defaults land there too, so a scene keeps its brightness.
        const d = PHYSICAL_CAMERA_DEFAULTS;
        expect(ev100(d.aperture, d.shutterSpeed, d.iso, d.ndFilter)).toBeCloseTo(14.97, 2);
    });

    it('counts a stop for each doubling, and the ND filter in stops', () => {
        const base = ev100(8, 1 / 250, 100);
        expect(ev100(8, 1 / 125, 100)).toBeCloseTo(base - 1, 9);   // twice the time: one stop more light
        expect(ev100(8, 1 / 250, 200)).toBeCloseTo(base - 1, 9);   // twice the ISO: the same
        expect(ev100(5.6568, 1 / 250, 100)).toBeCloseTo(base - 1, 3);
        expect(ev100(8, 1 / 250, 100, 3)).toBeCloseTo(base + 3, 9); // ND8 takes three stops away
    });
});

describe('framing', () => {
    it('gives a 35 mm lens on full frame its angles at 16:9, cropped to fill', () => {
        const f = lensFrame(FULL_FRAME_35, ASPECT_16_9);
        expect(f.fovX).toBeCloseTo(54.43, 2);
        expect(f.fovY).toBeCloseTo(32.27, 2);
        expect(f.filmWidth).toBeCloseTo(36, 6);
        expect(f.filmHeight).toBeCloseTo(20.25, 6);
    });

    it('fits the sensor by each gate fit', () => {
        const h = (fit: LensGeometry['gateFit'], aspect: number) => filmHeightFor(36, 24, 1, fit, aspect);
        expect(h('vertical', ASPECT_16_9)).toBeCloseTo(24, 6);
        expect(h('horizontal', ASPECT_16_9)).toBeCloseTo(20.25, 6);
        expect(h('fill', ASPECT_16_9)).toBeCloseTo(20.25, 6);    // wider screen: crop the height
        expect(h('overscan', ASPECT_16_9)).toBeCloseTo(24, 6);   // all of the sensor, past it on x
        expect(h('fill', 1)).toBeCloseTo(24, 6);                 // squarer screen: crop the width
        expect(h('overscan', 1)).toBeCloseTo(36, 6);
    });

    it('desqueezes an anamorphic lens', () => {
        // Scope (2.39:1) from the same gate: a spherical lens crops the gate's height away, a 2x anamorphic one
        // squeezes twice the width onto it and uses all of the height.
        const spherical = lensFrame(FULL_FRAME_35, 2.39);
        const anamorphic = lensFrame({ ...FULL_FRAME_35, squeeze: 2 }, 2.39);
        expect(spherical.filmHeight).toBeCloseTo(36 / 2.39, 6);
        expect(anamorphic.filmHeight).toBeCloseTo(24, 6);
        expect(anamorphic.fovX).toBeGreaterThan(spherical.fovX);
        expect(anamorphic.fovY).toBeGreaterThan(spherical.fovY);
    });

    it('zooms: focal length and field of view invert', () => {
        for (const fov of [10, 32.27, 60, 100]) {
            const f = focalLengthForFov(fov, FULL_FRAME_35, ASPECT_16_9);
            expect(lensFrame({ ...FULL_FRAME_35, focalLength: f }, ASPECT_16_9).fovY).toBeCloseTo(fov, 6);
        }
    });

    it('names a sensor by its size', () => {
        expect(sensorFormatOf(36, 24)?.id).toBe('fullFrame');
        expect(sensorFormatOf(17.3, 13)?.id).toBe('microFourThirds');
        expect(sensorFormatOf(30, 20)).toBeNull();
    });
});

describe('the lens on the core camera', () => {
    const camera = (lens: Partial<LensGeometry> = {}) => {
        const cam = new Camera({ type: 'perspective', near: 0.1, far: 100 });
        cam.lens = { ...FULL_FRAME_35, ...lens };
        cam.resize(1600, 900);
        cam.position = vec3.fromValues(0, 0, 0);
        cam.eye = vec3.fromValues(0, 0, -1);
        return cam;
    };

    it('frames the projection from the lens', () => {
        const cam = camera();
        expect(cam.fov).toBeCloseTo(32.27, 2);
        const p = cam.projectionMatrix;
        expect(p[5]).toBeCloseTo(1 / Math.tan(32.27 * Math.PI / 360), 3);
        expect(cam.type).toBe('perspective');
    });

    it('zooms the lens when its FOV is written (a camera rig, a sequence)', () => {
        const cam = camera();
        cam.fov = 60;
        expect(cam.fov).toBeCloseTo(60, 6);
        expect(cam.lens!.focalLength).toBeCloseTo(focalLengthForFov(60, FULL_FRAME_35, 16 / 9), 6);
    });

    it('shifts the frustum: a point on the axis lands where the shift says', () => {
        const cam = camera({ shiftY: 6 });
        const [sx, sy] = cam.projectionShift;
        expect(sx).toBe(0);
        expect(sy).toBeCloseTo(2 * 6 / 20.25, 9);
        const vp = mat4.multiply(mat4.create(), cam.projectionMatrix, cam.viewMatrix);
        const ndc = vec3.transformMat4(vec3.create(), [0, 0, -10], vp);
        // Rising front: the view rises, so what is straight ahead drops below the centre.
        expect(ndc[1]).toBeCloseTo(-sy, 6);
        expect(ndc[0]).toBeCloseTo(0, 9);
    });

    it('picks through a shifted lens: screenToRay inverts the projection', () => {
        const cam = camera({ shiftX: -3, shiftY: 5 });
        const vp = mat4.multiply(mat4.create(), cam.projectionMatrix, cam.viewMatrix);
        for (const [x, y] of [[0, 0], [400, 225], [1599, 899], [800, 600]]) {
            const ray = Raycaster.screenToRay(x, y, 1600, 900, cam);
            const point = vec3.scaleAndAdd(vec3.create(), ray.origin, ray.direction, 7);
            const ndc = vec3.transformMat4(vec3.create(), point, vp);
            expect(ndc[0]).toBeCloseTo((2 * x) / 1600 - 1, 5);
            expect(ndc[1]).toBeCloseTo(1 - (2 * y) / 900, 5);
        }
    });

    it('holds the shifted frustum in its enclosing centred one', () => {
        const cam = camera({ shiftY: 6 });
        const enc = enclosingFrustum(cam.fov, cam.ratio, ...cam.projectionShift);
        const tanY = Math.tan(cam.fov * Math.PI / 360), [, sy] = cam.projectionShift;
        // The shifted frustum's top edge is at (1 + sy) tan; the enclosing one reaches exactly that far.
        expect(Math.tan(enc.fovY * Math.PI / 360)).toBeCloseTo((1 + sy) * tanY, 9);
        expect(cam.enclosingFov).toBeCloseTo(enc.fovY, 9);
    });

    it('draws a shifted frustum’s corners at the screen’s corners', () => {
        const cam = camera({ shiftX: 4, shiftY: -2 });
        const corners = frustumCorners(cam);
        const vp = mat4.multiply(mat4.create(), cam.projectionMatrix, cam.viewMatrix);
        const want = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        for (let i = 0; i < 8; i++) {
            const ndc = vec3.transformMat4(vec3.create(), corners.subarray(i * 3, i * 3 + 3) as unknown as vec3, vp);
            expect(ndc[0]).toBeCloseTo(want[i % 4][0], 4);
            expect(ndc[1]).toBeCloseTo(want[i % 4][1], 4);
        }
    });

    it('assigns a light to the cluster it projects into under a shift', () => {
        const cam = camera({ shiftX: 6, shiftY: 4 });
        const grid: ClusterGrid = { x: 16, y: 9, z: 24 };
        const view = mat4.clone(cam.viewMatrix);
        const light = { position: [0.5, -0.3, -12] as [number, number, number], radius: 0.05 };
        const build = buildClusters([light], {
            view, near: cam.near, far: cam.far, fovY: cam.fov * Math.PI / 180, aspect: cam.ratio, shift: cam.projectionShift,
        }, grid);
        const vp = mat4.multiply(mat4.create(), cam.projectionMatrix, view);
        const ndc = vec3.transformMat4(vec3.create(), light.position, vp);
        const tx = Math.floor((ndc[0] * 0.5 + 0.5) * grid.x), ty = Math.floor((ndc[1] * 0.5 + 0.5) * grid.y);
        let found = false;
        for (let z = 0; z < grid.z; z++) {
            const c = clusterIndex(tx, ty, z, grid);
            if (build.table[c * 4 + 1] > 0) found = true;
        }
        expect(found).toBe(true);
    });
});

describe('depth of field', () => {
    it('places the hyperfocal distance where a lens scale does', () => {
        // 35 mm at f/8 on full frame, c = 0.029 mm: about 5.3 m.
        const c = Math.hypot(36, 24) / 1500;
        expect(c).toBeCloseTo(0.0288, 4);
        expect(hyperfocalDistance(35, 8, c)).toBeCloseTo(5.35, 1);
        // Focused at the hyperfocal distance, sharp from half of it to infinity.
        const h = hyperfocalDistance(35, 8, c);
        const limits = depthOfFieldLimits(35, 8, h, c);
        expect(limits.far).toBe(Infinity);
        expect(limits.near).toBeCloseTo(h / 2, 1);
    });

    it('blurs a true radius: half the thin lens’s diameter', () => {
        // 50 mm f/2, focused at 2 m, a point at infinity: the diameter on the sensor is f² / (N (s - f)).
        const f = 0.05, n = 2, s = 2;
        const diameterOnSensor = (f * f) / (n * (s - f));
        const px = cocRadiusPixels(1e9, s, 50, n, 24, 1080);
        expect(px).toBeCloseTo((diameterOnSensor / 0.024) * 1080 * 0.5, 2);
        expect(cocScalePixels(50, n, 24, 1080) / (s - f)).toBeCloseTo(px, 2);
        // Nearer than focus is negative: the near field composites over.
        expect(cocRadiusPixels(1, s, 50, n, 24, 1080)).toBeLessThan(0);
    });

    it('says when nothing can blur by half a pixel', () => {
        // A wide lens stopped down, focused far, with a far near plane: nothing to draw.
        expect(maxCocPixels(3, 1000, 20, 14, 22, 20.25, 1080)).toBeLessThan(0.5);
        // At the hyperfocal distance, infinity blurs by exactly the acceptable circle: here, over a pixel across.
        const c = Math.hypot(36, 24) / 1500;
        const h = hyperfocalDistance(14, 16, c);
        expect(Math.abs(cocRadiusPixels(1e9, h, 14, 16, 20.25, 1080)) * 2).toBeCloseTo((c / 20.25) * 1080, 2);
        // A long fast lens focused close: plenty.
        expect(maxCocPixels(0.1, 1000, 2, 85, 1.4, 20.25, 1080)).toBeGreaterThan(10);
    });
});

describe('the iris', () => {
    it('is a circle wide open with rounded blades, and grows corners stopped down', () => {
        const wideOpen = apertureShape(9, true, 1.4, 1.4);
        for (const phi of [0, 0.1, 0.2, Math.PI / 9]) expect(apertureBoundary(phi, wideOpen)).toBeCloseTo(1, 9);
        const stopped = apertureShape(9, true, 8, 1.4);
        const straight = apertureShape(9, false, 8, 1.4);
        // The corners stay on the circle; the middle of a side bulges past the straight chord, inside the circle.
        expect(apertureBoundary(Math.PI / 9, stopped)).toBeCloseTo(1, 9);
        const mid = apertureBoundary(0, stopped);
        expect(mid).toBeLessThan(1);
        expect(mid).toBeGreaterThan(Math.cos(Math.PI / 9));
    });

    it('makes the inscribed polygon with straight blades', () => {
        const straight = apertureShape(6, false, 4, 1.4);
        expect(apertureBoundary(0, straight)).toBeCloseTo(Math.cos(Math.PI / 6), 9);
        expect(apertureBoundary(Math.PI / 6, straight)).toBeCloseTo(1, 9);
    });

    it('is round for any camera that is not physical', () => {
        expect(physicalIris(null)).toEqual({ aperture: [0, 1, 0], squeeze: 1 });
    });
});

describe('shutter, noise and white balance', () => {
    it('blurs for as long as the shutter is open', () => {
        expect(shutterFraction(1 / 120, 1 / 60)).toBeCloseTo(0.5, 9);   // 180 degrees
        expect(shutterFraction(1 / 50, 1 / 60)).toBeCloseTo(1.2, 9);
        expect(shutterFraction(1 / 1000, 1 / 60)).toBeCloseTo(0.06, 9);
    });

    it('is noisier at a higher ISO and on a smaller sensor', () => {
        const pixels = 1920 * 1080;
        const ff100 = sensorNoiseSigma(100, 36, 20.25, pixels, 'off');
        const ff6400 = sensorNoiseSigma(6400, 36, 20.25, pixels, 'off');
        expect(ff6400 / ff100).toBeCloseTo(8, 6);   // shot noise: sqrt(64)
        const phone = sensorNoiseSigma(6400, 6.17, 3.47, pixels, 'off');
        expect(phone).toBeGreaterThan(ff6400 * 5);
        expect(sensorNoiseSigma(6400, 36, 20.25, pixels, 'high')).toBeLessThan(ff6400);
    });

    it('leaves colour alone at 6500 K and turns a black body of its own temperature white', () => {
        const d65 = whiteBalanceGains(6500);
        for (const g of d65) expect(g).toBeCloseTo(1, 9);
        const tungsten = kelvinToRgb(3200), white = kelvinToRgb(6500);
        const gains = whiteBalanceGains(3200);
        const seen = tungsten.map((c, i) => c * gains[i]);
        // As white as a D65 white: the same proportions.
        expect(seen[0] / seen[1]).toBeCloseTo(white[0] / white[1], 6);
        expect(seen[2] / seen[1]).toBeCloseTo(white[2] / white[1], 6);
        // Luminance kept, so the white balance does not move the exposure.
        expect(0.2126 * gains[0] + 0.7152 * gains[1] + 0.0722 * gains[2]).toBeCloseTo(1, 9);
    });
});

describe('PhysicalCameraNode', () => {
    it('is a camera, of its own type', () => {
        const node = new PhysicalCameraNode('cam');
        expect(node).toBeInstanceOf(CameraNode);
        expect(node.nodeType).toBe('physicalCamera');
        expect(isPhysicalCamera(node)).toBe(true);
        expect(isCameraType('physicalCamera') && isCameraType('camera') && !isCameraType('camera2D')).toBe(true);
        expect(node.camera.lens?.focalLength).toBe(35);
    });

    it('keeps the aperture inside the lens and the focus past its minimum', () => {
        const node = new PhysicalCameraNode('cam');
        node.aperture = 0.5;
        expect(node.aperture).toBe(1.4);
        node.apertureWidest = 2.8;
        expect(node.aperture).toBeGreaterThanOrEqual(2.8);
        node.focusDistance = 0.05;
        expect(node.focusDistance).toBe(0.3);
        node.sensorFormat = 'apsC';
        expect([node.sensorWidth, node.sensorHeight]).toEqual([23.6, 15.6]);
    });

    it('saves only what differs from the defaults, and reads it back', async () => {
        const node = new PhysicalCameraNode('cam');
        const plain = await node.serialize();
        expect(plain.physicalCamera).toEqual({});
        expect(plain.camera.fov).toBeGreaterThan(0);

        Object.assign(node, {
            sensorFormat: 'super35', focalLength: 85, apertureWidest: 1.2, aperture: 1.8, shutterSpeed: 1 / 50, iso: 800,
            ndFilter: 3, whiteBalance: 3200, bladeCount: 11, roundedBlades: false, squeeze: 1.33, gateFit: 'vertical',
            shiftY: 4, focusDistance: 2.5, vignettingCorrection: true, noiseReduction: 'high',
        });
        const json = await node.serialize();
        const root = new Node('root');
        parseNodeJson(root, json);
        const back = root.children[0] as PhysicalCameraNode;
        expect(back).toBeInstanceOf(PhysicalCameraNode);
        for (const key of ['sensorWidth', 'sensorHeight', 'focalLength', 'apertureWidest', 'aperture', 'shutterSpeed', 'iso',
            'ndFilter', 'whiteBalance', 'bladeCount', 'roundedBlades', 'squeeze', 'gateFit', 'shiftY', 'focusDistance',
            'vignettingCorrection', 'noiseReduction'] as const)
            expect(back[key], key).toEqual(node[key]);
    });

    it('reports its light meter against its own exposure', () => {
        const node = new PhysicalCameraNode('cam');
        expect(Number.isNaN(node.exposureLevel)).toBe(true);
        node.reportMeterReading(12);
        // Set for EV 15 in a scene that meters 12: three stops darker than the meter asks.
        expect(node.exposureLevel).toBeCloseTo(12 - node.ev100, 9);
        expect(node.exposureLevel).toBeLessThan(0);
    });
});

describe('the renderer reads it', () => {
    it('finds the physical camera a view is drawn through, and no other', () => {
        const node = new PhysicalCameraNode('cam');
        const view = createFrameView();
        view.camera = node.camera;
        view.feed = node;
        expect(viewPhysicalCamera(view)).toBe(node);
        view.capturing = true;
        expect(viewPhysicalCamera(view)).toBeNull();
        view.capturing = false;
        view.camera = new Camera();
        expect(viewPhysicalCamera(view)).toBeNull();
        view.feed = new CameraNode('plain', new Camera());
        expect(viewPhysicalCamera(view)).toBeNull();
    });

    it('blurs motion by the shutter over the frame', () => {
        const node = new PhysicalCameraNode('cam');
        node.shutterSpeed = 1 / 48;
        expect(physicalShutter(node, 1 / 24)).toBeCloseTo(0.5, 9);
    });

    it('ships the lens’s programs with a scene that has one', async () => {
        const use = createProgramUsage();
        usageFromSceneJson({ type: 'node', children: [await new PhysicalCameraNode('cam').serialize()] }, use);
        for (const name of ['dofCoc', 'dofGather', 'dofComposite', 'vignette', 'filmGrain', 'exposureMeter'])
            expect(use.names.has(name), name).toBe(true);
    });
});
