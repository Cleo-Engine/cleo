import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/features';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { DataBindingNode, type DataBindingContext } from '../src/core/scene/nodes/dataBindingNode';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { BoundAssetCancelled, type BoundAssetRequest, type BoundAssetState, type BoundAssetTarget } from '../src/core/scene/boundAsset';
import type { DataRecord } from '../src/data/source';
import { dataHub } from '../src/data/hub';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { authoring } from '../src/core/eventBus';
import { Model } from '../src/graphics/model';
import { Material } from '../src/graphics/material';
import { Geometry } from '../src/core/geometry';
import { GLTFLoader } from '../src/graphics/utils/gltfLoader';
import { setGltfFileParser } from '../src/core/assets/gltfParser';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { clearTemplates, registerTemplates } from '../src/core/scene/templates';
import { Logger } from '../src/core/logger';
import { anything, glbOf } from './helpers/glb';
import { SkyboxNode } from '../src/core/scene/nodes/skyboxNode';
import { Skybox } from '../src/graphics/skybox';
import { Texture } from '../src/graphics/texture';
import { TextureManager } from '../src/graphics/systems/textureManager';

// A Data Binding in asset mode (milestone 5 of docs/design/engine-architecture-plan.md): each new record goes to its
// onRecord, which has the parent load and show the asset it names. Only the latest request shows.

let n = 0;
function freshSource(over: Record<string, unknown> = {}): string {
    const name = `Assets ${++n}`;
    setDataSourceConfig([{ id: `asset-src-${n}`, name, transport: 'page', key: 'id', ...over }]);
    return name;
}

/** A parent whose loads the test finishes by hand, in any order. */
class Screen extends Node implements BoundAssetTarget {
    public readonly boundAssetKind = 'model' as const;
    public boundAssetState: BoundAssetState | null = null;
    public shown: string | null = null;
    public cleared = 0;
    public loads: { request: BoundAssetRequest<unknown>; signal: AbortSignal; finish(): void; fail(e: Error): void; done: Promise<void> }[] = [];
    applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal): Promise<void> {
        let finish!: () => void, fail!: (e: Error) => void;
        const done = new Promise<void>((resolve, reject) => {
            finish = () => {
                if (signal.aborted) reject(new BoundAssetCancelled(request.asset));
                else { this.shown = request.asset; resolve(); }
            };
            fail = reject;
        });
        this.loads.push({ request, signal, finish, fail, done });
        return done;
    }
    clearBoundAsset(): void { this.cleared++; this.shown = null; }
}

function setup(settings: Partial<DataBindingNode> = {}, BindingClass: typeof DataBindingNode = DataBindingNode) {
    const source = freshSource();
    const scene = new Scene();
    const screen = new Screen('Screen');
    scene.addNode(screen);
    const binding = new BindingClass('Binding');
    Object.assign(binding, { source, field: 'model', mode: 'asset', ...settings });
    screen.addChild(binding);
    const push = (values: Record<string, unknown>) => { dataHub().push(source, [{ id: 'a', ...values }]); binding.applyAssetNow(); };
    return { source, scene, screen, binding, push };
}

const settled = (p: Promise<unknown>) => p.then(() => 'shown', e => (e instanceof BoundAssetCancelled ? 'cancelled' : `failed: ${e.message}`));

beforeEach(() => { authoring.enabled = false; DataBindingNode.previewInStudio = false; });
afterAll(() => setDataSourceConfig([]));

describe('a Data Binding in asset mode', () => {
    it('has its parent show the asset the field names, once per different asset', async () => {
        const { screen, push } = setup();
        push({ model: 'https://x.test/a.glb' });
        expect(screen.loads).toHaveLength(1);
        expect(screen.loads[0].request).toEqual({ asset: 'https://x.test/a.glb' });
        // The same reading again, while it loads and once it shows: nothing new to load.
        push({ model: 'https://x.test/a.glb' });
        screen.loads[0].finish();
        await screen.loads[0].done;
        push({ model: 'https://x.test/a.glb' });
        expect(screen.loads).toHaveLength(1);
        expect(screen.shown).toBe('https://x.test/a.glb');
    });

    it('shows only the latest request when two finish in reverse order', async () => {
        const { screen, push } = setup();
        push({ model: 'first' });
        push({ model: 'second' });
        const [first, second] = screen.loads;
        expect(first.signal.aborted).toBe(true);
        expect(second.signal.aborted).toBe(false);
        second.finish();
        first.finish();
        expect(await settled(second.done)).toBe('shown');
        expect(await settled(first.done)).toBe('cancelled');
        expect(screen.shown).toBe('second');
    });

    it('lets a script choose the asset and its options, with the typed parent and a per-record signal', async () => {
        const seen: { parent: Node | null; signal: AbortSignal }[] = [];
        class ScanBinding extends DataBindingNode {
            onRecord(record: DataRecord, binding: DataBindingContext<Screen>) {
                seen.push({ parent: binding.parent, signal: binding.signal });
                binding.request({ asset: `https://scans.test/${record.values.scan}.glb`, options: { reveal: 'progressive' } }).catch(() => {});
            }
        }
        const { screen, push } = setup({ field: '' }, ScanBinding);
        push({ scan: 7 });
        push({ scan: 8 });
        expect(seen[0].parent).toBe(screen);
        expect(seen[0].signal.aborted).toBe(true);
        expect(seen[1].signal.aborted).toBe(false);
        expect(screen.loads.map(l => l.request)).toEqual([
            { asset: 'https://scans.test/7.glb', options: { reveal: 'progressive' } },
            { asset: 'https://scans.test/8.glb', options: { reveal: 'progressive' } },
        ]);
    });

    it('reports a failure, and tries the same asset again on the next record', async () => {
        const errors = vi.spyOn(Logger, 'error').mockImplementation(() => {});
        try {
            const { screen, push } = setup();
            push({ model: 'broken' });
            screen.loads[0].fail(new Error('HTTP 404'));
            expect(await settled(screen.loads[0].done)).toBe('failed: HTTP 404');
            expect(errors.mock.calls.some(c => String(c[0]).includes('HTTP 404'))).toBe(true);
            push({ model: 'broken' });
            expect(screen.loads).toHaveLength(2);
        } finally { errors.mockRestore(); }
    });

    it('stops loading when disabled, and keeps what shows', async () => {
        const { screen, binding, push } = setup();
        push({ model: 'shown' });
        screen.loads[0].finish();
        await screen.loads[0].done;
        push({ model: 'next' });
        binding.enabled = false;
        binding.applyAssetNow();
        expect(screen.loads[1].signal.aborted).toBe(true);
        expect(screen.shown).toBe('shown');
        expect(screen.cleared).toBe(0);
    });

    it('takes its content out of the parent when it moves or leaves the scene', async () => {
        const { scene, screen, binding, push } = setup();
        push({ model: 'shown' });
        screen.loads[0].finish();
        await screen.loads[0].done;
        const other = new Screen('Other');
        scene.addNode(other);
        binding.reparent(other);
        binding.applyAssetNow();
        expect(screen.cleared).toBe(1);
        // The new parent gets the current record.
        expect(other.loads.map(l => l.request.asset)).toEqual(['shown']);
        other.loads[0].finish();
        await other.loads[0].done;
        other.removeChild(binding);
        expect(other.cleared).toBe(1);
    });

    it('skips a stale record and writes nothing in property mode', () => {
        const { screen, binding, push } = setup();
        binding.mode = 'asset';
        dataHub().push(binding.source, [{ id: 'a', model: 'old', time: Date.now() - 60_000 }]);
        setDataSourceConfig([{ id: `asset-src-${n}`, name: binding.source, transport: 'page', key: 'id', time: 'time', staleAfter: 5 }]);
        dataHub().push(binding.source, [{ id: 'a', model: 'old', time: Date.now() - 60_000 }]);
        binding.applyAssetNow();
        expect(screen.loads).toHaveLength(0);
        push({ model: 'fresh', time: Date.now() });
        expect(screen.loads.map(l => l.request.asset)).toEqual(['fresh']);
    });

    it('saves its mode only when it binds an asset', () => {
        const property = new DataBindingNode('P');
        expect((property as any)._serializePayload().mode).toBeUndefined();
        const asset = new DataBindingNode('A');
        asset.mode = 'asset';
        const json = (asset as any)._serializePayload();
        expect(json.mode).toBe('asset');
        const back = new DataBindingNode('B');
        DataBindingNode.readSettings(back, json);
        expect(back.mode).toBe('asset');
    });
});

// ---- A Model node as the parent: the model path ---------------------------------------------------------------------

/** Files served by address; a gated one waits until the test opens its gate. */
function serve(files: Record<string, Uint8Array>, gates: Record<string, Promise<void>> = {}) {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        await gates[url];
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        const file = files[url];
        if (!file) return new Response('not here', { status: 404 });
        return new Response(file.slice(), { status: 200, headers: { 'content-length': String(file.byteLength) } });
    }));
}

function gate(): { open(): void; wait: Promise<void> } {
    let open!: () => void;
    const wait = new Promise<void>(r => { open = r; });
    return { open, wait };
}

function modelNode(): { scene: Scene; node: ModelNode } {
    const scene = new Scene();
    const node = new ModelNode('Screen', new Model(new Geometry(), Material.Default()));
    scene.root.addChild(node);
    return { scene, node };
}

const load = (node: ModelNode, asset: string, options: object = {}) => {
    const abort = new AbortController();
    return { abort, done: node.applyBoundAsset({ asset, options }, abort.signal) };
};

describe('a Model node showing what a binding asks for', () => {
    beforeEach(() => { setDevice(anything()); setGltfFileParser((files, animated) => new GLTFLoader().parseDescriptorsFromFiles(files, animated)); });
    afterEach(() => { vi.unstubAllGlobals(); setGltfFileParser(null); clearTemplates(); });

    it('stages a ready model: the old parts show until the new ones are all in, then swap', async () => {
        const later = gate();
        serve({ 'https://m.test/one.glb': glbOf(1), 'https://m.test/three.glb': glbOf(3) }, { 'https://m.test/three.glb': later.wait });
        const { node } = modelNode();
        await load(node, 'https://m.test/one.glb').done;
        expect(node.boundParts).toHaveLength(1);
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', asset: 'https://m.test/one.glb', progress: 1 });
        const next = load(node, 'https://m.test/three.glb');
        await new Promise(r => setTimeout(r, 20));
        expect(node.boundParts).toHaveLength(1);
        expect(node.boundAssetState).toMatchObject({ phase: 'loading', asset: 'https://m.test/three.glb' });
        later.open();
        await next.done;
        expect(node.boundParts).toHaveLength(3);
        expect(node.children.filter(c => node.boundParts.includes(c))).toHaveLength(3);
    });

    it('reveals progressively: the old content goes at once, each new part as it is made', async () => {
        serve({ 'https://m.test/one.glb': glbOf(1), 'https://m.test/two.glb': glbOf(2) });
        const { node } = modelNode();
        await load(node, 'https://m.test/one.glb').done;
        const old = node.boundParts[0];
        const shownWhenProcessed: boolean[] = [];
        const next = load(node, 'https://m.test/two.glb', { reveal: 'progressive', process: (part: Node) => shownWhenProcessed.push(part.parent !== null) });
        // The first new part goes in a frame before the second: the old one is gone by then.
        for (let i = 0; i < 100 && (node.boundParts.length === 0 || node.boundParts[0] === old); i++) await new Promise(r => setTimeout(r, 1));
        expect(old.parent).toBeNull();
        expect(node.boundParts.length).toBeLessThan(2);
        await next.done;
        expect(node.boundParts).toHaveLength(2);
        expect(shownWhenProcessed).toEqual([false, false]);
    });

    it('applies the script\'s material and processing to every part before it shows', async () => {
        serve({ 'https://m.test/two.glb': glbOf(2) });
        const { node } = modelNode();
        const xray = Material.Default();
        const names: string[] = [];
        await load(node, 'https://m.test/two.glb', { material: xray, process: (part: Node) => names.push(part.name) }).done;
        expect(names).toHaveLength(2);
        for (const part of node.boundParts) expect((part as ModelNode).model.materials.every(m => m === xray)).toBe(true);
    });

    it('commits only the latest of two loads that finish in reverse order', async () => {
        const slow = gate();
        serve({ 'https://m.test/slow.glb': glbOf(3), 'https://m.test/fast.glb': glbOf(2) }, { 'https://m.test/slow.glb': slow.wait });
        const { node } = modelNode();
        const first = load(node, 'https://m.test/slow.glb');
        const second = load(node, 'https://m.test/fast.glb');
        first.abort.abort();
        await second.done;
        slow.open();
        expect(await settled(first.done)).toBe('cancelled');
        expect(node.boundParts).toHaveLength(2);
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', asset: 'https://m.test/fast.glb' });
    });

    it('says why it failed and keeps what showed', async () => {
        serve({ 'https://m.test/one.glb': glbOf(1) });
        const { node } = modelNode();
        await load(node, 'https://m.test/one.glb').done;
        expect(await settled(load(node, 'https://m.test/missing.glb').done)).toMatch(/failed: .*HTTP 404/);
        expect(node.boundAssetState).toMatchObject({ phase: 'failed', asset: 'https://m.test/missing.glb' });
        expect(node.boundParts).toHaveLength(1);
    });

    it('shows a template by name, and saves none of its bound parts', async () => {
        registerTemplates([{ id: 'tpl-crate', name: 'Crate', node: { id: 'crate-root', name: 'Crate', type: 'node', children: [] } }]);
        const { node } = modelNode();
        await load(node, 'Crate').done;
        expect(node.boundParts.map(p => p.name)).toHaveLength(1);
        expect(node.boundParts[0].parent).toBe(node);
        const saved = await node.serialize();
        expect(saved.children ?? []).toHaveLength(0);
        expect(await settled(load(node, 'Nothing').done)).toMatch(/no template 'Nothing'/);
    });

    it('loads through a binding end to end, and lets go of the parts when the binding leaves', async () => {
        serve({ 'https://m.test/two.glb': glbOf(2) });
        const source = freshSource();
        const { node } = modelNode();
        const binding = new DataBindingNode('Binding');
        Object.assign(binding, { source, field: 'url', mode: 'asset' });
        node.addChild(binding);
        dataHub().push(source, [{ id: 'a', url: 'https://m.test/two.glb' }]);
        binding.applyAssetNow();
        for (let i = 0; i < 100 && node.boundAssetState?.phase !== 'ready'; i++) await new Promise(r => setTimeout(r, 10));
        expect(node.boundParts).toHaveLength(2);
        node.removeChild(binding);
        expect(node.boundParts).toHaveLength(0);
        expect(node.boundAssetState).toBeNull();
    });
});

describe('a Skybox showing what a binding asks for', () => {
    // A Skybox's sky can be a panorama, a 2:1 texture of the project the renderer wraps onto a cube: its own (saved as
    // an id), or one a Data Binding names while the application runs (the BIM Viewer's bundled skies).
    /** A texture of the project, as the renderer wraps a panorama from (its image is not needed here). */
    const panorama = (id: string) => TextureManager.Instance.addTexture(new Texture({ wrapping: 'clamp' }), id);
    const skybox = (own: string | null = null) => {
        const scene = new Scene();
        const node = new SkyboxNode('Sky', new Skybox(null));
        node.panoramaId = own;
        scene.addNode(node);
        return { scene, node };
    };
    beforeEach(() => setDevice(anything()));

    it('saves its own panorama as an id, and reads it back', async () => {
        const { node } = skybox('sky-clear');
        expect(node.boundAssetKind).toBe('skybox');
        expect(node.hasFaces).toBe(false);
        const saved = await node.serialize();
        expect(saved.skybox).toEqual({ panoramaId: 'sky-clear' });
        const scene = new Scene();
        SkyboxNode.parse(scene.root, saved);
        const back = scene.root.children.find(c => c instanceof SkyboxNode) as SkyboxNode;
        expect(back.panoramaId).toBe('sky-clear');
        expect(back.shownPanoramaId).toBe('sky-clear');
    });

    it('shows the panorama a record names, its own again when the binding goes, and saves only its own', async () => {
        panorama('sky-sunset');
        const { node } = skybox('sky-clear');
        const source = freshSource();
        const binding = new DataBindingNode('Sky Binding');
        Object.assign(binding, { source, field: 'asset', key: 'sky', mode: 'asset' });
        node.addChild(binding);
        dataHub().push(source, [{ id: 'sky', asset: 'sky-sunset' }]);
        binding.applyAssetNow();
        for (let i = 0; i < 50 && node.boundAssetState?.phase !== 'ready'; i++) await new Promise(r => setTimeout(r, 5));
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', asset: 'sky-sunset' });
        expect(node.shownPanoramaId).toBe('sky-sunset');
        expect((await node.serialize()).skybox).toEqual({ panoramaId: 'sky-clear' });
        node.removeChild(binding);
        expect(node.shownPanoramaId).toBe('sky-clear');
        expect(node.boundAssetState).toBeNull();
    });

    it('says why a panorama it cannot find shows nothing, and keeps what showed', async () => {
        panorama('sky-overcast');
        const { node } = skybox();
        await node.applyBoundAsset({ asset: 'sky-overcast' }, new AbortController().signal);
        expect(node.shownPanoramaId).toBe('sky-overcast');
        await expect(node.applyBoundAsset({ asset: 'sky-none' }, new AbortController().signal)).rejects.toThrow(/no texture 'sky-none'/);
        expect(node.boundAssetState?.phase).toBe('failed');
        expect(node.shownPanoramaId).toBe('sky-overcast');
        // A request its binding gave up on before it began shows nothing.
        const gone = new AbortController();
        gone.abort();
        panorama('sky-dusk');
        await expect(node.applyBoundAsset({ asset: 'sky-dusk' }, gone.signal)).rejects.toBeInstanceOf(BoundAssetCancelled);
        expect(node.shownPanoramaId).toBe('sky-overcast');
    });
});
