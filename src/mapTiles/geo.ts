// Where things on the Earth go in a scene, for the Map Tiles node (core/scene/nodes/mapTilesNode.ts).
//
// Map tiles are cut from the Web Mercator square: zoom 0 is one tile holding the world, and each zoom splits every tile
// in four, x to the east and y to the SOUTH. A scene is flat metres round one place. The step between the two is done
// the whole way, never by scaling Mercator by the place's latitude: that shortcut puts a point 10 km north of a place
// at latitude 36 degrees 38 m off, which is enough to stand a building in the next street. So a point goes from
// latitude, longitude and height to Earth-centred metres on the WGS 84 ellipsoid, and from there into the frame that
// touches the Earth at the place: east is +X, up is +Y, north is -Z. The Earth's curve comes with it (8 m of drop at
// 10 km, 196 m at 50 km).
//
// All in 64-bit numbers: only a tile's own vertices, relative to its centre, are stored in 32.

/** WGS 84: the ellipsoid's equatorial radius (metres) and its first eccentricity, squared. */
const EQUATORIAL_RADIUS = 6378137;
const FLATTENING = 1 / 298.257223563;
const E2 = FLATTENING * (2 - FLATTENING);
/** The width of the Web Mercator square, which is the equator's length (metres). */
const WORLD_WIDTH = 2 * Math.PI * EQUATORIAL_RADIUS;
/** The latitude the Web Mercator square ends at, north and south. */
export const MAX_MAP_LATITUDE = 85.0511287798066;
/** The deepest zoom a tile may have: past it a tile is a few metres wide. */
export const MAX_MAP_ZOOM = 22;

const RAD = Math.PI / 180;

/** A place on the map: degrees, and metres above sea level. */
export interface MapPosition {
    latitude: number;
    longitude: number;
    height: number;
}

/** Where longitude `longitude` lies in zoom `z`'s row of tiles: the tile's x is its whole part. */
export function tileXOf(longitude: number, z: number): number {
    return ((longitude + 180) / 360) * 2 ** z;
}

/** Where latitude `latitude` lies in zoom `z`'s column of tiles, counted from the north. */
export function tileYOf(latitude: number, z: number): number {
    const lat = Math.min(MAX_MAP_LATITUDE, Math.max(-MAX_MAP_LATITUDE, latitude)) * RAD;
    return ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * 2 ** z;
}

/** The longitude of `x` (whole or not) in zoom `z`. */
export function longitudeOf(x: number, z: number): number {
    return (x / 2 ** z) * 360 - 180;
}

/** The latitude of `y` (whole or not) in zoom `z`. */
export function latitudeOf(y: number, z: number): number {
    return Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / RAD;
}

/** How wide a zoom `z` tile is on the ground at `latitude`, in metres. */
export function tileMetres(latitude: number, z: number): number {
    return (WORLD_WIDTH * Math.cos(latitude * RAD)) / 2 ** z;
}

/** `x` brought into zoom `z`'s row: the tiles go round the Earth. */
export function wrapTileX(x: number, z: number): number {
    const n = 2 ** z;
    return ((x % n) + n) % n;
}

/**
 * The flat metres round one place: the frame a Map Tiles node draws in. Its origin is the place at `height`; east is
 * +X, up is +Y and north is -Z.
 */
export class MapFrame {
    private readonly _sinLat: number;
    private readonly _cosLat: number;
    private readonly _sinLon: number;
    private readonly _cosLon: number;
    /** The origin in Earth-centred metres. */
    private readonly _x: number;
    private readonly _y: number;
    private readonly _z: number;

    constructor(public readonly latitude: number, public readonly longitude: number, public readonly height: number) {
        this._sinLat = Math.sin(latitude * RAD); this._cosLat = Math.cos(latitude * RAD);
        this._sinLon = Math.sin(longitude * RAD); this._cosLon = Math.cos(longitude * RAD);
        const n = EQUATORIAL_RADIUS / Math.sqrt(1 - E2 * this._sinLat * this._sinLat);
        this._x = (n + height) * this._cosLat * this._cosLon;
        this._y = (n + height) * this._cosLat * this._sinLon;
        this._z = (n * (1 - E2) + height) * this._sinLat;
    }

    /** Where the place at `latitude`, `longitude` (degrees) and `height` (metres) is in this frame, into `out`. */
    public toLocal(latitude: number, longitude: number, height: number, out: number[] | Float64Array): void {
        const lat = latitude * RAD, lon = longitude * RAD;
        this.toLocalFast(Math.sin(lat), Math.cos(lat), Math.sin(lon), Math.cos(lon), height, out);
    }

    /** {@link toLocal} from sines and cosines already worked out: a tile's rows and columns share theirs. */
    public toLocalFast(sinLat: number, cosLat: number, sinLon: number, cosLon: number, height: number, out: number[] | Float64Array): void {
        const n = EQUATORIAL_RADIUS / Math.sqrt(1 - E2 * sinLat * sinLat);
        const dx = (n + height) * cosLat * cosLon - this._x;
        const dy = (n + height) * cosLat * sinLon - this._y;
        const dz = (n * (1 - E2) + height) * sinLat - this._z;
        const flat = this._cosLon * dx + this._sinLon * dy;
        out[0] = this._cosLon * dy - this._sinLon * dx;
        out[1] = this._cosLat * flat + this._sinLat * dz;
        out[2] = this._sinLat * flat - this._cosLat * dz;
    }

    /** The place on the map at `x`, `y`, `z` of this frame. */
    public toMap(x: number, y: number, z: number): MapPosition {
        const north = -z;
        const flat = this._cosLat * y - this._sinLat * north;
        const ex = this._x - this._sinLon * x + this._cosLon * flat;
        const ey = this._y + this._cosLon * x + this._sinLon * flat;
        const ez = this._z + this._cosLat * north + this._sinLat * y;
        const p = Math.hypot(ex, ey);
        // The latitude by iteration: each step takes the last one's height out. Five reach a millimetre anywhere.
        let lat = Math.atan2(ez, p * (1 - E2));
        let height = 0;
        for (let i = 0; i < 5; i++) {
            const s = Math.sin(lat);
            const n = EQUATORIAL_RADIUS / Math.sqrt(1 - E2 * s * s);
            // Along the axis near a pole, along the equator's plane elsewhere: whichever does not divide by nearly nothing.
            height = Math.abs(s) > 0.9 ? ez / s - n * (1 - E2) : p / Math.cos(lat) - n;
            lat = Math.atan2(ez, p * (1 - (E2 * n) / (n + height)));
        }
        return { latitude: lat / RAD, longitude: Math.atan2(ey, ex) / RAD, height };
    }
}
