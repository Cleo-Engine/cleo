// The renderer's side of the Point clouds feature (src/modules/pointClouds): each Point Cloud node's octree nodes as
// GPU buffers, drawn as camera-facing quads into the G-buffer (or the scene colour, in the forward pipeline), and
// the eye-dome lighting that shades their edges. Three points in the frame:
//
//   prepare      the prologue, no pass open: each cloud chooses its nodes for this view (within its point budget)
//                and the nodes it has read are uploaded, a capped number of bytes a frame
//   gBufferPass  after the geometry pass, over the same G-buffer: unlit points, depth written (pointCloud.wgsl)
//   edlPass      straight after, before anything reads the G-buffer: the edges darkened (pointCloudEdl.wgsl)
//
// A node's 12-byte points are its vertex buffer as they were read (src/pointClouds/container.ts): one instance a
// point, the quad corners from the vertex index, nothing decoded on the CPU.

import { mat4 } from 'gl-matrix';
import { evaluateGradient, type Gradient } from '../../core/math';
import type { Scene } from '../../core/scene/scene';
import type { PointCloudNode } from '../../core/scene/nodes/pointCloudNode';
import { CLASS_SLOTS } from '../../pointClouds/classes';
import { POINT_STRIDE } from '../../pointClouds/container';
import { frameStats } from '../renderStats';
import { device } from '../rhi/deviceHandle';
import type { RenderPassEncoder } from '../rhi/device';
import type { Buffer as GpuBuffer, BindGroup, RenderPipeline, RenderTarget } from '../rhi/resources';
import { BufferUsage, ShaderStage, type BlendState, type VertexBufferLayout } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { Texture } from '../texture';
import { Logger } from '../../core/logger';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { PipelineCache } from './pipelineCache';
import type { BindGroupCache } from './bindGroups';
import type { ViewProjection } from './viewProjection';
import type { RenderSubsystems } from './subsystems';
import PointCloudProgram from '../shaders/wgsl/pointCloud.wgsl';
import PointCloudForwardProgram from '../shaders/wgsl/pointCloudForward.wgsl';
import PointCloudEdlProgram from '../shaders/wgsl/pointCloudEdl.wgsl';

/** What PointCloudPasses reads from the renderer that owns it. */
export interface PointCloudPassesHost {
    readonly renderWidth: number;
    readonly renderHeight: number;
    readonly thumbnailMode: boolean;
    /** Whether the frame has a G-buffer (the deferred pipeline), which is where the points go then. */
    readonly deferred: boolean;
    /** Whether a pipeline missing this frame is built off the main thread and waited for (PipelineCache.deferring). */
    readonly deferPipelines: boolean;
}

/** Bytes of points uploaded a frame at most: the rest wait for the next. */
const UPLOAD_BYTES_PER_FRAME = 24 << 20;
/**
 * Frames a cloud's buffers outlive it leaving the scene on screen: while the editor plays a copy of the scene, or a
 * preview draws another one, the first scene's points are not thrown away and uploaded again at once.
 */
const KEEP_UNSEEN_FRAMES = 120;

/** The EDL's darkening, multiplied into the colour already there; the alpha (ambient occlusion) left alone. */
const MULTIPLY_BLEND: BlendState = {
    color: { srcFactor: 'dst', dstFactor: 'zero', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

interface NodeBuffer {
    buffer: GpuBuffer;
    /** The bytes it was made from: a node read again (after an eviction) is uploaded again. */
    bytes: Uint8Array;
    count: number;
}

/** One cloud's GPU side. */
interface CloudGpu {
    assetId: string;
    buffers: Map<number, NodeBuffer>;
    palette: Texture;
    gradient: Texture;
    paletteKey: string;
    gradientKey: string;
    groups: Map<RenderPipeline, BindGroup>;
    /** The nodes this frame draws (the ones with a buffer). */
    draw: number[];
    /** Those nodes as the vertex stage walks them (see _syncTree), and the deepest level among them. */
    tree: Texture;
    treeRows: number;
    treeDraw: number[];
    deepest: number;
    /** The frame it was last in the scene on screen. */
    seen: number;
}

/** The tree texture's width: eight texels a node. */
const TREE_WIDTH = 1024;

type PipelineKind = 'gbuffer' | 'forward';

/** A small table the vertex stage reads by texel, empty. */
function dataTexture(width: number, height = 1): Texture {
    const t = new Texture({ mipMap: false, wrapping: 'clamp', minFilter: 'nearest', magFilter: 'nearest' });
    t.createFromData(new Uint8Array(width * height * 4), width, height);
    return t;
}

export class PointCloudPasses {
    constructor(private readonly _host: PointCloudPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _bindGroups: BindGroupCache,
                private readonly _projection: ViewProjection,
                private readonly _sys: RenderSubsystems) {}

    private readonly _clouds = new Map<PointCloudNode, CloudGpu>();
    private readonly _pipelineCache = new Map<string, RenderPipeline>();
    private readonly _building = new Set<string>();
    private _frame = 0;
    private _failed = false;
    private _drawn: PointCloudNode[] = [];
    private _edl = false;
    private readonly _viewProj = mat4.create();
    private _layout: VertexBufferLayout | null = null;

    /** Pipelines building off the main thread right now. */
    public get pendingPipelines(): number { return this._building.size; }

    /** Whether this frame has points to draw (after {@link prepare}). */
    public get hasPoints(): boolean { return this._drawn.length > 0; }

    /**
     * Choose and upload this frame's nodes, for every Point Cloud in `scene`. Not in a thumbnail or a capture
     * (a probe, a GI bake): points are the camera's view of a scan, not part of the lighting.
     */
    public prepare(scene: Scene): void {
        this._drawn = [];
        this._edl = false;
        if (this._failed || this._host.thumbnailMode || this._view.capturing) return;
        const clouds = scene.pointClouds;
        if (clouds.size === 0) { this._sweep(clouds); return; }
        this._warm();
        const camera = this._view.camera;
        const projection = camera.projectionMatrix;
        const visibility = this._sys.visibility;
        const view = {
            eye: camera.position,
            projScale: projection[5] * this._host.renderHeight / 2,
            orthographic: camera.type === 'orthographic',
            inView: (min: any, max: any) => !visibility.frustumCulling || visibility.frustum.intersectsAABB(min, max),
        };
        let budget = UPLOAD_BYTES_PER_FRAME;
        try {
            for (const node of clouds) {
                if (!node.visible) continue;
                const chosen = node.chooseNodes(view, this._view.frameIndex);
                const gpu = this._gpuOf(node);
                gpu.draw = [];
                for (const index of chosen) {
                    const bytes = node.stream.bytes(index);
                    if (!bytes) continue;
                    let held = gpu.buffers.get(index);
                    if (held && held.bytes !== bytes) { held.buffer.destroy(); gpu.buffers.delete(index); held = undefined; }
                    if (!held) {
                        if (budget <= 0) continue;
                        const buffer = device.createBuffer({ label: 'pointCloud.node', size: bytes.byteLength, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
                        device.writeBuffer(buffer, 0, bytes);
                        budget -= bytes.byteLength;
                        held = { buffer, bytes, count: bytes.byteLength / POINT_STRIDE };
                        gpu.buffers.set(index, held);
                    }
                    gpu.draw.push(index);
                }
                // A node the stream let go of goes from the GPU too.
                for (const [index, held] of gpu.buffers) {
                    if (node.stream.bytes(index) === held.bytes) continue;
                    held.buffer.destroy();
                    gpu.buffers.delete(index);
                }
                this._syncTextures(node, gpu);
                this._syncTree(node, gpu);
                // Its content is complete once every node its view needs is read and on the GPU; until then a node
                // that waits for it (Show while streaming off) is not drawn.
                if (!node.contentReveal.revealed && node.cutComplete && gpu.draw.length === chosen.length) node.contentReveal.reveal(node);
                // Prepared as the editing view chose, drawn only where the view draws its render layers.
                if (gpu.draw.length > 0 && node.contentShown && !visibility.layerHidden(node)) {
                    this._drawn.push(node);
                    if (node.edlStrength > 0) this._edl = true;
                }
            }
        } catch (error) {
            this._failed = true;
            Logger.print('error', ['Point cloud upload failed; point clouds are not drawn for this session:', error], 'PointClouds');
            this._drawn = [];
        }
        this._sweep(clouds);
    }

    /** The points into the G-buffer, in a pass of their own over it (after the geometry pass). */
    public gBufferPass(): void {
        if (this._drawn.length === 0) return;
        const target = this._targets.gBuffer.renderTarget;
        const pipeline = this._pipeline('gbuffer', target);
        if (!pipeline) return;
        const pass = this._passes.beginFullscreenPass(target, 'pointClouds', false, undefined, false);
        this._drawAll(pass, pipeline, 'pointCloud');
        this._passes.endFullscreenPass(pass);
    }

    /** The points straight into the scene colour (the forward pipeline, which has no G-buffer). */
    public forwardPass(): void {
        if (this._drawn.length === 0) return;
        const target = this._targets.scene.renderTarget;
        const pipeline = this._pipeline('forward', target);
        if (!pipeline) return;
        const pass = this._passes.beginFullscreenPass(target, 'pointClouds', false, undefined, false);
        this._drawAll(pass, pipeline, 'pointCloudForward');
        this._passes.endFullscreenPass(pass);
    }

    /** Eye-dome lighting over the points just drawn into the G-buffer: their colour darkened at depth edges. */
    public edlPass(): void {
        if (!this._edl || this._drawn.length === 0) return;
        const gBuffer = this._targets.gBuffer;
        const { target, pipeline } = this._edlPipeline();
        if (!pipeline) return;
        const camera = this._view.camera;
        const pass = this._passes.beginFullscreenPass(target, 'pointClouds.edl', false, undefined, false);
        const shaders = ShaderManager.Instance;
        shaders.bind('pointCloudEdl');
        pass.setPipeline(pipeline);
        shaders.setUniform('u_edlCamera', [camera.near, camera.far, camera.type === 'orthographic' ? 1 : 0, 0]);
        shaders.setUniform('u_edlTexel', [1 / this._host.renderWidth, 1 / this._host.renderHeight, 0, 0]);
        pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, [gBuffer.depth, gBuffer.colors[3]]));
        this._passes.drawFullscreen(pass);
        this._passes.endFullscreenPass(pass);
    }

    /** Free every cloud's buffers and textures (another project is opening); the pipelines stay for its clouds. */
    public releaseAll(): void {
        for (const gpu of this._clouds.values()) this._release(gpu);
        this._clouds.clear();
        this._drawn = [];
    }

    // ---------------------------------------------------------------------------------------------

    /**
     * Ask for this frame's pipelines before there is a point to draw: a cloud's points are read after its scene has
     * started, so without this the first of them would wait for the compile, outside the loading screen.
     */
    private _warm(): void {
        if (!this._host.deferred) { this._pipeline('forward', this._targets.scene.renderTarget); return; }
        this._pipeline('gbuffer', this._targets.gBuffer.renderTarget);
        this._edlPipeline();
    }

    /** The EDL pass's target (the emissive attachment alone, no depth: the pass reads it) and pipeline. */
    private _edlPipeline(): { target: RenderTarget; pipeline: RenderPipeline | null } {
        const target = device.createRenderTarget({ label: 'pointClouds.edl', colorViews: [this._targets.gBuffer.colors[2].attachmentView] });
        return { target, pipeline: this._pipelines.fullscreenOrDefer('pointCloudEdl', PointCloudEdlProgram, target, MULTIPLY_BLEND) };
    }

    private _drawAll(pass: RenderPassEncoder, pipeline: RenderPipeline, program: string): void {
        const shaders = ShaderManager.Instance;
        const camera = this._view.camera;
        const viewProj = mat4.multiply(this._viewProj, this._projection.rasterProjection(camera.projectionMatrix), camera.viewMatrix);
        const width = this._host.renderWidth, height = this._host.renderHeight;
        const perUnit = camera.projectionMatrix[5] * height / 2;
        const orthographic = camera.type === 'orthographic';
        pass.setPipeline(pipeline);
        shaders.bind(program);
        for (const node of this._drawn) {
            const gpu = this._clouds.get(node);
            const header = node.stream.header;
            if (!gpu || !header) continue;
            pass.setBindGroup(0, this._group(gpu, pipeline));
            const scale = node.worldScale;
            const worldScale = Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2])) || 1;
            const range = header.intensityRange;
            const elevation = node.elevationAuto ? [header.bounds.min[1], header.bounds.max[1]] : [node.elevationMin, node.elevationMax];
            shaders.setUniform('u_viewProj', viewProj);
            shaders.setUniform('u_model', node.worldTransform);
            shaders.setUniform('u_size', [node.pointSize, node.sizeMode === 'adaptive' ? 1 : 0, node.minPointSize, node.maxPointSize]);
            shaders.setUniform('u_viewport', [width, height, 0, 0]);
            shaders.setUniform('u_color', [
                ['rgb', 'intensity', 'elevation', 'classification'].indexOf(node.colorMode),
                range[0], 1 / Math.max(1, range[1] - range[0]), node.brightness,
            ]);
            shaders.setUniform('u_elevation', [elevation[0], 1 / Math.max(1e-6, elevation[1] - elevation[0]), 0, 0]);
            shaders.setUniform('u_cropMin', [node.cropMin[0], node.cropMin[1], node.cropMin[2], node.cropEnabled ? 1 : 0]);
            shaders.setUniform('u_cropMax', [node.cropMax[0], node.cropMax[1], node.cropMax[2], 0]);
            shaders.setUniform('u_shape', [
                node.shape === 'round' ? 1 : 0,
                Math.min(4, Math.max(0, node.edlStrength)) / 4, Math.min(4, Math.max(0.5, node.edlRadius)) / 4,
                this._view.preExposure,
            ]);
            for (let slot = 0; slot < gpu.draw.length; slot++) {
                const index = gpu.draw[slot];
                const held = gpu.buffers.get(index);
                const tree = node.octreeNode(index);
                if (!held || !tree) continue;
                shaders.setUniform('u_node', [tree.min[0], tree.min[1], tree.min[2], tree.size]);
                shaders.setUniform('u_spacing', [node.spacingAt(0) * worldScale, perUnit, orthographic ? 1 : 0, 0]);
                shaders.setUniform('u_walk', [slot, gpu.deepest - tree.level + 1, TREE_WIDTH, 0]);
                pass.setVertexBuffer(0, held.buffer);
                pass.draw(6, held.count);
                frameStats.pointsDrawn += held.count;
            }
        }
    }

    private _gpuOf(node: PointCloudNode): CloudGpu {
        let gpu = this._clouds.get(node);
        if (gpu && gpu.assetId !== node.stream.assetId) { this._release(gpu); gpu = undefined; }
        if (!gpu) {
            const make = dataTexture;
            gpu = {
                assetId: node.stream.assetId, buffers: new Map(), palette: make(CLASS_SLOTS), gradient: make(256),
                paletteKey: '', gradientKey: '', groups: new Map(), draw: [],
                tree: make(TREE_WIDTH), treeRows: 1, treeDraw: [], deepest: 0, seen: this._frame,
            };
            this._clouds.set(node, gpu);
        }
        return gpu;
    }

    /**
     * Which of the drawn nodes are children of which, for the adaptive point size (chunks/pointCloudVertex.wgsl): a
     * node's slot is its place in `draw`. Uploaded again when the drawn nodes changed, which a still camera never does.
     */
    private _syncTree(node: PointCloudNode, gpu: CloudGpu): void {
        const draw = gpu.draw, before = gpu.treeDraw;
        if (draw.length === before.length && draw.every((n, i) => n === before[i])) return;
        const rows = Math.max(1, Math.ceil((draw.length * 8) / TREE_WIDTH));
        if (rows > gpu.treeRows) {
            gpu.tree.delete();
            gpu.treeRows = Math.max(rows, gpu.treeRows * 2);
            gpu.tree = dataTexture(TREE_WIDTH, gpu.treeRows);
            gpu.groups.clear();
        }
        const bytes = new Uint8Array(TREE_WIDTH * rows * 4);
        const slots = new Map(draw.map((index, slot) => [index, slot]));
        const root = node.spacingAt(0);
        gpu.deepest = 0;
        draw.forEach((index, slot) => {
            const tree = node.octreeNode(index);
            if (!tree) return;
            gpu.deepest = Math.max(gpu.deepest, tree.level);
            // Halvings from FOUR times the root's spacing (a sparse root's own is wider than its level's), 12 bits of fraction.
            const halvings = Math.min(65535, Math.max(0, Math.round((2 + Math.log2(root / node.stream.spacingOf(index))) * 4096)));
            for (let octant = 0; octant < 8; octant++) {
                const child = slots.get(tree.children[octant]), o = (slot * 8 + octant) * 4;
                if (child !== undefined) { bytes[o] = (child + 1) & 255; bytes[o + 1] = (child + 1) >> 8; }
                bytes[o + 2] = halvings & 255;
                bytes[o + 3] = halvings >> 8;
            }
        });
        gpu.tree.updateRegion(0, 0, TREE_WIDTH, rows, bytes);
        gpu.treeDraw = draw.slice();
    }

    /** The class palette and the colour mode's gradient, uploaded again when they changed. */
    private _syncTextures(node: PointCloudNode, gpu: CloudGpu): void {
        const paletteKey = `${node.classColors.join(',')}|${node.hiddenClasses.join(',')}`;
        if (paletteKey !== gpu.paletteKey) {
            const bytes = new Uint8Array(CLASS_SLOTS * 4);
            const hidden = new Set(node.hiddenClasses);
            for (let i = 0; i < CLASS_SLOTS; i++) {
                const hex = node.classColors[i] ?? '#b4b4b4';
                const v = parseInt(hex.slice(1), 16);
                bytes[i * 4] = (v >> 16) & 255; bytes[i * 4 + 1] = (v >> 8) & 255; bytes[i * 4 + 2] = v & 255;
                bytes[i * 4 + 3] = hidden.has(i) ? 0 : 255;
            }
            gpu.palette.updateRegion(0, 0, CLASS_SLOTS, 1, bytes);
            gpu.paletteKey = paletteKey;
        }
        const gradient: Gradient | null = node.colorMode === 'elevation' ? node.elevationGradient
            : node.colorMode === 'intensity' ? node.intensityGradient : null;
        const gradientKey = gradient ? `${node.colorMode}|${JSON.stringify(gradient.color)}` : gpu.gradientKey;
        if (gradient && gradientKey !== gpu.gradientKey) {
            const bytes = new Uint8Array(256 * 4);
            for (let i = 0; i < 256; i++) {
                const c = evaluateGradient(gradient, i / 255);
                bytes[i * 4] = Math.round(Math.min(1, Math.max(0, c[0])) * 255);
                bytes[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, c[1])) * 255);
                bytes[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, c[2])) * 255);
                bytes[i * 4 + 3] = 255;
            }
            gpu.gradient.updateRegion(0, 0, 256, 1, bytes);
            gpu.gradientKey = gradientKey;
        }
    }

    private _group(gpu: CloudGpu, pipeline: RenderPipeline): BindGroup {
        let group = gpu.groups.get(pipeline);
        if (!group) {
            group = device.createBindGroup({
                label: 'pointCloud.textures', layout: pipeline.layoutForGroup(0)!,
                entries: [
                    { binding: 0, textureView: gpu.palette.sampledView },
                    { binding: 1, textureView: gpu.gradient.sampledView },
                    { binding: 2, textureView: gpu.tree.sampledView },
                ],
            });
            gpu.groups.set(pipeline, group);
        }
        return group;
    }

    /** The draw pipeline for `target`'s formats; null while it is still being built off the main thread. */
    private _pipeline(kind: PipelineKind, target: RenderTarget): RenderPipeline | null {
        const colors = target.colorViews.map(v => v.texture.format);
        const depth = target.depthView?.texture.format;
        const key = `${kind}|${colors.join(',')}|${depth ?? '-'}`;
        const cached = this._pipelineCache.get(key);
        if (cached) return cached;
        if (this._building.has(key)) return null;
        const [name, program] = kind === 'gbuffer' ? ['pointCloud', PointCloudProgram] : ['pointCloudForward', PointCloudForwardProgram];
        const module = device.createShaderModule({
            label: name, program: name, stage: ShaderStage.VERTEX | ShaderStage.FRAGMENT,
            source: program.wgsl, entryPoints: program.entryPoints, resources: program.resources,
        });
        const descriptor = {
            label: name, vertex: module, fragment: module,
            vertexLayouts: [this._vertexLayout()],
            primitive: { topology: 'triangle-list' as const, cullMode: 'none' as const, frontFace: 'ccw' as const },
            ...(depth ? { depthStencil: { format: depth, depthWriteEnabled: true, depthCompare: 'less-equal' as const } } : {}),
            colorTargets: colors.map(format => ({ format })),
        };
        try {
            if (this._host.deferPipelines && device.createRenderPipelineAsync) {
                this._building.add(key);
                device.createRenderPipelineAsync(descriptor).then(p => { this._pipelineCache.set(key, p); this._building.delete(key); },
                    error => { this._building.delete(key); this._failed = true;
                               Logger.print('error', ['Point cloud pipeline failed:', error], 'PointClouds'); });
                return null;
            }
            const pipeline = device.createRenderPipeline(descriptor);
            this._pipelineCache.set(key, pipeline);
            return pipeline;
        } catch (error) {
            this._failed = true;
            Logger.print('error', ['Point cloud pipeline failed; point clouds are not drawn for this session:', error], 'PointClouds');
            return null;
        }
    }

    /** One buffer of 12-byte points, one per instance: position and intensity as four u16, colour and class as unorm8. */
    private _vertexLayout(): VertexBufferLayout {
        if (this._layout) return this._layout;
        const inputs = (PointCloudProgram.vertexInputs ?? []) as readonly { name: string; location: number }[];
        const at = (location: number) => inputs.find(i => i.location === location)?.name ?? '';
        this._layout = {
            arrayStride: POINT_STRIDE, stepMode: 'instance',
            attributes: [
                { name: at(0), shaderLocation: 0, offset: 0, format: 'uint16x4' },
                { name: at(1), shaderLocation: 1, offset: 8, format: 'unorm8x4' },
            ],
        };
        return this._layout;
    }

    /** Drop the GPU side of clouds no longer in the scene. */
    private _sweep(clouds: ReadonlySet<PointCloudNode>): void {
        this._frame++;
        for (const [node, gpu] of this._clouds) {
            if (clouds.has(node)) { gpu.seen = this._frame; continue; }
            if (this._frame - gpu.seen < KEEP_UNSEEN_FRAMES) continue;
            this._release(gpu);
            this._clouds.delete(node);
        }
    }

    private _release(gpu: CloudGpu): void {
        for (const held of gpu.buffers.values()) held.buffer.destroy();
        gpu.buffers.clear();
        gpu.palette.delete();
        gpu.gradient.delete();
        gpu.tree.delete();
        gpu.groups.clear();
    }
}
