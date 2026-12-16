// Keeps a Gaussian Splats node's draw order fresh: asks the sort worker (splatSortWorker.ts) for a new back to front
// order whenever the view has moved enough to change it, or more splats have arrived, and hands the renderer the
// newest order it has. While a sort is out, the last order keeps drawing: a splat a frame out of order is not seen,
// a frame that waits for the sort would be.

import { createWorker } from '../core/workerFactories';
import { sortScratch, sortSplats, type SortScratch } from './sort';
import type { SplatStream } from './stream';

/** The worker factory name the host registers the sort worker under. */
export const SPLAT_SORT_WORKER = 'splatSort';

/** How far the eye may move (as a share of its distance to the capture) before the order is worked out again. */
const MOVE_SHARE = 0.01;
/** How far the view may turn (cosine of the angle) before the order is worked out again. */
const TURN_COS = Math.cos((1.5 * Math.PI) / 180);

export class SplatSorter {
    /** The newest order (splat indices, far to near), or null before the first sort. */
    public order: Uint32Array | null = null;
    /** Bumped with every new order. */
    public orderVersion = 0;

    private _worker: Worker | null | undefined = undefined;
    private _centresVersion = -1;
    private _centresSent = -1;
    private _pendingId = 0;
    private _pending = false;
    private _lastEye = [NaN, NaN, NaN];
    private _lastForward = [0, 0, 0];
    private _scratch: SortScratch | null = null;
    private _disposed = false;

    /** Sort again if `eye`/`forward` (the capture's own frame) moved enough, or the capture has more splats. */
    public update(stream: SplatStream, eye: readonly number[], forward: readonly number[]): void {
        const header = stream.header;
        if (!header || this._disposed) return;
        const count = header.count;
        if (this._worker === undefined) {
            this._worker = createWorker(SPLAT_SORT_WORKER);
            if (this._worker) this._worker.onmessage = e => this._receive(e.data);
        }
        const centresChanged = stream.version !== this._centresVersion;
        if (this._pending) return;
        if (!centresChanged && this.order && !this._moved(stream, eye, forward)) return;
        this._centresVersion = stream.version;
        this._lastEye = [eye[0], eye[1], eye[2]];
        this._lastForward = [forward[0], forward[1], forward[2]];
        if (this._worker) {
            if (centresChanged && this._centresSent !== stream.version) {
                // A copy: the stream keeps writing arriving parts into its own.
                this._worker.postMessage({ type: 'centres', centres: stream.centres.slice(0, count * 4), count });
                this._centresSent = stream.version;
            }
            this._pending = true;
            this._worker.postMessage({ type: 'sort', id: ++this._pendingId, eye: this._lastEye, forward: this._lastForward });
            return;
        }
        if (!this._scratch || this._scratch.keys.length < count) this._scratch = sortScratch(count);
        const order = new Uint32Array(count);
        sortSplats(stream.centres, 4, count, eye, forward, order, this._scratch);
        this.order = order;
        this.orderVersion++;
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
        this._pendingId++;
        this._centresVersion = -1;
        this._centresSent = -1;
        this.order = null;
    }

    /** {@link release}, for good. */
    public dispose(): void {
        this.release();
        this._disposed = true;
    }

    private _receive(msg: { id: number; order: Uint32Array }): void {
        if (this._disposed || msg.id !== this._pendingId) return;
        this._pending = false;
        this.order = msg.order;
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
