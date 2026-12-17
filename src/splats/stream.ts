// A splat capture's nodes, read as a view asks for them (src/splats/container.ts for the tree, lod.ts for the choice).
// Each node read is handed to the renderer once, to upload, and its bytes let go of; only its centres stay on this
// side, for the depth sort and for picking. Nodes no view has drawn for a while are let go of when the capture
// holds more than the renderer has room for.

import { payloadSource, payloadSourcesVersion, type PayloadSource } from '../core/assets/payloadSources';
import { registerUrlPayloadKind } from '../core/assets/remotePayloads';
import { isOldSplatsHeader, isSplatsHeader, partLayout, splatTree, SPLATS_MAGIC, SPLAT_PAGE, type SplatsHeader, type SplatTree } from './container';
import { selectSplatNodes, type SplatLodOptions, type SplatLodView, type SplatSelection } from './lod';

/** The payload kind a splat capture's asset is resolved as. */
export const SPLATS_PAYLOAD = 'splats';
/** Nodes read at once. */
const READS_IN_FLIGHT = 4;

export type SplatStreamStatus = 'none' | 'loading' | 'ready' | 'missing' | 'error';

/** A node read and not yet uploaded. */
export interface SplatNodeUpload {
    node: number;
    count: number;
    bytes: Uint8Array;
}

const NONE = 0, LOADING = 1, RESIDENT = 2;

const EMPTY_TREE: SplatTree = { children: [], roots: [] };
const NO_SELECTION: SplatSelection = { draw: [], want: [], keep: [], splats: 0 };

export class SplatStream {
    public assetId = '';
    public status: SplatStreamStatus = 'none';
    public message: string | null = null;
    public header: SplatsHeader | null = null;
    public tree: SplatTree = EMPTY_TREE;
    /** Bumped whenever a node arrives or goes, or the asset changes. */
    public version = 0;
    /**
     * The most splats held at once (the renderer's room for them, which it gives a SPLAT_PAGE at a time: a node counts
     * as its splats rounded up to whole pages). Past it, nodes no view drew lately are let go of before another is
     * read, and a node that still does not fit is not read.
     */
    public capacity = Infinity;
    /** Nodes read and nodes let go of since the asset was set, for diagnosis (a view that holds still stops both). */
    public reads = 0;
    public evictions = 0;

    private _source: PayloadSource | null = null;
    private _generation = 0;
    private _sourcesVersion = -1;
    private _state = new Uint8Array(0);
    private _lastUsed = new Int32Array(0);
    private _centres: (Float32Array | null)[] = [];
    /** Whether a resident node was handed to the renderer. */
    private _uploaded = new Uint8Array(0);
    /** Room held or being read for (whole pages), and the splats in memory. */
    private _held = 0;
    private _heldSplats = 0;
    private _inFlight = 0;
    private _uploads: SplatNodeUpload[] = [];
    private _evicted: number[] = [];
    private _selection: SplatSelection = NO_SELECTION;

    public setAsset(id: string): void {
        if (id === this.assetId && this._sourcesVersion === payloadSourcesVersion()) return;
        // A node a Data Binding gave an address reads a Cleo-built splat file from there, streamed by range (or a raw
        // capture, built where a raw builder is set): the address ids of this kind are answered from now on.
        registerUrlPayloadKind(SPLATS_PAYLOAD, SPLATS_MAGIC);
        this.assetId = id;
        this._reset();
        if (!id) return;
        this.status = 'loading';
        const generation = this._generation;
        payloadSource(SPLATS_PAYLOAD, id).then(source => {
            if (generation !== this._generation) return;
            if (!source) { this._fail('missing', 'The splat asset was not found'); return; }
            if (isOldSplatsHeader(source.header)) {
                this._fail('error', 'This splat asset was made by an older Studio: import its file again');
                return;
            }
            if (!isSplatsHeader(source.header)) { this._fail('error', 'The splat asset is of a newer or unknown kind'); return; }
            this._source = source;
            this.header = source.header;
            this.tree = splatTree(source.header);
            const n = source.header.partCounts.length;
            this._state = new Uint8Array(n);
            this._lastUsed = new Int32Array(n).fill(-1);
            this._centres = new Array(n).fill(null);
            this._uploaded = new Uint8Array(n);
            this.status = 'ready';
            this.version++;
        }, error => {
            if (generation !== this._generation) return;
            this._fail('error', String((error as Error)?.message ?? error));
        });
    }

    /** Ask again when the host reset its sources. */
    public checkSources(): void {
        if (this.assetId && this._sourcesVersion !== payloadSourcesVersion()) this.setAsset(this.assetId);
    }

    /**
     * Choose what `view` draws this frame (`frame` counts frames, for letting go of what is not drawn), and start
     * reading what it still lacks. Returns the choice; {@link selection} keeps it.
     */
    public select(view: SplatLodView, options: SplatLodOptions, frame: number): SplatSelection {
        const header = this.header;
        if (!header) { this._selection = NO_SELECTION; return this._selection; }
        const selection = selectSplatNodes(header, this.tree, view, i => this._state[i] === RESIDENT,
                                           { ...options, room: this.capacity, cost: i => this._cost(i) });
        for (const i of selection.draw) this._lastUsed[i] = frame;
        for (const i of selection.keep) this._lastUsed[i] = frame;
        this._selection = selection;
        for (const i of selection.want) {
            if (this._inFlight >= READS_IN_FLIGHT) break;
            if (this._state[i] !== NONE) continue;
            if (!this._makeRoom(this._cost(i), frame)) break;
            this._read(i);
        }
        return selection;
    }

    /** The last {@link select}'s choice. */
    public get selection(): SplatSelection { return this._selection; }

    /** Whether node `i`'s splats are in memory. */
    public resident(i: number): boolean { return this._state[i] === RESIDENT; }

    /** Node `i`'s centres (x, y, z, opacity a splat), or null when it is not in memory. */
    public centresOf(i: number): Float32Array | null { return this._centres[i] ?? null; }

    /** Splats in memory now. */
    public get loadedSplats(): number { return this._heldSplats; }

    /** Reads in flight now. */
    public get pending(): number { return this._inFlight; }

    /** The nodes read since the last call, each handed over once. */
    public takeUploads(): SplatNodeUpload[] {
        const out = this._uploads;
        this._uploads = [];
        for (const u of out) this._uploaded[u.node] = 1;
        return out;
    }

    /**
     * Forget the nodes already handed to the renderer (it let go of its pool, or made a new one): the next
     * {@link select} reads what it needs again. Reads in flight and uploads not taken yet stay.
     */
    public forgetUploaded(): void {
        for (let i = 0; i < this._state.length; i++) {
            if (this._state[i] !== RESIDENT || !this._uploaded[i]) continue;
            this._state[i] = NONE;
            this._centres[i] = null;
            this._uploaded[i] = 0;
            this._held -= this._cost(i);
            this._heldSplats -= this.header!.partCounts[i];
        }
        this._evicted = [];
        this.version++;
    }

    /** The nodes let go of since the last call: their room on the GPU is free again. */
    public takeEvictions(): number[] {
        const out = this._evicted;
        this._evicted = [];
        return out;
    }

    /**
     * Forget every node read (the renderer lost its textures, or let go of them while another scene was on screen):
     * the next {@link select} reads what it needs again. The header stays, so the node keeps its bounds meanwhile.
     */
    public reload(): void {
        if (!this.header) return;
        this._generation++;
        this._state.fill(NONE);
        this._centres.fill(null);
        this._uploaded.fill(0);
        this._held = 0;
        this._heldSplats = 0;
        this._inFlight = 0;
        this._uploads = [];
        this._evicted = [];
        this._selection = NO_SELECTION;
        this.version++;
    }

    public dispose(): void {
        this.assetId = '';
        this._reset();
    }

    /** Let go of nodes no view drew this frame, longest unused first, until `count` more splats fit. */
    private _makeRoom(count: number, frame: number): boolean {
        if (this._held + count <= this.capacity) return true;
        const candidates: number[] = [];
        for (let i = 0; i < this._state.length; i++) {
            if (this._state[i] === RESIDENT && this._lastUsed[i] < frame) candidates.push(i);
        }
        candidates.sort((a, b) => this._lastUsed[a] - this._lastUsed[b]);
        for (const i of candidates) {
            if (this._held + count <= this.capacity) break;
            this._evict(i);
        }
        return this._held + count <= this.capacity;
    }

    /** The room node `i` takes: its splats in whole pages. */
    private _cost(i: number): number {
        return Math.ceil(this.header!.partCounts[i] / SPLAT_PAGE) * SPLAT_PAGE;
    }

    private _evict(i: number): void {
        this.evictions++;
        this._state[i] = NONE;
        this._centres[i] = null;
        this._uploaded[i] = 0;
        this._held -= this._cost(i);
        this._heldSplats -= this.header!.partCounts[i];
        // Not uploaded yet: nothing to free on the GPU, only the upload to drop.
        const queued = this._uploads.findIndex(u => u.node === i);
        if (queued >= 0) this._uploads.splice(queued, 1);
        else this._evicted.push(i);
        this.version++;
    }

    private _read(i: number): void {
        const source = this._source!, header = this.header!;
        const count = header.partCounts[i];
        const cost = this._cost(i);
        this._state[i] = LOADING;
        this._inFlight++;
        this._held += cost;
        const generation = this._generation;
        const settle = () => { this._inFlight--; };
        this.reads++;
        source.read(i).then(bytes => {
            if (generation !== this._generation) return;
            settle();
            const layout = partLayout(count, header.shDegree);
            if (bytes.byteLength !== layout.total) {
                this._state[i] = NONE;
                this._held -= cost;
                this._fail('error', `Node ${i} of the splats is damaged (${bytes.byteLength} bytes, expected ${layout.total})`);
                return;
            }
            // Copied out (the bytes may sit at any alignment in what the source returned).
            this._centres[i] = new Float32Array(bytes.slice(layout.centres.o, layout.centres.o + layout.centres.l).buffer);
            this._state[i] = RESIDENT;
            this._heldSplats += count;
            this._uploads.push({ node: i, count, bytes });
            this.version++;
        }, error => {
            if (generation !== this._generation) return;
            settle();
            this._state[i] = NONE;
            this._held -= cost;
            this._fail('error', String((error as Error)?.message ?? error));
        });
    }

    private _fail(status: SplatStreamStatus, message: string): void {
        this.status = status;
        this.message = message;
        this.version++;
    }

    private _reset(): void {
        this._generation++;
        this._sourcesVersion = payloadSourcesVersion();
        this._source = null;
        this.header = null;
        this.tree = EMPTY_TREE;
        this._state = new Uint8Array(0);
        this._lastUsed = new Int32Array(0);
        this._centres = [];
        this._uploaded = new Uint8Array(0);
        this._held = 0;
        this._heldSplats = 0;
        this._inFlight = 0;
        this._uploads = [];
        this._evicted = [];
        this._selection = NO_SELECTION;
        this.status = 'none';
        this.message = null;
        this.version++;
    }
}
