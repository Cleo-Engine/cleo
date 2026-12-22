// The renderer's side of the Map tiles feature (src/modules/mapTiles): each Map Tiles node's pictures as textures and its
// tiles' surfaces as vertex buffers, drawn a tile a draw. In the frame:
//
//   prepare         the prologue, no pass open: the pictures that arrived are uploaded (a few a frame), each map chooses
//                   its tiles for this view, and the surfaces it lacks buffers for get them
//   gBufferPass     after the geometry pass, over the same G-buffer: the ground, lit with the scene (mapTile.wgsl)
//   forwardPass     in the forward pipeline: the ground, unlit, into the scene colour (mapTileForward.wgsl)
//   exactPass       once the scene is drawn: the maps in Exact colours again, their pictures as they are, into a layer
//                   of their own with its own depth; and against the scene's depth, for where they are what the camera
//                   sees (mapTileCover.wgsl)
//   compositeExact  the post graph's step after the display resolve: that layer over the image, there
//                   (mapTileComposite.wgsl)
//
// An Exact map is drawn into the G-buffer too, as lit ground: what stands on it is hidden, lit from below and exposed as
// it would be on ground. Only its colour is replaced, and see-through things drawn over it are replaced with it.

import { mat4, vec3 } from 'gl-matrix';
import type { Scene } from '../../core/scene/scene';
import type { MapCredit, MapTilesNode } from '../../core/scene/nodes/mapTilesNode';
import type { DrawnTile, GpuPart, PictureTile } from '../../mapTiles/content';
import type { FoundTile } from '../../mapTiles/loader';
import { MapCreditsLine } from '../../mapTiles/credits';
import { tileIndices, TILE_VERTEX_STRIDE } from '../../mapTiles/mesh';
import { frameStats } from '../renderStats';
import { device } from '../rhi/deviceHandle';
import type { RenderPassEncoder } from '../rhi/device';
import type { Buffer as GpuBuffer, RenderPipeline, RenderTarget } from '../rhi/resources';
import { BufferUsage, OVERLAY_COMPOSITE_BLEND, ShaderStage, type VertexBufferLayout } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { Texture } from '../texture';
import { Framebuffer } from '../framebuffer';
import { Logger } from '../../core/logger';
import { sizedTarget } from './featureSubsystems';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { BindGroupCache } from './bindGroups';
import type { FullscreenPasses } from './fullscreenPasses';
import type { ViewProjection } from './viewProjection';
import type { RenderSubsystems } from './subsystems';
import MapTileProgram from '../shaders/wgsl/mapTile.wgsl';
import MapTileForwardProgram from '../shaders/wgsl/mapTileForward.wgsl';
import MapTileCoverProgram from '../shaders/wgsl/mapTileCover.wgsl';
import MapTileCompositeProgram from '../shaders/wgsl/mapTileComposite.wgsl';

/** What MapTilesPasses reads from the renderer that owns it. */
export interface MapTilesPassesHost {
    readonly renderWidth: number;
    readonly renderHeight: number;
    readonly thumbnailMode: boolean;
    readonly deferred: boolean;
    /** Whether a pipeline missing this frame is built off the main thread and waited for (PipelineCache.deferring). */
    readonly deferPipelines: boolean;
    /** A movie render folds frames before the display resolve: an Exact map draws in the scene's light then. */
    readonly movieActive: boolean;
    /** Whether the camera is elsewhere than last frame. */
    cameraMoved(): boolean;
    /** What the canvas is in, for the credits line; null where there is no page. */
    readonly canvasParent: HTMLElement | null;
}

/** Pictures uploaded a frame at most: each one makes its smaller copies too. */
const UPLOADS_PER_FRAME = 12;
/** Frames a map's tiles outlive it leaving the scene on screen (a played copy, a preview of another scene). */
const KEEP_UNSEEN_FRAMES = 120;
/** A frame's share of an Exact map's outline, mixed over the frames before it: with the camera still, and moving. */
const COVER_SHARE_STILL = 0.1;
const COVER_SHARE_MOVING = 0.5;
/** Reading a picture along a slope at a grazing angle, which most of a map is seen at. */
const ANISOTROPY = 8;

class PictureTexture implements GpuPart {
    constructor(public readonly texture: Texture) {}
    public free(): void { this.texture.delete(); }
}

class SurfaceBuffer implements GpuPart {
    constructor(public readonly buffer: GpuBuffer) {}
    public free(): void { this.buffer.destroy(); }
}

type PipelineKind = 'mapTile' | 'mapTileForward';

export class MapTilesPasses {
    constructor(private readonly _host: MapTilesPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _bindGroups: BindGroupCache,
                private readonly _projection: ViewProjection,
                private readonly _fullscreen: FullscreenPasses,
                private readonly _sys: RenderSubsystems) {}

    /** The maps with tiles held, and the frame each was last in the scene on screen. */
    private readonly _seen = new Map<MapTilesNode, number>();
    private readonly _pipelines = new Map<string, RenderPipeline>();
    private readonly _building = new Set<string>();
    private readonly _credits = new MapCreditsLine();
    private _drawn: { node: MapTilesNode; tiles: readonly DrawnTile[] }[] = [];
    private _indexBuffer: GpuBuffer | null = null;
    private _layout: VertexBufferLayout | null = null;
    private _exactLayer: Framebuffer | null = null;
    /** Where the Exact maps are what the camera sees: this frame's answer, then the mix of the frames, this one's and the last's. */
    private _mask: Framebuffer | null = null;
    private _cover: Framebuffer | null = null;
    private _coverBefore: Framebuffer | null = null;
    /** The frame the mix was last made in: one that skipped a frame starts over. */
    private _coverFrame = -1;
    private _exactDrawn = false;
    private _frame = 0;
    private _failed = false;
    private readonly _viewProj = mat4.create();
    private readonly _model = mat4.create();

    /** Pipelines building off the main thread right now. */
    public get pendingPipelines(): number { return this._building.size; }
    /** Whether this frame has a map to draw (after {@link prepare}). */
    public get hasTiles(): boolean { return this._drawn.length > 0; }
    /** Whether an Exact map drew into its layer this view: the post graph composites it then. */
    public get exactDrawn(): boolean { return this._exactDrawn; }
    /** Its buffers of the view's size, for a view of another size to swap (render/cameraOutputs.ts). */
    public get viewTargets(): Framebuffer[] {
        return [this._exactLayer, this._mask, this._cover, this._coverBefore].filter((t): t is Framebuffer => !!t);
    }
    /** Another view of the frame starts: its Exact layer is its own. */
    public beginView(): void { this._exactDrawn = false; }

    /** Upload what arrived, choose this view's tiles for every map in `scene`, and make the buffers they need. */
    public prepare(scene: Scene): void {
        this._drawn = [];
        this._exactDrawn = false;
        // Not in a thumbnail or a capture (a probe, a GI bake), which say nothing of what the camera needs.
        if (this._failed || this._host.thumbnailMode || this._view.capturing) return;
        const maps = scene.mapTilesNodes;
        this._sweep(maps);
        if (maps.size === 0) { this._credits.remove(); return; }
        // Asked for before there is a tile to draw: the first arrive after the scene has started.
        if (this._host.deferred) this._pipeline('mapTile', this._targets.gBuffer.renderTarget);
        else this._pipeline('mapTileForward', this._targets.scene.renderTarget);
        const camera = this._view.camera;
        const visibility = this._sys.visibility;
        const view = {
            eye: camera.position,
            projScale: camera.projectionMatrix[5] * this._host.renderHeight / 2,
            orthographic: camera.type === 'orthographic',
            inView: (min: vec3, max: vec3) => !visibility.frustumCulling || visibility.frustum.intersectsAABB(min, max),
        };
        const credits: MapCredit[] = [];
        let uploads = UPLOADS_PER_FRAME;
        try {
            for (const node of maps) {
                if (!node.visible) continue;
                for (const tile of node.content.takeArrivals(uploads)) { this._upload(tile); uploads--; }
                const tiles = node.chooseTiles(view, this._frame);
                for (const t of tiles) t.surface.buffer ??= this._surfaceBuffer(t.surface.mesh.vertices);
                if (tiles.length === 0 || visibility.layerHidden(node)) continue;
                this._drawn.push({ node, tiles });
                if (node.showCredits) for (const c of node.credits) if (!credits.some(o => o.text === c.text)) credits.push(c);
            }
        } catch (error) {
            this._failed = true;
            this._drawn = [];
            Logger.print('error', ['Map tile upload failed; maps are not drawn for this session:', error], 'MapTiles');
        }
        this._credits.show(this._host.canvasParent, credits);
    }

    /** The maps' ground into the G-buffer, in a pass of its own over it (after the geometry pass). */
    public gBufferPass(): void {
        const target = this._targets.gBuffer.renderTarget;
        const pipeline = this._drawn.length > 0 ? this._pipeline('mapTile', target) : null;
        if (!pipeline) return;
        const pass = this._passes.beginFullscreenPass(target, 'mapTiles', false, undefined, false);
        for (const d of this._drawn) this._drawTiles(pass, pipeline, 'mapTile', d.node, d.tiles, 1, 1);
        this._passes.endFullscreenPass(pass);
    }

    /** The maps' ground straight into the scene colour (the forward pipeline, which has no G-buffer), unlit. */
    public forwardPass(): void {
        const target = this._targets.scene.renderTarget;
        const pipeline = this._drawn.length > 0 ? this._pipeline('mapTileForward', target) : null;
        if (!pipeline) return;
        const pass = this._passes.beginFullscreenPass(target, 'mapTiles', false, undefined, false);
        for (const d of this._drawn) this._drawTiles(pass, pipeline, 'mapTileForward', d.node, d.tiles, this._view.preExposure, 0);
        this._passes.endFullscreenPass(pass);
    }

    /** The maps in Exact colours into their layer. After the temporal resolve: what is drawn from there on stands still. */
    public exactPass(): void {
        if (this._view.wide || this._host.movieActive || this._host.thumbnailMode || this._view.capturing) return;
        const exact = this._drawn.filter(d => d.node.colours === 'exact');
        if (exact.length === 0) return;
        const layer = this._exactLayer = sizedTarget(this._exactLayer,
            () => new Framebuffer({ colorAttachments: 1, colorTextureOptions: { mipMap: false, precision: 'high' } }),
            this._host.renderWidth, this._host.renderHeight);
        const pipeline = this._pipeline('mapTileForward', layer.renderTarget);
        if (!pipeline) return;
        const pass = this._passes.beginFullscreenPass(layer.renderTarget, 'mapTiles.exact', true, [0, 0, 0, 0], true);
        for (const d of exact) this._drawTiles(pass, pipeline, 'mapTileForward', d.node, d.tiles, 1, 1);
        this._passes.endFullscreenPass(pass);
        this._exactDrawn = this._coverPass(exact);
    }

    /** Where `exact` are what the camera sees, into {@link _cover}. False while its pipeline is being built. */
    private _coverPass(exact: readonly { node: MapTilesNode; tiles: readonly DrawnTile[] }[]): boolean {
        const w = this._host.renderWidth, h = this._host.renderHeight;
        const make = () => new Framebuffer({ colorAttachments: 1, colorTextureOptions: { mipMap: false, wrapping: 'clamp' }, depth: false });
        const mask = this._mask = sizedTarget(this._mask, make, w, h);
        // The scene's own depth, which these tiles are in: they pass where nothing came to stand before them.
        const target = device.createRenderTarget({
            label: 'mapTiles.mask', colorViews: [mask.colors[0].attachmentView], depthView: this._targets.scene.depth.attachmentView,
        });
        const pipeline = this._pipeline('mapTileForward', target, false);
        if (!pipeline) return false;
        const draw = this._passes.beginFullscreenPass(target, 'mapTiles.mask', true, [0, 0, 0, 0], false);
        for (const d of exact) this._drawTiles(draw, pipeline, 'mapTileForward', d.node, d.tiles, 0, 1, true);
        this._passes.endFullscreenPass(draw);

        const last = this._cover;
        const cover = sizedTarget(this._coverBefore, make, w, h);
        this._cover = cover;
        this._coverBefore = last;
        // The offset the scene was drawn with, in clip space, as the uv it moved each pixel by. None: nothing to mix.
        const jitter = this._projection.jitterMatrix;
        const down = device.capabilities.conventions.originTopLeft ? -1 : 1;
        const jittered = jitter[12] !== 0 || jitter[13] !== 0;
        const mixes = jittered && !!last && last.width === w && last.height === h && this._coverFrame === this._frame - 1;
        this._coverFrame = this._frame;
        const pass = this._passes.beginFullscreenPass(cover.renderTarget, 'mapTiles.cover', false);
        this._fullscreen.bind(pass, 'mapTileCover', MapTileCoverProgram, [mask.colors[0], mixes ? last!.colors[0] : mask.colors[0]]);
        const shaders = ShaderManager.Instance;
        shaders.setUniform('u_texel', [1 / w, 1 / h, jitter[12] / 2, (down * jitter[13]) / 2]);
        shaders.setUniform('u_share', [!mixes ? 1 : this._host.cameraMoved() ? COVER_SHARE_MOVING : COVER_SHARE_STILL, 0, 0, 0]);
        this._passes.drawFullscreenAndEnd(pass);
        return true;
    }

    /** Lay the Exact layer over the resolved image (into the canvas, or a preview pane's own image). */
    public compositeExact(target?: RenderTarget): void {
        if (!this._exactDrawn || !this._exactLayer || !this._cover) return;
        const pass = this._passes.beginFullscreenPass(target ?? this._passes.screenTarget(), 'mapTiles.composite', false);
        this._fullscreen.bind(pass, 'mapTileComposite', MapTileCompositeProgram,
            [this._exactLayer.colors[0], this._cover.colors[0]], OVERLAY_COMPOSITE_BLEND);
        this._passes.drawFullscreenAndEnd(pass);
    }

    /** Let go of every map's tiles (another project is opening); the pipelines stay. */
    public releaseAll(): void {
        for (const node of this._seen.keys()) node.content.release();
        this._seen.clear();
        this._drawn = [];
        for (const t of this.viewTargets) t.destroy();
        this._exactLayer = this._mask = this._cover = this._coverBefore = null;
        this._credits.remove();
    }

    // ---------------------------------------------------------------------------------------------

    /**
     * `light`: what the colour is multiplied by. `alpha`: what is written beside it. `again`: exactly where the opaque
     * scene's pass drew them, for their alpha alone.
     */
    private _drawTiles(pass: RenderPassEncoder, pipeline: RenderPipeline, program: PipelineKind, node: MapTilesNode,
                       tiles: readonly DrawnTile[], light: number, alpha: number, again = false): void {
        const shaders = ShaderManager.Instance;
        const camera = this._view.camera;
        const projection = again ? this._projection.sceneProjection(camera.projectionMatrix) : this._projection.rasterProjection(camera.projectionMatrix);
        mat4.multiply(this._viewProj, projection, camera.viewMatrix);
        pass.setPipeline(pipeline);
        shaders.bind(program);
        pass.setIndexBuffer(this._indices(), 'uint16');
        const indexCount = tileIndices().length;
        // Without a picture the relief is all there is to see.
        const relief = node.imagery ? Math.min(1, Math.max(0, node.relief)) : 1;
        const textures: Texture[] = [this._bindGroups.fallbackTexture, this._bindGroups.fallbackTexture];
        if (again) pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, textures));
        // The same for every tile: a program keeps what it was last given.
        shaders.setUniform('u_viewProj', this._viewProj);
        shaders.setUniform('u_look', [node.overlayOpacity, node.brightness, relief, light]);
        shaders.setUniform('u_edge', [node.drawnRadius, alpha, 0, 0]);
        for (const t of tiles) {
            const buffer = (t.surface.buffer as SurfaceBuffer | null)?.buffer;
            if (!buffer) continue;
            if (!again) {
                // Set again for each: WebGL2 counts a pipeline's texture units up from one group to the next.
                pass.setPipeline(pipeline);
                textures[0] = this._textureOf(t.base);
                textures[1] = this._textureOf(t.overlay);
                pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, textures, undefined, t.surface));
            }
            const c = t.surface.mesh.centre;
            mat4.translate(this._model, node.worldTransform, c);
            shaders.setUniform('u_model', this._model);
            shaders.setUniform('u_centre', [c[0], c[1], c[2], 0]);
            shaders.setUniform('u_basePart', partOf(t.base));
            shaders.setUniform('u_overPart', partOf(t.overlay));
            pass.setVertexBuffer(0, buffer);
            pass.drawIndexed(indexCount);
            frameStats.mapTilesDrawn++;
        }
    }

    private _textureOf(found: FoundTile<PictureTile> | null): Texture {
        return (found?.tile.content?.texture as PictureTexture | null | undefined)?.texture ?? this._bindGroups.fallbackTexture;
    }

    private _upload(tile: PictureTile): void {
        const picture = tile.picture;
        if (!picture) return;
        // `flipY` is inverted in TextureConfig: true keeps the rows as they are, from the north down.
        const texture = new Texture({ flipY: true, wrapping: 'clamp', mipMap: true, anisotropy: ANISOTROPY });
        texture.uploadSource(picture as TexImageSource, picture.width, picture.height);
        tile.texture = new PictureTexture(texture);
        if ('close' in picture) picture.close();
        tile.picture = null;
    }

    private _surfaceBuffer(vertices: ArrayBuffer): SurfaceBuffer {
        const buffer = device.createBuffer({ label: 'mapTiles.surface', size: vertices.byteLength, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
        device.writeBuffer(buffer, 0, new Uint8Array(vertices));
        return new SurfaceBuffer(buffer);
    }

    private _indices(): GpuBuffer {
        if (this._indexBuffer) return this._indexBuffer;
        const indices = tileIndices();
        const buffer = device.createBuffer({ label: 'mapTiles.indices', size: indices.byteLength, usage: BufferUsage.INDEX | BufferUsage.COPY_DST });
        device.writeBuffer(buffer, 0, indices);
        return this._indexBuffer = buffer;
    }

    /** The draw pipeline for `target`'s formats; null while it is still being built off the main thread. */
    private _pipeline(name: PipelineKind, target: RenderTarget, depthWrite = true): RenderPipeline | null {
        const colors = target.colorViews.map(v => v.texture.format);
        const depth = target.depthView?.texture.format;
        const key = `${name}|${colors.join(',')}|${depth ?? '-'}|${depthWrite}`;
        const cached = this._pipelines.get(key);
        if (cached) return cached;
        if (this._building.has(key)) return null;
        const program = name === 'mapTile' ? MapTileProgram : MapTileForwardProgram;
        const module = device.createShaderModule({
            label: name, program: name, stage: ShaderStage.VERTEX | ShaderStage.FRAGMENT,
            source: program.wgsl, entryPoints: program.entryPoints, resources: program.resources,
        });
        const descriptor = {
            label: name, vertex: module, fragment: module,
            vertexLayouts: [this._vertexLayout()],
            // Both sides: a skirt is seen from whichever side its gap is on.
            primitive: { topology: 'triangle-list' as const, cullMode: 'none' as const, frontFace: 'ccw' as const },
            ...(depth ? { depthStencil: { format: depth, depthWriteEnabled: depthWrite, depthCompare: 'less-equal' as const } } : {}),
            colorTargets: colors.map(format => ({ format })),
        };
        const failed = (error: unknown) => {
            this._failed = true;
            Logger.print('error', ['Map tile pipeline failed; maps are not drawn for this session:', error], 'MapTiles');
        };
        try {
            if (this._host.deferPipelines && device.createRenderPipelineAsync) {
                this._building.add(key);
                device.createRenderPipelineAsync(descriptor).then(p => { this._pipelines.set(key, p); this._building.delete(key); },
                    error => { this._building.delete(key); failed(error); });
                return null;
            }
            const pipeline = device.createRenderPipeline(descriptor);
            this._pipelines.set(key, pipeline);
            return pipeline;
        } catch (error) {
            failed(error);
            return null;
        }
    }

    /** src/mapTiles/mesh.ts's vertex: position, place in the tile, normal. */
    private _vertexLayout(): VertexBufferLayout {
        if (this._layout) return this._layout;
        const inputs = (MapTileProgram.vertexInputs ?? []) as readonly { name: string; location: number }[];
        const at = (location: number) => inputs.find(i => i.location === location)?.name ?? '';
        return this._layout = {
            arrayStride: TILE_VERTEX_STRIDE, stepMode: 'vertex',
            attributes: [
                { name: at(0), shaderLocation: 0, offset: 0, format: 'float32x3' },
                { name: at(1), shaderLocation: 1, offset: 12, format: 'float32x2' },
                { name: at(2), shaderLocation: 2, offset: 20, format: 'snorm8x4' },
            ],
        };
    }

    /** Let go of the tiles of maps no longer in the scene on screen. */
    private _sweep(maps: ReadonlySet<MapTilesNode>): void {
        this._frame++;
        for (const node of maps) this._seen.set(node, this._frame);
        for (const [node, seen] of this._seen) {
            if (this._frame - seen < KEEP_UNSEEN_FRAMES) continue;
            node.content.release();
            this._seen.delete(node);
        }
    }
}

/** The part of a found picture a tile covers, for the shader; its w says whether there is one. */
function partOf(found: FoundTile<PictureTile> | null): number[] {
    return found?.tile.content?.texture ? [found.u, found.v, found.span, 1] : [0, 0, 1, 0];
}
