import { describe, it, expect } from 'vitest';
import { mat4, vec3 } from 'gl-matrix';
import './helpers/features';
import { Node } from '../src/cleo';
import { Camera } from '../src/core/camera';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { createFrameView } from '../src/graphics/render/frameView';
import { Visibility } from '../src/graphics/render/visibility';
import { AutoExposure, ExposureViewState } from '../src/graphics/render/autoExposure';
import { CAMERA_PREVIEW_SUPERSAMPLE, cameraPreviewShadowSphere, cameraPreviewSize2D, cameraPreviewTargetSize } from '../src/graphics/render/cameraPreview';
import { Renderer } from '../src/graphics/renderer';
import { methodBody, rendererSource } from './helpers/rendererSource';

// Studio's camera preview card (Renderer.setCameraPreview, render/cameraPreview.ts): the selected camera drawn after
// the editing view as the application will draw it. What can run without a GPU is tested as it runs; the wiring is
// pinned by its source, as the other preview tests are.

describe('the card picture', () => {
    it('is drawn larger than it shows, never past the frame and never under the card', () => {
        expect(cameraPreviewTargetSize(288, 162, 1920, 1080)).toEqual([288 * CAMERA_PREVIEW_SUPERSAMPLE, 162 * CAMERA_PREVIEW_SUPERSAMPLE]);
        // A small frame: the card's picture no larger than the frame across.
        const [w, h] = cameraPreviewTargetSize(288, 162, 800, 600);
        expect(w).toBeLessThanOrEqual(800);
        expect(w / h).toBeCloseTo(288 / 162, 2);
        // A frame smaller than the card: the card's own size.
        expect(cameraPreviewTargetSize(288, 162, 200, 100)).toEqual([288, 162]);
    });

    it("draws a 2D camera a whole number of times its reference resolution, at the card's shape", () => {
        // 16:9: the reference itself, as many times over as the supersampling has room for.
        expect(cameraPreviewSize2D(288, 162, [480, 270], 1)).toEqual([960, 540]);
        // A taller card shows more above and below, never less than the reference.
        expect(cameraPreviewSize2D(288, 180, [480, 270], 1)).toEqual([960, 600]);
        // A wider one, more at the sides.
        expect(cameraPreviewSize2D(288, 144, [480, 270], 1)).toEqual([1080, 540]);
        // A reference larger than that still draws once over.
        expect(cameraPreviewSize2D(288, 162, [1920, 1080], 1)).toEqual([1920, 1080]);
        // A zoom that is a whole scale only further up: 3 screen pixels to an art pixel at 4 times.
        expect(cameraPreviewSize2D(288, 162, [480, 270], 0.75)).toEqual([1920, 1080]);
        // One that is none within reach takes the scale that comes nearest: 3 of 4, where 1 of 2 would be half as big.
        expect(cameraPreviewSize2D(288, 162, [480, 270], 0.9)).toEqual([1920, 1080]);
        expect(cameraPreviewSize2D(288, 162, [480, 270], 1.5)).toEqual([960, 540]);
    });
});

describe('the card sun shadow', () => {
    const camera = (type: 'perspective' | 'orthographic') => {
        const cam = new Camera({ type, fov: 60, near: 0.1, far: 500, left: -5, right: 5, bottom: -5, top: 5 });
        cam.position = vec3.fromValues(10, 2, 0);
        cam.eye = vec3.fromValues(10, 2, -1);
        return cam;
    };

    it('is fit round the part of the view shadows reach, ahead of the camera', () => {
        const cam = camera('perspective');
        const sphere = cameraPreviewShadowSphere(cam, 16 / 9, 80, { center: vec3.create(), radius: 0 });
        // Every corner of the slice [near, 80] is inside it.
        const inv = mat4.invert(mat4.create(), mat4.multiply(mat4.create(),
            mat4.perspective(mat4.create(), Math.PI / 3, 16 / 9, 0.1, 80), cam.viewMatrix))!;
        for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
            const p = vec3.transformMat4(vec3.create(), [x, y, z], inv);
            expect(vec3.distance(p, sphere.center)).toBeLessThanOrEqual(sphere.radius + 1e-3);
        }
        // Ahead of the camera (it looks down -Z), not round it.
        expect(sphere.center[2]).toBeLessThan(0);
        // Not past the far plane: a reach beyond it is the far plane's.
        const far = cameraPreviewShadowSphere(cam, 16 / 9, 1e6, { center: vec3.create(), radius: 0 });
        expect(far.radius).toBeLessThan(cameraPreviewShadowSphere(cam, 16 / 9, 2000, { center: vec3.create(), radius: 0 }).radius + 1);
    });

    it('fits an orthographic view by its box', () => {
        const sphere = cameraPreviewShadowSphere(camera('orthographic'), 2, 50, { center: vec3.create(), radius: 0 });
        expect(sphere.radius).toBeGreaterThan(25);
        expect(sphere.radius).toBeLessThan(40);
    });
});

describe('what the card draws', () => {
    // `layerHidden` reads only the frame view, so it is asked of a bare one.
    const hidden = (view: ReturnType<typeof createFrameView>, node: Node) =>
        Visibility.prototype.layerHidden.call({ _view: view } as unknown as Visibility, node);

    it('leaves out every editor-owned node, and only in the card', () => {
        const view = createFrameView();
        const prop = new Node('prop');
        const icon = new Node('__editor__icon');
        const iconPart = new Node('part');
        icon.addChild(iconPart);
        expect(hidden(view, prop)).toBe(false);
        expect(hidden(view, icon)).toBe(false);
        view.feed = new CameraNode('Shot', new Camera({ type: 'perspective' }));
        expect(hidden(view, prop)).toBe(false);
        expect(hidden(view, icon)).toBe(true);
        expect(hidden(view, iconPart)).toBe(true);
        // Its render layers still apply.
        view.renderMask = 0;
        expect(hidden(view, prop)).toBe(true);
    });

    it('draws no Studio chrome and no selection outline', () => {
        expect(methodBody('renderEditorOverlay')).toContain('if (this._host.thumbnailMode || this._view.feed) return;');
        const source = rendererSource();
        expect(source.match(/if \(this\._view\.feed\) return;\n\s+const selection = this\._sys\.overlays\.selectionToDraw\(scene\);/g)?.length).toBe(2);
        expect(methodBody('_buildPostGraph')).toContain('this._post.outlineActive && !this._view.feed');
    });

    it("runs its camera's post chain and screen materials, not the active camera's", () => {
        const active = new CameraNode('Main', new Camera({ type: 'perspective' }));
        const shown = new CameraNode('Shot', new Camera({ type: 'perspective' }));
        shown.postChain = [{ effect: 'bloom', enabled: false }];
        const view = createFrameView();
        const chainOf = (allowed = true) => (Renderer.prototype as any)._viewChain
            .call({ _view: view, _postProcessingAllowed: allowed }, { activeCamera: active });
        expect(chainOf().camera).toBe(active);
        view.preview = true;             // a pane: no chain of its own
        expect(chainOf().chain).toEqual([]);
        view.feed = shown;               // the card, inside the preview path
        expect(chainOf().camera).toBe(shown);
        expect(chainOf().chain[0]).toEqual({ effect: 'bloom', enabled: false });
        expect(chainOf(false).chain).toEqual([]);
        expect(methodBody('_buildPostGraph')).toContain('chain: authored } = this._viewChain(scene);');
    });

    it("never redraws the editing view's cascades: it draws a map of its own", () => {
        const card = methodBody('_renderCameraPreview');
        expect(card).not.toContain('requestFullUpdate');
        const view = methodBody('_renderPreviewView');
        const own = view.slice(view.indexOf('if (card) {'), view.indexOf('} else if (shadowLight'));
        expect(own).toContain('beginViewShadows');
        expect(own).not.toContain('renderCascades');
    });
});

describe('the card exposure', () => {
    const exposure = () => {
        const view = createFrameView();
        const ae = new AutoExposure({ ev100: 15 }, view, {} as any, {} as any, {} as any, {} as any, {} as any,
                                    { capture: { presentTarget: null } } as any);
        return { ae, view };
    };
    const sample = (ae: AutoExposure, encoded: number) => (ae as any)._onExposureSample(encoded);

    it("meters and adapts into its own state, leaving the editing view's alone", () => {
        const { ae } = exposure();
        sample(ae, 0.6);
        const mainEV = ae.exposureEV;
        expect(ae.exposureMetered).toBe(true);
        const card = new ExposureViewState();
        ae.withViewState(card, () => sample(ae, 0.3));
        expect(card.exposureMetered).toBe(true);
        expect(card.exposureEV).not.toBeCloseTo(mainEV, 3);
        // The editing view's adaptation is where it was.
        expect(ae.exposureEV).toBe(mainEV);
        // And its state is back in force after the card, even when the card throws.
        expect(() => ae.withViewState(card, () => { throw new Error('a pass failed'); })).toThrow();
        sample(ae, 0.6);
        expect(ae.exposureEV).toBe(mainEV);
    });

    it("resolves the exposure volumes at the card's own camera", () => {
        const body = methodBody('_applyPostProcessing');
        expect(body).toContain('if (!this._view.preview || this._view.feed) this._autoExposure.resolveExposure();');
        expect(methodBody('_meterScene')).toContain('(this._view.preview && !this._view.feed)');
    });
});
