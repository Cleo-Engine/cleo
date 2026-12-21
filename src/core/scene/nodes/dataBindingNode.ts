import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { authoring } from "../../eventBus";
import { compilePropertyPath, isTransformPath, type PropertyAccessor } from "../../properties/propertyPath";
import { dataHub } from "../../../data/hub";
import { applyMapping, parseMapping, sameValue, smoothToward, type DataMapping } from "../../../data/mapping";
import type { DataRecord } from "../../../data/source";
import { Logger } from "../../logger";
import { BoundAssetCancelled, isBoundAssetTarget, type BoundAssetRequest, type BoundAssetTarget } from "../boundAsset";

/** @experimental What a binding does with a reading: write it into a property, or have its parent show the asset it names. */
export type DataBindingMode = 'property' | 'asset';
/** @experimental */
export const DATA_BINDING_MODES: readonly DataBindingMode[] = ['property', 'asset'];

/**
 * @experimental What {@link DataBindingNode.onRecord} gets beside the record: the parent, typed as the script expects it, and the way
 * to have it show an asset.
 */
export interface DataBindingContext<Parent extends Node = Node> {
    /** The node the asset shows in: the binding's parent. */
    readonly parent: Parent | null;
    /** Aborted when a newer record arrives, or the binding is disabled, moved or removed: stop work for this one. */
    readonly signal: AbortSignal;
    /**
     * Have the parent load and show `request`. Resolves once it shows. Asking again for what is already showing or
     * loading does nothing new. A different request cancels the one still loading: only the latest shows.
     */
    request<Options = unknown>(request: BoundAssetRequest<Options>): Promise<void>;
}

/** Which nodes a Data Binding writes to. */
export type DataBindingTarget = 'parent' | 'node' | 'match';
export const DATA_BINDING_TARGETS: readonly DataBindingTarget[] = ['parent', 'node', 'match'];

/**
 * Where a matching binding looks for what it writes: the nodes under a node (its parent unless one is named), the
 * nodes in a group, or the elements of an Element Model (its parent, or the one named).
 */
export type DataMatchIn = 'children' | 'group' | 'elements';
/**
 * What a node or an element is matched to a record's key by: its name, or one of its variables (a node); its id in
 * its source, its type, or one of its properties by `Set.Property` (an element; Variable names the property).
 */
export type DataMatchBy = 'name' | 'variable' | 'globalId' | 'type' | 'typeName' | 'material' | 'classification' | 'system' | 'property';
const MATCH_BYS: readonly DataMatchBy[] = ['name', 'variable', 'globalId', 'type', 'typeName', 'material', 'classification', 'system', 'property'];

/** What an Element Model offers a binding (duck-typed: the elements feature is not this one's to import). */
interface ElementTarget {
    elementCount: number;
    /** Moves when its elements change (new element data): what makes a binding match them again. */
    elementVersion?: number;
    /** Moves when its elements' property sets arrive later than they did: what makes a binding by a property match again. */
    propertiesVersion?: number;
    elementKey(index: number, by: Exclude<DataMatchBy, 'variable'>, property?: string): string;
    /** Every key an element is matched by (several for a list: its systems); elementKey's alone when absent. */
    elementKeys?(index: number, by: Exclude<DataMatchBy, 'variable'>, property?: string): string[];
    setElementLook(index: number, look: 'color' | 'visible' | 'highlight' | 'ghost', value: unknown): boolean;
    elementColor(index: number): readonly number[] | null;
    setElementProperty?(index: number, path: string, value: string | number | boolean | null): boolean;
}

/** The property path that writes an element's live property: `properties.Set.Name`. */
const ELEMENT_PROPERTY_PREFIX = 'properties.';
const isElementTarget = (n: unknown): n is ElementTarget =>
    !!n && typeof (n as ElementTarget).elementKey === 'function' && typeof (n as ElementTarget).setElementLook === 'function';

/** One thing a binding writes to: a node, or one element of an Element Model. */
interface BindTarget { node: Node; key: string | null; element?: number }
/** What a binding writes when its reading is stale (older than the source's Stale after): nothing new, or a set value. */
export type DataStaleMode = 'keep' | 'value';

/** How often (seconds) a matching binding looks again for the nodes it matches, besides when one is added or removed. */
const MATCH_REFRESH = 1;

/**
 * A Data Binding: it writes one field of a live data source (src/data) into a property of a node, every time a new
 * reading arrives, with no script. It writes to its parent (the default), to a node it names, or to every node whose
 * name or variable matches a record's key: one binding colours a whole floor of rooms, each by its own sensor.
 *
 * The reading goes through a mapping first: as it is, scaled from a range to another, a colour off a gradient, by
 * thresholds, looked up by name, or as text with its unit. `smoothing` eases toward each new value; a reading older
 * than the source's Stale after writes `staleValue` instead (or nothing new).
 *
 * It runs in Play and in a published application, not while the scene is being edited (unless {@link previewInStudio}).
 */
export class DataBindingNode extends Node {
    /** The data source, by id (or name). */
    public source: string = '';
    /** The field written. */
    public field: string = '';
    /** With `parent` or `node`: the thing whose reading is written (a record's key). Empty: the latest of any. */
    public key: string = '';
    public target: DataBindingTarget = 'parent';
    /** With `node`: the node written. */
    public targetId: string | null = null;
    public matchIn: DataMatchIn = 'children';
    /** With `match` under `children`: the node whose descendants are matched. Empty: this binding's parent. */
    public matchRootId: string | null = null;
    /** With `match` in a `group`: the group. */
    public matchGroup: string = '';
    public matchBy: DataMatchBy = 'name';
    /** With `match` by `variable`: the variable holding each node's key. */
    public matchVariable: string = '';
    /** The property written, by dotted path (`visible`, `light.intensity`, `model.material.properties.baseColor`). */
    public property: string = '';
    public mapping: DataMapping = { kind: 'direct' };
    /** Seconds to ease toward a new value (numbers, vectors and colours); 0 writes it at once. */
    public smoothing: number = 0;
    public staleMode: DataStaleMode = 'keep';
    public staleValue: unknown = null;
    public enabled: boolean = true;
    /**
     * `property` (the default): the reading is written into {@link property}. `asset`: each new record goes to
     * {@link onRecord}, which has the parent show the asset it names (a model, a point cloud, splats, a volume scan, a sound's sample or a sprite's image).
     */
    public mode: DataBindingMode = 'property';
    /**
     * Asset mode, under a Model or a Decal: the slot of its material the record's texture shows in (`baseColorTexture`,
     * `normalMap`, ...); empty, the parent shows the asset itself (a Model: a whole model). What the default
     * {@link onRecord} asks for; a script names its own (`options.slot`).
     */
    public textureSlot: string = '';

    /** Run bindings while the scene is edited too (Studio's Live data preview, which puts every value back after). */
    public static previewInStudio = false;

    private _bindAccessors = new Map<Node, PropertyAccessor>();
    private _bindWritten = new Map<Node, unknown>();
    private _bindTargets: BindTarget[] = [];
    /** The targets by key (matching only), for writing just the things whose readings arrived. */
    private _bindIndex: Map<string, BindTarget[]> | null = null;
    /** The target list last written in full: another one (matched again) is written in full once. */
    private _bindTargetsWritten: BindTarget[] | null = null;
    /** The Element Model matched and its element version, when matching elements. */
    private _bindElementModel: Node | null = null;
    private _bindElementVersion = -1;
    private _bindPropertiesVersion = -1;
    /** What it last wrote to each element, by Element Model. */
    private _bindElementWritten = new Map<Node, Map<number, unknown>>();
    private _bindTargetsAt = -Infinity;
    private _bindTargetsSize = -1;
    private _bindVersion = -1;
    private _bindSettingsKey = '';
    private _bindClock = 0;

    // Asset mode. The record last handed to onRecord, and the parent it went to.
    private _assetRecord: DataRecord | null = null;
    private _assetParent: BoundAssetTarget | null = null;
    /** Aborted by the next record: the context signal. */
    private _recordAbort: AbortController | null = null;
    /** Aborted by a different request: the signal the parent loads with. */
    private _loadAbort: AbortController | null = null;
    /** The request loading, and the one showing, as comparable keys; and the promise of the one loading. */
    private _pendingKey = '';
    private _shownKey = '';
    private _pending: Promise<void> | null = null;
    /** Objects in requests (a material) by identity, for {@link _requestKey}. */
    private _objectIds = new WeakMap<object, number>();

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'dataBinding', id);
    }

    /** What it last wrote to each node. */
    public get written(): ReadonlyMap<Node, unknown> { return this._bindWritten; }

    /** Look for its nodes again and write every value again (after changing what it binds, in Play). */
    public refresh(): void {
        this._bindAccessors.clear();
        this._bindWritten.clear();
        this._bindElementWritten.clear();
        this._bindTargetsAt = -Infinity;
        this._bindVersion = -1;
        this._bindElementModel = null;
        this._bindTargetsWritten = null;
        // Asset mode: the last record goes to onRecord again, so a changed slot shows (an unchanged request loads nothing).
        this._assetRecord = null;
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        if (authoring.enabled && !DataBindingNode.previewInStudio) return;
        if (this.mode === 'asset') { this.applyAssetNow(); return; }
        if (!this.enabled || !this.source || !this.property) return;
        this.applyNow(delta);
    }

    /**
     * Asset mode: called with each new record of the thing it binds (its {@link key}, else any). A binding script
     * overrides it to choose what the parent shows and how (`binding.request({ asset, options })`); by default it
     * shows the asset named by the record's {@link field}, an address or a template.
     *
     *   onRecord(record: DataRecord, binding: DataBindingContext<ModelNode>) {
     *       const url = `https://scans.example/${record.values.scan}.glb`
     *       binding.request({ asset: url, options: { reveal: 'progressive' } })
     *   }
     */
    public onRecord(record: DataRecord, binding: DataBindingContext): void | Promise<void> {
        const asset = this.field ? record.values[this.field] : undefined;
        if (typeof asset !== 'string' || !asset) return;
        const request = this.textureSlot ? { asset, options: { slot: this.textureSlot } } : { asset };
        binding.request(request).catch(() => { /* reported by the binding */ });
    }

    /** Asset mode: hand the newest record to {@link onRecord}, once per record. */
    public applyAssetNow(): void {
        const parent = isBoundAssetTarget(this.parent) ? this.parent : null;
        // Moved (or its parent can show no asset): what it showed in the old parent goes with it.
        if (parent !== this._assetParent) this._releaseAsset();
        if (!this.enabled || !this.source) { this._cancelAsset(); return; }
        const state = dataHub().use(this.source);
        if (!state) return;
        const record = this.key ? state.latest.get(this.key) ?? null : state.last;
        if (!record || record === this._assetRecord) return;
        this._assetRecord = record;
        const staleMs = state.def.staleAfter * 1000;
        if (staleMs > 0 && Date.now() - record.time > staleMs) return;
        this._assetParent = parent;
        this._recordAbort?.abort();
        const abort = this._recordAbort = new AbortController();
        const context: DataBindingContext = {
            parent: this.parent,
            signal: abort.signal,
            request: request => this._requestAsset(request, abort.signal),
        };
        try {
            const result = this.onRecord(record, context);
            if (result && typeof (result as Promise<void>).then === 'function') (result as Promise<void>).catch(e => this._reportAsset(e));
        } catch (e) { this._reportAsset(e); }
    }

    private _requestAsset(request: BoundAssetRequest<unknown>, recordSignal: AbortSignal): Promise<void> {
        const asset = typeof request?.asset === 'string' ? request.asset : '';
        if (recordSignal.aborted) return Promise.reject(new BoundAssetCancelled(asset));
        const parent = this._assetParent;
        if (!parent) return this._refuse(new Error(`${this.name}: its parent cannot show a bound asset (a Model, Decal, Element Model, Point Cloud, Gaussian Splats, Volume Scan, Sound, Sprite or Skybox can, when its feature is installed)`));
        if (!asset) return this._refuse(new Error(`${this.name}: a request names no asset`));
        const key = this._requestKey(request);
        if (key === this._pendingKey && this._pending) return this._pending;
        if (key === this._shownKey && !this._pendingKey) return Promise.resolve();
        this._loadAbort?.abort();
        const abort = this._loadAbort = new AbortController();
        this._pendingKey = key;
        const auth = dataHub().state(this.source)?.def.auth === 'cookies' ? 'cookies' : 'none';
        const pending = this._pending = parent.applyBoundAsset(request, abort.signal, { auth }).then(
            () => { if (this._loadAbort === abort) { this._shownKey = key; this._pendingKey = ''; this._pending = null; } },
            error => {
                if (this._loadAbort === abort) { this._pendingKey = ''; this._pending = null; }
                if (!(error instanceof BoundAssetCancelled)) this._reportAsset(error);
                throw error;
            });
        return pending;
    }

    /** A request that cannot be made: said (a script's own catch only sees it), and refused. */
    private _refuse(error: Error): Promise<void> {
        this._reportAsset(error);
        return Promise.reject(error);
    }

    /** A request as a comparable key: its asset and options, an object that is not plain data (a material) by identity. */
    private _requestKey(request: BoundAssetRequest<unknown>): string {
        const ids = this._objectIds;
        return JSON.stringify([request.asset, request.options ?? null], (_k, v) => {
            if (typeof v === 'function') return `fn:${String(v)}`;
            if (v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype) {
                let id = ids.get(v);
                if (id === undefined) ids.set(v, id = ++this._objectCount);
                return `object:${id}`;
            }
            return v;
        });
    }
    private _objectCount = 0;

    private _reportAsset(error: unknown): void {
        if (error instanceof BoundAssetCancelled) return;
        Logger.error(`${this.name}: ${String((error as Error)?.message ?? error)}`, 'Data');
    }

    /** Stop what is loading; what shows stays. */
    private _cancelAsset(): void {
        this._recordAbort?.abort();
        this._loadAbort?.abort();
        this._recordAbort = this._loadAbort = null;
        this._pendingKey = '';
        this._pending = null;
    }

    /** Stop what is loading and take what it showed out of the parent it showed in. */
    private _releaseAsset(): void {
        this._cancelAsset();
        if (this._assetParent && this._shownKey) this._assetParent.clearBoundAsset();
        this._assetParent = null;
        this._assetRecord = null;
        this._shownKey = '';
    }

    public override get scene() { return super.scene; }
    public override set scene(scene) {
        super.scene = scene;
        if (!scene) this._releaseAsset();
    }

    /** Write what the source holds now. `delta` drives smoothing. */
    public applyNow(delta: number = 0): void {
        const state = dataHub().use(this.source);
        if (!state) return;
        this._bindClock += delta;
        const settings = `${this.source}|${this.field}|${this.key}|${this.target}|${this.targetId}|${this.matchIn}|${this.matchRootId}|${this.matchGroup}|${this.matchBy}|${this.matchVariable}|${this.property}|${JSON.stringify(this.mapping)}|${this.staleMode}`;
        if (settings !== this._bindSettingsKey) { this._bindSettingsKey = settings; this.refresh(); }

        const targets = this._bindTargetsNow();
        const staleMs = state.def.staleAfter * 1000;
        const fresh = targets !== this._bindTargetsWritten;
        // Nothing new and nothing easing: nothing to write (a stale check still runs while one could turn stale).
        const easing = this.smoothing > 0;
        if (state.version === this._bindVersion && !easing && staleMs <= 0 && !fresh) return;
        // Matching, with nothing easing or turning stale: only the things whose readings arrived since the last write.
        let list = targets;
        if (!fresh && !easing && staleMs <= 0 && this._bindIndex && this._bindVersion >= 0) {
            const keys = dataHub().changedKeys(this.source, this._bindVersion);
            if (keys) {
                list = [];
                for (const k of keys) { const hit = this._bindIndex.get(k); if (hit) for (const t of hit) list.push(t); }
            }
        }
        this._bindVersion = state.version;
        this._bindTargetsWritten = targets;

        const unit = state.def.fields.find(f => f.name === this.field)?.unit ?? '';
        const now = Date.now();
        for (const t of list) {
            const record: DataRecord | null = t.key !== null ? state.latest.get(t.key) ?? null : this.key ? state.latest.get(this.key) ?? null : state.last;
            const stale = !!record && staleMs > 0 && now - record.time > staleMs;
            let value: unknown;
            if (!record) continue;
            if (stale) {
                if (this.staleMode !== 'value') continue;
                value = this.staleValue;
            } else {
                const raw = this.field ? record.values[this.field] : undefined;
                if (raw === undefined) continue;
                value = applyMapping(this.mapping, raw, unit);
            }
            if (value === undefined) continue;
            if (t.element !== undefined) this._bindWriteElement(t.node, t.element, value, delta);
            else this._bindWrite(t.node, value, delta);
        }
    }

    /**
     * How well the source's keys reach what this binding matches, as the source and the matches stand now: how many
     * keys it has, how many reach something (a node, an element), a few that reach nothing, and how many of the things
     * matched have no reading. Null when it does not match by key. For the inspector: counted when asked.
     */
    public matchCoverage(): { keys: number; matched: number; unmatched: string[]; targets: number; withoutReading: number } | null {
        if (this.mode === 'asset' || this.target !== 'match') return null;
        const state = dataHub().use(this.source);
        this._bindTargetsNow();
        const index = this._bindIndex;
        if (!state || !index) return null;
        let matched = 0;
        const unmatched: string[] = [];
        for (const key of state.latest.keys()) {
            if (index.has(key)) matched++;
            else if (unmatched.length < 5) unmatched.push(key);
        }
        let withoutReading = 0;
        for (const key of index.keys()) if (!state.latest.has(key)) withoutReading++;
        return { keys: state.latest.size, matched, unmatched, targets: index.size, withoutReading };
    }

    /** {@link matchCoverage} in a line, '' when it does not match by key. */
    public get matchCoverageText(): string {
        const c = this.matchCoverage();
        if (!c) return '';
        if (!c.keys) return `No readings yet; ${c.targets.toLocaleString('en-US')} keys to match`;
        const miss = c.unmatched.length ? `; none for ${c.unmatched.map(k => `'${k}'`).join(', ')}${c.keys - c.matched > c.unmatched.length ? '…' : ''}` : '';
        return `${c.matched.toLocaleString('en-US')} of ${c.keys.toLocaleString('en-US')} keys match${miss}`;
    }

    /**
     * A look of one element: `property` is `color`, `visible`, `highlight` or `ghost`; or one of its live properties,
     * `properties.Set.Name` (a reading the element then holds as its own, never saved).
     */
    private _bindWriteElement(node: Node, element: number, value: unknown, delta: number): void {
        if (!isElementTarget(node)) return;
        if (this.property.startsWith(ELEMENT_PROPERTY_PREFIX)) {
            if (!node.setElementProperty) return;
            if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return;
            let written = this._bindElementWritten.get(node);
            if (!written) this._bindElementWritten.set(node, written = new Map());
            if (written.has(element) && written.get(element) === value) return;
            if (!node.setElementProperty(element, this.property.slice(ELEMENT_PROPERTY_PREFIX.length), value)) return;
            written.set(element, value);
            this._bindWritten.set(node, true);
            return;
        }
        const look = this.property === 'visible' || this.property === 'highlight' || this.property === 'ghost' ? this.property : 'color';
        let written = this._bindElementWritten.get(node);
        if (!written) this._bindElementWritten.set(node, written = new Map());
        if (look === 'color' && isNumbers(value) && value.length > 3) value = Array.from(value).slice(0, 3);
        const before = written.get(element) ?? (look === 'color' ? node.elementColor(element) ?? undefined : undefined);
        const next = look === 'color' && this.smoothing > 0 && before !== undefined ? smoothToward(before, value, this.smoothing, delta) : value;
        if (written.has(element) && sameValue(written.get(element), next)) return;
        if (!node.setElementLook(element, look, next)) return;
        written.set(element, snapshot(next));
        this._bindWritten.set(node, true);
    }

    private _bindWrite(node: Node, value: unknown, delta: number): void {
        let accessor = this._bindAccessors.get(node);
        if (!accessor) this._bindAccessors.set(node, accessor = compilePropertyPath(node, this.property));
        const current = accessor.get();
        // A colour off a gradient is [r, g, b, a]; a property holding three takes the first three.
        if (isNumbers(current) && isNumbers(value) && value.length > current.length) value = Array.from(value).slice(0, current.length);
        const before = this._bindWritten.get(node) ?? snapshot(current);
        const next = this.smoothing > 0 && before !== undefined ? smoothToward(before, value, this.smoothing, delta) : value;
        if (this._bindWritten.has(node) && sameValue(this._bindWritten.get(node), next)) return;
        if (!accessor.set(next)) return;
        this._bindWritten.set(node, snapshot(next));
        if (isTransformPath(this.property)) node.updateTransforms(node.parent ? node.parent.worldTransform : null);
    }

    private _bindTargetsNow(): BindTarget[] {
        const scene = this._scene;
        if (!scene) return [];
        if (this.target === 'parent' || this.target === 'node') {
            const node = this.target === 'parent' ? this.parent : this.targetId ? scene.getNodeById(this.targetId) ?? null : null;
            // The same list while it is the same node, so a frame with no new reading writes nothing.
            const before = this._bindTargets;
            if (node ? before.length === 1 && before[0].node === node && before[0].key === null : before.length === 0) return before;
            this._bindIndex = null;
            return this._bindTargets = node ? [{ node, key: null }] : [];
        }
        if (this.matchIn === 'elements') {
            // Matched again only when the model, or its elements, change: a hundred thousand keys are not cheap to make.
            const model = this.matchRootId ? scene.getNodeById(this.matchRootId) ?? null : this.parent;
            const by = this.matchBy === 'variable' ? 'property' : this.matchBy;
            const version = model && isElementTarget(model) ? model.elementVersion ?? 0 : -1;
            // Only a match by a property reads the sets: one by GlobalId or name stays as it was when they arrive.
            const propertiesVersion = by === 'property' && model && isElementTarget(model) ? model.propertiesVersion ?? 0 : -1;
            if (model === this._bindElementModel && version === this._bindElementVersion && propertiesVersion === this._bindPropertiesVersion
                && this._bindTargetsAt !== -Infinity) return this._bindTargets;
            this._bindElementModel = model;
            this._bindElementVersion = version;
            this._bindPropertiesVersion = propertiesVersion;
            this._bindTargetsAt = this._bindClock;
            const out: BindTarget[] = [];
            if (model && isElementTarget(model)) {
                for (let i = 0; i < model.elementCount; i++) {
                    if (model.elementKeys) {
                        for (const key of model.elementKeys(i, by, this.matchVariable)) if (key) out.push({ node: model, key, element: i });
                    } else {
                        const key = model.elementKey(i, by, this.matchVariable);
                        if (key) out.push({ node: model, key, element: i });
                    }
                }
            }
            return this._setTargets(out);
        }
        // Matching nodes: looked for again when the scene's nodes change, and every so often.
        if (this._bindClock - this._bindTargetsAt < MATCH_REFRESH && scene.nodes.size === this._bindTargetsSize) return this._bindTargets;
        this._bindTargetsAt = this._bindClock;
        this._bindTargetsSize = scene.nodes.size;
        const candidates: Node[] = [];
        if (this.matchIn === 'group') candidates.push(...scene.nodesInGroup(this.matchGroup));
        else {
            const root = this.matchRootId ? scene.getNodeById(this.matchRootId) : this.parent;
            const walk = (n: Node) => { for (const c of n.children) { candidates.push(c); walk(c); } };
            if (root) walk(root);
        }
        const out: BindTarget[] = [];
        for (const node of candidates) {
            if (node === this || node instanceof DataBindingNode || node.name.startsWith('__')) continue;
            const key = this.matchBy === 'variable' ? node.getVariable(this.matchVariable) : node.name;
            if (key === undefined || key === null || key === '') continue;
            out.push({ node, key: String(key) });
        }
        // The same nodes as before: the same list, so it is not written in full again.
        const before = this._bindTargets;
        if (before.length === out.length && before.every((t, i) => t.node === out[i].node && t.key === out[i].key)) return before;
        return this._setTargets(out);
    }

    private _setTargets(out: BindTarget[]): BindTarget[] {
        const index = new Map<string, BindTarget[]>();
        for (const t of out) {
            if (t.key === null) continue;
            const hit = index.get(t.key);
            if (hit) hit.push(t); else index.set(t.key, [t]);
        }
        this._bindTargets = out;
        this._bindIndex = index;
        return out;
    }

    // ---- serialization ----

    protected _serializePayload(): any {
        return {
            source: this.source, field: this.field, key: this.key, target: this.target, targetId: this.targetId,
            matchIn: this.matchIn, matchRootId: this.matchRootId, matchGroup: this.matchGroup, matchBy: this.matchBy,
            matchVariable: this.matchVariable, property: this.property, mapping: this.mapping, smoothing: this.smoothing,
            staleMode: this.staleMode, staleValue: this.staleValue, enabled: this.enabled,
            ...(this.mode !== 'property' ? { mode: this.mode } : {}),
            ...(this.textureSlot ? { textureSlot: this.textureSlot } : {}),
        };
    }

    public static readSettings(node: DataBindingNode, json: any): void {
        const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
        node.source = str(json.source, node.source);
        node.field = str(json.field, node.field);
        node.key = str(json.key, node.key);
        if (DATA_BINDING_TARGETS.includes(json.target)) node.target = json.target;
        node.targetId = typeof json.targetId === 'string' && json.targetId ? json.targetId : null;
        if (json.matchIn === 'children' || json.matchIn === 'group' || json.matchIn === 'elements') node.matchIn = json.matchIn;
        node.matchRootId = typeof json.matchRootId === 'string' && json.matchRootId ? json.matchRootId : null;
        node.matchGroup = str(json.matchGroup, node.matchGroup);
        if (MATCH_BYS.includes(json.matchBy)) node.matchBy = json.matchBy;
        node.matchVariable = str(json.matchVariable, node.matchVariable);
        node.property = str(json.property, node.property);
        if (json.mapping !== undefined) node.mapping = parseMapping(json.mapping);
        if (typeof json.smoothing === 'number' && json.smoothing >= 0) node.smoothing = json.smoothing;
        if (json.staleMode === 'keep' || json.staleMode === 'value') node.staleMode = json.staleMode;
        if ('staleValue' in json) node.staleValue = json.staleValue;
        if (typeof json.enabled === 'boolean') node.enabled = json.enabled;
        if (DATA_BINDING_MODES.includes(json.mode)) node.mode = json.mode;
        node.textureSlot = str(json.textureSlot, node.textureSlot);
    }

    public static parse(parent: Node, json: any): void {
        const node = new DataBindingNode(json.name, json.id);
        DataBindingNode.readSettings(node, json);
        Node.finishParse(node, parent, json);
    }
}

function isNumbers(v: unknown): v is ArrayLike<number> {
    return (Array.isArray(v) && v.every(x => typeof x === 'number')) || (ArrayBuffer.isView(v) && !(v instanceof DataView));
}

/** A copy that later writes into the same array cannot change. */
function snapshot(v: unknown): unknown {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return Array.from(v as unknown as ArrayLike<number>);
    if (Array.isArray(v)) return v.slice();
    return v;
}
