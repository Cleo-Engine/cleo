import { device } from '../rhi/deviceHandle';
import type { Buffer as GpuBuffer } from '../rhi/resources';
import { MORPH_RESULT_STRIDE } from '../rhi/vertexLayouts';
import { AnimatedModel } from '../../animation/animatedModel';
import { accumulateMorphs, maskMorphVertices, morphPageLists, MORPH_PAGE_VERTICES, MORPH_RESULT_FLOATS, type MorphTargets } from '../../animation/morphTargets';
import type { ModelNode } from '../../core/scene/nodes/modelNode';

/** The scene as this pass reads it: its models. */
interface MorphScene { readonly models: Iterable<ModelNode> }

/** What the pass keeps per morphing model. */
interface NodeMorphs {
    /** The morphs the page lists were built from (a mesh's morphs can be replaced). */
    source: MorphTargets;
    /** `source` without the cloth's vertices (the cloth solver owns them); the morphs actually summed. */
    summed: MorphTargets;
    cloth: unknown;
    pages: Uint32Array[];
    pageCount: number;
    /** Per result buffer, the pages its last write left non-zero: what a write into it must clear. */
    written: Map<GpuBuffer, Uint8Array>;
    /** A change waits: it was resolved while the model was not drawn, so nothing was written. */
    pending: boolean;
    seen: number;
    /** Spreads the frames a far model is written on across models. */
    phase: number;
    /** Whether its last write left small morphs out: coming near again rewrites it with them. */
    reduced: boolean;
}

/** Off screen and farther than this (metres to its bounds), a model's morphs wait until it is seen. */
const OFFSCREEN_DISTANCE = 15;

/**
 * Morph detail by distance (metres from the camera to a model's bounds), for every model whose Animator is not
 * `lodExempt`: nearer than `fullDistance` every change is written at once; farther, a change is written every
 * second frame (every eighth past `farDistance`), and a morph whose largest move would cover less than a pixel there
 * (`pixelsPerMetre` at one metre, about a 1080-pixel view at 60 degrees) is left out of the sum. Off screen and far,
 * a change waits until the model is seen.
 */
export const MORPH_LOD = { enabled: true, fullDistance: 20, farDistance: 50, pixelsPerMetre: 1000 };

/**
 * Morphs on the CPU, once a frame, before anything is drawn (render/morphs.ts → Mesh's A/B result buffers →
 * every skinned vertex stage, chunks/morphInput.wgsl). For each model with morphs: resolve its weights (defaults,
 * animation curves, held values, this frame's writes; ModelNode.resolveMorphs), and when they changed, sum the
 * weighted morphs into the mesh's spare result buffer — only the 256-vertex pages a weighted morph touches, plus
 * the pages that buffer's last write left non-zero — and make it the current one, the other becoming last frame's
 * for the velocity pass. Unchanged: last frame's IS this frame's (no motion). Identical on WebGL2 and WebGPU.
 */
export class MorphPasses {
    private readonly _nodes = new Map<ModelNode, NodeMorphs>();
    private _scratch = new Float32Array(0);
    private _lodWeights = new Float32Array(0);
    private _frame = 0;
    /** Models written this frame (tests, stats). */
    public readonly written = new Set<ModelNode>();
    /** Floats uploaded this frame. */
    public uploadedFloats = 0;

    public update(scene: MorphScene): void {
        this._frame++;
        this.written.clear();
        this.uploadedFloats = 0;
        for (const node of scene.models) {
            const model = node.model;
            if (!(model instanceof AnimatedModel) || !model.morphTargets) continue;
            this._updateNode(node, model, model.morphTargets);
        }
        // A model gone from the scene (or its morphs gone) for a while gives its buffers back.
        for (const [node, state] of this._nodes) {
            if (this._frame - state.seen < 120) continue;
            node.model.mesh.dropMorphBuffers();
            this._nodes.delete(node);
        }
    }

    /** Whether `node`'s morph result changed this frame. */
    public changedThisFrame(node: ModelNode): boolean { return this.written.has(node); }

    public dispose(): void {
        for (const node of this._nodes.keys()) node.model.mesh.dropMorphBuffers();
        this._nodes.clear();
        this._scratch = new Float32Array(0);
    }

    private _stateOf(node: ModelNode, model: AnimatedModel, morphs: MorphTargets): NodeMorphs {
        let state = this._nodes.get(node);
        const cloth = model.skinnedCloth;
        if (!state || state.source !== morphs || state.cloth !== cloth) {
            // Cloth vertices are the cloth solver's: a morph must not move them a second time.
            const clothVertices = cloth?.vertices?.length ? new Set(cloth.vertices) : null;
            const summed = clothVertices ? maskMorphVertices(morphs, v => !clothVertices.has(v)) : morphs;
            const vertexCount = model.geometry.vertexCount;
            if (state) node.model.mesh.dropMorphBuffers();
            state = {
                source: morphs, summed, cloth,
                pages: morphPageLists(summed),
                pageCount: Math.ceil(vertexCount / MORPH_PAGE_VERTICES),
                written: new Map(), pending: true, seen: this._frame, phase: this._nodes.size, reduced: false,
            };
            this._nodes.set(node, state);
        }
        state.seen = this._frame;
        return state;
    }

    private _updateNode(node: ModelNode, model: AnimatedModel, morphs: MorphTargets): void {
        const state = this._stateOf(node, model, morphs);
        const mesh = model.mesh;
        const changed = node.resolveMorphs();
        let weights = node.morphState!.drawnWeights;
        // Far off screen, a change waits until the model is seen again; far on screen, it is written every few frames.
        const lod = MORPH_LOD;
        const distance = node.cameraDistance;
        const reduced = lod.enabled && node.cameraVisible && !node.animator?.lodExempt && distance > lod.fullDistance;
        const stride = reduced ? (distance > lod.farDistance ? 8 : 2) : 1;
        const waits = (!node.cameraVisible && distance > OFFSCREEN_DISTANCE) || (stride > 1 && (this._frame + state.phase) % stride !== 0);
        if (state.reduced && !reduced) state.pending = true;
        if (!(changed || state.pending) || waits) {
            if (changed) state.pending = true;
            mesh.holdMorphs();
            return;
        }
        state.pending = false;

        // Far away, a morph too small to see there is left out (a sub-pixel move), sparing the pages it alone touches.
        if (reduced) {
            const lengths = model.morphMaxLengths;
            const smallest = distance / lod.pixelsPerMetre;
            if (this._lodWeights.length < weights.length) this._lodWeights = new Float32Array(weights.length);
            const kept = this._lodWeights.subarray(0, weights.length);
            for (let k = 0; k < weights.length; k++) kept[k] = Math.abs(weights[k]) * (lengths[k] ?? Infinity) < smallest ? 0 : weights[k];
            weights = kept;
        }
        state.reduced = reduced;

        // Which pages a weighted morph touches; nothing weighted and nothing written yet: zeros already draw it.
        const needed = new Uint8Array(state.pageCount);
        let any = false;
        for (let k = 0; k < weights.length; k++) {
            if (weights[k] === 0) continue;
            for (const p of state.pages[k] ?? []) { needed[p] = 1; any = true; }
        }
        if (!any && !mesh.morphBuffer) { mesh.holdMorphs(); return; }

        const vertexCount = model.geometry.vertexCount;
        const target = mesh.morphWriteBuffer(vertexCount * MORPH_RESULT_STRIDE);
        const was = state.written.get(target);
        const flagged = new Uint8Array(state.pageCount);
        for (let p = 0; p < state.pageCount; p++) flagged[p] = needed[p] | (was?.[p] ?? 0);

        const floats = vertexCount * MORPH_RESULT_FLOATS;
        if (this._scratch.length < floats) this._scratch = new Float32Array(Math.max(floats, this._scratch.length * 2));
        const out = this._scratch.subarray(0, floats);
        accumulateMorphs(state.summed, weights, out, flagged);

        // Upload each run of flagged pages in one write.
        const pageFloats = MORPH_PAGE_VERTICES * MORPH_RESULT_FLOATS;
        for (let p = 0; p < state.pageCount;) {
            if (!flagged[p]) { p++; continue; }
            let end = p;
            while (end < state.pageCount && flagged[end]) end++;
            const a = p * pageFloats, b = Math.min(floats, end * pageFloats);
            device.writeBuffer(target, a * 4, out.subarray(a, b));
            this.uploadedFloats += b - a;
            p = end;
        }
        state.written.set(target, needed);
        mesh.commitMorphs();
        this.written.add(node);
    }
}
