// The GI Volumes' baked occlusion maps at runtime: every `.cgao` the scene's volumes name (in the bake registry,
// like their probe bakes) decoded into ONE texture array, a page a layer, and each receiver given its rectangle
// (graphics/bake/occlusionAssignments.ts), which its per-object record carries to the static G-buffer
// (chunks/bakedOcclusion.wgsl). A receiver is found by node id and checked by signature: a node moved or edited
// since the bake keeps no map, and the volume reports it outdated.

import { Logger } from '../../../core/logger';
import type { Scene } from '../../../core/scene/scene';
import type { GIVolumeNode } from '../../../core/scene/nodes/giVolumeNode';
import type { ModelNode } from '../../../core/scene/nodes/modelNode';
import { Texture } from '../../texture';
import { GiBakeRegistry } from './giBakeRegistry';
import { BakedOcclusion } from '../../bake/occlusionAssignments';
import { decodeOcclusionBake, geometryKey, occlusionSignature, type OcclusionBake, type OcclusionEntry } from '../../bake/occlusionBakeFormat';
import { applyLightmapUnwrap } from '../../bake/lightmapUnwrapApply';
import type { Geometry } from '../../../core/geometry';
import { Model } from '../../model';

/** What one volume's bake did on the last assignment, for the inspector. */
export interface OcclusionStatus {
    /** Receivers wearing their map. */
    applied: number;
    /** Entries whose node is gone, or changed since the bake. */
    outdated: number;
    /** Pages the bake holds. */
    pages: number;
}

interface LoadedBake {
    volume: GIVolumeNode;
    bytes: Uint8Array;
    bake: OcclusionBake;
    /** Its first page's layer in the array. */
    layerBase: number;
}

/** Frames between re-checks of who wears which map (a node moved, one added or removed). */
const REASSIGN_FRAMES = 30;

export class OcclusionMaps {
    /** Every page of every bake, or null when the scene has none. */
    public texture: Texture | null = null;
    public readonly status = new Map<GIVolumeNode, OcclusionStatus>();

    private _bakes: LoadedBake[] = [];
    private _key = '';
    private _loading: Promise<void> | null = null;
    private readonly _decoded = new WeakMap<Uint8Array, OcclusionBake>();
    private _frame = 0;
    private _assignDue = false;
    private readonly _worn = new Set<ModelNode>();
    /** What was last said about each volume (see {@link _assign}). */
    private readonly _said = new WeakMap<GIVolumeNode, string>();
    /** Meshes re-indexed by a bake's unwrap, and the content keys of meshes checked against one. */
    private readonly _unwrapped = new WeakMap<Geometry, Geometry>();
    private readonly _keys = new WeakMap<Geometry, string>();

    /** Once a frame: load what the volumes name, and re-check the receivers every so often. */
    public update(scene: Scene): void {
        const volumes: GIVolumeNode[] = [];
        for (const v of scene.giVolumes) {
            const id = v.occlusion?.bakeId;
            if (v.enabled && v.occlusion?.enabled && id && GiBakeRegistry.has(id)) volumes.push(v);
        }
        // Keyed by the bytes themselves too: a re-bake registered under the same id is a new array.
        const key = volumes.map(v => `${v.id}:${v.occlusion.bakeId}:${this._bytesId(GiBakeRegistry.get(v.occlusion.bakeId)!)}`).join('|');
        if (key !== this._key && !this._loading) {
            this._key = key;
            this._loading = this._load(volumes).finally(() => { this._loading = null; });
        }
        if (this._assignDue || (this._frame++ % REASSIGN_FRAMES) === 0) {
            this._assignDue = false;
            this._assign(scene);
        }
    }

    private readonly _bytesIds = new WeakMap<Uint8Array, number>();
    private _nextBytesId = 1;

    private _bytesId(bytes: Uint8Array): number {
        let id = this._bytesIds.get(bytes);
        if (id === undefined) { id = this._nextBytesId++; this._bytesIds.set(bytes, id); }
        return id;
    }

    /** Decode the bakes and build the array; then assign on the next update. */
    private async _load(volumes: GIVolumeNode[]): Promise<void> {
        const loaded: LoadedBake[] = [];
        let pageSize = 0, layers = 0;
        for (const volume of volumes) {
            const bytes = GiBakeRegistry.get(volume.occlusion.bakeId)!;
            try {
                let bake = this._decoded.get(bytes);
                if (!bake) { bake = await decodeOcclusionBake(bytes); this._decoded.set(bytes, bake); }
                if (pageSize && bake.pageSize !== pageSize) {
                    Logger.warn(`GI volume '${volume.name}': its occlusion maps were baked at another page size; bake them again.`, 'Renderer');
                    continue;
                }
                pageSize = bake.pageSize;
                loaded.push({ volume, bytes, bake, layerBase: layers });
                layers += bake.pages;
            } catch (e) {
                Logger.warn(`GI volume '${volume.name}': its occlusion maps cannot be read (${(e as Error)?.message ?? e}).`, 'Renderer');
            }
        }
        this.texture?.delete();
        this.texture = null;
        if (layers > 0) {
            const texture = new Texture({ target: 'texture2DArray', format: 'r8unorm', mipMap: false, wrapping: 'clamp' });
            texture.createColorArray(pageSize, pageSize, layers, false);
            const pageBytes = pageSize * pageSize;
            for (const b of loaded)
                for (let p = 0; p < b.bake.pages; p++)
                    texture.writeLayer(b.layerBase + p, 0, 0, pageSize, pageSize, b.bake.data.subarray(p * pageBytes, (p + 1) * pageBytes));
            this.texture = texture;
        }
        this._bakes = loaded;
        this._assignDue = true;
    }

    /** Give every receiver its map (or take it away), counting what is outdated. */
    private _assign(scene: Scene): void {
        const byNode = new Map<string, { entry: OcclusionEntry; bake: LoadedBake }>();
        for (const b of this._bakes)
            for (const entry of b.bake.entries)
                if (!byNode.has(entry.node)) byNode.set(entry.node, { entry, bake: b });
        this.status.clear();
        for (const b of this._bakes) this.status.set(b.volume, { applied: 0, outdated: 0, pages: b.bake.pages });

        const seen = new Set<string>();
        const worn = new Set<ModelNode>();
        for (const node of scene.models) {
            const found = byNode.get(node.id);
            if (!found) continue;
            seen.add(node.id);
            const status = this.status.get(found.bake.volume)!;
            const { entry, bake } = found;
            // A mesh unwrapped for the bake: re-index it the same way first (once per mesh).
            if (!node.model.geometry.hasLightmapUVs && entry.unwrap !== undefined && node.model instanceof Model) {
                const source = node.model.geometry, unwrap = bake.bake.unwraps[entry.unwrap];
                let applied = this._unwrapped.get(source);
                if (!applied && unwrap) {
                    let key = this._keys.get(source);
                    if (key === undefined) { key = geometryKey(source.positions, source.indices); this._keys.set(source, key); }
                    if (key === unwrap.key) { applied = applyLightmapUnwrap(source, unwrap); this._unwrapped.set(source, applied); }
                }
                if (applied) node.model.setGeometry(applied);
            }
            const g = node.model.geometry;
            if (!g.hasLightmapUVs || occlusionSignature(node.worldTransform, g.vertexCount, g.indices.length, g.lightmapUVs) !== entry.signature) {
                status.outdated++;
                continue;
            }
            const ps = bake.bake.pageSize;
            BakedOcclusion.set(node, [entry.w / ps, entry.h / ps, entry.x / ps, entry.y / ps, bake.layerBase + entry.page + 1]);
            worn.add(node);
            status.applied++;
        }
        for (const [id, { bake }] of byNode) if (!seen.has(id)) this.status.get(bake.volume)!.outdated++;
        // Said when it changes (a bake loaded, a model moved), so a game's console shows what its bakes did.
        for (const [volume, st] of this.status) {
            const said = `${st.applied}/${st.outdated}`;
            if (this._said.get(volume) === said) continue;
            this._said.set(volume, said);
            const outdated = st.outdated ? `; ${st.outdated} outdated (moved or changed since the bake)` : '';
            (st.outdated ? Logger.warn : Logger.info).call(Logger, `GI volume '${volume.name}': occlusion maps on ${st.applied} models${outdated}`, 'Renderer');
        }
        for (const node of this._worn) if (!worn.has(node)) BakedOcclusion.set(node, null);
        this._worn.clear();
        for (const node of worn) this._worn.add(node);
    }

    /** Drop every map (a scene closing). */
    public releaseAll(): void {
        for (const node of this._worn) BakedOcclusion.set(node, null);
        this._worn.clear();
        this.texture?.delete();
        this.texture = null;
        this._bakes = [];
        this._key = '';
        this.status.clear();
    }
}
