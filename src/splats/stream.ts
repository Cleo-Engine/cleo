// A splat capture's parts, read one after another as soon as the node shows the asset (src/splats/container.ts for
// the layout). Each part is handed to the renderer once, to upload, and let go of; only the centres stay on this
// side, for the depth sort and for picking.

import { payloadSource, payloadSourcesVersion, type PayloadSource } from '../core/assets/payloadSources';
import { isSplatsHeader, partLayout, SPLATS_PER_PART, type SplatsHeader } from './container';

/** The payload kind a splat capture's asset is resolved as. */
export const SPLATS_PAYLOAD = 'splats';
/** Parts read at once. */
const READS_IN_FLIGHT = 3;

export type SplatStreamStatus = 'none' | 'loading' | 'ready' | 'missing' | 'error';

/** A part read and not yet uploaded. */
export interface SplatPartUpload {
    part: number;
    /** Its first splat. */
    first: number;
    count: number;
    bytes: Uint8Array;
}

export class SplatStream {
    public assetId = '';
    public status: SplatStreamStatus = 'none';
    public message: string | null = null;
    public header: SplatsHeader | null = null;
    /** x, y, z, opacity per splat (zero until its part arrives). */
    public centres: Float32Array = new Float32Array(0);
    /** Bumped whenever a part arrives or the asset changes. */
    public version = 0;
    /** Splats whose parts have arrived. */
    public loadedSplats = 0;

    private _source: PayloadSource | null = null;
    private _generation = 0;
    private _sourcesVersion = -1;
    private _nextPart = 0;
    private _inFlight = 0;
    private _uploads: SplatPartUpload[] = [];
    private _partsLoaded = 0;
    private _handedOver = false;

    public setAsset(id: string): void {
        if (id === this.assetId && this._sourcesVersion === payloadSourcesVersion()) return;
        this.assetId = id;
        this._reset();
        if (!id) return;
        this.status = 'loading';
        const generation = this._generation;
        payloadSource(SPLATS_PAYLOAD, id).then(source => {
            if (generation !== this._generation) return;
            if (!source) { this.status = 'missing'; this.message = 'The splat asset was not found'; this.version++; return; }
            if (!isSplatsHeader(source.header)) { this.status = 'error'; this.message = 'The splat asset is of a newer or unknown kind'; this.version++; return; }
            this._source = source;
            this.header = source.header;
            this.centres = new Float32Array(source.header.count * 4);
            this.version++;
            this._pump();
        }, error => {
            if (generation !== this._generation) return;
            this.status = 'error';
            this.message = String((error as Error)?.message ?? error);
            this.version++;
        });
    }

    /** Ask again when the host reset its sources. */
    public checkSources(): void {
        if (this.assetId && this._sourcesVersion !== payloadSourcesVersion()) this.setAsset(this.assetId);
    }

    /** The parts read since the last call, each handed over once. */
    public takeUploads(): SplatPartUpload[] {
        const out = this._uploads;
        this._uploads = [];
        if (out.length > 0) this._handedOver = true;
        return out;
    }

    /**
     * Read every part once more when some were already handed over: the renderer holds new, empty textures (it let
     * the old ones go while another scene was on screen). The header and the centres stay, so the node keeps its
     * bounds and can still be picked meanwhile.
     */
    public rereadIfHandedOver(): void {
        if (!this._handedOver || !this._source) return;
        this._generation++;
        this._nextPart = 0;
        this._inFlight = 0;
        this._uploads = [];
        this._partsLoaded = 0;
        this._handedOver = false;
        this.loadedSplats = 0;
        this.status = 'loading';
        this._pump();
    }

    public dispose(): void {
        this.assetId = '';
        this._reset();
    }

    private _pump(): void {
        const source = this._source, header = this.header;
        if (!source || !header) return;
        const parts = header.partCounts.length;
        while (this._inFlight < READS_IN_FLIGHT && this._nextPart < parts) {
            const part = this._nextPart++;
            this._inFlight++;
            const generation = this._generation;
            source.read(part).then(bytes => {
                if (generation !== this._generation) return;
                this._inFlight--;
                this._accept(part, bytes);
                this._pump();
            }, error => {
                if (generation !== this._generation) return;
                this._inFlight--;
                this.status = 'error';
                this.message = String((error as Error)?.message ?? error);
                this.version++;
            });
        }
    }

    private _accept(part: number, bytes: Uint8Array): void {
        const header = this.header!;
        const count = header.partCounts[part];
        const layout = partLayout(count, header.shDegree);
        if (bytes.byteLength !== layout.total) {
            this.status = 'error';
            this.message = `Part ${part} of the splats is damaged (${bytes.byteLength} bytes, expected ${layout.total})`;
            this.version++;
            return;
        }
        const first = part * SPLATS_PER_PART;
        // Copied out (the bytes may sit at any alignment in what the source returned).
        const centres = new Float32Array(bytes.slice(layout.centres.o, layout.centres.o + layout.centres.l).buffer);
        this.centres.set(centres, first * 4);
        this._uploads.push({ part, first, count, bytes });
        this.loadedSplats += count;
        this._partsLoaded++;
        if (this._partsLoaded === header.partCounts.length) this.status = 'ready';
        this.version++;
    }

    private _reset(): void {
        this._generation++;
        this._sourcesVersion = payloadSourcesVersion();
        this._source = null;
        this.header = null;
        this.centres = new Float32Array(0);
        this._nextPart = 0;
        this._inFlight = 0;
        this._uploads = [];
        this._partsLoaded = 0;
        this._handedOver = false;
        this.loadedSplats = 0;
        this.status = 'none';
        this.message = null;
        this.version++;
    }
}
