// The streamable Element Model file (`.cleoelements`): a BIM model as an Element Model draws it — batches made by
// place (batchElements.ts), each element's own colour, and its element table — laid out so an application reading it
// from an address can show it batch by batch, reading each part by range (src/remote/boundElementContent.ts).
//
//   bytes 0..4     'CLEL'
//   bytes 4..8     the format version (2), u32 little-endian
//   bytes 8..12    the table of contents' length in bytes, u32
//   then           the table of contents, JSON (ElementFileToc): every section's offset and length, each batch's
//                  counts, box and colour
//   then           the element table (JSON: GlobalIds, names, types, storeys), what a binding matches elements by
//   then           the batches, largest first: each positions as int16 across its box, normals octahedral in two int8,
//                  indices in 16 bits when they fit, its [element, first index, count] ranges and their colours
//   last           the property sets (JSON), read after the geometry: each distinct set once and each element's sets
//                  by number (elementProperties.ts); version 1 wrote one copy an element, which is still read
//
// Every section starts on a four-byte boundary. Pure: no engine, no GL.

import type { ElementBatch } from './batchElements';
import type { ElementModelData, ElementProperties, ElementTable } from './elementData';
import { isPackedElementProperties, packElementProperties, shareElementProperties, unpackElementProperties } from './elementProperties';

export const ELEMENT_FILE_MAGIC = 'CLEL';
/** 2: the property sets each written once. A reader of 1 refuses it by its number; this one reads both. */
export const ELEMENT_FILE_VERSION = 2;
/** The extension Studio exports with and a binding's address is recognised by. */
export const ELEMENT_FILE_EXTENSION = '.cleoelements';
/** Bytes before the table of contents. */
export const ELEMENT_FILE_HEAD = 12;

export interface ElementFileSection { offset: number; length: number }

export interface ElementFileBatch extends ElementFileSection {
    vertices: number;
    indices: number;
    /** Ranges (triples) it holds. */
    ranges: number;
    /** Bytes an index (2 or 4). */
    indexBytes: 2 | 4;
    min: [number, number, number];
    max: [number, number, number];
    color: [number, number, number, number];
}

export interface ElementFileToc {
    version: number;
    elementCount: number;
    origin: [number, number, number];
    source?: ElementModelData['source'];
    table: ElementFileSection;
    properties: ElementFileSection;
    batches: ElementFileBatch[];
}

/** A batch as read back: what ElementBatch holds, positions and normals in floats again. */
export type DecodedElementBatch = ElementBatch;

const align4 = (n: number) => (n + 3) & ~3;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** One unit vector as two signed bytes on the octahedron. */
function octEncode(x: number, y: number, z: number, out: Int8Array, at: number): void {
    const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
    let u = x / l, v = y / l;
    if (z < 0) {
        const pu = u, pv = v;
        u = (1 - Math.abs(pv)) * (pu >= 0 ? 1 : -1);
        v = (1 - Math.abs(pu)) * (pv >= 0 ? 1 : -1);
    }
    out[at] = Math.round(Math.max(-1, Math.min(1, u)) * 127);
    out[at + 1] = Math.round(Math.max(-1, Math.min(1, v)) * 127);
}

function octDecode(a: number, b: number, out: Float32Array, at: number): void {
    let x = a / 127, y = b / 127;
    const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) {
        const px = x, py = y;
        x = (1 - Math.abs(py)) * (px >= 0 ? 1 : -1);
        y = (1 - Math.abs(px)) * (py >= 0 ? 1 : -1);
    }
    const l = Math.hypot(x, y, z) || 1;
    out[at] = x / l; out[at + 1] = y / l; out[at + 2] = z / l;
}

/** A batch's bytes: quantized positions, octahedral normals, indices, ranges and colours, each four-byte aligned. */
function encodeBatch(b: ElementBatch): { bytes: Uint8Array; indexBytes: 2 | 4 } {
    const vertices = b.positions.length / 3;
    const indexBytes: 2 | 4 = vertices <= 65536 ? 2 : 4;
    const posBytes = align4(vertices * 6), nrmBytes = align4(vertices * 2), idxBytes = align4(b.indices.length * indexBytes);
    const out = new Uint8Array(posBytes + nrmBytes + idxBytes + b.ranges.byteLength + b.colors.byteLength);
    const pos = new Int16Array(out.buffer, 0, vertices * 3);
    for (let v = 0; v < vertices; v++) for (let a = 0; a < 3; a++) {
        const extent = b.max[a] - b.min[a];
        const t = extent > 0 ? (b.positions[v * 3 + a] - b.min[a]) / extent : 0;
        pos[v * 3 + a] = Math.round(Math.min(1, Math.max(0, t)) * 65535) - 32768;
    }
    const nrm = new Int8Array(out.buffer, posBytes, vertices * 2);
    for (let v = 0; v < vertices; v++) octEncode(b.normals[v * 3], b.normals[v * 3 + 1], b.normals[v * 3 + 2], nrm, v * 2);
    const at = posBytes + nrmBytes;
    if (indexBytes === 2) new Uint16Array(out.buffer, at, b.indices.length).set(b.indices);
    else new Uint32Array(out.buffer, at, b.indices.length).set(b.indices);
    new Uint32Array(out.buffer, at + idxBytes, b.ranges.length).set(b.ranges);
    new Uint32Array(out.buffer, at + idxBytes + b.ranges.byteLength, b.colors.length).set(b.colors);
    return { bytes: out, indexBytes };
}

/** A batch read back from its bytes (`bytes` exactly its section) and its entry in the table of contents. */
export function decodeElementBatch(bytes: Uint8Array, entry: ElementFileBatch): DecodedElementBatch {
    // A copy on a four-byte boundary, so the typed views below can sit on it.
    const own = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
    const buffer = own.buffer, base = own.byteOffset;
    const n = entry.vertices;
    const posBytes = align4(n * 6), nrmBytes = align4(n * 2), idxBytes = align4(entry.indices * entry.indexBytes);
    const pos = new Int16Array(buffer, base, n * 3);
    const positions = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) for (let a = 0; a < 3; a++) {
        const extent = entry.max[a] - entry.min[a];
        positions[v * 3 + a] = entry.min[a] + ((pos[v * 3 + a] + 32768) / 65535) * extent;
    }
    const nrm = new Int8Array(buffer, base + posBytes, n * 2);
    const normals = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) octDecode(nrm[v * 2], nrm[v * 2 + 1], normals, v * 3);
    const at = base + posBytes + nrmBytes;
    const indices = entry.indexBytes === 2 ? Uint32Array.from(new Uint16Array(buffer, at, entry.indices)) : new Uint32Array(buffer.slice(at, at + entry.indices * 4));
    const ranges = new Uint32Array(buffer.slice(at + idxBytes, at + idxBytes + entry.ranges * 12));
    const colors = new Uint32Array(buffer.slice(at + idxBytes + entry.ranges * 12, at + idxBytes + entry.ranges * 16));
    return { color: [...entry.color] as [number, number, number, number], positions, normals, indices, ranges, colors,
             min: [...entry.min] as [number, number, number], max: [...entry.max] as [number, number, number] };
}

/** The element table without its property sets, as the file holds it. */
export type ElementFileTable = Omit<ElementTable, 'properties'>;

/** Write the file. Batches go largest box first, so what is read first fills most of the picture. */
export function writeElementFile(batches: readonly ElementBatch[], elements: ElementTable, origin: [number, number, number],
                                 source?: ElementModelData['source']): Uint8Array {
    const volume = (b: ElementBatch) => Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2]);
    const ordered = [...batches].sort((a, b) => volume(b) - volume(a) || b.positions.length - a.positions.length);
    const { properties, ...table } = elements;
    const tableBytes = encoder.encode(JSON.stringify(table));
    const propertyBytes = encoder.encode(JSON.stringify(packElementProperties(properties)));
    const encoded = ordered.map(encodeBatch);
    const toc: ElementFileToc = {
        version: ELEMENT_FILE_VERSION, elementCount: elements.globalIds.length, origin, ...(source ? { source } : {}),
        table: { offset: 0, length: tableBytes.byteLength },
        properties: { offset: 0, length: propertyBytes.byteLength },
        batches: ordered.map((b, i) => ({
            offset: 0, length: encoded[i].bytes.byteLength, vertices: b.positions.length / 3, indices: b.indices.length,
            ranges: b.ranges.length / 3, indexBytes: encoded[i].indexBytes, min: b.min, max: b.max, color: b.color,
        })),
    };
    // The offsets depend on the table of contents' own length, which depends on the offsets' digits: lay it out
    // until it stops growing (twice at most in practice).
    let tocBytes = encoder.encode(JSON.stringify(toc));
    for (let pass = 0; pass < 4; pass++) {
        let at = align4(ELEMENT_FILE_HEAD + tocBytes.byteLength);
        toc.table.offset = at; at = align4(at + tableBytes.byteLength);
        for (const b of toc.batches) { b.offset = at; at = align4(at + b.length); }
        toc.properties.offset = at;
        const next = encoder.encode(JSON.stringify(toc));
        if (next.byteLength === tocBytes.byteLength) { tocBytes = next; break; }
        tocBytes = next;
    }
    const size = toc.properties.offset + propertyBytes.byteLength;
    const out = new Uint8Array(size);
    for (let i = 0; i < 4; i++) out[i] = ELEMENT_FILE_MAGIC.charCodeAt(i);
    const view = new DataView(out.buffer);
    view.setUint32(4, ELEMENT_FILE_VERSION, true);
    view.setUint32(8, tocBytes.byteLength, true);
    out.set(tocBytes, ELEMENT_FILE_HEAD);
    out.set(tableBytes, toc.table.offset);
    toc.batches.forEach((b, i) => out.set(encoded[i].bytes, b.offset));
    out.set(propertyBytes, toc.properties.offset);
    return out;
}

/** Whether `head` (the file's first bytes) starts an element file. */
export function isElementFile(head: Uint8Array): boolean {
    if (head.byteLength < 4) return false;
    for (let i = 0; i < 4; i++) if (head[i] !== ELEMENT_FILE_MAGIC.charCodeAt(i)) return false;
    return true;
}

/** The table of contents' length from the file's first twelve bytes; throws for what is not an element file. */
export function elementTocLength(head: Uint8Array): number {
    if (!isElementFile(head) || head.byteLength < ELEMENT_FILE_HEAD) throw new Error('This is not an Element Model file');
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const version = view.getUint32(4, true);
    if (version > ELEMENT_FILE_VERSION) throw new Error(`This Element Model file is version ${version}; this application reads up to ${ELEMENT_FILE_VERSION}`);
    return view.getUint32(8, true);
}

/** The table of contents from its bytes. */
export function parseElementToc(bytes: Uint8Array): ElementFileToc {
    const toc = JSON.parse(decoder.decode(bytes)) as ElementFileToc;
    if (!toc || !Array.isArray(toc.batches) || !toc.table) throw new Error('The Element Model file\'s table of contents is damaged');
    return toc;
}

/** The element table section, properties left empty (they come later). */
export function decodeElementTable(bytes: Uint8Array): ElementTable {
    const t = JSON.parse(decoder.decode(bytes)) as ElementFileTable;
    return { ...t, properties: t.globalIds.map(() => null) };
}

/** The property sets section: each element's, equal sets shared (version 2's sets written once, or version 1's copies). */
export function decodeElementProperties(bytes: Uint8Array): (ElementProperties | null)[] {
    const p = JSON.parse(decoder.decode(bytes));
    if (isPackedElementProperties(p)) return unpackElementProperties(p, p.of.length);
    return Array.isArray(p) ? shareElementProperties(p) : [];
}
