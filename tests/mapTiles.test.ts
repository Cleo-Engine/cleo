import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { MapTilesNode, type MapTilesView } from '../src/core/scene/nodes/mapTilesNode';
import { setMapSourceConfig } from '../src/core/data/mapSourceConfig';
import { MapFrame, latitudeOf, longitudeOf, tileMetres, tileXOf, tileYOf } from '../src/mapTiles/geo';
import {
    OPEN_MAP_SOURCES, mapDate, mapSource, mapSourceHasTile, mapSources, mapTileUrl, parseMapSourceDef, type MapSourceDef,
} from '../src/mapTiles/sources';
import { decodeHeights, sampleHeight, type HeightTile } from '../src/mapTiles/heights';
import { buildTileMesh, raycastTile, tileIndices, TILE_VERTEX_STRIDE, TILE_VERTICES } from '../src/mapTiles/mesh';
import { rootTiles, rootZoom, selectTiles, tileKey, type TileRef } from '../src/mapTiles/select';
import { fetchTile, tileAddress, TileLayer, TileLoader, TileReadError, type TileReader } from '../src/mapTiles/loader';

// The Map Tiles node's engine half: where places go in a scene, the sources and their addresses, heights, surfaces, which
// tiles a view draws, how they are read, and what the node keeps. What a tile's file holds is stood in for: node has no
// picture decoder.

vi.mock('../src/mapTiles/decode', () => ({
    decodePicture: async (file: Blob) => ({ content: { width: 256, height: 256, name: await file.text(), close() {} }, bytes: 349526 }),
    freePicture: () => {},
    // Flat ground at the height the file says.
    decodeTerrain: () => async (file: Blob) => {
        const h = Number(await file.text());
        return { content: { size: 2, data: new Float32Array(4).fill(h), min: h, max: h }, bytes: 16 };
    },
}));

const CANYON = { latitude: 36.1069, longitude: -112.1129 };
const source = (o: Partial<MapSourceDef> = {}): MapSourceDef => parseMapSourceDef({ id: 's', name: 'S', url: 'https://t/{z}/{x}/{y}.png', ...o })!;
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); };

afterEach(() => { setMapSourceConfig([]); vi.unstubAllGlobals(); });

describe('places', () => {
    it('numbers tiles as every map service does', () => {
        // The worked example of the OpenStreetMap wiki's "Slippy map tilenames".
        expect(Math.floor(tileXOf(139.7006793, 18))).toBe(232798);
        expect(Math.floor(tileYOf(35.6590699, 18))).toBe(103246);
        expect(longitudeOf(tileXOf(12.5, 9), 9)).toBeCloseTo(12.5, 9);
        expect(latitudeOf(tileYOf(-47.25, 9), 9)).toBeCloseTo(-47.25, 9);
        expect(tileMetres(0, 0)).toBeCloseTo(40075016.686, 2);
    });

    it('puts east at +X, up at +Y and north at -Z, in metres', () => {
        const frame = new MapFrame(CANYON.latitude, CANYON.longitude, 2100);
        const p = [0, 0, 0];
        frame.toLocal(CANYON.latitude, CANYON.longitude, 2100, p);
        expect(Math.hypot(...p)).toBeLessThan(1e-6);
        frame.toLocal(CANYON.latitude, CANYON.longitude, 2150, p);
        expect(p[1]).toBeCloseTo(50, 6);
        frame.toLocal(CANYON.latitude + 0.01, CANYON.longitude, 2100, p);
        // A hundredth of a degree of latitude at 36 degrees north is 1109.6 m, and 2100 m up a little more.
        expect(p[2]).toBeGreaterThan(-1112); expect(p[2]).toBeLessThan(-1108);
        frame.toLocal(CANYON.latitude, CANYON.longitude + 0.01, 2100, p);
        expect(p[0]).toBeGreaterThan(900); expect(p[0]).toBeLessThan(902);
    });

    it('drops with the Earth’s curve and comes back to the same place, 50 km out', () => {
        for (const [latitude, longitude] of [[CANYON.latitude, CANYON.longitude], [0, 179.9], [-84, 20], [64.1, -21.9]]) {
            const frame = new MapFrame(latitude, longitude, 100);
            for (const [x, z] of [[50_000, 0], [0, 50_000], [-35_000, -35_000]]) {
                const at = frame.toMap(x, 0, z);
                // Level with the origin, the ground has fallen away beneath.
                expect(at.height - 100).toBeGreaterThan(185); expect(at.height - 100).toBeLessThan(200);
                const p = [0, 0, 0];
                frame.toLocal(at.latitude, at.longitude, at.height, p);
                expect(Math.hypot(p[0] - x, p[1], p[2] - z)).toBeLessThan(1e-3);
            }
        }
    });
});

describe('map sources', () => {
    it('has open sources, each credited, and none that needs an account', () => {
        expect(OPEN_MAP_SOURCES.length).toBeGreaterThan(3);
        for (const s of OPEN_MAP_SOURCES) {
            expect(s.id).toMatch(/^open:/);
            expect(s.url).toMatch(/^https:/);
            expect(s.attribution).not.toBe('');
            expect(s.attributionUrl).toMatch(/^https:/);
            expect(s.url).not.toMatch(/[?&](key|token|access_token)=|mapbox\.|google\.|arcgisonline\./i);
        }
        expect(OPEN_MAP_SOURCES.some(s => s.holds === 'terrain')).toBe(true);
    });

    it('adds the project’s own, by id or name', () => {
        setMapSourceConfig([{ id: 'a', name: 'Survey', url: 'tiles/{z}/{x}/{y}.png' }, { name: 'no id' }, null]);
        expect(mapSources()).toHaveLength(OPEN_MAP_SOURCES.length + 1);
        expect(mapSource('a')!.name).toBe('Survey');
        expect(mapSource('Survey')!.id).toBe('a');
        expect(mapSource('gone')).toBeNull();
        expect(mapSource('')).toBeNull();
    });

    it('fills in an address', () => {
        expect(mapTileUrl(source(), 3, 9, 2, '')).toBe('https://t/3/1/2.png');
        expect(mapTileUrl(source({ rows: 'tms' }), 3, 1, 2, '')).toBe('https://t/3/1/5.png');
        expect(mapTileUrl(source({ url: '{z}/{x}/{-y}?t={date}&other={k}' }), 3, 1, 2, '2024-05-01')).toBe('3/1/5?t=2024-05-01&other={k}');
        expect(mapTileUrl(source({ url: 'https://{s}.t/{z}' }), 3, 1, 1, '')).toBe('https://c.t/3');
    });

    it('asks for nothing outside its zooms and bounds', () => {
        const s = source({ minZoom: 2, maxZoom: 10, bounds: [-113, 35, -111, 37] });
        expect(mapSourceHasTile(s, 1, 0, 0)).toBe(false);
        expect(mapSourceHasTile(s, 11, 0, 0)).toBe(false);
        expect(mapSourceHasTile(s, 10, Math.floor(tileXOf(-112, 10)), Math.floor(tileYOf(36, 10)))).toBe(true);
        expect(mapSourceHasTile(s, 10, Math.floor(tileXOf(-100, 10)), Math.floor(tileYOf(36, 10)))).toBe(false);
        expect(mapSourceHasTile(s, 10, 5, -1)).toBe(false);
    });

    it('reads a day out of whatever a binding writes', () => {
        const now = Date.UTC(2026, 11, 22, 3);
        expect(mapDate('', now)).toBe('2026-12-21');
        expect(mapDate('2026-06-30', now)).toBe('2026-06-30');
        expect(mapDate('2026-06-30T17:48:01.025Z', now)).toBe('2026-06-30');
        expect(mapDate(Date.UTC(2026, 5, 30) / 1000, now)).toBe('2026-06-30');
        expect(mapDate(String(Date.UTC(2026, 5, 30)), now)).toBe('2026-06-30');
        expect(mapDate('soon', now)).toBe('2026-12-21');
    });
});

describe('heights', () => {
    it('decodes both encodings, and no data as sea level', () => {
        const terrarium = decodeHeights(new Uint8Array([136, 52, 128, 255, 0, 0, 0, 255, 128, 0, 0, 0, 127, 255, 0, 255]), 2, 'terrarium');
        expect([...terrarium.data]).toEqual([2100.5, 0, 0, -1]);
        expect([terrarium.min, terrarium.max]).toEqual([-1, 2100.5]);
        const mapbox = decodeHeights(new Uint8Array([1, 134, 160, 255, 0, 0, 0, 255, 1, 134, 170, 255, 1, 134, 160, 255]), 2, 'mapbox');
        expect(mapbox.data[0]).toBeCloseTo(0, 3);
        expect(mapbox.data[1]).toBe(0);
        expect(mapbox.data[2]).toBeCloseTo(1, 3);
    });

    it('reads between pixels, and holds the last one past the edge', () => {
        const tile: HeightTile = { size: 2, data: new Float32Array([0, 10, 20, 30]), min: 0, max: 30 };
        expect(sampleHeight(tile, 0.5, 0.5)).toBe(15);
        expect(sampleHeight(tile, 0.25, 0.25)).toBe(0);
        expect(sampleHeight(tile, -3, 0.75)).toBe(20);
        expect(sampleHeight(tile, 0.5, 9)).toBe(25);
    });
});

describe('a tile’s surface', () => {
    const z = 14, x = Math.floor(tileXOf(CANYON.longitude, 14)), y = Math.floor(tileYOf(CANYON.latitude, 14));
    const frame = new MapFrame(CANYON.latitude, CANYON.longitude, 0);
    const width = tileMetres(CANYON.latitude, z);

    it('lies where the tile is, and shares its edge with its neighbour', () => {
        const at = (column: number) => buildTileMesh(frame, z, column, y, null, 0, 1, width);
        const a = at(x), b = at(x + 1);
        expect(a.vertices.byteLength).toBe(TILE_VERTICES * TILE_VERTEX_STRIDE);
        const point = (m: typeof a, i: number) => { const f = new Float32Array(m.vertices); return [0, 1, 2].map(k => f[i * 6 + k] + m.centre[k]); };
        for (const row of [0, 16, 32]) {
            const left = point(a, row * 33 + 32), right = point(b, row * 33);
            for (let k = 0; k < 3; k++) expect(left[k]).toBeCloseTo(right[k], 2);
        }
        expect(a.max[0] - a.min[0]).toBeGreaterThan(width * 0.98);
        expect(a.max[0] - a.min[0]).toBeLessThan(width * 1.02);
        expect(Math.max(...tileIndices())).toBe(TILE_VERTICES - 1);
    });

    it('stands at its heights, stretched from the base', () => {
        const tile: HeightTile = { size: 2, data: new Float32Array(4).fill(300), min: 300, max: 300 };
        const mesh = buildTileMesh(new MapFrame(CANYON.latitude, CANYON.longitude, 100), z, x, y, { tile, u: 0, v: 0, span: 1 }, 100, 2, width);
        expect(mesh.max[1]).toBeCloseTo(400, 0);
        // The skirts hang below but are not the ground.
        expect(mesh.min[1]).toBeGreaterThan(399);
    });

    it('is met by a ray from above, not by one that passes it', () => {
        const mesh = buildTileMesh(frame, z, x, y, null, 0, 1, width);
        expect(raycastTile(mesh, [mesh.centre[0], 500, mesh.centre[2]], [0, -1, 0], 1e5)).toBeCloseTo(500, 0);
        expect(raycastTile(mesh, [mesh.centre[0], 500, mesh.centre[2]], [0, -1, 0], 100)).toBeNull();
        expect(raycastTile(mesh, [mesh.centre[0] + 9000, 500, mesh.centre[2]], [0, -1, 0], 1e5)).toBeNull();
    });
});

describe('which tiles a view draws', () => {
    const box = (frame: MapFrame) => (z: number, x: number, y: number) => {
        const a = [0, 0, 0], b = [0, 0, 0];
        frame.toLocal(latitudeOf(y, z), longitudeOf(x, z), 0, a);
        frame.toLocal(latitudeOf(y + 1, z), longitudeOf(x + 1, z), 0, b);
        return { min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])], max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])] };
    };
    const choose = (radius: number, eye: number[], more: Partial<Parameters<typeof selectTiles>[1]> = {}) => {
        const frame = new MapFrame(CANYON.latitude, CANYON.longitude, 0);
        return selectTiles({ eye, projScale: 1000, orthographic: false, inView: () => true }, {
            ...CANYON, radius, rootZoom: rootZoom(CANYON.latitude, radius, 0), imageryZoom: 14, shapeZoom: 0, texels: 256,
            texelPixels: 1.5, squarePixels: 24, maxTiles: 1024, box: box(frame), ready: () => true, ...more,
        });
    };
    const covers = (t: TileRef, x: number, y: number) => Math.floor(x * 2 ** t.z) === t.x && Math.floor(y * 2 ** t.z) === t.y;

    it('starts from at most four tiles, whatever the size', () => {
        for (const radius of [50, 500, 10_000, 50_000]) {
            const roots = rootTiles(CANYON.latitude, CANYON.longitude, radius, rootZoom(CANYON.latitude, radius, 0));
            expect(roots.length).toBeGreaterThan(0);
            expect(roots.length).toBeLessThanOrEqual(4);
        }
        // Across the date line too, no tile twice.
        const across = rootTiles(0, 180, 50_000, 8);
        expect(new Set(across.map(t => tileKey(t.z, t.x, t.y))).size).toBe(across.length);
        expect(new Set(across.map(t => t.x))).toEqual(new Set([255, 0]));
    });

    it('covers the map once: no hole, nothing drawn twice, finer near the eye', () => {
        const { draw } = choose(50_000, [0, 300, 0]);
        const cx = tileXOf(CANYON.longitude, 0), cy = tileYOf(CANYON.latitude, 0);
        const reach = 45_000 / tileMetres(CANYON.latitude, 0);
        for (let i = 0; i < 400; i++) {
            const a = i * 2.399963, r = reach * Math.sqrt(i / 400);
            expect(draw.filter(t => covers(t, cx + Math.cos(a) * r, cy + Math.sin(a) * r))).toHaveLength(1);
        }
        expect(Math.max(...draw.map(t => t.z))).toBe(14);
        expect(Math.min(...draw.map(t => t.z))).toBeLessThan(12);
        expect(draw.length).toBeLessThan(400);
    });

    it('keeps the tile until its parts can be drawn, and to the limit', () => {
        const waiting = choose(50_000, [0, 300, 0], { ready: () => false });
        expect(new Set(waiting.draw.map(t => t.z)).size).toBe(1);
        const few = choose(50_000, [0, 300, 0], { maxTiles: 40 });
        expect(few.capped).toBe(true);
        expect(few.draw.length).toBeLessThanOrEqual(40);
    });
});

describe('reading tiles', () => {
    const wants = (layer: TileLayer<string>, x = 0) => [{ layer, z: 1, x, y: 0, priority: 0 }];
    const layerOf = () => new TileLayer<string>(source(), '', async file => ({ content: await file.text(), bytes: 100 }), () => {});

    it('takes a 404, a page and an empty answer for no tile, and a busy server for later', async () => {
        const answer = (status: number, body: string | null, type = 'image/png', headers = {}) =>
            vi.stubGlobal('fetch', async () => new Response(body, { status, headers: { 'Content-Type': type, ...headers } }));
        const read = () => fetchTile('u', new AbortController().signal);
        answer(404, 'x'); expect(await read()).toBeNull();
        answer(204, null); expect(await read()).toBeNull();
        answer(200, 'not here', 'text/html'); expect(await read()).toBeNull();
        answer(200, 'png'); expect((await read())!.size).toBe(3);
        answer(503, 'x', 'text/plain', { 'Retry-After': '7' });
        await expect(read()).rejects.toMatchObject({ after: 7 });
    });

    it('asks the desktop application for a folder on this computer, and says so on a web page', async () => {
        for (const url of ['https://t/1/2/3.png', 'tiles/1/2/3.png', '/tiles/1/2/3.png']) expect(tileAddress(url)).toBe(url);
        vi.stubGlobal('location', { protocol: 'app:', href: 'app://app/index.html' });
        expect(tileAddress('D:\\my maps\\1\\2\\3.png')).toBe('app://app/cleo-disk/D:/my%20maps/1/2/3.png');
        expect(tileAddress('file:///D:/my maps/1/2/3.png')).toBe('app://app/cleo-disk/D:/my%20maps/1/2/3.png');
        expect(tileAddress('file:///home/me/tiles/1/2/3.png')).toBe('app://app/cleo-disk/home/me/tiles/1/2/3.png');
        vi.stubGlobal('location', { protocol: 'https:', href: 'https://a/index.html' });
        expect(() => tileAddress('file:///D:/tiles/1/2/3.png')).toThrow('desktop application');
        await expect(fetchTile('D:\\tiles\\1\\2\\3.png', new AbortController().signal)).rejects.toThrow('desktop application');
    });

    it('draws the tile above for a missing one, and does not ask again', async () => {
        const asked: string[] = [];
        const reader: TileReader = async url => { asked.push(url); return url.includes('/1/') ? null : new Blob([url]); };
        const loader = new TileLoader(reader), layer = layerOf();
        const both = [...wants(layer), { layer, z: 0, x: 0, y: 0, priority: 1 }];
        expect(loader.update(both, 1)).toBe(2);
        await settle();
        expect(loader.update(both, 2)).toBe(0);
        expect(asked).toHaveLength(2);
        const found = layer.find(1, 1, 0)!;
        expect([found.tile.z, found.u, found.v, found.span]).toEqual([0, 0.5, 0, 0.5]);
        expect(layer.settled(1, 0, 0)).toBe(true);
    });

    it('tries a failed one again, less and less often, then once in a while', async () => {
        let now = 0, tries = 0, up = false;
        const loader = new TileLoader(async () => { tries++; if (!up) throw new TileReadError('down'); return new Blob(['ok']); }, () => now);
        const layer = layerOf();
        for (let frame = 0; frame < 200; frame++) { loader.update(wants(layer), frame); await Promise.resolve(); await Promise.resolve(); now += 1000; }
        expect(tries).toBe(6);
        expect(layer.problem).toBe('down');
        expect(layer.tile(1, 0, 0).state).toBe('missing');
        up = true;
        now += 5 * 60_000;
        loader.update(wants(layer), 201);
        await settle();
        expect(layer.tile(1, 0, 0).state).toBe('ready');
    });

    it('gives up a read the view moved away from, and reads at most twelve at once', async () => {
        const signals: AbortSignal[] = [];
        const loader = new TileLoader((_, signal) => { signals.push(signal); return new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))); });
        const layer = new TileLayer<string>(source(), '', async () => ({ content: '', bytes: 0 }), () => {});
        loader.update(Array.from({ length: 30 }, (_, x) => ({ layer, z: 5, x, y: 0, priority: x })), 0);
        expect(signals).toHaveLength(12);
        loader.update([], 10);
        expect(signals.some(s => s.aborted)).toBe(false);
        loader.update([], 40);
        expect(signals.every(s => s.aborted)).toBe(true);
        await settle();
        expect(loader.loading).toBe(0);
        // Not counted as a failure: it is asked for again when it is wanted again.
        expect(layer.tile(5, 0, 0)).toMatchObject({ state: 'waiting', tries: 0 });
    });

    it('lets go of the ones longest out of use, never of what the frame uses', async () => {
        const freed: string[] = [];
        const layer = new TileLayer<string>(source(), '', async file => ({ content: await file.text(), bytes: 100 }), c => freed.push(c));
        const loader = new TileLoader(async url => new Blob([url]));
        for (let x = 0; x < 4; x++) { loader.update([{ layer, z: 3, x, y: 0, priority: 0 }], x + 1); await settle(); }
        loader.evict([layer], 250, 4);
        expect(freed).toEqual(['https://t/3/0/0.png', 'https://t/3/1/0.png']);
        loader.evict([layer], 0, 4);
        expect([...layer.tiles.values()].map(t => t.x)).toEqual([3]);
    });
});

describe('the Map Tiles node', () => {
    const view = (over: Partial<MapTilesView> = {}): MapTilesView => ({ eye: [0, 400, 0], projScale: 900, orthographic: false, inView: () => true, ...over });
    let asked: string[];
    let node: MapTilesNode;
    let frame: number;

    /** Frames as the renderer runs them: upload what came, choose, draw; until nothing is to come. */
    const run = async (frames = 80, upload = true) => {
        for (let i = 0; i < frames; i++) {
            if (upload) for (const t of node.content.takeArrivals(12)) { t.texture = { free() {} }; t.picture = null; }
            node.chooseTiles(view(), ++frame);
            await settle();
            if (i > 3 && node.pendingTiles === 0 && upload && node.content.takeArrivals(0).length === 0) break;
        }
        for (const t of node.content.takeArrivals(1000)) { t.texture = { free() {} }; t.picture = null; }
        node.chooseTiles(view(), ++frame);
    };

    beforeEach(() => {
        asked = [];
        frame = 0;
        vi.stubGlobal('fetch', async (url: string) => {
            asked.push(url);
            return new Response(url.includes('dem') ? '2100' : url, { status: 200, headers: { 'Content-Type': 'image/png' } });
        });
        setMapSourceConfig([
            { id: 'pics', name: 'Pics', url: 'https://pics/{z}/{x}/{y}.png', maxZoom: 14, attribution: 'P', attributionUrl: 'https://p' },
            { id: 'daily', name: 'Daily', url: 'https://daily/{date}/{z}/{x}/{y}.png', maxZoom: 12, attribution: 'D' },
            { id: 'dem', name: 'Dem', url: 'https://dem/{z}/{x}/{y}.png', holds: 'terrain', maxZoom: 12, attribution: 'P' },
        ]);
        node = new MapTilesNode('Map');
        node.imagery = 'pics'; node.terrain = 'dem'; node.radius = 3000;
    });

    it('waits for its ground, then lays the origin on it', async () => {
        expect(node.chooseTiles(view(), ++frame)).toHaveLength(0);
        expect(node.toScene(CANYON.latitude, CANYON.longitude)).toBeNull();
        await run();
        expect(node.drawnTiles).toBeGreaterThan(0);
        expect(node.pendingTiles).toBe(0);
        expect(node.problem).toBeNull();
        expect(node.heightAt(CANYON.latitude, CANYON.longitude)).toBe(2100);
        const at = node.toScene(node.latitude, node.longitude)!;
        expect(Math.hypot(at[0], at[1], at[2])).toBeLessThan(1e-3);
        const back = node.toMap([500, 0, -500])!;
        expect(back.latitude).toBeGreaterThan(node.latitude);
        expect(back.longitude).toBeGreaterThan(node.longitude);
        expect(node.credits).toEqual([{ text: 'P', url: 'https://p' }]);
        // The ground is under a ray, out to the map's edge.
        expect(node.raycastNode([100, 1000, 0], [0, -1, 0], 1e5)!.t).toBeCloseTo(1000, 0);
        expect(node.raycastNode([3200, 1000, 0], [0, -1, 0], 1e5)).toBeNull();
    });

    it('lies on the ground whatever its sources have: none at all, or a few zooms', async () => {
        setMapSourceConfig([{ id: 'wide', name: 'Wide', url: 'https://wide/{z}/{x}/{y}.png', maxZoom: 2 }]);
        node.terrain = '';
        for (const imagery of ['', 'wide']) {
            node.imagery = imagery;
            for (const radius of [3000, 50000]) {
                node.radius = radius;
                await run();
                expect(node.drawnTiles).toBeGreaterThan(0);
                expect(Math.abs(node.raycastNode([100, 1000, 0], [0, -1, 0], 1e5)!.t - 1000)).toBeLessThan(1);
            }
        }
        expect(asked.length).toBeGreaterThan(0);
        expect(asked.every(url => url.startsWith('https://wide/2/'))).toBe(true);
    });

    it('draws only pictures the renderer has uploaded', async () => {
        await run(20, false).catch(() => {});
        node.releaseStreams();
        for (let i = 0; i < 20; i++) { node.chooseTiles(view(), ++frame); await settle(); }
        expect(node.pendingTiles).toBe(0);
        expect(node.drawnTiles).toBe(0);
        await run();
        expect(node.content.drawn.every(d => d.base?.tile.content?.texture)).toBe(true);
    });

    it('keeps the old day on screen until the new one is here', async () => {
        node.imagery = 'daily'; node.date = '2026-06-01';
        await run();
        expect(asked.some(u => u.includes('/2026-06-01/'))).toBe(true);
        node.date = '2026-06-06T17:59:09Z';
        node.chooseTiles(view(), ++frame);
        expect(node.content.drawn[0].base!.tile.content!.texture).not.toBeNull();
        expect(node.drawnTiles).toBeGreaterThan(0);
        await run();
        expect(asked.some(u => u.includes('/2026-06-06/'))).toBe(true);
        expect(node.drawnTiles).toBeGreaterThan(0);
        expect(node.pendingTiles).toBe(0);
        const requests = asked.length;
        node.date = '2026-06-06';
        await run(5);
        expect(asked.length).toBe(requests);
    });

    it('says what is wrong with a source', async () => {
        node.imagery = 'gone';
        expect(node.problem).toBe("No map source 'gone' in the project");
        node.imagery = 'pics';
        vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('dem') ? '0' : 'x', { status: url.includes('dem') ? 200 : 404 }));
        await run();
        expect(node.problem).toBe('Pics: no tile here');
        // Still a map: its relief, without pictures.
        expect(node.drawnTiles).toBeGreaterThan(0);
    });

    it('saves and reads back what it holds, and mends what a file got wrong', async () => {
        const scene = new Scene();
        scene.addNode(node);
        node.latitude = 10.5; node.overlay = 'daily'; node.colours = 'scene'; node.showCredits = false; node.date = '2026-06-01';
        const json = JSON.parse(JSON.stringify(await node.serialize()));
        const again = new Scene();
        MapTilesNode.parse(again.root, json);
        const read = [...again.mapTilesNodes][0];
        expect(read).toBeInstanceOf(MapTilesNode);
        for (const key of ['latitude', 'longitude', 'radius', 'imagery', 'overlay', 'date', 'terrain', 'colours', 'showCredits', 'maxZoom'] as const) expect(read[key]).toBe(node[key]);
        MapTilesNode.readSettings(read, { latitude: 500, radius: 1e9, colours: 'loud', memoryBudget: 'lots', maxZoom: 3.4 });
        expect([read.latitude, read.radius, read.colours, read.memoryBudget, read.maxZoom]).toEqual([85.0511287798066, 50_000, 'scene', 256, 3]);
    });

    it('takes whatever a binding writes', async () => {
        node.latitude = NaN; node.longitude = 540; node.radius = 1e9; node.exaggeration = -3;
        await run(6);
        expect(node.content.frame).toMatchObject({ latitude: 0, longitude: -180 });
        expect(node.drawnRadius).toBe(50_000);
    });
});
