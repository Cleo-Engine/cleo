import { mat3, mat4, quat, vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { FoliageLayer, foliageDensityScale, foliageEffectiveCull } from "../../../terrain/foliage";
import { FoliageColliderField } from "../../../terrain/foliageColliders";
import type { FoliageColliderSettings } from "../../../terrain/foliageColliders";
import type { FoliageCollision, TerrainFoliageRule } from "../../../graphics/material";
import type { PhysicsSystem } from "../../../physics/physicsSystem";
import type { PhysicsBody } from "../../../physics/physicsBody";
import { base64ToBytes, bytesToBase64 } from "../../base64";

/**
 * What an Instanced Model draws, flattened from its Model asset by Studio (utils/instancedPrototype.ts): the shape of
 * a mesh foliage rule (graphics/material.ts TerrainFoliageRule) — LOD0's sub-models with every transform baked into
 * their vertices, the further detail levels, the far impostor, the asset's cull distance — plus the pivot. Embedded in
 * the node, so an application loads it with no model library. Treated as immutable: a change replaces the whole object.
 */
export interface InstancedModelPrototype {
    kind: 'mesh';
    name: string;
    /** The Model asset it was flattened from (Studio's link; the engine ignores it). */
    modelId?: string;
    /** LOD0, one Model.serialize() JSON per material. */
    models: any[];
    lods?: { models: any[]; distance: number }[];
    billboard?: TerrainFoliageRule['billboard'];
    cullDistance?: number;
    /**
     * The point of the prototype an instance's position names and turns about (its own space): the model's own
     * origin, as a placed copy of it stands. Absent = the prototype's origin.
     */
    pivot?: [number, number, number];
    /** What it was flattened from, for Studio to tell when it is stale (instancedPrototype.ts). */
    sourceHash?: string;
}

/** Floats per instance record: position (3), rotation quaternion (4), uniform scale (1). */
export const INSTANCE_STRIDE = 8;
/** The most instances one node holds (FoliageLayer's ceiling). */
export const MAX_MODEL_INSTANCES = 200000;
/** Below this many instances, every one has its collider whatever the distance to the camera. */
export const ALWAYS_COLLIDE_INSTANCES = 256;
const DEFAULT_COLLIDER_RADIUS = 40;

/** One instance as a script reads it: in the node's own space, about the prototype's pivot. */
export interface ModelInstance {
    position: vec3;
    rotation: quat;
    scale: number;
}

const IDENTITY_Q = quat.create();

/**
 * Many copies of ONE model, hand-placed and drawn GPU-instanced: the node holds the model, flattened (`prototype`),
 * and a list of instances — position, rotation and a uniform scale each, in the node's own space — and draws them
 * through the foliage renderer (render/foliage.ts) with the model's LOD levels and impostor, a few draws for all of
 * them. Moving the node moves them all. An instance is not a node: it has no script, no children and no events of its
 * own; a prop that needs one is a placed copy of the model instead (Studio's "Break out").
 *
 * Collision is one simple shape for every instance (`collision`, a foliage collider: box, cylinder or sphere), as
 * static bodies kept round the camera — every instance when there are few. A physics hit on one reports this node;
 * {@link instanceOfBody} names the instance.
 */
export class InstancedModelNode extends Node {
    private _modelId = '';
    private _prototype: InstancedModelPrototype | null = null;
    private _records = new Float32Array(0);
    private _count = 0;
    private _recordsVersion = 0;
    private _castShadows = true;
    private _cullDistance = 0;
    private _collision: FoliageCollision | null = null;
    private _colliderRadius = DEFAULT_COLLIDER_RADIUS;

    /** The layer the renderer draws, built from the prototype on first use (see {@link foliageLayer}). */
    private _layer: FoliageLayer | null = null;
    private _bakedRecords = -1;
    private _bakedTransform = -1;
    private _colliders: FoliageColliderField | null = null;
    private _checksum: { version: number; value: number } | null = null;
    private _bounds: { version: number; box: { min: vec3; max: vec3 } } | null = null;

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'instancedModel', id);
    }

    // --- What it draws -----------------------------------------------------------------------------------------

    /** The Model asset the prototype came from: Studio's link, kept so an edit to the model reaches this node. */
    public get modelId(): string { return this._modelId; }
    public set modelId(id: string) { this._modelId = typeof id === 'string' ? id : ''; }

    /** The flattened model every instance draws, or null before one is chosen. */
    public get prototype(): InstancedModelPrototype | null { return this._prototype; }

    /** Replace what every instance draws. The instances stay where they are. */
    public setPrototype(prototype: InstancedModelPrototype | null): void {
        if (prototype === this._prototype) return;
        this._prototype = prototype && Array.isArray(prototype.models) && prototype.models.length ? prototype : null;
        this._disposeLayer();
    }

    /** The prototype's pivot (its own space): where an instance's position is and what it turns about. */
    public get pivot(): vec3 {
        const p = this._prototype?.pivot;
        return p ? vec3.fromValues(p[0], p[1], p[2]) : vec3.create();
    }

    /** Whether the instances rasterize into the shadow maps. On by default, as a model's are. */
    public get castShadows(): boolean { return this._castShadows; }
    public set castShadows(on: boolean) {
        this._castShadows = !!on;
        if (this._layer) this._layer.castShadows = this._castShadows;
    }

    /** Hide instances further than this from the camera, metres; 0 = never (the default). */
    public get cullDistance(): number { return this._cullDistance; }
    public set cullDistance(metres: number) {
        this._cullDistance = Number.isFinite(metres) && metres > 0 ? metres : 0;
        if (this._layer) this._layer.cullDistance = this._cullDistance;
    }

    /**
     * The node's draw distance IS its instances' cull distance: each instance is culled by its own distance, never
     * the whole set by where the node stands.
     */
    public override get drawDistance(): number { return this._cullDistance; }
    public override set drawDistance(metres: number) {
        const prev = this._cullDistance;
        this.cullDistance = metres;
        this._notifyChange('component', 'drawDistance', prev, this._cullDistance);
    }

    /** The one collider shape every instance stands in (a foliage collider), or null for none. */
    public get collision(): FoliageCollision | null { return this._collision; }
    public set collision(col: FoliageCollision | null) {
        this._collision = col && typeof col === 'object' ? { ...col } : null;
        if (this._layer) this._layer.collision = this._collision;
    }

    /** With more than {@link ALWAYS_COLLIDE_INSTANCES} instances, only those within this many metres of the camera collide. */
    public get colliderRadius(): number { return this._colliderRadius; }
    public set colliderRadius(metres: number) {
        this._colliderRadius = Number.isFinite(metres) && metres > 0 ? metres : DEFAULT_COLLIDER_RADIUS;
    }

    // --- Instances -----------------------------------------------------------------------------------------------

    /** How many instances it has. */
    public get instanceCount(): number { return this._count; }

    /** Bumped by every change to the instances. */
    public get instancesVersion(): number { return this._recordsVersion; }

    /** Instance `index` in the node's own space, or null past the end. */
    public getInstance(index: number, out?: ModelInstance): ModelInstance | null {
        if (!(index >= 0 && index < this._count)) return null;
        const r = this._records, b = index * INSTANCE_STRIDE;
        const res = out ?? { position: vec3.create(), rotation: quat.create(), scale: 1 };
        vec3.set(res.position, r[b], r[b + 1], r[b + 2]);
        quat.set(res.rotation, r[b + 3], r[b + 4], r[b + 5], r[b + 6]);
        res.scale = r[b + 7];
        return res;
    }

    /** Move, turn or resize instance `index` (node space). A rotation or scale left out stays as it is. */
    public setInstance(index: number, position: ArrayLike<number>, rotation?: ArrayLike<number>, scale?: number): void {
        if (!(index >= 0 && index < this._count)) return;
        this._write(index * INSTANCE_STRIDE, position, rotation, scale);
        this._touch();
    }

    /** Add an instance (node space) and return its index, or -1 at the ceiling. */
    public addInstance(position: ArrayLike<number>, rotation: ArrayLike<number> = IDENTITY_Q, scale = 1): number {
        if (this._count >= MAX_MODEL_INSTANCES) return -1;
        this._reserve(this._count + 1);
        const b = this._count * INSTANCE_STRIDE;
        this._records[b + 3] = 0; this._records[b + 4] = 0; this._records[b + 5] = 0; this._records[b + 6] = 1; this._records[b + 7] = 1;
        this._write(b, position, rotation, scale);
        this._count++;
        this._touch();
        return this._count - 1;
    }

    /** Remove instance `index`; the ones after it move down one. */
    public removeInstance(index: number): void {
        if (!(index >= 0 && index < this._count)) return;
        this._records.copyWithin(index * INSTANCE_STRIDE, (index + 1) * INSTANCE_STRIDE, this._count * INSTANCE_STRIDE);
        this._count--;
        this._touch();
    }

    /** Remove every instance. */
    public clearInstances(): void {
        if (this._count === 0) return;
        this._count = 0;
        this._touch();
    }

    /** A copy of every instance record, stride {@link INSTANCE_STRIDE}: what {@link setRecords} puts back. */
    public getRecords(): Float32Array {
        return this._records.slice(0, this._count * INSTANCE_STRIDE);
    }

    /**
     * Replace every instance with `records` (stride {@link INSTANCE_STRIDE}: x, y, z, qx, qy, qz, qw, scale in the
     * node's space). Rotations are normalized; past {@link MAX_MODEL_INSTANCES} dropped.
     */
    public setRecords(records: ArrayLike<number>): void {
        const n = Math.min(Math.floor(records.length / INSTANCE_STRIDE), MAX_MODEL_INSTANCES);
        const out = new Float32Array(n * INSTANCE_STRIDE);
        for (let i = 0; i < n * INSTANCE_STRIDE; i++) out[i] = records[i];
        for (let i = 0; i < n; i++) normalizeRecord(out, i * INSTANCE_STRIDE);
        this._records = out;
        this._count = n;
        this._touch();
    }

    /**
     * Where instance `index` stands in the world, as a frame: its position (the pivot), rotation and scale, the node's
     * world transform applied. What a gizmo on it shows. False past the end.
     */
    public instanceFrame(index: number, out: mat4): boolean {
        if (!(index >= 0 && index < this._count)) return false;
        const r = this._records, b = index * INSTANCE_STRIDE;
        quat.set(TMP_Q, r[b + 3], r[b + 4], r[b + 5], r[b + 6]);
        const s = r[b + 7];
        mat4.fromRotationTranslationScale(out, TMP_Q, [r[b], r[b + 1], r[b + 2]], [s, s, s]);
        mat4.multiply(out, this.worldTransform, out);
        return true;
    }

    /** The matrix instance `index` draws its prototype with: {@link instanceFrame} about the pivot. */
    public instanceWorldMatrix(index: number, out: mat4): boolean {
        if (!this.instanceFrame(index, out)) return false;
        const p = this._prototype?.pivot;
        if (p) mat4.translate(out, out, [-p[0], -p[1], -p[2]]);
        return true;
    }

    /** The instances whose pivot is within `radius` metres of the world point. */
    public instancesNear(point: ArrayLike<number>, radius: number): number[] {
        const out: number[] = [];
        const r2 = radius * radius, m = this.worldTransform, r = this._records;
        for (let i = 0; i < this._count; i++) {
            const b = i * INSTANCE_STRIDE;
            const x = m[0] * r[b] + m[4] * r[b + 1] + m[8] * r[b + 2] + m[12] - point[0];
            const y = m[1] * r[b] + m[5] * r[b + 1] + m[9] * r[b + 2] + m[13] - point[1];
            const z = m[2] * r[b] + m[6] * r[b + 1] + m[10] * r[b + 2] + m[14] - point[2];
            if (x * x + y * y + z * z <= r2) out.push(i);
        }
        return out;
    }

    /** The instance a physics body of this node stands for (a raycast's or overlap's `body`), or -1. */
    public instanceOfBody(body: PhysicsBody): number {
        return this._colliders ? this._colliders.instanceOf(body) : -1;
    }

    /** A stable hash of the instances (what a light bake signs to tell a moved prop). */
    public placementChecksum(): number {
        if (this._checksum?.version === this._recordsVersion) return this._checksum.value;
        const words = new Uint32Array(this._records.buffer, this._records.byteOffset, this._count * INSTANCE_STRIDE);
        let h = 0x811c9dc5 ^ this._count;
        for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 0x01000193) >>> 0;
        this._checksum = { version: this._recordsVersion, value: h >>> 0 };
        return this._checksum.value;
    }

    // --- Drawing -------------------------------------------------------------------------------------------------

    /**
     * The foliage layer the renderer draws (render/foliageLayers.ts), built from the prototype on first use and
     * re-baked whenever the instances or the node's world transform changed: the foliage programs take each
     * instance's WORLD matrix, so the node's transform is folded into them. Null without a prototype.
     */
    public get foliageLayer(): FoliageLayer | null {
        const proto = this._prototype;
        if (!proto) return null;
        if (!this._layer) {
            this._layer = this._buildLayer(proto);
            this._bakedRecords = -1;
        }
        if (this._bakedRecords !== this._recordsVersion || this._bakedTransform !== this.transformVersion) this._bake();
        return this._layer;
    }

    /** The world box round every instance (each one's whole prototype); the node's own unit box when it has none. */
    public override getBoundingBox(): { min: vec3, max: vec3 } {
        const layer = this.foliageLayer;
        if (!layer || layer.count === 0) return super.getBoundingBox();
        if (this._bounds?.version === layer.version) return this._bounds.box;
        const min = vec3.fromValues(Infinity, Infinity, Infinity), max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
        for (const c of layer.cells)
            for (let a = 0; a < 3; a++) { if (c.min[a] < min[a]) min[a] = c.min[a]; if (c.max[a] > max[a]) max[a] = c.max[a]; }
        this._bounds = { version: layer.version, box: { min, max } };
        return this._bounds.box;
    }

    public override getBoundingSphere(): { center: vec3; radius: number } {
        const layer = this.foliageLayer;
        if (!layer || layer.count === 0) return super.getBoundingSphere();
        const box = this.getBoundingBox();
        vec3.lerp(this._worldSphere.center, box.min, box.max, 0.5);
        this._worldSphere.radius = vec3.distance(box.min, box.max) / 2;
        return this._worldSphere;
    }

    /**
     * The instance a world ray meets first, as drawn (each instance's prototype box): what Raycaster asks instead of
     * this node's box, which spans every instance and would take every click inside it. `t` in units of `dir`.
     */
    public raycastNode(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): { t: number; instance: number } | null {
        const layer = this.foliageLayer;
        if (!layer || layer.count === 0) return null;
        const hit = layer.pickInstance(origin, dir, maxT, foliageDensityScale(layer), foliageEffectiveCull(layer, 0));
        if (!hit) return null;
        return { t: hit.t, instance: this._layerToInstance(hit.index) };
    }

    // --- Physics -------------------------------------------------------------------------------------------------

    /**
     * Keep the instances' collider bodies round `camPos` (PhysicsSystem steps this): every instance when there are
     * few, else those within {@link colliderRadius}. None without a collision shape.
     */
    public updateColliders(physics: PhysicsSystem, camPos: vec3 | null): void {
        const layer = this.foliageLayer;
        if (!layer || !this._collision || layer.count === 0) {
            if (this._colliders) this._colliders.dispose(physics);
            this._colliders = null;
            return;
        }
        this._colliders ??= new FoliageColliderField(this);
        const all = layer.count <= ALWAYS_COLLIDE_INSTANCES;
        const settings: FoliageColliderSettings = {
            enabled: true,
            radius: all ? Infinity : this._colliderRadius,
            maxBodies: all ? ALWAYS_COLLIDE_INSTANCES : Math.max(ALWAYS_COLLIDE_INSTANCES, 1024),
        };
        // A node with every instance collidable needs no camera to know which.
        const eye = camPos ?? (all ? (this.worldPosition as vec3) : null);
        this._colliders.update(physics, [layer], eye, this.worldPosition as vec3, settings);
    }

    /** Remove the collider bodies from the world. */
    public disposeColliders(physics?: PhysicsSystem): void {
        this._colliders?.dispose(physics);
        this._colliders = null;
    }

    /** Free the GPU side (the layer is rebuilt the next time it is drawn). */
    public disposeLayer(): void {
        this._disposeLayer();
    }

    // --- Saving --------------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        const records = this._records.subarray(0, this._count * INSTANCE_STRIDE);
        return {
            instancedModel: {
                ...(this._modelId ? { modelId: this._modelId } : {}),
                // By reference: the prototype is immutable, and a copy of its geometry per snapshot would be wasted.
                ...(this._prototype ? { prototype: this._prototype } : {}),
                instances: bytesToBase64(new Uint8Array(records.buffer.slice(records.byteOffset, records.byteOffset + records.byteLength))),
                ...(this._castShadows ? {} : { castShadows: false }),
                ...(this._cullDistance > 0 ? { cullDistance: this._cullDistance } : {}),
                ...(this._collision ? { collision: { ...this._collision } } : {}),
                ...(this._colliderRadius !== DEFAULT_COLLIDER_RADIUS ? { colliderRadius: this._colliderRadius } : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new InstancedModelNode(json.name, json.id);
        const p = json.instancedModel ?? {};
        if (typeof p.modelId === 'string') node._modelId = p.modelId;
        if (p.prototype && typeof p.prototype === 'object') node.setPrototype(p.prototype);
        const records = decodeRecords(p.instances);
        if (records) node.setRecords(records);
        node._castShadows = p.castShadows !== false;
        node.cullDistance = Number(p.cullDistance) || 0;
        node.collision = p.collision ?? null;
        node.colliderRadius = Number(p.colliderRadius) || DEFAULT_COLLIDER_RADIUS;
        Node.finishParse(node, parent, json);
    }

    // --- Internals -----------------------------------------------------------------------------------------------

    private _touch(): void {
        this._recordsVersion++;
    }

    private _reserve(count: number): void {
        const need = count * INSTANCE_STRIDE;
        if (this._records.length >= need) return;
        const next = new Float32Array(Math.max(need, this._records.length * 2, 16 * INSTANCE_STRIDE));
        next.set(this._records.subarray(0, this._count * INSTANCE_STRIDE));
        this._records = next;
    }

    private _write(b: number, position: ArrayLike<number>, rotation?: ArrayLike<number>, scale?: number): void {
        const r = this._records;
        r[b] = position[0]; r[b + 1] = position[1]; r[b + 2] = position[2];
        if (rotation) { r[b + 3] = rotation[0]; r[b + 4] = rotation[1]; r[b + 5] = rotation[2]; r[b + 6] = rotation[3]; }
        if (scale !== undefined && Number.isFinite(scale) && scale > 0) r[b + 7] = scale;
        normalizeRecord(r, b);
    }

    private _buildLayer(proto: InstancedModelPrototype): FoliageLayer {
        const rule: TerrainFoliageRule = {
            kind: 'mesh', id: this.id, name: this.name,
            models: proto.models, lods: proto.lods, billboard: proto.billboard ?? null,
            cullDistance: this._cullDistance, castShadows: this._castShadows,
            ...(this._collision ? { collision: this._collision } : {}),
        };
        const layer = FoliageLayer.fromRule(rule);
        layer.key = this.id;
        layer.placed = true;
        return layer;
    }

    /** Fold the node's world transform into every instance and hand the layer the result. */
    private _bake(): void {
        const layer = this._layer!;
        const n = this._count, r = this._records, m = this.worldTransform;
        // The node's rotation and (uniform) scale: an instance takes them on top of its own.
        mat3.fromMat4(TMP_M3, m);
        const det = mat3.determinant(TMP_M3);
        const sN = Math.cbrt(Math.abs(det)) || 1;
        mat4.getRotation(TMP_QN, m);
        const pivot = this._prototype?.pivot;
        const px = pivot?.[0] ?? 0, py = pivot?.[1] ?? 0, pz = pivot?.[2] ?? 0;
        const records = new Float32Array(n * 5), rotations = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) {
            const b = i * INSTANCE_STRIDE;
            quat.set(TMP_Q, r[b + 3], r[b + 4], r[b + 5], r[b + 6]);
            const s = r[b + 7];
            // Where the prototype's own origin lands in the node: the instance turns and scales about the pivot.
            vec3.set(TMP_V, px, py, pz);
            vec3.transformQuat(TMP_V, TMP_V, TMP_Q);
            const ox = r[b] - TMP_V[0] * s, oy = r[b + 1] - TMP_V[1] * s, oz = r[b + 2] - TMP_V[2] * s;
            records[i * 5] = m[0] * ox + m[4] * oy + m[8] * oz + m[12];
            records[i * 5 + 1] = m[1] * ox + m[5] * oy + m[9] * oz + m[13];
            records[i * 5 + 2] = m[2] * ox + m[6] * oy + m[10] * oz + m[14];
            records[i * 5 + 3] = 0;
            records[i * 5 + 4] = s * sN;
            quat.multiply(TMP_Q, TMP_QN, TMP_Q);
            quat.normalize(TMP_Q, TMP_Q);
            rotations.set(TMP_Q, i * 4);
        }
        layer.setPlacements(records, rotations);
        this._bakedRecords = this._recordsVersion;
        this._bakedTransform = this.transformVersion;
        this._bounds = null;
    }

    /** The layer's instance index is the node's: setPlacements keeps the order it was given. */
    private _layerToInstance(index: number): number {
        return index;
    }

    private _disposeLayer(): void {
        if (this._layer) this._layer.dispose();
        this._layer = null;
        this._bakedRecords = -1;
        this._bounds = null;
    }
}

const TMP_Q = quat.create();
const TMP_QN = quat.create();
const TMP_V = vec3.create();
const TMP_M3 = mat3.create();

/** Normalize record `b`'s rotation (identity when degenerate) and keep its scale positive. */
function normalizeRecord(r: Float32Array, b: number): void {
    const x = r[b + 3], y = r[b + 4], z = r[b + 5], w = r[b + 6];
    const len = Math.hypot(x, y, z, w);
    if (len > 1e-8 && Number.isFinite(len)) { r[b + 3] = x / len; r[b + 4] = y / len; r[b + 5] = z / len; r[b + 6] = w / len; }
    else { r[b + 3] = 0; r[b + 4] = 0; r[b + 5] = 0; r[b + 6] = 1; }
    if (!(r[b + 7] > 0) || !Number.isFinite(r[b + 7])) r[b + 7] = 1;
}

/** Saved instances: base64 float32 (what {@link InstancedModelNode} writes), or the floats themselves. */
function decodeRecords(value: unknown): ArrayLike<number> | null {
    if (typeof value === 'string' && value.length) {
        const bytes = base64ToBytes(value);
        return new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
    }
    if (value instanceof Float32Array || Array.isArray(value)) return value as ArrayLike<number>;
    return null;
}
