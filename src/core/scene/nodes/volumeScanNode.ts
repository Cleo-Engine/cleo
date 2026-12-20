import { cropKey, croppedBounds } from "./cropBounds";
import { v4 as uuidv4 } from 'uuid';
import { mat4, vec3 } from 'gl-matrix';
import { Node } from "./node";
import { parseGradient, type Gradient } from "../../math";
import { localBounds, realValueOf, normalizedOf, type VolumeHeader, type VolumeLabel } from "../../../volumeScans/container";
import { VolumeStream } from "../../../volumeScans/stream";
import {
    transferTable, windowInStored, VOLUME_COLOURS, VOLUME_MODES, TABLE_SIZE,
    type LabelLook, type TransferTable, type VolumeColours, type VolumeLook, type VolumeMode,
} from "../../../volumeScans/look";
import { labelAt, pickVolume, sampleGrid, type VolumeRay } from "../../../volumeScans/pick";
import { urlContentKey } from "../../assets/remotePayloads";
import { Logger } from "../../logger";
import {
    BoundAssetCancelled, isAssetAddress,
    type BoundAssetAccess, type BoundAssetRequest, type BoundAssetState, type BoundAssetTarget, type BoundVolumeOptions,
} from "../boundAsset";

/** What a Volume Scan holds at a point. */
export interface VolumeSample {
    /** The scan's value there, in its unit. */
    value: number;
    unit: string;
    /** The label there (0: none), and its name. */
    label: number;
    labelName: string;
}

/** A label as a node shows it: the scan's, with the node's own look over it. */
export interface VolumeLabelView extends VolumeLabel {
    shown: boolean;
}

/** The transfer function a new node starts with: soft tissue clear, denser tissue reddish, bone white. */
export function defaultTransfer(): Gradient {
    return {
        color: [{ t: 0, c: [0.35, 0.08, 0.05] }, { t: 0.5, c: [0.7, 0.3, 0.22] }, { t: 0.8, c: [0.9, 0.75, 0.6] }, { t: 1, c: [1, 0.97, 0.92] }],
        alpha: [{ t: 0, a: 0 }, { t: 0.35, a: 0 }, { t: 0.6, a: 0.03 }, { t: 0.85, a: 0.2 }, { t: 1, a: 0.6 }],
    };
}

type Triple = [number, number, number];

/**
 * Volume Scan: a 3D scan (a CT or an MRI, an industrial scan, any grid of values) shown where it sits in the scene,
 * life size. Its values come from a volume scan asset (src/volumeScans), with the scan's labels (organs, parts) when it
 * has them.
 *
 * Three ways to draw it: Tissue, see-through by a transfer function over the window (how much of each value shows,
 * in which colour); Brightest, the brightest value along each view ray in grey; Surface, the first place the values
 * reach a level, lit like a solid. Three slice planes (sagittal, axial, coronal) show the values in grey where they
 * cut, and a clip box cuts the scan away. Colours are Exact by default: drawn after tone mapping, so a window's greys
 * are exactly what it says; Scene draws them in the scene's light.
 */
export class VolumeScanNode extends Node implements BoundAssetTarget {
    /** The volume scan asset shown (when it does not animate). */
    public volumeId: string = '';
    /**
     * Animate through {@link volumeSequence} instead of showing {@link volumeId}: each scan is shown for
     * `1 / scansPerSecond` seconds of scene time (paused with the scene, faster or slower with its time scale). The
     * scan showing stays until the next is read whole, then the next replaces it in one frame; only the next is read
     * ahead. No blending between scans.
     */
    public animate: boolean = false;
    /** The scans animated through, in order (volume scan asset ids). */
    public volumeSequence: string[] = [];
    /** How many scans a second the sequence shows. */
    public scansPerSecond: number = 4;
    /** Start the sequence again after its last scan (off: stay on the last). */
    public sequenceLoop: boolean = true;
    public mode: VolumeMode = 'tissue';
    public colours: VolumeColours = 'exact';
    /** Draw the scan itself (off: only its slice planes). */
    public volumeShown: boolean = true;
    /** Use the scan's own window (the one its file suggested, or one fitted to its values). */
    public windowFromAsset: boolean = true;
    /** The window, in the scan's unit: values centre - width/2 .. centre + width/2 span black to white. */
    public windowCentre: number = 40;
    public windowWidth: number = 400;
    /** Colour and opacity (per millimetre) over the window, for Tissue. */
    public transfer: Gradient = defaultTransfer();
    /** A multiplier on how much each millimetre hides. */
    public density: number = 1;
    /** A multiplier on the colours. */
    public brightness: number = 1;
    /** Light the scan by the shape of its values (Tissue and Surface). */
    public shading: boolean = true;
    /** Samples along each ray: more is finer and costs more. */
    public quality: number = 1;
    /** Use the scan's own surface level. */
    public isoFromAsset: boolean = true;
    /** The value the surface is drawn at (Surface), in the scan's unit. */
    public isoValue: number = 300;
    /** The surface's colour where no label colours it (linear RGB). */
    public isoColour: Triple = [0.85, 0.78, 0.66];
    /** Show the scan's labels: hidden ones cut away, shown ones in their colours. */
    public labelsShown: boolean = true;
    /** How strongly labelled voxels take their label's colour (1: solid colour regions). */
    public labelOpacity: number = 0.5;
    /** Show the voxels no label marks. */
    public unlabelledShown: boolean = true;
    /** Each label's look, by its value: shown or not, and a colour of the node's own (linear RGB). */
    public labelLooks: Record<string, { shown?: boolean; colour?: Triple }> = {};
    /** The slice planes, and where each cuts (0..1 across the scan). */
    public sagittalShown: boolean = false;
    public axialShown: boolean = false;
    public coronalShown: boolean = false;
    public sagittal: number = 0.5;
    public axial: number = 0.5;
    public coronal: number = 0.5;
    public sliceOpacity: number = 1;
    /** Draw only what lies in this box (local metres). */
    public cropEnabled: boolean = false;
    public cropMin: Triple = [-10, -10, -10];
    public cropMax: Triple = [10, 10, 10];

    /** @experimental */
    public readonly boundAssetKind = 'volumeScan' as const;

    /** The scan shown, and the one read ahead of it (the next of a sequence, or a bound scan shown when read). */
    private _stream = new VolumeStream();
    private _next = new VolumeStream();
    /** Where a sequence is: the scan shown (an index into it), and the scene time it has shown for. */
    private _index = 0;
    private _elapsed = 0;
    /** Scans of a sequence that could not be read, left out of it. */
    private _skipped = new Set<string>();
    /** What a Data Binding put in it instead of its own scans (runtime only, never saved), and what showed before. */
    private _bound: BoundVolume | null = null;
    private _boundShown: BoundVolume | null = null;
    private _boundState: BoundAssetState | null = null;
    private _waiting: { bound: BoundVolume; done(error: Error | null): void } | null = null;

    private _boxMatrix = mat4.create();
    private _boxInverse = mat4.create();
    private _localInverse = mat4.create();
    private _matrixKey = '';
    private _box = { min: vec3.create(), max: vec3.create() };
    private _boxKey = '';
    private _sphere = { center: vec3.create(), radius: 0 };
    private _look: VolumeLook | null = null;
    private _lookKey = '';
    private _transfer: TransferTable | null = null;
    private _transferKey = '';

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'volumeScan', id);
    }

    /** The asset's payload, read as the renderer needs it: the scan shown. */
    public get stream(): VolumeStream { return this._stream; }

    /** The stream reading ahead (the next scan of a sequence, or a bound scan not shown yet). */
    public get readAhead(): VolumeStream { return this._next; }

    /** The scans it shows in turn (one when it does not animate), as stream ids. */
    public get scanIds(): readonly string[] {
        const own = this._bound ? this._bound.ids : this.animate && this.volumeSequence.length > 0 ? this.volumeSequence : this.volumeId ? [this.volumeId] : [];
        return this._skipped.size === 0 ? own : own.filter(id => !this._skipped.has(id));
    }

    /** Which of {@link scanIds} it shows now. */
    public get scanIndex(): number {
        const n = this.scanIds.length;
        return n > 0 ? this._index % n : 0;
    }

    /** Whether a sequence plays: more than one scan to show, and not stopped on the last. */
    public get sequencePlaying(): boolean {
        const n = this.scanIds.length;
        return n > 1 && (this._loops() || this._index < n - 1);
    }

    /**
     * Follow the asset: read the scan it shows now, again when the host reset its sources, and the one after it
     * ahead while a sequence plays. A scan that is to replace one already showing is read whole first, unless a
     * binding asked for it to show progressively.
     */
    public syncAsset(): void {
        const ids = this.scanIds;
        const want = ids.length > 0 ? ids[this._index % ids.length] : '';
        const shown = this._stream;
        if (shown.assetId === want) {
            shown.checkSources();
        } else if (!want || !shown.assetId || (this._bound?.progressive && this._bound.ids[0] === want)) {
            shown.setAsset(want);
        } else {
            this._readAhead(want);
            if (this._next.allRead) this._swap();
            else if (this._failedAhead(want)) this._skip(want, this._next.message);
        }
        if (this._stream.assetId === want && want) {
            const after = this.sequencePlaying ? ids[(this._index + 1) % ids.length] : '';
            if (after && after !== want) this._readAhead(after);
            else if (this._next.assetId) this._next.setAsset('');
        }
        this._settleBound();
    }

    /** Advance a playing sequence by `delta` seconds of scene time. */
    public override update(delta: number, time: number): void {
        super.update(delta, time);
        if (!this.sequencePlaying) { this._elapsed = 0; return; }
        const ids = this.scanIds;
        const period = 1 / Math.max(1e-3, this._rate());
        this._elapsed += Math.max(0, delta);
        if (this._elapsed < period) return;
        const nextIndex = (this._index + 1) % ids.length;
        const next = ids[nextIndex];
        if (this._next.assetId === next && this._next.allRead) {
            this._swap();
            this._index = nextIndex;
            // At most one scan a frame, and no catching up after a wait: the next starts its full time from here.
            this._elapsed = Math.min(this._elapsed - period, period);
        } else {
            if (this._failedAhead(next)) this._skip(next, this._next.message);
            // Held: the next shows as soon as it is read.
            this._elapsed = period;
        }
    }

    /** Let go of both streams (the scene is closing). */
    public releaseStreams(): void {
        this._stream.dispose();
        this._next.dispose();
    }

    // ---- Bound scans ------------------------------------------------------------------------------------------------

    /** @experimental Where its bound scan is (null: none asked for). */
    public get boundAssetState(): BoundAssetState | null { return this._boundState; }

    /** @experimental Show the scan (or sequence) a Data Binding asks for instead of its own (options: BoundVolumeOptions). */
    public applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal, access: BoundAssetAccess = { auth: 'none' }): Promise<void> {
        const asset = typeof request?.asset === 'string' ? request.asset.trim() : '';
        const options = (request?.options ?? {}) as BoundVolumeOptions;
        if (signal.aborted) return Promise.reject(new BoundAssetCancelled(asset));
        if (!asset) return Promise.reject(new Error('A request names no asset'));
        const key = (a: string) => isAssetAddress(a) ? urlContentKey(a, access.auth) : a;
        const sequence = Array.isArray(options.sequence) ? options.sequence.filter(a => typeof a === 'string' && a.trim()).map(a => a.trim()) : [];
        const ids = [asset, ...sequence.filter((a, i) => i > 0 || a !== asset)].map(key);
        const bound: BoundVolume = {
            asset, ids, progressive: options.reveal === 'progressive',
            rate: typeof options.scansPerSecond === 'number' && options.scansPerSecond > 0 ? options.scansPerSecond : null,
            loop: typeof options.loop === 'boolean' ? options.loop : null,
        };
        this._waiting?.done(new BoundAssetCancelled(this._waiting.bound.asset));
        this._useBound(bound);
        this._boundState = { phase: 'loading', asset, progress: 0, message: null };
        return new Promise<void>((resolve, reject) => {
            const onAbort = () => waiting.done(new BoundAssetCancelled(asset));
            const waiting = {
                bound,
                done: (error: Error | null) => {
                    if (this._waiting !== waiting) return;
                    this._waiting = null;
                    signal.removeEventListener('abort', onAbort);
                    if (error) {
                        // Back to what showed before: a request that did not work keeps nothing.
                        if (this._bound === bound) this._useBound(this._boundShown);
                        if (!(error instanceof BoundAssetCancelled)) this._boundState = { phase: 'failed', asset, progress: 0, message: error.message };
                        else if (!this._bound) this._boundState = null;
                        reject(error);
                    } else {
                        this._boundShown = bound;
                        this._boundState = { phase: 'ready', asset, progress: 1, message: null };
                        resolve();
                    }
                },
            };
            this._waiting = waiting;
            signal.addEventListener('abort', onAbort, { once: true });
            this._settleBound();
        });
    }

    /** @experimental Show its own scans again. */
    public clearBoundAsset(): void {
        const waiting = this._waiting;
        this._boundShown = null;
        this._useBound(null);
        this._boundState = null;
        waiting?.done(new BoundAssetCancelled(waiting.bound.asset));
    }

    private _useBound(bound: BoundVolume | null): void {
        if (bound === this._bound) return;
        this._bound = bound;
        this._index = 0;
        this._elapsed = 0;
        this._skipped.clear();
    }

    /** A waiting request's scan is showing (resolve), or could not be read (fail); else its progress. */
    private _settleBound(): void {
        const waiting = this._waiting;
        if (!waiting || this._bound !== waiting.bound) return;
        const first = waiting.bound.ids[0];
        const shown = this._stream;
        if (shown.assetId === first && shown.status === 'ready' && (waiting.bound.progressive || shown.allRead || shown.handedOver)) {
            waiting.done(null);
            return;
        }
        const reading = shown.assetId === first ? shown : this._next.assetId === first ? this._next : null;
        if (reading && (reading.status === 'error' || reading.status === 'missing')) {
            waiting.done(new Error(reading.message ?? 'The volume scan could not be read'));
            return;
        }
        if (reading && this._boundState) this._boundState = { ...this._boundState, progress: reading.readProgress };
    }

    private _rate(): number { return this._bound?.rate ?? this.scansPerSecond; }
    private _loops(): boolean { return this._bound?.loop ?? this.sequenceLoop; }

    private _readAhead(id: string): void {
        if (this._next.assetId !== id) this._next.setAsset(id);
        else this._next.checkSources();
        this._next.pump();
    }

    private _failedAhead(id: string): boolean {
        return this._next.assetId === id && (this._next.status === 'error' || this._next.status === 'missing');
    }

    /** The scan read ahead replaces the one shown, whose stream then reads ahead. */
    private _swap(): void {
        const shown = this._next;
        this._next = this._stream;
        this._stream = shown;
        shown.uploadAll = true;
        this._next.setAsset('');
    }

    /** A scan of a sequence that cannot be read is left out of it (one alone stays, failed, for the node to show why). */
    private _skip(id: string, message: string | null): void {
        const ids = this.scanIds;
        if (ids.length <= 1 || this._waiting?.bound.ids[0] === id) return;
        Logger.warn(`Volume Scan '${this.name}': scan ${id} of its sequence could not be read and is left out: ${message ?? 'unknown error'}`, 'VolumeScans');
        const at = ids.indexOf(id);
        this._skipped.add(id);
        if (at >= 0 && at < this._index) this._index--;
        this._next.setAsset('');
    }

    /** The scan's header, once read. */
    public get header(): VolumeHeader | null { return this.stream.header; }

    /** The window in force: the node's, or the scan's own. */
    public resolvedWindow(): { centre: number; width: number } {
        const header = this.stream.header;
        if (this.windowFromAsset && header) return { centre: header.defaultWindow.centre, width: header.defaultWindow.width };
        return { centre: this.windowCentre, width: Math.max(1e-6, this.windowWidth) };
    }

    /** The surface level in force: the node's, or the scan's own. */
    public resolvedIso(): number {
        const header = this.stream.header;
        return this.isoFromAsset && header ? header.defaultIso : this.isoValue;
    }

    /** The scan's labels, each with the node's look over it. */
    public labelViews(): VolumeLabelView[] {
        return (this.stream.header?.labels ?? []).map(l => {
            const own = this.labelLooks[String(l.value)];
            return { value: l.value, name: l.name, colour: own?.colour ?? l.colour, shown: own?.shown ?? true };
        });
    }

    /** A label's name ('' for none or an unknown one). */
    public labelName(value: number): string {
        if (value <= 0) return '';
        return this.stream.header?.labels.find(l => l.value === value)?.name ?? `Label ${value}`;
    }

    /** The transfer function's tables (baked again when it changes). */
    public transferTable(): TransferTable {
        const key = JSON.stringify(this.transfer);
        if (!this._transfer || key !== this._transferKey) {
            this._transfer = transferTable(this.transfer);
            this._transferKey = key;
        }
        return this._transfer;
    }

    /** How the node shows its scan this frame (null before the header is read). */
    public look(): VolumeLook | null {
        const header = this.stream.header;
        if (!header) return null;
        const window = this.resolvedWindow();
        const transfer = this.transferTable();
        const key = [this.stream.assetId, this.mode, this.volumeShown, window.centre, window.width, this.resolvedIso(), this.density,
            this.labelsShown, this.labelOpacity, this.unlabelledShown, JSON.stringify(this.labelLooks), this.cropEnabled,
            this.cropMin.join(), this.cropMax.join(), this.sagittalShown, this.axialShown, this.coronalShown, this.sagittal,
            this.axial, this.coronal, this.sliceOpacity, this._transferKey].join('|');
        if (this._look && key === this._lookKey) return this._look;
        const { lowN, widthN } = windowInStored(header, window.centre, window.width);
        const labels: LabelLook[] = new Array(TABLE_SIZE);
        labels[0] = { shown: this.unlabelledShown, colour: [1, 1, 1] };
        for (const l of this.labelViews()) if (l.value > 0 && l.value < TABLE_SIZE) labels[l.value] = { shown: l.shown, colour: l.colour };
        for (let v = 1; v < TABLE_SIZE; v++) labels[v] ??= { shown: true, colour: [1, 1, 1] };
        const bounds = localBounds(header.boxToLocal);
        const across = (a: number, s: number) => bounds.min[a] + Math.min(1, Math.max(0, s)) * (bounds.max[a] - bounds.min[a]);
        this._look = {
            mode: this.mode, volumeShown: this.volumeShown, lowN, widthN, isoN: normalizedOf(header, this.resolvedIso()),
            density: Math.max(0, this.density), transfer,
            labelsShown: this.labelsShown && header.hasLabels, labelOpacity: Math.min(1, Math.max(0, this.labelOpacity)),
            unlabelledShown: this.unlabelledShown, labels,
            crop: { enabled: this.cropEnabled, min: [...this.cropMin], max: [...this.cropMax] },
            slicesOn: [this.sagittalShown, this.axialShown, this.coronalShown],
            sliceAt: [across(0, this.sagittal), across(1, this.axial), across(2, this.coronal)],
            sliceOpacity: Math.min(1, Math.max(0, this.sliceOpacity)),
        };
        this._lookKey = key;
        return this._look;
    }

    // ---- Frames --------------------------------------------------------------------------------------------------

    private _updateMatrices(): void {
        const header = this.stream.header;
        const key = `${this.transformVersion}|${this.stream.assetId}|${header ? 1 : 0}`;
        if (key === this._matrixKey) return;
        this._matrixKey = key;
        mat4.invert(this._localInverse, this.worldTransform);
        if (header) mat4.multiply(this._boxMatrix, this.worldTransform, header.boxToLocal as unknown as mat4);
        else mat4.copy(this._boxMatrix, this.worldTransform);
        mat4.invert(this._boxInverse, this._boxMatrix);
    }

    /** The unit box (-0.5..0.5, texture coordinates less 0.5) to world. */
    public boxMatrix(): mat4 { this._updateMatrices(); return this._boxMatrix; }
    /** World to the unit box. */
    public boxInverse(): mat4 { this._updateMatrices(); return this._boxInverse; }
    /** World to the node's local frame. */
    public localFrame(): mat4 { this._updateMatrices(); return this._localInverse; }

    /** The local box the scan fills (null before its header is read). */
    public localBounds(): { min: Triple; max: Triple } | null {
        const header = this.stream.header;
        return header ? localBounds(header.boxToLocal) : null;
    }

    // ---- Bounds and picking ----------------------------------------------------------------------------------------

    public override getBoundingBox(): { min: vec3, max: vec3 } {
        const whole = this.localBounds();
        if (!whole) return super.getBoundingBox();
        const key = `${this.transformVersion}|${this.stream.assetId}|${cropKey(this)}`;
        if (key !== this._boxKey) {
            // What it draws: the scan's box, cut to the clip box while that is on.
            const bounds = croppedBounds(whole.min, whole.max, this);
            const m = this.worldTransform;
            vec3.set(this._box.min, Infinity, Infinity, Infinity);
            vec3.set(this._box.max, -Infinity, -Infinity, -Infinity);
            const p = vec3.create();
            for (let c = 0; c < 8; c++) {
                vec3.set(p, c & 1 ? bounds.max[0] : bounds.min[0], c & 2 ? bounds.max[1] : bounds.min[1], c & 4 ? bounds.max[2] : bounds.min[2]);
                vec3.transformMat4(p, p, m);
                vec3.min(this._box.min, this._box.min, p);
                vec3.max(this._box.max, this._box.max, p);
            }
            this._boxKey = key;
        }
        return this._box;
    }

    public override getBoundingSphere(): { center: vec3; radius: number } {
        if (!this.stream.header) return super.getBoundingSphere();
        const box = this.getBoundingBox();
        vec3.lerp(this._sphere.center, box.min, box.max, 0.5);
        this._sphere.radius = vec3.distance(box.min, box.max) / 2;
        return this._sphere;
    }

    /** The world matrix that makes a unit cube the scan's box (its clip box when on): what the selection outlines. */
    public selectionBox(out: mat4): mat4 | null {
        const bounds = this.localBounds();
        if (!bounds) return null;
        const min = [...bounds.min], max = [...bounds.max];
        if (this.cropEnabled) {
            for (let a = 0; a < 3; a++) { min[a] = Math.max(min[a], this.cropMin[a]); max[a] = Math.min(max[a], this.cropMax[a]); }
        }
        mat4.translate(out, this.worldTransform, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]);
        return mat4.scale(out, out, [0, 1, 2].map(a => Math.max(1e-4, max[a] - min[a])) as Triple);
    }

    /** A world ray (origin, direction) on one parameter, in the unit box and the local frame. */
    private _ray(origin: ArrayLike<number>, dir: ArrayLike<number>): VolumeRay {
        const box = this.boxInverse(), local = this.localFrame();
        const o = vec3.transformMat4(vec3.create(), [origin[0], origin[1], origin[2]], box);
        const e = vec3.transformMat4(vec3.create(), [origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]], box);
        const oL = vec3.transformMat4(vec3.create(), [origin[0], origin[1], origin[2]], local);
        const eL = vec3.transformMat4(vec3.create(), [origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]], local);
        const d = vec3.subtract(vec3.create(), e, o), dL = vec3.subtract(vec3.create(), eL, oL);
        // The scan's millimetres: its local frame is in its own metres, whatever the node's scale.
        return { o: [...o], d: [...d], oL: [...oL], dL: [...dL], mmPerT: vec3.length(dL) * 1000 };
    }

    /** Where a world ray first meets what the node draws (picking reads the pick grid: the scan, or a coarser copy). */
    public raycastNode(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): { t: number; instance: number } | null {
        if (!this.visible) return null;
        this.syncAsset();
        const pick = this.stream.pick, look = this.look();
        if (!pick || !look) return null;
        const t = pickVolume(pick, look, this._ray(origin, dir), maxT);
        return t === null ? null : { t, instance: 0 };
    }

    /**
     * What a world ray first meets and what the scan holds there: read half a pick voxel past the hit, so a surface
     * reads the structure it bounds rather than its threshold (the probe and embedded picks).
     */
    public pickSample(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): { t: number; sample: VolumeSample } | null {
        const hit = this.raycastNode(origin, dir, maxT);
        const pick = this.stream.pick;
        if (!hit || !pick) return null;
        const d = this._ray(origin, dir).d;
        const voxelsPerT = Math.hypot(d[0] * pick.dims[0], d[1] * pick.dims[1], d[2] * pick.dims[2]);
        const at = (t: number) => [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
        const sample = (voxelsPerT > 0 ? this.sampleAt(at(hit.t + 0.5 / voxelsPerT)) : null) ?? this.sampleAt(at(hit.t));
        return sample ? { t: hit.t, sample } : null;
    }

    /** What the scan holds at a world point (null outside it, or before its pick grid is read). */
    public sampleAt(world: ArrayLike<number>): VolumeSample | null {
        const header = this.stream.header, pick = this.stream.pick;
        if (!header || !pick) return null;
        const b = vec3.transformMat4(vec3.create(), [world[0], world[1], world[2]], this.boxInverse());
        if (Math.abs(b[0]) > 0.5 + 1e-6 || Math.abs(b[1]) > 0.5 + 1e-6 || Math.abs(b[2]) > 0.5 + 1e-6) return null;
        const p = [b[0], b[1], b[2]];
        const label = labelAt(pick, p);
        return { value: realValueOf(header, sampleGrid(pick, p)), unit: header.unit, label, labelName: this.labelName(label) };
    }

    // ---- Saving ----------------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        const looks: Record<string, { shown?: boolean; colour?: Triple }> = {};
        for (const [k, v] of Object.entries(this.labelLooks)) {
            looks[k] = { ...(v.shown !== undefined ? { shown: v.shown } : {}), ...(v.colour ? { colour: [...v.colour] as Triple } : {}) };
        }
        return {
            volumeId: this.volumeId, animate: this.animate, volumeSequence: this.volumeSequence.slice(),
            scansPerSecond: this.scansPerSecond, sequenceLoop: this.sequenceLoop, mode: this.mode, colours: this.colours, volumeShown: this.volumeShown,
            windowFromAsset: this.windowFromAsset, windowCentre: this.windowCentre, windowWidth: this.windowWidth,
            transfer: { color: this.transfer.color.map(k => ({ t: k.t, c: [...k.c] })), alpha: this.transfer.alpha.map(k => ({ ...k })) },
            density: this.density, brightness: this.brightness, shading: this.shading, quality: this.quality,
            isoFromAsset: this.isoFromAsset, isoValue: this.isoValue, isoColour: [...this.isoColour],
            labelsShown: this.labelsShown, labelOpacity: this.labelOpacity, unlabelledShown: this.unlabelledShown, labelLooks: looks,
            sagittalShown: this.sagittalShown, axialShown: this.axialShown, coronalShown: this.coronalShown,
            sagittal: this.sagittal, axial: this.axial, coronal: this.coronal, sliceOpacity: this.sliceOpacity,
            cropEnabled: this.cropEnabled, cropMin: [...this.cropMin], cropMax: [...this.cropMax],
        };
    }

    public static readSettings(node: VolumeScanNode, json: any): void {
        const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity) =>
            typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
        const vec = (v: unknown, fallback: Triple): Triple =>
            Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : fallback;
        const bool = (v: unknown, fallback: boolean) => typeof v === 'boolean' ? v : fallback;
        if (typeof json.volumeId === 'string') node.volumeId = json.volumeId;
        node.animate = bool(json.animate, node.animate);
        if (Array.isArray(json.volumeSequence)) node.volumeSequence = json.volumeSequence.filter((id: unknown) => typeof id === 'string' && id);
        node.scansPerSecond = num(json.scansPerSecond, node.scansPerSecond, 0.01, 120);
        node.sequenceLoop = bool(json.sequenceLoop, node.sequenceLoop);
        if (VOLUME_MODES.includes(json.mode)) node.mode = json.mode;
        if (VOLUME_COLOURS.includes(json.colours)) node.colours = json.colours;
        node.volumeShown = bool(json.volumeShown, node.volumeShown);
        node.windowFromAsset = bool(json.windowFromAsset, node.windowFromAsset);
        node.windowCentre = num(json.windowCentre, node.windowCentre);
        node.windowWidth = num(json.windowWidth, node.windowWidth, 1e-6);
        if (json.transfer && typeof json.transfer === 'object') node.transfer = parseGradient(json.transfer, defaultTransfer());
        node.density = num(json.density, node.density, 0, 100);
        node.brightness = num(json.brightness, node.brightness, 0, 100);
        node.shading = bool(json.shading, node.shading);
        node.quality = num(json.quality, node.quality, 0.25, 4);
        node.isoFromAsset = bool(json.isoFromAsset, node.isoFromAsset);
        node.isoValue = num(json.isoValue, node.isoValue);
        node.isoColour = vec(json.isoColour, node.isoColour);
        node.labelsShown = bool(json.labelsShown, node.labelsShown);
        node.labelOpacity = num(json.labelOpacity, node.labelOpacity, 0, 1);
        node.unlabelledShown = bool(json.unlabelledShown, node.unlabelledShown);
        if (json.labelLooks && typeof json.labelLooks === 'object') {
            const looks: Record<string, { shown?: boolean; colour?: Triple }> = {};
            for (const [k, v] of Object.entries(json.labelLooks as Record<string, any>)) {
                if (!/^\d+$/.test(k) || !v || typeof v !== 'object') continue;
                const look: { shown?: boolean; colour?: Triple } = {};
                if (typeof v.shown === 'boolean') look.shown = v.shown;
                if (Array.isArray(v.colour)) look.colour = vec(v.colour, [1, 1, 1]);
                looks[k] = look;
            }
            node.labelLooks = looks;
        }
        node.sagittalShown = bool(json.sagittalShown, node.sagittalShown);
        node.axialShown = bool(json.axialShown, node.axialShown);
        node.coronalShown = bool(json.coronalShown, node.coronalShown);
        node.sagittal = num(json.sagittal, node.sagittal, 0, 1);
        node.axial = num(json.axial, node.axial, 0, 1);
        node.coronal = num(json.coronal, node.coronal, 0, 1);
        node.sliceOpacity = num(json.sliceOpacity, node.sliceOpacity, 0, 1);
        node.cropEnabled = bool(json.cropEnabled, node.cropEnabled);
        node.cropMin = vec(json.cropMin, node.cropMin);
        node.cropMax = vec(json.cropMax, node.cropMax);
    }

    public static parse(parent: Node, json: any): void {
        const node = new VolumeScanNode(json.name, json.id);
        VolumeScanNode.readSettings(node, json);
        Node.finishParse(node, parent, json);
    }
}

/** A scan, or a sequence of them, a binding asked a Volume Scan for. */
interface BoundVolume {
    asset: string;
    /** Stream ids, the first shown first. */
    ids: string[];
    progressive: boolean;
    rate: number | null;
    loop: boolean | null;
}
