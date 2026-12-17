import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { ModelNode, URL_PART_PREFIX } from '../src/core/scene/nodes/modelNode';
import { Model } from '../src/graphics/model';
import { Material } from '../src/graphics/material';
import { Geometry } from '../src/core/geometry';
import { GLTFLoader } from '../src/graphics/utils/gltfLoader';
import { setGltfFileParser } from '../src/core/assets/gltfParser';
import { Events } from '../src/core/events/hub';
import { setDevice } from '../src/graphics/rhi/deviceHandle';

/** An object whose every property is a function giving another such object: a device nothing is drawn with. */
function anything(): any {
    return new Proxy(function () {} as any, {
        get: (_t, key) => (key === 'then' || typeof key === 'symbol' ? undefined : anything()),
        apply: () => anything(),
        construct: () => anything(),
    });
}

// A Model node that reads its model from a URL while the application runs: its file's meshes become runtime parts
// under it, never saved, and it says how the load went.

/** A .glb of `meshes` triangles, each a mesh of its own on a node of its own (no materials, no images). */
function glbOf(meshes: number): Uint8Array {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint16Array([0, 1, 2, 0]);
    const bin = new Uint8Array(positions.byteLength + indices.byteLength);
    bin.set(new Uint8Array(positions.buffer), 0);
    bin.set(new Uint8Array(indices.buffer), positions.byteLength);
    const json = {
        asset: { version: '2.0' },
        buffers: [{ byteLength: bin.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
        accessors: [
            { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
            { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
        ],
        meshes: Array.from({ length: meshes }, (_, i) => ({ name: `tri${i}`, primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] })),
        nodes: Array.from({ length: meshes }, (_, i) => ({ name: `part${i}`, mesh: i, translation: [i * 2, 0, 0] })),
        scenes: [{ nodes: Array.from({ length: meshes }, (_, i) => i) }],
        scene: 0,
    };
    let text = new TextEncoder().encode(JSON.stringify(json));
    const padJson = (4 - text.byteLength % 4) % 4;
    const jsonChunk = new Uint8Array(text.byteLength + padJson).fill(0x20);
    jsonChunk.set(text);
    const total = 12 + 8 + jsonChunk.byteLength + 8 + bin.byteLength;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
    view.setUint32(12, jsonChunk.byteLength, true); view.setUint32(16, 0x4e4f534a, true); out.set(jsonChunk, 20);
    const at = 20 + jsonChunk.byteLength;
    view.setUint32(at, bin.byteLength, true); view.setUint32(at + 4, 0x004e4942, true); out.set(bin, at + 8);
    return out;
}

function serve(files: Record<string, Uint8Array>) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const file = files[url];
        if (!file) return new Response('not here', { status: 404 });
        return new Response(file.slice(), { status: 200, headers: { 'content-length': String(file.byteLength) } });
    }));
}

const settle = async (node: ModelNode) => {
    for (let i = 0; i < 200 && (!node.urlLoad || node.urlLoad.phase === 'downloading' || node.urlLoad.phase === 'building'); i++)
        await new Promise(r => setTimeout(r, 10));
};

function urlModel(url: string): { scene: Scene; node: ModelNode } {
    const scene = new Scene();
    const node = new ModelNode('Model', new Model(new Geometry(), Material.Default()));
    node.contentSource = 'url';
    node.contentUrl = url;
    scene.root.addChild(node);
    return { scene, node };
}

beforeEach(() => { setDevice(anything()); setGltfFileParser((files, animated) => new GLTFLoader().parseDescriptorsFromFiles(files, animated)); });
afterEach(() => { vi.unstubAllGlobals(); setGltfFileParser(null); });

describe('a Model node read from a URL', () => {
    it('makes each mesh of the file a part under it, placed as the file places it, and says it loaded', async () => {
        serve({ 'https://models.test/two.glb': glbOf(2) });
        const loaded: unknown[] = [];
        const off = Events.on('content:ContentLoaded', info => { loaded.push(info); });
        try {
            const { node } = urlModel('https://models.test/two.glb');
            await settle(node);
            expect(node.urlLoad).toMatchObject({ phase: 'ready', message: null });
            expect(node.urlParts).toHaveLength(2);
            expect(node.children.filter(c => c.name.startsWith(URL_PART_PREFIX))).toHaveLength(2);
            expect(node.urlParts[0].model.geometry.vertexCount).toBe(3);
            expect([...node.urlParts[1].position]).toEqual([2, 0, 0]);
            expect(node.urlParts.every(p => p.isEditorOwned)).toBe(true);
            expect(node.contentReveal.revealed).toBe(true);
            expect(loaded[0]).toMatchObject({ event: 'ContentLoaded', node, from: 'https://models.test/two.glb', progress: 1 });
        } finally { off(); }
    });

    it('saves where its model comes from, never the parts it read', async () => {
        serve({ 'https://models.test/one.glb': glbOf(1) });
        const { node } = urlModel('https://models.test/one.glb');
        await settle(node);
        expect(node.urlParts).toHaveLength(1);
        const saved = await node.serialize();
        expect(saved.contentSource).toBe('url');
        expect(saved.contentUrl).toBe('https://models.test/one.glb');
        expect(saved.children ?? []).toHaveLength(0);
        expect(saved.model.geometry?.positions?.length ?? 0).toBe(0);
    });

    it('lets go of its parts when it leaves the scene or its address changes', async () => {
        serve({ 'https://models.test/one.glb': glbOf(1), 'https://models.test/two.glb': glbOf(2) });
        const { scene, node } = urlModel('https://models.test/one.glb');
        await settle(node);
        expect(node.urlParts).toHaveLength(1);
        node.contentUrl = 'https://models.test/two.glb';
        expect(node.urlParts).toHaveLength(0);
        await settle(node);
        expect(node.urlParts).toHaveLength(2);
        scene.root.removeChild(node);
        expect(node.urlParts).toHaveLength(0);
        expect(node.children).toHaveLength(0);
    });

    it('says why when the file cannot be read', async () => {
        serve({});
        const failed: unknown[] = [];
        const off = Events.on('content:ContentFailed', info => { failed.push(info); });
        try {
            const { node } = urlModel('https://models.test/missing.glb');
            await settle(node);
            expect(node.urlLoad).toMatchObject({ phase: 'failed' });
            expect(node.urlLoad!.message).toMatch(/HTTP 404/);
            expect(node.urlParts).toHaveLength(0);
            expect(failed).toHaveLength(1);
        } finally { off(); }
    });

    it('reads nothing while it is not in a scene', () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const node = new ModelNode('Model', new Model(new Geometry(), Material.Default()));
        node.contentSource = 'url';
        node.contentUrl = 'https://models.test/one.glb';
        expect(node.urlLoad).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });
});
