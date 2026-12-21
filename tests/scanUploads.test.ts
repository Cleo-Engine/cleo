import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/features';
import { mat4 } from 'gl-matrix';
import { Scene } from '../src/core/scene/scene';
import { SplatNode } from '../src/core/scene/nodes/splatNode';
import { PointCloudNode } from '../src/core/scene/nodes/pointCloudNode';
import { setPayloadResolver, resetPayloadSources, memoryPayloadSource } from '../src/core/assets/payloadSources';
import { partLayout, IDENTITY_BASIS, SPLATS_VERSION, type SplatsHeader } from '../src/splats/container';
import { SPLATS_PAYLOAD } from '../src/splats/stream';
import { POINT_CLOUD_PAYLOAD } from '../src/pointClouds/streamer';
import { buildOctree, writePoint, POINT_STRIDE, POINT_CLOUD_VERSION, type PointCloudHeader } from '../src/pointClouds/container';
import { SplatPasses } from '../src/graphics/render/splats';
import { PointCloudPasses } from '../src/graphics/render/pointClouds';
import { setDevice } from '../src/graphics/rhi/deviceHandle';

// What the scan passes hold on the GPU while more than one scene is drawn: the editor plays a copy of its scene, and
// thumbnails and previews draw scenes of their own. A splat part is read once and handed over once, so textures let
// go of while another scene was on screen have to be read into again -- or the capture never comes back.

/** An object whose every property is a function giving another such object: a device nothing is drawn with. */
function anything(overrides: Record<string, unknown> = {}): any {
    return new Proxy(function () {} as any, {
        get: (_t, key) => (key in overrides ? overrides[key as string] : key === 'then' || typeof key === 'symbol' ? undefined : anything()),
        apply: () => anything(),
        construct: () => anything(),
    });
}

let buffersMade = 0;
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); };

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

const host: any = { renderWidth: 800, renderHeight: 600, thumbnailMode: false, deferPipelines: false };
const view: any = {
    capturing: false, frameIndex: 0, preExposure: 1,
    camera: { position: [0, 0, 5], viewMatrix: mat4.create(), projectionMatrix: mat4.perspective(mat4.create(), 1, 1, 0.1, 100), type: 'perspective' },
};
const sys: any = { visibility: { frustumCulling: false, layerHidden: () => false } };

beforeEach(() => {
    buffersMade = 0;
    host.thumbnailMode = false;
    view.capturing = false;
    setDevice(anything({
        capabilities: { maxTextureSize: 8192, conventions: { writeTextureConvertsFloatToHalf: false } },
        createBuffer: () => { buffersMade++; return anything(); },
    }));
    resetPayloadSources();
    const bytes = new Uint8Array(partLayout(3, 0).total);
    new Float32Array(bytes.buffer, 0, 12).set([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 2, 1]);
    setPayloadResolver(SPLATS_PAYLOAD, async () => memoryPayloadSource(SPLATS, [bytes]));
    const point = new Uint8Array(POINT_STRIDE);
    const root = buildOctree(CLOUD)[0];
    writePoint(point, 0, root.min, root.size, 1, 1, 1, 0, 9, 9, 9, 0);
    setPayloadResolver(POINT_CLOUD_PAYLOAD, async () => memoryPayloadSource(CLOUD, [point]));
});

describe('a capture while another scene is drawn', () => {
    const passes = () => new SplatPasses(host, view, anything(), anything(), anything(), sys);
    const edited = () => {
        const scene = new Scene();
        const node = new SplatNode('Room');
        node.splatsId = 'room';
        scene.root.addChild(node);
        node.updateTransforms();
        return { scene, node };
    };
    async function frames(p: SplatPasses, scene: Scene, n: number) {
        for (let i = 0; i < n; i++) { p.prepare(scene); if (i < 6) await flush(); }
    }

    it('forgets a discarded scene while another waits on the same payload', async () => {
        let reads = 0, resume!: () => void;
        setPayloadResolver(SPLATS_PAYLOAD, async () => {
            reads++;
            await new Promise<void>(resolve => { resume = resolve; });
            return memoryPayloadSource(SPLATS, []);
        });
        const a = edited(), b = edited();
        a.node.stream.setAsset('room');
        b.node.stream.setAsset('room');
        a.scene.dispose();
        resume();
        await flush();
        expect(reads).toBe(1);
        expect(a.node.stream.header).toBeNull();
        expect(b.node.stream.header).toBe(SPLATS);
        b.scene.dispose();
    });

    it('keeps its textures through a short look at another scene, and reads them again after a long one', async () => {
        const p = passes();
        const { scene, node } = edited();
        await frames(p, scene, 6);
        expect(p.visibleNodes(scene)).toEqual([node]);
        const before = buffersMade;

        await frames(p, new Scene(), 10);
        p.prepare(scene);
        expect(p.visibleNodes(scene), 'still there at once').toEqual([node]);
        expect(buffersMade).toBe(before);

        await frames(p, new Scene(), 200);
        await frames(p, scene, 6);
        expect(p.visibleNodes(scene), 'read again').toEqual([node]);
        expect(node.loadedSplats).toBe(3);
        expect(buffersMade).toBe(before + 1);
    });

    it('is not let go of by thumbnails and probes', async () => {
        const p = passes();
        const { scene, node } = edited();
        await frames(p, scene, 6);
        const before = buffersMade;
        host.thumbnailMode = true;
        await frames(p, new Scene(), 300);
        host.thumbnailMode = false;
        view.capturing = true;
        await frames(p, new Scene(), 300);
        view.capturing = false;
        p.prepare(scene);
        expect(p.visibleNodes(scene)).toEqual([node]);
        expect(buffersMade).toBe(before);
    });

    it('reads it again when every texture was released', async () => {
        const p = passes();
        const { scene, node } = edited();
        await frames(p, scene, 6);
        p.releaseAll();
        expect(p.visibleNodes(scene)).toEqual([]);
        await frames(p, scene, 6);
        expect(p.visibleNodes(scene)).toEqual([node]);
    });
});

describe('a point cloud while another scene is drawn', () => {
    it('keeps its buffers for a while, and uploads them again when they went', async () => {
        const p = new PointCloudPasses(host, view, anything(), anything(), anything(), anything(), anything(), sys);
        const scene = new Scene();
        const node = new PointCloudNode('Site');
        node.pointCloudId = 'site';
        scene.root.addChild(node);
        node.updateTransforms();
        const run = async (s: Scene, n: number) => { for (let i = 0; i < n; i++) { view.frameIndex++; p.prepare(s); if (i < 6) await flush(); } };
        await run(scene, 6);
        expect(p.hasPoints).toBe(true);
        const before = buffersMade;
        await run(new Scene(), 10);
        expect(p.hasPoints).toBe(false);
        await run(scene, 1);
        expect(p.hasPoints).toBe(true);
        expect(buffersMade).toBe(before);
        await run(new Scene(), 200);
        await run(scene, 1);
        expect(p.hasPoints).toBe(true);
        expect(buffersMade).toBe(before + 1);
    });
});
