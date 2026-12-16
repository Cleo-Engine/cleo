import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { ModelNode } from "./modelNode";
import { Model } from "../../../graphics/model";
import { Material } from "../../../graphics/material";
import {
    decodeRanges, elementAtIndex, elementProperty, parseElementTable,
    type ElementInfo, type ElementModelData, type ElementPropertyValue, type ElementTable,
} from "../../../elements/elementData";

/** The prefix of the child nodes an Element Model draws its batches with: never saved, never in the tree. */
export const ELEMENT_CHUNK_PREFIX = '__element_chunk__';

/** What an element can be made to look like, besides as authored. */
export type ElementLook = 'color' | 'visible' | 'highlight';

/** How an element is picked out by a key: its source id, its name, its type, or one of its properties. */
export type ElementKeyBy = 'globalId' | 'name' | 'type' | 'property';

/** Colours are kept to steps of 1/64 per channel, so a heat map shares materials and draws in a few ranges. */
const COLOR_STEPS = 64;
/** What a highlighted element glows with. */
const HIGHLIGHT_EMISSIVE = [0.9, 0.55, 0.1];

interface Chunk {
    node: ModelNode;
    model: Model;
    /** [element, first index, index count] triples, by first index. */
    ranges: Uint32Array;
    base: Material;
    /** The base material as JSON, what a coloured or highlighted copy is made from. */
    baseJson: any;
    looks: Map<string, Material>;
}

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
    private _elementsDirty = false;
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

    /** Show only `elements` (null shows them all again). */
    public isolate(elements: readonly number[] | null): void {
        this._elementHidden.clear();
        if (elements) {
            const keep = new Set(elements);
            for (let i = 0; i < this.elementCount; i++) if (!keep.has(i)) this._elementHidden.add(i);
        }
        this._elementsDirty = true;
    }

    /** Every element as authored again: no colour, none hidden, none highlighted. */
    public clearLooks(): void {
        this._elementColor.clear();
        this._elementHidden.clear();
        this._elementHighlight.clear();
        this._elementsDirty = true;
    }

    public isElementVisible(index: number): boolean { return !this._elementHidden.has(index); }
    public elementColor(index: number): readonly number[] | null { return this._elementColor.get(index) ?? null; }
    public isHighlighted(index: number): boolean { return this._elementHighlight.has(index); }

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

    private _lookKey(element: number): string | null {
        if (this._elementHidden.has(element)) return null;
        const highlight = this._elementHighlight.has(element);
        const c = this._elementColor.get(element);
        const color = c ? c.map(v => Math.round(Math.min(1, Math.max(0, v)) * COLOR_STEPS)).join(',') : '';
        return highlight || color ? `${highlight ? 'h' : ''}|${color}` : '';
    }

    private _materialFor(chunk: Chunk, key: string): Material {
        if (key === '') return chunk.base;
        let m = chunk.looks.get(key);
        if (m) return m;
        m = Material.parse(chunk.baseJson);
        const [h, color] = key.split('|');
        if (color) {
            const rgb = color.split(',').map(v => Number(v) / COLOR_STEPS);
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

    private _applyChunk(chunk: Chunk): void {
        const r = chunk.ranges;
        const ranges: { start: number; count: number }[] = [];
        const materials: Material[] = [];
        // The run being built: consecutive elements with one look, merged into one draw.
        let key: string | null = null, start = 0, count = 0;
        const flush = () => {
            if (key !== null && count > 0) { ranges.push({ start, count }); materials.push(this._materialFor(chunk, key)); }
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
    }

    /** Build the batches' Model nodes from the data. */
    private _buildChunks(): void {
        for (const c of this._elementChunks) { this.removeChild(c.node); c.model.dispose(); }
        this._elementChunks = [];
        const data = this._elementData;
        if (!data) return;
        data.models.forEach((modelJson: any, i: number) => {
            if (!modelJson?.geometry) return;
            const model = Model.parse(modelJson);
            const node = new ModelNode(`${ELEMENT_CHUNK_PREFIX}${i}`, model);
            this.addChild(node);
            this._elementChunks.push({ node, model, ranges: decodeRanges(data.ranges[i]), base: model.material, baseJson: modelJson.material ?? model.material.serialize(), looks: new Map() });
        });
        this._elementsDirty = this._elementColor.size > 0 || this._elementHidden.size > 0 || this._elementHighlight.size > 0;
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
        return this._elementData ? { elementModel: this._elementData } : {};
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
        Node.finishParse(node, parent, json);
    }
}
