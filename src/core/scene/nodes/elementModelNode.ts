import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { ModelNode } from "./modelNode";
import { Model, type Submesh } from "../../../graphics/model";
import { Material } from "../../../graphics/material";
import {
    decodeRanges, elementAtIndex, elementProperty, parseElementTable,
    type ElementInfo, type ElementModelData, type ElementPropertyValue, type ElementTable,
} from "../../../elements/elementData";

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
export type ElementKeyBy = 'globalId' | 'name' | 'type' | 'property';

/** Colours are kept to steps of 1/64 per channel, so a heat map shares materials and draws in a few ranges. */
const COLOR_STEPS = 64;
/** What a highlighted element glows with. */
const HIGHLIGHT_EMISSIVE = [0.9, 0.55, 0.1];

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
    /** Its ghosts: the same geometry (and mesh), drawn faint and see-through with the ghost material. */
    ghostNode: BatchNode;
    ghostModel: Model;
    ghost: Material | null;
    /** [element, first index, index count] triples, by first index. */
    ranges: Uint32Array;
    base: Material;
    /** The base material as JSON, what a coloured or highlighted copy is made from. */
    baseJson: any;
    looks: Map<string, Material>;
}

/** An element's look key for a ghost (see `_lookKey`). */
const GHOST = 'ghost';
/** How a ghost's edges are drawn: darker than its fill, more opaque. */
const GHOST_EDGE_SHADE = 0.55;
const GHOST_EDGE_OPACITY = 0.55;

/**
 * An Element Model: a CAD or BIM model of thousands of parts, drawn as a few merged batches (src/elements). Each part
 * (an element: a wall, a door, a pump) keeps its identity in the element table — its id in the source, name, type,
 * storey and property sets — and can be coloured, hidden or highlighted on its own: what a digital twin shows a
 * sensor's reading or a fault on. Its batches draw through child Model nodes (`__element_chunk__N`) that are never
 * saved; a look changes which ranges of their index buffers draw with which material, nothing is uploaded again.
 *
 * Import one from an IFC file (Studio); colour and pick its elements from scripts, a Data Binding matching elements,
 * or the page that embeds the application.
 */
export class ElementModelNode extends Node {
    private _elementData: ElementModelData | null = null;
    private _elementTable: ElementTable = parseElementTable(null);
    private _elementChunks: Chunk[] = [];
    private _elementColor = new Map<number, number[]>();
    private _elementHidden = new Set<number>();
    private _elementHighlight = new Set<number>();
    private _elementGhost = new Set<number>();
    private _elementsDirty = false;
    private _shading: ElementShading = ELEMENT_LOOK_DEFAULTS.shading;
    private _ghostHidden = ELEMENT_LOOK_DEFAULTS.ghostHidden;
    private _ghostColor: [number, number, number] = [...ELEMENT_LOOK_DEFAULTS.ghostColor];
    private _ghostOpacity = ELEMENT_LOOK_DEFAULTS.ghostOpacity;
    private _edgeColor: [number, number, number] = [...ELEMENT_LOOK_DEFAULTS.edgeColor];
    private _flatColor: [number, number, number] = [...ELEMENT_LOOK_DEFAULTS.flatColor];
    private _elementLookup: Map<string, number> | null = null;

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'elementModel', id);
    }

    // ---- What it holds ------------------------------------------------------------------------------------

    /** How many elements it has. */
    public get elementCount(): number { return this._elementTable.globalIds.length; }
    /** The element table. */
    public get elements(): Readonly<ElementTable> { return this._elementTable; }
    /** Where the source's coordinates were moved by at import, in metres. */
    public get origin(): [number, number, number] { return this._elementData?.origin ?? [0, 0, 0]; }

    /** Element `index` as a script or the page sees it, or null. */
    public element(index: number): ElementInfo | null {
        const t = this._elementTable;
        if (!(index >= 0 && index < t.globalIds.length)) return null;
        const storey = t.storey[index];
        return { index, globalId: t.globalIds[index], name: t.names[index], type: t.types[index], storey: storey >= 0 ? t.storeys[storey] ?? null : null };
    }

    /** The element whose source id (or, failing that, name) is `key`; -1 when none is. */
    public findElement(key: string): number {
        if (!this._elementLookup) {
            const map = new Map<string, number>();
            const t = this._elementTable;
            for (let i = t.names.length - 1; i >= 0; i--) if (t.names[i]) map.set(t.names[i], i);
            for (let i = t.globalIds.length - 1; i >= 0; i--) if (t.globalIds[i]) map.set(t.globalIds[i], i);
            this._elementLookup = map;
        }
        return this._elementLookup.get(key) ?? -1;
    }

    /** A property of element `index` by `Set.Property`, or a bare property name. */
    public elementProperty(index: number, path: string): ElementPropertyValue | undefined {
        return elementProperty(this._elementTable.properties[index] ?? null, path);
    }

    /** Element `index`'s property sets. */
    public elementProperties(index: number): ElementTable['properties'][number] {
        return this._elementTable.properties[index] ?? null;
    }

    /** The key element `index` is picked out by (see {@link ElementKeyBy}), as text; '' for none. */
    public elementKey(index: number, by: ElementKeyBy, property = ''): string {
        const t = this._elementTable;
        switch (by) {
            case 'globalId': return t.globalIds[index] ?? '';
            case 'name': return t.names[index] ?? '';
            case 'type': return t.types[index] ?? '';
            case 'property': { const v = this.elementProperty(index, property); return v === undefined ? '' : String(v); }
        }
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
        this._elementsDirty = true;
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

    /** A setting the materials are made from changed: they are made again. */
    private _lookChanged(): void {
        for (const chunk of this._elementChunks) { chunk.looks.clear(); chunk.ghost = null; }
        this._elementsDirty = true;
    }

    // ---- How its elements look -----------------------------------------------------------------------------

    /** Colour elements ([r, g, b] in 0..1), or give them their own colour back (`null`). */
    public setColor(elements: number | readonly number[], color: readonly number[] | null): void {
        for (const i of this._each(elements)) {
            if (color && color.length >= 3) this._elementColor.set(i, [color[0], color[1], color[2]]);
            else this._elementColor.delete(i);
        }
        this._elementsDirty = true;
    }

    public setVisible(elements: number | readonly number[], visible: boolean): void {
        for (const i of this._each(elements)) { if (visible) this._elementHidden.delete(i); else this._elementHidden.add(i); }
        this._elementsDirty = true;
    }

    public highlight(elements: number | readonly number[], on: boolean = true): void {
        for (const i of this._each(elements)) { if (on) this._elementHighlight.add(i); else this._elementHighlight.delete(i); }
        this._elementsDirty = true;
    }

    /**
     * Draw elements as ghosts (a faint see-through fill with a thin outline, so the rest still reads around them), or
     * as they were (`false`). A ghost is never picked.
     */
    public setGhosted(elements: number | readonly number[], on: boolean = true): void {
        for (const i of this._each(elements)) { if (on) this._elementGhost.add(i); else this._elementGhost.delete(i); }
        this._elementsDirty = true;
    }

    /** Show only `elements` (null shows them all again). */
    public isolate(elements: readonly number[] | null): void {
        this._elementHidden.clear();
        if (elements) {
            const keep = new Set(elements);
            for (let i = 0; i < this.elementCount; i++) if (!keep.has(i)) this._elementHidden.add(i);
        }
        this._elementsDirty = true;
    }

    /** Every element as authored again: no colour, none hidden, highlighted or ghosted. */
    public clearLooks(): void {
        this._elementColor.clear();
        this._elementHidden.clear();
        this._elementHighlight.clear();
        this._elementGhost.clear();
        this._elementsDirty = true;
    }

    public isElementVisible(index: number): boolean { return !this._elementHidden.has(index); }
    public elementColor(index: number): readonly number[] | null { return this._elementColor.get(index) ?? null; }
    public isHighlighted(index: number): boolean { return this._elementHighlight.has(index); }
    /** Whether element `index` is drawn as a ghost now: ghosted, hidden while hidden ones are ghosts, or by X-ray. */
    public isGhost(index: number): boolean { return this._lookKey(index) === GHOST; }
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
        if (this._elementsDirty) this.applyLooks();
    }

    /** Redraw every batch with the elements' looks now (each frame does it when one changed). */
    public applyLooks(): void {
        this._elementsDirty = false;
        for (const chunk of this._elementChunks) this._applyChunk(chunk);
    }

    /** An element's look: null not drawn, GHOST a ghost, else its solid look ('' as authored). */
    private _lookKey(element: number): string | null {
        if (this._elementGhost.has(element)) return GHOST;
        if (this._elementHidden.has(element)) return this._ghostHidden ? GHOST : null;
        const highlight = this._elementHighlight.has(element);
        const c = this._elementColor.get(element);
        if (this._shading === 'xray' && !highlight && !c) return GHOST;
        const color = c ? c.map(v => Math.round(Math.min(1, Math.max(0, v)) * COLOR_STEPS)).join(',') : '';
        return highlight || color ? `${highlight ? 'h' : ''}|${color}` : '';
    }

    private _materialFor(chunk: Chunk, key: string): Material {
        const flat = this._shading === 'flat';
        if (key === '' && !flat) return chunk.base;
        let m = chunk.looks.get(key);
        if (m) return m;
        m = Material.parse(chunk.baseJson);
        const [h, color] = key ? key.split('|') : ['', ''];
        const rgb = color ? color.split(',').map(v => Number(v) / COLOR_STEPS) : flat ? this._flatColor.slice() : null;
        if (flat) plain(m);
        if (rgb) {
            if (m.properties.has('baseColor')) m.properties.set('baseColor', rgb);
            else m.properties.set('color', rgb);
        }
        if (h) {
            if (m.properties.has('emissiveFactor')) m.properties.set('emissiveFactor', HIGHLIGHT_EMISSIVE);
            else m.properties.set('emissive', HIGHLIGHT_EMISSIVE);
        }
        chunk.looks.set(key, m);
        return m;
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

    private _applyChunk(chunk: Chunk): void {
        const r = chunk.ranges;
        const ranges: Submesh[] = [], materials: Material[] = [], ghosts: Submesh[] = [];
        // The run being built: consecutive elements with one look, merged into one draw.
        let key: string | null = null, start = 0, count = 0;
        const flush = () => {
            if (key !== null && count > 0) {
                if (key === GHOST) ghosts.push({ start, count });
                else { ranges.push({ start, count }); materials.push(this._materialFor(chunk, key)); }
            }
            key = null;
            count = 0;
        };
        for (let k = 0; k < r.length; k += 3) {
            const look = this._lookKey(r[k]);
            const s = r[k + 1], c = r[k + 2];
            if (look === null) { flush(); continue; }
            if (key === look && start + count === s) { count += c; continue; }
            flush();
            key = look;
            start = s;
            count = c;
        }
        flush();
        chunk.model.setDrawRanges(ranges, materials);
        chunk.node.elementEdges = this._shading === 'edges' ? { kind: 'solid', color: [...this._edgeColor, 1] } : null;
        const ghost = chunk.ghostNode;
        ghost.visible = ghosts.length > 0;
        if (ghosts.length > 0) {
            const material = this._ghostFor(chunk);
            chunk.ghostModel.setDrawRanges(ghosts, ghosts.map(() => material));
            const c = this._ghostColor;
            ghost.elementEdges = { kind: 'ghost', color: [c[0] * GHOST_EDGE_SHADE, c[1] * GHOST_EDGE_SHADE, c[2] * GHOST_EDGE_SHADE, GHOST_EDGE_OPACITY] };
        } else {
            chunk.ghostModel.setDrawRanges([], []);
            ghost.elementEdges = null;
        }
    }

    /** Build the batches' Model nodes from the data. */
    private _buildChunks(): void {
        for (const c of this._elementChunks) {
            this.removeChild(c.node);
            this.removeChild(c.ghostNode);
            c.model.dispose();
            c.ghostModel.dispose();
        }
        this._elementChunks = [];
        const data = this._elementData;
        if (!data) return;
        data.models.forEach((modelJson: any, i: number) => {
            if (!modelJson?.geometry) return;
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
            this.addChild(node);
            this.addChild(ghostNode);
            this._elementChunks.push({ node, model, ghostNode, ghostModel, ghost: null, ranges: decodeRanges(data.ranges[i]), base: model.material, baseJson, looks: new Map() });
        });
        this._elementsDirty = this._elementColor.size > 0 || this._elementHidden.size > 0 || this._elementHighlight.size > 0
            || this._elementGhost.size > 0 || this._shading !== 'shaded';
    }

    /** Take new element data: its batches are built again, the looks kept by element. */
    public setElementData(data: ElementModelData): void {
        this._elementData = data;
        this._elementTable = parseElementTable(data.elements);
        this._elementLookup = null;
        this._buildChunks();
    }

    /** The batches are drawn by these children; the data serializes them, the nodes are never saved. */
    protected _serializableChildren(): Node[] {
        return super._serializableChildren().filter(c => !c.name.startsWith(ELEMENT_CHUNK_PREFIX));
    }

    protected _serializePayload(): any {
        const out: Record<string, unknown> = this._elementData ? { elementModel: this._elementData } : {};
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

function sameColor(a: readonly number[], b: readonly number[]): boolean {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** A material with no images: its colour alone (the Flat look, a ghost). */
function plain(m: Material): void {
    m.textures.clear();
    for (const [name, value] of m.properties) if (/^has[A-Z]/.test(name) && value === true) m.properties.set(name, false);
}
