import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Scene, sceneDimensionOf } from '../src/core/scene/scene';
import { Tilemap } from '../src/graphics/tilemap/tilemap';
import { RENDER_2D_DEFAULTS, RENDER_3D_DEFAULTS } from '../src/graphics/render/settingsTypes';
import { methodBody, rendererSource } from './helpers/rendererSource';
import { hasLit2D } from '../src/graphics/render/frame2d';
import { createFrameView } from '../src/graphics/render/frameView';
import { Camera2DNode } from '../src/core/scene/nodes/camera2DNode';
import { CustomMaterial } from '../src/graphics/material';
import { Renderer } from '../src/graphics/renderer';

// The flat 2D frame: a 2D scene (Scene.dimension) drawn with none of the 3D passes. These pin what it runs
// and what it does not, and the data that decides it.

describe('Scene.dimension', () => {
    it('is 3D by default and absent from a 3D scene file, so old saves read unchanged', async () => {
        const scene = new Scene();
        expect(scene.dimension).toBe('3D');
        const json = await scene.serialize(true);
        expect('dimension' in json.scene).toBe(false);
        const back = new Scene();
        back.parse(json, true);
        expect(back.dimension).toBe('3D');
    });

    it('round-trips a 2D scene through the scene file', async () => {
        const scene = new Scene();
        scene.dimension = '2D';
        const json = await scene.serialize(true);
        expect(json.scene.dimension).toBe('2D');
        const back = new Scene();
        back.parse(json, true);
        expect(back.dimension).toBe('2D');
    });

    it('reads only an explicit 2D as 2D', () => {
        expect(sceneDimensionOf({ dimension: '2D' })).toBe('2D');
        expect(sceneDimensionOf({ dimension: '3D' })).toBe('3D');
        expect(sceneDimensionOf({ dimension: 'flat' })).toBe('3D');
        expect(sceneDimensionOf({})).toBe('3D');
        expect(sceneDimensionOf(null)).toBe('3D');
    });

    it('resets on parse: a 3D scene parsed into a scene object that held a 2D one is 3D', async () => {
        const flat = new Scene();
        flat.dimension = '2D';
        const json = await new Scene().serialize(true);
        flat.parse(json, true);
        expect(flat.dimension).toBe('3D');
    });
});

describe('Tilemap.entitySort', () => {
    it("defaults to 'y' and is written only when it is a side view", () => {
        const map = new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 });
        expect(map.entitySort).toBe('y');
        expect('entitySort' in map.serialize()).toBe(false);
        map.entitySort = 'none';
        const json = map.serialize();
        expect(json.entitySort).toBe('none');
        expect(Tilemap.deserialize(json).entitySort).toBe('none');
        expect(Tilemap.deserialize({ ...json, entitySort: 'sideways' }).entitySort).toBe('y');
    });
});

describe('the flat 2D frame', () => {
    const frame = () => methodBody('_renderFrame2D');
    const passes = () => readFileSync(join(__dirname, '..', 'src', 'graphics', 'render', 'frame2d.ts'), 'utf-8').replace(/\r\n/g, '\n');

    it('is dispatched from render() for a 2D scene unless its settings ask for the full pipeline', () => {
        const render = methodBody('render');
        expect(render).toMatch(/scene\.dimension === '2D' && this\._pipeline2D === 'flat'/);
        expect(render).toContain('this._renderFrame2D(scene)');
        expect(render).toContain('this._renderFrame(scene)');
        // Leaving the flat frame drops the temporal histories it never kept up.
        expect(render).toMatch(/if \(this\._view\.flat2D && !flat\) this\.invalidateTemporalHistory\(\)/);
    });

    it('runs none of the 3D passes', () => {
        const body = frame() + passes();
        for (const needle of ['renderCascades', 'renderSpotShadows', 'renderPointShadows', 'geometryPass', 'deferredLightingPass',
                              'renderForwardOverlay', 'renderSky', 'renderVolumetricClouds', 'taaResolvePass', 'produceVelocity',
                              'meterScene', 'meterPass', 'updateIBL', 'updateSkyAtmosphere', '_gi.update', 'buildOcclusion',
                              'detectObjectMotion', 'ssilPass', 'ssrPass', 'decalReceiverPass', 'renderShelter'])
            expect(body, needle).not.toContain(needle);
    });

    it('draws the 2D pass, the Studio chrome and the selection, then the post chain', () => {
        const body = frame();
        expect(body).toContain('this._frame2D.render(scene, pixel)');
        expect(body).toContain('this._applyPostProcessing(scene)');
        expect(body.indexOf('this._frame2D.render(scene, pixel)')).toBeLessThan(body.indexOf('this._applyPostProcessing(scene)'));
        const scene = methodBody('render', passes());
        expect(scene).toContain('render2DPass(scene)');
        expect(scene).toContain('renderEditorOverlay(scene, helpers, gizmos)');
        expect(scene).toContain('renderSelectionMask({ models: [], sprites: selection.primary.sprites }');
        // The sprite Studio's hover card is open on is outlined thin, as in 3D.
        expect(scene).toContain('{ models: [], sprites: selection.hover.sprites }');
        // The background is cleared with its depth: nothing copied a G-buffer's into it.
        expect(scene).toMatch(/beginFullscreenPass\(this\._targets\.scene\.renderTarget, '2d\.clear', true, bg, true\)/);
    });

    it('draws a pixel-perfect 2D camera at art resolution through a snapped camera, then scales it up', () => {
        const pp = methodBody('_renderPixelPerfect', passes());
        expect(pp).toContain('Math.round(p[0] * ppu) / ppu');
        // Its target's sides even, so the snapped camera's edges are whole art pixels.
        expect(pp).toContain('pixelPerfectTargetSize(this._targets.scene.width, this._targets.scene.height, scale, PIXEL_MARGIN)');
        expect(pp).toMatch(/this\._view\.camera = snapped;\s*try \{ this\._sprites\.render2DPass\(scene, target\.renderTarget\); \}\s*finally \{ this\._view\.camera = logical; \}/);
        expect(pp).toContain("'2d.upscale'");
        expect(pp).toContain("this._fullscreen.bind(pass, 'pixelUpscale', PixelUpscaleProgram, [picture.colors[0]])");
        // Never for a capture, a thumbnail or a movie.
        expect(frame()).toMatch(/camera2D\.pixelPerfect && !this\._thumbnailMode && !this\._subsystems\.capture\.presentTarget\s*&& !this\._movie\.active && !this\._view\.capturing/);
    });

    it('builds the light grid only for lit 2D content or lit editor chrome, never for an unlit game', () => {
        const scene = methodBody('render', passes());
        expect(scene).toMatch(/if \(lit2D \|\| gizmos\.length > 0 \|\| helpers\.length > 0\) \{[^}]*buildLightGrid\(scene\)/);
        expect(scene).toContain('this._view.lit2D = lit2D;');
    });

    it('lights 2D content only where a visible lit sprite or a visible lit layer asks for it', () => {
        const sprite = (lit: boolean, extra: Record<string, unknown> = {}) => ({ visible: true, editorIcon: false, sprite: { lit }, ...extra });
        const map = (layers: { lit?: boolean; visible?: boolean }[], visible = true) =>
            ({ visible, tilemap: { layers: layers.map(cfg => ({ cfg: { visible: true, ...cfg } })) } });
        const scene = (sprites: unknown[], tilemaps: unknown[]) => ({ sprites: new Set(sprites), tilemaps: new Set(tilemaps) }) as any;
        expect(hasLit2D(scene([sprite(false)], [map([{}])]))).toBe(false);
        expect(hasLit2D(scene([sprite(true)], []))).toBe(true);
        // Studio's viewport icons and hidden sprites never count.
        expect(hasLit2D(scene([sprite(true, { editorIcon: true }), sprite(true, { visible: false })], []))).toBe(false);
        expect(hasLit2D(scene([], [map([{ lit: true }])]))).toBe(true);
        expect(hasLit2D(scene([], [map([{ lit: true, visible: false }])]))).toBe(false);
        expect(hasLit2D(scene([], [map([{ lit: true }], false)]))).toBe(false);
    });

    it('is unjittered, and leaves no previous view for a 3D frame to reproject through', () => {
        const body = frame();
        expect(body).toContain('this._view.taaJitterActive = false;');
        expect(body).toContain('this._view.hasPrevViewProj = false;');
        expect(body).toContain('this._temporal.motionBlurWillRun = false;');
    });

    it('exposes at 1 and never meters', () => {
        const source = rendererSource();
        expect(methodBody('resolveExposure', source)).toMatch(/if \(this\._view\.flat2D\) \{\s*this\._view\.exposure = 1;/);
        expect(methodBody('meteringActive', source)).toContain('this._view.flat2D) return false;');
    });

    it('leaves the post chain\'s depth and sky effects and the debug channels out', () => {
        const graph = methodBody('_buildPostGraph');
        expect(graph).toMatch(/godRaysEnabled \|\| this\._view\.flat2D\) continue/);
        expect(graph).toMatch(/'dof\.coc'\] \|\| this\._view\.flat2D\) continue/);
        expect(graph).toMatch(/!== 'orthographic' && !this\._view\.flat2D\)/);
        expect(graph).toMatch(/debugView !== 'final' && !this\._view\.flat2D\)/);
    });

    it('takes no depth snapshot for a sprite soft fade or a particle to read', () => {
        const source = rendererSource();
        expect(source).toMatch(/depth: this\._host\.thumbnailMode \|\| this\._view\.flat2D \? null/);
        expect(source).toMatch(/const live = blendClass !== BLEND_OVERLAY && !this\._host\.thumbnailMode && !this\._view\.flat2D/);
    });
});

describe("a 2D camera's own passes", () => {
    const material = (source = 'vec4 fragment() { return vec4(1.0); }') => {
        const mat = CustomMaterial.Create(null, 'screen');
        mat.fragmentSource = source;
        return mat;
    };
    const passesOf = (camera: Camera2DNode, notReady: CustomMaterial[] = [], thumbnail = false) => {
        const self = { _view: createFrameView(), _postProcessingAllowed: true, _thumbnailMode: thumbnail,
                       _post: { screenMaterialReady: (m: CustomMaterial) => !notReady.includes(m) },
                       _viewChain: (Renderer.prototype as any)._viewChain };
        return (Renderer.prototype as any)._ownPasses2D.call(self, { activeCamera: camera });
    };

    it('are the enabled ones that ask for the art resolution, in order, once they can draw', () => {
        const [a, b, c, d] = [material(), material(), material(), material()];
        const camera = new Camera2DNode('Camera 2D');
        camera.screenMaterials = [a, b, c, d];
        camera.postChain = [
            { effect: 'material:2', enabled: true, resolution: 'art' },
            { effect: 'material:1', enabled: true },
            { effect: 'material:0', enabled: true, resolution: 'art' },
            { effect: 'material:3', enabled: false, resolution: 'art' },
        ];
        expect(passesOf(camera).art).toEqual([c, a]);
        expect(passesOf(camera, [c]).art).toEqual([a]);
        expect(passesOf(camera, [], true).art).toEqual([]);
    });

    it('ask for the depth buffer to be cleared only when one reads it', () => {
        const camera = new Camera2DNode('Camera 2D');
        camera.screenMaterials = [material()];
        expect(passesOf(camera).readsDepth).toBe(false);
        camera.screenMaterials = [material('vec4 fragment() { return vec4(texture(u_depth, fragTexCoord).r); }')];
        expect(passesOf(camera).readsDepth).toBe(true);
        camera.postChain = [{ effect: 'material:0', enabled: false }];
        expect(passesOf(camera).readsDepth).toBe(false);
        const scene = methodBody('render', readFileSync(join(__dirname, '..', 'src', 'graphics', 'render', 'frame2d.ts'), 'utf-8').replace(/\r\n/g, '\n'));
        expect(scene).toContain('if (own.readsDepth)');
    });

    it('run between the 2D pass and the upscale, and not again in the post chain', () => {
        const source = readFileSync(join(__dirname, '..', 'src', 'graphics', 'render', 'frame2d.ts'), 'utf-8').replace(/\r\n/g, '\n');
        const pp = methodBody('_renderPixelPerfect', source);
        const drawn = pp.indexOf('render2DPass'), run = pp.indexOf('_runArtPasses'), up = pp.indexOf("'2d.upscale'");
        expect(drawn).toBeGreaterThan(-1);
        expect(run).toBeGreaterThan(drawn);
        expect(up).toBeGreaterThan(run);
        const graph = methodBody('_buildPostGraph');
        expect(graph).toContain('const artDone = this._view.flat2D && this._frame2D.pixelPerfect;');
        // A frame that is not pixel-perfect still runs them first, counting in art pixels.
        expect(graph).toContain('...(artDone ? [] : split.art), ...split.screen');
        expect(graph).toContain('camera2D.layout.virtualWidth, camera2D.layout.virtualHeight');
    });
});

describe('the 2D look', () => {
    it('shows authored pixels: no tone curve, bloom only past white', () => {
        expect(RENDER_2D_DEFAULTS.toneMapper).toBe('none');
        expect(RENDER_2D_DEFAULTS.bloomMode).toBe('threshold');
        expect(RENDER_2D_DEFAULTS.bloomThreshold).toBeGreaterThan(1);
    });

    it('has a 3D value for every key it sets', () => {
        expect(Object.keys(RENDER_3D_DEFAULTS).sort()).toEqual(Object.keys(RENDER_2D_DEFAULTS).sort());
    });
});
