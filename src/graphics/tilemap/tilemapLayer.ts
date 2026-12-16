// One layer of a tilemap: a sparse grid of chunks plus the draw/collision settings that apply to all
// of them. A tilemap is an ordered stack of these.

import { bytesToBase64, base64ToBytes } from "../../core/base64";
import {
    CELL_EMPTY, CHUNK_SIZE, TileChunk, chunkCoord, chunkKey, createChunk, localIndex, MAX_CHUNK_COORD,
} from "./chunk";

export interface TilemapLayerConfig {
    /**
     * Stable id (`l_<base36>`), unique within its map. What Studio's undo and the layer lock name a layer by: an
     * index moves when a layer is added, removed or reordered, an id never does. Made when missing.
     */
    id: string;
    name: string;
    visible: boolean;
    /** Multiplied into every tile's alpha. */
    opacity: number;
    /** Draw band. Layers sort by this, and SpriteNodes join the entity layer's — see `entityLayer`. */
    order: number;
    /** World-Z nudge, so two layers at the same band don't z-fight. */
    zOffset: number;
    /** Camera-relative scroll factor. [1,1] moves with the world; [0,0] is pinned to the camera. */
    parallax: [number, number];
    /** Asset id of the tileset this layer paints from. */
    tilesetId: string | null;
    /**
     * Depth-sort this layer's tiles by row against sprites rather than drawing one flat batch. Costs a
     * draw call per populated row, so it is off by default.
     */
    ySorted: boolean;
    /** A collision layer: every tile on it collides, whether or not its tileset marks it solid. */
    collision: boolean;
    /** Locked in Studio: its tiles are not painted or erased. Nothing at runtime reads it. Written only when set. */
    locked?: boolean;
    /**
     * Lit: in a 2D scene's flat frame its tiles take the scene's lights and its 2D ambient (RenderSettings.ambient2D),
     * bent by the tileset's normal map when it has one (tilemapLit.wgsl), instead of showing as painted. A 3D frame
     * draws it as painted. Written only when set.
     */
    lit?: boolean;
}

/** A new layer id. Random rather than counted: two maps merged by copy and paste must not collide. */
export function newLayerId(): string {
    return `l_${Math.floor(Math.random() * 0x7fffffff).toString(36)}${Math.floor(Math.random() * 0x7fffffff).toString(36)}`;
}

export function defaultLayerConfig(patch?: Partial<TilemapLayerConfig>): TilemapLayerConfig {
    const cfg: TilemapLayerConfig = {
        id: '',
        name: 'Layer',
        visible: true,
        opacity: 1,
        order: 0,
        zOffset: 0,
        parallax: [1, 1],
        tilesetId: null,
        ySorted: false,
        collision: false,
        ...patch,
    };
    // Re-clone after the spread: a caller's array must not end up shared with the layer, or editing one
    // layer's parallax in the inspector would silently move another's.
    cfg.parallax = patch?.parallax ? [patch.parallax[0], patch.parallax[1]] : [1, 1];
    if (typeof cfg.id !== 'string' || !cfg.id) cfg.id = newLayerId();
    if (!cfg.locked) delete cfg.locked;
    if (cfg.lit !== true) delete cfg.lit;
    return cfg;
}

export interface LayerBounds {
    minCol: number; minRow: number; maxCol: number; maxRow: number;
}

export class TilemapLayer {
    public cfg: TilemapLayerConfig;
    public readonly chunks: Map<number, TileChunk> = new Map();
    /**
     * Hidden in Studio's view only (a layer hidden or another soloed in Tilemap mode). Never serialized and never set
     * outside Studio, so the application draws the layer whatever this says there: `cfg.visible` is the application's
     * switch.
     */
    public editorHidden = false;
    /**
     * Studio's dimming of the layers not being painted, multiplied into `cfg.opacity` when the chunk meshes are built.
     * Never serialized; 1 outside Tilemap mode. Set it through `setEditorAlpha`, which rebuilds what it changes.
     */
    public editorAlpha = 1;

    constructor(cfg?: Partial<TilemapLayerConfig>) {
        this.cfg = defaultLayerConfig(cfg);
    }

    /** Packed cell at (col, row); 0 when empty or outside any allocated chunk. */
    public get(col: number, row: number): number {
        const chunk = this.chunks.get(chunkKey(chunkCoord(col), chunkCoord(row)));
        return chunk ? chunk.cells[localIndex(col, row)] : CELL_EMPTY;
    }

    /**
     * Write a packed cell and return what was there before, which is what the undo diff records.
     * Allocates a chunk on demand and frees it once its last tile is erased.
     */
    public set(col: number, row: number, packed: number): number {
        const cx = chunkCoord(col), cy = chunkCoord(row);
        const create = packed !== CELL_EMPTY;
        const chunk = this.chunkAt(cx, cy, create);
        if (!chunk) return CELL_EMPTY;

        const i = localIndex(col, row);
        const prev = chunk.cells[i];
        if (prev === packed) return prev;

        chunk.cells[i] = packed;
        if (prev === CELL_EMPTY) chunk.count++;
        else if (packed === CELL_EMPTY) chunk.count--;
        chunk.meshDirty = true;
        if (packed === CELL_EMPTY && chunk.tint) chunk.tint[i] = 0;
        if (chunk.count === 0) this._freeChunk(chunk);
        return prev;
    }

    /** Per-cell tint override as packed RGBA8, or 0 when the cell defers to its tile's own tint. */
    public getTint(col: number, row: number): number {
        const chunk = this.chunks.get(chunkKey(chunkCoord(col), chunkCoord(row)));
        return chunk?.tint ? chunk.tint[localIndex(col, row)] : 0;
    }

    /** Returns the previous override. Allocates the chunk's tint array on first non-zero write. */
    public setTint(col: number, row: number, rgba: number): number {
        const chunk = this.chunkAt(chunkCoord(col), chunkCoord(row), rgba !== 0);
        if (!chunk) return 0;
        if (!chunk.tint) {
            if (rgba === 0) return 0;
            chunk.tint = new Uint32Array(chunk.cells.length);
        }
        const i = localIndex(col, row);
        const prev = chunk.tint[i];
        if (prev === rgba) return prev;
        chunk.tint[i] = rgba;
        chunk.meshDirty = true;
        return prev;
    }

    public chunkAt(cx: number, cy: number, create: boolean): TileChunk | null {
        if (Math.abs(cx) > MAX_CHUNK_COORD || Math.abs(cy) > MAX_CHUNK_COORD) return null;
        const key = chunkKey(cx, cy);
        let chunk = this.chunks.get(key);
        if (!chunk && create) {
            chunk = createChunk(cx, cy);
            this.chunks.set(key, chunk);
        }
        return chunk ?? null;
    }

    private _freeChunk(chunk: TileChunk): void {
        chunk.mesh?.dispose();
        chunk.mesh = null;
        // Colliders are not freed here: they belong to the Tilemap, keyed by chunk position across every
        // layer, and the write that emptied this chunk has already flagged that key for a rebuild.
        this.chunks.delete(chunkKey(chunk.cx, chunk.cy));
    }

    /** Cell-space extent of everything painted on this layer, or null when it is empty. */
    public bounds(): LayerBounds | null {
        let minCol = Infinity, minRow = Infinity, maxCol = -Infinity, maxRow = -Infinity;
        for (const chunk of this.chunks.values()) {
            if (chunk.count === 0) continue;
            for (let lr = 0; lr < CHUNK_SIZE; lr++) {
                for (let lc = 0; lc < CHUNK_SIZE; lc++) {
                    if (chunk.cells[lr * CHUNK_SIZE + lc] === CELL_EMPTY) continue;
                    const col = chunk.cx * CHUNK_SIZE + lc;
                    const row = chunk.cy * CHUNK_SIZE + lr;
                    if (col < minCol) minCol = col;
                    if (col > maxCol) maxCol = col;
                    if (row < minRow) minRow = row;
                    if (row > maxRow) maxRow = row;
                }
            }
        }
        return isFinite(minCol) ? { minCol, minRow, maxCol, maxRow } : null;
    }

    /** Non-empty cells across the whole layer. */
    public get tileCount(): number {
        let n = 0;
        for (const chunk of this.chunks.values()) n += chunk.count;
        return n;
    }

    public markAllMeshesDirty(): void {
        for (const chunk of this.chunks.values()) chunk.meshDirty = true;
    }

    /** Studio's view dimming (see `editorAlpha`): rebuilds the chunk meshes only when it changes. */
    public setEditorAlpha(alpha: number): void {
        if (this.editorAlpha === alpha) return;
        this.editorAlpha = alpha;
        this.markAllMeshesDirty();
    }

    public serialize(): any {
        const chunks: any[] = [];
        for (const chunk of this.chunks.values()) {
            if (chunk.count === 0) continue;
            const entry: any = {
                cx: chunk.cx,
                cy: chunk.cy,
                count: chunk.count,
                data: bytesToBase64(new Uint8Array(chunk.cells.buffer, chunk.cells.byteOffset, chunk.cells.byteLength)),
            };
            if (chunk.tint && chunk.tint.some(v => v !== 0))
                entry.tint = bytesToBase64(new Uint8Array(chunk.tint.buffer, chunk.tint.byteOffset, chunk.tint.byteLength));
            chunks.push(entry);
        }
        return { ...this.cfg, parallax: [this.cfg.parallax[0], this.cfg.parallax[1]], chunks };
    }

    /**
     * Rebuild a layer from any shape a chunk's cells arrive in: `cellsU32` (pre-decoded, from the
     * published player), `data` (base64, what Studio saves), `cells` (plain array), or none.
     */
    public static parse(json: any): TilemapLayer {
        // The settings without the cells, which would otherwise ride along in `cfg` for the layer's lifetime.
        const { chunks: _chunks, ...settings } = json ?? {};
        const layer = new TilemapLayer(settings);
        for (const cj of json?.chunks ?? []) {
            if (!cj) continue;
            const chunk = layer.chunkAt(cj.cx | 0, cj.cy | 0, true);
            if (!chunk) continue;
            const cells = decodeU32(cj.cellsU32 ?? cj.data ?? cj.cells, chunk.cells.length);
            if (cells) chunk.cells.set(cells.subarray(0, chunk.cells.length));
            const tint = decodeU32(cj.tintU32 ?? cj.tint, chunk.cells.length);
            if (tint) {
                chunk.tint = new Uint32Array(chunk.cells.length);
                chunk.tint.set(tint.subarray(0, chunk.cells.length));
            }
            let count = 0;
            for (let i = 0; i < chunk.cells.length; i++) if (chunk.cells[i] !== CELL_EMPTY) count++;
            chunk.count = count;
            if (count === 0) layer.chunks.delete(chunkKey(chunk.cx, chunk.cy));
        }
        return layer;
    }
}

/** Coerce one of the accepted cell encodings into a Uint32Array, or null when there is nothing to read. */
function decodeU32(src: any, expected: number): Uint32Array | null {
    if (!src) return null;
    if (src instanceof Uint32Array) return src;
    if (typeof src === 'string') {
        // base64ToBytes always allocates a fresh buffer at byteOffset 0, so this view is guaranteed to
        // be 4-byte aligned. Floor the element count anyway — a truncated payload must not throw.
        const bytes = base64ToBytes(src);
        return new Uint32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
    }
    if (Array.isArray(src)) {
        const out = new Uint32Array(Math.max(expected, src.length));
        for (let i = 0; i < src.length; i++) out[i] = src[i] >>> 0;
        return out;
    }
    if (ArrayBuffer.isView(src)) {
        const view = src as ArrayBufferView;
        return new Uint32Array(view.buffer, view.byteOffset, Math.floor(view.byteLength / 4));
    }
    if (src instanceof ArrayBuffer) return new Uint32Array(src, 0, Math.floor(src.byteLength / 4));
    return null;
}
