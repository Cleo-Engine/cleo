import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { authoring } from "../../eventBus";
import { compilePropertyPath, isTransformPath, type PropertyAccessor } from "../../properties/propertyPath";
import { dataHub } from "../../../data/hub";
import { applyMapping, parseMapping, sameValue, smoothToward, type DataMapping } from "../../../data/mapping";
import type { DataRecord } from "../../../data/source";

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
export type DataMatchBy = 'name' | 'variable' | 'globalId' | 'type' | 'property';
const MATCH_BYS: readonly DataMatchBy[] = ['name', 'variable', 'globalId', 'type', 'property'];

/** What an Element Model offers a binding (duck-typed: the elements feature is not this one's to import). */
interface ElementTarget {
    elementCount: number;
    elementKey(index: number, by: 'globalId' | 'name' | 'type' | 'property', property?: string): string;
    setElementLook(index: number, look: 'color' | 'visible' | 'highlight', value: unknown): boolean;
    elementColor(index: number): readonly number[] | null;
}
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

    /** Run bindings while the scene is edited too (Studio's Live data preview, which puts every value back after). */
    public static previewInStudio = false;

    private _bindAccessors = new Map<Node, PropertyAccessor>();
    private _bindWritten = new Map<Node, unknown>();
    private _bindTargets: BindTarget[] = [];
    /** What it last wrote to each element, by Element Model. */
    private _bindElementWritten = new Map<Node, Map<number, unknown>>();
    private _bindTargetsAt = -Infinity;
    private _bindTargetsSize = -1;
    private _bindVersion = -1;
    private _bindSettingsKey = '';
    private _bindClock = 0;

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
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        if (!this.enabled || !this.source || !this.property) return;
        if (authoring.enabled && !DataBindingNode.previewInStudio) return;
        this.applyNow(delta);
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
        // Nothing new and nothing easing: nothing to write (a stale check still runs while one could turn stale).
        const easing = this.smoothing > 0;
        if (state.version === this._bindVersion && !easing && staleMs <= 0) return;
        this._bindVersion = state.version;

        const unit = state.def.fields.find(f => f.name === this.field)?.unit ?? '';
        const now = Date.now();
        for (const t of targets) {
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

    /** A look of one element: `property` is `color`, `visible` or `highlight`. */
    private _bindWriteElement(node: Node, element: number, value: unknown, delta: number): void {
        if (!isElementTarget(node)) return;
        const look = this.property === 'visible' || this.property === 'highlight' ? this.property : 'color';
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
        if (this.target === 'parent') return this.parent ? [{ node: this.parent, key: null }] : [];
        if (this.target === 'node') {
            const node = this.targetId ? scene.getNodeById(this.targetId) : undefined;
            return node ? [{ node, key: null }] : [];
        }
        // Matching: looked for again when the scene's nodes change, and every so often.
        if (this._bindClock - this._bindTargetsAt < MATCH_REFRESH && scene.nodes.size === this._bindTargetsSize) return this._bindTargets;
        this._bindTargetsAt = this._bindClock;
        this._bindTargetsSize = scene.nodes.size;
        const candidates: Node[] = [];
        if (this.matchIn === 'elements') {
            const model = this.matchRootId ? scene.getNodeById(this.matchRootId) : this.parent;
            const out: BindTarget[] = [];
            if (model && isElementTarget(model)) {
                const by = this.matchBy === 'variable' ? 'property' : this.matchBy;
                for (let i = 0; i < model.elementCount; i++) {
                    const key = model.elementKey(i, by, this.matchVariable);
                    if (key) out.push({ node: model, key, element: i });
                }
            }
            this._bindTargets = out;
            return out;
        }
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
        this._bindTargets = out;
        return out;
    }

    // ---- serialization ----

    protected _serializePayload(): any {
        return {
            source: this.source, field: this.field, key: this.key, target: this.target, targetId: this.targetId,
            matchIn: this.matchIn, matchRootId: this.matchRootId, matchGroup: this.matchGroup, matchBy: this.matchBy,
            matchVariable: this.matchVariable, property: this.property, mapping: this.mapping, smoothing: this.smoothing,
            staleMode: this.staleMode, staleValue: this.staleValue, enabled: this.enabled,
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
