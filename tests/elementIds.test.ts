import { describe, expect, it } from 'vitest';
import { checkIds, idsValueMatches, parseIds } from '../src/elements/ids/ids';
import { parseXml } from '../src/elements/ids/xml';
import type { ElementTable } from '../src/elements/elementData';

// An Element Model checked against an IDS file (src/elements/ids): what is kept is checked, what is not is reported
// as not checked, never as passed.

const table: ElementTable = {
    globalIds: ['2O2Fr$t4X7Zf8NOew3FLOH', '3O2Fr$t4X7Zf8NOew3FLOH', '1O2Fr$t4X7Zf8NOew3FLOH', '0O2Fr$t4X7Zf8NOew3FLOH'],
    names: ['W-01', 'W-02', 'Door 1', ''],
    types: ['IfcWall', 'IfcWall', 'IfcDoor', 'IfcPump'],
    storey: [0, 0, 0, -1], storeys: ['L1'],
    properties: [
        { Pset_WallCommon: { FireRating: 'EI60', IsExternal: true, ThermalTransmittance: 0.24 } },
        { Pset_WallCommon: { FireRating: 'EI30', IsExternal: false } },
        { Pset_DoorCommon: { FireRating: 'EI30' } },
        null,
    ],
    materials: [['Brick'], ['Concrete'], [], []],
    classifications: [['Uniclass 2015:Ss_25_10_30'], [], [], ['Uniclass 2015:Pr_65_53_60']],
};

const ids = (specs: string) => `<?xml version="1.0" encoding="UTF-8"?>
<ids xmlns="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <info><title>Handover &amp; checks</title></info>
  <specifications>${specs}</specifications>
</ids>`;

const wallsWith = (requirements: string, occurs = 'minOccurs="0" maxOccurs="unbounded"') => `
  <specification name="Walls" ifcVersion="IFC4">
    <applicability ${occurs}><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
    <requirements>${requirements}</requirements>
  </specification>`;

const run = (xml: string) => checkIds(parseIds(xml), table)[0];

describe('IDS files', () => {
    it('reads specifications, their facets and values', () => {
        const doc = parseIds(ids(wallsWith(`
          <property dataType="IFCLABEL" cardinality="required"><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet>
            <baseName><simpleValue>FireRating</simpleValue></baseName>
            <value><xs:restriction base="xs:string"><xs:enumeration value="EI60"/><xs:enumeration value="EI90"/></xs:restriction></value></property>`)));
        expect(doc.title).toBe('Handover & checks');
        expect(doc.specifications[0]).toMatchObject({ name: 'Walls', minOccurs: 0, maxOccurs: null });
        expect(doc.specifications[0].requirements[0]).toMatchObject({ facet: 'property', value: { kind: 'restriction', enumeration: ['EI60', 'EI90'] } });
        expect(() => parseIds('<model/>')).toThrow(/not an IDS file/);
        expect(() => parseXml('<a><b></a>')).toThrow();
    });

    it('fails the elements that lack a required property value, naming them', () => {
        const r = run(ids(wallsWith(`
          <property cardinality="required"><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet>
            <baseName><simpleValue>FireRating</simpleValue></baseName>
            <value><xs:restriction base="xs:string"><xs:enumeration value="EI60"/><xs:enumeration value="EI90"/></xs:restriction></value></property>`)));
        expect(r.status).toBe('fail');
        expect(r.applicable).toEqual([0, 1]);
        expect(r.failed).toEqual([1]);
        expect(r.reasons[0]).toMatch(/^W-02: lacks property/);
    });

    it('checks prohibited and optional facets, numbers within tolerance, bounds and patterns', () => {
        expect(run(ids(wallsWith(`<property cardinality="prohibited"><propertySet><simpleValue>Pset_DoorCommon</simpleValue></propertySet><baseName><simpleValue>FireRating</simpleValue></baseName></property>`))).status).toBe('pass');
        expect(run(ids(wallsWith(`<property cardinality="optional"><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet><baseName><simpleValue>ThermalTransmittance</simpleValue></baseName><value><xs:restriction base="xs:double"><xs:maxInclusive value="0.25"/></xs:restriction></value></property>`))).status).toBe('pass');
        expect(run(ids(wallsWith(`<property><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet><baseName><simpleValue>ThermalTransmittance</simpleValue></baseName><value><simpleValue>0.2400000001</simpleValue></value></property>`))).failed).toEqual([1]);
        expect(run(ids(wallsWith(`<attribute><name><simpleValue>Name</simpleValue></name><value><xs:restriction base="xs:string"><xs:pattern value="W-[0-9]{2}"/></xs:restriction></value></attribute>`))).status).toBe('pass');
        expect(run(ids(wallsWith(`<property><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet><baseName><simpleValue>IsExternal</simpleValue></baseName><value><simpleValue>TRUE</simpleValue></value></property>`))).failed).toEqual([1]);
    });

    it('checks materials and classifications by system and code', () => {
        expect(run(ids(wallsWith(`<material><value><xs:restriction><xs:enumeration value="Brick"/><xs:enumeration value="Concrete"/></xs:restriction></value></material>`))).status).toBe('pass');
        const c = run(ids(wallsWith(`<classification><system><simpleValue>Uniclass 2015</simpleValue></system><value><xs:restriction><xs:pattern value="Ss_25_.*"/></xs:restriction></value></classification>`)));
        expect(c.failed).toEqual([1]);
    });

    it('fails a specification that applies to too few or too many elements', () => {
        const none = `<specification name="Lifts"><applicability minOccurs="1" maxOccurs="unbounded"><entity><name><simpleValue>IFCTRANSPORTELEMENT</simpleValue></name></entity></applicability><requirements/></specification>`;
        expect(checkIds(parseIds(ids(none)), table)[0]).toMatchObject({ status: 'fail', applicable: [] });
        expect(run(ids(wallsWith('', 'minOccurs="0" maxOccurs="0"'))).status).toBe('fail');
    });

    it('never passes what it cannot check', () => {
        const partOf = run(ids(wallsWith(`<partOf relation="IFCRELCONTAINEDINSPATIALSTRUCTURE"><entity><name><simpleValue>IFCBUILDINGSTOREY</simpleValue></name></entity></partOf>`)));
        expect(partOf.status).toBe('unchecked');
        expect(partOf.unchecked[0]).toMatch(/part of/);
        const typed = `<specification name="Load-bearing walls"><applicability><entity><name><simpleValue>IFCWALL</simpleValue></name><predefinedType><simpleValue>SHEAR</simpleValue></predefinedType></entity></applicability><requirements/></specification>`;
        expect(checkIds(parseIds(ids(typed)), table)[0]).toMatchObject({ status: 'unchecked', applicable: [] });
        // A failure among the facets it can check still fails.
        const mixed = run(ids(wallsWith(`<partOf relation="IFCRELAGGREGATES"/><attribute><name><simpleValue>Name</simpleValue></name><value><simpleValue>W-01</simpleValue></value></attribute>`)));
        expect(mixed.status).toBe('fail');
    });

    it('compares values as IDS does', () => {
        expect(idsValueMatches({ kind: 'simple', value: 'IFCWALL' }, 'IfcWall', true)).toBe(true);
        expect(idsValueMatches({ kind: 'simple', value: 'IFCWALL' }, 'IfcWall')).toBe(false);
        expect(idsValueMatches({ kind: 'restriction', min: 2, minInclusive: false }, 2)).toBe(false);
        expect(idsValueMatches({ kind: 'restriction', minLength: 2, maxLength: 3 }, 'abcd')).toBe(false);
        expect(idsValueMatches(undefined, '')).toBe(false);
    });
});
