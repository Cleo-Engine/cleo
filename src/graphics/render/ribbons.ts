// Lines, trails and 2D shapes on the GPU (feature `ribbons`; their geometry: src/core/ribbon.ts):
//
//   prepare      with no pass open: each node's vertices and indices, uploaded only when they changed;
//   visibleNodes a 3D scene's, for the transparent plan (render/transparentPlan.ts): drawn far to near with the glass,
//                the smoke and the splats (drawNodes);
//   drawParts    one node into the pass that is open: how the 2D pass draws them among sprites and tiles
//                (render/sprites2d.ts), in sorting order.
//
// The strips are widened toward the camera in the vertex shader, so one buffer serves every view of the frame.

import { mat4 } from 'gl-matrix';
import type { Node } from '../../core/scene/nodes/node';
import type { Scene } from '../../core/scene/scene';
import type { RibbonDrawable, RibbonPart } from '../../core/ribbon';
import { FLAT_2D_LIGHT_SCALE } from '../lighting';
import { frameStats } from '../renderStats';
import { device } from '../rhi/deviceHandle';
import type { RenderPassEncoder } from '../rhi/device';
import type { Buffer as GpuBuffer } from '../rhi/resources';
import { BufferUsage, DEFAULT_BLEND, SPRITE_ADDITIVE_BLEND } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { TextureManager } from '../systems/textureManager';
import type { BindGroupCache } from './bindGroups';
import type { FrameTargets } from './frameTargets';
import type { FrameView } from './frameView';
import type { PassEncoder } from './passEncoder';
import { DEPTH_ALWAYS, DEPTH_TEST, type PipelineCache } from './pipelineCache';
import { RibbonLitProgram, RibbonProgram } from './programs';
import type { RenderSubsystems } from './subsystems';
import type { ViewProjection } from './viewProjection';

/** What the ribbon pass asks of the renderer. */
export interface RibbonPassesHost {
    /** The CSS height of the view being drawn: what a width in pixels is measured against. */
    readonly viewCssHeight: number;
}

/** A node render/ribbons.ts draws. */
export type RibbonSceneNode = Node & RibbonDrawable;

interface RibbonGpu { vertices: GpuBuffer; indices: GpuBuffer; version: number; seen: number }

/** Frames a node's buffers outlive it leaving the scene on screen (Studio playing a copy, a preview of another). */
const KEEP_UNSEEN_FRAMES = 120;
const IDENTITY = mat4.create();
const NO_SUN = [0, 1, 0], NO_LIGHT = [0, 0, 0];

export class RibbonPasses {
    constructor(private readonly _host: RibbonPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _bindGroups: BindGroupCache,
                private readonly _projection: ViewProjection,
                private readonly _sys: RenderSubsystems) {}

    private readonly _shaders = ShaderManager.Instance;
    private readonly _gpu = new Map<RibbonSceneNode, RibbonGpu>();
    private readonly _viewInverse = mat4.create();
    private _frame = 0;

    /** Upload what changed. Called with no pass open. */
    public prepare(scene: Scene): void {
        if (scene.ribbons.size === 0 && this._gpu.size === 0) return;
        this._frame++;
        for (const node of scene.ribbons) {
            const known = this._gpu.get(node);
            if (known) known.seen = this._frame;
            if (!node.visible) continue;
            const mesh = node.ribbonMesh();
            if (mesh.empty || known?.version === mesh.version) continue;
            let gpu = known;
            if (!gpu) {
                gpu = {
                    vertices: device.createBuffer({ label: 'ribbon.vertices', size: 0, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
                    indices: device.createBuffer({ label: 'ribbon.indices', size: 0, usage: BufferUsage.INDEX | BufferUsage.COPY_DST }),
                    version: -1, seen: this._frame,
                };
                this._gpu.set(node, gpu);
            }
            // The arrays whole, spare room and all: a trail that grows a point a frame keeps its buffer.
            gpu.vertices = RibbonPasses._write(gpu.vertices, mesh.vertices);
            gpu.indices = RibbonPasses._write(gpu.indices, mesh.indices);
            gpu.version = mesh.version;
        }
        for (const [node, gpu] of this._gpu)
            if (this._frame - gpu.seen > KEEP_UNSEEN_FRAMES) { gpu.vertices.destroy(); gpu.indices.destroy(); this._gpu.delete(node); }
    }

    private static _write(buffer: GpuBuffer, data: Float32Array | Uint32Array): GpuBuffer {
        if (buffer.size !== data.byteLength) return device.reallocateBuffer(buffer, data);
        device.writeBuffer(buffer, 0, data);
        return buffer;
    }

    /** Whether `node` is in this view: shown, on a layer it draws and inside its frustum. */
    public drawable(node: RibbonSceneNode): boolean {
        const visibility = this._sys.visibility;
        if (!node.visible || !this._gpu.has(node) || node.ribbonMesh().empty) return false;
        if (visibility.layerHidden(node) || visibility.volumeCulled(node)) return false;
        if (!visibility.frustumCulling) return true;
        const box = node.getBoundingBox();
        return visibility.frustum.intersectsAABB(box.min, box.max);
    }

    /** What this view shows, for the transparent plan of a 3D scene. A 2D scene's draw in its 2D pass. */
    public visibleNodes(scene: Scene): RibbonSceneNode[] {
        if (scene.dimension === '2D' || scene.ribbons.size === 0) return [];
        const out: RibbonSceneNode[] = [];
        for (const node of scene.ribbons) if (this.drawable(node)) out.push(node);
        return out;
    }

    /** Draw a run of the transparent plan, in the order given, fogged like the transparents round it. */
    public drawNodes(nodes: readonly RibbonSceneNode[]): void {
        if (nodes.length === 0) return;
        const pass = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, 'ribbons', false, undefined, false);
        for (const node of nodes) this.drawParts(node, pass, true);
        this._passes.endFullscreenPass(pass);
    }

    /** Draw one node into `pass`; `fogged` gives it this frame's fog. */
    public drawParts(node: RibbonSceneNode, pass: RenderPassEncoder, fogged: boolean): void {
        const gpu = this._gpu.get(node);
        if (!gpu) return;
        for (const part of node.ribbonParts()) if (part.count > 0 && part.opacity > 0) this._drawPart(node, gpu, part, pass, fogged);
        frameStats.objects++;
    }

    private _drawPart(node: RibbonSceneNode, gpu: RibbonGpu, part: RibbonPart, pass: RenderPassEncoder, fogged: boolean): void {
        const sm = this._shaders, view = this._view;
        // Lit content takes the scene's lights in a flat 2D frame that lights it (frame2d.ts); elsewhere it is unlit.
        const lit = part.lit && view.lit2D && view.flat2D;
        const program = lit ? 'ribbonLit' : 'ribbon';
        const additive = part.blend === 'additive';
        const pipeline = this._pipelines.get(program, lit ? RibbonLitProgram : RibbonProgram, {
            cullMode: 'none',
            depthStencil: part.onTop ? DEPTH_ALWAYS : DEPTH_TEST,
            blend: additive ? SPRITE_ADDITIVE_BLEND : DEFAULT_BLEND,
            vertex: 'ribbon',
        });
        pass.setPipeline(pipeline);
        sm.bind(program);
        const cssHeight = this._host.viewCssHeight;
        sm.setUniform('u_model', node.ribbonInWorld ? IDENTITY : node.worldTransform);
        sm.setUniform('u_view', view.camera.viewMatrix);
        sm.setUniform('u_projection', this._projection.rasterProjection(view.camera.projectionMatrix));
        sm.setUniform('u_viewInverse', mat4.invert(this._viewInverse, view.camera.viewMatrix) ?? IDENTITY);
        sm.setUniform('u_ribbonView', [part.pixels && cssHeight > 0 ? 2 / cssHeight : 0, part.flat ? 1 : 0, 0, 0]);

        const texture = part.textureId ? TextureManager.Instance.getTexture(part.textureId) : null;
        sm.setUniform('u_ribbonLook', [part.opacity, part.intensity, part.softness, view.drawPreExposure]);
        sm.setUniform('u_ribbonTexture', [texture ? 1 : 0, part.tile, part.scroll !== 0 ? (part.scroll * view.windTime) % 1 : 0, 0]);
        sm.setUniform('u_ribbonDash', part.dash ? [part.dash[0], part.dash[1], part.dash[2], 0] : [0, 0, 0, 0]);

        const map = texture ?? this._bindGroups.fallbackTexture;
        if (lit) {
            this._setLight(node, part.receive);
            pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, [map]));
            pass.setBindGroup(3, this._bindGroups.frameLightingGroup(pipeline, false));
        } else {
            sm.setUniform('u_ribbonAdditive', additive ? 1 : 0);
            const fog = this._sys.transparentFog;
            fog.upload(fogged);
            pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, [map, fog.texture]));
        }
        pass.setVertexBuffer(0, gpu.vertices);
        pass.setIndexBuffer(gpu.indices, 'uint32');
        pass.drawIndexed(part.count, 1, part.start);
    }

    /** The 2D frame's light, into the bound program: as a lit tile band takes it (Sprite2DPasses._setTileLight). */
    private _setLight(node: RibbonSceneNode, receive: number): void {
        const sm = this._shaders, scene = node.scene;
        sm.setUniform('u_lightScale', FLAT_2D_LIGHT_SCALE);
        sm.setUniform('u_receive', receive);
        sm.setUniform('u_ambient2D', this._view.ambient2D);
        const light = scene ? this._sys.lighting.frameLight(scene) : null;
        sm.setUniform('u_sunDir', light ? light.sunDirection : NO_SUN);
        sm.setUniform('u_sunColor', light ? light.sunColor : NO_LIGHT);
        this._sys.lighting.lightGrid.uploadUniforms(sm);
        this._sys.lighting.occluders2D.uploadUniforms(sm, true);
    }

    /** Free every buffer (a device lost, the renderer disposed). */
    public releaseAll(): void {
        for (const gpu of this._gpu.values()) { gpu.vertices.destroy(); gpu.indices.destroy(); }
        this._gpu.clear();
    }
}
