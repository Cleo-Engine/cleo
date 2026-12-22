// What an Element Model holds (src/core/scene/nodes/elementModelNode.ts): a CAD or BIM model of thousands of parts
// ("elements": walls, doors, pipes, pumps), stored as a few merged batches rather than a node per part. Pure: no
// engine, no GL.
//
// - `models`: the batches, each a Model.serialize() JSON (geometry and material), its geometry quantized
//   (batchGeometry.ts; data saved before has floats, read into that form). A batch's index buffer holds its elements one
//   after another, so an element is one index range of its batch.
// - `ranges`: per batch, base64 of a Uint32Array of [element, first index, index count] triples, by first index.
// - `colors` (optional): per batch, base64 of a Uint32Array of each range's own colour, r, g, b, a bytes
//   (batchElements.ts packColor). Batches made by place hold elements of many colours; without it, an element is
//   drawn in its batch material's colour (as batches made by colour always were).
// - `elements`: the element table, one entry per element: its id in the source (an IFC GlobalId), name, type,
//   storey and property sets. Saved, the sets are `propertySets`, each distinct set once (elementProperties.ts); held,
//   they are `properties`, one object an element, sharing equal sets. A table saved before has `properties` as it is.
// - `origin`: the world point the source's coordinates were moved by at import (metres), so a model kilometres from
//   its source's zero stays precise in float32. Two models' origins are how far apart they stand (georef.ts).

import { hasOldBatches, upgradeBatches, type SavedBatches } from './batchGeometry';
import type { ImportReport } from './importReport';
import type { ElementGeoref } from './georef';
import { isPackedElementProperties, isSharedElementProperties, packElementProperties, shareElementProperties, unpackElementProperties } from './elementProperties';

export type ElementPropertyValue = string | number | boolean;
/** An element's property sets: set name, then property name, then value (`Pset_WallCommon.FireRating`). */
export type ElementProperties = Record<string, Record<string, ElementPropertyValue>>;

export interface ElementTable {
    /** Each element's id in its source (an IFC GlobalId). */
    globalIds: string[];
    names: string[];
    /** Each element's type in its source (`IfcWall`, `IfcDoor`). */
    types: string[];
    /** Each element's storey, an index into {@link storeys}; -1 for none. */
    storey: number[];
    storeys: string[];
    properties: (ElementProperties | null)[];
    /** Each element's type's name in its source (`Basic Wall:Exterior 300`), '' for none; absent when no element has one. */
    typeNames?: string[];
    /** Each property's unit by `Set.Property` (`Pset_SpaceCommon.NetFloorArea` → `m²`), where the source names one. */
    units?: Record<string, string>;
    /** Each element's materials (its type's when it has none of its own); absent when no element has any. */
    materials?: string[][];
    /** Each element's classifications as `System:Code` (`Uniclass 2015:Pr_20_93`); absent when no element has any. */
    classifications?: string[][];
    /** The systems each element belongs to (a distribution system, a circuit, a zone); absent when none does. */
    systems?: string[][];
}

/** The columns of an element table that list several values an element (materials, classifications, systems). */
export const ELEMENT_GROUP_COLUMNS = ['materials', 'classifications', 'systems'] as const;
export type ElementGroupColumn = typeof ELEMENT_GROUP_COLUMNS[number];

export interface ElementModelData {
    models: any[];
    ranges: string[];
    /** Each batch's ranges' own colours (see the header); absent for batches made by colour. */
    colors?: string[];
    elements: ElementTable;
    origin: [number, number, number];
    /**
     * Where it came from: the file's name, its schema (`IFC4`), what reading it left out (importReport.ts), and where
     * the file says it stands on a map (georef.ts).
     */
    source?: { file?: string; schema?: string; report?: ImportReport; georef?: ElementGeoref };
}

/** One element, as a script or the page sees it. */
export interface ElementInfo {
    index: number;
    globalId: string;
    name: string;
    type: string;
    /** Its type's name in its source, '' for none. */
    typeName: string;
    storey: string | null;
}

export function encodeRanges(triples: Uint32Array): string {
    const bytes = new Uint8Array(triples.buffer, triples.byteOffset, triples.byteLength);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
}

/** 32-bit words as base64 (a batch's range colours). */
export function encodeWords(words: Uint32Array): string {
    return encodeRanges(words);
}

/** Words from base64 (or as they are, when already words); empty for anything else. */
export function decodeWords(text: unknown): Uint32Array {
    if (text instanceof Uint32Array) return text;
    if (typeof text !== 'string' || !text) return new Uint32Array(0);
    const bin = atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Uint32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 4));
}

export function decodeRanges(text: unknown): Uint32Array {
    if (text instanceof Uint32Array) return text;
    if (typeof text !== 'string' || !text) return new Uint32Array(0);
    const bin = atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Uint32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 12) * 3);
}

const strings = (v: unknown, n: number): string[] =>
    Array.from({ length: n }, (_, i) => (Array.isArray(v) && typeof v[i] === 'string' ? v[i] : ''));

/**
 * Saved Element Model data (`elementModel` of a node's JSON: a scene's, a template's, a model asset's) as the node shows
 * it, or null when it holds no batches. Its arrays are shared, not copied: the node reads them and never writes them.
 * Batches saved before, in floats, are read into the form they are saved in now (batchGeometry.ts).
 */
export function readElementModelData(raw: unknown): ElementModelData | null {
    const d = raw as Record<string, any> | null;
    if (!d || typeof d !== 'object' || !Array.isArray(d.models)) return null;
    const o = d.origin;
    return {
        ...batchesOf(d),
        elements: parseElementTable(d.elements),
        origin: Array.isArray(o) && o.length === 3 ? [Number(o[0]) || 0, Number(o[1]) || 0, Number(o[2]) || 0] : [0, 0, 0],
        ...(d.source && typeof d.source === 'object' ? { source: d.source } : {}),
    };
}

type Batches = Pick<ElementModelData, 'models' | 'ranges' | 'colors'>;
/** Batches read from the form before, by the list they came from: read again (a scene shown again), not made again. */
const upgraded = new WeakMap<object, Batches>();

function batchesOf(d: Record<string, any>): Batches {
    const known = upgraded.get(d.models);
    if (known) return known;
    const ranges: string[] = Array.isArray(d.ranges) ? d.ranges : [];
    const colors: string[] | undefined = Array.isArray(d.colors) ? d.colors : undefined;
    const as: Batches = { models: d.models, ranges, ...(colors ? { colors } : {}) };
    const saved: SavedBatches = {
        models: d.models, ranges: d.models.map((_: unknown, i: number) => (ranges[i] ? decodeRanges(ranges[i]) : null)),
        colors: colors ? d.models.map((_: unknown, i: number) => (colors[i] ? decodeWords(colors[i]) : null)) : null,
    };
    if (!hasOldBatches(saved)) return as;
    const now = upgradeBatches(saved);
    const empty = new Uint32Array(0);
    const out: Batches = { models: now.models, ranges: now.ranges.map(r => encodeRanges(r ?? empty)),
                           ...(now.colors ? { colors: now.colors.map(c => encodeWords(c ?? empty)) } : {}) };
    upgraded.set(d.models, out);
    return out;
}

/** `raw` as an element table: every column `count` long. */
export function parseElementTable(raw: unknown): ElementTable {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const count = Array.isArray(r.globalIds) ? r.globalIds.length : 0;
    const storeys = Array.isArray(r.storeys) ? r.storeys.map((s: unknown) => String(s ?? '')) : [];
    return {
        globalIds: strings(r.globalIds, count),
        names: strings(r.names, count),
        types: strings(r.types, count),
        storey: Array.from({ length: count }, (_, i) => {
            const s = Array.isArray(r.storey) ? Number(r.storey[i]) : -1;
            return Number.isInteger(s) && s >= 0 && s < storeys.length ? s : -1;
        }),
        storeys,
        properties: propertiesOf(r, count),
        ...(Array.isArray(r.typeNames) ? { typeNames: strings(r.typeNames, count) } : {}),
        ...(r.units && typeof r.units === 'object' ? { units: stringRecord(r.units) } : {}),
        ...Object.fromEntries(ELEMENT_GROUP_COLUMNS.filter(c => Array.isArray(r[c])).map(c => [c, lists(r[c], count)])),
    };
}

/**
 * The property sets of a table's `count` elements: from `propertySets` (each distinct set once), else from
 * `properties` (a copy an element, as tables were saved before), equal sets shared either way.
 */
function propertiesOf(r: Record<string, any>, count: number): (ElementProperties | null)[] {
    if (isPackedElementProperties(r.propertySets)) return unpackElementProperties(r.propertySets, count);
    const list = Array.isArray(r.properties) ? r.properties : [];
    // A table read before (shown again, or read from what was read): its sets are shared already.
    if (list.length === count && isSharedElementProperties(list)) return list;
    return shareElementProperties(Array.from({ length: count }, (_, i) => {
        const p = list[i];
        return p && typeof p === 'object' ? p as ElementProperties : null;
    }));
}

/** What a table's properties were last saved as: a table's arrays are read, never written, so the same array saves the same. */
const savedProperties = new WeakMap<readonly unknown[], ReturnType<typeof packElementProperties>>();

/** An element table as it is saved: its property sets each written once (`propertySets`), not one copy an element. */
export function serializeElementTable(table: ElementTable): Record<string, unknown> {
    const { properties, ...rest } = table;
    let packed = savedProperties.get(properties);
    if (!packed) savedProperties.set(properties, packed = packElementProperties(properties));
    return { ...rest, propertySets: packed };
}

/** Element Model data as it is saved (`elementModel` of a node's JSON): its table as {@link serializeElementTable} writes it. */
export function serializeElementModelData(data: ElementModelData): Record<string, unknown> {
    return { ...data, elements: serializeElementTable(data.elements) };
}

/** `v` as `count` lists of text, sharing equal lists. */
function lists(v: unknown[], count: number): string[][] {
    const known = new Map<string, string[]>();
    return Array.from({ length: count }, (_, i) => {
        const x = v[i];
        const list = Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && s !== '') : [];
        const key = list.join('\u0000');
        let shared = known.get(key);
        if (!shared) known.set(key, shared = list);
        return shared;
    });
}

/** The entries of `v` whose values are text. */
function stringRecord(v: object): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x;
    return out;
}

/** The unit of property `path` (`Set.Property`, or a bare name looked for in every set of `props`), '' for none. */
export function elementPropertyUnit(table: Pick<ElementTable, 'units'>, props: ElementProperties | null, path: string): string {
    const units = table.units;
    if (!units || !path) return '';
    if (units[path]) return units[path];
    for (const [set, values] of Object.entries(props ?? {})) if (values && path in values) return units[`${set}.${path}`] ?? '';
    return '';
}

/** A property of an element by `Set.Property` (or a bare property name, looked for in every set). */
export function elementProperty(props: ElementProperties | null, path: string): ElementPropertyValue | undefined {
    if (!props || !path) return undefined;
    const dot = path.indexOf('.');
    if (dot > 0) {
        const v = props[path.slice(0, dot)]?.[path.slice(dot + 1)];
        if (v !== undefined) return v;
    }
    for (const set of Object.values(props)) if (set && path in set) return set[path];
    return undefined;
}

/** The element whose range holds index position `at` in batch `ranges` (triples by first index), or -1. */
export function elementAtIndex(ranges: Uint32Array, at: number): number {
    let lo = 0, hi = ranges.length / 3 - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const start = ranges[mid * 3 + 1], count = ranges[mid * 3 + 2];
        if (at < start) hi = mid - 1;
        else if (at >= start + count) lo = mid + 1;
        else return ranges[mid * 3];
    }
    return -1;
}
