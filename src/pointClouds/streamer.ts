// A point cloud's nodes, read as the view asks for them: the payload source of its asset (core/assets/payloadSources),
// the tree its header describes, the nodes in memory and the reads in flight. One per Point Cloud node.
//
// Reads go out a few at a time, most wanted first; a node read is kept until the cache holds more points than it
// may, then the ones drawn longest ago go (never one drawn this frame). Everything a read brings back is checked
// against the generation it was asked in, so a read that lands after the asset changed is dropped.

import { payloadSource, payloadSourcesVersion, type PayloadSource } from '../core/assets/payloadSources';
import { registerUrlPayloadKind } from '../core/assets/remotePayloads';
import { buildOctree, isPointCloudHeader, levelSpacing, POINT_CLOUD_MAGIC, POINT_STRIDE, type OctreeNode, type PointCloudHeader } from './container';
import { surfaceDensity } from './density';

/** The payload kind a point cloud's asset is resolved as. */
export const POINT_CLOUD_PAYLOAD = 'pointCloud';
/** Reads in flight at once. */
export const MAX_READS_IN_FLIGHT = 4;

export type PointStreamStatus = 'none' | 'loading' | 'ready' | 'missing' | 'error';

export class PointCloudStream {
    /** The asset shown, or '' for none. */
    public assetId = '';
    public status: PointStreamStatus = 'none';
    /** Why it is in `error` or `missing`. */
    public message: string | null = null;
    public header: PointCloudHeader | null = null;
    public tree: OctreeNode[] = [];
    /** Bumped whenever a node arrives or the asset changes: what the renderer compares to upload anew. */
    public version = 0;
    /** Node reads started since the asset was set (progress, and diagnosis). */
    public reads = 0;

    private _source: PayloadSource | null = null;
    private _generation = 0;
    private _sourcesVersion = -1;
    private readonly _bytes = new Map<number, Uint8Array>();
    private readonly _lastUsed = new Map<number, number>();
    /** Points a square metre of surface each node adds, measured as it is read (kept after it is let go of). */
    private readonly _density = new Map<number, number>();
    private readonly _inFlight = new Set<number>();
    private readonly _failed = new Set<number>();
    private _cachedPoints = 0;

    /** Show asset `id` (its header is read now; nodes as they are asked for). */
    public setAsset(id: string): void {
        if (id === this.assetId && this._sourcesVersion === payloadSourcesVersion()) return;
        // A node a Data Binding gave an address reads a Cleo-built point cloud file from there, streamed by range (or a raw
        // capture, built where a raw builder is set): the address ids of this kind are answered from now on.
        registerUrlPayloadKind(POINT_CLOUD_PAYLOAD, POINT_CLOUD_MAGIC);
        this.assetId = id;
        this._reset();
        if (!id) return;
        this.status = 'loading';
        const generation = this._generation;
        payloadSource(POINT_CLOUD_PAYLOAD, id).then(source => {
            if (generation !== this._generation) return;
            if (!source) { this.status = 'missing'; this.message = 'The point cloud asset was not found'; this.version++; return; }
            if (!isPointCloudHeader(source.header)) { this.status = 'error'; this.message = 'The point cloud asset is of a newer or unknown kind'; this.version++; return; }
            this._source = source;
            this.header = source.header;
            this.tree = buildOctree(source.header);
            this.status = 'ready';
            this.version++;
        }, error => {
            if (generation !== this._generation) return;
            this.status = 'error';
            this.message = String((error as Error)?.message ?? error);
            this.version++;
        });
    }

    /** Ask again when the host reset its sources (a re-import, another project). */
    public checkSources(): void {
        if (this.assetId && this._sourcesVersion !== payloadSourcesVersion()) this.setAsset(this.assetId);
    }

    /** Whether node `i`'s points are in memory. */
    public loaded(i: number): boolean {
        return this._bytes.has(i);
    }

    /** Node `i`'s points, or null. */
    public bytes(i: number): Uint8Array | null {
        return this._bytes.get(i) ?? null;
    }

    /**
     * How far apart the points are where node `i` is the finest one drawn (local metres): its own and its ancestors',
     * which lie among them. About its level's spacing where the scan is dense, up to four times that where it is not.
     */
    public spacingOf(i: number): number {
        const node = this.tree[i];
        if (!node || !this.header) return 1;
        const nominal = levelSpacing(this.header, node.level);
        let density = 0;
        for (let n: OctreeNode | undefined = node; n; n = this.tree[n.parent]) density += this._density.get(n.index) ?? 0;
        return density > 0 ? Math.min(nominal * 4, Math.max(nominal * 0.5, 1 / Math.sqrt(density))) : nominal;
    }

    /** Points held in memory now. */
    public get cachedPoints(): number { return this._cachedPoints; }
    /** Reads in flight now. */
    public get pending(): number { return this._inFlight.size; }

    /** Mark `draw` as used this `frame`, and start reads for the first of `want` not yet asked for. */
    public request(want: readonly number[], draw: readonly number[], frame: number): void {
        for (const i of draw) this._lastUsed.set(i, frame);
        const source = this._source;
        if (!source) return;
        for (const i of want) {
            if (this._inFlight.size >= MAX_READS_IN_FLIGHT) break;
            if (this._bytes.has(i) || this._inFlight.has(i) || this._failed.has(i)) continue;
            this._read(source, i);
        }
    }

    /** Drop the nodes drawn longest ago until at most `maxPoints` are held; nodes in `keep` stay. */
    public evict(maxPoints: number, keep: ReadonlySet<number>): number[] {
        if (this._cachedPoints <= maxPoints) return [];
        const order = [...this._bytes.keys()].filter(i => !keep.has(i))
            .sort((a, b) => (this._lastUsed.get(a) ?? -1) - (this._lastUsed.get(b) ?? -1));
        const dropped: number[] = [];
        for (const i of order) {
            if (this._cachedPoints <= maxPoints) break;
            const bytes = this._bytes.get(i)!;
            this._cachedPoints -= bytes.byteLength / POINT_STRIDE;
            this._bytes.delete(i);
            this._lastUsed.delete(i);
            dropped.push(i);
        }
        if (dropped.length) this.version++;
        return dropped;
    }

    /** Forget everything (the node left the scene). */
    public dispose(): void {
        this.assetId = '';
        this._reset();
    }

    private _read(source: PayloadSource, i: number): void {
        const generation = this._generation;
        this.reads++;
        this._inFlight.add(i);
        source.read(i).then(bytes => {
            if (generation !== this._generation) return;
            this._inFlight.delete(i);
            const expected = (this.tree[i]?.count ?? 0) * POINT_STRIDE;
            if (bytes.byteLength !== expected) {
                this._failed.add(i);
                this.message = `Node ${i} of the point cloud is damaged (${bytes.byteLength} bytes, expected ${expected})`;
                return;
            }
            this._bytes.set(i, bytes);
            if (!this._density.has(i)) this._density.set(i, surfaceDensity(bytes, this.tree[i].size));
            this._cachedPoints += bytes.byteLength / POINT_STRIDE;
            this.version++;
        }, error => {
            if (generation !== this._generation) return;
            this._inFlight.delete(i);
            this._failed.add(i);
            this.message = String((error as Error)?.message ?? error);
        });
    }

    private _reset(): void {
        this._generation++;
        this._sourcesVersion = payloadSourcesVersion();
        this._source = null;
        this.header = null;
        this.tree = [];
        this._bytes.clear();
        this._lastUsed.clear();
        this._density.clear();
        this._inFlight.clear();
        this._failed.clear();
        this._cachedPoints = 0;
        this.reads = 0;
        this.status = 'none';
        this.message = null;
        this.version++;
    }
}
