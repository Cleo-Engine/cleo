import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// howler, faked: a Howl that "decodes" on the next tick (or fails to, for a file named bad), as the real one does once
// it has read its blob URL.
vi.mock('howler', () => {
    class Howl {
        opts: any; handlers: Record<string, Function[]> = {}; loaded = false;
        constructor(opts: any) {
            this.opts = opts;
            setTimeout(() => {
                const ok = opts.format?.[0] !== 'flac';
                if (ok) { this.loaded = true; this.opts.onload?.(); }
                for (const f of this.handlers[ok ? 'load' : 'loaderror'] ?? []) f(0, 'cannot decode');
            }, 0);
        }
        on(ev: string, f: Function) { (this.handlers[ev] ??= []).push(f); }
        once(ev: string, f: Function) { this.on(ev, f); }
        off() {}
        unload() {}
        state() { return this.loaded ? 'loaded' : 'loading'; }
        duration() { return this.loaded ? 1 : 0; }
        play() { return 1; }
        stop() {}
        playing() { return false; }
        volume() {}
        rate() {}
        loop() {}
        seek() { return 0; }
        pos() {}
        pannerAttr() {}
        stereo() {}
    }
    return { Howl, Howler: { ctx: undefined } };
});

import './helpers/features';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { PointCloudNode } from '../src/core/scene/nodes/pointCloudNode';
import { SplatNode } from '../src/core/scene/nodes/splatNode';
import { VolumeScanNode } from '../src/core/scene/nodes/volumeScanNode';
import { SoundNode } from '../src/core/scene/nodes/soundNode';
import { SpriteNode } from '../src/core/scene/nodes/spriteNode';
import { BoundAssetCancelled, isBoundAssetTarget, type BoundAssetTarget } from '../src/core/scene/boundAsset';
import { urlContentKey } from '../src/core/assets/remotePayloads';
import { memoryPayloadSource, resetPayloadSources, setPayloadResolver } from '../src/core/assets/payloadSources';
import { encodeVolume, type VolumeGrid } from '../src/volumeScans/encode';
import { VOLUME_PAYLOAD } from '../src/volumeScans/stream';
import { POINT_CLOUD_PAYLOAD } from '../src/pointClouds/streamer';
import { dataHub } from '../src/data/hub';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { authoring } from '../src/core/eventBus';
import { AudioManager } from '../src/audio/audioManager';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { Texture } from '../src/graphics/texture';
import { Sprite } from '../src/graphics/sprite';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Logger } from '../src/core/logger';
import { anything } from './helpers/glb';

// The other five kinds of parent a Data Binding loads content into (milestone 5, step 3 of
// docs/design/engine-architecture-plan.md), and a Volume Scan animating through a sequence of scans (step 4).

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); };
const settled = (p: Promise<unknown>) => p.then(() => 'shown', e => (e instanceof BoundAssetCancelled ? 'cancelled' : `failed: ${e.message}`));
const request = (node: BoundAssetTarget, asset: string, options: object = {}, auth: 'none' | 'cookies' = 'none') => {
    const abort = new AbortController();
    return { abort, done: node.applyBoundAsset({ asset, options }, abort.signal, { auth }) };
};

let n = 0;
/** A binding in asset mode under `parent`, on a fresh page source; `push` hands it a record. */
function bind(parent: Node, over: Record<string, unknown> = {}) {
    const source = `Targets ${++n}`;
    setDataSourceConfig([{ id: `target-src-${n}`, name: source, transport: 'page', key: 'id', ...over }]);
    const binding = new DataBindingNode('Binding');
    Object.assign(binding, { source, field: 'asset', mode: 'asset' });
    parent.addChild(binding);
    const push = (asset: string) => { dataHub().push(source, [{ id: 'a', asset }]); binding.applyAssetNow(); };
    return { binding, push };
}

beforeEach(() => { authoring.enabled = false; DataBindingNode.previewInStudio = false; setDevice(anything()); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(() => setDataSourceConfig([]));

describe('every content node is a bound target', () => {
    it('names its kind', () => {
        const nodes: [Node, string][] = [
            [new PointCloudNode('P'), 'pointCloud'], [new SplatNode('S'), 'splat'], [new VolumeScanNode('V'), 'volumeScan'],
            [new SoundNode('A'), 'sound'], [new SpriteNode('I', Sprite.fromTexture('t')), 'sprite'],
        ];
        for (const [node, kind] of nodes) {
            expect(isBoundAssetTarget(node)).toBe(true);
            expect((node as unknown as BoundAssetTarget).boundAssetKind).toBe(kind);
        }
    });

    it('a parent whose feature is left out (a plain node in its place) gets nothing, and the binding says why', async () => {
        const errors = vi.spyOn(Logger, 'error').mockImplementation(() => {});
        const scene = new Scene();
        // What a scene reads for a node of a feature that is not installed: a plain Node keeping the type's name.
        const missing = new Node('Cloud', 'pointCloud' as any);
        scene.addNode(missing);
        const { push } = bind(missing);
        push('https://scans.test/site.cgpts');
        await flush();
        expect(errors.mock.calls.some(c => String(c[0]).includes('cannot show a bound asset'))).toBe(true);
    });
});

// ---- Point clouds and splats ----------------------------------------------------------------------------------------

describe.each([
    ['a Point Cloud', () => new PointCloudNode('Cloud'), 'pointCloudId'],
    ['a Gaussian Splats node', () => new SplatNode('Splats'), 'splatsId'],
] as const)('%s showing what a binding asks for', (_label, make, idField) => {
    const reveal = (node: PointCloudNode | SplatNode) => { node.contentReveal.follow(node.contentKey); node.contentReveal.reveal(node); };
    const fail = (node: PointCloudNode | SplatNode, message: string) => { node.contentReveal.follow(node.contentKey); node.contentReveal.fail(node, message); };

    it('reads an address with the source\'s sign-in instead of its asset, and resolves once it shows', async () => {
        const node = make();
        (node as any)[idField] = 'own';
        const { done } = request(node, 'https://scans.test/site.cgpts', { up: 'z', centre: false }, 'cookies');
        expect(node.contentKey).toBe(urlContentKey('https://scans.test/site.cgpts', 'cookies', { up: 'z', centre: false }));
        expect(node.boundAssetState).toMatchObject({ phase: 'loading', asset: 'https://scans.test/site.cgpts' });
        // Ready (the default): nothing drawn until the content is complete.
        expect(node.contentShown).toBe(false);
        reveal(node);
        expect(await settled(done)).toBe('shown');
        expect(node.contentShown).toBe(true);
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', progress: 1 });
        // Never saved: the node keeps its own asset.
        const json = (node as any)._serializePayload();
        expect(json[idField]).toBe('own');
        expect(JSON.stringify(json)).not.toContain('scans.test');
        node.clearBoundAsset();
        expect(node.contentKey).toBe('own');
    });

    it('draws as it arrives when asked to', () => {
        const node = make();
        void request(node, 'asset-id', { reveal: 'progressive' }).done.catch(() => {});
        expect(node.contentKey).toBe('asset-id');
        expect(node.contentShown).toBe(true);
    });

    it('goes back to what showed when a request fails or is cancelled, and ignores a stale completion', async () => {
        const node = make();
        const first = request(node, 'first');
        reveal(node);
        await first.done;
        const broken = request(node, 'broken');
        fail(node, 'The point cloud asset was not found');
        expect(await settled(broken.done)).toBe('failed: The point cloud asset was not found');
        expect(node.contentKey).toBe('first');
        expect(node.boundAssetState).toMatchObject({ phase: 'failed', asset: 'broken' });

        const cancelled = request(node, 'cancelled');
        cancelled.abort.abort();
        expect(await settled(cancelled.done)).toBe('cancelled');
        expect(node.contentKey).toBe('first');

        // Two in flight: the older one's content showing later resolves nothing, and is not what the node reads.
        const older = request(node, 'older');
        const newer = request(node, 'newer');
        expect(await settled(older.done)).toBe('cancelled');
        expect(node.contentKey).toBe('newer');
        reveal(node);
        expect(await settled(newer.done)).toBe('shown');
    });

    it('takes a stream that cannot be read as a failure', async () => {
        resetPayloadSources();
        setPayloadResolver(POINT_CLOUD_PAYLOAD, async () => null);
        const node = new PointCloudNode('Cloud');
        new Scene().root.addChild(node);
        const { done } = request(node, 'nowhere');
        const view = { eye: [0, 0, 0], projScale: 1000, orthographic: false, inView: () => true };
        node.chooseNodes(view, 1);
        await flush();
        node.chooseNodes(view, 2);
        expect(await settled(done)).toBe('failed: The point cloud asset was not found');
        expect(node.contentKey).toBe('');
        resetPayloadSources();
    });
});

describe('a binding over a Point Cloud', () => {
    it('streams the address a record names, signed in as its source says, and lets go when it leaves', async () => {
        const scene = new Scene();
        const cloud = new PointCloudNode('Cloud');
        cloud.pointCloudId = 'own';
        scene.addNode(cloud);
        const { binding, push } = bind(cloud, { auth: 'cookies' });
        push('https://scans.test/site.cgpts');
        expect(cloud.contentKey).toBe(urlContentKey('https://scans.test/site.cgpts', 'cookies'));
        cloud.contentReveal.follow(cloud.contentKey);
        cloud.contentReveal.reveal(cloud);
        await flush();
        push('https://scans.test/next.cgpts');
        expect(cloud.contentKey).toBe(urlContentKey('https://scans.test/next.cgpts', 'cookies'));
        // Disabled while loading: back to what showed.
        binding.enabled = false;
        binding.applyAssetNow();
        await flush();
        expect(cloud.contentKey).toBe(urlContentKey('https://scans.test/site.cgpts', 'cookies'));
        binding.enabled = true;
        cloud.removeChild(binding);
        expect(cloud.contentKey).toBe('own');
    });
});

// ---- Volume Scans and their sequences -------------------------------------------------------------------------------

/** A small scan: `value` everywhere, so each scan of a sequence is told apart by its values. */
function grid(value: number): VolumeGrid {
    const n = 8;
    const values = new Int16Array(n * n * n).fill(value);
    values[0] = -1000;
    return {
        dims: [n, n, n], spacing: [1, 1, 1], toPatient: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        values, labels: null, modality: 'CT', unit: 'HU', windows: [], labelDefs: [],
    } as unknown as VolumeGrid;
}

describe('a Volume Scan', () => {
    let gates: Map<string, Promise<void>>;
    beforeEach(() => {
        gates = new Map();
        resetPayloadSources();
        const scans: Record<string, ReturnType<typeof encodeVolume>> = {};
        for (const id of ['s1', 's2', 's3']) scans[id] = encodeVolume(grid(Number(id.slice(1)) * 100), { precision: 16, shrink: [1, 1, 1] });
        setPayloadResolver(VOLUME_PAYLOAD, async id => {
            await gates.get(id);
            const scan = scans[id];
            return scan ? memoryPayloadSource(scan.header, scan.parts) : null;
        });
    });
    afterEach(() => resetPayloadSources());

    function placed(settings: Partial<VolumeScanNode> = {}) {
        const scene = new Scene();
        const node = new VolumeScanNode('Scan');
        Object.assign(node, settings);
        scene.addNode(node);
        return { scene, node };
    }

    /** What the renderer does each frame: follow the asset, and take what was read. */
    async function frames(node: VolumeScanNode, count = 6) {
        for (let i = 0; i < count; i++) {
            node.syncAsset();
            node.stream.pump();
            await flush();
            node.stream.takeUploads();
        }
    }

    it('animates through its scans on scene time, reading only the next ahead', async () => {
        const { node } = placed({ volumeId: 's1', animate: true, volumeSequence: ['s1', 's2', 's3'], scansPerSecond: 2 });
        await frames(node);
        expect(node.stream.assetId).toBe('s1');
        expect(node.readAhead.assetId).toBe('s2');
        expect(node.readAhead.allRead).toBe(true);
        node.update(0.4, 0.4);
        expect(node.stream.assetId).toBe('s1');
        node.update(0.1, 0.5);
        expect(node.stream.assetId).toBe('s2');
        // It replaces the one before at once: written whole in one frame.
        expect(node.stream.uploadAll).toBe(true);
        expect(node.scanIndex).toBe(1);
        await frames(node);
        expect(node.readAhead.assetId).toBe('s3');
        node.update(0.5, 1);
        await frames(node);
        node.update(0.5, 1.5);
        // Looping: back to the first, and the one after it read ahead.
        expect(node.stream.assetId).toBe('s1');
        await frames(node, 2);
        expect(node.readAhead.assetId).toBe('s2');
    });

    it('holds the scan showing while the next is read, then shows it at once', async () => {
        let open!: () => void;
        gates.set('s2', new Promise(r => { open = r; }));
        const { node } = placed({ animate: true, volumeSequence: ['s1', 's2'], scansPerSecond: 4 });
        await frames(node);
        node.update(5, 5);
        expect(node.stream.assetId).toBe('s1');
        open();
        await frames(node);
        // No catching up: one step, as soon as it is read.
        node.update(0, 5);
        expect(node.stream.assetId).toBe('s2');
        node.update(0.1, 5.1);
        expect(node.stream.assetId).toBe('s2');
    });

    it('does not advance while the scene is paused', async () => {
        const { scene, node } = placed({ animate: true, volumeSequence: ['s1', 's2'], scansPerSecond: 10 });
        scene.start();
        await frames(node);
        scene.update(1, 1, true);
        expect(node.stream.assetId).toBe('s1');
        scene.update(1, 2, false);
        expect(node.stream.assetId).toBe('s2');
    });

    it('stays on the last scan when it does not loop, and reads nothing ahead for a single scan', async () => {
        const { node } = placed({ animate: true, volumeSequence: ['s1', 's2'], scansPerSecond: 10, sequenceLoop: false });
        await frames(node);
        node.update(1, 1);
        await frames(node);
        expect(node.stream.assetId).toBe('s2');
        expect(node.sequencePlaying).toBe(false);
        expect(node.readAhead.assetId).toBe('');
        node.update(1, 2);
        expect(node.stream.assetId).toBe('s2');

        const single = placed({ volumeId: 's1', animate: true, volumeSequence: ['s3'] }).node;
        await frames(single);
        expect(single.stream.assetId).toBe('s3');
        expect(single.readAhead.assetId).toBe('');
        const still = placed({ volumeId: 's1' }).node;
        await frames(still);
        expect(still.stream.assetId).toBe('s1');
        expect(still.readAhead.assetId).toBe('');
    });

    it('leaves a scan it cannot read out of the sequence', async () => {
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        const { node } = placed({ animate: true, volumeSequence: ['s1', 'gone', 's3'], scansPerSecond: 10 });
        await frames(node);
        node.update(1, 1);
        await frames(node);
        node.update(1, 2);
        await frames(node);
        node.update(1, 3);
        expect(node.scanIds).toEqual(['s1', 's3']);
        expect(warn.mock.calls.some(c => String(c[0]).includes('gone'))).toBe(true);
        expect(['s1', 's3']).toContain(node.stream.assetId);
    });

    it('saves its sequence settings, never a bound scan', async () => {
        const { node } = placed({ volumeId: 's1', animate: true, volumeSequence: ['s1', 's2'], scansPerSecond: 12, sequenceLoop: false });
        void request(node, 's3').done.catch(() => {});
        const json = (node as any)._serializePayload();
        expect(json).toMatchObject({ volumeId: 's1', animate: true, volumeSequence: ['s1', 's2'], scansPerSecond: 12, sequenceLoop: false });
        expect(JSON.stringify(json)).not.toContain('s3');
        const back = new VolumeScanNode('Back');
        VolumeScanNode.readSettings(back, { ...json, scansPerSecond: -4, volumeSequence: ['a', 7, ''] });
        expect(back.scansPerSecond).toBe(0.01);
        expect(back.volumeSequence).toEqual(['a']);
        node.clearBoundAsset();
    });

    it('shows a bound scan once it is read whole, the one before staying until then', async () => {
        const { node } = placed({ volumeId: 's1' });
        await frames(node);
        let open!: () => void;
        gates.set('s2', new Promise(r => { open = r; }));
        const { done } = request(node, 's2');
        await frames(node);
        expect(node.stream.assetId).toBe('s1');
        expect(node.boundAssetState).toMatchObject({ phase: 'loading', asset: 's2' });
        open();
        await frames(node);
        expect(await settled(done)).toBe('shown');
        expect(node.stream.assetId).toBe('s2');
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', asset: 's2', progress: 1 });
        node.clearBoundAsset();
        await frames(node);
        expect(node.stream.assetId).toBe('s1');
    });

    it('animates a bound sequence at the cadence asked for, and goes back to its own scan when cancelled', async () => {
        const { node } = placed({ volumeId: 's1' });
        await frames(node);
        const first = request(node, 's2', { sequence: ['s2', 's3'], scansPerSecond: 1, loop: false });
        await frames(node);
        expect(await settled(first.done)).toBe('shown');
        expect(node.scanIds).toEqual(['s2', 's3']);
        node.update(0.5, 0.5);
        expect(node.stream.assetId).toBe('s2');
        node.update(0.5, 1);
        expect(node.stream.assetId).toBe('s3');

        const gone = settled(request(node, 'missing').done);
        await frames(node);
        expect(await gone).toBe('failed: The volume scan asset was not found');
        expect(node.scanIds).toEqual(['s2', 's3']);

        let open!: () => void;
        gates.set('s1', new Promise(r => { open = r; }));
        const cancelled = request(node, 's1', { reveal: 'progressive' });
        cancelled.abort.abort();
        open();
        expect(await settled(cancelled.done)).toBe('cancelled');
        expect(node.scanIds).toEqual(['s2', 's3']);
    });

    it('reads a scan from an address with the source\'s sign-in', () => {
        const { node } = placed();
        void request(node, 'https://scans.test/head.cvol', { reveal: 'progressive' }, 'cookies').done.catch(() => {});
        expect(node.scanIds).toEqual([urlContentKey('https://scans.test/head.cvol', 'cookies')]);
        node.clearBoundAsset();
        expect(node.scanIds).toEqual([]);
    });
});

// ---- Sounds ---------------------------------------------------------------------------------------------------------

function serveBytes(files: Record<string, Uint8Array>) {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        const file = files[url];
        if (!file) return new Response('not here', { status: 404 });
        return new Response(file.slice(), { status: 200, headers: { 'content-length': String(file.byteLength) } });
    }));
}

describe('a Sound node', () => {
    it('plays a sample read from an address in place of its own, and lets go of it when the binding goes', async () => {
        serveBytes({ 'https://audio.test/alarm.ogg': new Uint8Array([1, 2, 3]) });
        const audio = AudioManager.Instance;
        const own = audio.addSoundFromBytes(new Uint8Array([9]), 'audio/mpeg')!;
        const node = new SoundNode('Alarm', { sampleId: own, playOnStart: false });
        const { done } = request(node, 'https://audio.test/alarm.ogg');
        expect(node.boundAssetState).toMatchObject({ phase: 'loading' });
        expect(await settled(done)).toBe('shown');
        const bound = node.playingSampleId!;
        expect(bound).not.toBe(own);
        expect(audio.getSound(bound)).toBeDefined();
        expect((node as any)._serializePayload().sound.sampleId).toBe(own);
        node.clearBoundAsset();
        expect(node.playingSampleId).toBe(own);
        expect(audio.getSound(bound)).toBeUndefined();
        audio.removeSound(own);
    });

    it('uses a sound of the project by id, keeps it when the binding goes, and says why it failed', async () => {
        serveBytes({ 'https://audio.test/noise.flac': new Uint8Array([1]) });
        const audio = AudioManager.Instance;
        const project = audio.addSoundFromBytes(new Uint8Array([7]), 'audio/mpeg')!;
        const node = new SoundNode('Bell', { playOnStart: false });
        expect(await settled(request(node, project).done)).toBe('shown');
        expect(node.playingSampleId).toBe(project);
        expect(await settled(request(node, 'no-such-sound').done)).toBe("failed: There is no sound 'no-such-sound' in the project");
        expect(await settled(request(node, 'https://audio.test/missing.ogg').done)).toMatch(/^failed: /);
        const sounds = (audio as any)._sounds.size;
        expect(await settled(request(node, 'https://audio.test/noise.flac').done)).toMatch(/could not be decoded/);
        // What it read and could not use is let go of; what showed stays.
        expect((audio as any)._sounds.size).toBe(sounds);
        expect(node.playingSampleId).toBe(project);
        node.clearBoundAsset();
        expect(audio.getSound(project)).toBeDefined();
        audio.removeSound(project);
    });

    it('commits only the latest of two loads', async () => {
        serveBytes({ 'https://audio.test/a.ogg': new Uint8Array([1]), 'https://audio.test/b.ogg': new Uint8Array([2]) });
        const node = new SoundNode('Two', { playOnStart: false });
        const a = settled(request(node, 'https://audio.test/a.ogg').done);
        const b = settled(request(node, 'https://audio.test/b.ogg').done);
        expect(await b).toBe('shown');
        expect(await a).toBe('cancelled');
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', asset: 'https://audio.test/b.ogg' });
        node.clearBoundAsset();
    });
});

// ---- Sprites --------------------------------------------------------------------------------------------------------

describe('a Sprite node', () => {
    it('shows a texture of the project whole, and saves its own tile', async () => {
        const textures = TextureManager.Instance;
        textures.addTexture(new Texture(), 'bound-tex');
        const node = new SpriteNode('Sign', Sprite.fromTexture('own-tex'));
        const ownTileset = node.tileset;
        expect(await settled(request(node, 'bound-tex').done)).toBe('shown');
        expect(node.tileset?.textureId).toBe('bound-tex');
        const saved = (node as any)._serializePayload().sprite;
        expect(saved.tileset.textureId).toBe('own-tex');
        node.clearBoundAsset();
        expect(node.tileset).toBe(ownTileset);
        expect(textures.getTexture('bound-tex')).toBeDefined();
        textures.removeTexture('bound-tex');
    });

    it('reads an image from an address, lets go of it after, and keeps its tile when the image is no good', async () => {
        serveBytes({ 'https://img.test/a.png': new Uint8Array([1]), 'https://img.test/bad.png': new Uint8Array([2]) });
        const textures = TextureManager.Instance;
        let made = 0;
        vi.spyOn(textures, 'addTextureFromBlob').mockImplementation(async (blob: any) => blob as never) as any;
        (textures.addTextureFromBlob as any).mockImplementation((blob: Blob) => {
            const id = `url-tex-${++made}`;
            textures.addTexture(new Texture(), id);
            const loaded = (blob as Blob).arrayBuffer().then(b => new Uint8Array(b)[0] === 1);
            return { id, loaded };
        });
        const removed = vi.spyOn(textures, 'removeTexture');
        const node = new SpriteNode('Poster', Sprite.fromTexture('own-tex'));
        expect(await settled(request(node, 'https://img.test/a.png').done)).toBe('shown');
        expect(node.tileset?.textureId).toBe('url-tex-1');
        expect(await settled(request(node, 'https://img.test/bad.png').done)).toBe('failed: https://img.test/bad.png is not an image that can be read');
        expect(removed).toHaveBeenCalledWith('url-tex-2');
        expect(node.tileset?.textureId).toBe('url-tex-1');
        node.clearBoundAsset();
        expect(removed).toHaveBeenCalledWith('url-tex-1');
        expect(node.tileset?.textureId).toBe('own-tex');
    });

    it('is cleared when its scene closes', async () => {
        const textures = TextureManager.Instance;
        textures.addTexture(new Texture(), 'scene-tex');
        const scene = new Scene();
        const node = new SpriteNode('Sign', Sprite.fromTexture('own-tex'));
        scene.addNode(node);
        await request(node, 'scene-tex').done;
        scene.dispose();
        expect(node.boundAssetState).toBeNull();
        expect(node.tileset?.textureId).toBe('own-tex');
        textures.removeTexture('scene-tex');
    });
});
