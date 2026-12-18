// Where an Element Model stands relative to another, so models read from separate files (a building's architecture,
// structure and services, each its own IFC file) line up when placed together. Every model is moved to the origin
// when it is read (its `origin`, in metres, Y up, says from where), so two models' origins differ by exactly how far
// apart they are in the coordinate system their files share.
//
// - Files that share a project coordinate system (exported from one project): the difference of their origins.
// - Files that each say where they stand on a map (IFC4's IfcMapConversion): each origin taken onto the map (eastings,
//   northings, height), and the difference brought back into the first model's frame, turned by however much the
//   two files' grid north differs. Used when both have one and name the same map (or either names none).
//
// Pure: no engine, no GL.

/** Where a model's file says it stands on a map: its IfcMapConversion and IfcProjectedCRS. */
export interface ElementGeoref {
    /** The map's name (`EPSG:25832`), '' when the file names none. */
    crs: string;
    /** The file's zero on the map, metres. */
    eastings: number;
    northings: number;
    height: number;
    /** From the file's X axis to the map's east, radians, counterclockwise seen from above. */
    rotation: number;
    /** The file's scale to the map (kept, not applied: values are in metres either side). */
    scale: number;
}

/** How one model stands in another's frame: where its zero is (Y up, metres) and how far it is turned about Y. */
export interface ElementAlignment {
    offset: [number, number, number];
    /** Radians about +Y (up). */
    yaw: number;
    /** What placed it: both files on one map, or their shared project coordinates. */
    basis: 'map' | 'project';
}

export interface AlignmentSource {
    origin: readonly [number, number, number] | readonly number[];
    georef?: ElementGeoref | null;
}

/**
 * Point `p` of a model's frame (Y up: x east-ish, y up, z towards the file's -Y) on the map, as eastings, northings,
 * height, with the file's zero at `georef`.
 */
export function mapPointOf(p: ArrayLike<number>, georef: ElementGeoref): [number, number, number] {
    // Y up back to the file's axes: (x, y, z) is the file's (x, -z, y).
    const fx = p[0], fy = -p[2], fz = p[1];
    const c = Math.cos(georef.rotation), s = Math.sin(georef.rotation);
    return [georef.eastings + c * fx - s * fy, georef.northings + s * fx + c * fy, georef.height + fz];
}

/** Whether two georeferences place their models on one map. */
function sameMap(a: ElementGeoref, b: ElementGeoref): boolean {
    return !a.crs || !b.crs || a.crs.toUpperCase() === b.crs.toUpperCase();
}

/**
 * Where model `other` stands in model `anchor`'s own frame: put it at `offset` there, turned by `yaw` about Y, and the
 * two line up as their files intend.
 */
export function elementAlignment(anchor: AlignmentSource, other: AlignmentSource): ElementAlignment {
    const ga = anchor.georef, gb = other.georef;
    if (ga && gb && sameMap(ga, gb)) {
        const a = mapPointOf(anchor.origin, ga), b = mapPointOf(other.origin, gb);
        const de = b[0] - a[0], dn = b[1] - a[1], dh = b[2] - a[2];
        // The map's difference in the anchor's file axes, then Y up.
        const c = Math.cos(ga.rotation), s = Math.sin(ga.rotation);
        const fx = c * de + s * dn, fy = -s * de + c * dn;
        return { offset: [fx, dh, -fy], yaw: gb.rotation - ga.rotation, basis: 'map' };
    }
    return {
        offset: [other.origin[0] - anchor.origin[0], other.origin[1] - anchor.origin[1], other.origin[2] - anchor.origin[2]],
        yaw: 0,
        basis: 'project',
    };
}

/** `raw` as a georeference, or null when it is not one. */
export function parseElementGeoref(raw: unknown): ElementGeoref | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    if (typeof r.eastings !== 'number' || typeof r.northings !== 'number') return null;
    return {
        crs: typeof r.crs === 'string' ? r.crs : '',
        eastings: n(r.eastings), northings: n(r.northings), height: n(r.height),
        rotation: n(r.rotation), scale: n(r.scale, 1) || 1,
    };
}
