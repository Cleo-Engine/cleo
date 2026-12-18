// An Element Model checked against an IDS file (buildingSMART's Information Delivery Specification 1.0): what a
// project requires of its model, as specifications of which elements they apply to and what those must have. What an
// Element Model keeps is checked; what it does not keep is reported as not checked, never as passed:
//
//   facet          checked                                         not checked
//   entity         its type (IFCWALL)                              its predefined type
//   attribute      Name, GlobalId                                  every other attribute
//   property       set, name and value, units as the file has them its data type
//   classification system and code                                 -
//   material       any of its materials                            -
//   partOf         -                                               all of it
//
// Values are a simple value or an XSD restriction: enumeration, pattern, bounds (min/max, inclusive or exclusive) and
// lengths. Text compares exactly; a number compares within IDS's tolerance (1e-6, relative). Pure: no engine.

import { parseXml, childNamed, childrenNamed, type XmlNode } from './xml';
import type { ElementTable } from '../elementData';

/** A value an IDS facet asks for. */
export type IdsValue =
    | { kind: 'simple'; value: string }
    | { kind: 'restriction'; enumeration?: string[]; pattern?: string[]; min?: number; minInclusive?: boolean; max?: number; maxInclusive?: boolean; length?: number; minLength?: number; maxLength?: number };

export type IdsCardinality = 'required' | 'optional' | 'prohibited';

export type IdsFacet =
    | { facet: 'entity'; name: IdsValue; predefinedType?: IdsValue }
    | { facet: 'attribute'; name: IdsValue; value?: IdsValue; cardinality: IdsCardinality }
    | { facet: 'property'; propertySet: IdsValue; baseName: IdsValue; value?: IdsValue; dataType?: string; cardinality: IdsCardinality }
    | { facet: 'classification'; system?: IdsValue; value?: IdsValue; cardinality: IdsCardinality }
    | { facet: 'material'; value?: IdsValue; cardinality: IdsCardinality }
    | { facet: 'partOf'; relation?: string; cardinality: IdsCardinality };

export interface IdsSpecification {
    name: string;
    description: string;
    /** How many elements it must apply to: at least `minOccurs`, at most `maxOccurs` (null for unbounded). */
    minOccurs: number;
    maxOccurs: number | null;
    applicability: IdsFacet[];
    requirements: IdsFacet[];
}

export interface IdsDocument {
    title: string;
    specifications: IdsSpecification[];
}

export interface IdsSpecificationResult {
    name: string;
    description: string;
    /** `pass` only when every facet was checked; `unchecked` when none failed but some could not be checked. */
    status: 'pass' | 'fail' | 'unchecked';
    /** The elements it applies to, and those that fail it. */
    applicable: number[];
    failed: number[];
    /** Why, for a few of the failing elements and for the specification itself. */
    reasons: string[];
    /** What it asks that an Element Model does not keep. */
    unchecked: string[];
}

const REASONS = 5;

// ---- reading -----------------------------------------------------------------------------------------------------

function readValue(node: XmlNode | undefined): IdsValue | undefined {
    if (!node) return undefined;
    const simple = childNamed(node, 'simpleValue');
    if (simple) return { kind: 'simple', value: simple.text };
    const r = childNamed(node, 'restriction');
    if (!r) return node.text ? { kind: 'simple', value: node.text } : undefined;
    const out: Extract<IdsValue, { kind: 'restriction' }> = { kind: 'restriction' };
    const values = (name: string) => childrenNamed(r, name).map(c => c.attrs.value ?? '');
    const number = (name: string) => { const v = values(name)[0]; return v === undefined ? undefined : Number(v); };
    if (values('enumeration').length) out.enumeration = values('enumeration');
    if (values('pattern').length) out.pattern = values('pattern');
    const minI = number('minInclusive'), minE = number('minExclusive'), maxI = number('maxInclusive'), maxE = number('maxExclusive');
    if (minI !== undefined) { out.min = minI; out.minInclusive = true; } else if (minE !== undefined) { out.min = minE; out.minInclusive = false; }
    if (maxI !== undefined) { out.max = maxI; out.maxInclusive = true; } else if (maxE !== undefined) { out.max = maxE; out.maxInclusive = false; }
    for (const k of ['length', 'minLength', 'maxLength'] as const) { const v = number(k); if (v !== undefined) out[k] = v; }
    return out;
}

const cardinalityOf = (node: XmlNode): IdsCardinality =>
    node.attrs.cardinality === 'optional' || node.attrs.cardinality === 'prohibited' ? node.attrs.cardinality
        // IDS 0.9 wrote it as minOccurs/maxOccurs on the facet.
        : node.attrs.maxOccurs === '0' ? 'prohibited' : node.attrs.minOccurs === '0' ? 'optional' : 'required';

function readFacet(node: XmlNode): IdsFacet | null {
    switch (node.name) {
        case 'entity':
            return { facet: 'entity', name: readValue(childNamed(node, 'name')) ?? { kind: 'simple', value: '' }, predefinedType: readValue(childNamed(node, 'predefinedType')) };
        case 'attribute':
            return { facet: 'attribute', name: readValue(childNamed(node, 'name')) ?? { kind: 'simple', value: '' }, value: readValue(childNamed(node, 'value')), cardinality: cardinalityOf(node) };
        case 'property':
            return {
                facet: 'property', propertySet: readValue(childNamed(node, 'propertySet')) ?? { kind: 'simple', value: '' },
                baseName: readValue(childNamed(node, 'baseName') ?? childNamed(node, 'name')) ?? { kind: 'simple', value: '' },
                value: readValue(childNamed(node, 'value')), dataType: node.attrs.dataType, cardinality: cardinalityOf(node),
            };
        case 'classification':
            return { facet: 'classification', system: readValue(childNamed(node, 'system')), value: readValue(childNamed(node, 'value')), cardinality: cardinalityOf(node) };
        case 'material':
            return { facet: 'material', value: readValue(childNamed(node, 'value')), cardinality: cardinalityOf(node) };
        case 'partOf':
            return { facet: 'partOf', relation: node.attrs.relation, cardinality: cardinalityOf(node) };
        default:
            return null;
    }
}

/** An IDS file's specifications; throws for what is not one. */
export function parseIds(text: string): IdsDocument {
    const root = parseXml(text);
    if (root.name !== 'ids') throw new Error('This is not an IDS file: its root element is not <ids>');
    const specs = childrenNamed(childNamed(root, 'specifications'), 'specification');
    return {
        title: childNamed(childNamed(root, 'info'), 'title')?.text ?? '',
        specifications: specs.map((s, i) => {
            const applicability = childNamed(s, 'applicability');
            // IDS 1.0 puts the occurrences on the applicability, 0.9 on the specification.
            const occurs = applicability?.attrs.minOccurs !== undefined ? applicability.attrs : s.attrs;
            const min = Number(occurs.minOccurs ?? 0);
            const max = occurs.maxOccurs === undefined || occurs.maxOccurs === 'unbounded' ? null : Number(occurs.maxOccurs);
            return {
                name: s.attrs.name || `Specification ${i + 1}`,
                description: s.attrs.description ?? '',
                minOccurs: Number.isFinite(min) ? min : 0,
                maxOccurs: max !== null && Number.isFinite(max) ? max : null,
                applicability: (applicability?.children ?? []).map(readFacet).filter((f): f is IdsFacet => f !== null),
                requirements: (childNamed(s, 'requirements')?.children ?? []).map(readFacet).filter((f): f is IdsFacet => f !== null),
            };
        }),
    };
}

// ---- checking ----------------------------------------------------------------------------------------------------

/** Whether `actual` is what `want` asks for; `caseless` compares text ignoring case (entity names). */
export function idsValueMatches(want: IdsValue | undefined, actual: string | number | boolean | undefined, caseless = false): boolean {
    if (want === undefined) return actual !== undefined && actual !== '';
    if (actual === undefined) return false;
    const text = typeof actual === 'boolean' ? (actual ? 'TRUE' : 'FALSE') : String(actual);
    const same = (a: string) => {
        if (caseless ? a.toUpperCase() === text.toUpperCase() : a === text) return true;
        if (typeof actual === 'number' && a.trim() !== '' && Number.isFinite(Number(a))) {
            const n = Number(a);
            return Math.abs(n - actual) <= 1e-6 * Math.max(1, Math.abs(n));
        }
        if (typeof actual === 'boolean') return a.toUpperCase() === text;
        return false;
    };
    if (want.kind === 'simple') return same(want.value);
    if (want.enumeration && !want.enumeration.some(same)) return false;
    if (want.pattern && !want.pattern.some(p => { try { return new RegExp(`^(?:${p})$`, 'u').test(text); } catch { return false; } })) return false;
    if (want.min !== undefined || want.max !== undefined) {
        const n = typeof actual === 'number' ? actual : Number(text);
        if (!Number.isFinite(n)) return false;
        if (want.min !== undefined && (want.minInclusive ? n < want.min : n <= want.min)) return false;
        if (want.max !== undefined && (want.maxInclusive ? n > want.max : n >= want.max)) return false;
    }
    if (want.length !== undefined && text.length !== want.length) return false;
    if (want.minLength !== undefined && text.length < want.minLength) return false;
    if (want.maxLength !== undefined && text.length > want.maxLength) return false;
    return true;
}

const describeValue = (v: IdsValue | undefined) =>
    !v ? 'any' : v.kind === 'simple' ? `'${v.value}'` : v.enumeration ? v.enumeration.map(x => `'${x}'`).join(' or ') : v.pattern ? `/${v.pattern.join('|')}/` : 'a restricted value';

/** What an element offers a facet: true (meets it), false (does not), or null (the facet cannot be checked). */
function meets(table: ElementTable, e: number, f: IdsFacet): boolean | null {
    switch (f.facet) {
        case 'entity':
            if (f.predefinedType) return null;
            return idsValueMatches(f.name, table.types[e], true);
        case 'attribute': {
            if (f.name.kind !== 'simple') return null;
            const name = f.name.value;
            const v = name === 'Name' ? table.names[e] : name === 'GlobalId' ? table.globalIds[e] : undefined;
            if (v === undefined) return null;
            return v !== '' && idsValueMatches(f.value, v);
        }
        case 'property': {
            const sets = table.properties[e];
            if (!sets) return false;
            for (const [set, values] of Object.entries(sets)) {
                if (!idsValueMatches(f.propertySet, set)) continue;
                for (const [prop, value] of Object.entries(values)) {
                    if (!idsValueMatches(f.baseName, prop)) continue;
                    if (f.value === undefined ? value !== '' : idsValueMatches(f.value, value)) return true;
                }
            }
            return false;
        }
        case 'classification': {
            const list = table.classifications?.[e] ?? [];
            return list.some(c => {
                const at = c.indexOf(':');
                const system = at >= 0 ? c.slice(0, at) : c, code = at >= 0 ? c.slice(at + 1) : '';
                return (!f.system || idsValueMatches(f.system, system)) && (!f.value || idsValueMatches(f.value, code));
            });
        }
        case 'material':
            return (table.materials?.[e] ?? []).some(m => f.value === undefined || idsValueMatches(f.value, m));
        case 'partOf':
            return null;
    }
}

/** Whether an element has what a facet is about at all (for an optional facet: only what is there must match). */
function has(table: ElementTable, e: number, f: IdsFacet): boolean {
    switch (f.facet) {
        case 'property': {
            for (const [set, values] of Object.entries(table.properties[e] ?? {})) {
                if (idsValueMatches(f.propertySet, set) && Object.keys(values).some(p => idsValueMatches(f.baseName, p))) return true;
            }
            return false;
        }
        case 'attribute': return f.name.kind === 'simple' && ((f.name.value === 'Name' && !!table.names[e]) || f.name.value === 'GlobalId');
        case 'classification': return !!table.classifications?.[e]?.length;
        case 'material': return !!table.materials?.[e]?.length;
        default: return true;
    }
}

function facetLabel(f: IdsFacet): string {
    switch (f.facet) {
        case 'entity': return `entity ${describeValue(f.name)}${f.predefinedType ? ` of predefined type ${describeValue(f.predefinedType)}` : ''}`;
        case 'attribute': return `attribute ${describeValue(f.name)}${f.value ? ` = ${describeValue(f.value)}` : ''}`;
        case 'property': return `property ${describeValue(f.propertySet)}.${describeValue(f.baseName)}${f.value ? ` = ${describeValue(f.value)}` : ''}`;
        case 'classification': return `classification ${describeValue(f.system)}${f.value ? ` ${describeValue(f.value)}` : ''}`;
        case 'material': return `material ${describeValue(f.value)}`;
        case 'partOf': return `part of ${f.relation ?? 'something'}`;
    }
}

/** Checks every specification of `ids` against an Element Model's element table. */
export function checkIds(ids: IdsDocument, table: ElementTable): IdsSpecificationResult[] {
    const count = table.globalIds.length;
    return ids.specifications.map(spec => {
        const unchecked = new Set<string>();
        const reasons: string[] = [];
        // Applicability: an element every facet holds for. One that cannot be checked makes the whole uncheckable.
        const applicable: number[] = [];
        let applicabilityChecked = true;
        for (let e = 0; e < count; e++) {
            let applies = true;
            for (const f of spec.applicability) {
                const m = meets(table, e, f);
                if (m === null) { applicabilityChecked = false; unchecked.add(facetLabel(f)); applies = false; break; }
                if (!m) { applies = false; break; }
            }
            if (applies) applicable.push(e);
        }
        if (!applicabilityChecked) {
            return { name: spec.name, description: spec.description, status: 'unchecked' as const, applicable: [], failed: [], reasons: ['Which elements it applies to cannot be told from what the model keeps.'], unchecked: [...unchecked] };
        }
        const failed: number[] = [];
        for (const e of applicable) {
            let ok = true;
            for (const f of spec.requirements) {
                const card = 'cardinality' in f ? f.cardinality : 'required';
                const m = meets(table, e, f);
                if (m === null) { unchecked.add(facetLabel(f)); continue; }
                const pass = card === 'required' ? m : card === 'prohibited' ? !has(table, e, f) || !m : !has(table, e, f) || m;
                if (!pass) {
                    ok = false;
                    if (reasons.length < REASONS) {
                        const who = table.names[e] || table.globalIds[e];
                        reasons.push(`${who}: ${card === 'prohibited' ? 'has' : 'lacks'} ${facetLabel(f)}`);
                    }
                }
            }
            if (!ok) failed.push(e);
        }
        let occursOk = true;
        if (applicable.length < spec.minOccurs) { occursOk = false; reasons.push(`It applies to ${applicable.length} elements; at least ${spec.minOccurs} are required.`); }
        if (spec.maxOccurs !== null && applicable.length > spec.maxOccurs) { occursOk = false; reasons.push(`It applies to ${applicable.length} elements; at most ${spec.maxOccurs} are allowed.`); }
        const status = failed.length || !occursOk ? 'fail' as const : unchecked.size ? 'unchecked' as const : 'pass' as const;
        return { name: spec.name, description: spec.description, status, applicable, failed, reasons, unchecked: [...unchecked] };
    });
}
