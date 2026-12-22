// The map sources a Map Tiles node draws: where a service keeps its tiles, how they are numbered and who made them.
//
// Two lists. The open ones every application has (OPEN_MAP_SOURCES): services whose terms let anyone use their tiles,
// with no key. And the project's own (Options ▸ Project ▸ Data, published as `config.data.maps`,
// core/data/mapSourceConfig.ts): a survey, a server of your own, a folder of tiles, or a provider you have an account
// with. A node names one by id, so several nodes share it and the credit it asks for has one home.

import { mapSourceConfig } from "../core/data/mapSourceConfig";
import { MAX_MAP_ZOOM, latitudeOf, longitudeOf, wrapTileX } from "./geo";

/** What a source's tiles are: pictures of the ground, or its height. */
export type MapSourceHolds = 'imagery' | 'terrain';
export const MAP_SOURCE_HOLDS: readonly MapSourceHolds[] = ['imagery', 'terrain'];
/** How a terrain tile's colours become metres (mapTiles/heights.ts). */
export type MapHeightEncoding = 'terrarium' | 'mapbox';
export const MAP_HEIGHT_ENCODINGS: readonly MapHeightEncoding[] = ['terrarium', 'mapbox'];
/** Whether a source counts its rows from the north (most do) or from the south (TMS). */
export type MapTileRows = 'xyz' | 'tms';
export const MAP_TILE_ROWS: readonly MapTileRows[] = ['xyz', 'tms'];

export interface MapSourceDef {
    id: string;
    name: string;
    /**
     * Where a tile is, with `{z}`, `{x}` and `{y}` where its numbers go, and `{date}` (YYYY-MM-DD) for a service that
     * keeps a picture of every day. Also a path beside the application, or a folder on this computer (`file:///…`) in a
     * desktop application.
     */
    url: string;
    holds: MapSourceHolds;
    /** A terrain source's encoding. */
    heights: MapHeightEncoding;
    /** A tile's side in pixels. */
    tileSize: 256 | 512;
    /** The zooms it has. */
    minZoom: number;
    maxZoom: number;
    rows: MapTileRows;
    /** What it covers (degrees): nothing is asked for outside. Null: the world. */
    bounds: [west: number, south: number, east: number, north: number] | null;
    /** Who the tiles are by, shown on screen while they are drawn, and the page it links to. */
    attribution: string;
    attributionUrl: string;
}

const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** `raw` as a map source, everything it leaves out at its default; null without an id. */
export function parseMapSourceDef(raw: unknown): MapSourceDef | null {
    const o = raw as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !o.id) return null;
    const minZoom = Math.round(num(o.minZoom, 0, 0, MAX_MAP_ZOOM));
    const b = o.bounds;
    const bounds = Array.isArray(b) && b.length === 4 && b.every(v => typeof v === 'number' && Number.isFinite(v))
        && b[0] < b[2] && b[1] < b[3] ? [b[0], b[1], b[2], b[3]] as [number, number, number, number] : null;
    return {
        id: o.id,
        name: text(o.name, 80) || 'Map',
        url: text(o.url, 1000),
        holds: o.holds === 'terrain' ? 'terrain' : 'imagery',
        heights: o.heights === 'mapbox' ? 'mapbox' : 'terrarium',
        tileSize: o.tileSize === 512 ? 512 : 256,
        minZoom,
        maxZoom: Math.max(minZoom, Math.round(num(o.maxZoom, 18, 0, MAX_MAP_ZOOM))),
        rows: o.rows === 'tms' ? 'tms' : 'xyz',
        bounds,
        attribution: text(o.attribution, 300),
        attributionUrl: text(o.attributionUrl, 500),
    };
}

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const GIBS_CREDIT = {
    attribution: 'We acknowledge the use of imagery provided by services from NASA\'s Global Imagery Browse Services (GIBS), part of NASA\'s Earth Science Data and Information System (ESDIS).',
    attributionUrl: 'https://www.earthdata.nasa.gov/gibs',
};
const open = (o: Partial<MapSourceDef> & Pick<MapSourceDef, 'id' | 'name' | 'url'>): MapSourceDef => Object.freeze(parseMapSourceDef(o)!);

/** The sources every application has: open data, no key. Their ids are saved in scenes, so one never changes. */
export const OPEN_MAP_SOURCES: readonly MapSourceDef[] = [
    open({
        id: 'open:sentinel2-2016', name: 'Sentinel-2 cloudless (world, 10 m)', maxZoom: 14,
        url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
        attribution: 'Sentinel-2 cloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016), CC BY 4.0',
        attributionUrl: 'https://cloudless.eox.at',
    }),
    open({
        id: 'open:usgs-imagery', name: 'USGS imagery (United States)', maxZoom: 16,
        url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
        attribution: 'USGS The National Map: Orthoimagery', attributionUrl: 'https://www.usgs.gov/programs/national-geospatial-program/national-map',
    }),
    open({
        id: 'open:gibs-hls-s30', name: 'NASA Sentinel-2 by date (30 m)', maxZoom: 12,
        url: `${GIBS}/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/{date}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png`, ...GIBS_CREDIT,
    }),
    open({
        id: 'open:gibs-modis-terra', name: 'NASA MODIS by date (250 m, daily)', maxZoom: 9,
        url: `${GIBS}/MODIS_Terra_CorrectedReflectance_TrueColor/default/{date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`, ...GIBS_CREDIT,
    }),
    open({
        id: 'open:mapterhorn', name: 'Mapterhorn terrain (world)', holds: 'terrain', tileSize: 512, maxZoom: 16,
        url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
        attribution: '© Mapterhorn', attributionUrl: 'https://mapterhorn.com/attribution',
    }),
    open({
        id: 'open:aws-terrain', name: 'AWS Terrain Tiles (world)', holds: 'terrain', maxZoom: 15,
        url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
        attribution: 'Terrain Tiles: Mapzen, and the sources it lists', attributionUrl: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    }),
];

/** Every map source the application has: the open ones, then the project's own. */
export function mapSources(): MapSourceDef[] {
    const own = mapSourceConfig().map(parseMapSourceDef).filter((s): s is MapSourceDef => !!s);
    return [...OPEN_MAP_SOURCES, ...own];
}

/** The map source with id (or, for one of the project's own, name) `id`; null when there is none. */
export function mapSource(id: string): MapSourceDef | null {
    if (!id) return null;
    const all = mapSources();
    return all.find(s => s.id === id) ?? all.find(s => s.name === id) ?? null;
}

/** Whether the source keeps a picture of every day. */
export const mapSourceDated = (source: Pick<MapSourceDef, 'url'>): boolean => source.url.includes('{date}');

const DAY = 86400000;

/**
 * `value` as the day a dated source is asked for (YYYY-MM-DD): a day as it is, the day of a timestamp (what a satellite
 * catalogue gives for a pass), and yesterday (UTC), the last day that is over, for nothing at all or no date.
 */
export function mapDate(value: string | number, now: number = Date.now()): string {
    const yesterday = () => new Date(now - DAY).toISOString().slice(0, 10);
    if (value === '' || value == null) return yesterday();
    if (typeof value === 'string') {
        const day = /^\s*(\d{4}-\d{2}-\d{2})/.exec(value);
        if (day) return day[1];
    }
    // Seconds or milliseconds since 1970, as a data source's times may be.
    const n = typeof value === 'number' ? value : /^\s*\d{9,13}\s*$/.test(value) ? Number(value) : NaN;
    const at = Number.isFinite(n) ? new Date(n < 1e11 ? n * 1000 : n) : new Date(value);
    return Number.isNaN(at.getTime()) ? yesterday() : at.toISOString().slice(0, 10);
}

/** Whether the source has tile `z`/`x`/`y`: one of its zooms, inside what it covers. */
export function mapSourceHasTile(source: MapSourceDef, z: number, x: number, y: number): boolean {
    if (z < source.minZoom || z > source.maxZoom || y < 0 || y >= 2 ** z) return false;
    const b = source.bounds;
    if (!b) return true;
    const wrapped = wrapTileX(x, z);
    return longitudeOf(wrapped + 1, z) > b[0] && longitudeOf(wrapped, z) < b[2] && latitudeOf(y, z) > b[1] && latitudeOf(y + 1, z) < b[3];
}

/** Tile `z`/`x`/`y`'s address, `date` as {@link mapDate} gives it. */
export function mapTileUrl(source: MapSourceDef, z: number, x: number, y: number, date: string): string {
    const n = 2 ** z;
    const column = wrapTileX(x, z);
    const row = source.rows === 'tms' ? n - 1 - y : y;
    return source.url.replace(/\{(z|x|y|-y|s|date)\}/g, (_, key: string) => {
        switch (key) {
            case 'z': return String(z);
            case 'x': return String(column);
            case 'y': return String(row);
            // Rows from the south, for an address that says so itself.
            case '-y': return String(n - 1 - y);
            // A service with several names for one server: each tile always the same one, so it is cached once.
            case 's': return 'abc'[(column + y) % 3];
            default: return date;
        }
    });
}
