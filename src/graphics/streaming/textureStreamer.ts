// Mip levels of KTX2 textures, read and uploaded as they are needed, under a memory budget.
//
// A streamed texture's storage holds a CHAIN: levels `base` and coarser of its file, the file's level 0 being the
// largest. Changing what it holds replaces the storage at the new size and writes every level again at once
// (Texture.setCompressedChain): a GPU texture cannot grow, WebGL 2 cannot copy compressed levels, and WebGPU's
// compatibility mode forbids copying them on the GPU. So the coarse levels are transcoded again on each change, which
// costs a third of the finest level's work at most.
//
// What a texture wants: first a preview, its levels up to PREVIEW_SIZE, which is a prefix of the file and one read.
// Then, when the renderer says how large it is drawn ({@link TextureStreamer.want}: screen pixels per uv unit, from
// render/textureDemand.ts), the level whose texels match the screen's pixels; when it does not (a texture it has no
// measure for), its whole chain. Previews go first, in the order textures were added; then the rest, the textures
// drawn most recently first. When what is wanted passes the budget, a global bias asks every measured texture for one
// level coarser, a step at a time, and steps back once there is room. A texture out of view for a while gives its fine
// levels back (down to its preview) to make room for one in view, then a texture holding more than its demand gives
// the surplus back; one that still does not fit waits. The file's bytes come from a range source (data.bin on disk or over HTTP, an address, memory); the levels
// read are held, within their own budget, so a change of chain seldom reads again.
//
// Pure engine: no DOM beyond `navigator`, no backend. The transcoder is the TextureManager's (setTranscoder).

import { textureByteSize, compressedSizeError, type TextureFormat } from '../rhi/types';
import type { Texture } from '../texture';
import type { Ktx2Index } from '../ktx2/ktx2Index';
import type { Ktx2Transcoder, TranscodedLevel } from '../ktx2/transcoder';
import type { BasisTarget } from '../ktx2/formatSelect';
import { Logger } from '../../core/logger';

/** Where a streamed texture's file is read from: bytes `[offset, offset + length)` of it. */
export interface Ktx2RangeSource {
    read(offset: number, length: number): Promise<Uint8Array>;
}

/** How a streamed texture is stored: a block format, or RGBA8 with mips built on the GPU (no block format here). */
export interface StreamedFormat {
    /** The device format of the blocks; null for RGBA8. */
    readonly format: TextureFormat | null;
    /** The transcoder's target for that format. */
    readonly target: BasisTarget;
}

/** What {@link TextureStreamer.stats} reports. */
export interface TextureStreamStats {
    /** Textures being streamed. */
    textures: number;
    /**
     * GPU bytes they hold now; would hold with what each asks for now (its measured demand and the biases, or its
     * whole chain unmeasured); and would hold with every level they may have.
     */
    residentBytes: number;
    wantedBytes: number;
    fullBytes: number;
    /** File bytes held on the CPU for the next change of chain. */
    heldBytes: number;
    /** Changes of chain being read or transcoded, and done but not yet uploaded. */
    inFlight: number;
    ready: number;
    /** Range reads made, and textures that gave levels back, since the streamer was made. */
    reads: number;
    evictions: number;
    /** Levels the budget is coarsening measured textures by now (0: none), and the detail setting's own. */
    bias: number;
    detailBias: number;
}

/** A texture's levels up to this many texels on its longer side are its preview, read before any full chain. */
export const PREVIEW_SIZE = 128;
/** Changes of chain read and transcoded at once. */
const JOBS_IN_FLIGHT = 4;
/** GPU bytes uploaded per frame; one change of chain always goes, however large. */
const UPLOAD_BYTES_PER_FRAME = 24 * 1024 * 1024;
/** A texture drawn within this many frames keeps its levels under pressure (about five seconds at 60 Hz). */
const KEEP_DRAWN_FRAMES = 300;
/** A texture's measured demand counts for this many frames after it was last measured (half a second at 60 Hz). */
const WANT_FRESH_FRAMES = 30;
/** The most levels the budget may coarsen measured textures by. */
const MAX_BIAS = 4;
/** Frames between steps of the budget's bias, coarser and finer: it moves slowly so it does not swing. */
const BIAS_STEP_FRAMES = 30;
/** The bias steps back finer once what that would want fits in this share of the budget. */
const BIAS_RELAX_SHARE = 0.85;
/** A metadata read is stretched over a gap this small to take the levels after it in the same request. */
const MERGE_GAP = 64 * 1024;

const MIB = 1024 * 1024;

/** A phone or tablet, by what the browser says: the smaller default budgets. */
export function isHandheld(): boolean {
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
    if (nav.userAgentData?.mobile) return true;
    return /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent ?? '')
        // An iPad asks for the desktop site and says Macintosh; it is the one Mac with touch.
        || (/Macintosh/.test(nav.userAgent ?? '') && (nav.maxTouchPoints ?? 0) > 1);
}

interface Entry {
    readonly id: string;
    readonly texture: Texture;
    readonly index: Ktx2Index;
    readonly source: Ktx2RangeSource;
    readonly stored: StreamedFormat;
    /** The bases this texture's storage can start at (block-aligned sides), finest first. */
    readonly bases: readonly number[];
    /** Its preview base: the finest of {@link bases} whose longer side is at most PREVIEW_SIZE, else the coarsest. */
    readonly previewBase: number;
    /** The finest base it ever holds: 0, or the finest within its `maxSize`. */
    readonly finestBase: number;
    /** The base its storage starts at now; `index.levelCount` while it holds nothing. */
    base: number;
    /** The base a change in flight goes to, or null. */
    job: number | null;
    /** Its file's metadata, and its levels' bytes, as read. */
    metadata: Uint8Array | null;
    held: Map<number, Uint8Array>;
    heldBytes: number;
    failed: boolean;
    /** Told once: the preview is drawn (true), or the texture cannot be (false). */
    onFirst: ((ok: boolean) => void) | null;
    /** GPU bytes at each base, by base. */
    readonly bytesAt: readonly number[];
    /** The base its measured demand asks for (before the bias), and the frame it was last measured; -1 never. */
    wantBase: number;
    wantFrame: number;
}

/** A change of chain read and transcoded, waiting for its upload. */
interface Ready {
    entry: Entry;
    base: number;
    levels: TranscodedLevel[];
    bytes: number;
}

export class TextureStreamer {
    /** GPU bytes streamed textures may hold together. */
    public budget: number;
    /** The budget this device gets unless the render settings name one: 512 MB, 192 MB on phones and tablets. */
    public readonly defaultBudget: number;
    /** File bytes held on the CPU between changes of chain. */
    public heldBudget: number;
    /**
     * Read previews only, and no whole chain: what a player sets while it boots, so its first frame does not wait on
     * levels it can draw without, read over the same connection as the scene it does need. Off, the whole chains
     * follow.
     */
    public previewsOnly = false;
    /**
     * Levels added to every measured texture's demand, from the render settings' texture detail: positive is softer
     * and smaller, negative sharper (down to the whole chain).
     */
    public detailBias = 0;

    private _entries = new Map<Texture, Entry>();
    private _order: Entry[] = [];
    private _ready: Ready[] = [];
    private _inFlight = 0;
    private _resident = 0;
    private _held = 0;
    private _reads = 0;
    private _evictions = 0;
    /** The budget's own bias (see the file comment), and the frame it last moved. */
    private _bias = 0;
    private _biasMoved = -Infinity;
    /** The frame of the last update. */
    private _frame = 0;
    private readonly _alive: (id: string, texture: Texture) => boolean;

    /**
     * `transcoder`: the one to use, read at each change. `alive`: whether `texture` is still the one registered as
     * `id` (replaced under its id, it stops being streamed at the next update).
     */
    constructor(private readonly _transcoder: () => Ktx2Transcoder | null,
                options: { budget?: number; heldBudget?: number; handheld?: boolean;
                           alive?: (id: string, texture: Texture) => boolean } = {}) {
        this._alive = options.alive ?? (() => true);
        const handheld = options.handheld ?? isHandheld();
        this.defaultBudget = (handheld ? 192 : 512) * MIB;
        this.budget = options.budget ?? this.defaultBudget;
        this.heldBudget = options.heldBudget ?? (handheld ? 32 : 96) * MIB;
    }

    /**
     * Stream `texture` (already made in `stored`'s format, nothing allocated) from the KTX2 file `index` describes,
     * read from `source`. `onFirst` is told when its preview is drawn, or that it cannot be.
     */
    public add(id: string, texture: Texture, index: Ktx2Index, source: Ktx2RangeSource, stored: StreamedFormat,
               onFirst: (ok: boolean) => void, options: { maxSize?: number } = {}): void {
        this.remove(texture);
        const levels = index.levelCount;
        const bases: number[] = [];
        for (let b = 0; b < levels; b++) {
            const w = Math.max(1, index.width >> b), h = Math.max(1, index.height >> b);
            // A block format's storage must start at whole blocks; RGBA8 at any size.
            if (!stored.format || !compressedSizeError(stored.format, w, h)) bases.push(b);
        }
        if (!bases.length) { onFirst(false); return; }
        const longest = (b: number) => Math.max(index.width >> b, index.height >> b);
        const coarsest = bases[bases.length - 1];
        // The finest base it may ever hold: its whole chain, or the part of it within `maxSize`.
        const maxSize = options.maxSize ?? Infinity;
        const finestBase = bases.find(b => longest(b) <= maxSize) ?? coarsest;
        // Its preview: the finest at most PREVIEW_SIZE, and never finer than the cap.
        const previewBase = Math.max(bases.find(b => longest(b) <= PREVIEW_SIZE) ?? coarsest, finestBase);
        const bytesAt = Array.from({ length: levels + 1 }, (_, b) => b >= levels ? 0 : chainBytes(stored, index, b));
        const entry: Entry = {
            id, texture, index, source, stored, bases, previewBase, finestBase, bytesAt,
            base: levels, job: null, metadata: null, held: new Map(), heldBytes: 0, failed: false, onFirst,
            wantBase: finestBase, wantFrame: -1,
        };
        this._entries.set(texture, entry);
        this._order.push(entry);
    }

    /** Stop streaming `texture` (removed, or replaced under its id): what it holds stays with it. */
    public remove(texture: Texture): void {
        const entry = this._entries.get(texture);
        if (!entry) return;
        this._entries.delete(texture);
        this._order.splice(this._order.indexOf(entry), 1);
        this._resident -= entry.bytesAt[entry.base];
        this._dropHeld(entry, () => true);
        entry.onFirst?.(false);
        entry.onFirst = null;
    }

    /** Textures streamed here. */
    public get size(): number { return this._order.length; }

    /** Whether `texture` is streamed here. */
    public has(texture: Texture): boolean { return this._entries.has(texture); }

    public stats(): TextureStreamStats {
        let wanted = 0, full = 0;
        for (const entry of this._order) {
            full += entry.bytesAt[entry.finestBase];
            if (!entry.failed) wanted += entry.bytesAt[this._target(entry, this._frame)];
        }
        return {
            textures: this._order.length, residentBytes: this._resident, wantedBytes: wanted, fullBytes: full, heldBytes: this._held,
            inFlight: this._inFlight, ready: this._ready.length, reads: this._reads, evictions: this._evictions,
            bias: this._bias, detailBias: this.detailBias,
        };
    }

    /**
     * The renderer's measure of how large `texture` is drawn this frame: `uvPixels`, the screen pixels one uv unit
     * covers where it is drawn largest. Several draws of one texture in a frame keep the largest. A texture not
     * streamed here is ignored.
     */
    public want(texture: Texture, uvPixels: number, frame: number): void {
        const entry = this._entries.get(texture);
        if (!entry || !(uvPixels > 0)) return;
        // The level whose texels are the screen's pixels: log2(texels across one uv unit / pixels across it).
        const level = Math.floor(Math.log2(Math.max(entry.index.width, entry.index.height) / uvPixels));
        const base = this._baseAtMost(entry, level);
        if (entry.wantFrame === frame) entry.wantBase = Math.min(entry.wantBase, base);
        else { entry.wantBase = base; entry.wantFrame = frame; }
    }

    /** The coarsest of `entry`'s bases no coarser than `level`, within its finest and its preview. */
    private _baseAtMost(entry: Entry, level: number): number {
        let pick = entry.finestBase;
        for (const b of entry.bases) if (b >= entry.finestBase && b <= level && b <= entry.previewBase) pick = b;
        return pick;
    }

    /**
     * The base `entry` should hold now: its measured demand with the biases, while that is fresh; its whole chain when
     * it was never measured; and what it holds (no change asked) when its measure went stale (out of view).
     */
    private _target(entry: Entry, frame: number, bias = this._bias): number {
        if (entry.wantFrame < 0) return entry.finestBase;
        if (entry.wantFrame < frame - WANT_FRESH_FRAMES) return Math.min(entry.base, entry.previewBase);
        return this._baseAtMost(entry, entry.wantBase + bias + this.detailBias);
    }

    /**
     * Move the budget's bias a step when what is wanted does not fit (coarser), or would fit a level finer
     * (finer). Measured textures follow it; the others want what they hold or their whole chain.
     */
    private _steerBias(frame: number): void {
        if (frame - this._biasMoved < BIAS_STEP_FRAMES) return;
        const wanted = (bias: number) => {
            let bytes = 0;
            for (const e of this._order) if (!e.failed) bytes += e.bytesAt[this._target(e, frame, bias)];
            return bytes;
        };
        if (this._bias < MAX_BIAS && wanted(this._bias) > this.budget) { this._bias++; this._biasMoved = frame; }
        else if (this._bias > 0 && wanted(this._bias - 1) <= this.budget * BIAS_RELAX_SHARE) { this._bias--; this._biasMoved = frame; }
    }

    /**
     * Once a frame, before anything binds a texture (no pass open): upload what arrived, within the frame's upload
     * budget, then start what should be read next. `frame` is the renderer's, which {@link Texture.lastDrawn} uses.
     */
    public update(frame: number): void {
        this._frame = frame;
        if (!this._order.length && !this._ready.length) return;
        for (const entry of this._order.slice()) if (!this._alive(entry.id, entry.texture)) this.remove(entry.texture);
        this._upload();
        this._steerBias(frame);
        this._plan(frame);
        this._trimHeld();
    }

    // --- uploads ---------------------------------------------------------------------------------

    private _upload(): void {
        let spent = 0;
        while (this._ready.length && (spent === 0 || spent + this._ready[0].bytes <= UPLOAD_BYTES_PER_FRAME)) {
            const done = this._ready.shift()!;
            spent += Math.max(1, done.bytes);
            const { entry, base, levels } = done;
            if (this._entries.get(entry.texture) !== entry) continue;   // removed meanwhile
            try {
                if (entry.stored.format) {
                    const ordered = levels.slice().sort((a, b) => a.level - b.level).map(l => l.data);
                    entry.texture.setCompressedChain(entry.index.width, entry.index.height, base, ordered);
                } else {
                    const top = levels[0];
                    entry.texture.createFromPixels(new Uint8ClampedArray(top.data.buffer, top.data.byteOffset, top.data.byteLength),
                                                   top.width, top.height);
                }
            } catch (err) {
                this._fail(entry, err);
                continue;
            }
            this._resident += entry.bytesAt[base] - entry.bytesAt[entry.base];
            if (base > entry.base) this._evictions++;
            entry.base = base;
            // Only its preview's levels are worth holding: what it goes back to under pressure, small, and read with
            // the metadata. A finer level is read again should it be wanted again.
            this._dropHeld(entry, level => level < entry.previewBase);
            entry.onFirst?.(true);
            entry.onFirst = null;
        }
    }

    // --- what to read next ------------------------------------------------------------------------

    private _plan(frame: number): void {
        if (this._inFlight >= JOBS_IN_FLIGHT || !this._transcoder()) return;
        // Previews first, in the order textures were added.
        for (const entry of this._order) {
            if (this._inFlight >= JOBS_IN_FLIGHT) return;
            if (!entry.failed && entry.job === null && entry.base > entry.previewBase) this._start(entry, entry.previewBase);
        }
        if (this.previewsOnly) return;
        // Then finer levels, the textures drawn most recently first; those never drawn last, in the order added.
        const wanting: { entry: Entry; target: number }[] = [];
        for (const e of this._order) {
            if (e.failed || e.job !== null || e.base > e.previewBase) continue;
            const target = this._target(e, frame);
            if (target < e.base) wanting.push({ entry: e, target });
        }
        if (!wanting.length) return;
        wanting.sort((a, b) => b.entry.texture.lastDrawn - a.entry.texture.lastDrawn);
        let growth = this._pendingGrowth();
        for (const { entry, target } of wanting) {
            if (this._inFlight >= JOBS_IN_FLIGHT) return;
            const need = entry.bytesAt[target] - entry.bytesAt[entry.base];
            if (this._resident + growth + need > this.budget) {
                // Room is made only for a texture in view, and only from ones out of view for a while or holding more
                // than they need.
                if (entry.texture.lastDrawn < frame - KEEP_DRAWN_FRAMES || entry.texture.lastDrawn < 0) continue;
                growth -= this._evictFor(this._resident + growth + need - this.budget, frame, entry);
                if (this._resident + growth + need > this.budget) continue;   // waits for room
            }
            growth += need;
            this._start(entry, target);
        }
    }

    /** GPU bytes the changes in flight will add (negative for those giving levels back). */
    private _pendingGrowth(): number {
        let growth = 0;
        for (const entry of this._order) if (entry.job !== null) growth += entry.bytesAt[entry.job] - entry.bytesAt[Math.min(entry.base, entry.index.levelCount)];
        for (const done of this._ready) growth += done.entry.bytesAt[done.base] - done.entry.bytesAt[done.entry.base];
        return growth;
    }

    /**
     * Free `bytes` for a texture in view: first textures out of view for a while go back to their previews, least
     * recently drawn first; then textures in view holding finer levels than their demand give the surplus back. Returns
     * the bytes that will be freed.
     */
    private _evictFor(bytes: number, frame: number, forEntry: Entry): number {
        const idle = (e: Entry) => e !== forEntry && !e.failed && e.job === null;
        const away = this._order
            .filter(e => idle(e) && e.base < e.previewBase && e.texture.lastDrawn < frame - KEEP_DRAWN_FRAMES)
            .sort((a, b) => a.texture.lastDrawn - b.texture.lastDrawn)
            .map(e => ({ entry: e, to: e.previewBase }));
        const surplus = this._order
            .filter(e => idle(e) && e.texture.lastDrawn >= frame - KEEP_DRAWN_FRAMES && e.wantFrame >= frame - WANT_FRESH_FRAMES)
            .map(e => ({ entry: e, to: this._target(e, frame) }))
            .filter(v => v.to > v.entry.base)
            .sort((a, b) => (b.entry.bytesAt[b.entry.base] - b.entry.bytesAt[b.to]) - (a.entry.bytesAt[a.entry.base] - a.entry.bytesAt[a.to]));
        let freed = 0;
        for (const { entry, to } of [...away, ...surplus]) {
            if (freed >= bytes || this._inFlight >= JOBS_IN_FLIGHT + 2) break;
            freed += entry.bytesAt[entry.base] - entry.bytesAt[to];
            this._start(entry, to);
        }
        return freed;
    }

    // --- one change of chain ---------------------------------------------------------------------

    private _start(entry: Entry, base: number): void {
        entry.job = base;
        this._inFlight++;
        this._run(entry, base).then(levels => {
            if (!levels) return;
            this._ready.push({ entry, base, levels, bytes: entry.bytesAt[base] });
        }, err => this._fail(entry, err)).finally(() => {
            this._inFlight--;
            if (entry.job === base) entry.job = null;
        });
    }

    /** Read what is missing, then transcode levels `base` and coarser (RGBA8: level `base` alone). */
    private async _run(entry: Entry, base: number): Promise<TranscodedLevel[] | null> {
        const { index } = entry;
        const wanted = entry.stored.format ? range(base, index.levelCount) : [base];
        await this._read(entry, wanted);
        if (this._entries.get(entry.texture) !== entry) return null;
        const transcoder = this._transcoder();
        if (!transcoder) throw new Error('no texture transcoder is set (TextureManager.setTranscoder)');
        // A whole-length file, the levels not read left as zeros: what the transcoder takes.
        const file = new Uint8Array(index.byteLength);
        file.set(entry.metadata!, 0);
        for (const level of wanted) file.set(entry.held.get(level)!, index.levels[level].offset);
        return transcoder.transcode({ file, levels: wanted, target: entry.stored.target });
    }

    /** Make sure the metadata and `levels` are held, in one read where they sit together (they always do). */
    private async _read(entry: Entry, levels: readonly number[]): Promise<void> {
        const { index } = entry;
        const missing = levels.filter(level => !entry.held.has(level));
        if (!missing.length && entry.metadata) return;
        let start = Infinity, end = 0;
        for (const level of missing) {
            start = Math.min(start, index.levels[level].offset);
            end = Math.max(end, index.levels[level].offset + index.levels[level].length);
        }
        if (!entry.metadata) {
            // The metadata leads the file and the coarse levels follow it: take both at once when they are close.
            if (!missing.length || start - index.metadataEnd <= MERGE_GAP) start = 0;
            else this._keepMetadata(entry, await this._readRange(entry, 0, index.metadataEnd));
            if (!missing.length) end = index.metadataEnd;
        }
        if (end <= start) return;
        const bytes = await this._readRange(entry, start, end - start);
        if (start === 0 && !entry.metadata) this._keepMetadata(entry, bytes);
        for (const level of missing) {
            const at = index.levels[level].offset - start;
            const slice = bytes.slice(at, at + index.levels[level].length);
            if (!entry.held.has(level)) { entry.held.set(level, slice); entry.heldBytes += slice.byteLength; this._held += slice.byteLength; }
        }
    }

    private async _readRange(entry: Entry, offset: number, length: number): Promise<Uint8Array> {
        this._reads++;
        const bytes = await entry.source.read(offset, length);
        if (bytes.byteLength < length) throw new Error(`read ${bytes.byteLength} of ${length} bytes at ${offset}`);
        return bytes;
    }

    private _keepMetadata(entry: Entry, bytes: Uint8Array): void {
        entry.metadata = bytes.slice(0, entry.index.metadataEnd);
    }

    private _fail(entry: Entry, err: unknown): void {
        if (entry.failed) return;
        entry.failed = true;
        const holds = entry.base < entry.index.levelCount;
        Logger.warn(`Texture "${entry.id}" could not ${holds ? 'stream its finer levels' : 'be read'}: ${(err as Error)?.message ?? err}`, 'Texture');
        entry.onFirst?.(false);
        entry.onFirst = null;
    }

    // --- held bytes --------------------------------------------------------------------------------

    private _dropHeld(entry: Entry, which: (level: number) => boolean): void {
        for (const [level, bytes] of entry.held) {
            if (!which(level)) continue;
            entry.held.delete(level);
            entry.heldBytes -= bytes.byteLength;
            this._held -= bytes.byteLength;
        }
    }

    /** Over the held budget: drop held levels of textures with no change in flight, least recently drawn first. */
    private _trimHeld(): void {
        if (this._held <= this.heldBudget) return;
        const idle = this._order.filter(e => e.job === null && e.heldBytes > 0)
            .sort((a, b) => a.texture.lastDrawn - b.texture.lastDrawn);
        for (const entry of idle) {
            if (this._held <= this.heldBudget) return;
            this._dropHeld(entry, () => true);
        }
    }
}

/** GPU bytes of levels `base` and coarser of `index`'s chain as `stored` holds them (RGBA8: a full mip chain). */
function chainBytes(stored: StreamedFormat, index: Ktx2Index, base: number): number {
    const w = Math.max(1, index.width >> base), h = Math.max(1, index.height >> base);
    if (stored.format) return textureByteSize(stored.format, w, h, 1, index.levelCount - base);
    return textureByteSize('rgba8unorm', w, h, 1, Math.floor(Math.log2(Math.max(w, h))) + 1);
}

function range(from: number, to: number): number[] {
    const out: number[] = [];
    for (let i = from; i < to; i++) out.push(i);
    return out;
}
