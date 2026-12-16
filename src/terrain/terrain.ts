import { PhysicsBody } from '../physics/physicsBody';
import type { PhysicsSystem } from '../physics/physicsSystem';
import { vec3 } from 'gl-matrix';
import { v4 as uuidv4 } from 'uuid';
import { Geometry } from '../core/geometry';
import { bytesToBase64, base64ToBytes } from '../core/base64';
import { Model } from '../graphics/model';
import { Material, TerrainMaterial, TerrainFoliageRule, foliageRuleKey } from '../graphics/material';
import { imageToArray } from '../graphics/imageLoad';
import { Logger } from '../core/logger';
import { deferParseWork } from '../core/scene/parseWork';
import { authoring } from '../core/eventBus';
import { FoliageLayer, MAX_INSTANCES, foliageDensityScale, foliageEffectiveCull } from './foliage';
import { hash01, seededRandom } from '../core/math';
import { TerrainLayerStack, defaultMaskResolution, legacyAlbedoMaterial, type TerrainLayerWeights } from './terrainLayerStack';
import { deriveSurface, legacyAutoRule, type SurfaceMaterialLike } from './terrainLayers';
import { DEFAULT_TERRAIN_LAYER_TEXTURE_SIZE } from './terrainSurfaceArrays';
import { applySculpt, readRegion, writeRegion, type BrushSpec, type SculptParams, type GridRegion } from './sculpt';
import type { MaskRegion } from './terrainMasks';
import { DEFAULT_FOLIAGE_DENSITY } from '../graphics/material';
import { FoliageColliderField, FoliageColliderSettings, DEFAULT_FOLIAGE_COLLIDERS } from './foliageColliders';
import { decodeSparseDelta, encodeSparseDelta, gridDifference, maskPlusDelta, type SparseDelta, type TerrainGeometryLink } from './terrainLink';

/** Ceiling on candidate points a single brush application may try, so a wide brush at grass density
 *  can't stall the pointer handler. Whole-terrain generation is not capped (it is an explicit action). */
const MAX_SCATTER_PER_CALL = 20000;

/** What a whole-terrain foliage regeneration actually did, so Studio can report it. */
export interface FoliageGenerateResult {
    /** Instances placed. */
    placed: number;
    /** Distinct foliage layers that received at least one instance. */
    layers: number;
    /** Instances destroyed by the wipe that precedes a regeneration. */
    cleared: number;
    /** Why nothing (or not everything) was placed. Absent on a clean full run. */
    reason?: 'no-rules' | 'no-coverage' | 'clipped';
}

/** One paintable terrain material layer (splat channel 0..3). */
export interface TerrainLayer {
    /** Derived albedo texture id (TextureManager) or null. */
    albedoId: string | null;
    /** Derived ambient-occlusion id or null (r = occlusion). Packed into the ALBEDO map's alpha. */
    aoId: string | null;
    /** Derived normal-map id or null. */
    normalId: string | null;
    /** Derived height map id or null (r = height 0..1). Packed into the normal map's alpha. */
    heightId: string | null;
    /** Parallax depth for the height map, in the layer's tiled uv. Same units a PBR material uses. */
    dispScale: number;
    /** The height map is a DEPTH map (white = deep). */
    invertHeight: boolean;
    /** Height-aware blend sharpness (0 = linear splat blend). */
    heightBlend: number;
    /** Albedo tint / base color (multiplies the albedo texture). */
    color: number[];
    metallic: number;
    roughness: number;
    /** UV repeat across the whole terrain. */
    tiling: number;
    /** Enable automatic height/slope masking for this layer. */
    auto: boolean;
    /** World-Y band the layer is visible in (auto blend). */
    hRange: [number, number];
    /** Slope band (0 flat .. 1 vertical) the layer is visible in (auto blend). */
    sRange: [number, number];
    /** Assigned terrain material (surface + foliage rules), if any. */
    material: TerrainMaterial | null;
    /** Terrain-material asset id (for scene serialize + edit-propagation). */
    materialId: string | null;
    /** @deprecated Legacy plain-albedo id; accepted by setLayer for back-compat with old scenes. */
    textureId?: string | null;
}

export type PaintBrush = { radius: number; strength: number; falloff: number; layer: number };

export type SculptMode = 'raise' | 'lower' | 'smooth' | 'flatten';

export interface SculptBrush {
    /** Brush radius in world units. */
    radius: number;
    /** Height change per second at the brush centre (world units). */
    strength: number;
    /** 0 = hard edge, 1 = fully feathered falloff. */
    falloff: number;
    mode: SculptMode;
    /** Target height for the 'flatten' mode (terrain-local Y). */
    flattenHeight?: number;
}

export interface TerrainConfig {
    /** World size of one side of the (square) terrain. */
    size?: number;
    /** Number of vertices per side (resolution). Heightfield is resolution x resolution. */
    resolution?: number;
    /** Quads per side of each render chunk (keeps each chunk under the 65k Uint16 index limit). */
    chunkQuads?: number;
    /**
     * Texels per side of the paint masks. Independent of `resolution`: a road wants a finer mask than
     * the ground wants vertices. Defaults to twice the height grid, capped at 1024.
     */
    maskResolution?: number;
}

/**
 * Smallest usable tiling. Mirrors `TILING_EPSILON` in chunks/terrainLayers.wgsl, where a layer's
 * `log2(tiling)` mip shift and its `dispScale / tiling` depth conversion both divide by it.
 */
export const TILING_EPSILON = 0.01;

/**
 * TERRAIN LAYER RELIEF IS OFF.
 *
 * Turned off deliberately, not broken and not half-removed. A terrain layer's height map still loads,
 * still packs into `u_normal{i}`'s alpha, and still drives the height-aware blend (`u_heightBlend{i}`) —
 * only the parallax march is suppressed, by writing a depth of zero in `_writeLayerUniforms`. That is
 * the single switch: `marchTerrain` early-returns on a zero depth, so the ray, the self-shadow and the
 * per-step fetches all stop with it, and nothing else in the pipeline changes.
 *
 * Why a flag rather than a deletion: the feature is being deferred, not abandoned. It has been through
 * a vertex bake, a geometry/march split and a full-map march, and each rewrite cost more than it
 * returned; the code that survives here is the version that is at least self-consistent, and flipping
 * this back to `true` is the whole of re-enabling it. Studio hides the authoring controls behind
 * the same decision — see `MaterialEditor`'s height section — so nothing is exposed that does nothing.
 *
 * Not a runtime setting on purpose. A per-terrain toggle would mean saving it, migrating it and
 * supporting both paths, which is the cost this exists to avoid.
 */
export const TERRAIN_RELIEF_ENABLED = false;

/**
 * A smooth 0..1 window over `range`, with `edge` of feather at each end — the auto height/slope mask.
 *
 * The CPU twin of `band()` in chunks/terrainLayers.wgsl. The two used to have to agree exactly, because
 * a vertex bake resolved the same masked weights the shader shaded with and would otherwise displace
 * ground the shader drew bare. There is no bake now, so the shader is the only consumer that matters;
 * this stays for callers that want to predict a layer's coverage without rendering it.
 */
export function band(range: readonly number[], v: number, edge: number): number {
    const lo = range[0], hi = range[1];
    if (hi <= lo) return 0;
    const e = Math.max(edge, 1e-6);
    return Math.min(Math.max((v - lo) / e, 0), 1) * Math.min(Math.max((hi - v) / e, 0), 1);
}

/**
 * A copy of a landscape material that SHARES its foliage rules. `parse(serialize())` alone would drop the
 * rules' baked prototype geometry (serialize strips what a model id can rebuild), and nothing on this
 * side can rebuild it.
 */
function copyTerrainMaterial(tm: TerrainMaterial): TerrainMaterial {
    const copy = TerrainMaterial.parse(tm.serialize());
    copy.foliageInclude = tm.foliageInclude;
    // The per-surface lists carry baked geometry too (see TerrainMaterialSlot.foliageInclude).
    copy.groundFoliageInclude = tm.groundFoliageInclude;
    copy.slots.forEach((s, i) => { if (tm.slots[i]?.foliageInclude) s.foliageInclude = tm.slots[i].foliageInclude; });
    return copy;
}

/** One render tile of the terrain: a Model whose geometry Y is driven by the shared height field. */
export interface TerrainChunk {
    model: Model;
    /** Inclusive global grid column/row range this chunk covers. */
    c0: number; r0: number; c1: number; r1: number;
    /** Marked when its geometry has been re-deformed and needs a GPU re-upload. */
    dirty: boolean;
    /** Terrain-local Y extent of this chunk (its AABB, kept in sync with the heights). */
    minY: number; maxY: number;
    /** Detail level currently selected for this chunk (0 = full). */
    lod: number;
    /** Vertex steps of the coarse index buffers currently uploaded, or null if none are. */
    lodSteps: [number, number] | null;
    /** The `LandscapeNode.updateLod` stamp this chunk last got its level under; -1 before the first. */
    lodStamp: number;
}

/** Distance-based terrain LOD configuration (owned by the Renderer, applied per chunk per frame). */
export interface TerrainLodSettings {
    enabled: boolean;
    /** World distance past which a chunk drops to level 1 / level 2. */
    distance1: number;
    distance2: number;
    /** Vertex step of level 1 / level 2 (2, 4 or 8): triangles scale by 1/step². */
    step1: number;
    step2: number;
}

const ATTRIBUTES = ['position', 'normal', 'uv', 'tangent', 'bitangent'];

function resolveConfig(c: TerrainConfig): Required<TerrainConfig> {
    const resolution = Math.max(2, Math.floor(c.resolution ?? 129));
    return {
        size: c.size ?? 200,
        resolution,
        chunkQuads: Math.max(4, Math.floor(c.chunkQuads ?? 32)),
        maskResolution: Math.max(16, Math.min(4096, Math.floor(c.maskResolution ?? defaultMaskResolution(resolution)))),
    };
}

/**
 * Heightfield terrain: heights + physics + render chunks, independent of the scene graph. Owned by a
 * LandscapeNode which wraps each chunk Model in a child ModelNode. One static cannon-es Heightfield
 * body provides walkable collision, rebuilt on demand rather than every frame.
 *
 * Assumes the owning node has identity rotation and scale, so terrain-local space differs from world
 * space only by the node's translation.
 */
export class Terrain {
    private _cfg: Required<TerrainConfig>;
    private _R: number;              // vertices per side
    private _element: number;        // world spacing between samples
    private _heights: Float32Array;  // row-major [r * R + c]
    private _heightsVersion = 0;
    private _chunks: TerrainChunk[] = [];
    private _material: Material;

    private _physics: PhysicsSystem | null = null;
    private _body: PhysicsBody | null = null;
    private _bodyDirty = false;
    private _lastBodyBuild = 0;       // throttles heightfield rebuilds during a sculpt drag
    private _origin = vec3.create();  // node world position, terrain centre
    private _disposed = false;        // dispose() is called repeatedly for a markForRemoval landscape
    /** Pooled static colliders for nearby collidable foliage instances; created on first use. */
    private _colliders: FoliageColliderField | null = null;
    /** Activation policy for {@link _colliders}. Serialized with the terrain. */
    public foliageColliders: FoliageColliderSettings = { ...DEFAULT_FOLIAGE_COLLIDERS };

    // The layer stack: a base material and paint layers over it, with their masks and GPU arrays.
    private _stack: TerrainLayerStack;
    private _foliage: FoliageLayer[] = [];
    // Runtime foliage layers created on demand for material-driven scatter, keyed by the rule's STABLE
    // key (see foliageRuleKey) — not its name, which the user can change at any time.
    private _foliageByKey: Map<string, FoliageLayer> = new Map();
    /** The Landscape Geometry asset this landscape follows, and the shape its own edits are measured from (terrainLink.ts). */
    private _link: TerrainGeometryLink | null = null;
    /** The link as `serialize` last wrote it, by what it was computed from. */
    private _linkJson: { key: string; json: any } | null = null;

    /**
     * `heights` is for {@link Terrain.deserialize}: the height grid, `resolution`² floats, decoded before building, so
     * the chunks are built once from the real surface rather than flat and then rewritten.
     */
    constructor(config: TerrainConfig = {}, material?: Material, heights?: Float32Array) {
        this._cfg = resolveConfig(config);
        this._R = this._cfg.resolution;
        this._element = this._cfg.size / (this._R - 1);
        this._heights = heights && heights.length === this._R * this._R ? heights : new Float32Array(this._R * this._R);
        this._material = material ?? Material.Terrain({ baseColor: [0.38, 0.5, 0.28] }, { side: 'front' });
        // CPU only until the renderer's first sync: the mask texture and the layer arrays are allocated
        // there, so a Terrain built headless (tests, the publish pipeline) never touches the device.
        this._stack = new TerrainLayerStack(this._cfg.size, this._cfg.maskResolution);

        this._buildChunks();
    }

    public get config(): Required<TerrainConfig> { return this._cfg; }
    public get chunks(): TerrainChunk[] { return this._chunks; }
    public get heights(): Float32Array { return this._heights; }
    /**
     * Bumped whenever the heights change after construction (sculpt, resample, import), alongside the
     * physics rebuild flag. What derived height data keys on — the renderer's occluder mesh.
     */
    public get heightsVersion(): number { return this._heightsVersion; }
    public get resolution(): number { return this._R; }
    public get size(): number { return this._cfg.size; }
    public get elementSize(): number { return this._element; }
    public set material(m: Material) {
        this._material = m;
        for (const ch of this._chunks) ch.model.material = m;
    }
    public get material(): Material { return this._material; }
    /** World position of the terrain centre (the owning LandscapeNode's world position). */
    public get origin(): vec3 { return this._origin; }
    /** @deprecated There is no splat any more; the paint masks have a resolution of their own. */
    public get splatResolution(): number { return this._stack.maskResolution; }
    public get maskResolution(): number { return this._stack.maskResolution; }
    public setOrigin(worldPos: vec3): void { vec3.copy(this._origin, worldPos); }

    // --- the vertex grid ------------------------------------------------------------------------
    //
    // Four functions have always shared one convention: `cols = c1 - c0`, `stride = cols + 1`, row-major
    // with inclusive endpoints, and chunk vertex `k` at local `(i, j)` being height-grid cell
    // `(c0 + i, r0 + j)`. There was briefly a render-density multiplier that broke that one-to-one
    // mapping; it existed to buy vertices for the displacement bake and went with it.

    /** A chunk's vertex extents — one vertex per height-grid point. */
    private _chunkSpan(chunk: TerrainChunk): { cols: number; rows: number; stride: number } {
        const cols = chunk.c1 - chunk.c0, rows = chunk.r1 - chunk.r0;
        return { cols, rows, stride: cols + 1 };
    }

    // --- height sampling ----------------------------------------------------------------------

    /** Bilinear height at terrain-local (x, z). Returns 0 outside the terrain footprint. */
    public heightAt(localX: number, localZ: number): number {
        const half = this._cfg.size / 2;
        const gx = (localX + half) / this._element;
        const gz = (localZ + half) / this._element;
        if (gx < 0 || gz < 0 || gx > this._R - 1 || gz > this._R - 1) return 0;
        const c0 = Math.floor(gx), r0 = Math.floor(gz);
        const c1 = Math.min(c0 + 1, this._R - 1), r1 = Math.min(r0 + 1, this._R - 1);
        const fx = gx - c0, fz = gz - r0;
        const R = this._R;
        const h00 = this._heights[r0 * R + c0], h10 = this._heights[r0 * R + c1];
        const h01 = this._heights[r1 * R + c0], h11 = this._heights[r1 * R + c1];
        const a = h00 + (h10 - h00) * fx;
        const b = h01 + (h11 - h01) * fx;
        return a + (b - a) * fz;
    }

    /**
     * Bilinear SCULPTED height at a fractional grid coordinate. `heightAt` in grid space rather than
     * terrain-local space, and clamped rather than returning 0 outside — a chunk's last vertex sits
     * exactly on `R - 1`, and a border that fell to zero would tear the terrain along its own edge.
     */
    private _baseAt(gx: number, gz: number): number { return this._bilinearAt(this._heights, gx, gz); }

    /** Bilinear read of any grid-resolution field at a fractional grid coordinate, clamped at the border. */
    private _bilinearAt(h: Float32Array, gx: number, gz: number): number {
        const R = this._R;
        const x = Math.min(Math.max(gx, 0), R - 1), z = Math.min(Math.max(gz, 0), R - 1);
        const c0 = Math.floor(x), r0 = Math.floor(z);
        const c1 = Math.min(c0 + 1, R - 1), r1 = Math.min(r0 + 1, R - 1);
        const fx = x - c0, fz = z - r0;
        const a = h[r0 * R + c0] + (h[r0 * R + c1] - h[r0 * R + c0]) * fx;
        const b = h[r1 * R + c0] + (h[r1 * R + c1] - h[r1 * R + c0]) * fx;
        return a + (b - a) * fz;
    }

    /**
     * Surface normal at a fractional grid coordinate, from central differences over the DISPLACED
     * surface at one vertex spacing.
     *
     * Separate from `_normalAt` rather than replacing it. `_normalAt` differences the grid array
     * directly with clamped neighbours, which is both cheaper and exactly what density 1 has always
     * done — and keeping it means the default terrain is bit-identical. This variant only runs when
     * there are vertices between grid points, where rounding to the nearest cell would give every
     * `density x density` block one normal and shade the terrain in facets.
     */
    private _normalAtGrid(gx: number, gz: number, at: (x: number, z: number) => number,
                          out: [number, number, number], density: number): void {
        const step = 1 / density;
        const e = this._element * step;
        const dhx = (at(gx + step, gz) - at(gx - step, gz)) / (2 * e);
        const dhz = (at(gx, gz + step) - at(gx, gz - step)) / (2 * e);
        const nx = -dhx, ny = 1, nz = -dhz;
        const len = Math.hypot(nx, ny, nz) || 1;
        out[0] = nx / len; out[1] = ny / len; out[2] = nz / len;
    }

    /** Analytic (seamless) surface normal at grid indices via central differences. */
    private _normalAt(c: number, r: number, out: [number, number, number]): void {
        const R = this._R, e = this._element;
        const cl = Math.max(0, c - 1), cr = Math.min(R - 1, c + 1);
        const rd = Math.max(0, r - 1), ru = Math.min(R - 1, r + 1);
        const h = this._heights;
        const dhx = (h[r * R + cr] - h[r * R + cl]) / ((cr - cl) * e || e);
        const dhz = (h[ru * R + c] - h[rd * R + c]) / ((ru - rd) * e || e);
        const nx = -dhx, ny = 1, nz = -dhz;
        const len = Math.hypot(nx, ny, nz) || 1;
        out[0] = nx / len; out[1] = ny / len; out[2] = nz / len;
    }

    // --- chunk geometry -----------------------------------------------------------------------

    private _buildChunks(): void {
        this._chunks = [];
        const quads = this._R - 1;
        const step = this._cfg.chunkQuads;
        for (let r0 = 0; r0 < quads; r0 += step) {
            for (let c0 = 0; c0 < quads; c0 += step) {
                const c1 = Math.min(c0 + step, quads);
                const r1 = Math.min(r0 + step, quads);
                const chunk: TerrainChunk = {
                    model: new Model(new Geometry(), this._material),
                    c0, r0, c1, r1, dirty: false,
                    minY: 0, maxY: 0, lod: 0, lodSteps: null, lodStamp: -1,
                };
                // Building a chunk's geometry is most of what loading a large landscape costs: inside a scene's parse
                // it is left for once the tree is built (a preloaded scene's, a few chunks a frame), the chunk empty
                // until then; anywhere else, now. The terrain owns its chunks' models, so it may swap their geometry.
                deferParseWork(() => {
                    const geometry = this._allocChunkGeometry(c0, r0, c1, r1);
                    chunk.model.setGeometry(geometry);
                    this._fillChunkGeometry(chunk);
                    this._updateChunkBounds(chunk);
                });
                this._chunks.push(chunk);
            }
        }
    }

    /**
     * A chunk geometry spanning global grid cols [c0..c1], rows [r0..r1] (vertices inclusive): its flat typed arrays,
     * allocated and empty. `_fillChunkGeometry` writes them. Typed arrays rather than one small array per vertex: on
     * a large landscape those were millions, and flattening them (and collecting them) was most of the time a scene
     * with one took to load.
     */
    private _allocChunkGeometry(c0: number, r0: number, c1: number, r1: number): Geometry {
        const count = (c1 - c0 + 1) * (r1 - r0 + 1);
        return new Geometry(new Float32Array(count * 3), new Float32Array(count * 3), new Float32Array(count * 2),
            new Float32Array(count * 3), new Float32Array(count * 3), new Uint32Array((c1 - c0) * (r1 - r0) * 6));
    }

    /** Write a chunk's vertices (from the current heights) and triangles into the arrays `_allocChunkGeometry` made. */
    private _fillChunkGeometry(chunk: TerrainChunk): void {
        const g = chunk.model.geometry;
        const { c0, r0, c1, r1 } = chunk;
        const half = this._cfg.size / 2, e = this._element, R = this._R;
        const cols = c1 - c0, rows = r1 - r0;
        const positions = g.positions, normals = g.normals, uvs = g.uvs, tangents = g.tangents, bitangents = g.bitangents;
        const n: [number, number, number] = [0, 1, 0];

        // One vertex per height-grid point. A `density` multiplier used to subdivide this span so a
        // layer's height map could be evaluated between grid points and carried as real geometry; with
        // the bake gone the extra vertices carry no information a bilinear subdivision would not.
        let v = 0;
        for (let j = 0; j <= rows; j++) {
            const gz = r0 + j;
            for (let i = 0; i <= cols; i++, v++) {
                const gx = c0 + i;
                const v3 = v * 3, v2 = v * 2;
                positions[v3] = -half + gx * e;
                positions[v3 + 1] = this._baseAt(gx, gz);
                positions[v3 + 2] = -half + gz * e;
                this._normalAt(gx, gz, n);
                normals[v3] = n[0]; normals[v3 + 1] = n[1]; normals[v3 + 2] = n[2];
                uvs[v2] = gx / (R - 1); uvs[v2 + 1] = gz / (R - 1);
                // UVs are axis-aligned (u -> +X, v -> +Z), so the tangent frame is constant. Must be
                // supplied explicitly: Geometry._calculateTangents mis-aligns tangents on indexed meshes.
                //
                // MINUS Z, and the sign is decidable only once the chart's handedness is stated. This
                // chart is LEFT-handed: `dP/du = +X`, `dP/dv = +Z`, `N = +Y`, so `dP/du x dP/dv = -N`.
                // `chunks/modelVarying.wgsl` negates the bitangent unconditionally, for the convention
                // mesh importers produce — so passing +Z landed `tbn[1]` on `-dP/dv`, and `addLayer`'s
                // plain `*2-1` normal decode then drove the shading normal AGAINST the direction v
                // increases. That is the green-channel flip: it renders every bump as a dent, in place,
                // wherever the normal map carries the relief rather than the vertices.
                //
                // Passing -Z makes the negation produce `B = +Z = dP/dv`, so the normal map finally
                // agrees with the chart AND with the height field the bake displaces by. `parallaxFrame`
                // is unaffected either way — it derives its own basis from `dpdx(fragPos)`.
                tangents[v3] = 1;
                bitangents[v3 + 2] = -1;
            }
        }
        const stride = cols + 1;
        const indices = g.indices;
        let k = 0;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const tl = r * stride + c, tr = tl + 1;
                const bl = (r + 1) * stride + c, br = bl + 1;
                indices[k++] = tl; indices[k++] = bl; indices[k++] = tr;
                indices[k++] = tr; indices[k++] = bl; indices[k++] = br;
            }
        }
        // Nothing should have measured it empty, but a cached box or sphere of zeros would cull the chunk for good.
        g.invalidateBounds();
    }





    /** Rewrite a chunk geometry's Y + normals in place from the current heights and flag it dirty. */
    private _refreshChunkGeometry(chunk: TerrainChunk): void {
        const g = chunk.model.geometry;
        const positions = g.positions, normals = g.normals;
        const R = this._R;
        const n: [number, number, number] = [0, 1, 0];
        let i = 0;

        // One vertex per height-grid point, straight off the sculpted field. This used to fork: a
        // density-1 fast path reading a baked `_renderHeights`, and a dense path that evaluated a
        // layer's height map BETWEEN grid points so the extra vertices carried an octave of it as real
        // geometry. Both are gone with the bake — terrain's shape is what was sculpted, and a layer's
        // relief is marched per fragment like any other material's.
        for (let r = chunk.r0; r <= chunk.r1; r++) {
            for (let c = chunk.c0; c <= chunk.c1; c++) {
                const i3 = i * 3;
                positions[i3 + 1] = this._heights[r * R + c];
                this._normalAt(c, r, n);
                normals[i3] = n[0]; normals[i3 + 1] = n[1]; normals[i3 + 2] = n[2];
                i++;
            }
        }

        this._updateChunkBounds(chunk);
        // `_updateChunkBounds` only feeds terrain LOD; the geometry's own cached bounding sphere/box
        // (and BVH) drive frustum culling and picking, and the loop above moved every vertex under it.
        g.invalidateBounds();
        chunk.dirty = true;
    }

    /** Refresh a chunk's terrain-local Y extent from the height grid (the Y half of its LOD-distance AABB). */
    private _updateChunkBounds(chunk: TerrainChunk): void {
        const R = this._R;
        let min = Infinity, max = -Infinity;
        for (let r = chunk.r0; r <= chunk.r1; r++) {
            for (let c = chunk.c0; c <= chunk.c1; c++) {
                const h = this._heights[r * R + c];
                if (h < min) min = h;
                if (h > max) max = h;
            }
        }
        chunk.minY = isFinite(min) ? min : 0;
        chunk.maxY = isFinite(max) ? max : 0;

        // No inflation. There used to be one here, because a displaced layer moved vertices above and
        // below the sculpted field — including BETWEEN grid points, which the loop above cannot see.
        // The drawn surface is the sculpted one again, so these bounds are exact.
    }

    private _markRegionDirty(cMin: number, rMin: number, cMax: number, rMax: number): void {
        for (const ch of this._chunks) {
            if (ch.c1 < cMin || ch.c0 > cMax || ch.r1 < rMin || ch.r0 > rMax) continue;
            this._refreshChunkGeometry(ch);
        }
        this._bodyDirty = true;
        this._heightsVersion++;
    }

    // --- level of detail ----------------------------------------------------------------------

    /**
     * Coarse index set for a chunk at the given vertex `step` (2/4/8), over the chunk's UNCHANGED
     * full-resolution vertex buffer: an LOD level decimates the triangulation, never the vertices.
     * The border ring stays at full resolution and is fan-stitched to the decimated interior, so
     * neighbours at different levels always agree on their shared edge without any bookkeeping.
     */
    public buildLodIndices(chunk: TerrainChunk, step: number): number[] {
        const { cols, rows, stride } = this._chunkSpan(chunk);
        // NOT scaled by the density, and that multiply was destroying the relief this whole feature
        // exists to produce.
        //
        // It made sense while density fell with distance: a LOD-1 chunk was BUILT at half the density,
        // so the index step had to scale for a level to mean the same visual decimation. Density is
        // uniform across the terrain now, so scaling multiplies a step that is already correct — at
        // density 4 the renderer's default `step1` of 2 became a vertex step of 8, which is COARSER
        // THAN THE HEIGHT GRID ITSELF, and `step2` of 4 became 16. Since `distance1` is 120 m and a
        // 200 m terrain is mostly beyond that, every chunk drew at a level that decimated away every
        // vertex between grid points — the entire sub-grid band. The border ring keeps its vertices,
        // so chunk edges stayed detailed while their interiors flattened.
        //
        // A level now decimates the DENSE mesh by `step`, which is what "level of detail" meant before
        // density existed: it removes the same FRACTION of triangles it always did, and level 1 at
        // density 4 lands on 0.78 m spacing rather than 3.1 m.
        const v = (i: number, j: number) => j * stride + i;
        const indices: number[] = [];

        // Too small to decimate (the stitching needs at least a 2x2 grid of coarse cells): stay full-res.
        if (step < 2 || cols < 2 * step || rows < 2 * step) {
            for (let j = 0; j < rows; j++)
                for (let i = 0; i < cols; i++)
                    indices.push(v(i, j), v(i, j + 1), v(i + 1, j), v(i + 1, j), v(i, j + 1), v(i + 1, j + 1));
            return indices;
        }

        // Cell boundaries along each axis. The last cell absorbs the remainder when the chunk is not a
        // whole number of steps across.
        const cuts = (n: number): number[] => {
            const out: number[] = [];
            for (let x = 0; x < n; x += step) out.push(x);
            out.push(n);
            return out;
        };
        const cutsX = cuts(cols), cutsZ = cuts(rows);

        for (let b = 0; b < cutsZ.length - 1; b++) {
            for (let a = 0; a < cutsX.length - 1; a++) {
                const x0 = cutsX[a], x1 = cutsX[a + 1];
                const z0 = cutsZ[b], z1 = cutsZ[b + 1];
                const onBorder = x0 === 0 || x1 === cols || z0 === 0 || z1 === rows;
                if (!onBorder) {
                    // Interior: a plain quad, same winding as the full-res builder.
                    indices.push(v(x0, z0), v(x0, z1), v(x1, z0), v(x1, z0), v(x0, z1), v(x1, z1));
                    continue;
                }

                // Walk the cell's outline (x0,z0) -> (x0,z1) -> (x1,z1) -> (x1,z0), subdividing into single
                // grid steps every edge that lies on the chunk border so it keeps all its real vertices.
                const ring: number[] = [];
                const edge = (
                    fromI: number, fromJ: number, toI: number, toJ: number, subdivide: boolean,
                ) => {
                    ring.push(v(fromI, fromJ));
                    if (!subdivide) return;
                    const di = Math.sign(toI - fromI), dj = Math.sign(toJ - fromJ);
                    const n = Math.abs(toI - fromI) + Math.abs(toJ - fromJ);
                    for (let k = 1; k < n; k++) ring.push(v(fromI + di * k, fromJ + dj * k));
                };
                edge(x0, z0, x0, z1, x0 === 0);
                edge(x0, z1, x1, z1, z1 === rows);
                edge(x1, z1, x1, z0, x1 === cols);
                edge(x1, z0, x0, z0, z0 === 0);

                // Fan from the corner on no subdivided edge (the 2*step guard above guarantees one exists),
                // so no fan triangle degenerates onto a border edge.
                const xa = x0 === 0 ? x1 : x0;
                const za = z0 === 0 ? z1 : z0;
                const apex = ring.indexOf(v(xa, za));
                const n = ring.length;
                for (let k = 1; k <= n - 2; k++)
                    indices.push(ring[apex], ring[(apex + k) % n], ring[(apex + k + 1) % n]);
            }
        }
        return indices;
    }

    /** Detail level (0/1/2) for a chunk at this camera position, with hysteresis around the thresholds. */
    public lodFor(chunk: TerrainChunk, camPos: vec3, s: TerrainLodSettings): number {
        const half = this._cfg.size / 2, e = this._element;
        const minX = this._origin[0] - half + chunk.c0 * e, maxX = this._origin[0] - half + chunk.c1 * e;
        const minZ = this._origin[2] - half + chunk.r0 * e, maxZ = this._origin[2] - half + chunk.r1 * e;
        const minY = this._origin[1] + chunk.minY, maxY = this._origin[1] + chunk.maxY;
        // Distance to the closest point of the chunk's world AABB (0 when the camera is inside it).
        const dx = camPos[0] < minX ? minX - camPos[0] : (camPos[0] > maxX ? camPos[0] - maxX : 0);
        const dy = camPos[1] < minY ? minY - camPos[1] : (camPos[1] > maxY ? camPos[1] - maxY : 0);
        const dz = camPos[2] < minZ ? minZ - camPos[2] : (camPos[2] > maxZ ? camPos[2] - maxZ : 0);
        const d = Math.hypot(dx, dy, dz);

        let lod = 0;
        if (d >= s.distance2) lod = 2;
        else if (d >= s.distance1) lod = 1;
        // Refine only once comfortably inside the threshold, or a camera on a boundary flips a chunk's
        // triangulation every frame.
        if (lod < chunk.lod) {
            if (chunk.lod === 2 && d >= s.distance2 * 0.9) return 2;
            if (lod === 0 && d >= s.distance1 * 0.9) return 1;
        }
        return lod;
    }

    // --- editing ------------------------------------------------------------------------------

    /**
     * Apply a sculpt brush at a world-space point (dt-scaled). Returns true if any height changed.
     * Marks affected chunks dirty (the node re-uploads them) and the physics body for rebuild.
     *
     * The four original tools, kept with their original signature; {@link sculptWith} is the full set.
     */
    public sculpt(worldPoint: vec3, brush: SculptBrush, dt: number): boolean {
        const lx = worldPoint[0] - this._origin[0], lz = worldPoint[2] - this._origin[2];
        return !!this.sculptWith(worldPoint, { radius: brush.radius, falloff: brush.falloff }, {
            tool: brush.mode,
            amount: brush.strength * dt,
            target: brush.flattenHeight ?? this.heightAt(lx, lz),
        });
    }

    /**
     * Apply any sculpt tool (see terrain/sculpt.ts) at a WORLD point. Returns the height-grid rectangle
     * that changed — the region an undo step saves — or null when nothing did.
     */
    public sculptWith(worldPoint: ArrayLike<number>, shape: Omit<BrushSpec, 'x' | 'z'>, params: SculptParams): GridRegion | null {
        const brush: BrushSpec = { ...shape, x: worldPoint[0] - this._origin[0], z: worldPoint[2] - this._origin[2] };
        const region = applySculpt({ heights: this._heights, resolution: this._R, size: this._cfg.size }, brush, params);
        if (region) this._refreshRegion(region);
        return region;
    }

    /** A copy of a rectangle of the height grid, for an undo step. */
    public readHeights(region: GridRegion): Float32Array {
        return readRegion({ heights: this._heights, resolution: this._R, size: this._cfg.size }, region);
    }

    /** Write a rectangle saved by {@link readHeights} back. */
    public writeHeights(region: GridRegion, data: Float32Array): void {
        writeRegion({ heights: this._heights, resolution: this._R, size: this._cfg.size }, region, data);
        this._refreshRegion(region);
    }

    /** Replace the whole height field (terrain-local metres, row-major, resolution²). */
    public setHeights(heights: ArrayLike<number>): void {
        const n = Math.min(heights.length, this._heights.length);
        for (let i = 0; i < n; i++) this._heights[i] = heights[i];
        for (const ch of this._chunks) this._refreshChunkGeometry(ch);
        this._bodyDirty = true;
        this._heightsVersion++;
    }

    // --- Landscape Geometry link (terrainLink.ts) -----------------------------------------------------------

    /** The asset this landscape follows, or null for a landscape of its own. */
    public get geometryLink(): Readonly<TerrainGeometryLink> | null { return this._link; }

    /**
     * Follow an asset, or stop (null). The heights and masks are left as they are: they become this landscape's
     * edits measured from `link.base` / `link.baseMasks` (which must be at this landscape's resolution and mask
     * resolution), so a link made over the asset's own shape starts with no edits.
     */
    public setGeometryLink(link: TerrainGeometryLink | null): void {
        this._link = link;
        this._linkJson = null;
    }

    /** This landscape's own edits to its asset's heights (current less base), or null when it follows none. */
    public geometryHeightDelta(): Float32Array | null {
        return this._link ? gridDifference(this._heights, this._link.base) : null;
    }

    /**
     * The asset changed: take its new shape and keep this landscape's own edits on top of it -- every height is the
     * new base plus (current - old base), every linked mask likewise, clamped. `base` and `baseMasks` are at this
     * landscape's resolution and mask resolution.
     */
    public rebaseGeometry(next: { revision: number; base: Float32Array; baseMasks: Map<string, Uint8Array> }): void {
        const link = this._link;
        if (!link) return;
        const n = this._heights.length;
        const heights = new Float32Array(n);
        for (let i = 0; i < n; i++) heights[i] = (next.base[i] ?? 0) + (this._heights[i] - (link.base[i] ?? 0));
        this.setHeights(heights);
        const masks = this._stack.masks, full = masks.fullRegion(), M = masks.resolution;
        for (const [id, base] of next.baseMasks) {
            const channel = this._stack.channelOf(id);
            if (channel === undefined) continue;
            const current = masks.readPatch(channel, full).data;
            const old = link.baseMasks.get(id);
            const own = new Float32Array(current.length);
            for (let i = 0; i < own.length; i++) own[i] = current[i] - (old ? old[i] : 0);
            this._stack.writeChannel(id, maskPlusDelta(base, own), M);
        }
        this._link = { geometryId: link.geometryId, revision: next.revision, base: next.base, baseMasks: next.baseMasks };
        this._linkJson = null;
    }

    /** The link as a save stores it: the asset, its revision, and this landscape's edits as sparse differences. */
    private _serializeLink(): any {
        const link = this._link!;
        const key = `${link.geometryId}:${link.revision}:${this._heightsVersion}:${this._stack.version}`;
        if (this._linkJson?.key === key) return this._linkJson.json;
        // A height within one 16-bit step of the base is rounding (the save's and the asset's), not an edit.
        let lo = Infinity, hi = -Infinity;
        for (const h of this._heights) { if (h < lo) lo = h; if (h > hi) hi = h; }
        for (const h of link.base) { if (h < lo) lo = h; if (h > hi) hi = h; }
        const epsilon = isFinite(lo) ? (hi - lo) / 65535 + 1e-6 : 1e-6;
        const heightDelta = encodeSparseDelta(gridDifference(this._heights, link.base), this._R, epsilon);
        const masks = this._stack.masks, full = masks.fullRegion();
        const maskDelta: Record<string, SparseDelta> = {};
        for (const [id, base] of link.baseMasks) {
            const channel = this._stack.channelOf(id);
            if (channel === undefined) continue;
            const d = encodeSparseDelta(gridDifference(masks.readPatch(channel, full).data, base), masks.resolution, 0.5);
            if (d) maskDelta[id] = d;
        }
        const json = {
            landscapeGeometryId: link.geometryId, revision: link.revision, maskRes: masks.resolution,
            maskSlots: [...link.baseMasks.keys()],
            ...(heightDelta ? { heightDelta } : {}),
            ...(Object.keys(maskDelta).length ? { maskDelta } : {}),
        };
        this._linkJson = { key, json };
        return json;
    }

    /** Read a saved link back: the base is what the saved heights and masks are less their edits. */
    private _loadLink(json: any): void {
        if (!json || typeof json.landscapeGeometryId !== 'string' || !json.landscapeGeometryId) return;
        const base = gridDifference(this._heights, decodeSparseDelta(json.heightDelta, this._R));
        const masks = this._stack.masks, full = masks.fullRegion(), M = masks.resolution;
        const baseMasks = new Map<string, Uint8Array>();
        for (const id of Array.isArray(json.maskSlots) ? json.maskSlots : []) {
            const channel = this._stack.channelOf(id);
            if (typeof id !== 'string' || channel === undefined) continue;
            const current = masks.readPatch(channel, full).data;
            const delta = decodeSparseDelta(json.maskDelta?.[id], M);
            const negated = new Float32Array(delta.length);
            for (let i = 0; i < delta.length; i++) negated[i] = -delta[i];
            baseMasks.set(id, maskPlusDelta(current, negated));
        }
        this._link = { geometryId: json.landscapeGeometryId, revision: Number(json.revision) || 0, base, baseMasks };
        this._linkJson = null;
    }

    /** Lowest and highest sculpted height, terrain-local. */
    public heightRange(): { min: number; max: number } {
        let min = Infinity, max = -Infinity;
        for (const h of this._heights) { if (h < min) min = h; if (h > max) max = h; }
        return isFinite(min) ? { min, max } : { min: 0, max: 0 };
    }

    /**
     * Refresh the chunks a changed rectangle touches, padded by one sample: a vertex's normal reads its
     * neighbours, so the ring just outside the edit shades differently too.
     */
    private _refreshRegion(r: GridRegion): void {
        const R = this._R;
        this._markRegionDirty(Math.max(0, r.c0 - 1), Math.max(0, r.r0 - 1), Math.min(R - 1, r.c1 + 1), Math.min(R - 1, r.r1 + 1));
    }

    /** Fill this terrain's height field by resampling another terrain's surface (bilinear), stretching its
     *  shape to this grid. Used by "Update Terrain" to preserve sculpting across a size/resolution change. */
    public resampleHeightsFrom(other: Terrain): void {
        const R = this._R, oldSize = other.size;
        for (let r = 0; r < R; r++) {
            for (let c = 0; c < R; c++) {
                const fracX = R > 1 ? c / (R - 1) : 0;
                const fracZ = R > 1 ? r / (R - 1) : 0;
                this._heights[r * R + c] = other.heightAt((fracX - 0.5) * oldSize, (fracZ - 0.5) * oldSize);
            }
        }
        for (const ch of this._chunks) this._refreshChunkGeometry(ch);
        this._bodyDirty = true;
        this._heightsVersion++;
    }

    /**
     * Take over another terrain's layers and paint masks, resampling the masks by position so the painting
     * stretches with the landscape across a size or resolution change. The companion to
     * {@link resampleHeightsFrom}.
     */
    public resampleLayersFrom(other: Terrain): void {
        this._stack.copyFrom(other._stack);
    }

    /** @deprecated Renamed: the splat is now the layer stack's masks. */
    public resampleSplatFrom(other: Terrain): void { this.resampleLayersFrom(other); }

    /**
     * Re-place another terrain's scattered foliage onto this one, re-sampling Y from the new heights, so
     * hand-painted foliage survives a size/resolution change. Positions are normalized by size.
     */
    public resampleFoliageFrom(other: Terrain): void {
        const scale = other.size > 0 ? this._cfg.size / other.size : 1;
        const inst: number[] = [0, 0, 0, 0, 0];
        for (const src of other.foliage) {
            if (src.count === 0) continue;
            // Reuse this terrain's own layer for the same KEY when its material still declares the
            // rule, so prototypes stay linked; otherwise carry the source layer's prototype verbatim.
            let dst = this._foliageByKey.get(src.key);
            if (!dst) {
                dst = FoliageLayer.deserialize({ ...src.serialize(), instances: undefined });
                dst.key = src.key;
                this._foliageByKey.set(dst.key, dst);
                this._adoptFoliage(dst);
            }
            for (let i = 0; i < src.count; i++) {
                if (!src.instanceAt(i, inst)) continue;
                const lx = (inst[0] - other.origin[0]) * scale;
                const lz = (inst[2] - other.origin[2]) * scale;
                const y = this._origin[1] + this.heightAt(lx, lz);
                if (!dst.pushInstance(this._origin[0] + lx, y, this._origin[2] + lz)) break;
            }
            dst.commit();
        }
    }

    /** Replace the height field from a heightmap image's red channel, scaled to [0, amplitude]. */
    public async importHeightmap(path: string, amplitude: number): Promise<void> {
        const image = await imageToArray(path);
        const R = this._R;
        for (let r = 0; r < R; r++) {
            for (let c = 0; c < R; c++) {
                const sx = Math.min(image.width - 1, Math.floor((c / (R - 1)) * (image.width - 1)));
                const sy = Math.min(image.height - 1, Math.floor((r / (R - 1)) * (image.height - 1)));
                const red = image.data[(sy * image.width + sx) * 4] / 255;
                this._heights[r * R + c] = red * amplitude;
            }
        }
        for (const ch of this._chunks) this._refreshChunkGeometry(ch);
        this._bodyDirty = true;
        this._heightsVersion++;
    }

    /** Render the current height field to a grayscale PNG data URL (normalized to its own min..max). */
    public exportHeightmap(): string {
        const R = this._R;
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < this._heights.length; i++) {
            const h = this._heights[i];
            if (h < min) min = h;
            if (h > max) max = h;
        }
        if (!isFinite(min)) { min = 0; max = 0; }
        const span = (max - min) || 1;
        const canvas = document.createElement('canvas');
        canvas.width = R; canvas.height = R;
        const ctx = canvas.getContext('2d')!;
        const img = ctx.createImageData(R, R);
        for (let i = 0; i < R * R; i++) {
            const v = Math.round(((this._heights[i] - min) / span) * 255);
            img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        return canvas.toDataURL('image/png');
    }

    // --- texture layers & painting ------------------------------------------------------------
    //
    // The landscape's layers are a STACK: a base material covering everything and paint layers over it
    // (terrainLayerStack.ts). Below is its face on Terrain: the stack itself, world-space brush entry
    // points, and the four-slot API the splat had, kept as a shim — index 0 is the base, i >= 1 the i-th
    // paint layer — so callers written against it keep working.

    public get layerStack(): TerrainLayerStack { return this._stack; }

    /** @deprecated No single splat texture exists; the masks are one array texture inside the stack. */
    public get splatId(): string { return ''; }

    /**
     * Preview override for the elevation rule: the material editor maps its small subject onto a rule's
     * span with this. Null on a real landscape, which measures metres above its own origin.
     */
    public elevationRemap: [number, number] | null = null;

    /**
     * Multiplies every surface's tiling. 1 on a real landscape; the material preview rescales its small
     * patch with it so one repeat covers the same metres as on the landscape the material is for.
     */
    public tilingScale = 1;

    /** Authoring view: -1 off, -2 every surface coloured, >= 0 one surface's weight. */
    public get debugSurface(): number { return this._stack.debugSurface; }
    public set debugSurface(v: number) { this._stack.debugSurface = v; }

    /** The base and each paint layer, in the old per-slot shape. Read-only view; edit through the stack. */
    public get layers(): TerrainLayer[] {
        const out: TerrainLayer[] = [this._compatLayer(this._stack.base.material, this._stack.base.materialId)];
        for (const L of this._stack.paintLayers) out.push(this._compatLayer(L.material, L.materialId));
        return out;
    }

    private _compatLayer(tm: TerrainMaterial | null, materialId: string | null): TerrainLayer {
        const s = tm ? deriveSurface(tm, tm.tiling, tm.invertHeight) : null;
        return {
            albedoId: s?.albedoId ?? null, aoId: s?.aoId ?? null, normalId: s?.normalId ?? null, heightId: s?.heightId ?? null,
            dispScale: tm?.displacementScale ?? 0.05, invertHeight: tm?.invertHeight ?? false,
            heightBlend: tm?.heightBlend ?? 0, color: s?.color ?? [1, 1, 1], metallic: s?.metallic ?? 0,
            roughness: s?.roughness ?? 1, tiling: tm?.tiling ?? 20, auto: tm?.auto ?? false,
            hRange: tm ? [tm.hRange[0], tm.hRange[1]] : [0, 100], sRange: tm ? [tm.sRange[0], tm.sRange[1]] : [0, 1],
            material: tm, materialId,
        };
    }

    /** The paint layer at shim index `index` (>= 1), creating empty ones up to it. */
    private _ensurePaintLayer(index: number) {
        while (this._stack.paintLayers.length < index) if (!this._stack.addPaintLayer(null)) break;
        return this._stack.paintLayers[index - 1];
    }

    /**
     * SHIM over the stack: configure slot `index` (0 = base, i >= 1 = the i-th paint layer).
     * @param source A {@link TerrainMaterial}, or a legacy `{ textureId, ... }` read as a Basic albedo.
     *               Null/undefined keeps the current material.
     * @param opts   `tiling`/`auto`/`hRange`/`sRange` are written onto that slot's (embedded) material,
     *               where the per-layer override used to live; `materialId` relinks it.
     */
    public setLayer(index: number, source?: TerrainMaterial | Partial<TerrainLayer> | null, opts: Partial<TerrainLayer> = {}): void {
        if (index < 0) return;
        const layer = index === 0 ? null : this._ensurePaintLayer(index);
        if (index > 0 && !layer) return;
        let tm: TerrainMaterial | null = index === 0 ? this._stack.base.material : layer!.material;
        if (source instanceof TerrainMaterial) tm = source;
        else if (source && 'textureId' in source && source.textureId) tm = legacyAlbedoMaterial(source.textureId, source.tiling ?? opts.tiling ?? 20);
        const overrides = opts.tiling !== undefined || opts.auto !== undefined || !!opts.hRange || !!opts.sRange;
        // A per-layer override used to live on the LAYER, leaving the material alone. The stack keeps it
        // on the material, so a material handed in from outside is COPIED first: the caller may be
        // editing it (the landscape-material preview does), and writing a preview-scaled tiling into it
        // would get saved.
        if (tm && overrides && source instanceof TerrainMaterial) tm = copyTerrainMaterial(tm);
        if (tm && overrides) {
            if (opts.tiling !== undefined) tm.tiling = opts.tiling;
            if (opts.auto !== undefined || opts.hRange || opts.sRange) {
                if (opts.auto !== undefined) tm.auto = opts.auto;
                if (opts.hRange) tm.hRange = [opts.hRange[0], opts.hRange[1]];
                if (opts.sRange) tm.sRange = [opts.sRange[0], opts.sRange[1]];
                const heightBlend = tm.rule.heightBlend;
                tm.rule = legacyAutoRule(tm.auto, tm.hRange, tm.sRange);
                tm.rule.heightBlend = heightBlend;
            }
        }
        const materialId = opts.materialId !== undefined ? opts.materialId
            : index === 0 ? this._stack.base.materialId : layer!.materialId;
        if (index === 0) this._stack.setBase(tm, materialId ?? null);
        else this._stack.updatePaintLayer(layer!.id, { material: tm, materialId: materialId ?? null });
    }

    /** SHIM: clear slot `index`'s material. A paint layer keeps its mask and place in the stack. */
    public clearLayer(index: number): void {
        if (index === 0) { this._stack.setBase(null, null); return; }
        const layer = this._stack.paintLayers[index - 1];
        if (layer) this._stack.updatePaintLayer(layer.id, { material: null, materialId: null });
    }

    /**
     * Re-derive what the layers draw after a material was edited in place, and re-derive foliage
     * prototypes from it. Cheap; call after any edit the stack cannot see.
     */
    public refreshLayers(): void {
        this._stack.materialsChanged();
    }

    /**
     * Bring the layer stack's GPU copies up to date and write its uniforms. Called once per frame by the
     * renderer, where no pass is open; a surface whose maps are still decoding is retried next frame.
     */
    public syncPackedLayers(_frame: number, layerTextureSize: number = DEFAULT_TERRAIN_LAYER_TEXTURE_SIZE,
                            snow: { material: SurfaceMaterialLike, metresPerRepeat: number } | null = null): void {
        this._stack.setOriginY(this._origin[1]);
        // The weather's snow material (render/weatherPack.ts `snowForLandscape`), as repeats across the landscape.
        const source = snow ? { material: snow.material, tiling: this.size / Math.max(0.05, snow.metresPerRepeat) } : null;
        this._stack.sync(this._material, layerTextureSize, this.elevationRemap ?? undefined, this.tilingScale, source);
    }

    /** A brush at a WORLD point as the landscape-local spec the stack and the sculpt tools take. */
    private _localBrush(worldPoint: ArrayLike<number>, shape: Omit<BrushSpec, 'x' | 'z'>): BrushSpec {
        return { ...shape, x: worldPoint[0] - this._origin[0], z: worldPoint[2] - this._origin[2] };
    }

    /** Paint a paint layer's mask toward `target` (0..1) at a world point. Returns the changed mask region. */
    public paintLayerMask(layerId: string, worldPoint: ArrayLike<number>, shape: Omit<BrushSpec, 'x' | 'z'>,
                          amount: number, target: number): MaskRegion | null {
        return this._stack.paint(layerId, { brush: this._localBrush(worldPoint, shape), amount, target });
    }

    /** Erase every paint layer under a brush, back to the base. Returns the changed mask region. */
    public clearLayersAt(worldPoint: ArrayLike<number>, shape: Omit<BrushSpec, 'x' | 'z'>, amount: number): MaskRegion | null {
        return this._stack.paintAllToZero({ brush: this._localBrush(worldPoint, shape), amount });
    }

    /**
     * SHIM: paint slot `brush.layer` at a world point (dt-scaled). Slot 0 — the old base — erases every
     * paint layer, which is what raising layer 0's weight used to amount to.
     */
    public paint(worldPoint: vec3, brush: PaintBrush, dt: number): boolean {
        const amount = Math.min(1, brush.strength * dt);
        const shape = { radius: brush.radius, falloff: brush.falloff };
        if (brush.layer <= 0) return !!this.clearLayersAt(worldPoint, shape, amount);
        const layer = this._ensurePaintLayer(brush.layer);
        return !!layer && !!this.paintLayerMask(layer.id, worldPoint, shape, amount, 1);
    }

    // --- foliage ------------------------------------------------------------------------------

    public get foliage(): FoliageLayer[] { return this._foliage; }

    public addFoliage(layer: FoliageLayer): FoliageLayer { return this._adoptFoliage(layer); }

    /**
     * Take a layer into this terrain: listed, and given the ground's normal, which a layer oriented to
     * the 'normal' needs to tilt its instances (they are stored upright: position, yaw, scale).
     */
    private _adoptFoliage(layer: FoliageLayer): FoliageLayer {
        this._foliage.push(layer);
        layer.setNormalSampler(this._normalSampler);
        return layer;
    }

    /** World x/z -> the ground's unit normal there; what `_heightSampler` is for heights. */
    private _normalSampler = (wx: number, wz: number): [number, number, number] =>
        this.normalAt(wx - this._origin[0], wz - this._origin[2]);

    /**
     * Drop the runtime layer filed under `key`, instances and GPU buffers included.
     *
     * The deliberate counterpart to {@link pruneFoliage}, which refuses to collect a layer that still
     * holds instances — that guard protects hand-painted placement when a rule is merely renamed, and
     * it also means a DELETED rule leaves its layer behind forever, still drawn by the foliage pass and
     * no longer reachable from `refreshFoliagePrototypes`. Replacing a foliage prop's model went through
     * exactly that path, so the scene ended up rendering the old prop and the new one at once.
     *
     * Returns whether a layer was there to remove.
     */
    public removeFoliageLayer(key: string): boolean {
        const i = this._foliage.findIndex(l => l.key === key);
        if (i < 0) return false;
        const layer = this._foliage[i];
        // `dispose` queues the buffers and prototype meshes for the renderer: this is called from a
        // Studio action, which does not own the GL context.
        layer.dispose();
        this._foliage.splice(i, 1);
        if (this._foliageByKey.get(key) === layer) this._foliageByKey.delete(key);
        return true;
    }

    private _heightSampler = (wx: number, wz: number): number =>
        this._origin[1] + this.heightAt(wx - this._origin[0], wz - this._origin[2]);

    /** Scatter foliage instances for a layer at a world point. */
    public scatterFoliage(index: number, worldPoint: vec3, radius: number): boolean {
        const layer = this._foliage[index];
        if (!layer) return false;
        return layer.scatter(worldPoint[0], worldPoint[2], radius, this._heightSampler);
    }

    /** Erase foliage instances for a layer near a world point. */
    public eraseFoliage(index: number, worldPoint: vec3, radius: number): boolean {
        const layer = this._foliage[index];
        if (!layer) return false;
        return layer.erase(worldPoint[0], worldPoint[2], radius);
    }

    /** Unit surface normal of the sculpted ground at a terrain-local point. */
    public normalAt(localX: number, localZ: number): [number, number, number] {
        const half = this._cfg.size / 2;
        const out: [number, number, number] = [0, 1, 0];
        this._normalAtGrid((localX + half) / this._element, (localZ + half) / this._element,
            (gx, gz) => this._baseAt(gx, gz), out, 1);
        return out;
    }

    /** What each layer contributes at a terrain-local point: the CPU twin of the shader's compositing. */
    public layerWeightsAt(localX: number, localZ: number): TerrainLayerWeights {
        const n = this.normalAt(localX, localZ);
        return this._stack.layerWeightsAt(localX, localZ, this.heightAt(localX, localZ), n[1],
            this._origin[0] + localX, this._origin[2] + localZ);
    }

    /**
     * The sound surface (a `.surface` asset's id, audio/surfaces.ts) of what dominates at a terrain-local point: a
     * paint layer's material's Ground, or the base material's Ground or slot. Null where it names none.
     */
    public soundSurfaceAt(localX: number, localZ: number): string | null {
        const w = this.layerWeightsAt(localX, localZ);
        const { index } = this._dominantLayer(w);
        if (index > 0) return this._stack.paintLayers[index - 1]?.material?.groundSoundSurface ?? null;
        const base = this._stack.base.material;
        if (!base) return null;
        let best = 0;
        for (let i = 1; i < w.slots.length; i++) if (w.slots[i] > w.slots[best]) best = i;
        return best === 0 ? base.groundSoundSurface : base.slots[best - 1]?.soundSurface ?? null;
    }

    /** Every sound surface id its materials name (the base's Ground and slots, each paint layer's Ground). */
    public soundSurfaceIds(): string[] {
        const out = new Set<string>();
        const base = this._stack.base.material;
        if (base?.groundSoundSurface) out.add(base.groundSoundSurface);
        for (const slot of base?.slots ?? []) if (slot.soundSurface) out.add(slot.soundSurface);
        for (const L of this._stack.paintLayers) if (L.material?.groundSoundSurface) out.add(L.material.groundSoundSurface);
        return [...out];
    }

    /**
     * SHIM: the old four splat channels — the base's weight, then the first three paint layers' — at a
     * terrain-local point.
     */
    public sampleSplat(localX: number, localZ: number, out: [number, number, number, number]): void {
        const w = this.layerWeightsAt(localX, localZ);
        out[0] = w.base; out[1] = w.paint[0] ?? 0; out[2] = w.paint[1] ?? 0; out[3] = w.paint[2] ?? 0;
    }

    /** Layer materials in shim order: 0 = the base, i = the i-th paint layer. Null where a slot is empty. */
    private _layerMaterials(): (TerrainMaterial | null)[] {
        return [this._stack.base.material, ...this._stack.paintLayers.map(L => (L.visible ? L.material : null))];
    }

    /**
     * Every foliage prototype contributed by an assigned layer material, tagged with its layer index and,
     * for a rule that belongs to ONE surface of the base material (the Ground or a slot), that surface's
     * index into `TerrainLayerWeights.slots` (0 = ground, k = slot k-1).
     */
    private _activeFoliageRules(): { rule: TerrainFoliageRule; layerIndex: number; surface?: number }[] {
        const out: { rule: TerrainFoliageRule; layerIndex: number; surface?: number }[] = [];
        const materials = this._layerMaterials();
        for (let i = 0; i < materials.length; i++) {
            const m = materials[i];
            if (!m) continue;
            for (const rule of m.foliageInclude) out.push({ rule, layerIndex: i });
            // Per-surface foliage is a feature of the landscape's ONE material — its weights are what
            // `layerWeightsAt` resolves per surface. A legacy paint layer's slots have no such weights.
            if (i !== 0) continue;
            for (const rule of m.groundFoliageInclude) out.push({ rule, layerIndex: 0, surface: 0 });
            m.slots.forEach((slot, k) => {
                for (const rule of slot.foliageInclude ?? []) out.push({ rule, layerIndex: 0, surface: k + 1 });
            });
        }
        return out;
    }

    /** Names of every foliage rule that may place an instance at a terrain-local point. The paint brush keeps these. */
    public foliageNamesAllowedAt(localX: number, localZ: number): string[] {
        const w = this.layerWeightsAt(localX, localZ);
        const names = new Set<string>();
        for (const e of this._activeFoliageRules())
            if (this._foliageAllowedAt(e.rule.name, e.layerIndex, w, e.surface)) names.add(e.rule.name);
        return [...names];
    }

    /** The dominant layer (shim index) at a point, and its weight. */
    private _dominantLayer(w: TerrainLayerWeights): { index: number; weight: number } {
        let index = 0, weight = w.base;
        for (let i = 0; i < w.paint.length; i++) if (w.paint[i] > weight) { weight = w.paint[i]; index = i + 1; }
        return { index, weight };
    }

    /**
     * Whether a foliage rule may place an instance at a point: its own layer must dominate there; a
     * whole-landscape rule needs a surface that allows foliage (not a rock slot), while a surface's own
     * rule needs THAT surface to be the dominant one; and nothing present — a layer or one of the base's
     * surfaces — may exclude it by name.
     */
    private _foliageAllowedAt(name: string, layerIndex: number, w: TerrainLayerWeights, surface?: number): boolean {
        const dom = this._dominantLayer(w);
        if (dom.index !== layerIndex || dom.weight < 1e-3) return false;
        if (surface === undefined) {
            if (w.noFoliage >= 0.5) return false;
        } else {
            // The rule's surface must win among the base's surfaces, and clearly: a blend edge where it
            // barely leads would scatter grass half onto the road beside it.
            let best = -1, bestW = -1;
            for (let k = 0; k < w.slots.length; k++) if (w.slots[k] > bestW) { bestW = w.slots[k]; best = k; }
            if (best !== surface || bestW < 0.35) return false;
        }
        const materials = this._layerMaterials();
        const weights = [w.base, ...w.paint];
        for (let k = 0; k < weights.length; k++) {
            if (weights[k] < 0.15) continue;
            if (materials[k]?.foliageExclude.includes(name)) return false;
        }
        // Per-surface exclusions of the base material: a road slot keeping the grass off wherever it shows.
        const base = materials[0];
        if (base) {
            if ((w.slots[0] ?? 0) >= 0.15 && base.groundFoliageExclude.includes(name)) return false;
            for (let k = 0; k < base.slots.length; k++)
                if ((w.slots[k + 1] ?? 0) >= 0.15 && base.slots[k].foliageExclude?.includes(name)) return false;
        }
        return true;
    }

    /**
     * The layer already filed for this rule, migrating one still filed under the pre-key scheme.
     *
     * The migration is the whole point of looking up in two steps. Every layer saved before rules had
     * stable keys is filed under the rule's NAME, so resolving only by key would miss it, build a
     * second layer, and strand the user's scattered instances in the first — the exact failure the
     * re-key exists to prevent, caused by the re-key itself.
     *
     * One case it cannot rescue: a rule renamed BEFORE this change already lost its layer, because
     * neither the new key nor the new name matches what that layer was filed under. Nothing here can
     * recover an association that was never recorded.
     */
    private _findFoliageLayer(rule: TerrainFoliageRule): FoliageLayer | undefined {
        const key = foliageRuleKey(rule);
        let layer = this._foliageByKey.get(key);
        if (!layer && key !== rule.name) {
            layer = this._foliageByKey.get(rule.name);
            if (layer) {
                this._foliageByKey.delete(rule.name);
                layer.key = key;
                this._foliageByKey.set(key, layer);
            }
        }
        // A rename is now just a display change: the layer was found by a key the name has no part in.
        if (layer && layer.name !== rule.name) layer.name = rule.name;
        return layer;
    }

    /**
     * Replace `layer` with one of `rule`'s kind holding the same placement, at the same place in the list. The old
     * layer's buffers are released as {@link removeFoliageLayer} releases them.
     */
    private _rekindFoliageLayer(layer: FoliageLayer, rule: TerrainFoliageRule): FoliageLayer {
        const next = FoliageLayer.fromRule(rule);
        next.setNormalSampler(this._normalSampler);
        next.takePlacementFrom(layer);
        const i = this._foliage.indexOf(layer);
        layer.dispose();
        if (i >= 0) this._foliage[i] = next; else this._foliage.push(next);
        if (this._foliageByKey.get(layer.key) === layer) this._foliageByKey.delete(layer.key);
        this._foliageByKey.set(next.key, next);
        return next;
    }

    /** Lazily create (or reuse) the runtime foliage layer for a prototype. */
    private _resolveFoliageLayer(rule: TerrainFoliageRule): FoliageLayer {
        let layer = this._findFoliageLayer(rule);
        if (!layer) {
            layer = FoliageLayer.fromRule(rule);
            this._foliageByKey.set(layer.key, layer);
            this._adoptFoliage(layer);
        }
        return layer;
    }

    /**
     * Re-derive every active foliage layer's prototypes (LOD models, billboard impostor, cull distance,
     * scatter params) from its current rule, PRESERVING the scattered instances.
     *
     * `rescatterOnDensityChange` is the one opt-in that can discard placement, and only for a layer
     * whose rule density actually moved — see regenerateFoliageForRule. Callers propagating an asset
     * edit pass it; callers restoring a scene do not, because nothing changed there to warrant it.
     *
     * `scatterNewRules` (the same callers) scatters a rule that has no layer at all — one just added, or deleted
     * and added again — on its own, but only on a landscape that already grows foliage. Without it such a rule grew
     * nothing until "Generate foliage everywhere", which replaces every other layer's placement too. A bare terrain
     * is still never populated by an edit (the `skipAutoGenerate` contract), and an existing layer left empty on
     * purpose is never refilled.
     *
     * Returns the names of the rules scattered anew and of those whose scatter hit the per-layer instance ceiling
     * (MAX_INSTANCES): their density asks for more than a layer holds, so it no longer shows.
     */
    public refreshFoliagePrototypes(opts?: { rescatterOnDensityChange?: boolean; scatterNewRules?: boolean }): { scattered: string[]; clipped: string[] } {
        const scattered: string[] = [], clipped: string[] = [];
        const grows = !!opts?.scatterNewRules && this._foliage.some(l => l.count > 0);
        for (const entry of this._activeFoliageRules()) {
            const { rule } = entry;
            let layer = this._findFoliageLayer(rule);
            if (!layer) {
                if (!grows) continue;
                const r = this._scatterRule(rule, entry.layerIndex, entry.surface);
                r.layer?.commit();
                if (r.placed > 0) scattered.push(rule.name);
                if (r.clipped) clipped.push(rule.name);
                continue;
            }
            // A plant swapped from a grass card to a model, or back, keeps its id and so finds its old layer; but a
            // layer's kind is fixed (a card and a mesh are drawn and sized differently), so the plant moves to a
            // layer of its new kind, every instance standing where it stood.
            if (layer.kind !== rule.kind) layer = this._rekindFoliageLayer(layer, rule);
            const had = layer.count;
            const { densityChanged } = layer.setPrototype(rule);
            if (densityChanged && opts?.rescatterOnDensityChange && had > 0 && this._rescatter(entry).clipped)
                clipped.push(rule.name);
        }
        return { scattered, clipped };
    }

    /**
     * Material-driven foliage scatter: for each foliage prototype an assigned layer material includes,
     * place instances (density-controlled) at random disc points where that layer is the dominant one
     * in the splat — skipping any point where a present material excludes that prototype. Instances go
     * into per-prototype runtime layers (created lazily) so the renderer's foliage pass draws them.
     */
    public scatterFoliageFromMaterials(worldPoint: vec3, radius: number): boolean {
        const rules = this._activeFoliageRules();
        if (rules.length === 0) return false;
        const wx = worldPoint[0], wz = worldPoint[2];
        const touched = new Set<FoliageLayer>();
        const area = Math.PI * radius * radius;
        for (const { rule, layerIndex, surface } of rules) {
            // density is per m², so a wide brush scatters proportionally more. Capped: this runs from a
            // pointer handler and a 100-unit brush at grass density is >60k candidate points.
            const count = Math.min(MAX_SCATTER_PER_CALL,
                Math.max(1, Math.round((rule.density ?? DEFAULT_FOLIAGE_DENSITY.mesh) * area)));
            for (let i = 0; i < count; i++) {
                const a = Math.random() * Math.PI * 2;
                const rr = Math.sqrt(Math.random()) * radius;
                const px = wx + Math.cos(a) * rr;
                const pz = wz + Math.sin(a) * rr;
                // Place only where this rule's own layer dominates, on a surface that allows foliage, and
                // nowhere a present material excludes it.
                if (!this._foliageAllowedAt(rule.name, layerIndex, this.layerWeightsAt(px - this._origin[0], pz - this._origin[2]), surface)) continue;
                const y = this._origin[1] + this.heightAt(px - this._origin[0], pz - this._origin[2]);
                const layer = this._resolveFoliageLayer(rule);
                layer.pushInstance(px, y, pz);
                touched.add(layer);
            }
        }
        for (const l of touched) l.commit();
        return touched.size > 0;
    }

    /** Erase foliage instances of every layer near a world point (the material-driven erase brush). */
    public eraseAllFoliage(worldPoint: vec3, radius: number): boolean {
        let any = false;
        for (const layer of this._foliage) if (layer.erase(worldPoint[0], worldPoint[2], radius)) any = true;
        return any;
    }

    /** Erase foliage near a world point EXCEPT layers whose name is in keepNames. */
    public eraseFoliageExcept(worldPoint: vec3, radius: number, keepNames: string[]): boolean {
        let any = false;
        for (const layer of this._foliage) {
            if (keepNames.includes(layer.name)) continue;
            if (layer.erase(worldPoint[0], worldPoint[2], radius)) any = true;
        }
        return any;
    }

    /**
     * Fraction (0..1) of the landscape where shim layer `index` (0 = base) is the dominant one, measured
     * on a 64x64 grid of samples — enough to answer "is this layer used", which is all its callers ask.
     */
    public layerCoverage(index: number): number {
        const n = 64, half = this._cfg.size / 2, step = this._cfg.size / n;
        let hits = 0;
        for (let r = 0; r < n; r++)
            for (let c = 0; c < n; c++)
                if (this._dominantLayer(this.layerWeightsAt(-half + (c + 0.5) * step, -half + (r + 0.5) * step)).index === index) hits++;
        return hits / (n * n);
    }

    /**
     * Regenerate material-driven foliage across the ENTIRE terrain: for each foliage prototype an
     * assigned layer material includes, scatter `density * area` jittered points over the whole surface,
     * placing where that rule's layer dominates and no present material excludes it. Existing instances
     * must only be wiped once there is something to replace them with.
     */
    public generateFoliageEverywhere(): FoliageGenerateResult {
        const rules = this._activeFoliageRules();
        if (rules.length === 0)
            return { placed: 0, layers: 0, cleared: 0, reason: 'no-rules' };

        let cleared = 0;
        for (const layer of this._foliage) { cleared += layer.count; layer.clear(); }

        const touched = new Set<FoliageLayer>();
        let placed = 0, clipped = false;
        for (const { rule, layerIndex, surface } of rules) {
            const r = this._scatterRule(rule, layerIndex, surface);
            placed += r.placed;
            if (r.clipped) clipped = true;
            if (r.layer) touched.add(r.layer);
        }
        for (const l of this._foliage) l.commit();
        this.pruneFoliage();
        return {
            placed,
            layers: touched.size,
            cleared,
            reason: placed === 0 ? 'no-coverage' : clipped ? 'clipped' : undefined,
        };
    }

    /**
     * Scatter ONE rule over the whole terrain, wherever its paint layer is dominant. Does not commit —
     * the caller batches that, because a full generate touches every layer.
     *
     * Extracted so a single rule can be re-scattered on its own (see regenerateFoliageForRule); the
     * body is what generateFoliageEverywhere always ran per rule.
     */
    private _scatterRule(rule: TerrainFoliageRule, layerIndex: number, surface?: number): { placed: number; clipped: boolean; layer: FoliageLayer | null } {
        const half = this._cfg.size / 2, size = this._cfg.size;
        // density is instances per m² — the same unit the brush uses.
        const count = Math.max(1, Math.round((rule.density ?? DEFAULT_FOLIAGE_DENSITY.mesh) * size * size));
        let placed = 0, clipped = false, layer: FoliageLayer | null = null;
        for (let i = 0; i < count; i++) {
            const lx = -half + Math.random() * size;
            const lz = -half + Math.random() * size;
            if (!this._foliageAllowedAt(rule.name, layerIndex, this.layerWeightsAt(lx, lz), surface)) continue;
            const y = this._origin[1] + this.heightAt(lx, lz);
            layer = this._resolveFoliageLayer(rule);
            if (!layer.pushInstance(this._origin[0] + lx, y, this._origin[2] + lz)) { clipped = true; break; }
            placed++;
        }
        return { placed, clipped, layer };
    }

    /**
     * Re-scatter a single rule's layer from scratch, discarding its current instances.
     *
     * Only density warrants this. Everything else about a rule — geometry, material, LODs, impostor,
     * cull distance — is absorbed by setPrototype with the placement left intact, and re-scattering
     * for those would throw away hand-painted foliage for no visual gain. Density is different: it
     * says how many instances should exist, and the existing ones cannot answer for a new number.
     */
    public regenerateFoliageForRule(rule: TerrainFoliageRule): number {
        const key = foliageRuleKey(rule);
        const entry = this._activeFoliageRules().find(r => foliageRuleKey(r.rule) === key);
        return entry ? this._rescatter(entry).placed : 0;
    }

    /** Clear one active rule's layer and scatter it again; how many it placed and whether the ceiling stopped it. */
    private _rescatter(entry: { rule: TerrainFoliageRule; layerIndex: number; surface?: number }): { placed: number; clipped: boolean } {
        const layer = this._findFoliageLayer(entry.rule);
        if (!layer) return { placed: 0, clipped: false };
        layer.clear();
        const r = this._scatterRule(entry.rule, entry.layerIndex, entry.surface);
        layer.commit();
        return { placed: r.placed, clipped: r.clipped };
    }

    /**
     * Drop empty runtime foliage layers no active rule names any more, e.g. the residue of a renamed
     * rule. Layers that still hold instances survive.
     */
    public pruneFoliage(): number {
        // Keys, not names: a renamed rule's layer is the same layer, and collecting it as "no rule
        // names this any more" is what used to leave a duplicate behind.
        const live = new Set(this._activeFoliageRules().map(r => foliageRuleKey(r.rule)));
        let removed = 0;
        for (let i = this._foliage.length - 1; i >= 0; i--) {
            const layer = this._foliage[i];
            if (live.has(layer.key) || layer.count > 0) continue;
            layer.dispose();
            this._foliage.splice(i, 1);
            if (this._foliageByKey.get(layer.key) === layer) this._foliageByKey.delete(layer.key);
            removed++;
        }
        return removed;
    }

    // --- picking ------------------------------------------------------------------------------

    /**
     * Analytic ray march against the terrain surface. `origin`/`dir` are world space; returns the
     * world-space hit point or null. Independent of the physics step, so it works in Studio.
     */
    public raycast(origin: vec3, dir: vec3, maxDistance = 10000): vec3 | null {
        const step = this._element * 0.5;
        let prevT = 0;
        let prevDiff = origin[1] - (this._origin[1] + this.heightAt(origin[0] - this._origin[0], origin[2] - this._origin[2]));
        for (let t = step; t <= maxDistance; t += step) {
            const px = origin[0] + dir[0] * t;
            const py = origin[1] + dir[1] * t;
            const pz = origin[2] + dir[2] * t;
            const surf = this._origin[1] + this.heightAt(px - this._origin[0], pz - this._origin[2]);
            const diff = py - surf;
            if (diff <= 0 && prevDiff > 0) {
                // Crossed the surface between prevT and t: linear-interpolate the crossing.
                const f = prevDiff / (prevDiff - diff);
                const ht = prevT + (t - prevT) * f;
                const hx = origin[0] + dir[0] * ht, hy = origin[1] + dir[1] * ht, hz = origin[2] + dir[2] * ht;
                // Reject crossings outside the terrain footprint (where heightAt clamps to 0).
                const half = this._cfg.size / 2;
                if (Math.abs(hx - this._origin[0]) <= half && Math.abs(hz - this._origin[2]) <= half)
                    return vec3.fromValues(hx, hy, hz);
            }
            prevT = t; prevDiff = diff;
        }
        return null;
    }

    /**
     * The foliage instance under a ray, as drawn (Studio's right-click on a plant): the nearest instance whose
     * prototype box the ray enters before it reaches the ground, among those drawn (each layer's thinning and cull
     * distance; `sceneFoliageDistance` is the renderer's `foliageCullDistance`). A tuft of grass is a small target,
     * so a ray that hits none picks the instance standing nearest the ground hit, within `nearRadius` metres.
     * Null when there is none.
     */
    public pickFoliage(origin: ArrayLike<number>, dir: ArrayLike<number>,
                       opts: { maxDistance?: number; sceneFoliageDistance?: number; nearRadius?: number } = {}):
        { layer: FoliageLayer; index: number; point: vec3; distance: number } | null {
        const o = vec3.fromValues(origin[0], origin[1], origin[2]);
        const d = vec3.normalize(vec3.create(), vec3.fromValues(dir[0], dir[1], dir[2]));
        if (!(vec3.length(d) > 0)) return null;
        const maxDistance = opts.maxDistance ?? 10000;
        const ground = this.raycast(o, d, maxDistance);
        const tGround = ground ? vec3.distance(o, ground) : maxDistance;
        const sceneCull = opts.sceneFoliageDistance ?? 0;
        let best: { layer: FoliageLayer; index: number; t: number } | null = null;
        for (const layer of this._foliage) {
            if (!layer.count) continue;
            const hit = layer.pickInstance(o, d, tGround + 0.05, foliageDensityScale(layer), foliageEffectiveCull(layer, sceneCull));
            if (hit && (!best || hit.t < best.t)) best = { layer, index: hit.index, t: hit.t };
        }
        if (best) {
            const point = vec3.scaleAndAdd(vec3.create(), o, d, best.t);
            return { layer: best.layer, index: best.index, point, distance: best.t };
        }
        if (!ground) return null;
        const r = opts.nearRadius ?? 0.75;
        let near: { layer: FoliageLayer; index: number } | null = null;
        let nearD2 = r * r;
        for (const layer of this._foliage) {
            if (!layer.count) continue;
            const cull = foliageEffectiveCull(layer, sceneCull);
            if (cull > 0 && tGround > cull) continue;
            layer.forEachInstanceNear(ground[0], ground[2], r, (index, ix, _iy, iz) => {
                const d2 = (ix - ground[0]) ** 2 + (iz - ground[2]) ** 2;
                if (d2 <= nearD2) { nearD2 = d2; near = { layer, index }; }
            }, foliageDensityScale(layer));
        }
        if (!near) return null;
        const found = near as { layer: FoliageLayer; index: number };
        return { layer: found.layer, index: found.index, point: ground, distance: tGround };
    }

    /**
     * Thin or thicken a layer's plants IN PLACE, from `baseline` (its records as they were, stride 5, see
     * FoliageLayer.instanceRecords): `ratio` 0.5 keeps half of them, 2 doubles them. Never a re-scatter, so a layer
     * placed by hand or by region keeps its shape.
     * - Thinning keeps the instances whose hash (of where they stand) is under `ratio`: lowering it only ever takes
     *   more away, and the same ratio from the same baseline is the same subset, so a slider dragged back restores.
     * - Thickening keeps every one and adds twins beside random ones (a plant's spread to two and a half of it
     *   away), only where this plant's rule may grow and within the landscape. Seeded by the baseline, so a higher
     *   ratio adds to the same twins.
     * Returns how many the layer holds now and whether MAX_INSTANCES stopped the growth.
     */
    public retuneFoliageDensity(layer: FoliageLayer, baseline: ArrayLike<number>, ratio: number): { count: number; clipped: boolean } {
        const n = Math.floor(baseline.length / 5);
        const r = Number.isFinite(ratio) ? Math.max(0, ratio) : 1;
        const out: number[] = [];
        let clipped = false;
        if (r <= 1) {
            for (let i = 0; i < n; i++) {
                const b = i * 5;
                // As saved (float32), so the subset is the same after a reload.
                if (r >= 1 || hash01(Math.fround(baseline[b]), Math.fround(baseline[b + 2]), Math.fround(baseline[b + 3]), 0xd3a5) < r)
                    out.push(baseline[b], baseline[b + 1], baseline[b + 2], baseline[b + 3], baseline[b + 4]);
            }
        } else {
            for (let i = 0; i < n * 5; i++) out.push(baseline[i]);
            const entry = this._activeFoliageRules().find(e => foliageRuleKey(e.rule) === layer.key);
            const wanted = Math.round(n * (r - 1));
            const extra = Math.min(wanted, Math.max(0, MAX_INSTANCES - n));
            if (extra < wanted) clipped = true;
            if (entry && n > 0 && extra > 0) {
                const rng = seededRandom((0x5f1a9e ^ Math.imul(n, 0x9e3779b1)) >>> 0);
                const { min, max } = layer.prototypeBounds();
                const footprint = Math.max(Math.abs(min[0]), Math.abs(max[0]), Math.abs(min[2]), Math.abs(max[2]));
                const { minScale, maxScale } = layer.params;
                const reach = Math.max(0.5, footprint * (minScale + maxScale) / 2);
                const half = this._cfg.size / 2;
                let added = 0;
                for (let tries = 0; added < extra && tries < extra * 4; tries++) {
                    const j = Math.floor(rng() * n) * 5;
                    const a = rng() * Math.PI * 2, dist = reach * (1 + rng() * 1.5);
                    const yaw = rng() * Math.PI * 2, scale = minScale + rng() * (maxScale - minScale);
                    const x = baseline[j] + Math.cos(a) * dist, z = baseline[j + 2] + Math.sin(a) * dist;
                    const lx = x - this._origin[0], lz = z - this._origin[2];
                    if (Math.abs(lx) > half || Math.abs(lz) > half) continue;
                    if (!this._foliageAllowedAt(entry.rule.name, entry.layerIndex, this.layerWeightsAt(lx, lz), entry.surface)) continue;
                    if (out.length / 5 >= MAX_INSTANCES) { clipped = true; break; }
                    out.push(x, this._origin[1] + this.heightAt(lx, lz), z, yaw, scale);
                    added++;
                }
            }
        }
        layer.setInstances(out);
        return { count: layer.count, clipped };
    }

    // --- physics ------------------------------------------------------------------------------

    /** Build the cannon-es data grid (data[i][j], i along +X, j along -Z after the body rotation). */
    private _heightfieldData(): number[][] {
        const R = this._R, data: number[][] = new Array(R);
        for (let i = 0; i < R; i++) {
            const col = new Array(R);
            for (let j = 0; j < R; j++) col[j] = this._heights[(R - 1 - j) * R + i];
            data[i] = col;
        }
        return data;
    }

    /** The static heightfield collider, laid out the physics layer's way: from its corner, i along +X, j along -Z. */
    private _makeBody(): PhysicsBody {
        const half = this._cfg.size / 2;
        const body = new PhysicsBody({ name: 'terrain', position: [this._origin[0] - half, this._origin[1], this._origin[2] + half] });
        body.addCollider({ shape: { kind: 'heightfield', heights: this._heightfieldData(), elementSize: this._element } });
        return body;
    }

    /**
     * Create/refresh the static heightfield body and keep it in `physics`' world (self-heals: a world that
     * was cleared gets it back). It collides as the default surface.
     */
    public ensureRegistered(physics: PhysicsSystem): void {
        this._physics = physics;
        if (!this._body) {
            this._body = this._makeBody();
            physics.addBody(this._body);
            this._bodyDirty = false;
            this._lastBodyBuild = Date.now();
            return;
        }
        if (!physics.hasBody(this._body)) physics.addBody(this._body);
        // Rebuild at most a few times per second so a continuous sculpt drag doesn't rebuild every frame.
        if (this._bodyDirty && Date.now() - this._lastBodyBuild > 200) this._rebuildBody();
    }

    /**
     * Refresh the pooled static colliders around `camPos` for collidable foliage. Driven once per step by
     * PhysicsSystem, so colliders only exist in play mode, never while authoring.
     */
    public updateFoliageColliders(physics: PhysicsSystem, camPos: vec3 | null): void {
        if (!this.foliageColliders.enabled && !this._colliders) return;
        if (!this._colliders) this._colliders = new FoliageColliderField();
        this._colliders.update(physics, this._foliage, camPos, this._origin, this.foliageColliders);
    }

    /** Bodies the foliage collider pool currently has in the world (0 when disabled or in Studio). */
    public get foliageColliderCount(): number { return this._colliders?.activeCount ?? 0; }

    private _rebuildBody(): void {
        if (!this._physics || !this._body) return;
        try {
            this._physics.removeBody(this._body);
            this._body = this._makeBody();
            this._physics.addBody(this._body);
            this._bodyDirty = false;
            this._lastBodyBuild = Date.now();
        } catch (e) {
            Logger.error((e as Error).toString(), 'Terrain');
        }
    }

    /**
     * Release every GPU/physics resource this terrain owns. Must stay idempotent: PhysicsSystem calls it
     * once per frame for a landscape flagged `markForRemoval` until the node leaves the scene.
     */
    public dispose(physics?: PhysicsSystem): void {
        if (this._disposed) return;
        this._disposed = true;
        const p = physics || this._physics;
        if (p && this._body) p.removeBody(this._body);
        this._body = null;
        this._colliders?.dispose(p ?? undefined);
        this._colliders = null;
        // A disposed layer's merged instance buffers reach the renderer through the module-level
        // orphan queue: the foliage pass only walks LIVE landscapes, so nothing else can free them.
        for (const layer of this._foliage) layer.dispose();
        this._foliage = [];
        this._foliageByKey.clear();
        for (const ch of this._chunks) ch.model.mesh.dispose();
        this._chunks = [];
        // The stack's mask texture and layer arrays are exclusively ours, so their GPU objects go too.
        this._stack.dispose();
        this._physics = null;
    }

    // --- serialization ------------------------------------------------------------------------

    private _quantized: { version: number; u16: Uint16Array; min: number; max: number } | null = null;

    /**
     * The heights as a save stores them: Uint16 across their own [min, max] range, half the size of Float32,
     * with sub-millimetre precision for typical terrains. Cached until the heights change. What water bakes key
     * the ground under them on (water/ground.ts), the same in Studio as in a tool that wrote the save.
     */
    public quantizedHeights(): { u16: Uint16Array; min: number; max: number } {
        if (this._quantized && this._quantized.version === this._heightsVersion) return this._quantized;
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < this._heights.length; i++) {
            const h = this._heights[i];
            if (h < min) min = h;
            if (h > max) max = h;
        }
        if (!isFinite(min)) { min = 0; max = 0; }
        const span = (max - min) || 1;
        const u16 = new Uint16Array(this._heights.length);
        for (let i = 0; i < this._heights.length; i++)
            u16[i] = Math.round(((this._heights[i] - min) / span) * 65535);
        this._quantized = { version: this._heightsVersion, u16, min, max };
        return this._quantized;
    }

    public serialize(): any {
        const { u16, min, max } = this.quantizedHeights();

        return {
            size: this._cfg.size,
            resolution: this._cfg.resolution,
            chunkQuads: this._cfg.chunkQuads,
            heightFormat: 'u16',
            heightMin: min,
            heightMax: max,
            heights: bytesToBase64(new Uint8Array(u16.buffer)),
            // The layer stack (base, paint layers, masks). Replaces `splat` + `layers`, which
            // `deserialize` still reads — see TerrainLayerStack.loadLegacy.
            layerStack: this._stack.serialize(),
            foliage: this._foliage.map(f => f.serialize()),
            foliageColliders: { ...this.foliageColliders },
            // Only when linked, so a landscape of its own saves exactly as before.
            ...(this._link ? { link: this._serializeLink() } : {}),
        };
    }

    /**
     * The height grid a serialized landscape carries, `R`² floats, or null when it carries none (a flat one).
     * `heightsU16` is the pre-decoded typed array the published-application loader supplies (inflated out of game.bin);
     * `heights` the base64 form Studio saves.
     */
    private static _decodeHeights(json: any, R: number): Float32Array | null {
        if (!json.heightsU16 && !json.heights) return null;
        const heights = new Float32Array(R * R);
        const bytes: Uint8Array | null = json.heights ? base64ToBytes(json.heights) : null;
        if (json.heightsU16 || json.heightFormat === 'u16') {
            const u16: Uint16Array = json.heightsU16
                ? (json.heightsU16 instanceof Uint16Array
                    ? json.heightsU16
                    : new Uint16Array(json.heightsU16.buffer ?? json.heightsU16))
                : new Uint16Array(bytes!.buffer, bytes!.byteOffset, Math.floor(bytes!.byteLength / 2));
            const min = json.heightMin ?? 0, max = json.heightMax ?? 1;
            const span = (max - min) || 1;
            const n = Math.min(heights.length, u16.length);
            for (let i = 0; i < n; i++) heights[i] = min + (u16[i] / 65535) * span;
        } else {
            // Legacy Float32 heights (scenes saved before the Uint16 format).
            const floats = new Float32Array(bytes!.buffer, bytes!.byteOffset, Math.floor(bytes!.byteLength / 4));
            heights.set(floats.subarray(0, heights.length));
        }
        return heights;
    }

    public static deserialize(json: any, material?: Material): Terrain {
        const config: TerrainConfig = {
            // `renderDensity` and `targetVertsPerTile` may be present in a blob saved while terrain
            // relief was geometry. They are ignored: the mesh is one vertex per height-grid point again.
            size: json.size, resolution: json.resolution, chunkQuads: json.chunkQuads,
            // The stack saves its own mask resolution; without it here the masks would be resampled to
            // the default on every load, losing a resolution chosen at Rebuild or by an import.
            maskResolution: json.maskResolution ?? json.layerStack?.maskRes,
        };
        // The heights first, so the chunks are built once, from them (see the constructor).
        const R = resolveConfig(config).resolution;
        const terrain = new Terrain(config, material, Terrain._decodeHeights(json, R) ?? undefined);
        if (json.foliageColliders)
            terrain.foliageColliders = { ...DEFAULT_FOLIAGE_COLLIDERS, ...json.foliageColliders };
        if (json.layerStack) {
            // `masksData` is the pre-decoded form the published-application loader supplies.
            const masks: Uint8Array | null = json.layerStack.masksData
                ? new Uint8Array(json.layerStack.masksData.buffer ?? json.layerStack.masksData) : null;
            terrain._stack.load(json.layerStack, masks);
        } else {
            // MIGRATION, permanent: every landscape saved before the stack is four slots over a
            // normalized splat. Converted exactly; see TerrainLayerStack.loadLegacy.
            const splatBytes: Uint8Array | null =
                json.splatData ? new Uint8Array(json.splatData.buffer ?? json.splatData)
                    : json.splat ? base64ToBytes(json.splat) : null;
            const legacy: any[] = Array.isArray(json.layers) ? json.layers.slice(0, 4) : [];
            terrain._stack.loadLegacy(legacy, splatBytes, json.splatRes ?? terrain._R);
            // UN-MIGRATED depth, exactly as before the stack: a `depthUnit: 'metres'` stamp means the value
            // was multiplied by `size / tiling` while relief was geometry; divide it back out. Only the
            // terrain has both the stamp and the size, so it happens here.
            if (json.depthUnit === 'metres') {
                const byIndex = [terrain._stack.base.material, ...terrain._stack.paintLayers.map(L => L.material)];
                legacy.forEach((lj, i) => {
                    const tm = byIndex[i];
                    if (lj?.material && tm) tm.displacementScale *= Math.max(lj.tiling ?? tm.tiling, TILING_EPSILON) / Math.max(json.size ?? 200, 1e-6);
                });
            }
        }
        if (Array.isArray(json.foliage)) {
            for (const f of json.foliage) {
                const layer = FoliageLayer.deserialize(f);
                terrain.addFoliage(layer);
                terrain._foliageByKey.set(layer.key, layer); // reuse on further material-driven scatter
            }
            // A serialized layer embeds its own prototype copy, and the layer materials parsed just
            // above carry their own — the two are written at different times, and the rule is the newer
            // of the pair whenever the source model was edited while this scene was closed. Re-deriving
            // here is what keeps a scene from opening stale.
            //
            // AUTHORING ONLY, and that gate is about cost rather than correctness: the two copies can
            // only diverge if something edited one of them, which cannot happen in a published build —
            // where this would just re-parse every prototype's geometry a second time at load.
            //
            // NOT rescatterOnDensityChange: opening a file must never re-roll a user's placement.
            if (authoring.enabled) terrain.refreshFoliagePrototypes();
        }
        // After the heights and the masks: the link's base is what they are less this landscape's own edits.
        if (json.link) terrain._loadLink(json.link);
        return terrain;
    }
}
