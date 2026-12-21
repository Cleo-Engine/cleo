// An element table's property sets (elementData.ts) as an Element Model saves them: each distinct set once, and each
// element's sets by number. An IFC file gives most elements the same few sets (its type's, a standard's), so a copy per
// element repeats each set many times over: the Dental Clinic example's 2,586 elements use 24,395 sets, 2,438 of them
// distinct, 5.1 MB written out per element and 0.3 MB written once.
//
//   propertySets: {
//     sets: [["Pset_WallCommon", { "FireRating": "EI60", "IsExternal": true }], ...]   each distinct set, once
//     of:   [[0, 3], [0], null, [], ...]                                              each element's sets, by number
//   }
//
// `of[e]` is null for an element whose sets are not known (a bound element file's, before they are read) and empty
// for one that has none. Read back, elements share one object per distinct set, as the IFC reader made them: a set is
// read, never written (an element's live values are kept apart, ElementModelNode.setElementProperty).
//
// Pure: no engine, no GL.

import type { ElementProperties, ElementPropertyValue } from './elementData';

/** One distinct property set: its name and its values. */
export type PackedPropertySet = [string, Record<string, ElementPropertyValue>];

/** The property sets of an element table, each distinct set once (see the header). */
export interface PackedElementProperties {
    sets: PackedPropertySet[];
    /** Each element's sets, numbers into {@link sets}; null for an element whose sets are not known. */
    of: (number[] | null)[];
}

/** The lists of property sets read back here: equal sets already shared, so reading the table again keeps them as they are. */
const sharedLists = new WeakSet<readonly unknown[]>();

/** Whether `properties` is a list {@link unpackElementProperties} or {@link shareElementProperties} made. */
export function isSharedElementProperties(properties: readonly unknown[]): boolean {
    return sharedLists.has(properties);
}

/** Whether `v` is property sets as {@link packElementProperties} writes them. */
export function isPackedElementProperties(v: unknown): v is PackedElementProperties {
    return !!v && typeof v === 'object' && Array.isArray((v as PackedElementProperties).sets) && Array.isArray((v as PackedElementProperties).of);
}

/** Each element's sets written once each: equal sets (the same object, or the same name and values) share a number. */
export function packElementProperties(properties: readonly (ElementProperties | null | undefined)[]): PackedElementProperties {
    const sets: PackedPropertySet[] = [];
    // A set the reader shared is one object under one name: known without writing it out.
    const byObject = new Map<object, Map<string, number>>();
    const byContent = new Map<string, number>();
    const numberOf = (name: string, values: Record<string, ElementPropertyValue>): number => {
        let names = byObject.get(values);
        const known = names?.get(name);
        if (known !== undefined) return known;
        const key = JSON.stringify([name, values]);
        let n = byContent.get(key);
        if (n === undefined) {
            n = sets.length;
            sets.push([name, values]);
            byContent.set(key, n);
        }
        if (!names) byObject.set(values, names = new Map());
        names.set(name, n);
        return n;
    };
    const of = properties.map(p => {
        if (!p || typeof p !== 'object') return null;
        const list: number[] = [];
        for (const [name, values] of Object.entries(p)) if (values && typeof values === 'object') list.push(numberOf(name, values));
        return list;
    });
    return { sets, of };
}

/**
 * The property sets of `count` elements from what {@link packElementProperties} wrote. Each element has an object of
 * its own, whose sets are shared with every element that has the same set.
 */
export function unpackElementProperties(packed: PackedElementProperties, count: number): (ElementProperties | null)[] {
    const sets = packed.sets.map(s => (Array.isArray(s) && typeof s[0] === 'string' && s[1] && typeof s[1] === 'object' ? s : null));
    const out = Array.from({ length: count }, (_, e) => {
        const list = packed.of[e];
        if (!Array.isArray(list)) return null;
        const props: ElementProperties = {};
        for (const i of list) {
            const set = typeof i === 'number' ? sets[i] : null;
            if (set) props[set[0]] = set[1];
        }
        return props;
    });
    sharedLists.add(out);
    return out;
}

/**
 * `properties` with equal sets shared (a table read as one copy per element: an older save's, an element file's). A
 * list this module made is shared already, and comes back as it is: a table is read again each time it is shown.
 */
export function shareElementProperties(properties: readonly (ElementProperties | null | undefined)[]): (ElementProperties | null)[] {
    if (sharedLists.has(properties)) return properties as (ElementProperties | null)[];
    return unpackElementProperties(packElementProperties(properties), properties.length);
}
