// What an Element Model batch draws each vertex with (src/core/scene/nodes/elementModelNode.ts): its element's look,
// four bytes a vertex in a vertex buffer of its own, read by the element programs (`CLEO_ELEMENT`: the G-buffer, the
// forward and shadow programs, the edge pass). A look change rewrites only the changed elements' vertices, and a
// batch is one draw however many looks it holds: hidden and ghost elements are collapsed by the vertex stage of the
// passes that do not draw them.
//
//   r, g, b   the element's colour (linear, 0..1): its own, the Flat colour, or the one a script or binding gave it
//   a         flags: ELEMENT_HIDDEN, ELEMENT_GHOST, ELEMENT_HIGHLIGHT
//
// Shared by a batch's solid and ghost models (the same geometry, the same vertices).

import { device } from './rhi/deviceHandle';
import { BufferUsage } from './rhi/types';
import type { Buffer as GpuBuffer } from './rhi/resources';

/** The vertex attribute the element programs read the state from (in a buffer of its own, never interleaved). */
export { ELEMENT_STATE_ATTRIBUTE } from './rhi/vertexLayouts';
/** Bytes a vertex. */
export const ELEMENT_STATE_STRIDE = 4;

/** Flag bits of a state's alpha byte. Must equal chunks/elementState.wgsl. */
export const ELEMENT_HIDDEN = 1;
export const ELEMENT_GHOST = 2;
export const ELEMENT_HIGHLIGHT = 4;

/** Changed spans uploaded one by one up to this many; past it, their hull in one upload. */
const MAX_SPANS = 256;
/** Spans closer than this many vertices are uploaded as one. */
const MERGE_GAP = 64;

/** Which of a batch's elements a draw keeps: the solid ones (the G-buffer, shadows, glass) or the ghosts. */
export type ElementPass = 'solid' | 'ghost';

/** A model drawn as an Element Model batch: its states, and which elements this model's draws keep. */
export interface ElementDraw {
    readonly states: ElementStates;
    readonly pass: ElementPass;
}

export class ElementStates {
    /** Four bytes a vertex: the CPU copy, written by the node, uploaded where it changed. */
    public readonly bytes: Uint8Array;
    private _buffer: GpuBuffer | null = null;
    private _owner: unknown = null;
    /** The vertices changed since the last upload: their spans as [first, count] pairs, and their hull. */
    private _spans: number[] = [];
    private _dirtyFirst = 0;
    private _dirtyEnd = 0;
    /** Bytes uploaded since made, for tests and the benchmark. */
    public uploadedBytes = 0;

    constructor(public readonly vertexCount: number) {
        this.bytes = new Uint8Array(Math.max(1, vertexCount) * ELEMENT_STATE_STRIDE);
    }

    /**
     * Moves when which elements are drawn solid changes (hidden, ghosted), not with a colour: what a cached shadow
     * compares (render/shadows.ts). The node that writes the states moves it.
     */
    public castVersion = 0;

    /** Vertices [first, first + count) changed. */
    public markDirty(first: number, count: number): void {
        if (count <= 0) return;
        const end = first + count;
        if (this._dirtyFirst >= this._dirtyEnd) { this._dirtyFirst = first; this._dirtyEnd = end; }
        else {
            if (first < this._dirtyFirst) this._dirtyFirst = first;
            if (end > this._dirtyEnd) this._dirtyEnd = end;
        }
        // Past this many spans one upload of their hull is cheaper than the calls: a heat map over the whole batch.
        if (this._spans.length < MAX_SPANS * 2) this._spans.push(first, count);
    }

    /** Whether anything waits to be uploaded. */
    public get dirty(): boolean { return this._dirtyFirst < this._dirtyEnd; }

    /**
     * The buffer to draw with, with what changed uploaded first: each changed span (neighbours merged), or, when there
     * are many, the hull of them all. A few elements changing upload their own vertices; all of them, the batch.
     */
    public buffer(): GpuBuffer {
        const owner = device as unknown;
        if (!this._buffer || this._owner !== owner) {
            this._buffer = device.reallocateBuffer(
                device.createBuffer({ label: 'elementStates', size: 0, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }), this.bytes);
            this._owner = owner;
            this.uploadedBytes += this.bytes.byteLength;
            this._clean();
            return this._buffer;
        }
        if (this._dirtyFirst < this._dirtyEnd) {
            const spans = this._spans;
            if (spans.length >= MAX_SPANS * 2) this._write(this._dirtyFirst, this._dirtyEnd);
            else {
                // By first vertex, then each run of spans closer than MERGE_GAP written as one.
                const order: number[] = [];
                for (let i = 0; i < spans.length; i += 2) order.push(i);
                order.sort((a, b) => spans[a] - spans[b]);
                let from = -1, to = -1;
                for (const i of order) {
                    const first = spans[i], end = first + spans[i + 1];
                    if (from >= 0 && first <= to + MERGE_GAP) { if (end > to) to = end; continue; }
                    if (from >= 0) this._write(from, to);
                    from = first; to = end;
                }
                if (from >= 0) this._write(from, to);
            }
            this._clean();
        }
        return this._buffer;
    }

    /** Upload vertices [from, to). WebGPU writes in multiples of four bytes: a vertex is four. */
    private _write(from: number, to: number): void {
        const a = from * ELEMENT_STATE_STRIDE, b = to * ELEMENT_STATE_STRIDE;
        device.writeBuffer(this._buffer!, a, this.bytes.subarray(a, b));
        this.uploadedBytes += b - a;
    }

    private _clean(): void {
        this._dirtyFirst = this._dirtyEnd = 0;
        this._spans.length = 0;
    }

    public dispose(): void {
        this._buffer?.destroy();
        this._buffer = null;
    }
}
