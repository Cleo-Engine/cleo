import type { GiBake } from './giBakeFormat';

/**
 * Finished GI captures kept in memory, by volume: what lets a volume whose saved bake no longer matches the scene be
 * captured ONCE for its new geometry, not again at every rebuild of it -- Play and Stop (the play copy is a new scene
 * with the same volume ids), a tab switch, a scene opened again. The renderer reads each capture back once it is
 * complete (GiSystem `_rememberStep`) and offers it to the volume beside its saved bake whenever it is rebuilt: it lights
 * the volume when its signature matches the scene's.
 *
 * Kept until the project is released, never written anywhere: the saved bake changes only through Save bake. Bounded
 * by bytes, least recently used first out. Pure: no GPU, tested on its own.
 */

export interface RememberedCapture {
    /** The volume's grid and placement it was taken for (GiSystem `_volumeKey`): another key, another grid. */
    key: string;
    /** The geometry signature (scoped, giBakeFormat.ts) of the scene it was taken in. */
    signature: [number, number];
    bake: GiBake;
    bytes: number;
}

/** What the memory holds at most, in bytes of hit caches. */
export const GI_CAPTURE_MEMORY_BYTES = 256 * 1024 * 1024;

export function captureBytes(bake: GiBake): number {
    return bake.hitA.byteLength + bake.hitB.byteLength + bake.hitC.byteLength + bake.probeData.byteLength;
}

export class GiCaptureMemory {
    /** By volume id, least recently used first (a Map keeps insertion order; a use re-inserts). */
    private readonly _entries = new Map<string, RememberedCapture>();
    private _bytes = 0;

    constructor(private readonly _budget: number = GI_CAPTURE_MEMORY_BYTES) {}

    /** The capture of volume `id` taken for `key`, or null: none, or one of another grid or placement. */
    public get(id: string, key: string): RememberedCapture | null {
        const entry = this._entries.get(id);
        if (!entry || entry.key !== key) return null;
        this._entries.delete(id);
        this._entries.set(id, entry);
        return entry;
    }

    /** Keep `bake` as volume `id`'s capture (replacing what it had), dropping the least recently used past the budget. */
    public set(id: string, key: string, signature: [number, number], bake: GiBake): void {
        this.delete(id);
        const bytes = captureBytes(bake);
        if (bytes > this._budget) return;
        this._entries.set(id, { key, signature: [signature[0], signature[1]], bake, bytes });
        this._bytes += bytes;
        for (const [other, entry] of this._entries) {
            if (this._bytes <= this._budget) break;
            if (other === id) continue;
            this._entries.delete(other);
            this._bytes -= entry.bytes;
        }
    }

    public delete(id: string): void {
        const entry = this._entries.get(id);
        if (!entry) return;
        this._entries.delete(id);
        this._bytes -= entry.bytes;
    }

    public clear(): void {
        this._entries.clear();
        this._bytes = 0;
    }

    public has(id: string): boolean { return this._entries.has(id); }
    public get size(): number { return this._entries.size; }
    public get bytes(): number { return this._bytes; }
}
