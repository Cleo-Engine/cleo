import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Scene } from '../src/core/scene/scene';
import { ElementModelNode, ELEMENT_CHUNK_PREFIX } from '../src/core/scene/nodes/elementModelNode';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { isBoundAssetTarget, BoundAssetCancelled } from '../src/core/scene/boundAsset';
import { applyBoundElements } from '../src/remote/boundElementContent';
import { setIfcFileParser } from '../src/core/assets/ifcParser';
import { setElementModelAssetResolver } from '../src/core/assets/elementModelAssets';
import { registerTemplates, clearTemplates } from '../src/core/scene/templates';
import { writeElementFile } from '../src/elements/elementFile';
import { batchesOfElementData } from '../src/elements/fromBatches';
import { batchElements } from '../src/elements/batchElements';
import { dataHub } from '../src/data/hub';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { authoring } from '../src/core/eventBus';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { anything } from './helpers/glb';
import { syntheticBuilding, syntheticElementData } from './helpers/syntheticBuilding';

// An Element Model a Data Binding shows (src/remote/boundElementContent.ts): an element file read by range, batch by
// batch; an IFC file parsed by the host; a project template. The node's own model saved, never the bound one; the
// elements' looks kept across a new model by GlobalId.

beforeAll(() => setDevice(anything()));
afterEach(() => { vi.unstubAllGlobals(); setIfcFileParser(null); setDataSourceConfig([]); });

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); };

/** A fake server holding `files`: Range requests answered with 206 (unless `ranges` is off), others with 200. */
function serve(files: Record<string, Uint8Array>, options: { ranges?: boolean; gate?: Promise<void> } = {}) {
    const requests: { url: string; range: string | null }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
        requests.push({ url, range });
        if (options.gate && requests.length > 1) await options.gate;
        const file = files[url];
        if (!file) return new Response('not here', { status: 404 });
        const m = range && options.ranges !== false ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
        if (m) {
            const start = Number(m[1]), end = Math.min(Number(m[2]), file.byteLength - 1);
            return new Response(file.slice(start, end + 1), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${file.byteLength}`, 'content-length': String(end - start + 1) } });
        }
        return new Response(file.slice(), { status: 200, headers: { 'content-length': String(file.byteLength) } });
    }));
    return requests;
}

/** A building's element file, its batches small so it has many. */
function elementFile(count: number, seed: number) {
    const data = syntheticElementData(syntheticBuilding(count, seed));
    const batches = batchElements(batchesOfElementData(data).flatMap(b => {
        // Back into pieces, one an element run, so the file is batched small.
        const pieces = [];
        for (let k = 0; k < b.ranges.length; k += 3) {
            const idx = b.indices.subarray(b.ranges[k + 1], b.ranges[k + 1] + b.ranges[k + 2]);
            let lo = Infinity, hi = -Infinity;
            for (const i of idx) { if (i < lo) lo = i; if (i > hi) hi = i; }
            pieces.push({ element: b.ranges[k], color: [0.5, 0.6, 0.7, 1] as [number, number, number, number],
                          positions: b.positions.slice(lo * 3, (hi + 1) * 3), normals: b.normals.slice(lo * 3, (hi + 1) * 3),
                          indices: Uint32Array.from(idx, i => i - lo) });
        }
        return pieces;
    }), { maxVertices: 24 * 60 });
    return { data, bytes: writeElementFile(batches, data.elements, [0, 0, 0], data.source), batches: batches.length };
}

function twin() {
    const scene = new Scene();
    const node = new ElementModelNode('Twin');
    scene.root.addChild(node);
    return { scene, node };
}

const batchCount = (node: ElementModelNode) => node.children.filter(c => c.name.startsWith(ELEMENT_CHUNK_PREFIX) && !c.name.includes('ghost')).length;

describe('an Element Model as a binding\'s target', () => {
    it('is one', () => {
        const { node } = twin();
        expect(isBoundAssetTarget(node)).toBe(true);
        expect(node.boundAssetKind).toBe('elementModel');
    });

    it('reads an element file by range, its table first, and shows it whole; its own model is what it saves', async () => {
        const own = syntheticElementData(syntheticBuilding(20, 9));
        const { node } = twin();
        node.setElementData(own);
        const file = elementFile(400, 4);
        const requests = serve({ 'https://bim.test/plant.cleoelements': file.bytes });
        await applyBoundElements(node, { asset: 'https://bim.test/plant.cleoelements' }, new AbortController().signal);
        expect(node.elementCount).toBe(400);
        expect(batchCount(node)).toBe(file.batches);
        expect(node.boundAssetState).toMatchObject({ phase: 'ready', progress: 1 });
        expect(node.contentReveal.revealed).toBe(true);
        expect(requests.every(r => r.range !== null)).toBe(true);
        // The property sets came last.
        expect(node.elementProperty(3, 'Pset_Common.Tag')).toBe(file.data.elements.properties[3]!.Pset_Common.Tag);
        const saved = (node as any)._serializePayload();
        expect(saved.elementModel.elements.globalIds).toEqual(own.elements.globalIds);
        node.clearBoundAsset();
        expect(node.elementCount).toBe(20);
        expect(node.boundAssetState).toBeNull();
    });

    it('reads a file whole from a server that will not send a range', async () => {
        const { node } = twin();
        const file = elementFile(100, 2);
        serve({ 'https://bim.test/a.cleoelements': file.bytes }, { ranges: false });
        await applyBoundElements(node, { asset: 'https://bim.test/a.cleoelements' }, new AbortController().signal);
        expect(node.elementCount).toBe(100);
    });

    it('shows a progressive file batch by batch, and keeps nothing of a cancelled one', async () => {
        const { node } = twin();
        const file = elementFile(400, 4);
        let open!: () => void;
        const gate = new Promise<void>(r => { open = r; });
        serve({ 'https://bim.test/p.cleoelements': file.bytes }, { gate });
        const abort = new AbortController();
        const added = vi.spyOn(node, 'addBoundBatch');
        const loading = applyBoundElements(node, { asset: 'https://bim.test/p.cleoelements', options: { reveal: 'progressive' } }, abort.signal);
        loading.catch(() => {});
        await flush();
        open();
        // Some batches in, the rest still coming: what has arrived shows.
        let seen = 0;
        for (let i = 0; i < 40 && seen < 2; i++) { await flush(); seen = batchCount(node); }
        await loading;
        expect(batchCount(node)).toBe(file.batches);
        // Each batch shown as it came, one at a time.
        expect(added).toHaveBeenCalledTimes(file.batches);
        expect(file.batches).toBeGreaterThan(3);
        // A second, cancelled while it reads: what it showed goes, the node's own (none) shows.
        let open2!: () => void;
        serve({ 'https://bim.test/q.cleoelements': file.bytes }, { gate: new Promise<void>(r => { open2 = r; }) });
        const again = applyBoundElements(node, { asset: 'https://bim.test/q.cleoelements', options: { reveal: 'progressive' } }, abort.signal);
        await flush();
        abort.abort();
        open2();
        await expect(again).rejects.toBeInstanceOf(BoundAssetCancelled);
        expect(node.elementCount).toBe(0);
    });

    it('keeps its elements\' looks and live values across a new model, by GlobalId', async () => {
        const { node } = twin();
        const a = elementFile(200, 4), b = elementFile(300, 4);
        serve({ 'https://bim.test/r1.cleoelements': a.bytes, 'https://bim.test/r2.cleoelements': b.bytes });
        await applyBoundElements(node, { asset: 'https://bim.test/r1.cleoelements' }, new AbortController().signal);
        const id = node.elements.globalIds[150];
        node.setColor(150, [1, 0, 0]);
        node.setVisible(151, false);
        node.setElementProperty(150, 'Work.Status', 'open');
        await applyBoundElements(node, { asset: 'https://bim.test/r2.cleoelements' }, new AbortController().signal);
        const i = node.findElement(id);
        expect(node.elementCount).toBe(300);
        expect(node.elementColor(i)).toEqual([1, 0, 0]);
        expect(node.isElementVisible(node.findElement(a.data.elements.globalIds[151]))).toBe(false);
        expect(node.elementProperty(i, 'Work.Status')).toBe('open');
    });

    it('reads an IFC file through the host\'s parser, and says so when there is none', async () => {
        const { node } = twin();
        const file = elementFile(50, 7);
        serve({ 'https://bim.test/site.ifc': new Uint8Array([73, 83, 79]) });
        await expect(applyBoundElements(node, { asset: 'https://bim.test/site.ifc' }, new AbortController().signal)).rejects.toThrow(/no IFC reader/);
        const parse = vi.fn(async () => ({ schema: 'IFC4', batches: batchesOfElementData(file.data), elements: file.data.elements, origin: [1, 2, 3] as [number, number, number] }));
        setIfcFileParser(parse);
        await applyBoundElements(node, { asset: 'https://bim.test/site.ifc' }, new AbortController().signal);
        expect(parse).toHaveBeenCalledOnce();
        expect(node.elementCount).toBe(50);
        expect(node.origin).toEqual([1, 2, 3]);
    });

    it('reads an .ifczip through the same parser, keeping its report and georeference', async () => {
        const { node } = twin();
        const file = elementFile(20, 3);
        serve({ 'https://bim.test/site.ifczip?rev=4': new Uint8Array([80, 75, 3, 4]) });
        const report = { reader: 'web-ifc', elements: 20, drawn: 20, issues: [] };
        const georef = { crs: 'EPSG:25832', eastings: 1, northings: 2, height: 0, rotation: 0, scale: 1 };
        setIfcFileParser(vi.fn(async () => ({ schema: 'IFC4', batches: batchesOfElementData(file.data), elements: file.data.elements, origin: [0, 0, 0] as [number, number, number], report, georef })));
        await applyBoundElements(node, { asset: 'https://bim.test/site.ifczip?rev=4' }, new AbortController().signal);
        expect(node.elementCount).toBe(20);
        expect(node.elementData?.source).toMatchObject({ file: expect.stringContaining('site.ifczip'), report, georef });
        expect(node.georef?.crs).toBe('EPSG:25832');
    });

    it('shows a project template\'s Element Model', async () => {
        const { node } = twin();
        const data = syntheticElementData(syntheticBuilding(30, 1));
        registerTemplates([{ id: 't1', name: 'Plant', node: { type: 'node', name: 'Plant', children: [{ type: 'elementModel', name: 'Model', elementModel: data }] } }]);
        await applyBoundElements(node, { asset: 'Plant' }, new AbortController().signal);
        expect(node.elementCount).toBe(30);
        await expect(applyBoundElements(node, { asset: 'Nope' }, new AbortController().signal)).rejects.toThrow(/no template/);
        clearTemplates();
    });

    it('shows one of the project\'s Element Model assets by id or name, read only when it is asked for', async () => {
        const { node } = twin();
        const duplex = syntheticElementData(syntheticBuilding(12, 4)), office = syntheticElementData(syntheticBuilding(18, 5));
        const library = [{ id: 'm-duplex', name: 'Duplex', data: duplex }, { id: 'm-office', name: 'Office', data: office }];
        const asked: string[] = [];
        setElementModelAssetResolver(async key => {
            asked.push(key);
            return (library.find(m => m.id === key) ?? library.find(m => m.name === key))?.data ?? null;
        });
        try {
            await applyBoundElements(node, { asset: 'Duplex' }, new AbortController().signal);
            expect(node.elementCount).toBe(12);
            expect(node.boundAssetState).toMatchObject({ phase: 'ready', asset: 'Duplex' });
            await applyBoundElements(node, { asset: 'm-office' }, new AbortController().signal);
            expect(node.elementCount).toBe(18);
            expect(batchCount(node)).toBeGreaterThan(0);
            expect(asked).toEqual(['Duplex', 'm-office']);
            await expect(applyBoundElements(node, { asset: 'Bridge' }, new AbortController().signal)).rejects.toThrow(/no template or Element Model 'Bridge'/);
            // What it saves is still none of them.
            expect((await node.serialize()).elementModel).toBeUndefined();
        } finally { setElementModelAssetResolver(null); }
    });

    it('drops an Element Model asset a newer request overtook while it was being read', async () => {
        const { node } = twin();
        let release!: () => void;
        const gate = new Promise<void>(r => { release = r; });
        setElementModelAssetResolver(async key => { if (key === 'Slow') await gate; return syntheticElementData(syntheticBuilding(key === 'Slow' ? 9 : 14, 6)); });
        try {
            const first = new AbortController();
            const slow = applyBoundElements(node, { asset: 'Slow' }, first.signal);
            first.abort();
            release();
            await expect(slow).rejects.toBeInstanceOf(BoundAssetCancelled);
            expect(node.elementCount).toBe(0);
            await applyBoundElements(node, { asset: 'Fast' }, new AbortController().signal);
            expect(node.elementCount).toBe(14);
        } finally { setElementModelAssetResolver(null); }
    });

    it('is fed by a Data Binding in asset mode, the record naming the model', async () => {
        const { node } = twin();
        const file = elementFile(80, 3);
        serve({ 'https://bim.test/rev2.cleoelements': file.bytes });
        setDataSourceConfig([{ id: 'bim', name: 'BIM', transport: 'page', key: 'site' }]);
        const binding = new DataBindingNode('Model');
        node.addChild(binding);
        Object.assign(binding, { source: 'bim', field: 'model', key: 'north', mode: 'asset' });
        dataHub().push('BIM', [{ site: 'north', model: 'https://bim.test/rev2.cleoelements' }]);
        const was = authoring.enabled;
        authoring.enabled = false;
        try {
            binding.applyAssetNow();
            for (let i = 0; i < 40 && node.boundAssetState?.phase !== 'ready'; i++) await flush();
        } finally { authoring.enabled = was; }
        expect(node.elementCount).toBe(80);
        node.removeChild(binding);
    });
});
