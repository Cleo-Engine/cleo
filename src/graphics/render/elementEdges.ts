// The renderer's side of an Element Model's edges (src/core/scene/nodes/elementModelNode.ts): the thin outlines of
// its ghosted elements, and of all its elements in the Flat with edges look. Lines drawn as lines show every triangle
// and are as thick as the device draws them, so the edges are found in the image instead, one pixel wide:
//
//   render   after the transparents (so a ghost's faint fill is already there), on the resolved image like them:
//            every model node an Element Model marked (`elementEdges`) drawn into the edge buffer (each surface's
//            face normal, distance and class, and its edge colour: elementEdges.wgsl), then a screen pass finds its
//            outline, depth steps and folds and lays them over the scene, hidden where the opaque scene is in front
//            (elementEdgesPost.wgsl)
//
// Nothing is allocated, and no pass runs, in a frame with nothing marked.

import type { Scene } from '../../core/scene/scene';
import type { ModelNode } from '../../core/scene/nodes/modelNode';
import type { Submesh } from '../model';
import { Framebuffer } from '../framebuffer';
import type { BlendState } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { sizedTarget } from './featureSubsystems';
import { DEPTH_WRITE } from './pipelineCache';
import { bindElementStates } from './elementStateBinding';
import { ElementEdgesProgram, ElementEdgesPostProgram } from './programs';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { PipelineCache } from './pipelineCache';
import type { ViewProjection } from './viewProjection';
import type { FullscreenPasses } from './fullscreenPasses';

/** What an Element Model marks a batch node with: draw its edges, in this colour, as a ghost or solid surface. */
export interface ElementEdgeMark {
    /** 'ghost' (a ghost element's faint surface) or 'solid' (an element drawn whole). */
    kind: 'ghost' | 'solid';
    /** The edge colour (linear 0..1) and its opacity. */
    color: readonly [number, number, number, number];
}

/** The mark an Element Model puts on a batch node whose edges are drawn (duck-typed: the feature is not core's). */
export interface ElementEdgeMarked { elementEdges?: ElementEdgeMark | null }

export interface ElementEdgePassesHost {
    readonly renderWidth: number;
    readonly renderHeight: number;
    readonly thumbnailMode: boolean;
}

/** Two faces meeting at more than this make a fold drawn as an edge (its cosine). */
const FOLD_COS = Math.cos(25 * Math.PI / 180);
/** A step in depth is an edge past this share of the distance, beyond what the surface's slope explains. */
const STEP_SHARE = 0.004;

/** Premultiplied over, the scene's alpha (the bloom mask) untouched. */
const EDGE_BLEND: BlendState = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

/** Whether a node is out of this frame's view: outside the frustum, or occluded (render/visibility.ts). */
export interface ElementEdgeVisibility { outsideFrustum(node: ModelNode): boolean }

export class ElementEdgePasses {
    constructor(private readonly _host: ElementEdgePassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _projection: ViewProjection,
                private readonly _fullscreen: FullscreenPasses,
                private readonly _visibility: ElementEdgeVisibility | null = null) {}

    private _buffer: Framebuffer | null = null;
    private readonly _marked: ModelNode[] = [];
    /** How many nodes the last frame drew edges for. */
    public drawnNodes = 0;

    /**
     * The model nodes this frame draws edges for: visible, uploaded, marked by an Element Model, and in view. The batches
     * the G-buffer left out (outside the frustum, occluded) draw no edges either: every marked batch used to be drawn
     * into the edge buffer whatever the camera saw.
     */
    public markedNodes(scene: Scene): ModelNode[] {
        const out = this._marked;
        out.length = 0;
        for (const node of scene.models) {
            if (!(node as ModelNode & ElementEdgeMarked).elementEdges || !node.visible || !node.initialized || !node.model) continue;
            // On render layers the view does not draw (Visibility.layerHidden, FrameView.renderMask).
            if ((node.renderLayers & this._view.renderMask) === 0) continue;
            if (!edgeRanges(node).length) continue;
            if (this._visibility?.outsideFrustum(node)) continue;
            out.push(node);
        }
        return out;
    }

    /** Its buffers of the view's size, for a view of another size to swap (render/cameraOutputs.ts). */
    public get viewTargets(): Framebuffer[] { return this._buffer ? [this._buffer] : []; }

    /** Draw the marked nodes' edges over the scene colour. */
    public render(scene: Scene): void {
        this.drawnNodes = 0;
        if (this._host.thumbnailMode || this._view.capturing) return;
        const nodes = this.markedNodes(scene);
        if (nodes.length === 0) return;
        const width = this._host.renderWidth, height = this._host.renderHeight;
        const buffer = this._buffer = sizedTarget(this._buffer,
            () => new Framebuffer({ colorAttachments: 2, colorTextureOptions: { mipMap: false, precision: 'high' } }), width, height);

        // The edge buffer: each marked surface, nearest first by its own depth.
        const shaders = ShaderManager.Instance;
        const pass = this._passes.beginFullscreenPass(buffer.renderTarget, 'elementEdges', true, [0, 0, 0, 0], true, true);
        shaders.bind('elementEdges');
        shaders.setUniform('u_view', this._view.camera.viewMatrix);
        shaders.setUniform('u_projection', this._projection.rasterProjection(this._view.camera.projectionMatrix));
        for (const node of nodes) {
            const mark = (node as ModelNode & ElementEdgeMarked).elementEdges!;
            const model = node.model;
            const pipeline = this._pipelines.get('elementEdges', ElementEdgesProgram, {
                depthStencil: DEPTH_WRITE, vertex: 'model', builtFor: model.vertexProgram, targets: 2, cullMode: 'none',
            });
            pass.setPipeline(pipeline);
            shaders.setUniform('u_model', node.vertexTransform);
            shaders.setUniform('u_edgeColor', [mark.color[0], mark.color[1], mark.color[2], mark.color[3]]);
            shaders.setUniform('u_edgeClass', [mark.kind === 'ghost' ? 1 : 0.5, 0, 0, 0]);
            shaders.setUniform('u_edgePass', [mark.kind === 'ghost' ? 2 : 1, 0, 0, 0]);
            // Which of the batch's elements it draws comes from their states (zeros, every one solid, for a node with none).
            bindElementStates(pass, pipeline, model);
            const ranges = edgeRanges(node);
            if (!model.hasSubmeshes) this._passes.recordDraw(pass, model.mesh, 0, 0);
            else for (const r of ranges) if (r.count > 0) this._passes.recordDraw(pass, model.mesh, r.start, r.count);
            this.drawnNodes++;
        }
        this._passes.endFullscreenPass(pass);

        // The edges, over the scene.
        const post = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, 'elementEdges.post', false, undefined, false);
        this._fullscreen.bind(post, 'elementEdgesPost', ElementEdgesPostProgram,
            [buffer.colors[0], buffer.colors[1], this._targets.sceneDepth.depth!], EDGE_BLEND);
        const eye = this._view.camera.position;
        shaders.setUniform('u_invViewProj', this._view.invViewProj);
        shaders.setUniform('u_eye', [eye[0], eye[1], eye[2], 0]);
        shaders.setUniform('u_params', [1 / width, 1 / height, FOLD_COS, STEP_SHARE]);
        const exposure = this._view.exposure > 0 ? 1 / this._view.exposure : 1;
        shaders.setUniform('u_target', [this._view.preExposure, exposure, 0, 0]);
        this._passes.drawFullscreenAndEnd(post);
    }

    /** Free the edge buffer (another project is opening). */
    public releaseAll(): void {
        this._buffer?.destroy();
        this._buffer = null;
    }
}

/** The index ranges a node draws now: its draw ranges (none when every element of it is hidden), or its whole mesh. */
export function edgeRanges(node: ModelNode): readonly Submesh[] {
    const model = node.model;
    if (model.hasSubmeshes) return model.submeshes;
    return [{ start: 0, count: model.geometry.indices.length }];
}
