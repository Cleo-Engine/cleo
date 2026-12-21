import { describe, expect, it } from 'vitest';
import {
    isPackedElementProperties, packElementProperties, shareElementProperties, unpackElementProperties,
} from '../src/elements/elementProperties';
import { parseElementTable, readElementModelData, serializeElementModelData, serializeElementTable, type ElementProperties } from '../src/elements/elementData';

// An element table's property sets as an Element Model saves them (src/elements/elementProperties.ts): each distinct
// set once, each element's sets by number, read back as one object a set that the elements share.

const pump = { Tag: 'P-101', Flow: 12 };
const common = { FireRating: 'EI60', IsExternal: true };

describe('packed property sets', () => {
    it('writes each distinct set once, whether the elements shared the object or held equal copies', () => {
        const properties: (ElementProperties | null)[] = [
            { Pset_WallCommon: common },
            { Pset_WallCommon: common, Pset_Custom: { A: 1 } },
            { Pset_WallCommon: { FireRating: 'EI60', IsExternal: true } },
            { Pset_Pump: pump },
            null,
            {},
        ];
        const packed = packElementProperties(properties);
        expect(packed.sets).toEqual([['Pset_WallCommon', common], ['Pset_Custom', { A: 1 }], ['Pset_Pump', pump]]);
        expect(packed.of).toEqual([[0], [0, 1], [0], [2], null, []]);
        expect(isPackedElementProperties(packed)).toBe(true);
        expect(isPackedElementProperties([{}])).toBe(false);
    });

    it('keeps a set apart when the same values are under another name', () => {
        const values = { X: 1 };
        expect(packElementProperties([{ A: values, B: values }]).sets).toEqual([['A', values], ['B', values]]);
    });

    it('reads back what it wrote, every element its own object and every equal set one object', () => {
        const properties: (ElementProperties | null)[] = [{ Pset_Pump: { ...pump } }, { Pset_Pump: { ...pump }, Extra: { B: 'x' } }, null, {}];
        const back = unpackElementProperties(packElementProperties(properties), properties.length);
        expect(back).toEqual(properties);
        expect(back[0]).not.toBe(back[1]);
        expect(back[0]!.Pset_Pump).toBe(back[1]!.Pset_Pump);
        expect(back[2]).toBeNull();
        expect(back[3]).toEqual({});
    });

    it('reads what it cannot use as no sets, and elements past the list as not known', () => {
        const back = unpackElementProperties({ sets: [['A', { X: 1 }], 'junk', ['B', null]] as any, of: [[0, 1, 2, 9], 'x' as any] }, 3);
        expect(back).toEqual([{ A: { X: 1 } }, null, null]);
    });

    it('shares the equal sets of a table held one copy an element', () => {
        const shared = shareElementProperties([{ S: { a: 1 } }, { S: { a: 1 } }, undefined]);
        expect(shared[0]!.S).toBe(shared[1]!.S);
        expect(shared[2]).toBeNull();
    });
});

describe('an element table saved and read back', () => {
    const table = () => parseElementTable({
        globalIds: ['W1', 'W2', 'P1'], names: ['Wall 1', 'Wall 2', 'Pump'], types: ['IfcWall', 'IfcWall', 'IfcPump'],
        storey: [0, 0, 1], storeys: ['Ground', 'First'],
        properties: [{ Pset_WallCommon: { ...common } }, { Pset_WallCommon: { ...common } }, { Pset_Pump: { ...pump } }],
    });

    it('saves its property sets once each, as propertySets, never as a copy an element', () => {
        const saved = serializeElementTable(table());
        expect(saved.properties).toBeUndefined();
        expect(saved.propertySets).toEqual({ sets: [['Pset_WallCommon', common], ['Pset_Pump', pump]], of: [[0], [0], [1]] });
        expect(saved.globalIds).toEqual(['W1', 'W2', 'P1']);
    });

    it('reads a saved table back as it was held, and a table saved before (a copy an element) the same way', () => {
        const held = table();
        const back = parseElementTable(JSON.parse(JSON.stringify(serializeElementTable(held))));
        expect(back).toEqual(held);
        expect(back.properties[0]!.Pset_WallCommon).toBe(back.properties[1]!.Pset_WallCommon);
        // Read from a copy an element (a save from before): equal sets shared all the same.
        expect(held.properties[0]!.Pset_WallCommon).toBe(held.properties[1]!.Pset_WallCommon);
    });

    it('keeps a table it read as it is when it reads it again (a model shown again)', () => {
        const held = table();
        expect(parseElementTable(held).properties).toBe(held.properties);
        // A list it did not make is shared again, and a list as long as another table's is not taken for it.
        const copy = [...held.properties];
        expect(parseElementTable({ ...held, properties: copy }).properties).not.toBe(copy);
    });

    it('saves the same table the same way without packing it again', () => {
        const held = table();
        expect(serializeElementTable(held).propertySets).toBe(serializeElementTable(held).propertySets);
    });

    it('carries the rest of Element Model data as it was', () => {
        const data = readElementModelData({ models: [], ranges: [], origin: [1, 2, 3], elements: serializeElementTable(table()), source: { file: 'a.ifc' } })!;
        const saved = serializeElementModelData(data);
        expect(saved.origin).toEqual([1, 2, 3]);
        expect(saved.source).toEqual({ file: 'a.ifc' });
        expect((saved.elements as Record<string, unknown>).propertySets).toBeDefined();
        expect(data.elements.properties[2]).toEqual({ Pset_Pump: pump });
    });
});
