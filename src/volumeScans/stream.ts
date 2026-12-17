// A Volume Scan's payload, read for the renderer (src/volumeScans/container.ts for the parts). The header and the
// small parts (the bricks and the pick grid) are read at once and kept: picking and sampling read the pick grid on
// this side. The slabs of values and labels are read in order while the renderer asks for them and handed to it
// once each, to upload; their bytes are let go of then. The renderer that lets go of its textures says so, and the
// slabs are read again when it next asks.

import { payloadSource, payloadSourcesVersion, type PayloadSource } from '../core/assets/payloadSources';
import { halfToFloat } from '../core/math';
import { registerUrlPayloadKind } from '../core/assets/remotePayloads';
import { isOldVolumeHeader, isVolumeHeader, slabSlices, volumeParts, voxelBytes, VOLUME_MAGIC, VOLUME_SLAB, type VolumeHeader, type VolumeParts } from './container';

/** The payload kind a Volume Scan's asset is resolved as. */
export const VOLUME_PAYLOAD = 'volumeScan';
/** Parts read at once. */
const READS_IN_FLIGHT = 4;

export type VolumeStreamStatus = 'none' | 'loading' | 'ready' | 'missing' | 'error';

/** A part read and not yet uploaded. */
export interface VolumeUpload {
    kind: 'bricks' | 'values' | 'labels';
    /** The slab (0 for the bricks). */
    slab: number;
    /** The first slice (z) it holds, and how many. */
    z: number;
    slices: number;
    bytes: Uint8Array;
}

/** The coarse copy of the scan picking and sampling read on the CPU. */
export interface VolumePickGrid {
    dims: [number, number, number];
    /** Stored values, 0..1, x fastest. */
    values: Float32Array;
    /** Labels (null when the scan has none). */
    labels: Uint8Array | null;
}

const NONE = 0, LOADING = 1, READ = 2;

export class VolumeStream {
    public assetId = '';
    public status: VolumeStreamStatus = 'none';
    public message: string | null = null;
    public header: VolumeHeader | null = null;
    public parts: VolumeParts | null = null;
    /** The pick grid, once read. */
    public pick: VolumePickGrid | null = null;
    /** Bumped whenever a part arrives or the asset changes. */
    public version = 0;
    /** Parts read since the asset was set, for diagnosis. */
    public reads = 0;
    /**
     * Read whole before it showed (the next scan of a sequence, a bound scan revealed when ready): the renderer
     * writes all of it into its textures in one frame, so it replaces the scan before it at once.
     */
    public uploadAll = false;

    private _source: PayloadSource | null = null;
    private _generation = 0;
    private _sourcesVersion = -1;
    /** Each slab part's state (values then labels), and the bricks'. */
    private _slabs = new Uint8Array(0);
    private _bricks = NONE;
    private _inFlight = 0;
    private _uploads: VolumeUpload[] = [];
    private _uploaded = 0;

    public setAsset(id: string): void {
        if (id === this.assetId && this._sourcesVersion === payloadSourcesVersion()) return;
        // A scan bound from an address reads a Cleo-built volume file there by range.
        registerUrlPayloadKind(VOLUME_PAYLOAD, VOLUME_MAGIC);
        this.assetId = id;
        this._reset();
        if (!id) return;
        this.status = 'loading';
        const generation = this._generation;
        payloadSource(VOLUME_PAYLOAD, id).then(source => {
            if (generation !== this._generation) return;
            if (!source) { this._fail('missing', 'The volume scan asset was not found'); return; }
            if (isOldVolumeHeader(source.header)) {
                this._fail('error', 'This volume scan was made by an older Studio: import its file again');
                return;
            }
            if (!isVolumeHeader(source.header)) { this._fail('error', 'The volume scan asset is of a newer or unknown kind'); return; }
            this._source = source;
            this.header = source.header;
            this.parts = volumeParts(source.header);
            this._slabs = new Uint8Array(this.parts.slabCount * (source.header.hasLabels ? 2 : 1));
            this.version++;
            this._readPick(source, generation);
        }, error => {
            if (generation !== this._generation) return;
            this._fail('error', String((error as Error)?.message ?? error));
        });
    }

    /** Ask again when the host reset its sources. */
    public checkSources(): void {
        if (this.assetId && this._sourcesVersion !== payloadSourcesVersion()) this.setAsset(this.assetId);
    }

    /** Start reading what is not read yet, a few parts at a time (the renderer calls this while it can upload). */
    public pump(): void {
        const source = this._source, parts = this.parts;
        if (!source || !parts || this.status !== 'ready') return;
        if (this._bricks === NONE && this._inFlight < READS_IN_FLIGHT) this._readBricks(source);
        for (let i = 0; i < this._slabs.length && this._inFlight < READS_IN_FLIGHT; i++) {
            if (this._slabs[i] === NONE) this._readSlab(source, i);
        }
    }

    /** Whether every part has been read and handed over. */
    public get complete(): boolean {
        return this.parts !== null && this._uploaded === this._slabs.length + 1 && this._uploads.length === 0;
    }

    /** Whether every part has been read (and waits to be handed over, or was). */
    public get allRead(): boolean {
        return this.parts !== null && this.status === 'ready' && this._bricks === READ && this._slabs.every(s => s === READ);
    }

    /** Whether any part was handed to the renderer since the parts were last read. */
    public get handedOver(): boolean { return this._uploaded > 0; }

    /** How much of the scan is read, 0..1 (its header and pick grid count as the first share). */
    public get readProgress(): number {
        if (!this.parts) return 0;
        let read = this._bricks === READ ? 1 : 0;
        for (const s of this._slabs) if (s === READ) read++;
        return (this.status === 'ready' ? 0.1 : 0) + 0.9 * read / (this._slabs.length + 1);
    }

    /** How much of the scan has reached the renderer, 0..1. */
    public get progress(): number {
        const total = this._slabs.length + 1;
        return this.parts ? this._uploaded / total : 0;
    }

    /** Reads in flight now. */
    public get pending(): number { return this._inFlight; }

    /** Up to `max` parts read since the last call, each handed over once. */
    public takeUploads(max = Infinity): VolumeUpload[] {
        const out = this._uploads.splice(0, Math.max(0, max));
        this._uploaded += out.length;
        return out;
    }

    /**
     * Forget the parts already handed to the renderer (it let go of its textures, or made new ones): the next
     * {@link pump} reads them again. The header and the pick grid stay.
     */
    public forgetUploaded(): void {
        this._generation++;
        if (this.header) {
            this._slabs.fill(NONE);
            this._bricks = NONE;
        }
        this._inFlight = 0;
        this._uploads = [];
        this._uploaded = 0;
        // Reads still in flight belong to the old generation: the pick grid's is read again too if it was among them.
        if (this._source && !this.pick && (this.status === 'loading' || this.status === 'ready')) this._readPick(this._source, this._generation);
        this.version++;
    }

    /** {@link forgetUploaded}, by its other name: the renderer lost its textures. */
    public reload(): void { this.forgetUploaded(); }

    public dispose(): void {
        this.assetId = '';
        this._reset();
    }

    private _readPick(source: PayloadSource, generation: number): void {
        const header = this.header!, parts = this.parts!;
        const reads = [source.read(parts.pickValues), parts.pickLabels >= 0 ? source.read(parts.pickLabels) : Promise.resolve(null)];
        this.reads += reads.length;
        Promise.all(reads).then(([values, labels]) => {
            if (generation !== this._generation) return;
            const [px, py, pz] = header.pickDims;
            const count = px * py * pz;
            if (!values || values.byteLength !== count * voxelBytes(header.precision) || (labels && labels.byteLength !== count)) {
                this._fail('error', 'The volume scan\'s pick grid is damaged');
                return;
            }
            this.pick = { dims: [px, py, pz], values: decodeValues(values, header.precision, count), labels: labels ? labels.slice() : null };
            this.status = 'ready';
            this.version++;
        }, error => {
            if (generation !== this._generation) return;
            this._fail('error', String((error as Error)?.message ?? error));
        });
    }

    private _readBricks(source: PayloadSource): void {
        const header = this.header!;
        const generation = this._generation;
        this._bricks = LOADING;
        this._inFlight++;
        this.reads++;
        source.read(this.parts!.bricks).then(bytes => {
            if (generation !== this._generation) return;
            this._inFlight--;
            const [bx, by, bz] = header.bricks;
            if (bytes.byteLength !== bx * by * bz * 4) { this._bricks = NONE; this._fail('error', 'The volume scan\'s bricks are damaged'); return; }
            this._bricks = READ;
            this._uploads.push({ kind: 'bricks', slab: 0, z: 0, slices: bz, bytes: bytes.slice() });
            this.version++;
        }, error => {
            if (generation !== this._generation) return;
            this._inFlight--;
            this._bricks = NONE;
            this._fail('error', String((error as Error)?.message ?? error));
        });
    }

    /** Slab part `i`: the values' slabs first, then the labels'. */
    private _readSlab(source: PayloadSource, i: number): void {
        const header = this.header!, parts = this.parts!;
        const labels = i >= parts.slabCount;
        const slab = labels ? i - parts.slabCount : i;
        const part = (labels ? parts.labelSlabs : parts.valueSlabs) + slab;
        const slices = slabSlices(header.dims[2], slab);
        const expected = header.dims[0] * header.dims[1] * slices * (labels ? 1 : voxelBytes(header.precision));
        const generation = this._generation;
        this._slabs[i] = LOADING;
        this._inFlight++;
        this.reads++;
        source.read(part).then(bytes => {
            if (generation !== this._generation) return;
            this._inFlight--;
            if (bytes.byteLength !== expected) {
                this._slabs[i] = NONE;
                this._fail('error', `Slab ${slab} of the volume scan is damaged (${bytes.byteLength} bytes, expected ${expected})`);
                return;
            }
            this._slabs[i] = READ;
            // Copied out: the bytes may sit at any alignment in what the source returned.
            this._uploads.push({ kind: labels ? 'labels' : 'values', slab, z: slab * VOLUME_SLAB, slices, bytes: bytes.slice() });
            this.version++;
        }, error => {
            if (generation !== this._generation) return;
            this._inFlight--;
            this._slabs[i] = NONE;
            this._fail('error', String((error as Error)?.message ?? error));
        });
    }

    private _fail(status: VolumeStreamStatus, message: string): void {
        this.status = status;
        this.message = message;
        this.version++;
    }

    private _reset(): void {
        this._generation++;
        this._sourcesVersion = payloadSourcesVersion();
        this._source = null;
        this.header = null;
        this.parts = null;
        this.pick = null;
        this._slabs = new Uint8Array(0);
        this._bricks = NONE;
        this._inFlight = 0;
        this._uploads = [];
        this._uploaded = 0;
        this.uploadAll = false;
        this.status = 'none';
        this.message = null;
        this.version++;
    }
}

/** Stored values (halves at precision 16, bytes at 8) as 0..1 floats. */
export function decodeValues(bytes: Uint8Array, precision: 16 | 8, count: number): Float32Array {
    const out = new Float32Array(count);
    if (precision === 8) {
        for (let i = 0; i < count; i++) out[i] = bytes[i] / 255;
        return out;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < count; i++) out[i] = halfToFloat(view.getUint16(i * 2, true));
    return out;
}
