// The renderer's side of the volume scans feature (src/modules/volumeScans): each Volume Scan node's scan in 3D
// textures, its transfer function and label colours in two lookup tables, and the march (volumeScan.wgsl).
//
//   prepare          the prologue, no pass open: each node's textures are made when its header is read, and the parts
//                    its stream read since are written into them (a few a frame), slab by slab, so a scan appears as
//                    it loads; the lookup tables are written again when the look changed
//   drawNodes        among the transparents, far to near with them (ForwardPass). A node in its scene's light draws
//                    over the scene colour; an Exact one into a layer of its own (with the scene's depth, so a
//                    surface still hides what is behind it), which compositeExact lays over the image after the tone
//                    mapping, display-referred, as Studio's overlay layer is
//   compositeExact   the post graph's step after the display resolve
//
// A node's textures outlive it leaving the scene on screen for KEEP_UNSEEN_FRAMES, as the splats' do.

import { mat4 } from 'gl-matrix';
import type { Scene } from '../../core/scene/scene';
import type { VolumeScanNode } from '../../core/scene/nodes/volumeScanNode';
import { halfToFloat } from '../../core/math';
import { Logger } from '../../core/logger';
import { labelTable, visibleRange, type VolumeLook } from '../../volumeScans/look';
import type { VolumeUpload } from '../../volumeScans/stream';
import { DirectionalLight } from '../lighting';
import { skyAmbient } from '../particles/particleLighting';
import { Framebuffer } from '../framebuffer';
import { device } from '../rhi/deviceHandle';
import type { BindGroup, RenderPipeline, RenderTarget } from '../rhi/resources';
import { OVERLAY_COMPOSITE_BLEND, ShaderStage, type BlendState, type TextureFormat } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { Texture } from '../texture';
import { sizedTarget } from './featureSubsystems';
import { OverlayCompositeProgram } from './programs';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { ViewProjection } from './viewProjection';
import type { FullscreenPasses } from './fullscreenPasses';
import type { RenderSubsystems } from './subsystems';
import VolumeScanProgram from '../shaders/wgsl/volumeScan.wgsl';

export interface VolumeScanPassesHost {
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

/** Frames a node's textures outlive it leaving the scene on screen (a played copy, a preview of another scene). */
const KEEP_UNSEEN_FRAMES = 120;
/**
 * Voxels a node writes into its textures a frame, at most (a part at least): a large scan loads over a few seconds
 * rather than stalling one frame on hundreds of megabytes.
 */
const UPLOAD_VOXELS_PER_FRAME = 4 * 1024 * 1024;
/** The march step, in voxels, at Quality 1. */
const STEP_VOXELS = 0.5;

/** binary16 bits to floats, for writing halves where the device takes floats (WebGL2). */
let HALF_TABLE: Float32Array | null = null;
function halfTable(): Float32Array {
    if (!HALF_TABLE) {
        HALF_TABLE = new Float32Array(65536);
        for (let h = 0; h < 65536; h++) HALF_TABLE[h] = halfToFloat(h);
    }
    return HALF_TABLE;
}

/** One node's GPU side. */
interface VolumeGpu {
    assetId: string;
    dims: [number, number, number];
    brickDims: [number, number, number];
    precision: 16 | 8;
    values: Texture;
    labels: Texture | null;
    bricks: Texture;
    bricksReady: boolean;
    transferLut: Texture;
    labelLut: Texture;
    /** What the tables were last written from. */
    transferFrom: unknown;
    labelFrom: unknown;
    groups: Map<string, { group: BindGroup; depth: unknown; bricksReady: boolean }>;
    seen: number;
}

export class VolumeScanPasses {
    constructor(private readonly _host: VolumeScanPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _projection: ViewProjection,
                private readonly _fullscreen: FullscreenPasses,
                private readonly _sys: RenderSubsystems) {}

    private readonly _nodes = new Map<VolumeScanNode, VolumeGpu>();
    private readonly _pipelines = new Map<string, RenderPipeline>();
    private readonly _building = new Set<string>();
    private _frame = 0;
    private _failed = false;
    private _exactLayer: Framebuffer | null = null;
    private _exactDrawn = false;
    private _dummyLabels: Texture | null = null;
    private readonly _rasterViewProj = mat4.create();
    private readonly _boxToWorld = mat4.create();
    /** The key light and ambient, taken in the prologue for this frame's draws. */
    private _lightNow: { colour: number[]; dir: number[]; ambient: number[] } = { colour: [0, 0, 0], dir: [0, 1, 0], ambient: [0, 0, 0] };

    public get pendingPipelines(): number { return this._building.size; }
    /** Whether an Exact node drew into its layer this frame: the post graph composites it then. */
    public get exactDrawn(): boolean { return this._exactDrawn; }
    /** Its buffers of the view's size, for a view of another size to swap (render/cameraOutputs.ts). */
    public get viewTargets(): Framebuffer[] { return this._exactLayer ? [this._exactLayer] : []; }
    /** Another view of the frame starts: its Exact layer is its own. */
    public beginView(): void { this._exactDrawn = false; }

    /** The Volume Scans this frame can draw, for the transparent plan (after {@link prepare}). */
    public visibleNodes(scene: Scene): VolumeScanNode[] {
        if (this._failed || this._host.thumbnailMode || this._view.capturing) return [];
        const out: VolumeScanNode[] = [];
        const visibility = this._sys.visibility;
        for (const node of scene.volumeScanNodes) {
            if (!node.visible || !this._nodes.has(node) || visibility.layerHidden(node)) continue;
            const box = node.getBoundingBox();
            if (visibility.frustumCulling && !visibility.frustum.intersectsAABB(box.min, box.max)) continue;
            out.push(node);
        }
        return out;
    }

    /** Keep every node's textures and tables up to date. */
    public prepare(scene: Scene): void {
        this._exactDrawn = false;
        if (this._failed || this._host.thumbnailMode || this._view.capturing) return;
        const nodes = scene.volumeScanNodes;
        this._sweep(nodes);
        if (nodes.size === 0) return;
        this._lightNow = this._light(scene);
        try {
            for (const node of nodes) {
                node.syncAsset();
                if (!node.visible) continue;
                const header = node.stream.header;
                if (!header || node.stream.status !== 'ready') continue;
                const gpu = this._gpuOf(node);
                if (!gpu) continue;
                node.stream.pump();
                // A scan read whole before it showed goes in at once, so it replaces the one before it in one frame.
                for (let budget = node.stream.uploadAll ? Infinity : UPLOAD_VOXELS_PER_FRAME; budget > 0;) {
                    const [upload] = node.stream.takeUploads(1);
                    if (!upload) break;
                    this._upload(gpu, upload);
                    budget -= upload.kind === 'bricks' ? 1 : header.dims[0] * header.dims[1] * upload.slices;
                }
                const look = node.look();
                if (look) this._writeTables(node, gpu, look);
            }
        } catch (error) {
            this._failed = true;
            Logger.print('error', ['Volume scan upload failed; volume scans are not drawn for this session:', error], 'VolumeScans');
        }
    }

    /** Draw `nodes` (far to near): those in the scene's light over the scene colour, the Exact ones into their layer. */
    public drawNodes(nodes: readonly VolumeScanNode[]): void {
        if (nodes.length === 0 || this._failed) return;
        const exactAllowed = !this._view.wide && !this._host.movieActive && !this._host.thumbnailMode && !this._view.capturing;
        const inScene: VolumeScanNode[] = [], exact: VolumeScanNode[] = [];
        for (const node of nodes) (node.colours === 'exact' && exactAllowed ? exact : inScene).push(node);
        const camera = this._view.camera;
        mat4.multiply(this._rasterViewProj, this._projection.rasterProjection(camera.projectionMatrix), camera.viewMatrix);
        if (inScene.length > 0) this._draw(inScene, this._targets.scene.renderTarget, false);
        if (exact.length > 0) {
            const layer = this._exactLayer = sizedTarget(this._exactLayer,
                () => new Framebuffer({ colorAttachments: 1, colorTextureOptions: { mipMap: false, precision: 'high' }, depth: false }),
                this._host.renderWidth, this._host.renderHeight);
            // The layer's colour with the scene's live depth: a surface hides what is behind it, and is hidden.
            const target = device.createRenderTarget({
                label: 'volumeScans.exact', colorViews: [layer.colors[0].attachmentView],
                depthView: this._targets.scene.depth.attachmentView,
            });
            this._draw(exact, target, true);
        }
    }

    /** Lay the Exact layer over the resolved image (into the canvas, or a preview pane's own image). */
    public compositeExact(target?: RenderTarget): void {
        if (!this._exactDrawn || !this._exactLayer) return;
        const pass = this._passes.beginFullscreenPass(target ?? this._passes.screenTarget(), 'volumeScans.exact', false);
        this._fullscreen.bind(pass, 'overlayComposite', OverlayCompositeProgram, [this._exactLayer.colors[0]], OVERLAY_COMPOSITE_BLEND);
        this._passes.drawFullscreenAndEnd(pass);
    }

    /** Free every scan's textures (another project is opening); the pipelines stay. */
    public releaseAll(): void {
        for (const [node, gpu] of this._nodes) { this._release(gpu); node.stream.forgetUploaded(); }
        this._nodes.clear();
        this._exactLayer?.destroy();
        this._exactLayer = null;
    }

    // ---------------------------------------------------------------------------------------------

    private _draw(nodes: readonly VolumeScanNode[], target: RenderTarget, exact: boolean): void {
        const first = exact && !this._exactDrawn;
        // The Exact layer is cleared by the frame's first draw into it.
        const pass = exact ? this._passes.beginFullscreenPass(target, 'volumeScans.exact', first, [0, 0, 0, 0], false)
            : this._passes.beginFullscreenPass(target, 'volumeScans', false, [0, 0, 0, 0], false);
        const shaders = ShaderManager.Instance;
        const camera = this._view.camera;
        const light = this._lightNow;
        const depth = this._targets.sceneDepth.depth;
        let drew = false;
        for (const node of nodes) {
            const gpu = this._nodes.get(node);
            const header = node.stream.header;
            const look = node.look();
            if (!gpu || !header || !look) continue;
            const surface = look.mode === 'surface';
            const made = this._pipeline(target, exact, surface);
            if (!made) continue;
            const { pipeline, key } = made;
            pass.setPipeline(pipeline);
            shaders.bind('volumeScan');
            mat4.copy(this._boxToWorld, node.boxMatrix());
            shaders.setUniform('u_boxToWorld', this._boxToWorld);
            shaders.setUniform('u_rasterViewProj', this._rasterViewProj);
            shaders.setUniform('u_invViewProj', this._view.invViewProjStable);
            shaders.setUniform('u_depthViewProj', this._view.viewProj);
            shaders.setUniform('u_boxInv', node.boxInverse());
            shaders.setUniform('u_localInv', node.localFrame());
            const step = STEP_VOXELS / Math.max(0.25, node.quality);
            shaders.setUniform('u_dims', [header.dims[0], header.dims[1], header.dims[2], step]);
            shaders.setUniform('u_bricks', [header.bricks[0], header.bricks[1], header.bricks[2], gpu.bricksReady ? 1 : 0]);
            shaders.setUniform('u_window', [look.lowN, look.widthN, look.isoN, look.density]);
            const [visLo, visHi] = visibleRange(look.transfer.alpha, look.lowN, look.widthN);
            shaders.setUniform('u_visible', [visLo, visHi, look.labelsShown ? 1 : 0, look.labelOpacity]);
            const mode = look.mode === 'tissue' ? 0 : look.mode === 'brightest' ? 1 : 2;
            shaders.setUniform('u_modeFlags', [mode, exact ? 1 : 0, node.shading ? 1 : 0, look.volumeShown ? 1 : 0]);
            shaders.setUniform('u_cropMin', [look.crop.min[0], look.crop.min[1], look.crop.min[2], look.crop.enabled ? 1 : 0]);
            shaders.setUniform('u_cropMax', [look.crop.max[0], look.crop.max[1], look.crop.max[2], 0]);
            shaders.setUniform('u_sliceAt', [look.sliceAt[0], look.sliceAt[1], look.sliceAt[2], look.sliceOpacity]);
            shaders.setUniform('u_sliceOn', [look.slicesOn[0] ? 1 : 0, look.slicesOn[1] ? 1 : 0, look.slicesOn[2] ? 1 : 0, header.hasLabels && gpu.labels ? 1 : 0]);
            shaders.setUniform('u_isoColour', [node.isoColour[0], node.isoColour[1], node.isoColour[2], Math.max(0, node.brightness)]);
            shaders.setUniform('u_lightDir', [light.dir[0], light.dir[1], light.dir[2], 0]);
            shaders.setUniform('u_lightColour', [light.colour[0], light.colour[1], light.colour[2], 0]);
            shaders.setUniform('u_ambientColour', [light.ambient[0], light.ambient[1], light.ambient[2], 0]);
            shaders.setUniform('u_eye', [camera.position[0], camera.position[1], camera.position[2], 0]);
            // Sprite.exposureWeight's rule at weight 0: an unlit colour divided by the exposure shows at its own brightness.
            const unlit = this._view.exposure > 0 ? 1 / this._view.exposure : 1;
            shaders.setUniform('u_target', [this._host.renderWidth, this._host.renderHeight, this._view.preExposure, unlit]);
            pass.setBindGroup(0, this._group(gpu, pipeline, key, depth));
            pass.draw(36);
            drew = true;
        }
        this._passes.endFullscreenPass(pass);
        if (exact && drew) this._exactDrawn = true;
        else if (exact && first) this._exactDrawn = true; // cleared: an empty layer composites as nothing
    }

    /** The key light (its colour times its intensity, the direction toward it) and the ambient, as the smoke volumes take them. */
    private _light(scene: Scene): { colour: number[]; dir: number[]; ambient: number[] } {
        const colour = [0, 0, 0], dir = [0, 1, 0];
        let ambient = [0, 0, 0];
        // The view's sun (render/viewSun.ts).
        const node = this._sys.lighting.viewSunOf(scene);
        if (node) {
            const light = node.light as DirectionalLight;
            const key = node === this._sys.lighting.keyLightNode ? this._sys.lighting.keyLight : null;
            const k = key ? key.intensity : light.internalIntensity;
            const c = key ? key.color : light.color;
            colour[0] = c[0] * k; colour[1] = c[1] * k; colour[2] = c[2] * k;
            const f = this._sys.lighting.dirOf(node);
            dir[0] = -f[0]; dir[1] = -f[1]; dir[2] = -f[2];
        }
        ambient = [...this._sys.lighting.internalAmbient(scene)];
        const skyNode = scene.skyLight;
        if (skyNode && this._sys.sky.skySHValid) {
            const grade = this._sys.lighting.cloudGrade(scene);
            const sky = skyAmbient(this._sys.sky.skySH, skyNode.intensity * grade.sky);
            ambient[0] += sky[0]; ambient[1] += sky[1]; ambient[2] += sky[2];
        }
        return { colour, dir, ambient };
    }

    /** The node's textures, made when its header has been read (again when its asset changed). */
    private _gpuOf(node: VolumeScanNode): VolumeGpu | null {
        let gpu = this._nodes.get(node);
        const header = node.stream.header!;
        if (gpu && gpu.assetId !== node.stream.assetId) {
            this._release(gpu);
            this._nodes.delete(node);
            if (node.stream.handedOver) node.stream.forgetUploaded();
            gpu = undefined;
        }
        if (gpu) return gpu;
        const [nx, ny, nz] = header.dims;
        const max = device.capabilities.max3DTextureSize;
        if (nx > max || ny > max || nz > max) {
            Logger.warn(`Volume Scan '${node.name}': the scan is ${nx} x ${ny} x ${nz} voxels; this device's 3D textures hold ${max} a side. Import it again smaller.`, 'VolumeScans');
            return null;
        }
        const volume = (format: TextureFormat, w: number, h: number, d: number, filter: 'linear' | 'nearest') => {
            const t = new Texture({
                target: 'texture3D', format, loadOnly: true, mipMap: false, wrapping: 'clamp',
                minFilter: filter, magFilter: filter, mipMapFilter: 'nearest', size: { width: w, height: h, depth: d },
            });
            t.createVolume(w, h, d, 'clamp');
            return t;
        };
        const table = (filter: 'linear' | 'nearest') => {
            const t = new Texture({ format: 'rgba8unorm-srgb', loadOnly: true, mipMap: false, minFilter: filter, magFilter: filter, mipMapFilter: 'nearest', wrapping: 'clamp' });
            t.create(null, 256, 1);
            return t;
        };
        const [bx, by, bz] = header.bricks;
        gpu = {
            assetId: node.stream.assetId, dims: [nx, ny, nz], brickDims: [bx, by, bz], precision: header.precision,
            values: volume(header.precision === 16 ? 'r16float' : 'r8unorm', nx, ny, nz, 'linear'),
            labels: header.hasLabels ? volume('r8unorm', nx, ny, nz, 'nearest') : null,
            bricks: volume('rgba8unorm', bx, by, bz, 'nearest'), bricksReady: false,
            transferLut: table('linear'), labelLut: table('nearest'),
            transferFrom: null, labelFrom: null, groups: new Map(), seen: this._frame,
        };
        this._nodes.set(node, gpu);
        // What it uploaded before went into textures since let go of: read it again. A stream nothing was taken from
        // yet keeps what it read (a sequence's next scan, read ahead).
        if (node.stream.handedOver) node.stream.forgetUploaded();
        return gpu;
    }

    /** Write a part into its texture, a slice at a time. */
    private _upload(gpu: VolumeGpu, upload: VolumeUpload): void {
        const [nx, ny] = gpu.dims;
        const bytes = upload.bytes;
        if (upload.kind === 'bricks') {
            const [bx, by, bz] = gpu.brickDims;
            for (let z = 0; z < bz; z++) {
                device.writeTexture(gpu.bricks.rhiTexture, bytes.subarray(z * bx * by * 4, (z + 1) * bx * by * 4), bx, by, 0, z);
            }
            gpu.bricksReady = true;
            gpu.groups.clear();
            return;
        }
        const plane = nx * ny;
        if (upload.kind === 'labels') {
            if (!gpu.labels) return;
            for (let s = 0; s < upload.slices; s++) {
                device.writeTexture(gpu.labels.rhiTexture, bytes.subarray(s * plane, (s + 1) * plane), nx, ny, 0, upload.z + s);
            }
            return;
        }
        if (gpu.precision === 8) {
            for (let s = 0; s < upload.slices; s++) {
                device.writeTexture(gpu.values.rhiTexture, bytes.subarray(s * plane, (s + 1) * plane), nx, ny, 0, upload.z + s);
            }
            return;
        }
        // Halves: as they are where the device takes them, as floats where it converts floats itself (WebGL2).
        const halves = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
        const takesFloats = device.capabilities.conventions.writeTextureConvertsFloatToHalf;
        const table = takesFloats ? halfTable() : null;
        const floats = takesFloats ? new Float32Array(plane) : null;
        for (let s = 0; s < upload.slices; s++) {
            const slice = halves.subarray(s * plane, (s + 1) * plane);
            if (floats && table) {
                for (let i = 0; i < plane; i++) floats[i] = table[slice[i]];
                device.writeTexture(gpu.values.rhiTexture, floats, nx, ny, 0, upload.z + s);
            } else {
                device.writeTexture(gpu.values.rhiTexture, slice, nx, ny, 0, upload.z + s);
            }
        }
    }

    /** The transfer and label tables, written again when the look they came from changed. */
    private _writeTables(node: VolumeScanNode, gpu: VolumeGpu, look: VolumeLook): void {
        if (gpu.transferFrom !== look.transfer) {
            device.writeTexture(gpu.transferLut.rhiTexture, look.transfer.rgba, 256, 1, 0, 0);
            gpu.transferFrom = look.transfer;
        }
        if (gpu.labelFrom !== look.labels) {
            device.writeTexture(gpu.labelLut.rhiTexture, labelTable(look.labels, look.unlabelledShown), 256, 1, 0, 0);
            gpu.labelFrom = look.labels;
        }
    }

    private _group(gpu: VolumeGpu, pipeline: RenderPipeline, key: string, depth: Texture): BindGroup {
        const view = depth.sampledView;
        const cached = gpu.groups.get(key);
        if (cached && cached.depth === view && cached.bricksReady === gpu.bricksReady) return cached.group;
        const labels = gpu.labels ?? this._dummyLabelVolume();
        const group = device.createBindGroup({
            label: 'volumeScans', layout: pipeline.layoutForGroup(0)!,
            entries: [
                { binding: 0, textureView: view },
                { binding: 2, textureView: gpu.values.sampledView },
                { binding: 4, textureView: labels.sampledView },
                { binding: 5, textureView: gpu.bricks.sampledView },
                { binding: 6, textureView: gpu.transferLut.sampledView },
                { binding: 8, textureView: gpu.labelLut.sampledView },
            ],
        });
        gpu.groups.set(key, { group, depth: view, bricksReady: gpu.bricksReady });
        return group;
    }

    private _dummyLabelVolume(): Texture {
        if (!this._dummyLabels) {
            this._dummyLabels = new Texture({
                target: 'texture3D', format: 'r8unorm', loadOnly: true, mipMap: false, wrapping: 'clamp',
                minFilter: 'nearest', magFilter: 'nearest', mipMapFilter: 'nearest', size: { width: 1, height: 1, depth: 1 },
            });
            this._dummyLabels.createVolume(1, 1, 1, 'clamp');
            device.writeTexture(this._dummyLabels.rhiTexture, new Uint8Array(1), 1, 1, 0, 0);
        }
        return this._dummyLabels;
    }

    private _pipeline(target: RenderTarget, exact: boolean, surface: boolean): { pipeline: RenderPipeline; key: string } | null {
        const color = target.colorViews[0].texture.format;
        const depth = target.depthView?.texture.format;
        const key = `volumeScan|${exact ? 'exact' : 'scene'}|${surface ? 'surface' : 'see-through'}|${color}|${depth ?? '-'}`;
        const cached = this._pipelines.get(key);
        if (cached) return { pipeline: cached, key };
        if (this._building.has(key)) return null;
        try {
            const module = device.createShaderModule({
                label: 'volumeScan', program: 'volumeScan', stage: ShaderStage.VERTEX | ShaderStage.FRAGMENT,
                source: VolumeScanProgram.wgsl, entryPoints: VolumeScanProgram.entryPoints, resources: VolumeScanProgram.resources,
            });
            const descriptor = {
                label: key, vertex: module, fragment: module, vertexLayouts: [],
                primitive: { topology: 'triangle-list' as const, cullMode: 'none' as const, frontFace: 'ccw' as const },
                ...(depth ? { depthStencil: { format: depth, depthWriteEnabled: surface, depthCompare: surface ? 'less-equal' as const : 'always' as const } } : {}),
                colorTargets: [{ format: color, blend: exact ? PREMULTIPLIED : PREMULTIPLIED_KEEP_ALPHA }],
            } as Parameters<typeof device.createRenderPipeline>[0];
            if (this._host.deferPipelines && device.createRenderPipelineAsync) {
                this._building.add(key);
                device.createRenderPipelineAsync(descriptor).then(p => { this._pipelines.set(key, p); this._building.delete(key); },
                    error => { this._building.delete(key); this._failed = true; Logger.print('error', ['Volume scan pipeline failed:', error], 'VolumeScans'); });
                return null;
            }
            const pipeline = device.createRenderPipeline(descriptor);
            this._pipelines.set(key, pipeline);
            return { pipeline, key };
        } catch (error) {
            this._failed = true;
            Logger.print('error', ['Volume scan pipeline failed; volume scans are not drawn for this session:', error], 'VolumeScans');
            return null;
        }
    }

    private _sweep(nodes: ReadonlySet<VolumeScanNode>): void {
        this._frame++;
        for (const [node, gpu] of this._nodes) {
            if (nodes.has(node)) { gpu.seen = this._frame; continue; }
            if (this._frame - gpu.seen < KEEP_UNSEEN_FRAMES) continue;
            this._release(gpu);
            this._nodes.delete(node);
            node.stream.forgetUploaded();
        }
    }

    private _release(gpu: VolumeGpu): void {
        gpu.values.delete();
        gpu.labels?.delete();
        gpu.bricks.delete();
        gpu.transferLut.delete();
        gpu.labelLut.delete();
        gpu.groups.clear();
    }
}
