// The renderer's side of the Gaussian splats feature (src/modules/splats): each Gaussian Splats node's splats in data
// textures, its draw order in an instance buffer, and the draw among the transparent things of the scene.
//
//   prepare     the prologue, no pass open: each node keeps its order fresh (the sort worker), the parts that
//               arrived are written into its textures, a new order into its instance buffer, and, when the view
//               moved, its view-dependent colours are worked out again (splatColor.wgsl, one texel a splat)
//   drawNodes   among the transparents, far to near with them (ForwardPass): premultiplied quads over the scene,
//               depth tested and never written (splatDraw.wgsl)
//
// The data textures are `width` texels wide (a power of two dividing a part's 65536 splats), so every part fills
// whole rows of each of them and uploads in one write.

import { mat4 } from 'gl-matrix';
import type { Scene } from '../../core/scene/scene';
import type { SplatNode } from '../../core/scene/nodes/splatNode';
import { partLayout, shTexels, fromHalf } from '../../splats/container';
import type { SplatPartUpload } from '../../splats/stream';
import { frameStats } from '../renderStats';
import { device } from '../rhi/deviceHandle';
import type { RenderPassEncoder } from '../rhi/device';
import type { Buffer as GpuBuffer, BindGroup, RenderPipeline, RenderTarget } from '../rhi/resources';
import { BufferUsage, ShaderStage, type BlendState, type TextureFormat, type VertexBufferLayout } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { Texture } from '../texture';
import { Logger } from '../../core/logger';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { ViewProjection } from './viewProjection';
import type { RenderSubsystems } from './subsystems';
import SplatDrawProgram from '../shaders/wgsl/splatDraw.wgsl';
import SplatColorProgram from '../shaders/wgsl/splatColor.wgsl';

export interface SplatPassesHost {
    readonly renderWidth: number;
    readonly renderHeight: number;
    readonly thumbnailMode: boolean;
    readonly deferPipelines: boolean;
}

/** Premultiplied over, destination alpha (the bloom mask) untouched. */
const PREMULTIPLIED_KEEP_ALPHA: BlendState = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

/** One node's GPU side. */
interface SplatGpu {
    assetId: string;
    count: number;
    /** Splats drawn: all of them, unless the textures could not hold them all. */
    drawable: number;
    width: number;
    degree: number;
    centres: Texture;
    covariance: Texture;
    colour: Texture;
    harmonics: Texture | null;
    resolved: Texture | null;
    order: GpuBuffer;
    orderVersion: number;
    /** What the colours were last resolved for: the order version, and the degree drawn. */
    resolvedFor: string;
    uploaded: number;
    groups: Map<string, BindGroup>;
    /** The frame its node was last in the scene on screen. */
    seen: number;
}

/**
 * Frames a node's textures outlive it leaving the scene on screen: while the editor plays a copy of the scene, or a
 * preview draws another one, the first scene's captures are not thrown away and read again at once.
 */
const KEEP_UNSEEN_FRAMES = 120;

export class SplatPasses {
    constructor(private readonly _host: SplatPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _projection: ViewProjection,
                private readonly _sys: RenderSubsystems) {}

    private readonly _nodes = new Map<SplatNode, SplatGpu>();
    private readonly _pipelines = new Map<string, RenderPipeline>();
    private readonly _building = new Set<string>();
    private _frame = 0;
    private _failed = false;
    private readonly _viewProj = mat4.create();
    private readonly _viewModel = mat4.create();
    private _drawLayout: VertexBufferLayout | null = null;

    public get pendingPipelines(): number { return this._building.size; }

    /** The splat nodes this frame can draw, for the transparent plan (after {@link prepare}). */
    public visibleNodes(scene: Scene): SplatNode[] {
        if (this._failed || this._host.thumbnailMode || this._view.capturing) return [];
        const out: SplatNode[] = [];
        const visibility = this._sys.visibility;
        for (const node of scene.splatNodes) {
            const gpu = this._nodes.get(node);
            if (!node.visible || !gpu || gpu.uploaded === 0 || !node.sorter.order) continue;
            const box = node.getBoundingBox();
            if (visibility.frustumCulling && !visibility.frustum.intersectsAABB(box.min, box.max)) continue;
            out.push(node);
        }
        return out;
    }

    /** Keep every node's data, order and colours up to date for this view. */
    public prepare(scene: Scene): void {
        // A thumbnail or a probe draws no splats, and says nothing of which captures are still wanted.
        if (this._failed || this._host.thumbnailMode || this._view.capturing) return;
        const nodes = scene.splatNodes;
        this._sweep(nodes);
        if (nodes.size === 0) return;
        // Asked for before there is a splat to draw, as the point clouds' are: a capture is read after its scene started.
        this._drawPipeline(this._targets.scene.renderTarget);
        this._colorPipeline();
        const camera = this._view.camera;
        const v = camera.viewMatrix;
        const forward = [-v[2], -v[6], -v[10]];
        try {
            for (const node of nodes) {
                if (!node.visible) continue;
                node.prepareView(camera.position, forward);
                const header = node.stream.header;
                if (!header) continue;
                const gpu = this._gpuOf(node);
                if (!gpu) continue;
                for (const upload of node.stream.takeUploads()) this._upload(gpu, upload);
                const order = node.sorter.order;
                if (order && node.sorter.orderVersion !== gpu.orderVersion) {
                    // The whole order: splats past what the textures hold are dropped by the vertex stage.
                    device.writeBuffer(gpu.order, 0, order.subarray(0, gpu.count));
                    gpu.orderVersion = node.sorter.orderVersion;
                }
                this._resolveColours(node, gpu);
            }
        } catch (error) {
            this._failed = true;
            Logger.print('error', ['Splat upload failed; Gaussian splats are not drawn for this session:', error], 'Splats');
        }
    }

    /** Draw `nodes` (far to near) over the scene colour, in a pass of their own. */
    public drawNodes(nodes: readonly SplatNode[]): void {
        if (nodes.length === 0 || this._failed) return;
        const target = this._targets.scene.renderTarget;
        const pipeline = this._drawPipeline(target);
        if (!pipeline) return;
        const pass = this._passes.beginFullscreenPass(target, 'splats', false, undefined, false);
        const shaders = ShaderManager.Instance;
        pass.setPipeline(pipeline);
        shaders.bind('splatDraw');
        const camera = this._view.camera;
        const projection = camera.projectionMatrix;
        const width = this._host.renderWidth, height = this._host.renderHeight;
        mat4.multiply(this._viewProj, this._projection.rasterProjection(projection), camera.viewMatrix);
        const orthographic = camera.type === 'orthographic';
        for (const node of nodes) {
            const gpu = this._nodes.get(node);
            if (!gpu) continue;
            const colour = node.drawnShDegree > 0 && gpu.resolved ? gpu.resolved : gpu.colour;
            pass.setBindGroup(0, this._group(gpu, pipeline, colour));
            mat4.multiply(this._viewModel, camera.viewMatrix, node.worldTransform);
            shaders.setUniform('u_viewProj', this._viewProj);
            shaders.setUniform('u_viewModel', this._viewModel);
            shaders.setUniform('u_model', node.worldTransform);
            shaders.setUniform('u_focal', [projection[0] * width / 2, projection[5] * height / 2, orthographic ? 1 : 0, node.splatScale]);
            shaders.setUniform('u_viewport', [width, height, gpu.width, gpu.drawable]);
            shaders.setUniform('u_params', [Math.max(1 / 255, node.minOpacity), node.brightness,
                                            1 / Math.max(1e-6, projection[0]), 1 / Math.max(1e-6, projection[5])]);
            shaders.setUniform('u_cropMin', [node.cropMin[0], node.cropMin[1], node.cropMin[2], node.cropEnabled ? 1 : 0]);
            shaders.setUniform('u_cropMax', [node.cropMax[0], node.cropMax[1], node.cropMax[2], 0]);
            shaders.setUniform('u_splatFrag', [this._view.preExposure, 0, 0, 0]);
            pass.setVertexBuffer(0, gpu.order);
            pass.draw(6, gpu.count);
            frameStats.splatsDrawn += gpu.drawable;
        }
        this._passes.endFullscreenPass(pass);
    }

    /** Free every capture's textures and its sort worker (another project is opening); the pipelines stay. */
    public releaseAll(): void {
        for (const [node, gpu] of this._nodes) { this._release(gpu); node.sorter.release(); }
        this._nodes.clear();
    }

    // ---------------------------------------------------------------------------------------------

    private _gpuOf(node: SplatNode): SplatGpu | null {
        let gpu = this._nodes.get(node);
        const header = node.stream.header!;
        if (gpu && (gpu.assetId !== node.stream.assetId || gpu.count !== header.count)) { this._release(gpu); this._nodes.delete(node); gpu = undefined; }
        if (gpu) return gpu;
        const max = device.capabilities.maxTextureSize;
        let width = 4096;
        while (width > max) width >>= 1;
        const count = header.count;
        const degree = header.shDegree;
        const texels = shTexels(degree);
        // The most splats every texture can hold (the harmonics take the most rows).
        const drawable = Math.min(count, Math.floor((max * width) / Math.max(2, texels)));
        if (drawable < count) Logger.warn(`Gaussian Splats '${node.name}': this device draws ${drawable} of its ${count} splats`, 'Splats');
        const rows = (perSplat: number) => Math.max(1, Math.ceil((count * perSplat) / width));
        const data = (format: TextureFormat, height: number) => {
            const t = new Texture({ format, loadOnly: true, mipMap: false, minFilter: 'nearest', magFilter: 'nearest', mipMapFilter: 'nearest', wrapping: 'clamp' });
            t.create(null, width, Math.min(max, height));
            return t;
        };
        let resolved: Texture | null = null;
        if (degree > 0) {
            resolved = new Texture({ format: 'rgba16float', unfiltered: true, mipMap: false, minFilter: 'nearest', magFilter: 'nearest', mipMapFilter: 'nearest', wrapping: 'clamp' });
            resolved.create(null, width, Math.min(max, rows(1)));
        }
        gpu = {
            assetId: node.stream.assetId, count, drawable, width, degree,
            centres: data('rgba32float', rows(1)),
            covariance: data('rgba16float', rows(2)),
            colour: data('rgba8unorm', rows(1)),
            harmonics: degree > 0 ? data('rgba8unorm', rows(texels)) : null,
            resolved,
            order: device.createBuffer({ label: 'splats.order', size: Math.max(4, count * 4), usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
            orderVersion: -1, resolvedFor: '', uploaded: 0, groups: new Map(), seen: this._frame,
        };
        this._nodes.set(node, gpu);
        // Its parts may have gone into textures since let go of.
        node.stream.rereadIfHandedOver();
        return gpu;
    }

    /** Write one part into the data textures: whole rows of each, from row part * SPLATS_PER_PART * texels / width. */
    private _upload(gpu: SplatGpu, upload: SplatPartUpload): void {
        if (upload.first >= gpu.drawable) return;
        const count = Math.min(upload.count, gpu.drawable - upload.first);
        const layout = partLayout(upload.count, gpu.degree);
        const bytes = upload.bytes;
        const width = gpu.width;
        const write = (texture: Texture, perSplat: number, section: { o: number }, component: 'f32' | 'f16' | 'u8') => {
            const firstRow = (upload.first * perSplat) / width;
            const rows = Math.ceil((count * perSplat) / width);
            const texels = rows * width;
            const used = count * perSplat * 4;
            if (component === 'f32') {
                const out = new Float32Array(texels * 4);
                out.set(new Float32Array(bytes.slice(section.o, section.o + used * 4).buffer));
                device.writeTexture(texture.rhiTexture, out, width, rows, 0, 0, 0, firstRow);
            } else if (component === 'f16') {
                const halves = new Uint16Array(bytes.slice(section.o, section.o + used * 2).buffer);
                if (device.capabilities.conventions.writeTextureConvertsFloatToHalf) {
                    const out = new Float32Array(texels * 4);
                    for (let i = 0; i < halves.length; i++) out[i] = fromHalf(halves[i]);
                    device.writeTexture(texture.rhiTexture, out, width, rows, 0, 0, 0, firstRow);
                } else {
                    const out = new Uint16Array(texels * 4);
                    out.set(halves);
                    device.writeTexture(texture.rhiTexture, out, width, rows, 0, 0, 0, firstRow);
                }
            } else {
                const out = new Uint8Array(texels * 4);
                out.set(bytes.subarray(section.o, section.o + used));
                device.writeTexture(texture.rhiTexture, out, width, rows, 0, 0, 0, firstRow);
            }
        };
        write(gpu.centres, 1, layout.centres, 'f32');
        write(gpu.covariance, 2, layout.covariance, 'f16');
        write(gpu.colour, 1, layout.colour, 'u8');
        if (gpu.harmonics) write(gpu.harmonics, shTexels(gpu.degree), layout.harmonics, 'u8');
        gpu.uploaded += count;
        // New splats: their colours are not resolved yet.
        gpu.resolvedFor = '';
    }

    /** Work out the view-dependent colours again when the order (the view) or the degree drawn changed. */
    private _resolveColours(node: SplatNode, gpu: SplatGpu): void {
        const degree = node.drawnShDegree;
        if (degree <= 0 || !gpu.resolved || !gpu.harmonics || gpu.uploaded === 0) return;
        const key = `${gpu.orderVersion}|${degree}`;
        if (key === gpu.resolvedFor) return;
        const header = node.stream.header!;
        const target = device.createRenderTarget({ label: 'splats.color', colorViews: [gpu.resolved.attachmentView] });
        const pipeline = this._colorPipeline();
        if (!pipeline) return;
        const local = node.localFrame();
        const eye = this._view.camera.position;
        const ex = local[0] * eye[0] + local[4] * eye[1] + local[8] * eye[2] + local[12];
        const ey = local[1] * eye[0] + local[5] * eye[1] + local[9] * eye[2] + local[13];
        const ez = local[2] * eye[0] + local[6] * eye[1] + local[10] * eye[2] + local[14];
        const b = header.shBasis;
        const range = (band: number) => {
            const r = header.shRanges[band - 1] ?? [0, 0];
            return [r[0], r[1] - r[0]];
        };
        const pass = this._passes.beginFullscreenPass(target, 'splats.color', false, undefined, false);
        const shaders = ShaderManager.Instance;
        pass.setPipeline(pipeline);
        shaders.bind('splatColor');
        shaders.setUniform('u_eye', [ex, ey, ez, degree]);
        shaders.setUniform('u_shBasis0', [b[0], b[1], b[2], 0]);
        shaders.setUniform('u_shBasis1', [b[3], b[4], b[5], 0]);
        shaders.setUniform('u_shBasis2', [b[6], b[7], b[8], 0]);
        shaders.setUniform('u_layout', [gpu.width, gpu.drawable, shTexels(gpu.degree), 0]);
        shaders.setUniform('u_band1', [...range(1), ...range(2)]);
        shaders.setUniform('u_band3', [...range(3), 0, 0]);
        let group = gpu.groups.get('color');
        if (!group) {
            group = device.createBindGroup({
                label: 'splats.color', layout: pipeline.layoutForGroup(0)!,
                entries: [
                    { binding: 0, textureView: gpu.centres.sampledView },
                    { binding: 1, textureView: gpu.colour.sampledView },
                    { binding: 2, textureView: gpu.harmonics.sampledView },
                ],
            });
            gpu.groups.set('color', group);
        }
        pass.setBindGroup(0, group);
        pass.draw(3);
        this._passes.endFullscreenPass(pass);
        gpu.resolvedFor = key;
    }

    private _group(gpu: SplatGpu, pipeline: RenderPipeline, colour: Texture): BindGroup {
        const key = colour === gpu.resolved ? 'draw:resolved' : 'draw:base';
        let group = gpu.groups.get(key);
        if (!group) {
            group = device.createBindGroup({
                label: 'splats.draw', layout: pipeline.layoutForGroup(0)!,
                entries: [
                    { binding: 0, textureView: gpu.centres.sampledView },
                    { binding: 1, textureView: gpu.covariance.sampledView },
                    { binding: 2, textureView: colour.sampledView },
                ],
            });
            gpu.groups.set(key, group);
        }
        return group;
    }

    private _drawPipeline(target: RenderTarget): RenderPipeline | null {
        const color = target.colorViews[0].texture.format;
        const depth = target.depthView?.texture.format;
        const key = `draw|${color}|${depth ?? '-'}`;
        return this._obtain(key, 'splatDraw', SplatDrawProgram, () => ({
            vertexLayouts: [this._orderLayout()],
            primitive: { topology: 'triangle-list' as const, cullMode: 'none' as const, frontFace: 'ccw' as const },
            ...(depth ? { depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'less-equal' as const } } : {}),
            colorTargets: [{ format: color, blend: PREMULTIPLIED_KEEP_ALPHA }],
        }));
    }

    private _colorPipeline(): RenderPipeline | null {
        return this._obtain('color', 'splatColor', SplatColorProgram, () => ({
            vertexLayouts: [],
            primitive: { topology: 'triangle-list' as const, cullMode: 'none' as const, frontFace: 'ccw' as const },
            colorTargets: [{ format: 'rgba16float' as TextureFormat }],
        }));
    }

    private _obtain(key: string, name: string, program: any, rest: () => object): RenderPipeline | null {
        const cached = this._pipelines.get(key);
        if (cached) return cached;
        if (this._building.has(key)) return null;
        try {
            const module = device.createShaderModule({
                label: name, program: name, stage: ShaderStage.VERTEX | ShaderStage.FRAGMENT,
                source: program.wgsl, entryPoints: program.entryPoints, resources: program.resources,
            });
            const descriptor = { label: name, vertex: module, fragment: module, ...rest() } as Parameters<typeof device.createRenderPipeline>[0];
            if (this._host.deferPipelines && device.createRenderPipelineAsync) {
                this._building.add(key);
                device.createRenderPipelineAsync(descriptor).then(p => { this._pipelines.set(key, p); this._building.delete(key); },
                    error => { this._building.delete(key); this._failed = true; Logger.print('error', ['Splat pipeline failed:', error], 'Splats'); });
                return null;
            }
            const pipeline = device.createRenderPipeline(descriptor);
            this._pipelines.set(key, pipeline);
            return pipeline;
        } catch (error) {
            this._failed = true;
            Logger.print('error', ['Splat pipeline failed; Gaussian splats are not drawn for this session:', error], 'Splats');
            return null;
        }
    }

    /** The order buffer: one splat index (u32) per instance. */
    private _orderLayout(): VertexBufferLayout {
        if (this._drawLayout) return this._drawLayout;
        const inputs = (SplatDrawProgram.vertexInputs ?? []) as readonly { name: string; location: number }[];
        const name = inputs.find(i => i.location === 0)?.name ?? '';
        this._drawLayout = { arrayStride: 4, stepMode: 'instance', attributes: [{ name, shaderLocation: 0, offset: 0, format: 'uint32' }] };
        return this._drawLayout;
    }

    private _sweep(nodes: ReadonlySet<SplatNode>): void {
        this._frame++;
        for (const [node, gpu] of this._nodes) {
            if (nodes.has(node)) { gpu.seen = this._frame; continue; }
            if (this._frame - gpu.seen < KEEP_UNSEEN_FRAMES) continue;
            this._release(gpu);
            this._nodes.delete(node);
            node.sorter.release();
        }
    }

    private _release(gpu: SplatGpu): void {
        gpu.centres.delete();
        gpu.covariance.delete();
        gpu.colour.delete();
        gpu.harmonics?.delete();
        gpu.resolved?.delete();
        gpu.order.destroy();
        gpu.groups.clear();
    }
}
