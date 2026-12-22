// The GI Volumes' baked maps at runtime: every `.cgao` the scene's volumes name (in the bake registry, like their
// probe bakes) decoded into texture arrays, a page a layer -- the occlusion pages into one (r8), the lighting pages
// into another (rgba16f) -- and each receiver given its rectangles (graphics/bake/occlusionAssignments.ts), which its
// per-object record carries to the static G-buffer (chunks/bakedOcclusion.wgsl, chunks/bakedLighting.wgsl).
// A receiver is found by node id and checked by signature: a node moved or edited since the bake keeps no map, and
// the volume reports it outdated.
//
// BAKED LIGHT holds only for the light it was baked with (`lighting.light`): every frame each bake's is compared
// with the scene's (render/gi/giJobs.ts bakedLightMatches), and when they part the receivers drop the baked light at
// once -- the volume's probes light them as before -- and take it back when they agree again.

import { Logger } from '../../../core/logger';
import type { Scene } from '../../../core/scene/scene';
import type { GIVolumeNode } from '../../../core/scene/nodes/giVolumeNode';
import type { ModelNode } from '../../../core/scene/nodes/modelNode';
import { Texture } from '../../texture';
import { device } from '../../rhi/deviceHandle';
import { halfToFloat } from '../../../core/math';
import { GiBakeRegistry } from './giBakeRegistry';
import { BakedOcclusion } from '../../bake/occlusionAssignments';
import {
    decodeOcclusionBake, geometryKey, occlusionSignature, type OcclusionBake, type OcclusionEntry,
} from '../../bake/occlusionBakeFormat';
import { applyLightmapUnwrap } from '../../bake/lightmapUnwrapApply';
import { bakedLightMatches, type GiLightInputs } from './giJobs';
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
    /** Receivers wearing baked light. */
    lit: number;
    /** The bake has lighting maps. */
    hasLighting: boolean;
    /** The scene's light is no longer the one the lighting was baked with: the probes light its receivers. */
    lightingChanged: boolean;
}

interface LoadedBake {
    volume: GIVolumeNode;
    bytes: Uint8Array;
    bake: OcclusionBake;
    /** Its first page's layer in the occlusion array. */
    layerBase: number;
    /** Its first lighting page's layer in the lighting array, or -1 without lighting. */
    lightBase: number;
    /** Whether its baked light matches the scene's (last checked). */
    lightValid: boolean;
}

/** Frames between re-checks of who wears which map (a node moved, one added or removed). */
const REASSIGN_FRAMES = 30;

export class OcclusionMaps {
    /** Every occlusion page of every bake, or null when the scene has none. */
    public texture: Texture | null = null;
    /** Every lighting page of every bake, or null when no bake has lighting. */
    public lightTexture: Texture | null = null;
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

    /**
     * Once a frame: load what the volumes name, check every lighting bake against the scene's light (`light`, the
     * GI's inputs now; null skips the check) within `sunThreshold` degrees of sun, and re-check the receivers
     * every so often -- at once when a bake's light came right or went wrong.
     */
    public update(scene: Scene, light: GiLightInputs | null = null, sunThreshold = 5): void {
        const volumes: GIVolumeNode[] = [];
        for (const v of scene.giVolumes) {
            const id = v.occlusion?.bakeId;
            if (v.enabled && (v.occlusion?.enabled || v.occlusion?.indirectEnabled) && id && GiBakeRegistry.has(id)) volumes.push(v);
        }
        // Keyed by the bytes themselves too: a re-bake registered under the same id is a new array.
        const key = volumes.map(v => `${v.id}:${v.occlusion.bakeId}:${this._bytesId(GiBakeRegistry.get(v.occlusion.bakeId)!)}`).join('|');
        if (key !== this._key && !this._loading) {
            this._key = key;
            this._loading = this._load(volumes).finally(() => { this._loading = null; });
        }
        if (light) {
            for (const b of this._bakes) {
                if (!b.bake.lighting) continue;
                const valid = bakedLightMatches(b.bake.lighting.light, light, sunThreshold);
                if (valid !== b.lightValid) { b.lightValid = valid; this._assignDue = true; }
            }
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

    /** Decode the bakes and build the arrays; then assign on the next update. */
    private async _load(volumes: GIVolumeNode[]): Promise<void> {
        const loaded: LoadedBake[] = [];
        let pageSize = 0, layers = 0, lightPageSize = 0, lightLayers = 0;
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
                let lightBase = -1;
                const lit = bake.lighting;
                if (lit && lit.pages > 0 && (!lightPageSize || lit.pageSize === lightPageSize)) {
                    lightPageSize = lit.pageSize;
                    lightBase = lightLayers;
                    lightLayers += lit.pages;
                }
                // Valid until the first check says otherwise: an application without GI still wears its baked light.
                loaded.push({ volume, bytes, bake, layerBase: layers, lightBase, lightValid: true });
                layers += bake.pages;
            } catch (e) {
                Logger.warn(`GI volume '${volume.name}': its occlusion maps cannot be read (${(e as Error)?.message ?? e}).`, 'Renderer');
            }
        }
        this.texture?.delete();
        this.texture = null;
        this.lightTexture?.delete();
        this.lightTexture = null;
        if (layers > 0) {
            const texture = new Texture({ target: 'texture2DArray', format: 'r8unorm', mipMap: false, wrapping: 'clamp' });
            texture.createColorArray(pageSize, pageSize, layers, false);
            const pageBytes = pageSize * pageSize;
            for (const b of loaded)
                for (let p = 0; p < b.bake.pages; p++)
                    texture.writeLayer(b.layerBase + p, 0, 0, pageSize, pageSize, b.bake.data.subarray(p * pageBytes, (p + 1) * pageBytes));
            this.texture = texture;
        }
        if (lightLayers > 0) {
            const texture = new Texture({ target: 'texture2DArray', format: 'rgba16float', mipMap: false, wrapping: 'clamp' } as any);
            texture.createColorArray(lightPageSize, lightPageSize, lightLayers, false);
            const texels = lightPageSize * lightPageSize;
            // rgb halves -> rgba: halves on WebGPU, floats on WebGL2 (which converts them itself).
            const floats = device.capabilities.conventions.writeTextureConvertsFloatToHalf;
            const page = floats ? new Float32Array(texels * 4) : new Uint16Array(texels * 4);
            for (const b of loaded) {
                const lit = b.bake.lighting;
                if (!lit || b.lightBase < 0) continue;
                for (let p = 0; p < lit.pages; p++) {
                    const src = lit.data.subarray(p * texels * 3, (p + 1) * texels * 3);
                    for (let t = 0; t < texels; t++) {
                        if (floats) {
                            page[t * 4] = halfToFloat(src[t * 3]); page[t * 4 + 1] = halfToFloat(src[t * 3 + 1]);
                            page[t * 4 + 2] = halfToFloat(src[t * 3 + 2]); page[t * 4 + 3] = 1;
                        } else {
                            page[t * 4] = src[t * 3]; page[t * 4 + 1] = src[t * 3 + 1]; page[t * 4 + 2] = src[t * 3 + 2]; page[t * 4 + 3] = 0x3c00;
                        }
                    }
                    device.writeTexture(texture.rhiTexture, page, lightPageSize, lightPageSize, 0, b.lightBase + p, 0, 0);
                }
            }
            this.lightTexture = texture;
        }
        this._bakes = loaded;
        this._assignDue = true;
    }

    /** Give every receiver its maps (or take them away), counting what is outdated. */
    private _assign(scene: Scene): void {
        const byNode = new Map<string, { entry: OcclusionEntry; bake: LoadedBake }>();
        for (const b of this._bakes)
            for (const entry of b.bake.entries)
                if (!byNode.has(entry.node)) byNode.set(entry.node, { entry, bake: b });
        this.status.clear();
        for (const b of this._bakes) {
            this.status.set(b.volume, {
                applied: 0, outdated: 0, pages: b.bake.pages, lit: 0, hasLighting: !!b.bake.lighting,
                lightingChanged: !!b.bake.lighting && !b.lightValid,
            });
        }

        const seen = new Set<string>();
        const worn = new Set<ModelNode>();
        const record = new Float32Array(9);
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
                if (applied) node.model.setGeometry(applied, node.model.shape);
            }
            const g = node.model.geometry;
            if (!g.hasLightmapUVs || occlusionSignature(node.worldTransform, g.vertexCount, g.indices.length, g.lightmapUVs) !== entry.signature) {
                status.outdated++;
                continue;
            }
            const volume = bake.volume;
            record.fill(0);
            if (volume.occlusion.enabled && this.texture) {
                const ps = bake.bake.pageSize;
                record[0] = entry.w / ps; record[1] = entry.h / ps; record[2] = entry.x / ps; record[3] = entry.y / ps;
                record[4] = bake.layerBase + entry.page + 1;
            }
            const lit = bake.bake.lighting;
            if (lit && entry.light && bake.lightBase >= 0 && bake.lightValid && volume.occlusion.indirectEnabled && this.lightTexture) {
                const ps = bake.bake.pageSize;
                // The lighting's scale IS the occlusion's: its map and its page are both LIGHTING_RATIO times smaller.
                record[0] = entry.w / ps; record[1] = entry.h / ps;
                record[5] = entry.light.x / lit.pageSize; record[6] = entry.light.y / lit.pageSize;
                record[7] = bake.lightBase + entry.light.page + 1;
                record[8] = Math.max(1e-6, volume.intensity);
                status.lit++;
            }
            if (record[4] === 0 && record[7] === 0) continue;
            BakedOcclusion.set(node, record);
            worn.add(node);
            if (record[4] > 0) status.applied++;
        }
        for (const [id, { bake }] of byNode) if (!seen.has(id)) this.status.get(bake.volume)!.outdated++;
        // Said when it changes (a bake loaded, a model moved, the light), so an application's console shows what its
        // bakes did.
        for (const [volume, st] of this.status) {
            const said = `${st.applied}/${st.outdated}/${st.lit}/${st.lightingChanged}`;
            if (this._said.get(volume) === said) continue;
            this._said.set(volume, said);
            const outdated = st.outdated ? `; ${st.outdated} outdated (moved or changed since the bake)` : '';
            const light = st.hasLighting
                ? (st.lightingChanged ? '; the light changed since its lighting bake: the probes light them' : `; baked light on ${st.lit}`)
                : '';
            (st.outdated ? Logger.warn : Logger.info).call(Logger, `GI volume '${volume.name}': occlusion maps on ${st.applied} models${outdated}${light}`, 'Renderer');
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
        this.lightTexture?.delete();
        this.lightTexture = null;
        this._bakes = [];
        this._key = '';
        this.status.clear();
    }
}
