// Element Models at scale, on the CPU (docs/design/element-models-at-scale.md): several synthetic buildings
// (tests/helpers/syntheticBuilding.ts) loaded into Element Model nodes, then timed through what a digital twin does
// to them — a heat map over part or all of their elements, hiding a share as ghosts, and a Data Binding colouring
// them from a live source at 10k records a second. Reports the draw calls each pass would make, as the renderer
// counts them: one per draw range of each visible batch, and what the models hold: the heap they took and their
// batches' GPU buffers (ElementModelNode.gpuBytes).
//
//   npx vite-node tools/elementBench.ts [configs = 1x25000,4x25000,8x25000,1x100000,4x100000] [--json] [--by-colour] [--segments 4]
//   npx vite-node --config applications/studio/vitest.config.ts tools/elementBench.ts --model <files> [--json]
//
// A synthetic box has 150 vertices (--segments 4: each face cut into 4 x 4), about what an IFC element has; --segments 1
// is the 24-vertex box the numbers before were measured on. --model measures real models instead, each on its own:
// .cleoelements, .model (a project folder's model asset, an example's) or .ifc files, or folders of them, comma-separated
// (tools/elementSmoke/models.ts), and also reports what a project folder saves for each.
//
// Nothing is rendered: no device is needed, and the numbers are the CPU's alone (tools/elementSmoke.mjs measures frames).
import { Scene } from '../src/core/scene/scene';
import { ElementModelNode, ELEMENT_CHUNK_PREFIX } from '../src/core/scene/nodes/elementModelNode';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { dataHub } from '../src/data/hub';
import { parseMapping } from '../src/data/mapping';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { syntheticBuilding, syntheticElementData, syntheticElementDataByColor } from '../tests/helpers/syntheticBuilding';
import type { ElementModelData } from '../src/elements/elementData';
import { batchVertexCount } from '../src/elements/batchGeometry';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { anything } from '../tests/helpers/glb';

// Meshes are made, never uploaded: a stand-in device takes whatever they ask.
setDevice(anything());

const args = process.argv.slice(2);
const json = args.includes('--json');
// --by-colour: batch as the import did before batches were made by place.
const byColor = args.includes('--by-colour');
const option = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const segments = Number(option('--segments') ?? 4);
const modelArg = option('--model');
const valued = new Set([args.indexOf('--segments') + 1, args.indexOf('--model') + 1].filter(i => i > 0));
const configs = (args.find((a, i) => !a.startsWith('--') && !valued.has(i)) ?? '1x25000,4x25000,8x25000,1x100000,4x100000')
    .split(',').map(c => c.split('x').map(Number) as [number, number]);

const now = () => performance.now();
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

function random(seed: number): () => number {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** Draw calls a pass makes for these nodes: one per range of each visible batch, one for a whole-buffer batch. */
function draws(nodes: ElementModelNode[]): { solid: number; ghost: number; batches: number } {
    let solid = 0, ghost = 0, batches = 0;
    for (const n of nodes) for (const c of n.children) {
        if (!(c instanceof ModelNode) || !c.name.startsWith(ELEMENT_CHUNK_PREFIX) || !c.visible) continue;
        const m = c.model;
        const count = m.hasSubmeshes ? m.submeshes.length : 1;
        if (c.name.includes('ghost')) ghost += count;
        else { solid += count; batches++; }
    }
    return { solid, ghost, batches };
}

/** Time `run` (after `prepare`) `times` times; the median in ms. */
function timed(times: number, prepare: (i: number) => void, run: () => void): number {
    const out: number[] = [];
    for (let i = 0; i < times; i++) {
        prepare(i);
        const t = now();
        run();
        out.push(now() - t);
    }
    return median(out);
}

// The heap a model takes is only measured after a collection: run with --expose-gc (NODE_OPTIONS) for it, else it is left out.
const gc = (globalThis as { gc?: () => void }).gc;
// The JavaScript heap and the typed arrays' memory outside it (a model's vertices are typed arrays).
// Collected a few times, a task apart: an array's memory, and what a WeakRef was last read for, goes only after the task.
const heap = async () => {
    for (let i = 0; gc && i < 4; i++) { gc(); await new Promise(done => setTimeout(done, 20)); }
    const m = process.memoryUsage();
    return m.heapUsed + m.arrayBuffers;
};

interface Result {
    name: string; nodes: number; elements: number; batches: number; vertices: number; triangles: number;
    buildMs: number; heapPerElementB: number; heapMB: number; gpuMB: number;
    /** A real model's: its file, and what a project folder saves for it (tools/elementSmoke/models.ts). */
    file?: { MB: number; savedMB: number; savedJsonMB: number; readS: number };
    heat: { share: number; applyMs: number; solidDraws: number }[];
    ghostHide: { applyMs: number; solidDraws: number; ghostDraws: number };
    binding: { recordsPerFrame: number; frameMs: number; worstMs: number; solidDraws: number; uploadKBPerFrame: number };
}

/** `nodeCount` synthetic buildings of `perNode` elements each, made one at a time as `run` builds them. */
function synthetic(nodeCount: number, perNode: number): () => Iterable<ElementModelData> {
    return function* () {
        for (let n = 0; n < nodeCount; n++) {
            const building = syntheticBuilding(perNode, n + 1, [n * 140, 0, 0]);
            yield byColor ? syntheticElementDataByColor(building) : syntheticElementData(building, { segments });
        }
    };
}

/** `from`: the heap before the models were read, for models read ahead (a real model's file); else measured here. */
async function run(name: string, models: () => Iterable<ElementModelData>, from?: number): Promise<Result> {
    const before = from ?? await heap();
    const scene = new Scene();
    const t0 = now();
    const nodes: ElementModelNode[] = [];
    let vertices = 0, triangles = 0;
    for (const data of models()) {
        for (const m of data.models) { vertices += batchVertexCount(m.geometry); triangles += m.geometry.indices.length / 3; }
        const node = new ElementModelNode(`Building ${nodes.length}`);
        node.setElementData(data);
        scene.root.addChild(node);
        node.applyLooks();
        nodes.push(node);
    }
    const buildMs = now() - t0;
    const nodeCount = nodes.length;
    const total = nodes.reduce((n, node) => n + node.elementCount, 0);
    const perNode = Math.max(1, Math.round(total / Math.max(1, nodeCount)));
    const heapBytes = gc ? await heap() - before : NaN;
    const heapPerElementB = Math.round(heapBytes / Math.max(1, total));
    const gpuBytes = nodes.reduce((n, node) => n + node.gpuBytes, 0);
    const r = random(42);
    const color = () => [r(), r(), r()];

    const heat = [0.01, 0.1, 1].map(share => {
        const applyMs = timed(5, () => {
            for (const node of nodes) {
                node.clearLooks();
                node.applyLooks();
                const count = node.elementCount;
                const k = Math.max(1, Math.round(count * share));
                for (let j = 0; j < k; j++) node.setColor(Math.floor(r() * count), color());
            }
        }, () => { for (const node of nodes) node.applyLooks(); });
        return { share, applyMs, solidDraws: draws(nodes).solid };
    });

    // A tenth hidden, drawn as ghosts.
    const ghostMs = timed(5, () => {
        for (const node of nodes) {
            node.clearLooks();
            node.ghostHidden = true;
            node.applyLooks();
            for (let j = 0; j < node.elementCount / 10; j++) node.setVisible(Math.floor(r() * node.elementCount), false);
        }
    }, () => { for (const node of nodes) node.applyLooks(); });
    const ghostDraws = draws(nodes);
    for (const node of nodes) { node.clearLooks(); node.ghostHidden = false; node.applyLooks(); }

    // A Data Binding a building, matching by GlobalId, colouring off a gradient; 10k records a second at 60 frames a second.
    setDataSourceConfig([{ id: 'twin', name: 'Twin', transport: 'page', key: 'id' }]);
    for (const node of nodes) {
        const binding = new DataBindingNode('Temperatures');
        node.addChild(binding);
        Object.assign(binding, {
            source: 'twin', field: 'temp', target: 'match', matchIn: 'elements', matchBy: 'globalId', property: 'color',
            mapping: parseMapping({ kind: 'gradient', inMin: 15, inMax: 30 }),
        });
    }
    const bindings = nodes.map(n => n.children.find(c => c instanceof DataBindingNode) as DataBindingNode);
    const ids = nodes.flatMap(n => n.elements.globalIds);
    const perFrame = Math.round(10_000 / 60);
    const frame = () => {
        const records = Array.from({ length: perFrame }, () => ({ id: ids[Math.floor(r() * total)], temp: 15 + 15 * r() }));
        dataHub().push('Twin', records);
        for (const b of bindings) b.applyNow(1 / 60);
        for (const node of nodes) node.applyLooks();
    };
    // Warm up: the bindings find their elements, and every element has a reading.
    dataHub().push('Twin', ids.map(id => ({ id, temp: 15 + 15 * r() })));
    for (const b of bindings) b.applyNow(1 / 60);
    for (const node of nodes) node.applyLooks();
    const uploaded = () => nodes.reduce((n, node) => n + ((node as { elementStateBytesUploaded?: number }).elementStateBytesUploaded ?? 0), 0);
    const flush = () => { for (const n of nodes) for (const c of n.children) (c as ModelNode).model?.elementDraw?.states.buffer(); };
    flush();
    const uploadedBefore = uploaded();
    const frames: number[] = [];
    for (let i = 0; i < 60; i++) { const t = now(); frame(); flush(); frames.push(now() - t); }
    const uploadKBPerFrame = +((uploaded() - uploadedBefore) / 60 / 1024).toFixed(1);
    setDataSourceConfig([]);
    for (const node of nodes) scene.root.removeChild(node);

    return {
        name, nodes: nodeCount, elements: perNode, batches: draws(nodes).batches, vertices, triangles,
        buildMs: Math.round(buildMs), heapPerElementB, heapMB: +(heapBytes / 1e6).toFixed(1), gpuMB: +(gpuBytes / 1e6).toFixed(1),
        heat: heat.map(h => ({ ...h, applyMs: +h.applyMs.toFixed(2) })),
        ghostHide: { applyMs: +ghostMs.toFixed(2), solidDraws: ghostDraws.solid, ghostDraws: ghostDraws.ghost },
        binding: { recordsPerFrame: perFrame, frameMs: +median(frames).toFixed(2), worstMs: +Math.max(...frames).toFixed(2), solidDraws: draws(nodes).solid, uploadKBPerFrame },
    };
}

const results: Result[] = [];
const runs: { name: string; models: () => Iterable<ElementModelData> }[] = [];
if (modelArg) {
    // Studio's folder codec and IFC reader: this needs Studio's aliases (--config applications/studio/vitest.config.ts).
    const { loadElementModel, modelFiles } = await import('./elementSmoke/models');
    for (const file of modelFiles(modelArg)) {
        // Each model is read, measured and let go of before the next one is read.
        const before = await heap();
        const loaded = await loadElementModel(file);
        const MB = (b: number) => +(b / 1e6).toFixed(2);
        const res = await run(loaded.name, () => [loaded.data], before);
        results.push({ ...res, file: { MB: MB(loaded.fileBytes), savedMB: MB(loaded.savedBytes), savedJsonMB: MB(loaded.savedJsonBytes), readS: +loaded.readS.toFixed(2) } });
    }
} else {
    for (const [n, e] of configs) runs.push({ name: `${n} x ${e.toLocaleString()} elements`, models: synthetic(n, e) });
}
for (const { name, models } of runs) results.push(await run(name, models));
for (const res of results) {
    const { name, file } = res;
    if (!json) {
        const heapText = gc ? `${res.heapMB} MB heap (~${res.heapPerElementB} B an element)` : 'heap not measured (NODE_OPTIONS=--expose-gc)';
        console.log(`${name}: ${res.batches} batches, ${(res.vertices / 1e6).toFixed(2)}M vertices, ${(res.triangles / 1e6).toFixed(2)}M triangles, built in ${res.buildMs} ms, ${heapText}, ${res.gpuMB} MB of GPU buffers`);
        if (file) console.log(`  file ${file.MB} MB, read in ${file.readS} s; a project folder saves ${file.savedMB} MB (${file.savedJsonMB} MB of it JSON)`);
        for (const h of res.heat) console.log(`  heat map over ${h.share * 100}%: looks applied in ${h.applyMs} ms, ${h.solidDraws} draws a pass`);
        console.log(`  10% hidden as ghosts: ${res.ghostHide.applyMs} ms, ${res.ghostHide.solidDraws} solid + ${res.ghostHide.ghostDraws} ghost draws`);
        console.log(`  binding, ${res.binding.recordsPerFrame} records a frame: ${res.binding.frameMs} ms a frame (worst ${res.binding.worstMs}), ${res.binding.solidDraws} draws a pass, ${res.binding.uploadKBPerFrame} KB of element states uploaded a frame`);
    }
}
if (json) console.log('BENCH ' + JSON.stringify(results));
