// The one file a large payload is kept in (a point cloud's octree nodes, a splat capture's parts), read a part at a
// time: an eight-byte magic naming its kind, the header's length, the header as JSON, then the parts back to back.
//
//   0   magic (8 ASCII bytes)
//   8   u32 LE: header length in bytes (H)
//   12  header, UTF-8 JSON: the kind's own fields plus `parts: { o: number[], l: number[] }`, each part's offset
//       from the start of the parts and its length
//   ..  zero padding to a multiple of 8
//   P   the parts
//
// Written as a list of pieces (a Blob's parts), so a payload of hundreds of megabytes is never one buffer, and read
// through a range reader, so only the header and the parts asked for are ever in memory.
//
// A leaf (type imports only), so the import worker and any feature can use it.

import type { PayloadSource } from './payloadSources';

/** Each part's place, relative to the start of the parts. */
export interface PartTable {
    o: number[];
    l: number[];
}

/** Reads `l` bytes at `o` of the stored file. */
export type RangeReader = (o: number, l: number) => Promise<Uint8Array>;

const PREFIX = 12;

function magicBytes(magic: string): Uint8Array {
    if (magic.length !== 8) throw new Error(`A container magic is 8 characters: "${magic}"`);
    const out = new Uint8Array(8);
    for (let i = 0; i < 8; i++) out[i] = magic.charCodeAt(i) & 0x7f;
    return out;
}

/**
 * The pieces of a container of `magic` holding `parts` described by `header` (a JSON-safe object of the kind's own;
 * its `parts` table is written here). Hand them to `new Blob(pieces)`.
 */
export function encodeContainer(magic: string, header: object, parts: readonly Uint8Array[]): Uint8Array[] {
    return [containerHead(magic, header, parts.map(p => p.byteLength)), ...parts];
}

/**
 * The start of a container of `magic` whose parts, of `lengths` bytes, follow it back to back: for parts that are
 * not all in memory (pieces of a stored Blob kept as they were). `new Blob([head, ...parts])` is the container.
 */
export function containerHead(magic: string, header: object, lengths: readonly number[]): Uint8Array {
    const table: PartTable = { o: [], l: [] };
    let at = 0;
    for (const length of lengths) { table.o.push(at); table.l.push(length); at += length; }
    const json = new TextEncoder().encode(JSON.stringify({ ...header, parts: table }));
    const start = Math.ceil((PREFIX + json.byteLength) / 8) * 8;
    const head = new Uint8Array(start);
    head.set(magicBytes(magic), 0);
    new DataView(head.buffer).setUint32(8, json.byteLength, true);
    head.set(json, PREFIX);
    return head;
}

/** The header of a container whose first bytes are `prefix` (at least 12), or why it is not one of `magic`. */
function headerLength(magic: string, prefix: Uint8Array): number {
    const want = magicBytes(magic);
    for (let i = 0; i < 8; i++) {
        if (prefix[i] !== want[i]) throw new Error(`Not a ${magic} file`);
    }
    return new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength).getUint32(8, true);
}

/** An opened container: its header (with the part table) and where its parts start. */
export interface OpenedContainer<H> {
    header: H & { parts: PartTable };
    partsStart: number;
}

/** Read a container's header through `read`. */
export async function openContainer<H>(magic: string, read: RangeReader): Promise<OpenedContainer<H>> {
    const prefix = await read(0, PREFIX);
    const length = headerLength(magic, prefix);
    const json = await read(PREFIX, length);
    const header = JSON.parse(new TextDecoder().decode(json)) as H & { parts: PartTable };
    if (!header.parts || !Array.isArray(header.parts.o) || header.parts.o.length !== header.parts.l.length) {
        throw new Error(`The ${magic} file's part table is damaged`);
    }
    return { header, partsStart: Math.ceil((PREFIX + length) / 8) * 8 };
}

/** A payload source over a container read through `read`: its header, and each part by range. */
export async function containerPayloadSource(magic: string, read: RangeReader): Promise<PayloadSource> {
    const { header, partsStart } = await openContainer<object>(magic, read);
    const table = header.parts;
    return {
        header,
        read: part => {
            if (!(part >= 0 && part < table.o.length)) return Promise.reject(new Error(`No part ${part}`));
            return read(partsStart + table.o[part], table.l[part]);
        },
    };
}

/** A range reader over a Blob (or File): each read slices it, so only that range is brought into memory. */
export function blobRangeReader(blob: Blob): RangeReader {
    return async (o, l) => {
        if (o < 0 || o + l > blob.size) throw new Error(`Bytes ${o}..${o + l} are past the end (${blob.size})`);
        return new Uint8Array(await blob.slice(o, o + l).arrayBuffer());
    };
}

/** A range reader over bytes in memory (tests). */
export function bytesRangeReader(bytes: Uint8Array): RangeReader {
    return async (o, l) => {
        if (o < 0 || o + l > bytes.byteLength) throw new Error(`Bytes ${o}..${o + l} are past the end (${bytes.byteLength})`);
        return bytes.subarray(o, o + l);
    };
}
