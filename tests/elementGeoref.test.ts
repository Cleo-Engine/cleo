import { describe, expect, it } from 'vitest';
import { elementAlignment, mapPointOf, parseElementGeoref, type ElementGeoref } from '../src/elements/georef';

// Where one Element Model stands in another's frame (src/elements/georef.ts).

const map = (over: Partial<ElementGeoref> = {}): ElementGeoref => ({ crs: 'EPSG:25832', eastings: 500000, northings: 5700000, height: 50, rotation: 0, scale: 1, ...over });

describe('element georeferences', () => {
    it('take a point of a model\'s frame (Y up) onto the map', () => {
        // Y up (x, y, z) is the file's (x, -z, y): 3 m east, 2 m north, 1 m up.
        expect(mapPointOf([3, 1, -2], map())).toEqual([500003, 5700002, 51]);
        const turned = mapPointOf([3, 1, -2], map({ rotation: Math.PI / 2 }));
        expect(turned[0]).toBeCloseTo(499998);
        expect(turned[1]).toBeCloseTo(5700003);
    });

    it('align by the difference of origins when either file is not on a map, or they name different maps', () => {
        expect(elementAlignment({ origin: [10, 0, 5] }, { origin: [13, 1, 1] })).toEqual({ offset: [3, 1, -4], yaw: 0, basis: 'project' });
        expect(elementAlignment({ origin: [0, 0, 0], georef: map() }, { origin: [1, 0, 0], georef: map({ crs: 'EPSG:3857' }) }).basis).toBe('project');
    });

    it('align by the map, turning the second by how much its file is turned against the first', () => {
        const a = elementAlignment({ origin: [0, 0, 0], georef: map() }, { origin: [0, 0, 0], georef: map({ eastings: 500010, rotation: 0.3 }) });
        expect(a.basis).toBe('map');
        expect(a.offset[0]).toBeCloseTo(10);
        expect(a.offset[2]).toBeCloseTo(0);
        expect(a.yaw).toBeCloseTo(0.3);
        // The first turned too: the map's 10 m east is along the first's own axes.
        const b = elementAlignment({ origin: [0, 0, 0], georef: map({ rotation: Math.PI / 2 }) }, { origin: [0, 0, 0], georef: map({ eastings: 500010, rotation: Math.PI / 2 }) });
        expect(b.offset[0]).toBeCloseTo(0);
        expect(b.offset[2]).toBeCloseTo(10);
        expect(b.yaw).toBeCloseTo(0);
    });

    it('reads a saved georeference, and nothing from what is not one', () => {
        expect(parseElementGeoref({ eastings: 1, northings: 2 })).toEqual({ crs: '', eastings: 1, northings: 2, height: 0, rotation: 0, scale: 1 });
        expect(parseElementGeoref({ eastings: '1' })).toBeNull();
        expect(parseElementGeoref(null)).toBeNull();
    });
});
