// Keeps a Gaussian Splats node's draw order fresh where the GPU cannot sort (WebGL 2; render/splats.ts sorts on the
// GPU where it can): asks the sort worker (splatSortWorker.ts) for a new back to front order whenever the view has
// moved enough to change it, or the nodes drawn changed, and hands the renderer the newest order it has. While a
// sort is out, the last order keeps drawing: a splat a frame out of order is not seen, a frame that waits for the
// sort would be.

import { createWorker } from '../core/workerFactories';
import { sortScratch, sortSplatSets, type SortScratch, type SortSet } from './sort';
import type { SplatStream } from './stream';

/** The worker factory name the host registers the sort worker under. */
export const SPLAT_SORT_WORKER = 'splatSort';

/** How far the eye may move (as a share of its distance to the capture) before the order is worked out again. */
const MOVE_SHARE = 0.01;
/** How far the view may turn (cosine of the angle) before the order is worked out again. */
const TURN_COS = Math.cos((1.5 * Math.PI) / 180);

/** One node drawn: which, its splats, and the renderer's pages they sit in (sort.ts SortSet). */
export interface SorterSet {
    node: number;
    count: number;
    pages: Uint32Array;
}

export class SplatSorter {
    /**
     * Sort on the graphics card where it can (WebGPU): every frame the view moves, with nothing sent back to the main
     * thread. False keeps every sort in the worker, as on WebGL 2 (for comparing the two).
     */
    public static gpu = true;

    /** The newest order (drawn indices, far to near), or null before the first sort. */
    public order: Uint32Array | null = null;
    /** Splats in {@link order}. */
    public orderCount = 0;
    /** Bumped with every new order. */
    public orderVersion = 0;
    /** The id of the last sort asked for, and of the one {@link order} answers. */
    public requested = 0;
    public answered = 0;
    /** The nodes {@link order} was sorted for (the `setsKey` it was asked with), '' before any. */
    public orderKey = '';

    private _worker: Worker | null | undefined = undefined;
    private _asset = '';
    private _sent = new Set<number>();
    private _pending = false;
    private _setsKey = '';
    private _pendingKey = '';
    private _lastEye = [NaN, NaN, NaN];
    private _lastForward = [0, 0, 0];
    private _scratch: SortScratch | null = null;
    private _disposed = false;

    /**
     * Sort again if `eye`/`forward` (the capture's own frame) moved enough, or the nodes drawn changed (`setsKey` names
     * them and their pages).
     */
    public update(stream: SplatStream, sets: readonly SorterSet[], setsKey: string,
                  eye: readonly number[], forward: readonly number[]): void {
        const header = stream.header;
        if (!header || this._disposed) return;
        if (this._worker === undefined) {
            this._worker = createWorker(SPLAT_SORT_WORKER);
            if (this._worker) this._worker.onmessage = e => this._receive(e.data);
        }
        if (stream.assetId !== this._asset) {
            this._asset = stream.assetId;
            this._sent.clear();
            this._worker?.postMessage({ type: 'reset' });
        }
        if (this._pending) return;
        const changed = setsKey !== this._setsKey;
        if (!changed && this.order && !this._moved(stream, eye, forward)) return;
        this._setsKey = setsKey;
        this._lastEye = [eye[0], eye[1], eye[2]];
        this._lastForward = [forward[0], forward[1], forward[2]];
        const id = ++this.requested;
        if (this._worker) {
            for (const s of sets) {
                if (this._sent.has(s.node)) continue;
                const centres = stream.centresOf(s.node);
                if (!centres) continue;
                // A copy: the stream keeps its own for picking.
                this._worker.postMessage({ type: 'node', node: s.node, centres: centres.slice() });
                this._sent.add(s.node);
            }
            this._pending = true;
            this._pendingKey = setsKey;
            this._worker.postMessage({ type: 'sort', id, eye: this._lastEye, forward: this._lastForward,
                                       sets: sets.map(s => ({ node: s.node, count: s.count, pages: s.pages })) });
            return;
        }
        const own: SortSet[] = [];
        let total = 0;
        for (const s of sets) {
            const centres = stream.centresOf(s.node);
            if (!centres) continue;
            own.push({ centres, count: s.count, pages: s.pages });
            total += s.count;
        }
        if (!this._scratch || this._scratch.keys.length < total) this._scratch = sortScratch(Math.max(total, 1024));
        const order = new Uint32Array(total);
        this.orderCount = sortSplatSets(own, eye, forward, order, this._scratch);
        this.order = order;
        this.answered = id;
        this.orderKey = setsKey;
        this.orderVersion++;
    }

    /** A node let go of: the worker forgets its centres. */
    public drop(node: number): void {
        if (this._sent.delete(node)) this._worker?.postMessage({ type: 'drop', node });
    }

    /** Whether a sort is out. */
    public get sorting(): boolean { return this._pending; }

    /**
     * Let the worker go and forget the order (the node left the scene). Asked again later, it starts a new worker:
     * a node put back by an undo sorts as before.
     */
    public release(): void {
        this._worker?.terminate();
        this._worker = undefined;
        this._pending = false;
        this._asset = '';
        this._sent.clear();
        this._setsKey = '';
        this.order = null;
        this.orderKey = '';
        this.orderCount = 0;
        this.answered = ++this.requested;
    }

    /** {@link release}, for good. */
    public dispose(): void {
        this.release();
        this._disposed = true;
    }

    private _receive(msg: { id: number; order: Uint32Array; count: number }): void {
        if (this._disposed || msg.id !== this.requested) return;
        this._pending = false;
        this.order = msg.order;
        this.orderCount = msg.count;
        this.orderKey = this._pendingKey;
        this.answered = msg.id;
        this.orderVersion++;
    }

    private _moved(stream: SplatStream, eye: readonly number[], forward: readonly number[]): boolean {
        const f = this._lastForward;
        if (f[0] * forward[0] + f[1] * forward[1] + f[2] * forward[2] < TURN_COS) return true;
        const b = stream.header!.bounds;
        const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2, cz = (b.min[2] + b.max[2]) / 2;
        const distance = Math.max(1, Math.hypot(eye[0] - cx, eye[1] - cy, eye[2] - cz));
        const e = this._lastEye;
        return Math.hypot(eye[0] - e[0], eye[1] - e[1], eye[2] - e[2]) > distance * MOVE_SHARE;
    }
}
