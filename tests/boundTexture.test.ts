import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import './helpers/features';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Scene } from '../src/core/scene/scene';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { DecalNode } from '../src/core/scene/nodes/decalNode';
import { DataBindingNode, type DataBindingContext } from '../src/core/scene/nodes/dataBindingNode';
import { BoundAssetCancelled, type BoundAssetTarget } from '../src/core/scene/boundAsset';
import { Model } from '../src/graphics/model';
import { Material } from '../src/graphics/material';
import { Geometry } from '../src/core/geometry';
import { Texture } from '../src/graphics/texture';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { NullDevice } from '../src/graphics/rhi/null/nullDevice';
import { device, setDevice } from '../src/graphics/rhi/deviceHandle';
import { createInlineTranscoder, type BasisModule } from '../src/graphics/ktx2/transcoder';
import type { TextureFormat } from '../src/graphics/rhi/types';
import { imageSize, BOUND_TEXTURE_PREFIX } from '../src/remote/boundTextureContent';

/**
 * A Data Binding showing a texture in a slot of its parent's material (BoundTextureOptions): a Model's or a Decal's,
 * through copies of its materials, so the material itself and what the node saves stay as they were. An image at an
 * address is read whole; a KTX2 file is streamed by range, its levels past `maxSize` never read.
 */

const KTX2 = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'ktx2', 'gradient-uastc.ktx2')));

/** Serve `files` at their addresses, answering Range requests as a static host does; records each request. */
function serve(files: Record<string, Uint8Array>): { url: string; range: string | null }[] {
    const requests: { url: string; range: string | null }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
        requests.push({ url, range });
        const file = files[url];
        if (!file) return new Response('not here', { status: 404 });
        const m = range && /bytes=(\d+)-(\d+)/.exec(range);
        if (m) {
            const start = Number(m[1]), end = Math.min(Number(m[2]), file.byteLength - 1);
            return new Response(file.slice(start, end + 1), {
                status: 206, headers: { 'content-range': `bytes ${start}-${end}/${file.byteLength}`, 'content-length': String(end - start + 1) },
            });
        }
        return new Response(file.slice(), { status: 200, headers: { 'content-length': String(file.byteLength) } });
    }));
    return requests;
}

/** A PNG's first bytes: enough for its size, not for the browser (the decode is stood in for below). */
function pngHeader(width: number, height: number, first = 1): Uint8Array {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, width);
    new DataView(bytes.buffer).setUint32(20, height);
    bytes[32] = first;
    return bytes;
}

/**
 * No image decoder in node: a blob decodes when its last byte is 1. The texture is registered under the id asked for,
 * as the real one is.
 */
function decodeByLastByte() {
    const textures = TextureManager.Instance;
    vi.spyOn(textures, 'addTextureFromBlob').mockImplementation(((blob: Blob, config?: object, id?: string) => {
        const made = id ?? `decoded-${Math.random()}`;
        textures.addTexture(new Texture(config as never), made);
        const loaded = blob.arrayBuffer().then(b => new Uint8Array(b).at(-1) === 1);
        return { id: made, loaded };
    }) as never);
}

function modelNode(materials = [Material.Default()]) {
    const scene = new Scene();
    const model = new Model(new Geometry(), materials[0]);
    model.materials = materials;
    const node = new ModelNode('Screen', model);
    scene.root.addChild(node);
    return { scene, node };
}

const request = (node: BoundAssetTarget, asset: string, options: object) => {
    const abort = new AbortController();
    return { abort, done: node.applyBoundAsset({ asset, options }, abort.signal, { auth: 'none' }) };
};

const settled = (done: Promise<void>) => done.then(() => 'shown', e => (e instanceof BoundAssetCancelled ? 'cancelled' : `failed: ${e.message}`));

const before = { device: undefined as unknown };
beforeAll(async () => {
    const dir = path.join(__dirname, '..', 'src', 'graphics', 'ktx2', 'basis');
    const BASIS = createRequire(__filename)(path.join(dir, 'basis_transcoder.js')) as (o: object) => Promise<BasisModule>;
    const basis = await BASIS({ wasmBinary: fs.readFileSync(path.join(dir, 'basis_transcoder.wasm')) });
    basis.initializeBasis();
    before.device = device;
    const bc = new NullDevice();
    Object.defineProperty(bc, 'capabilities', { value: { ...bc.capabilities, compressedFormats: new Set<TextureFormat>(['bc7-rgba-unorm', 'bc1-rgba-unorm', 'bc3-rgba-unorm']) } });
    setDevice(bc);
    TextureManager.Instance.setTranscoder(createInlineTranscoder(basis));
});
afterAll(() => {
    TextureManager.Instance.setTranscoder(null);
    setDevice(before.device as never);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('imageSize', () => {
    it('reads the size off PNG, GIF, WebP and JPEG headers, and nothing else', () => {
        expect(imageSize(pngHeader(4096, 2048))).toEqual({ width: 4096, height: 2048 });
        const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00]);
        expect(imageSize(gif)).toEqual({ width: 320, height: 240 });
        const webp = new Uint8Array(30);
        webp.set([..."RIFF"].map(c => c.charCodeAt(0)), 0);
        webp.set([..."WEBPVP8X"].map(c => c.charCodeAt(0)), 8);
        webp.set([0xff, 0x0f, 0x00, 0xff, 0x07, 0x00], 24);   // 4096 x 2048, stored less one
        expect(imageSize(webp)).toEqual({ width: 4096, height: 2048 });
        // A JPEG: SOI, an APP0 segment, then SOF0 with height 600 and width 800.
        const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
            0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x22, 0x00]);
        expect(imageSize(jpeg)).toEqual({ width: 800, height: 600 });
        expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
    });
});

describe('a Model showing a bound texture in a slot of its material', () => {
    it('shows a texture of the project through a copy, saves its own, and puts its own back', async () => {
        TextureManager.Instance.addTexture(new Texture(), 'poster');
        const own = Material.Default();
        const { node } = modelNode([own]);
        const savedBefore = JSON.stringify((node as any)._serializePayload().model);
        expect(await settled(request(node, 'poster', { slot: 'baseColorTexture' }).done)).toBe('shown');
        const shown = node.model.materials[0];
        expect(shown).not.toBe(own);
        expect(shown.textures.get('baseColorTexture')).toBe('poster');
        expect(shown.properties.get('hasBaseColorTexture')).toBe(true);
        expect(own.textures.get('baseColorTexture')).toBeUndefined();
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', asset: 'poster' });
        expect(JSON.stringify((node as any)._serializePayload().model)).toBe(savedBefore);
        node.clearBoundAsset();
        expect(node.model.materials[0]).toBe(own);
        expect(TextureManager.Instance.getTexture('poster')).toBeDefined();   // the project's, not the node's
        TextureManager.Instance.removeTexture('poster');
    });

    it('changes only the material it names, and refuses one it does not have', async () => {
        TextureManager.Instance.addTexture(new Texture(), 'decal-art');
        const [a, b] = [Material.Default(), Material.Default()];
        const { node } = modelNode([a, b]);
        await request(node, 'decal-art', { slot: 'emissiveMap', materialIndex: 1 }).done;
        expect(node.model.materials[0]).toBe(a);
        expect(node.model.materials[1].textures.get('emissiveMap')).toBe('decal-art');
        expect(await settled(request(node, 'decal-art', { slot: 'emissiveMap', materialIndex: 2 }).done)).toBe('failed: Screen has no material 2 (it has 2)');
        node.clearBoundAsset();
        TextureManager.Instance.removeTexture('decal-art');
    });

    it('reads an image from an address, lets go of the one it replaces, and keeps it when the next is no good', async () => {
        serve({ 'https://cam.test/a.png': pngHeader(640, 480, 1), 'https://cam.test/b.png': pngHeader(640, 480, 1), 'https://cam.test/bad.png': pngHeader(640, 480, 2) });
        decodeByLastByte();
        const { node } = modelNode();
        expect(await settled(request(node, 'https://cam.test/a.png', { slot: 'baseColorTexture' }).done)).toBe('shown');
        const first = node.model.materials[0].textures.get('baseColorTexture')!;
        expect(first.startsWith(BOUND_TEXTURE_PREFIX)).toBe(true);
        expect(await settled(request(node, 'https://cam.test/b.png', { slot: 'baseColorTexture' }).done)).toBe('shown');
        const second = node.model.materials[0].textures.get('baseColorTexture')!;
        expect(TextureManager.Instance.getTexture(first)).toBeUndefined();
        expect(await settled(request(node, 'https://cam.test/bad.png', { slot: 'baseColorTexture' }).done))
            .toBe('failed: https://cam.test/bad.png is not an image or KTX2 texture that can be read');
        expect(node.model.materials[0].textures.get('baseColorTexture')).toBe(second);
        expect(node.boundAssetState).toMatchObject({ phase: 'failed' });
        node.clearBoundAsset();
        expect(TextureManager.Instance.getTexture(second)).toBeUndefined();
    });

    it('progressive: shows the new texture at once, and the previous again when it fails', async () => {
        serve({ 'https://cam.test/a.png': pngHeader(64, 64, 1), 'https://cam.test/bad.png': pngHeader(64, 64, 2) });
        decodeByLastByte();
        const { node } = modelNode();
        await request(node, 'https://cam.test/a.png', { slot: 'baseColorTexture' }).done;
        const first = node.model.materials[0].textures.get('baseColorTexture')!;
        const failing = request(node, 'https://cam.test/bad.png', { slot: 'baseColorTexture', reveal: 'progressive' }).done;
        expect(await settled(failing)).toMatch(/^failed/);
        expect(node.model.materials[0].textures.get('baseColorTexture')).toBe(first);
        expect(TextureManager.Instance.getTexture(first)).toBeDefined();
        node.clearBoundAsset();
    });

    it('keeps nothing of a request cancelled while its image decodes', async () => {
        serve({ 'https://cam.test/a.png': pngHeader(64, 64, 1) });
        const textures = TextureManager.Instance;
        let registered!: () => void, decode!: () => void;
        const isRegistered = new Promise<void>(r => { registered = r; });
        const decoded = new Promise<void>(r => { decode = r; });
        vi.spyOn(textures, 'addTextureFromBlob').mockImplementation(((_blob: Blob, config?: object, id?: string) => {
            textures.addTexture(new Texture(config as never), id!);
            registered();
            return { id: id!, loaded: decoded.then(() => true) };
        }) as never);
        const { node } = modelNode();
        const own = node.model.materials[0];
        const before = [...textures.textures.keys()];
        const { abort, done } = request(node, 'https://cam.test/a.png', { slot: 'baseColorTexture' });
        await isRegistered;
        abort.abort();
        decode();
        expect(await settled(done)).toBe('cancelled');
        expect(node.model.materials[0]).toBe(own);
        expect([...textures.textures.keys()]).toEqual(before);
    });

    it('streams a KTX2 file by range, never reading past its size cap', async () => {
        const requests = serve({ 'https://cam.test/feed.ktx2': KTX2 });
        const { node } = modelNode();
        const done = request(node, 'https://cam.test/feed.ktx2', { slot: 'baseColorTexture', maxSize: 64 }).done;
        // The streamer is pumped by the renderer each frame.
        let frame = 0;
        const pump = setInterval(() => TextureManager.Instance.streamer.update(frame++), 1);
        try {
            expect(await settled(done)).toBe('shown');
            const id = node.model.materials[0].textures.get('baseColorTexture')!;
            const texture = TextureManager.Instance.getTexture(id)!;
            expect(texture.format).toBe('bc7-rgba-unorm');
            for (let i = 0; i < 20; i++) { TextureManager.Instance.streamer.update(frame++); await new Promise(r => setTimeout(r, 0)); }
            expect(texture.width).toBe(64);   // level 2: the finest within 64 texels a side
            expect(requests.every(r => r.range !== null)).toBe(true);
            node.clearBoundAsset();
            expect(TextureManager.Instance.getTexture(id)).toBeUndefined();
            expect(TextureManager.Instance.streamer.has(texture)).toBe(false);
        } finally {
            clearInterval(pump);
        }
    });

    it('drops a bound texture for a model, and a bound model for a texture', async () => {
        TextureManager.Instance.addTexture(new Texture(), 'skin');
        const { node } = modelNode();
        const own = node.model.materials[0];
        await request(node, 'skin', { slot: 'baseColorTexture' }).done;
        // A model request: the material goes back before the model loads (it fails here: no such template).
        await settled(request(node, 'no-such-template', {}).done);
        expect(node.model.materials[0]).toBe(own);
        TextureManager.Instance.removeTexture('skin');
    });
});

describe('a Decal showing a bound texture', () => {
    it('shows it in its material through a copy, and asks for a slot', async () => {
        TextureManager.Instance.addTexture(new Texture(), 'graffiti');
        const decal = new DecalNode('Tag');
        const own = Material.parse({ type: 'pbr' });
        decal.material = own;
        expect(decal.boundAssetKind).toBe('decal');
        expect(await settled(request(decal, 'graffiti', {}).done)).toMatch(/name the slot/);
        expect(await settled(request(decal, 'graffiti', { slot: 'baseColorTexture' }).done)).toBe('shown');
        expect(decal.material).not.toBe(own);
        expect(decal.material!.textures.get('baseColorTexture')).toBe('graffiti');
        expect((decal as any)._serializePayload().decal.material.textures?.baseColorTexture).toBeUndefined();
        decal.clearBoundAsset();
        expect(decal.material).toBe(own);
        TextureManager.Instance.removeTexture('graffiti');
    });
});

describe('a Data Binding naming a texture slot', () => {
    it('asks for the slot by default, and saves it', () => {
        const binding = new DataBindingNode('Feed');
        binding.mode = 'asset';
        binding.field = 'image';
        binding.textureSlot = 'emissiveMap';
        const asked: unknown[] = [];
        const context = { parent: null, signal: new AbortController().signal, request: (r: unknown) => { asked.push(r); return Promise.resolve(); } } as unknown as DataBindingContext;
        binding.onRecord({ key: 'cam', values: { image: 'https://cam.test/now.jpg' }, time: Date.now() } as never, context);
        expect(asked).toEqual([{ asset: 'https://cam.test/now.jpg', options: { slot: 'emissiveMap' } }]);
        const saved = (binding as any)._serializePayload();
        expect(saved.textureSlot).toBe('emissiveMap');
        const back = new DataBindingNode('Back');
        DataBindingNode.readSettings(back, saved);
        expect(back.textureSlot).toBe('emissiveMap');
        // Without a slot, nothing is saved for it and the asset is asked for as it is.
        binding.textureSlot = '';
        expect((binding as any)._serializePayload()).not.toHaveProperty('textureSlot');
    });
});
