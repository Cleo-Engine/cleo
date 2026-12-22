import { mat4, vec3 } from 'gl-matrix';
import { Camera } from '../../core/camera';
import { pixelPerfectTargetSize } from '../../core/math';
import { isEditorOnlyNode } from '../../core/scene/editorNodes';
import type { Camera2DNode } from '../../core/scene/nodes/camera2DNode';
import type { ModelNode } from '../../core/scene/nodes/modelNode';
import type { Scene } from '../../core/scene/scene';
import { Framebuffer } from '../framebuffer';
import { ShaderManager } from '../systems/shaderManager';
import type { FrameTargets } from './frameTargets';
import type { FrameView } from './frameView';
import type { PassEncoder } from './passEncoder';
import type { LightingPasses } from './lighting';
import type { ShadowPasses } from './shadows';
import type { DecalSubsystem } from './featureSubsystems';
import type { Sprite2DPasses } from './sprites2d';
import type { EditorOverlays } from './editorOverlays';
import type { FullscreenPasses } from './fullscreenPasses';
import type { ViewProjection } from './viewProjection';
import type { PostEffects } from './postEffects';
import type { CustomMaterial } from '../material';
import { PixelUpscaleProgram } from './programs';

/** What the flat 2D frame reads from the renderer that owns it. */
export interface Frame2DHost {
    readonly thumbnailMode: boolean;
    readonly selectedNodeId: string | null;
    /** Every selected node, the primary among them (Renderer.setSelectedNodes). */
    readonly selectedNodeIds: ReadonlySet<string>;
    readonly clearColor: number[];
    /**
     * The view's camera's own passes (CameraNode.screenMaterials) as this frame needs them: those that run at the art
     * resolution, in order and ready to draw, and whether any of its passes reads the depth buffer.
     */
    ownPasses(scene: Scene): { art: readonly CustomMaterial[]; readsDepth: boolean };
}

/**
 * Whether `scene` shows anything lit in 2D: a visible lit sprite (not one of Studio's icons) or a visible lit layer
 * of a visible tilemap. What turns the flat frame's light grid on.
 */
export function hasLit2D(scene: Pick<Scene, 'sprites' | 'tilemaps'> & Partial<Pick<Scene, 'ribbons'>>): boolean {
    for (const node of scene.sprites) if (node.visible && !node.editorIcon && node.sprite?.lit) return true;
    for (const node of scene.ribbons ?? []) if (node.visible && node.ribbonParts().some(p => p.lit)) return true;
    for (const node of scene.tilemaps) {
        if (!node.visible) continue;
        for (const layer of node.tilemap.layers) if (layer.cfg.lit && layer.cfg.visible) return true;
    }
    return false;
}

/** Art pixels of margin round a pixel-perfect frame's low-resolution target, for the sub-pixel shift. */
const PIXEL_MARGIN = 2;

/**
 * The scene half of the flat 2D frame (`Renderer._renderFrame2D`): the background, the one sorted 2D pass
 * (tilemap layers, sprites and particles, render/sprites2d.ts), and Studio's chrome and selection mask.
 *
 * LIT 2D: a lit sprite (Sprite.lit) or a lit tilemap layer (TilemapLayerConfig.lit) takes the scene's lights
 * -- the same Light nodes as 3D, through this frame's light grid (an orthographic camera's one cluster) at the
 * fixed light exposure FLAT_2D_LIGHT_SCALE -- over the 2D ambient (RenderSettings.ambient2D). The grid is built
 * only when the scene has lit 2D content (or lit chrome): an all-unlit 2D application builds nothing more than before.
 * 2D SHADOWS: a light that Casts Shadows is blocked by the Light Occluder 2Ds, through this frame's occluder edges
 * (render/occluders2D.ts), built beside the light grid whenever anything is lit.
 *
 * Nothing 3D runs: no shadow maps, G-buffer, deferred lighting, sky, temporal resolve or exposure meter. A 2D
 * scene's 3D models are not drawn here at all -- a scene that mixes them in asks for the full pipeline
 * (`RenderSettings.pipeline2D: 'full'`).
 *
 * PIXEL-PERFECT (a Camera2DNode with `pixelPerfect`): the 2D pass draws into a target at the camera's art
 * resolution through a copy of the camera snapped to the art-pixel grid, and `pixelUpscale` scales that up
 * into the scene buffer unfiltered, shifted by the sub-pixel part of the camera's position. Everything
 * after -- the post chain, Studio's chrome -- runs at full resolution through the real camera. But for the
 * camera's own passes that ask for the art resolution (PostChainEntry.resolution): those run on the small
 * picture before it is scaled up, so what they draw is made of whole art pixels.
 */
export class Frame2DPasses {
    private readonly _shaderManager = ShaderManager.Instance;

    constructor(private readonly _host: Frame2DHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _fullscreen: FullscreenPasses,
                private readonly _projection: ViewProjection,
                private readonly _lighting: LightingPasses,
                private readonly _shadows: ShadowPasses,
                private readonly _decals: DecalSubsystem,
                private readonly _sprites: Sprite2DPasses,
                private readonly _overlays: EditorOverlays,
                private readonly _post: PostEffects) {}

    /** The chrome found among the scene's models this frame, reused so a frame allocates nothing. */
    private readonly _gizmos: ModelNode[] = [];
    private readonly _helpers: ModelNode[] = [];

    /** The pixel-perfect frame's art-resolution target, its snapped camera and the upscale's matrix. */
    private _lowRes: Framebuffer | null = null;
    private readonly _snapped = new Camera({ type: 'orthographic' });
    private readonly _inverse = mat4.create();
    private readonly _snappedViewProj = mat4.create();
    private readonly _upscaleMap = mat4.create();
    private readonly _eyeOffset = vec3.create();
    private readonly _snappedPosition = vec3.create();
    /** The two buffers the art-resolution passes run between, each made when a pass first writes it. */
    private readonly _artChain: (Framebuffer | null)[] = [null, null];
    private readonly _snappedInverse = mat4.create();

    /** Whether the last frame was pixel-perfect: its art-resolution passes have run, and the post chain leaves them out. */
    public pixelPerfect = false;

    /** The occluder edges' view: the world rectangle the camera sees, and its working space. */
    private readonly _viewRect: [number, number, number, number] = [0, 0, 0, 0];
    private readonly _viewInverse = mat4.create();
    private readonly _corner = vec3.create();

    /**
     * Draw the 2D scene. `pixel` is the active 2D camera when the frame is pixel-perfect, else null; it was
     * fitted to the screen (Camera2DNode.fitView) before the frame's matrices were built.
     */
    public render(scene: Scene, pixel: Camera2DNode | null = null): void {
        // Editor chrome among the models, split as the forward overlay splits it: a gizmo draws through
        // everything, a helper wireframe is occluded by the depth in front of it.
        const gizmos = this._gizmos, helpers = this._helpers;
        gizmos.length = 0;
        helpers.length = 0;
        for (const node of scene.models) {
            if (!node.visible || !isEditorOnlyNode(node)) continue;
            ((node as any).isGizmo ? gizmos : helpers).push(node);
        }

        // No shadow caster draws in this frame, so the shadow maps would still hold the last 3D frame's
        // depth (a 3D tab, or the scene before it became 2D). Cleared once, as the 3D frame does when it has
        // no caster; a no-op every frame after.
        this._shadows.shadowLight = null;
        this._shadows.shadowsActive = false;
        this._shadows.clearShadowMaps();

        // Chrome that is LIT (the camera gizmo is Blinn-Phong) reads the frame's lights from group 3, like
        // any forward draw: give it this frame's, from whatever lights the scene holds. So do lit sprites and lit
        // tilemap layers. Only when there is either: a published application's unlit 2D frame never builds a grid.
        const lit2D = hasLit2D(scene);
        this._view.lit2D = lit2D;
        if (lit2D || gizmos.length > 0 || helpers.length > 0) {
            this._passes.scope('lightGrid');
            this._lighting.buildLightGrid(scene);
            this._lighting.resetForwardLighting(scene);
            this._lighting.setSunOnForward(this._view.sun);
            this._lighting.bindShadowsToForwardShaders();
            this._lighting.bindEnvToForwardShaders(scene);
        }
        // The occluders' edges, for the lights that Cast Shadows, over what this view shows: only when anything is
        // lit, else the lit programs (a 3D frame's sprites too) are told there are none.
        if (lit2D) this._lighting.occluders2D.build(scene.lightOccluders2D, scene.lights, this._worldViewRect(), this._view.sun);
        else this._lighting.occluders2D.clear();
        // The editor-only decals (none in a 2D scene) the overlay draws, so last frame's never linger.
        this._decals.collectDecals(scene);

        // Nothing 2D writes the depth a pass can read, so it would still hold the last 3D frame's: all far.
        const own = this._host.ownPasses(scene);
        if (own.readsDepth)
            this._passes.endFullscreenPass(this._passes.beginFullscreenPass(this._targets.sceneDepth.renderTarget, '2d.clear', true));

        // The background: colour and depth together. Alpha 0, the empty bloom mask, as the 3D frame's
        // lighting pass clears it; a thumbnail clears to transparent black.
        this._passes.scope('2d');
        const cc = this._host.clearColor;
        const bg: [number, number, number, number] = this._host.thumbnailMode ? [0, 0, 0, 0] : [cc[0], cc[1], cc[2], 0];

        this.pixelPerfect = pixel !== null;
        if (pixel) this._renderPixelPerfect(scene, pixel, bg, own.art);
        else {
            this._passes.endFullscreenPass(this._passes.beginFullscreenPass(this._targets.scene.renderTarget, '2d.clear', true, bg, true));
            // Everything the scene shows, in one sorted, batched pass.
            if (this._passes.beginPass('2d')) this._sprites.render2DPass(scene);
        }

        // An application's view (a camera output) draws none of Studio's.
        if (this._view.feed) return;

        // Editor chrome, into the overlay layer the post chain never sees.
        this._overlays.renderEditorOverlay(scene, helpers, gizmos);

        // The selection silhouette: the selected sprites, and the hovered ones Studio outlines thin (a 2D scene's
        // models are not drawn, so neither is their outline).
        const selection = this._overlays.selectionToDraw(scene);
        this._passes.scope('outlineMask');
        this._overlays.renderSelectionMask({ models: [], sprites: selection.primary.sprites },
                                           { models: [], sprites: selection.others.sprites },
                                           { models: [], sprites: selection.hover.sprites });
    }

    /** The world rectangle this frame's camera sees (min x, min y, max x, max y), from its view-projection. */
    private _worldViewRect(): [number, number, number, number] {
        const inv = mat4.invert(this._viewInverse, this._view.viewProj);
        const rect = this._viewRect;
        rect[0] = rect[1] = Infinity;
        rect[2] = rect[3] = -Infinity;
        if (!inv) { rect[0] = rect[1] = rect[2] = rect[3] = 0; return rect; }
        const p = this._corner;
        for (let i = 0; i < 4; i++) {
            vec3.set(p, i & 1 ? 1 : -1, i & 2 ? 1 : -1, 0);
            vec3.transformMat4(p, p, inv);
            rect[0] = Math.min(rect[0], p[0]); rect[1] = Math.min(rect[1], p[1]);
            rect[2] = Math.max(rect[2], p[0]); rect[3] = Math.max(rect[3], p[1]);
        }
        return rect;
    }

    /**
     * The pixel-perfect half: the 2D pass at art resolution through the snapped camera, then scaled up into
     * the scene buffer (whose depth it clears, for the chrome that borrows it).
     */
    private _renderPixelPerfect(scene: Scene, camera2D: Camera2DNode, bg: [number, number, number, number],
                                art: readonly CustomMaterial[]): void {
        const logical = this._view.camera;
        // Rounded DOWN: mid zoom change the scale is fractional (Camera2DNode ROOM ZOOM), and the art-resolution target
        // must hold at least the view; the upscale below maps it by the real scale, whole or not.
        const scale = Math.max(1, Math.floor(camera2D.layout.scale + 1e-6));
        // Even sides, so the snapped camera's edges are whole art pixels (core/math pixelPerfectTargetSize).
        const [w, h] = pixelPerfectTargetSize(this._targets.scene.width, this._targets.scene.height, scale, PIXEL_MARGIN);
        const target = this._lowResTarget(w, h);

        // The camera snapped to the art-pixel grid, the target's size in art pixels.
        const ppu = Math.max(1e-6, camera2D.pixelsPerUnit);
        const snapped = this._snapped;
        const p = logical.position;
        vec3.set(this._snappedPosition, Math.round(p[0] * ppu) / ppu, Math.round(p[1] * ppu) / ppu, p[2]);
        vec3.subtract(this._eyeOffset, logical.eye, p);
        snapped.position = this._snappedPosition;
        snapped.eye = vec3.add(this._eyeOffset, this._snappedPosition, this._eyeOffset);
        snapped.up = logical.up;
        snapped.near = logical.near;
        snapped.far = logical.far;
        const half = h / (2 * ppu);
        snapped.left = -half; snapped.right = half; snapped.bottom = -half; snapped.top = half;
        snapped.resize(w, h);

        this._passes.endFullscreenPass(this._passes.beginFullscreenPass(target.renderTarget, '2d.clear', true, bg, true));
        if (this._passes.beginPass('2d')) {
            this._view.camera = snapped;
            try { this._sprites.render2DPass(scene, target.renderTarget); }
            finally { this._view.camera = logical; }
        }

        mat4.multiply(this._snappedViewProj, snapped.projectionMatrix, snapped.viewMatrix);
        const picture = art.length > 0 ? this._runArtPasses(scene, target, art) : target;

        // A screen clip position, back to the world through the real camera, on through the snapped one.
        mat4.invert(this._inverse, this._view.viewProj);
        this._projection.uvConsuming(this._inverse, this._inverse);
        mat4.multiply(this._upscaleMap, this._projection.uvProducing(this._snappedViewProj), this._inverse);

        const pass = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, '2d.upscale', true, bg, true);
        this._fullscreen.bind(pass, 'pixelUpscale', PixelUpscaleProgram, [picture.colors[0]]);
        this._shaderManager.setUniform('u_upscaleMap', this._upscaleMap);
        this._passes.drawFullscreenAndEnd(pass);
    }

    /** Run `passes` on the art-resolution `picture`, in order, and return the buffer the last of them wrote. */
    private _runArtPasses(scene: Scene, picture: Framebuffer, passes: readonly CustomMaterial[]): Framebuffer {
        if (!this._passes.beginPass('screenMaterials')) return picture;
        mat4.invert(this._snappedInverse, this._snappedViewProj);
        const invViewProj = this._projection.uvConsuming(this._snappedInverse, this._snappedInverse);
        const resolution: [number, number] = [picture.width, picture.height];
        const logical = this._view.camera;
        this._view.camera = this._snapped;
        let from = picture;
        try {
            passes.forEach((material, i) => {
                const to = this._artTarget(i % 2, picture.width, picture.height);
                this._post.screenMaterialPass(scene, material, from, to, { resolution, invViewProj });
                from = to;
            });
        } finally { this._view.camera = logical; }
        this._passes.scope('2d');
        return from;
    }

    /** One of the two buffers the art passes run between: the post chain's format, unfiltered, no depth. */
    private _artTarget(index: number, w: number, h: number): Framebuffer {
        const target = this._artChain[index] ??= new Framebuffer({ usage: 'color', colorAttachments: 1, depth: false, colorTextureOptions: {
            mipMap: false, format: 'rgba16float', minFilter: 'nearest', magFilter: 'nearest', wrapping: 'clamp',
        } });
        if (target.width !== w || target.height !== h) target.create(w, h);
        return target;
    }

    /** The art-resolution target, nearest-filtered, at `w` x `h`. Same formats as the scene buffer. */
    private _lowResTarget(w: number, h: number): Framebuffer {
        if (!this._lowRes) this._lowRes = new Framebuffer({ colorTextureOptions: {
            mipMap: false, precision: 'high', minFilter: 'nearest', magFilter: 'nearest', wrapping: 'clamp',
        } });
        if (this._lowRes.width !== w || this._lowRes.height !== h) this._lowRes.create(w, h);
        return this._lowRes;
    }

    /** Its buffers of the view's size, for a view of another size to swap (render/cameraOutputs.ts). */
    public get viewTargets(): Framebuffer[] {
        return [this._lowRes, ...this._artChain].filter((fbo): fbo is Framebuffer => fbo !== null);
    }

    /** Free the art-resolution buffers (a resize past them, a device loss). */
    public dispose(): void {
        this._lowRes?.destroy();
        this._lowRes = null;
        this._artChain.forEach((fbo, i) => { fbo?.destroy(); this._artChain[i] = null; });
    }
}
