import { v4 as uuidv4 } from 'uuid';
import { quat, vec3 } from "gl-matrix";
import { Node } from "./node";
import { ModelNode } from "./modelNode";
import { Model } from "../../../graphics/model";
import { Material } from "../../../graphics/material";
import { ElementStates, ELEMENT_GHOST, ELEMENT_HIDDEN, ELEMENT_HIGHLIGHT } from "../../../graphics/elementStates";
import { ContentReveal } from "./contentSource";
import type { BoundAssetAccess, BoundAssetRequest, BoundAssetState, BoundAssetTarget, BoundElementOptions } from "../boundAsset";
import {
    decodeRanges, decodeWords, elementAtIndex, elementProperty, elementPropertyUnit, parseElementTable,
    type ElementInfo, type ElementModelData, type ElementProperties, type ElementPropertyValue, type ElementTable,
} from "../../../elements/elementData";
import { elementAlignment, parseElementGeoref, type ElementAlignment, type ElementGeoref } from "../../../elements/georef";

/** The prefix of the child nodes an Element Model draws its batches with: never saved, never in the tree. */
export const ELEMENT_CHUNK_PREFIX = '__element_chunk__';

/** What an element can be made to look like, besides as authored. */
export type ElementLook = 'color' | 'visible' | 'highlight' | 'ghost';

/**
 * How an Element Model draws its elements: `shaded` with their own materials (the default); `edges` the same with a
 * thin outline along every edge of every element; `flat` in one clay colour with no textures, so the shapes read
 * plainly (an element's own colour still shows); `xray` every element as a ghost but the coloured and highlighted
 * ones, which stay solid.
 */
export type ElementShading = 'shaded' | 'edges' | 'flat' | 'xray';
export const ELEMENT_SHADINGS: readonly ElementShading[] = ['shaded', 'edges', 'flat', 'xray'];

/** The look a new Element Model starts with, and what a saved one without its own reads as. */
export const ELEMENT_LOOK_DEFAULTS = {
    shading: 'shaded' as ElementShading,
    ghostHidden: false,
    ghostColor: [0.78, 0.84, 0.9] as [number, number, number],
    ghostOpacity: 0.12,
    edgeColor: [0.05, 0.05, 0.06] as [number, number, number],
    flatColor: [0.82, 0.8, 0.76] as [number, number, number],
};

/** How an element is picked out by a key: its source id, its name, its type, or one of its properties. */
export type ElementKeyBy = 'globalId' | 'name' | 'type' | 'typeName' | 'material' | 'classification' | 'system' | 'property';

/** What a batch node is marked with for the renderer's edge pass (render/elementEdges.ts ElementEdgeMark). */
interface EdgeMark {
    kind: 'ghost' | 'solid';
    color: [number, number, number, number];
}

/** A batch node: its edges drawn when marked. */
type BatchNode = ModelNode & { elementEdges?: EdgeMark | null };

interface Chunk {
    node: BatchNode;
    model: Model;
    /** Its ghosts: the same geometry, mesh and element states, drawn faint and see-through with the ghost material. */
    ghostNode: BatchNode;
    ghostModel: Model;
    ghost: Material | null;
    /** Each vertex's element look (graphics/elementStates.ts), shared by its solid and ghost models. */
    states: ElementStates;
    /** The same bytes, a word a vertex. */
    words: Uint32Array;
    /** [element, first index, index count] triples, by first index: what a pick's triangle is looked up in. */
    ranges: Uint32Array;
    base: Material;
    /** The base material made plain (no images), what the Flat look draws with; made when first wanted. */
    flat: Material | null;
    /** The base material as JSON, what its plain and ghost copies are made from. */
    baseJson: any;
    /** Its base colour (linear), what an element of it with no colour of its own is drawn in. */
    color: [number, number, number];
    /** How many of its element runs are drawn solid, and as ghosts. */
    solid: number;
    ghosts: number;
}

/** What an element is drawn as. */
const SOLID = 0, HIDDEN = 1, GHOST = 2;
/** How a ghost's edges are drawn: darker than its fill, more opaque. */
const GHOST_EDGE_SHADE = 0.55;
const GHOST_EDGE_OPACITY = 0.55;

/**
 * Where each element's vertices are, over every batch: element `e`'s runs are `first[e]..first[e + 1]` of the run
 * arrays, each a span of one batch's vertices (most elements have one run; one with parts of several colours or
 * vertices shared out of order, more).
 */
interface ElementRuns {
    first: Uint32Array;
    chunk: Uint16Array;
    vertex: Uint32Array;
    count: Uint32Array;
    /** The run's own colour (r, g, b bytes in a word, as the states hold them): its range's, else its batch's. */
    color: Uint32Array;
}

/**
 * An Element Model: a CAD or BIM model of thousands of parts, drawn as a few merged batches (src/elements). Each part
 * (an element: a wall, a door, a pump) keeps its identity in the element table — its id in the source, name, type,
 * storey and property sets — and can be coloured, hidden, highlighted or ghosted on its own: what a digital twin
 * shows a sensor's reading or a fault on. Its batches draw through child Model nodes (`__element_chunk__N`) that are
 * never saved, one draw each whatever their elements look like: every vertex carries its element's look
 * (graphics/elementStates.ts), so a look change rewrites only that element's vertices' four bytes each.
 *
 * Import one from an IFC file (Studio); colour and pick its elements from scripts, a Data Binding matching elements,
 * or the page that embeds the application.
 */
export class ElementModelNode extends Node implements BoundAssetTarget {
    private _elementData: ElementModelData | null = null;
    private _elementTable: ElementTable = parseElementTable(null);
    private _elementChunks: Chunk[] = [];
    private _elementRuns: ElementRuns | null = null;
    /** What each element is drawn as now (SOLID, HIDDEN, GHOST): its batches' counts follow it. */
    private _elementClass = new Uint8Array(0);
    private _elementColor = new Map<number, number[]>();
    private _elementHidden = new Set<number>();
    private _elementHighlight = new Set<number>();
    private _elementGhost = new Set<number>();
    /** Elements whose look changed since it was last written; every element when `_allDirty`. */
    private _dirtyElements = new Set<number>();
    private _allDirty = false;
    private _shading: ElementShading = ELEMENT_LOOK_DEFAULTS.shading;
    private _ghostHidden = ELEMENT_LOOK_DEFAULTS.ghostHidden;
    private _ghostColor: [number, number, number] = [...ELEMENT_LOOK_DEFAULTS.ghostColor];
    private _ghostOpacity = ELEMENT_LOOK_DEFAULTS.ghostOpacity;
    private _edgeColor: [number, number, number] = [...ELEMENT_LOOK_DEFAULTS.edgeColor];
    private _flatColor: [number, number, number] = [...ELEMENT_LOOK_DEFAULTS.flatColor];
    private _elementLookup: { ids: Map<string, number>; names: Map<string, number> } | null = null;
    /** Live values written over the element table's properties (setElementProperty): runtime only, never saved. */
    private _liveProperties = new Map<number, ElementProperties>();
    private _elementVersion = 0;

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'elementModel', id);
        // Never hit by its own box (the raycaster's per-node hook, as a ghost batch's): that box spans the whole model
        // and would take every click aimed at what it holds. A ray hits its batches; elementOfHit names the element.
        (this as { raycastNode?: () => null }).raycastNode = () => null;
    }

    // ---- What it holds ------------------------------------------------------------------------------------

    /** How many elements it has. */
    public get elementCount(): number { return this._elementTable.globalIds.length; }
    /** The element table. */
    public get elements(): Readonly<ElementTable> { return this._elementTable; }
    /** The element data it shows: its own, or what a Data Binding brought (see {@link boundAssetState}). */
    public get elementData(): Readonly<ElementModelData> | null { return this._elementData; }
    /** Where the source's coordinates were moved by at import, in metres. */
    public get origin(): [number, number, number] { return this._elementData?.origin ?? [0, 0, 0]; }
    /** Where its source says it stands on a map, or null (georef.ts). */
    public get georef(): ElementGeoref | null { return parseElementGeoref(this._elementData?.source?.georef); }

    /**
     * Places it where it stands relative to Element Model `anchor`, as their files intend: by the map both are on, or
     * by the project coordinates they share (georef.ts). Moves and turns it in world space, whatever its parent; the
     * alignment it used, or null when either has no element data.
     */
    public alignTo(anchor: ElementModelNode): ElementAlignment | null {
        if (anchor === this || !anchor.elementData || !this._elementData) return null;
        const a = elementAlignment({ origin: anchor.origin, georef: anchor.georef }, { origin: this.origin, georef: this.georef });
        // World transforms as they stand now, not as the last frame left them.
        let root: Node = anchor;
        while (root.parent) root = root.parent;
        root.updateTransforms();
        const at = vec3.transformMat4(vec3.create(), a.offset as unknown as vec3, anchor.worldTransform);
        const turn = quat.setAxisAngle(quat.create(), [0, 1, 0], a.yaw);
        this.setWorldPosition(at);
        this.setWorldQuaternion(quat.multiply(quat.create(), anchor.worldQuaternion, turn));
        if (this.parent === anchor.parent) this.setScale(vec3.clone(anchor.scale));
        return a;
    }

    /** Element `index` as a script or the page sees it, or null. */
    public element(index: number): ElementInfo | null {
        const t = this._elementTable;
        if (!(index >= 0 && index < t.globalIds.length)) return null;
        const storey = t.storey[index];
        return {
            index, globalId: t.globalIds[index], name: t.names[index], type: t.types[index], typeName: t.typeNames?.[index] ?? '',
            storey: storey >= 0 ? t.storeys[storey] ?? null : null,
        };
    }

    /**
     * The element whose source id is `key`, or failing that whose name is; -1 when none is. Two elements with one id (a
     * file exported badly) or one name: the first.
     */
    public findElement(key: string): number {
        if (!this._elementLookup) {
            const ids = new Map<string, number>(), names = new Map<string, number>();
            const t = this._elementTable;
            for (let i = 0; i < t.globalIds.length; i++) if (t.globalIds[i] && !ids.has(t.globalIds[i])) ids.set(t.globalIds[i], i);
            for (let i = 0; i < t.names.length; i++) if (t.names[i] && !names.has(t.names[i])) names.set(t.names[i], i);
            this._elementLookup = { ids, names };
        }
        return this._elementLookup.ids.get(key) ?? this._elementLookup.names.get(key) ?? -1;
    }

    /** The unit of an element's property (`Set.Property`, or a bare name), '' when its source names none. */
    public elementPropertyUnit(index: number, path: string): string {
        return elementPropertyUnit(this._elementTable, this._elementTable.properties[index] ?? null, path);
    }

    /** Moves each time it takes new element data: what a Data Binding matching its elements looks for again on. */
    public get elementVersion(): number { return this._elementVersion; }

    /** A property of element `index` by `Set.Property`, or a bare property name: its live value first (setElementProperty). */
    public elementProperty(index: number, path: string): ElementPropertyValue | undefined {
        const live = this._liveProperties.get(index);
        if (live) { const v = elementProperty(live, path); if (v !== undefined) return v; }
        return elementProperty(this._elementTable.properties[index] ?? null, path);
    }

    /** Element `index`'s property sets, its live values over those it was imported with. */
    public elementProperties(index: number): ElementTable['properties'][number] {
        const own = this._elementTable.properties[index] ?? null;
        const live = this._liveProperties.get(index);
        if (!live) return own;
        const out: ElementProperties = {};
        for (const [set, values] of Object.entries(own ?? {})) out[set] = { ...values };
        for (const [set, values] of Object.entries(live)) out[set] = { ...out[set], ...values };
        return out;
    }

    /** Element `index`'s live values alone (what {@link setElementProperty} wrote), or null. */
    public liveProperties(index: number): Readonly<ElementProperties> | null {
        return this._liveProperties.get(index) ?? null;
    }

    /**
     * Write a live value of element `index` (a sensor's reading, a work order's status) by `Set.Property`, or a bare name
     * (kept in the set `Live`); `null` takes it away. It reads like the element's own properties — in scripts, the
     * Properties section, the page's picks — and can be matched and coloured by, but is never saved.
     */
    public setElementProperty(index: number, path: string, value: ElementPropertyValue | null): boolean {
        if (!(index >= 0 && index < this.elementCount) || !path) return false;
        if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return false;
        const dot = path.indexOf('.');
        const set = dot > 0 ? path.slice(0, dot) : 'Live', name = dot > 0 ? path.slice(dot + 1) : path;
        if (!name) return false;
        let live = this._liveProperties.get(index);
        if (value === null) {
            if (!live?.[set]) return true;
            delete live[set][name];
            if (!Object.keys(live[set]).length) delete live[set];
            if (!Object.keys(live).length) this._liveProperties.delete(index);
            return true;
        }
        if (!live) this._liveProperties.set(index, live = {});
        (live[set] ??= {})[name] = value;
        return true;
    }

    /** Every live value gone: the elements read as imported. */
    public clearLiveProperties(): void { this._liveProperties.clear(); }

    /** The key element `index` is picked out by (see {@link ElementKeyBy}), as text; '' for none. */
    public elementKey(index: number, by: ElementKeyBy, property = ''): string {
        const t = this._elementTable;
        switch (by) {
            case 'globalId': return t.globalIds[index] ?? '';
            case 'name': return t.names[index] ?? '';
            case 'type': return t.types[index] ?? '';
            case 'typeName': return t.typeNames?.[index] ?? '';
            case 'material': return t.materials?.[index]?.[0] ?? '';
            case 'classification': return t.classifications?.[index]?.[0] ?? '';
            case 'system': return t.systems?.[index]?.[0] ?? '';
            case 'property': { const v = this.elementProperty(index, property); return v === undefined ? '' : String(v); }
        }
    }

    /**
     * Every key element `index` is picked out by: one for most kinds, each of its materials, classifications or
     * systems for those (an element in two systems is matched by either).
     */
    public elementKeys(index: number, by: ElementKeyBy, property = ''): string[] {
        const t = this._elementTable;
        const list = by === 'material' ? t.materials : by === 'classification' ? t.classifications : by === 'system' ? t.systems : null;
        if (list) return list[index] ?? [];
        const key = this.elementKey(index, by, property);
        return key ? [key] : [];
    }

    /** Element `index`'s materials, classifications and systems (empty lists where its source gives none). */
    public elementGroups(index: number): { materials: readonly string[]; classifications: readonly string[]; systems: readonly string[] } {
        const t = this._elementTable;
        return { materials: t.materials?.[index] ?? [], classifications: t.classifications?.[index] ?? [], systems: t.systems?.[index] ?? [] };
    }

    /** Every element matching `test`. */
    public elementsWhere(test: (info: ElementInfo) => boolean): number[] {
        const out: number[] = [];
        for (let i = 0; i < this.elementCount; i++) { const e = this.element(i)!; if (test(e)) out.push(i); }
        return out;
    }

    /** The element a raycast hit on one of its batches landed on (a hit's node and triangle), or -1. */
    public elementOfHit(node: Node, triangle: number | undefined): number {
        if (triangle === undefined) return -1;
        const chunk = this._elementChunks.find(c => c.node === node);
        return chunk ? elementAtIndex(chunk.ranges, triangle * 3) : -1;
    }

    // ---- Bounds and picking ----------------------------------------------------------------------------------

    private _unionBox = { min: vec3.create(), max: vec3.create() };
    private _unionSphere = { center: vec3.create(), radius: 0 };

    /**
     * The world box round everything it draws: its batches' boxes together (hidden elements included, so the box
     * does not jump as they come and go). With no batches yet (no data, or a bound model still loading), a node's
     * unit box where it stands. A live reference, rewritten by the next call.
     */
    public override getBoundingBox(): { min: vec3, max: vec3 } {
        if (!this._elementChunks.length) return super.getBoundingBox();
        const { min, max } = this._unionBox;
        vec3.set(min, Infinity, Infinity, Infinity);
        vec3.set(max, -Infinity, -Infinity, -Infinity);
        for (const chunk of this._elementChunks) {
            const box = chunk.node.getBoundingBox();
            vec3.min(min, min, box.min);
            vec3.max(max, max, box.max);
        }
        return this._unionBox;
    }

    /**
     * The world box round element `index`'s own triangles, or null for one with no geometry (or none drawn yet): what a
     * viewer frames to show that one element. Read from its batches each call.
     */
    public elementBounds(index: number): { min: [number, number, number]; max: [number, number, number] } | null {
        const min: [number, number, number] = [Infinity, Infinity, Infinity];
        const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
        const p = vec3.create();
        let found = false;
        for (const span of this._spans) {
            if (span.element !== index) continue;
            const chunk = this._elementChunks[span.chunk];
            const positions = chunk.model.geometry.positions;
            const m = chunk.node.worldTransform;
            for (let v = span.vertex, end = span.vertex + span.count; v < end; v++) {
                vec3.set(p, positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
                vec3.transformMat4(p, p, m);
                for (let a = 0; a < 3; a++) { if (p[a] < min[a]) min[a] = p[a]; if (p[a] > max[a]) max[a] = p[a]; }
                found = true;
            }
        }
        return found ? { min, max } : null;
    }

    public override getBoundingSphere(): { center: vec3; radius: number } {
        if (!this._elementChunks.length) return super.getBoundingSphere();
        const box = this.getBoundingBox();
        vec3.lerp(this._unionSphere.center, box.min, box.max, 0.5);
        this._unionSphere.radius = vec3.distance(box.min, box.max) / 2;
        return this._unionSphere;
    }


    // ---- How it draws ----------------------------------------------------------------------------------------

    /** How it draws its elements (see {@link ElementShading}). */
    public get shading(): ElementShading { return this._shading; }
    public set shading(value: ElementShading) {
        if (!ELEMENT_SHADINGS.includes(value) || value === this._shading) return;
        this._shading = value;
        this._lookChanged();
    }

    /** Draw a hidden element as a ghost (a faint see-through fill with its outline) instead of not at all. */
    public get ghostHidden(): boolean { return this._ghostHidden; }
    public set ghostHidden(value: boolean) {
        if (!!value === this._ghostHidden) return;
        this._ghostHidden = !!value;
        this._allDirty = true;
    }

    /** A ghost's colour (linear 0..1); its edges are a darker shade of it. */
    public get ghostColor(): [number, number, number] { return this._ghostColor; }
    public set ghostColor(value: [number, number, number]) {
        this._ghostColor = colorOr(value, this._ghostColor);
        this._lookChanged();
    }

    /** How much of what is behind a ghost it hides (0..1). */
    public get ghostOpacity(): number { return this._ghostOpacity; }
    public set ghostOpacity(value: number) {
        if (!Number.isFinite(value)) return;
        this._ghostOpacity = Math.min(1, Math.max(0, value));
        this._lookChanged();
    }

    /** The colour of the edges the Shaded with edges look draws (linear 0..1). */
    public get edgeColor(): [number, number, number] { return this._edgeColor; }
    public set edgeColor(value: [number, number, number]) {
        this._edgeColor = colorOr(value, this._edgeColor);
        this._lookChanged();
    }

    /** The one colour the Flat look draws every element in that has none of its own (linear 0..1). */
    public get flatColor(): [number, number, number] { return this._flatColor; }
    public set flatColor(value: [number, number, number]) {
        this._flatColor = colorOr(value, this._flatColor);
        this._lookChanged();
    }

    /** A setting the materials or every element's look are made from changed: they are made again. */
    private _lookChanged(): void {
        for (const chunk of this._elementChunks) chunk.ghost = null;
        this._allDirty = true;
    }

    // ---- How its elements look -----------------------------------------------------------------------------

    /** Colour elements ([r, g, b] in 0..1), or give them their own colour back (`null`). */
    public setColor(elements: number | readonly number[], color: readonly number[] | null): void {
        for (const i of this._each(elements)) {
            if (color && color.length >= 3) this._elementColor.set(i, [color[0], color[1], color[2]]);
            else this._elementColor.delete(i);
            this._dirtyElements.add(i);
        }
    }

    public setVisible(elements: number | readonly number[], visible: boolean): void {
        for (const i of this._each(elements)) {
            if (visible) this._elementHidden.delete(i); else this._elementHidden.add(i);
            this._dirtyElements.add(i);
        }
    }

    public highlight(elements: number | readonly number[], on: boolean = true): void {
        for (const i of this._each(elements)) {
            if (on) this._elementHighlight.add(i); else this._elementHighlight.delete(i);
            this._dirtyElements.add(i);
        }
    }

    /**
     * Draw elements as ghosts (a faint see-through fill with a thin outline, so the rest still reads around them), or
     * as they were (`false`). A ghost is never picked.
     */
    public setGhosted(elements: number | readonly number[], on: boolean = true): void {
        for (const i of this._each(elements)) {
            if (on) this._elementGhost.add(i); else this._elementGhost.delete(i);
            this._dirtyElements.add(i);
        }
    }

    /** Show only `elements` (null shows them all again). */
    public isolate(elements: readonly number[] | null): void {
        this._elementHidden.clear();
        if (elements) {
            const keep = new Set(elements);
            for (let i = 0; i < this.elementCount; i++) if (!keep.has(i)) this._elementHidden.add(i);
        }
        this._allDirty = true;
    }

    /** Every element as authored again: no colour, none hidden, highlighted or ghosted. */
    public clearLooks(): void {
        this._elementColor.clear();
        this._elementHidden.clear();
        this._elementHighlight.clear();
        this._elementGhost.clear();
        this._allDirty = true;
    }

    public isElementVisible(index: number): boolean { return !this._elementHidden.has(index); }
    public elementColor(index: number): readonly number[] | null { return this._elementColor.get(index) ?? null; }
    public isHighlighted(index: number): boolean { return this._elementHighlight.has(index); }
    /** Whether element `index` is drawn as a ghost now: ghosted, hidden while hidden ones are ghosts, or by X-ray. */
    public isGhost(index: number): boolean { return index >= 0 && index < this.elementCount && this._classOf(index) === GHOST; }
    /** Whether element `index` was ghosted by {@link setGhosted}. */
    public isGhosted(index: number): boolean { return this._elementGhost.has(index); }

    /** One look of one element from a value (what a Data Binding writes): a colour, on/off, or highlighted. */
    public setElementLook(index: number, look: ElementLook, value: unknown): boolean {
        if (!(index >= 0 && index < this.elementCount)) return false;
        if (look === 'color') {
            if (value === null) { this.setColor(index, null); return true; }
            const c = Array.isArray(value) || ArrayBuffer.isView(value) ? Array.from(value as ArrayLike<number>) : null;
            if (!c || c.length < 3 || !c.slice(0, 3).every(Number.isFinite)) return false;
            this.setColor(index, c);
            return true;
        }
        const on = typeof value === 'number' ? value !== 0 : !!value;
        if (look === 'visible') this.setVisible(index, on);
        else if (look === 'ghost') this.setGhosted(index, on);
        else this.highlight(index, on);
        return true;
    }

    // ---- Inside ----------------------------------------------------------------------------------------------

    private _each(elements: number | readonly number[]): number[] {
        const list = typeof elements === 'number' ? [elements] : elements;
        return list.filter(i => Number.isInteger(i) && i >= 0 && i < this.elementCount);
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        if (this._allDirty || this._dirtyElements.size) this.applyLooks();
    }

    /** Write the elements' looks now (each frame does it when one changed): only theirs, unless a setting changed. */
    public applyLooks(): void {
        const runs = this._elementRuns;
        if (!runs) { this._allDirty = false; this._dirtyElements.clear(); return; }
        if (this._allDirty) {
            for (let e = 0; e < this.elementCount; e++) this._writeElement(e);
            this._allDirty = false;
            this._dirtyElements.clear();
        } else {
            for (const e of this._dirtyElements) this._writeElement(e);
            this._dirtyElements.clear();
        }
        this._applyChunks();
    }

    /** What element `e` is drawn as, from its looks and the node's settings. */
    private _classOf(e: number): number {
        if (this._elementGhost.has(e)) return GHOST;
        if (this._elementHidden.has(e)) return this._ghostHidden ? GHOST : HIDDEN;
        if (this._shading === 'xray' && !this._elementHighlight.has(e) && !this._elementColor.has(e)) return GHOST;
        return SOLID;
    }

    private readonly _packScratch = new Uint8Array(4);
    private readonly _packView = new Uint32Array(this._packScratch.buffer);

    /** Write element `e`'s look into every vertex of it: one four-byte word, filled over each of its runs. */
    private _writeElement(e: number): void {
        const runs = this._elementRuns!;
        const cls = this._classOf(e);
        const before = this._elementClass[e];
        const override = this._elementColor.get(e);
        const flat = this._shading === 'flat';
        const flags = (cls === GHOST ? ELEMENT_GHOST : cls === HIDDEN ? ELEMENT_HIDDEN : 0)
            | (this._elementHighlight.has(e) ? ELEMENT_HIGHLIGHT : 0);
        const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
        const pack = this._packScratch;
        const rgb = override ?? (flat ? this._flatColor : null);
        if (rgb) { pack[0] = byte(rgb[0]); pack[1] = byte(rgb[1]); pack[2] = byte(rgb[2]); }
        for (let r = runs.first[e]; r < runs.first[e + 1]; r++) {
            const chunk = this._elementChunks[runs.chunk[r]];
            // Its own colour (with this element's flags) when nothing replaces it.
            if (!rgb) this._packView[0] = runs.color[r];
            pack[3] = flags;
            const first = runs.vertex[r], count = runs.count[r];
            chunk.words.fill(this._packView[0], first, first + count);
            chunk.states.markDirty(first, count);
            if (before !== cls) {
                if (before === SOLID) chunk.solid--; else if (before === GHOST) chunk.ghosts--;
                if (cls === SOLID) chunk.solid++; else if (cls === GHOST) chunk.ghosts++;
                // Which elements cast changed: a cached shadow of the batch is drawn again.
                chunk.states.castVersion++;
            }
        }
        this._elementClass[e] = cls;
    }

    /** Each batch's material, edges and visibility after its elements were written: one draw each, or none. */
    private _applyChunks(): void {
        const flat = this._shading === 'flat';
        const c = this._ghostColor;
        for (const chunk of this._elementChunks) {
            chunk.model.material = flat ? this._flatFor(chunk) : chunk.base;
            chunk.node.visible = chunk.solid > 0;
            chunk.node.elementEdges = this._shading === 'edges' ? { kind: 'solid', color: [...this._edgeColor, 1] } : null;
            const ghost = chunk.ghostNode;
            ghost.visible = chunk.ghosts > 0;
            if (chunk.ghosts > 0) {
                chunk.ghostModel.material = this._ghostFor(chunk);
                ghost.elementEdges = { kind: 'ghost', color: [c[0] * GHOST_EDGE_SHADE, c[1] * GHOST_EDGE_SHADE, c[2] * GHOST_EDGE_SHADE, GHOST_EDGE_OPACITY] };
            } else ghost.elementEdges = null;
        }
    }

    /** A batch's Flat material: its own made plain (each element's colour comes from its look). */
    private _flatFor(chunk: Chunk): Material {
        if (chunk.flat) return chunk.flat;
        const m = Material.parse(chunk.baseJson);
        plain(m);
        return chunk.flat = m;
    }

    /** A batch's ghost material: its own made faint, see-through, unshadowed and plain. */
    private _ghostFor(chunk: Chunk): Material {
        if (chunk.ghost) return chunk.ghost;
        const m = Material.parse(chunk.baseJson);
        plain(m);
        if (m.properties.has('baseColor')) m.properties.set('baseColor', this._ghostColor.slice());
        else m.properties.set('color', this._ghostColor.slice());
        if (m.properties.has('roughness')) m.properties.set('roughness', 1);
        if (m.properties.has('metallic')) m.properties.set('metallic', 0);
        m.properties.set('opacity', this._ghostOpacity);
        m.config.transparent = true;
        m.config.castShadow = false;
        m.config.probeable = false;
        return chunk.ghost = m;
    }

    /** Build the batches' Model nodes from the data shown, and where each element's vertices are in them. */
    private _buildChunks(): void {
        this._clearChunks();
        const data = this._elementData;
        if (!data) return;
        data.models.forEach((modelJson: any, i: number) => this._addChunk(modelJson, data.ranges[i], data.colors?.[i], i));
        this._finishRuns();
    }

    private _clearChunks(): void {
        for (const c of this._elementChunks) {
            this.removeChild(c.node);
            this.removeChild(c.ghostNode);
            c.model.dispose();
            c.ghostModel.dispose();
            c.states.dispose();
        }
        this._elementChunks = [];
        this._elementRuns = null;
        this._spans = [];
        this._elementClass = new Uint8Array(this.elementCount);
    }

    /** The element runs of every batch so far, before they are put in element order (`_finishRuns`). */
    private _spans: { chunk: number; element: number; vertex: number; count: number; color: number }[] = [];

    /** One batch: its solid and ghost nodes, its element states, and its elements' runs. */
    private _addChunk(modelJson: any, rangesData: unknown, colorsData: unknown, i: number): void {
        if (!modelJson?.geometry) return;
        const count = this.elementCount;
        // Shared by key with its ghost batch: one geometry, and one upload where both draw in one vertex layout.
        const geometryKey = `element:${uuidv4()}`;
        const model = Model.parse({ ...modelJson, geometryKey });
        const node: BatchNode = new ModelNode(`${ELEMENT_CHUNK_PREFIX}${i}`, model);
        const baseJson = modelJson.material ?? model.material.serialize();
        const ghostModel = Model.parse({ geometryKey, material: baseJson });
        const ghostNode: BatchNode = new ModelNode(`${ELEMENT_CHUNK_PREFIX}ghost_${i}`, ghostModel);
        // A ghost is never picked: a click goes through it to what is behind.
        (ghostNode as ModelNode & { raycastNode?: () => null }).raycastNode = () => null;
        ghostNode.visible = false;
        const ranges = decodeRanges(rangesData);
        const vertices = model.geometry.vertexCount;
        const states = new ElementStates(vertices);
        model.elementDraw = { states, pass: 'solid' };
        ghostModel.elementDraw = { states, pass: 'ghost' };
        // Each vertex's range (the last to name it): a run is a span of one range's vertices.
        const owner = new Int32Array(vertices).fill(-1);
        const indices = model.geometry.indices;
        for (let k = 0; k < ranges.length; k += 3) {
            if (!(ranges[k] < count)) continue;
            for (let j = ranges[k + 1], end = j + ranges[k + 2]; j < end; j++) owner[indices[j]] = k / 3;
        }
        const baseColor = model.material.properties.get('baseColor') ?? model.material.properties.get('color');
        const color = colorOr(baseColor, [0.8, 0.8, 0.8]);
        const own = rgbWord(color);
        const colors = decodeWords(colorsData);
        const chunkIndex = this._elementChunks.length;
        for (let v = 0; v < vertices;) {
            const k = owner[v];
            let end = v + 1;
            while (end < vertices && owner[end] === k) end++;
            if (k >= 0) this._spans.push({ chunk: chunkIndex, element: ranges[k * 3], vertex: v, count: end - v,
                                           color: k < colors.length ? colors[k] & 0x00ffffff : own });
            v = end;
        }
        // A hidden element's triangles are passed through by a pick, as a ghost's are.
        (node as ModelNode & { triangleFilter: () => (t: number) => boolean }).triangleFilter =
            () => (t: number) => { const e = elementAtIndex(ranges, t * 3); return e < 0 || this._elementClass[e] === SOLID; };
        this.addChild(node);
        this.addChild(ghostNode);
        const words = new Uint32Array(states.bytes.buffer, states.bytes.byteOffset, vertices);
        this._elementChunks.push({ node, model, ghostNode, ghostModel, ghost: null, states, words, ranges, base: model.material,
                                   flat: null, baseJson, color, solid: 0, ghosts: 0 });
    }

    /** Put the runs in element order (element e's are first[e]..first[e + 1]), then write every element's look. */
    private _finishRuns(): void {
        const count = this.elementCount;
        const spans = this._spans;
        const first = new Uint32Array(count + 1);
        for (const r of spans) first[r.element + 1]++;
        for (let e = 0; e < count; e++) first[e + 1] += first[e];
        const at = first.slice(0, count);
        const runs: ElementRuns = { first, chunk: new Uint16Array(spans.length), vertex: new Uint32Array(spans.length),
                                    count: new Uint32Array(spans.length), color: new Uint32Array(spans.length) };
        for (const c of this._elementChunks) { c.solid = 0; c.ghosts = 0; }
        for (const r of spans) {
            const k = at[r.element]++;
            runs.chunk[k] = r.chunk; runs.vertex[k] = r.vertex; runs.count[k] = r.count; runs.color[k] = r.color;
            // Every run starts solid; the first write moves it.
            this._elementChunks[r.chunk].solid++;
        }
        this._elementRuns = runs;
        if (this._elementClass.length !== count) this._elementClass = new Uint8Array(count);
        this._elementClass.fill(SOLID);
        this._allDirty = true;
        this.applyLooks();
    }

    /** Bytes of element states uploaded since its batches were built (each look change costs its elements' vertices). */
    public get elementStateBytesUploaded(): number {
        return this._elementChunks.reduce((n, c) => n + c.states.uploadedBytes, 0);
    }

    /** Take new element data (its own, saved with it): its batches are built again. */
    public setElementData(data: ElementModelData): void {
        this._ownData = data;
        if (this._boundState) return;
        this._show(data);
    }

    /** Show `data` (its own, or what a binding brought): the elements' looks and live values carried over by GlobalId. */
    private _show(data: ElementModelData | null, batches = true): void {
        const carried = this._carryByGlobalId();
        this._elementData = data;
        this._elementVersion++;
        this._elementTable = parseElementTable(data?.elements);
        this._elementLookup = null;
        this._restoreByGlobalId(carried);
        if (batches) this._buildChunks();
        else this._clearChunks();
    }

    /** The looks and live values of its elements, by GlobalId, to keep across new element data. */
    private _carryByGlobalId() {
        const ids = this._elementTable.globalIds;
        const pick = <T>(map: Map<number, T>) => [...map].map(([i, v]) => [ids[i], v] as const).filter(([id]) => !!id);
        const out = {
            color: pick(this._elementColor), live: pick(this._liveProperties),
            hidden: [...this._elementHidden].map(i => ids[i]), highlight: [...this._elementHighlight].map(i => ids[i]),
            ghost: [...this._elementGhost].map(i => ids[i]),
        };
        this._elementColor = new Map(); this._liveProperties = new Map();
        this._elementHidden = new Set(); this._elementHighlight = new Set(); this._elementGhost = new Set();
        this._dirtyElements.clear();
        return out;
    }

    private _restoreByGlobalId(carried: ReturnType<ElementModelNode['_carryByGlobalId']>): void {
        const index = new Map<string, number>();
        this._elementTable.globalIds.forEach((id, i) => { if (id) index.set(id, i); });
        const at = (id: string | undefined) => (id ? index.get(id) : undefined);
        for (const [id, v] of carried.color) { const i = at(id); if (i !== undefined) this._elementColor.set(i, v); }
        for (const [id, v] of carried.live) { const i = at(id); if (i !== undefined) this._liveProperties.set(i, v); }
        for (const id of carried.hidden) { const i = at(id); if (i !== undefined) this._elementHidden.add(i); }
        for (const id of carried.highlight) { const i = at(id); if (i !== undefined) this._elementHighlight.add(i); }
        for (const id of carried.ghost) { const i = at(id); if (i !== undefined) this._elementGhost.add(i); }
        this._allDirty = true;
    }

    // ---- What a Data Binding shows in it ------------------------------------------------------------------------

    /** A Data Binding in asset mode loads Element Models into it: a BIM model from an address, or a project template. */
    public readonly boundAssetKind = 'elementModel' as const;
    /** Its own data, what it saves; the data shown is a binding's while one is bound. */
    private _ownData: ElementModelData | null = null;
    private _boundState: BoundAssetState | null = null;
    /** When the content a Data Binding asked for first showed, and its events (ContentLoaded, ContentProgress, ContentFailed). */
    public readonly contentReveal = new ContentReveal();

    /** Where the content a binding asked for is (null: none asked for, its own shows). */
    public get boundAssetState(): BoundAssetState | null { return this._boundState; }

    /** Load the Element Model a binding asked for and show it (see BoundAssetTarget). Loaded on demand. */
    public applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal, access?: BoundAssetAccess): Promise<void> {
        return import('../../../remote/boundElementContent').then(m => m.applyBoundElements(this, request as BoundAssetRequest<BoundElementOptions>, signal, access));
    }

    /** The binding left: its own data shows again. */
    public clearBoundAsset(): void {
        if (!this._boundState) return;
        this._boundState = null;
        this._show(this._ownData);
    }

    /** @internal Its bound content's state (src/remote/boundElementContent.ts). */
    public setBoundState(state: BoundAssetState | null): void { this._boundState = state; }

    /** @internal Show a binding's whole Element Model at once. */
    public showBoundData(data: ElementModelData): void { this._show(data); }

    /**
     * @internal Start showing a binding's Element Model batch by batch: its element table (property sets to come) now,
     * no batches yet. {@link addBoundBatch} adds each as it is read.
     */
    public beginBoundData(data: ElementModelData): void { this._show({ ...data, models: [], ranges: [], colors: [] }, false); }

    /** @internal One more batch of the binding's Element Model, shown at once. */
    public addBoundBatch(modelJson: any, ranges: Uint32Array, colors: Uint32Array): void {
        const data = this._elementData;
        if (!data) return;
        const i = data.models.length;
        data.models.push(modelJson);
        (data.ranges as unknown[]).push(ranges);
        ((data.colors ??= []) as unknown[]).push(colors);
        this._addChunk(modelJson, ranges, colors, i);
        this._finishRuns();
    }

    /** @internal The property sets of the binding's Element Model, read after its geometry. */
    public setBoundProperties(properties: readonly (ElementProperties | null)[]): void {
        const t = this._elementTable;
        for (let i = 0; i < t.properties.length; i++) t.properties[i] = properties[i] ?? null;
        if (this._elementData) this._elementData.elements = t;
        // Matching by a property: a binding matches again.
        this._elementVersion++;
    }

    /** The batches are drawn by these children; the data serializes them, the nodes are never saved. */
    protected _serializableChildren(): Node[] {
        return super._serializableChildren().filter(c => !c.name.startsWith(ELEMENT_CHUNK_PREFIX));
    }

    protected _serializePayload(): any {
        // Its own data, never what a binding shows in it.
        const out: Record<string, unknown> = this._ownData ? { elementModel: this._ownData } : {};
        // Only what differs from the defaults, so a model as it always was saves as it always did.
        const d = ELEMENT_LOOK_DEFAULTS;
        const look: Record<string, unknown> = {};
        if (this._shading !== d.shading) look.shading = this._shading;
        if (this._ghostHidden !== d.ghostHidden) look.ghostHidden = this._ghostHidden;
        if (!sameColor(this._ghostColor, d.ghostColor)) look.ghostColor = this._ghostColor.slice();
        if (this._ghostOpacity !== d.ghostOpacity) look.ghostOpacity = this._ghostOpacity;
        if (!sameColor(this._edgeColor, d.edgeColor)) look.edgeColor = this._edgeColor.slice();
        if (!sameColor(this._flatColor, d.flatColor)) look.flatColor = this._flatColor.slice();
        if (Object.keys(look).length) out.elementLook = look;
        return out;
    }

    /** Its look settings from a save (`elementLook`), each left as it is when missing or not valid. */
    public static readLook(node: ElementModelNode, look: any): void {
        if (!look || typeof look !== 'object') return;
        if (ELEMENT_SHADINGS.includes(look.shading)) node.shading = look.shading;
        if (typeof look.ghostHidden === 'boolean') node.ghostHidden = look.ghostHidden;
        if (look.ghostColor !== undefined) node.ghostColor = look.ghostColor;
        if (typeof look.ghostOpacity === 'number') node.ghostOpacity = look.ghostOpacity;
        if (look.edgeColor !== undefined) node.edgeColor = look.edgeColor;
        if (look.flatColor !== undefined) node.flatColor = look.flatColor;
    }

    public static parse(parent: Node, json: any): void {
        const node = new ElementModelNode(json.name, json.id);
        const d = json.elementModel;
        if (d && typeof d === 'object' && Array.isArray(d.models)) {
            node.setElementData({
                models: d.models,
                ranges: Array.isArray(d.ranges) ? d.ranges : [],
                ...(Array.isArray(d.colors) ? { colors: d.colors } : {}),
                elements: parseElementTable(d.elements),
                origin: Array.isArray(d.origin) && d.origin.length === 3 ? [Number(d.origin[0]) || 0, Number(d.origin[1]) || 0, Number(d.origin[2]) || 0] : [0, 0, 0],
                ...(d.source && typeof d.source === 'object' ? { source: d.source } : {}),
            });
        }
        ElementModelNode.readLook(node, json.elementLook);
        Node.finishParse(node, parent, json);
    }
}

/** A colour of three finite numbers in 0..1, else `fallback`. */
function colorOr(value: unknown, fallback: [number, number, number]): [number, number, number] {
    const c = Array.isArray(value) || ArrayBuffer.isView(value) ? Array.from(value as ArrayLike<number>) : null;
    if (!c || c.length < 3 || !c.slice(0, 3).every(Number.isFinite)) return fallback;
    return [0, 1, 2].map(i => Math.min(1, Math.max(0, c[i]))) as [number, number, number];
}

/** A colour's r, g, b bytes in one word, in the byte order the element states hold them (alpha byte 0). */
function rgbWord(c: readonly number[]): number {
    const bytes = new Uint8Array(4);
    for (let i = 0; i < 3; i++) bytes[i] = Math.round(Math.min(1, Math.max(0, c[i])) * 255);
    return new Uint32Array(bytes.buffer)[0];
}

function sameColor(a: readonly number[], b: readonly number[]): boolean {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** A material with no images: its colour alone (the Flat look, a ghost). */
function plain(m: Material): void {
    m.textures.clear();
    for (const [name, value] of m.properties) if (/^has[A-Z]/.test(name) && value === true) m.properties.set(name, false);
}
