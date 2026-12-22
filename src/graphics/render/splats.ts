// The renderer's side of the Gaussian splats feature (src/modules/splats): each Gaussian Splats node's splats in a
// pool of data textures, its draw order in an instance buffer, and the draw among the transparent things of the scene.
//
//   prepare     the prologue, no pass open: each node chooses the tree nodes its view draws (SplatNode.chooseNodes),
//               the ones it let go of free their pages of the pool and the ones that arrived are written into free
//               pages; then the draw order: on the GPU where it can sort (WebGPU, every frame the view moves, the
//               draw's instance count written by the sort itself), else from the sort worker; and, when the view
//               moved, the view-dependent colours are worked out again (splatColor.wgsl, one texel a splat)
//   drawNodes   among the transparents, far to near with them (ForwardPass): premultiplied quads, depth tested and
//               never written (splatDraw.wgsl). A node in the scene's light draws over the scene colour, exposed with it;
//               an Exact one (the default: its colours as captured) into a layer of its own, with the scene's depth so
//               what is solid still hides it, which compositeExact lays over the image after the tone mapping
//   compositeExact  the post graph's step after the display resolve
//
// The pool. A node's data textures are SPLAT_PAGE (4096) texels wide and hold pages of SPLAT_PAGE splats: page p is
// row p of the centres and colours, rows 2p and 2p+1 of the covariances, and so on for the harmonics. A tree node
// takes as many pages as its splats need, anywhere; the order holds each splat's place in the pool. A page let go of
// waits until no order still names it before it is used again (the worker's order may be a frame or two behind).

import { mat4 } from 'gl-matrix';
import type { Scene } from '../../core/scene/scene';
import type { SplatNode } from '../../core/scene/nodes/splatNode';
import { partLayout, shTexels, fromHalf, SPLAT_PAGE } from '../../splats/container';
import { SplatSorter, type SorterSet } from '../../splats/sorter';
import type { SplatNodeUpload } from '../../splats/stream';
import { frameStats } from '../renderStats';
import { device } from '../rhi/deviceHandle';
import type { CommandEncoder } from '../rhi/device';
import type { Buffer as GpuBuffer, BindGroup, ComputePipeline, RenderPipeline, RenderTarget } from '../rhi/resources';
import { BufferUsage, OVERLAY_COMPOSITE_BLEND, ShaderStage, type BlendState, type TextureFormat, type VertexBufferLayout } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { Texture } from '../texture';
import { Framebuffer } from '../framebuffer';
import { Logger } from '../../core/logger';
import { sizedTarget } from './featureSubsystems';
import { OverlayCompositeProgram } from './programs';
import type { FullscreenPasses } from './fullscreenPasses';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { ViewProjection } from './viewProjection';
import type { RenderSubsystems } from './subsystems';
import SplatDrawProgram from '../shaders/wgsl/splatDraw.wgsl';
import SplatColorProgram from '../shaders/wgsl/splatColor.wgsl';
import SplatSortClearProgram from '../shaders/wgsl/splatSortClear.wgsl';
import SplatSortKeysProgram from '../shaders/wgsl/splatSortKeys.wgsl';
import SplatSortScanProgram from '../shaders/wgsl/splatSortScan.wgsl';
import SplatSortScatterProgram from '../shaders/wgsl/splatSortScatter.wgsl';

export interface SplatPassesHost {
    readonly renderWidth: number;
    readonly renderHeight: number;
    readonly thumbnailMode: boolean;
    readonly deferPipelines: boolean;
    /** A movie render folds frames before the display resolve: an Exact node draws in the scene's light then. */
    readonly movieActive: boolean;
}

/** Premultiplied over, destination alpha (the bloom mask) untouched. */
const PREMULTIPLIED_KEEP_ALPHA: BlendState = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};
/** Premultiplied over, coverage accumulated in alpha (the Exact layer, composited by its alpha). */
const PREMULTIPLIED: BlendState = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

/**
 * Frames a node's pool outlives it leaving the scene on screen: while the editor plays a copy of the scene, or a
 * preview draws another one, the first scene's captures are not thrown away and read again at once.
 */
const KEEP_UNSEEN_FRAMES = 120;
/** Room in the pool as a share of the splat budget: what turning round finds still there. */
const POOL_SHARE = 1.5;
/** Pages kept aside from what the stream may fill: room for pages waiting until no order names them. */
const QUARANTINE_SHARE = 0.125;
/** The GPU sort's depth buckets. */
const BUCKETS = 65536;
/** How far the eye may move (a share of its distance to the capture), or turn, before the colours are worked out again. */
const COLOUR_MOVE_SHARE = 0.01;
const COLOUR_TURN_COS = Math.cos((1.5 * Math.PI) / 180);

/** The GPU sort's buffers for one node (WebGPU). */
interface GpuSortState {
    params: GpuBuffer;
    entries: GpuBuffer;
    keys: GpuBuffer;
    histogram: GpuBuffer;
    args: GpuBuffer;
    groups: Map<string, BindGroup>;
    entryCapacity: number;
    /** What the last sort was for (the pages, the parameters): the same again needs no sort. */
    sortedFor: string;
}

/** One node's GPU side. */
interface SplatGpu {
    assetId: string;
    /** The splat budget the pool was sized for: another makes a new pool. */
    budget: number;
    degree: number;
    /** Harmonic texels a splat (0 at degree 0). */
    texels: number;
    capacityPages: number;
    centres: Texture;
    covariance: Texture;
    colour: Texture;
    harmonics: Texture | null;
    resolved: Texture | null;
    /** The draw order: a splat's place in the pool, an instance each. */
    order: GpuBuffer;
    /** Free pages, and pages let go of that wait for an order that no longer names them. */
    free: number[];
    quarantine: { page: number; until: number }[];
    /** Each tree node's pages in the pool. */
    pages: Map<number, Uint32Array>;
    /** Instances drawn (the worker's order; the GPU sort writes its own count). */
    drawCount: number;
    orderVersion: number;
    sortedOnGpu: boolean;
    gpuSort: GpuSortState | null;
    /** What the colours were last resolved for, and the view they were resolved from. */
    resolvedFor: string;
    resolvedEye: number[];
    resolvedForward: number[];
    uploads: number;
    groups: Map<string, BindGroup>;
    /** The frame its node was last in the scene on screen. */
    seen: number;
}

export class SplatPasses {
    constructor(private readonly _host: SplatPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _projection: ViewProjection,
                private readonly _sys: RenderSubsystems,
                private readonly _fullscreen: FullscreenPasses) {}

    private readonly _nodes = new Map<SplatNode, SplatGpu>();
    private readonly _pipelines = new Map<string, RenderPipeline>();
    private readonly _building = new Set<string>();
    private _compute: { clear: ComputePipeline; keys: ComputePipeline; scan: ComputePipeline; scatter: ComputePipeline } | null = null;
    private _quad: GpuBuffer | null = null;
    private _frame = 0;
    private _failed = false;
    /** The Exact nodes' layer: display-referred colours, laid over the image after the tone mapping. */
    private _exactLayer: Framebuffer | null = null;
    private _exactDrawn = false;
    private readonly _viewProj = mat4.create();
    private readonly _viewModel = mat4.create();
    private _drawLayout: VertexBufferLayout | null = null;
    /** splatSortKeys.wgsl's SortParams: 12 vec4s. */
    private readonly _params = new ArrayBuffer(12 * 16);

    public get pendingPipelines(): number { return this._building.size; }

    /** Whether an Exact node drew into its layer this frame: the post graph composites it then. */
    public get exactDrawn(): boolean { return this._exactDrawn; }
    /** Its buffers of the view's size, for a view of another size to swap (render/cameraOutputs.ts). */
    public get viewTargets(): Framebuffer[] { return this._exactLayer ? [this._exactLayer] : []; }
    /** Another view of the frame starts: its Exact layer is its own. */
    public beginView(): void { this._exactDrawn = false; }

    /** Whether this device sorts splats on the GPU (compute and indirect draws, and the sorter allows it). */
    private static get _gpuSorts(): boolean {
        return SplatSorter.gpu && device.capabilities.hasCompute && device.capabilities.hasIndirectDraw === true;
    }

    /** The splat nodes this frame can draw, for the transparent plan (after {@link prepare}). */
    public visibleNodes(scene: Scene): SplatNode[] {
        if (this._failed || this._host.thumbnailMode || this._view.capturing) return [];
        const out: SplatNode[] = [];
        const visibility = this._sys.visibility;
        for (const node of scene.splatNodes) {
            const gpu = this._nodes.get(node);
            // A node that waits for its content to be complete (Show while streaming off) is not drawn before.
            if (!node.visible || !node.contentShown || !gpu || (!gpu.sortedOnGpu && gpu.drawCount === 0)) continue;
            if (visibility.layerHidden(node)) continue;
            const box = node.getBoundingBox();
            if (visibility.frustumCulling && !visibility.frustum.intersectsAABB(box.min, box.max)) continue;
            out.push(node);
        }
        return out;
    }

    /** Keep every node's pages, order and colours up to date for this view. */
    public prepare(scene: Scene): void {
        this._exactDrawn = false;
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
        const projection = camera.projectionMatrix;
        const forward = [-v[2], -v[6], -v[10]];
        const visibility = this._sys.visibility;
        const view = {
            eye: camera.position, forward,
            projScale: projection[5] * this._host.renderHeight / 2,
            orthographic: camera.type === 'orthographic',
            inView: (min: any, max: any) => !visibility.frustumCulling || visibility.frustum.intersectsAABB(min, max),
        };
        try {
            for (const node of nodes) {
                if (!node.visible) continue;
                const drawn = node.chooseNodes(view, this._frame);
                const header = node.stream.header;
                if (!header) continue;
                const gpu = this._gpuOf(node);
                if (!gpu) continue;
                const gpuSorts = SplatPasses._gpuSorts;
                // What it let go of: free once no order names it (the GPU sorts every frame, so at once).
                for (const i of node.stream.takeEvictions()) {
                    node.sorter.drop(i);
                    const pages = gpu.pages.get(i);
                    if (!pages) continue;
                    gpu.pages.delete(i);
                    for (const p of pages) gpu.quarantine.push({ page: p, until: gpuSorts ? 0 : node.sorter.requested + 1 });
                }
                this._releaseQuarantine(gpu, gpuSorts ? Infinity : node.sorter.answered);
                for (const upload of node.stream.takeUploads()) this._upload(node, gpu, upload);
                const sets: SorterSet[] = [];
                let entries = 0;
                for (const i of drawn) {
                    const pages = gpu.pages.get(i);
                    if (!pages) continue;
                    sets.push({ node: i, count: header.partCounts[i], pages });
                    entries += pages.length;
                }
                const local = node.localView(camera.position, forward);
                const setsKey = sets.map(s => s.node).join(',');
                if (gpuSorts && entries > 0) {
                    // The worker's order, from before, is not drawn any more.
                    if (node.sorter.order) node.sorter.release();
                    this._sortOnGpu(node, gpu, sets, local, header.nodes.bounds);
                    gpu.sortedOnGpu = true;
                } else if (entries === 0) {
                    gpu.sortedOnGpu = false;
                    gpu.drawCount = 0;
                } else {
                    gpu.sortedOnGpu = false;
                    node.sorter.update(node.stream, sets, setsKey, local.eye, local.forward);
                    const order = node.sorter.order;
                    if (order && node.sorter.orderVersion !== gpu.orderVersion) {
                        device.writeBuffer(gpu.order, 0, order.subarray(0, node.sorter.orderCount));
                        gpu.orderVersion = node.sorter.orderVersion;
                        gpu.drawCount = node.sorter.orderCount;
                    }
                }
                this._resolveColours(node, gpu, local);
                // Its content is complete once every splat its view needs is read, on the GPU and in the order drawn.
                if (!node.contentReveal.revealed && node.cutComplete && sets.length === drawn.length && entries > 0 &&
                    (gpuSorts || node.sorter.orderKey === setsKey)) {
                    node.contentReveal.reveal(node);
                }
            }
        } catch (error) {
            this._failed = true;
            Logger.print('error', ['Splat upload failed; Gaussian splats are not drawn for this session:', error], 'Splats');
        }
    }

    /**
     * Draw `nodes` (far to near), in a pass of their own: those in the scene's light over the scene colour, the Exact
     * ones into their layer.
     */
    public drawNodes(nodes: readonly SplatNode[]): void {
        if (nodes.length === 0 || this._failed) return;
        const exactAllowed = !this._view.wide && !this._host.movieActive && !this._host.thumbnailMode && !this._view.capturing;
        const inScene: SplatNode[] = [], exact: SplatNode[] = [];
        for (const node of nodes) (node.colours === 'exact' && exactAllowed ? exact : inScene).push(node);
        if (inScene.length > 0) this._draw(inScene, this._targets.scene.renderTarget, false);
        if (exact.length > 0) {
            const layer = this._exactLayer = sizedTarget(this._exactLayer,
                () => new Framebuffer({ colorAttachments: 1, colorTextureOptions: { mipMap: false, precision: 'high' }, depth: false }),
                this._host.renderWidth, this._host.renderHeight);
            // The layer's colour with the scene's live depth: what is solid in front hides a splat.
            const target = device.createRenderTarget({
                label: 'splats.exact', colorViews: [layer.colors[0].attachmentView],
                depthView: this._targets.scene.depth.attachmentView,
            });
            this._draw(exact, target, true);
        }
    }

    /** Lay the Exact layer over the resolved image (into the canvas, or a preview pane's own image). */
    public compositeExact(target?: RenderTarget): void {
        if (!this._exactDrawn || !this._exactLayer) return;
        const pass = this._passes.beginFullscreenPass(target ?? this._passes.screenTarget(), 'splats.exact', false);
        this._fullscreen.bind(pass, 'overlayComposite', OverlayCompositeProgram, [this._exactLayer.colors[0]], OVERLAY_COMPOSITE_BLEND);
        this._passes.drawFullscreenAndEnd(pass);
    }

    private _draw(nodes: readonly SplatNode[], target: RenderTarget, exact: boolean): void {
        const pipeline = this._drawPipeline(target, exact);
        if (!pipeline) return;
        // The Exact layer is cleared by the frame's first draw into it.
        const first = exact && !this._exactDrawn;
        const pass = exact ? this._passes.beginFullscreenPass(target, 'splats.exact', first, [0, 0, 0, 0], false)
            : this._passes.beginFullscreenPass(target, 'splats', false, undefined, false);
        if (exact) this._exactDrawn = true;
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
            pass.setBindGroup(0, this._group(gpu, pipeline, colour, exact));
            mat4.multiply(this._viewModel, camera.viewMatrix, node.worldTransform);
            shaders.setUniform('u_viewProj', this._viewProj);
            shaders.setUniform('u_viewModel', this._viewModel);
            shaders.setUniform('u_model', node.worldTransform);
            shaders.setUniform('u_focal', [projection[0] * width / 2, projection[5] * height / 2, orthographic ? 1 : 0, node.splatScale]);
            shaders.setUniform('u_viewport', [width, height, SPLAT_PAGE, gpu.capacityPages * SPLAT_PAGE]);
            // The view's half-angle tangents, widened by a lens shift (m[8], m[9]) to the centred frustum that holds it.
            shaders.setUniform('u_params', [Math.max(1 / 255, node.minOpacity), node.brightness,
                                            (1 + Math.abs(projection[8])) / Math.max(1e-6, projection[0]),
                                            (1 + Math.abs(projection[9])) / Math.max(1e-6, projection[5])]);
            shaders.setUniform('u_cropMin', [node.cropMin[0], node.cropMin[1], node.cropMin[2], node.cropEnabled ? 1 : 0]);
            shaders.setUniform('u_cropMax', [node.cropMax[0], node.cropMax[1], node.cropMax[2], 0]);
            shaders.setUniform('u_mode', [node.stream.header?.antialiased ? 1 : 0, 0, 0, 0]);
            // In the scene's light a colour is radiance, pre-exposed like every other; Exact, it is the display's own.
            shaders.setUniform('u_splatFrag', [exact ? 1 : this._view.preExposure, 0, 0, 0]);
            pass.setVertexBuffer(0, gpu.order);
            if (gpu.sortedOnGpu && gpu.gpuSort) {
                pass.setIndexBuffer(this._quadIndices(), 'uint16');
                pass.drawIndexedIndirect(gpu.gpuSort.args, 0);
            } else {
                pass.draw(6, gpu.drawCount);
            }
            frameStats.splatsDrawn += node.drawnSplats;
        }
        this._passes.endFullscreenPass(pass);
    }

    /** Free every capture's textures and its sort worker (another project is opening); the pipelines stay. */
    public releaseAll(): void {
        for (const [node, gpu] of this._nodes) { this._release(gpu); node.sorter.release(); node.stream.forgetUploaded(); }
        this._nodes.clear();
        this._exactLayer?.destroy();
        this._exactLayer = null;
    }

    // ---------------------------------------------------------------------------------------------

    /**
     * The node's pool, made when its header has been read: room for half as much again as its budget (or for the
     * whole capture, if that is less), within what the device's textures hold.
     */
    private _gpuOf(node: SplatNode): SplatGpu | null {
        let gpu = this._nodes.get(node);
        const header = node.stream.header!;
        if (gpu && (gpu.assetId !== node.stream.assetId || gpu.budget !== node.splatBudget)) {
            this._release(gpu);
            this._nodes.delete(node);
            node.sorter.release();
            node.stream.forgetUploaded();
            gpu = undefined;
        }
        if (gpu) return gpu;
        const max = device.capabilities.maxTextureSize;
        if (max < SPLAT_PAGE) {
            this._failed = true;
            Logger.warn(`Gaussian splats need textures ${SPLAT_PAGE} texels wide; this device has ${max}`, 'Splats');
            return null;
        }
        const degree = header.shDegree;
        const texels = shTexels(degree);
        // The rows every texture can give: the harmonics (or the covariances) take the most a page.
        const pagesByTexture = Math.floor(max / Math.max(2, texels));
        let wholeTree = 0;
        for (const c of header.partCounts) wholeTree += Math.ceil(c / SPLAT_PAGE);
        const byBudget = Math.ceil((POOL_SHARE * Math.max(1, node.splatBudget)) / SPLAT_PAGE);
        const streamPages = Math.max(1, Math.min(wholeTree, byBudget, Math.floor(pagesByTexture / (1 + QUARANTINE_SHARE))));
        const capacityPages = Math.min(pagesByTexture, wholeTree <= streamPages ? wholeTree : Math.ceil(streamPages * (1 + QUARANTINE_SHARE)));
        if (byBudget > streamPages && wholeTree > streamPages) {
            Logger.warn(`Gaussian Splats '${node.name}': this device holds ${streamPages * SPLAT_PAGE} splats at once`, 'Splats');
        }
        node.stream.capacity = streamPages * SPLAT_PAGE;
        const data = (format: TextureFormat, rowsPerPage: number) => {
            const t = new Texture({ format, loadOnly: true, mipMap: false, minFilter: 'nearest', magFilter: 'nearest', mipMapFilter: 'nearest', wrapping: 'clamp' });
            t.create(null, SPLAT_PAGE, capacityPages * rowsPerPage);
            return t;
        };
        let resolved: Texture | null = null;
        if (degree > 0) {
            resolved = new Texture({ format: 'rgba16float', unfiltered: true, mipMap: false, minFilter: 'nearest', magFilter: 'nearest', mipMapFilter: 'nearest', wrapping: 'clamp' });
            resolved.create(null, SPLAT_PAGE, capacityPages);
        }
        const capacity = capacityPages * SPLAT_PAGE;
        const usage = BufferUsage.VERTEX | BufferUsage.COPY_DST | (device.capabilities.hasCompute ? BufferUsage.STORAGE : 0);
        gpu = {
            assetId: node.stream.assetId, budget: node.splatBudget, degree, texels, capacityPages,
            centres: data('rgba32float', 1),
            covariance: data('rgba16float', 2),
            colour: data('rgba8unorm', 1),
            harmonics: degree > 0 ? data('rgba8unorm', texels) : null,
            resolved,
            order: device.createBuffer({ label: 'splats.order', size: capacity * 4, usage }),
            free: Array.from({ length: capacityPages }, (_, i) => capacityPages - 1 - i),
            quarantine: [], pages: new Map(), drawCount: 0, orderVersion: -1, sortedOnGpu: false, gpuSort: null,
            resolvedFor: '', resolvedEye: [NaN, NaN, NaN], resolvedForward: [0, 0, 0], uploads: 0,
            groups: new Map(), seen: this._frame,
        };
        this._nodes.set(node, gpu);
        // What it uploaded before went into textures since let go of: read it again.
        node.stream.forgetUploaded();
        return gpu;
    }

    /** Pages whose wait is over: no order that names them is drawn any more. */
    private _releaseQuarantine(gpu: SplatGpu, answered: number): void {
        if (gpu.quarantine.length === 0) return;
        gpu.quarantine = gpu.quarantine.filter(q => {
            if (q.until > answered) return true;
            gpu.free.push(q.page);
            return false;
        });
    }

    /** Write one tree node into free pages: a page at a time, a row (or a few) of each texture. */
    private _upload(node: SplatNode, gpu: SplatGpu, upload: SplatNodeUpload): void {
        const pageCount = Math.ceil(upload.count / SPLAT_PAGE);
        // The stream keeps within the room it was given; only pages still waiting can be short.
        if (gpu.free.length < pageCount) this._releaseQuarantine(gpu, Infinity);
        if (gpu.free.length < pageCount) {
            Logger.warn(`Gaussian Splats '${node.name}': no room for a part of the capture`, 'Splats');
            return;
        }
        const pages = new Uint32Array(pageCount);
        for (let k = 0; k < pageCount; k++) pages[k] = gpu.free.pop()!;
        const layout = partLayout(upload.count, gpu.degree);
        const bytes = upload.bytes;
        const halves = !device.capabilities.conventions.writeTextureConvertsFloatToHalf;
        for (let k = 0; k < pageCount; k++) {
            const first = k * SPLAT_PAGE;
            const n = Math.min(SPLAT_PAGE, upload.count - first);
            const page = pages[k];
            // Each section of the page, padded out to whole rows.
            const write = (texture: Texture, perSplat: number, section: { o: number }, component: 'f32' | 'f16' | 'u8') => {
                const rows = perSplat;
                const texels = SPLAT_PAGE * perSplat;
                const start = section.o + first * perSplat * 4 * (component === 'f32' ? 4 : component === 'f16' ? 2 : 1);
                const values = n * perSplat * 4;
                if (component === 'f32') {
                    const out = new Float32Array(texels * 4);
                    out.set(new Float32Array(bytes.slice(start, start + values * 4).buffer));
                    device.writeTexture(texture.rhiTexture, out, SPLAT_PAGE, rows, 0, 0, 0, page * rows);
                } else if (component === 'f16') {
                    const src = new Uint16Array(bytes.slice(start, start + values * 2).buffer);
                    if (halves) {
                        const out = new Uint16Array(texels * 4);
                        out.set(src);
                        device.writeTexture(texture.rhiTexture, out, SPLAT_PAGE, rows, 0, 0, 0, page * rows);
                    } else {
                        const out = new Float32Array(texels * 4);
                        for (let i = 0; i < src.length; i++) out[i] = fromHalf(src[i]);
                        device.writeTexture(texture.rhiTexture, out, SPLAT_PAGE, rows, 0, 0, 0, page * rows);
                    }
                } else {
                    const out = new Uint8Array(texels * 4);
                    out.set(bytes.subarray(start, start + values));
                    device.writeTexture(texture.rhiTexture, out, SPLAT_PAGE, rows, 0, 0, 0, page * rows);
                }
            };
            write(gpu.centres, 1, layout.centres, 'f32');
            write(gpu.covariance, 2, layout.covariance, 'f16');
            write(gpu.colour, 1, layout.colour, 'u8');
            if (gpu.harmonics) write(gpu.harmonics, gpu.texels, layout.harmonics, 'u8');
        }
        gpu.pages.set(upload.node, pages);
        // New splats: their colours are not resolved yet.
        gpu.uploads++;
    }

    // ---- The GPU sort (WebGPU) ----------------------------------------------------------------------------

    private _computePipelines() {
        if (!this._compute) {
            const make = (label: string, program: typeof SplatSortKeysProgram) => device.createComputePipeline({
                label, compute: device.createShaderModule({
                    label, stage: ShaderStage.COMPUTE, source: program.wgsl, entryPoints: program.entryPoints, resources: program.resources,
                }),
            });
            this._compute = {
                clear: make('splatSortClear', SplatSortClearProgram),
                keys: make('splatSortKeys', SplatSortKeysProgram),
                scan: make('splatSortScan', SplatSortScanProgram),
                scatter: make('splatSortScatter', SplatSortScatterProgram),
            };
        }
        return this._compute;
    }

    private _quadIndices(): GpuBuffer {
        if (!this._quad) {
            this._quad = device.createBuffer({ label: 'splats.quad', size: 12, usage: BufferUsage.INDEX | BufferUsage.COPY_DST });
            device.writeBuffer(this._quad, 0, new Uint16Array([0, 1, 2, 3, 4, 5]));
        }
        return this._quad;
    }

    private _sortState(gpu: SplatGpu): GpuSortState {
        let state = gpu.gpuSort;
        const capacity = gpu.capacityPages * SPLAT_PAGE;
        if (!state) {
            state = {
                params: device.createBuffer({ label: 'splatSort.params', size: this._params.byteLength, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST }),
                entries: device.createBuffer({ label: 'splatSort.entries', size: Math.max(1, gpu.capacityPages) * 16, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST }),
                keys: device.createBuffer({ label: 'splatSort.keys', size: capacity * 4, usage: BufferUsage.STORAGE }),
                histogram: device.createBuffer({ label: 'splatSort.histogram', size: BUCKETS * 4, usage: BufferUsage.STORAGE }),
                args: device.createBuffer({ label: 'splatSort.args', size: 32, usage: BufferUsage.STORAGE | BufferUsage.INDIRECT }),
                groups: new Map(), entryCapacity: gpu.capacityPages, sortedFor: '',
            };
            gpu.gpuSort = state;
        }
        return state;
    }

    /** Sort the pages `sets` name on the GPU, far to near, into the node's order and its draw's arguments. */
    private _sortOnGpu(node: SplatNode, gpu: SplatGpu, sets: readonly SorterSet[], local: { eye: number[]; forward: number[] },
                       bounds: readonly number[]): void {
        const pipes = this._computePipelines();
        let entryCount = 0;
        for (const s of sets) entryCount += s.pages.length;
        const state = this._sortState(gpu);
        // The pages, each with its splats and where its keys start.
        const entries = new Uint32Array(entryCount * 4);
        let e = 0, slot = 0;
        let far = -Infinity, near = Infinity;
        const [ex, ey, ez] = local.eye, [fx, fy, fz] = local.forward;
        for (const s of sets) {
            for (let k = 0; k < s.pages.length; k++) {
                const n = Math.min(SPLAT_PAGE, s.count - k * SPLAT_PAGE);
                entries[e * 4] = s.pages[k]; entries[e * 4 + 1] = n; entries[e * 4 + 2] = slot;
                slot += n; e++;
            }
            // The depths the node's bounds span along the view.
            for (let c = 0; c < 8; c++) {
                const x = bounds[s.node * 6 + (c & 1 ? 3 : 0)], y = bounds[s.node * 6 + 1 + (c & 2 ? 3 : 0)], z = bounds[s.node * 6 + 2 + (c & 4 ? 3 : 0)];
                const d = (x - ex) * fx + (y - ey) * fy + (z - ez) * fz;
                if (d > far) far = d;
                if (d < near) near = d;
            }
        }
        const perspective = this._view.camera.type !== 'orthographic';
        if (perspective) near = Math.max(near, 0);
        const scale = far > near ? (BUCKETS - 1) / (far - near) : 0;

        // The parameters (splatSortKeys.wgsl SortParams).
        const f = new Float32Array(this._params), u = new Uint32Array(this._params);
        const worldScale = node.worldScale;
        const unit = Math.max(Math.abs(worldScale[0]), Math.abs(worldScale[1]), Math.abs(worldScale[2])) || 1;
        f.set([ex, ey, ez, Math.max(1 / 255, node.minOpacity)], 0);
        f.set([fx, fy, fz, node.splatScale], 4);
        f.set([far, scale, perspective ? 1 : 0, unit], 8);
        f.set([node.cropMin[0], node.cropMin[1], node.cropMin[2], node.cropEnabled ? 1 : 0], 12);
        f.set([node.cropMax[0], node.cropMax[1], node.cropMax[2], 0], 16);
        // The frustum's world planes seen from the local frame: (Mᵀ n, d).
        const visibility = this._sys.visibility;
        const planes = visibility.frustum.planes;
        const m = node.worldTransform;
        for (let p = 0; p < 6; p++) {
            const o = 20 + p * 4;
            if (!visibility.frustumCulling) { f.set([0, 0, 0, 1], o); continue; }
            const nx = planes[p * 4], ny = planes[p * 4 + 1], nz = planes[p * 4 + 2], d = planes[p * 4 + 3];
            f[o] = m[0] * nx + m[1] * ny + m[2] * nz;
            f[o + 1] = m[4] * nx + m[5] * ny + m[6] * nz;
            f[o + 2] = m[8] * nx + m[9] * ny + m[10] * nz;
            f[o + 3] = m[12] * nx + m[13] * ny + m[14] * nz + d;
        }
        u.set([entryCount, SPLAT_PAGE, slot, 0], 44);
        // Nothing moved and the same pages are drawn: the order and the draw's arguments from before still hold.
        const key = `${Array.from(entries).join(',')}|${Array.from(f).join(',')}`;
        if (key === state.sortedFor) return;
        state.sortedFor = key;
        device.writeBuffer(state.entries, 0, entries);
        device.writeBuffer(state.params, 0, f);

        const group = (key: string, pipeline: ComputePipeline, entriesOf: () => Parameters<typeof device.createBindGroup>[0]['entries']) => {
            let g = state.groups.get(key);
            if (!g) {
                g = device.createBindGroup({ label: `splatSort.${key}`, layout: pipeline.bindGroupLayouts[0], entries: entriesOf() });
                state.groups.set(key, g);
            }
            return g;
        };
        const encoder: CommandEncoder = this._passes.acquireEncoder('splats.sort');
        const pass = encoder.beginComputePass('splats.sort');
        pass.setPipeline(pipes.clear);
        pass.setBindGroup(0, group('clear', pipes.clear, () => [{ binding: 0, buffer: state.histogram }]));
        pass.dispatchWorkgroups(BUCKETS / 256);
        pass.setPipeline(pipes.keys);
        pass.setBindGroup(0, group('keys', pipes.keys, () => [
            { binding: 0, buffer: state.params },
            { binding: 1, buffer: state.entries },
            { binding: 2, textureView: gpu.centres.sampledView },
            { binding: 3, textureView: gpu.covariance.sampledView },
            { binding: 4, buffer: state.keys },
            { binding: 5, buffer: state.histogram },
        ]));
        pass.dispatchWorkgroups(SPLAT_PAGE / 256, entryCount);
        pass.setPipeline(pipes.scan);
        pass.setBindGroup(0, group('scan', pipes.scan, () => [
            { binding: 0, buffer: state.histogram },
            { binding: 1, buffer: state.args },
        ]));
        pass.dispatchWorkgroups(1);
        pass.setPipeline(pipes.scatter);
        pass.setBindGroup(0, group('scatter', pipes.scatter, () => [
            { binding: 0, buffer: state.entries },
            { binding: 1, buffer: state.keys },
            { binding: 2, buffer: state.histogram },
            { binding: 3, buffer: gpu.order },
        ]));
        pass.dispatchWorkgroups(SPLAT_PAGE / 256, entryCount);
        pass.end();
        this._passes.finishIfOwned(encoder);
        gpu.orderVersion++;
    }

    // ---- Colours ------------------------------------------------------------------------------------------

    /** Work out the view-dependent colours again when the view moved enough, splats arrived, or the degree drawn changed. */
    private _resolveColours(node: SplatNode, gpu: SplatGpu, local: { eye: number[]; forward: number[] }): void {
        const degree = node.drawnShDegree;
        if (degree <= 0 || !gpu.resolved || !gpu.harmonics || gpu.pages.size === 0) return;
        const header = node.stream.header!;
        const key = `${gpu.uploads}|${degree}`;
        if (key === gpu.resolvedFor && !this._colourViewMoved(gpu, header, local)) return;
        const pipeline = this._colorPipeline();
        if (!pipeline) return;
        const target = device.createRenderTarget({ label: 'splats.color', colorViews: [gpu.resolved.attachmentView] });
        const [ex, ey, ez] = local.eye;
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
        shaders.setUniform('u_layout', [SPLAT_PAGE, gpu.capacityPages * SPLAT_PAGE, gpu.texels, 0]);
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
        gpu.resolvedEye = [ex, ey, ez];
        gpu.resolvedForward = [...local.forward];
    }

    private _colourViewMoved(gpu: SplatGpu, header: { bounds: { min: number[]; max: number[] } }, local: { eye: number[]; forward: number[] }): boolean {
        const f = gpu.resolvedForward, g = local.forward;
        if (f[0] * g[0] + f[1] * g[1] + f[2] * g[2] < COLOUR_TURN_COS) return true;
        const b = header.bounds, e = gpu.resolvedEye, eye = local.eye;
        const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2, cz = (b.min[2] + b.max[2]) / 2;
        const distance = Math.max(1, Math.hypot(eye[0] - cx, eye[1] - cy, eye[2] - cz));
        return !(Math.hypot(eye[0] - e[0], eye[1] - e[1], eye[2] - e[2]) <= distance * COLOUR_MOVE_SHARE);
    }

    private _group(gpu: SplatGpu, pipeline: RenderPipeline, colour: Texture, exact: boolean): BindGroup {
        // A group is made for one pipeline's layout: the Exact draw's own pipeline has its own.
        const key = `${exact ? 'exact' : 'draw'}:${colour === gpu.resolved ? 'resolved' : 'base'}`;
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

    private _drawPipeline(target: RenderTarget, exact = false): RenderPipeline | null {
        const color = target.colorViews[0].texture.format;
        const depth = target.depthView?.texture.format;
        const key = `draw|${exact ? 'exact' : 'scene'}|${color}|${depth ?? '-'}`;
        return this._obtain(key, 'splatDraw', SplatDrawProgram, () => ({
            vertexLayouts: [this._orderLayout()],
            primitive: { topology: 'triangle-list' as const, cullMode: 'none' as const, frontFace: 'ccw' as const },
            ...(depth ? { depthStencil: { format: depth, depthWriteEnabled: false, depthCompare: 'less-equal' as const } } : {}),
            colorTargets: [{ format: color, blend: exact ? PREMULTIPLIED : PREMULTIPLIED_KEEP_ALPHA }],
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

    /** The order buffer: one splat's place in the pool (u32) per instance. */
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
            node.stream.forgetUploaded();
        }
    }

    private _release(gpu: SplatGpu): void {
        gpu.centres.delete();
        gpu.covariance.delete();
        gpu.colour.delete();
        gpu.harmonics?.delete();
        gpu.resolved?.delete();
        gpu.order.destroy();
        if (gpu.gpuSort) {
            const s = gpu.gpuSort;
            s.params.destroy(); s.entries.destroy(); s.keys.destroy(); s.histogram.destroy(); s.args.destroy();
        }
        gpu.groups.clear();
    }
}

