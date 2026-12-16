import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import './helpers/features';
import { mat4 } from 'gl-matrix';
import { Scene } from '../src/core/scene/scene';
import { SplatNode } from '../src/core/scene/nodes/splatNode';
import { PointCloudNode } from '../src/core/scene/nodes/pointCloudNode';
import { setPayloadResolver, resetPayloadSources, memoryPayloadSource, payloadSource, type PayloadSource } from '../src/core/assets/payloadSources';
import { encodeContainer } from '../src/core/assets/payloadContainer';
import { openUrl, parseContentRange, PROBE_BYTES } from '../src/core/assets/httpRanges';
import { parseUrlKey, registerUrlPayloadKind, setRawPayloadBuilder, urlContentKey, urlLoadState } from '../src/core/assets/remotePayloads';
import { memoryPayloadSource as memorySource } from '../src/core/assets/payloadSources';
import { streamKeyOf } from '../src/core/scene/nodes/contentSource';
import { partLayout, IDENTITY_BASIS, SPLATS_VERSION, SPLATS_MAGIC, type SplatsHeader } from '../src/splats/container';
import { SPLATS_PAYLOAD } from '../src/splats/stream';
import { POINT_CLOUD_PAYLOAD } from '../src/pointClouds/streamer';
import { buildOctree, writePoint, POINT_STRIDE, POINT_CLOUD_VERSION, type PointCloudHeader } from '../src/pointClouds/container';
import { SplatPasses } from '../src/graphics/render/splats';
import { PointCloudPasses } from '../src/graphics/render/pointClouds';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Events } from '../src/core/events/hub';

// Content read while the application runs: files at an address, read whole or by range, and nodes that wait until
// their content is complete before they first show (Show while streaming off), or draw it as it comes (on).

/** An object whose every property is a function giving another such object: a device nothing is drawn with. */
function anything(overrides: Record<string, unknown> = {}): any {
    return new Proxy(function () {} as any, {
        get: (_t, key) => (key in overrides ? overrides[key as string] : key === 'then' || typeof key === 'symbol' ? undefined : anything()),
        apply: () => anything(),
        construct: () => anything(),
    });
}

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); };

/** A fake server holding `files`: answers Range requests (unless `ranges` is off) with 206, others with 200. */
function serve(files: Record<string, Uint8Array>, options: { ranges?: boolean; etag?: string } = {}) {
    const requests: { url: string; range: string | null }[] = [];
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
        const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
        requests.push({ url, range });
        const file = files[url];
        if (!file) return new Response('not here', { status: 404 });
        const m = range && options.ranges !== false ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
        const headers: Record<string, string> = options.etag ? { etag: options.etag } : {};
        if (m) {
            const start = Number(m[1]), end = Math.min(Number(m[2]), file.byteLength - 1);
            return new Response(file.slice(start, end + 1), {
                status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${file.byteLength}`, 'content-length': String(end - start + 1) },
            });
        }
        return new Response(file.slice(), { status: 200, headers: { ...headers, 'content-length': String(file.byteLength) } });
    });
    vi.stubGlobal('fetch', fetch);
    return { fetch, requests };
}

async function concat(pieces: Uint8Array[]): Promise<Uint8Array> {
    return new Uint8Array(await new Blob(pieces as BlobPart[]).arrayBuffer());
}

const SPLATS: SplatsHeader = {
    version: SPLATS_VERSION, count: 3, shDegree: 0, bounds: { min: [-1, -1, -1], max: [1, 1, 1] }, origin: [0, 0, 0],
    partCounts: [3], shRanges: [], shBasis: IDENTITY_BASIS,
    nodes: { parent: [-1], cell: [0], bounds: [-1, -1, -1, 1, 1, 2] },
} as unknown as SplatsHeader;

const CLOUD: PointCloudHeader = {
    version: POINT_CLOUD_VERSION, count: 1, root: { min: [0, 0, 0], size: 8 }, bounds: { min: [0, 0, 0], max: [8, 8, 8] },
    origin: [0, 0, 0], attributes: { color: true, intensity: false, classification: false }, intensityRange: [0, 1], classes: {},
    spacing: 0.5, nodes: { mask: [0], count: [1] },
} as unknown as PointCloudHeader;

function splatPart(): Uint8Array {
    const bytes = new Uint8Array(partLayout(3, 0).total);
    new Float32Array(bytes.buffer, 0, 12).set([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 2, 1]);
    return bytes;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('reading a file at an address', () => {
    it('reads by range when the server answers ranges, each read checked', async () => {
        const file = new Uint8Array(PROBE_BYTES * 3).map((_, i) => i & 255);
        const { requests } = serve({ 'https://data.test/a.bin': file }, { etag: '"v1"' });
        const opened = await openUrl('https://data.test/a.bin');
        expect(opened.ranged).toBe(true);
        expect(opened.size).toBe(file.byteLength);
        expect(opened.prefix.byteLength).toBe(PROBE_BYTES);
        const part = await opened.read(PROBE_BYTES * 2 + 5, 10);
        expect([...part]).toEqual([...file.subarray(PROBE_BYTES * 2 + 5, PROBE_BYTES * 2 + 15)]);
        expect(requests.at(-1)!.range).toBe(`bytes=${PROBE_BYTES * 2 + 5}-${PROBE_BYTES * 2 + 14}`);
    });

    it('reads the whole file, with its progress, when the server ignores ranges', async () => {
        const file = new Uint8Array(PROBE_BYTES * 2 + 7).map((_, i) => (i * 7) & 255);
        serve({ 'https://data.test/b.bin': file }, { ranges: false });
        const progress: number[] = [];
        const opened = await openUrl('https://data.test/b.bin', { onProgress: done => progress.push(done) });
        expect(opened.ranged).toBe(false);
        expect(opened.size).toBe(file.byteLength);
        expect(progress.at(-1)).toBe(file.byteLength);
        expect([...await opened.read(10, 4)]).toEqual([...file.subarray(10, 14)]);
    });

    it('says the server may not allow this origin when the request cannot be made', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        await expect(openUrl('https://elsewhere.test/c.bin')).rejects.toThrow(/CORS/);
    });

    it('reads Content-Range', () => {
        expect(parseContentRange('bytes 0-99/1000')).toEqual({ start: 0, end: 99, size: 1000 });
        expect(parseContentRange('bytes 0-99/*')).toBeNull();
        expect(parseContentRange(null)).toBeNull();
    });
});

describe('payloads at an address', () => {
    beforeEach(() => {
        resetPayloadSources();
        registerUrlPayloadKind(SPLATS_PAYLOAD, SPLATS_MAGIC);
    });

    it('names an address with its sign-in, and reads it back', () => {
        const key = urlContentKey(' https://data.test/room.cgspl ', 'cookies');
        expect(key).toBe('url:cookies:https://data.test/room.cgspl');
        expect(parseUrlKey(key)).toEqual({ auth: 'cookies', url: 'https://data.test/room.cgspl', options: {} });
        expect(urlContentKey('  ')).toBe('');
        expect(parseUrlKey('room')).toBeNull();
    });

    it('streams a Cleo-built file from its address: the header, then each part by range', async () => {
        const part = splatPart();
        const file = await concat(encodeContainer(SPLATS_MAGIC, SPLATS, [part]));
        const { requests } = serve({ 'https://data.test/room.cgspl': file });
        const key = urlContentKey('https://data.test/room.cgspl');
        const source = await payloadSource(SPLATS_PAYLOAD, key) as PayloadSource;
        expect((source.header as SplatsHeader).count).toBe(3);
        expect([...await source.read(0)]).toEqual([...part]);
        expect(requests.every(r => r.range !== null)).toBe(true);
        expect(urlLoadState(SPLATS_PAYLOAD, key)?.phase).toBe('ready');
    });

    it('names how a capture file is built in its id, only when not the defaults', () => {
        const key = urlContentKey('https://data.test/site.las', 'none', { up: 'z', centre: false });
        expect(key).toBe('url:none;up=z;centre=0:https://data.test/site.las');
        expect(parseUrlKey(key)).toEqual({ auth: 'none', url: 'https://data.test/site.las', options: { up: 'z', centre: false } });
        expect(urlContentKey('https://data.test/site.las', 'none', { up: 'auto', centre: true })).toBe('url:none:https://data.test/site.las');
    });

    it('hands a capture file to the raw builder, shows its previews meanwhile, then the build', async () => {
        const ply = new TextEncoder().encode('ply\nformat binary_little_endian 1.0\nelement vertex 3\nend_header\n');
        serve({ 'https://data.test/room.ply': ply });
        let finish!: () => void;
        const done = new Promise<void>(r => { finish = r; });
        const seen: unknown[] = [];
        setRawPayloadBuilder(SPLATS_PAYLOAD, async (job, report) => {
            seen.push({ url: job.url, options: job.options, ranged: job.opened.ranged });
            report.progress('downloading', 10, 100);
            report.preview(memorySource({ ...SPLATS, count: 1 }, [splatPart()]));
            await done;
            return memorySource(SPLATS, [splatPart()]);
        });
        try {
            const key = urlContentKey('https://data.test/room.ply', 'none', { up: '-y' });
            const pending = payloadSource(SPLATS_PAYLOAD, key);
            await flush();
            const load = urlLoadState(SPLATS_PAYLOAD, key)!;
            expect(load.phase).toBe('downloading');
            expect(load.preview).toMatch(/^url:~\d+:/);
            const fields = { contentSource: 'url' as const, contentUrl: '', contentAuth: 'none' as const, showWhileStreaming: true, contentUp: '-y' as const, contentCentre: true };
            expect(streamKeyOf(fields, SPLATS_PAYLOAD, key)).toBe(load.preview);
            expect(streamKeyOf({ ...fields, showWhileStreaming: false }, SPLATS_PAYLOAD, key)).toBe(key);
            const preview = await payloadSource(SPLATS_PAYLOAD, load.preview!) as PayloadSource;
            expect((preview.header as SplatsHeader).count).toBe(1);
            finish();
            const built = await pending as PayloadSource;
            expect((built.header as SplatsHeader).count).toBe(3);
            expect(urlLoadState(SPLATS_PAYLOAD, key)).toMatchObject({ phase: 'ready', preview: null });
            expect(seen).toEqual([{ url: 'https://data.test/room.ply', options: { up: '-y' }, ranged: false }]);
        } finally { setRawPayloadBuilder(SPLATS_PAYLOAD, null); }
    });

    it('refuses a file that is not a Cleo file when no raw builder is set, and says why', async () => {
        serve({ 'https://data.test/room.ply': new TextEncoder().encode('ply\nformat binary_little_endian 1.0\n') });
        const key = urlContentKey('https://data.test/room.ply');
        await expect(payloadSource(SPLATS_PAYLOAD, key)).rejects.toThrow(/not a Cleo splats file/);
        expect(urlLoadState(SPLATS_PAYLOAD, key)).toMatchObject({ phase: 'failed' });
    });
});

describe('a node that waits for its content', () => {
    const host: any = { renderWidth: 800, renderHeight: 600, thumbnailMode: false, deferPipelines: false };
    const view: any = {
        capturing: false, frameIndex: 0, preExposure: 1,
        camera: { position: [0, 0, 5], viewMatrix: mat4.create(), projectionMatrix: mat4.perspective(mat4.create(), 1, 1, 0.1, 100), type: 'perspective' },
    };
    const sys: any = { visibility: { frustumCulling: false } };
    let releasePart: () => void = () => {};

    beforeEach(() => {
        setDevice(anything({ capabilities: { maxTextureSize: 8192, conventions: { writeTextureConvertsFloatToHalf: false } } }));
        resetPayloadSources();
        // The part is held back until the test lets it go: the header is there, the splats are not yet.
        const part = splatPart();
        let gate!: Promise<void>;
        gate = new Promise(r => { releasePart = r; });
        setPayloadResolver(SPLATS_PAYLOAD, async () => ({ header: SPLATS, read: async () => { await gate; return part; } }));
        const point = new Uint8Array(POINT_STRIDE);
        const root = buildOctree(CLOUD)[0];
        writePoint(point, 0, root.min, root.size, 1, 1, 1, 0, 9, 9, 9, 0);
        setPayloadResolver(POINT_CLOUD_PAYLOAD, async () => ({ header: CLOUD, read: async () => { await gate; return point; } }));
    });

    function splatScene(showWhileStreaming: boolean) {
        const scene = new Scene();
        const node = new SplatNode('Room');
        node.splatsId = 'room';
        node.showWhileStreaming = showWhileStreaming;
        scene.root.addChild(node);
        node.updateTransforms();
        return { scene, node };
    }

    it('is not drawn until every splat its view needs is read, then fires ContentLoaded', async () => {
        const loaded: unknown[] = [];
        const off = Events.on('content:ContentLoaded', info => { loaded.push(info); });
        try {
            const p = new SplatPasses(host, view, anything(), anything(), anything(), sys);
            const { scene, node } = splatScene(false);
            for (let i = 0; i < 4; i++) { p.prepare(scene); await flush(); }
            expect(node.stream.header, 'the header is read').not.toBeNull();
            expect(node.contentShown).toBe(false);
            expect(p.visibleNodes(scene)).toEqual([]);
            expect(loaded).toHaveLength(0);

            releasePart();
            for (let i = 0; i < 4; i++) { p.prepare(scene); await flush(); }
            expect(node.contentShown).toBe(true);
            expect(p.visibleNodes(scene)).toEqual([node]);
            await flush();
            Events.flush?.();
            expect(loaded.length).toBeGreaterThanOrEqual(1);
            expect(loaded[0]).toMatchObject({ event: 'ContentLoaded', node, from: 'room', progress: 1 });
        } finally { off(); }
    });

    it('shows while streaming when asked, as soon as its stream has a header', async () => {
        const p = new SplatPasses(host, view, anything(), anything(), anything(), sys);
        const { scene, node } = splatScene(true);
        for (let i = 0; i < 4; i++) { p.prepare(scene); await flush(); }
        expect(node.contentShown).toBe(true);
        expect(node.contentReveal.revealed).toBe(false);
        releasePart();
    });

    it('starts waiting again when its content changes', async () => {
        const p = new SplatPasses(host, view, anything(), anything(), anything(), sys);
        const { scene, node } = splatScene(false);
        releasePart();
        for (let i = 0; i < 6; i++) { p.prepare(scene); await flush(); }
        expect(node.contentShown).toBe(true);
        node.contentSource = 'url';
        node.contentUrl = 'https://data.test/other.cgspl';
        serve({});
        p.prepare(scene);
        expect(node.contentShown).toBe(false);
    });

    it('a point cloud waits for its view\'s nodes to be read and uploaded', async () => {
        const p = new PointCloudPasses(host, view, anything(), anything(), anything(), anything(), anything(), sys);
        const scene = new Scene();
        const node = new PointCloudNode('Site');
        node.pointCloudId = 'site';
        scene.root.addChild(node);
        node.updateTransforms();
        const run = async (n: number) => { for (let i = 0; i < n; i++) { view.frameIndex++; p.prepare(scene); await flush(); } };
        await run(4);
        expect(node.stream.header).not.toBeNull();
        expect(p.hasPoints).toBe(false);
        releasePart();
        await run(4);
        expect(node.contentShown).toBe(true);
        expect(p.hasPoints).toBe(true);
    });
});

describe('saving where content comes from', () => {
    it('writes the source fields only when they differ from an asset node\'s, and reads them back', () => {
        const node = new SplatNode('Room');
        node.splatsId = 'room';
        const plain = (node as any)._serializePayload();
        expect(plain).not.toHaveProperty('contentSource');
        expect(plain).not.toHaveProperty('showWhileStreaming');

        node.contentSource = 'url';
        node.contentUrl = 'https://data.test/room.cgspl';
        node.contentAuth = 'cookies';
        node.showWhileStreaming = true;
        const json = (node as any)._serializePayload();
        const copy = new SplatNode('Copy');
        SplatNode.readSettings(copy, json);
        expect(copy.contentSource).toBe('url');
        expect(copy.contentUrl).toBe('https://data.test/room.cgspl');
        expect(copy.contentAuth).toBe('cookies');
        expect(copy.showWhileStreaming).toBe(true);
        expect(copy.contentKey).toBe('url:cookies:https://data.test/room.cgspl');

        const cloud = new PointCloudNode('Site');
        PointCloudNode.readSettings(cloud, { contentSource: 'url', contentUrl: 'https://data.test/site.cgpts', contentAuth: 'nobody' });
        expect(cloud.contentKey).toBe('url:none:https://data.test/site.cgpts');
    });
});
