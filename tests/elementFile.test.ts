import { beforeAll, describe, expect, it } from 'vitest';
import {
    decodeElementBatch, decodeElementProperties, decodeElementTable, elementTocLength, ELEMENT_FILE_HEAD, isElementFile,
    parseElementToc, writeElementFile,
} from '../src/elements/elementFile';
import { batchesOfElementData } from '../src/elements/fromBatches';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { anything } from './helpers/glb';
import { syntheticBuilding, syntheticElementData, syntheticElementDataByColor } from './helpers/syntheticBuilding';

// The streamable Element Model file (src/elements/elementFile.ts): written from an Element Model's data, read back
// section by section — its table of contents, element table, each batch on its own, the property sets last.

beforeAll(() => setDevice(anything()));

function written(count = 600) {
    const data = syntheticElementData(syntheticBuilding(count, 5));
    const batches = batchesOfElementData(data);
    const file = writeElementFile(batches, data.elements, [10, 0, -5], data.source);
    const toc = parseElementToc(file.subarray(ELEMENT_FILE_HEAD, ELEMENT_FILE_HEAD + elementTocLength(file.subarray(0, ELEMENT_FILE_HEAD))));
    return { data, batches, file, toc };
}

describe('the Element Model file', () => {
    it('is recognised by its head, and says what it holds', () => {
        const { file, toc, data } = written();
        expect(isElementFile(file)).toBe(true);
        expect(isElementFile(new Uint8Array([1, 2, 3, 4]))).toBe(false);
        expect(toc.elementCount).toBe(600);
        expect(toc.origin).toEqual([10, 0, -5]);
        expect(toc.source).toEqual(data.source);
        expect(toc.batches.length).toBe(data.models.length);
        // Every section on a four-byte boundary, one after another, the properties last.
        for (const s of [toc.table, ...toc.batches, toc.properties]) expect(s.offset % 4).toBe(0);
        expect(toc.properties.offset + toc.properties.length).toBe(file.byteLength);
        expect(Math.max(...toc.batches.map(b => b.offset))).toBeLessThan(toc.properties.offset);
    });

    it('reads each batch back on its own: every vertex and index, bit for bit', () => {
        const { file, toc, batches } = written();
        for (const entry of toc.batches) {
            const back = decodeElementBatch(file.slice(entry.offset, entry.offset + entry.length), entry);
            const orig = batches.find(b => b.ranges[0] === back.ranges[0] && b.ranges.length === back.ranges.length)!;
            expect(Array.from(back.indices)).toEqual(Array.from(orig.indices));
            expect(Array.from(back.ranges)).toEqual(Array.from(orig.ranges));
            expect(Array.from(back.colors)).toEqual(Array.from(orig.colors));
            // The data is quantized already, on the same grid: writing it and reading it moves nothing.
            expect(entry.vertex).toBe('quantized');
            expect(Array.from(back.positions)).toEqual(Array.from(orig.positions));
            expect(Array.from(back.normals)).toEqual(Array.from(orig.normals));
        }
    });

    it('keeps an element too wide to quantize in floats', () => {
        const { data } = written(1);
        const wide = { color: [1, 1, 1, 1] as [number, number, number, number], positions: new Float32Array([0, 0, 0, 123.456, 0, 0, 0, 1.23456, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
                       indices: new Uint32Array([0, 1, 2]), ranges: new Uint32Array([0, 0, 3]), colors: new Uint32Array([5]), min: [0, 0, 0] as [number, number, number], max: [123.456, 1.23456, 0] as [number, number, number] };
        const file = writeElementFile([wide], data.elements, [0, 0, 0]);
        const toc = parseElementToc(file.subarray(ELEMENT_FILE_HEAD, ELEMENT_FILE_HEAD + elementTocLength(file.subarray(0, ELEMENT_FILE_HEAD))));
        const [entry] = toc.batches;
        expect(entry.vertex).toBe('float');
        const back = decodeElementBatch(file.slice(entry.offset, entry.offset + entry.length), entry);
        expect(Array.from(back.positions)).toEqual(Array.from(wide.positions));
        expect(Array.from(back.normals)).toEqual(Array.from(wide.normals));
        expect(Array.from(back.indices)).toEqual([0, 1, 2]);
    });

    it('still reads a batch written before: positions across its own box, normals on the octahedron', () => {
        const bytes = new Uint8Array(4 * 5 + 8 + 8 + 12 + 4);
        new Int16Array(bytes.buffer, 0, 9).set([-32768, -32768, -32768, 32767, -32768, -32768, -32768, 32767, -32768]);
        new Int8Array(bytes.buffer, 20, 6).set([0, 0, 127, 0, 0, 127]);
        new Uint16Array(bytes.buffer, 28, 3).set([0, 1, 2]);
        new Uint32Array(bytes.buffer, 36, 4).set([0, 0, 3, 9]);
        const back = decodeElementBatch(bytes, { offset: 0, length: bytes.length, vertices: 3, indices: 3, ranges: 1, indexBytes: 2, min: [1, 2, 3], max: [5, 4, 3], color: [1, 1, 1, 1] });
        expect(Array.from(back.positions)).toEqual([1, 2, 3, 5, 2, 3, 1, 4, 3]);
        expect(Array.from(back.normals)).toEqual([0, 0, 1, 1, 0, 0, 0, 1, 0]);
        expect(Array.from(back.colors)).toEqual([9]);
    });

    it('holds the element table first and its property sets last', () => {
        const { file, toc, data } = written();
        const table = decodeElementTable(file.subarray(toc.table.offset, toc.table.offset + toc.table.length));
        expect(table.globalIds).toEqual(data.elements.globalIds);
        expect(table.types).toEqual(data.elements.types);
        expect(table.properties.every(p => p === null)).toBe(true);
        const props = decodeElementProperties(file.subarray(toc.properties.offset, toc.properties.offset + toc.properties.length));
        expect(props).toEqual(data.elements.properties);
    });

    it('writes each distinct property set once (version 2), and still reads version 1\'s copy an element', () => {
        const shared = { FireRating: 'EI60' };
        const data = syntheticElementData(syntheticBuilding(40, 3));
        data.elements.properties = data.elements.properties.map((_, i) => (i % 2 ? { Pset_WallCommon: shared } : null));
        const file = writeElementFile(batchesOfElementData(data), data.elements, [0, 0, 0]);
        expect(new DataView(file.buffer, file.byteOffset).getUint32(4, true)).toBe(2);
        const toc = parseElementToc(file.subarray(ELEMENT_FILE_HEAD, ELEMENT_FILE_HEAD + elementTocLength(file.subarray(0, ELEMENT_FILE_HEAD))));
        expect(toc.version).toBe(2);
        const section = JSON.parse(new TextDecoder().decode(file.subarray(toc.properties.offset, toc.properties.offset + toc.properties.length)));
        expect(section.sets).toEqual([['Pset_WallCommon', shared]]);
        const props = decodeElementProperties(file.subarray(toc.properties.offset, toc.properties.offset + toc.properties.length));
        expect(props).toEqual(data.elements.properties);
        expect(props[1]!.Pset_WallCommon).toBe(props[3]!.Pset_WallCommon);
        // Version 1's section: one copy an element, equal sets shared once read.
        const v1 = decodeElementProperties(new TextEncoder().encode(JSON.stringify([{ S: { a: 1 } }, null, { S: { a: 1 } }])));
        expect(v1).toEqual([{ S: { a: 1 } }, null, { S: { a: 1 } }]);
        expect(v1[0]!.S).toBe(v1[2]!.S);
        // A reader of version 1 refuses version 2 by its number; this one refuses what is newer than 2.
        const newer = file.slice(0, ELEMENT_FILE_HEAD);
        new DataView(newer.buffer).setUint32(4, 3, true);
        expect(() => elementTocLength(newer)).toThrow(/version 3/);
    });

    it('orders its batches largest first, and writes data made by colour with each range in its batch\'s colour', () => {
        const { toc } = written(3000);
        const volume = (b: { min: number[]; max: number[] }) => (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]);
        for (let i = 1; i < toc.batches.length; i++) expect(volume(toc.batches[i - 1])).toBeGreaterThanOrEqual(volume(toc.batches[i]));
        const byColor = syntheticElementDataByColor(syntheticBuilding(200, 2));
        const batches = batchesOfElementData(byColor);
        for (const b of batches) expect(new Set(b.colors).size).toBe(1);
    });
});
