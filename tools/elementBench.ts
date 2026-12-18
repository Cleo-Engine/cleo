// Element Models at scale, on the CPU (docs/design/element-models-at-scale.md): several synthetic buildings
// (tests/helpers/syntheticBuilding.ts) loaded into Element Model nodes, then timed through what a digital twin does
// to them — a heat map over part or all of their elements, hiding a share as ghosts, and a Data Binding colouring
// them from a live source at 10k records a second. Reports the draw calls each pass would make, as the renderer
// counts them: one per draw range of each visible batch.
//
//   npx vite-node tools/elementBench.ts [configs = 1x25000,4x25000,8x25000,1x100000,4x100000] [--json] [--by-colour]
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
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { anything } from '../tests/helpers/glb';

// Meshes are made, never uploaded: a stand-in device takes whatever they ask.
setDevice(anything());

const args = process.argv.slice(2);
const json = args.includes('--json');
// --by-colour: batch as the import did before batches were made by place.
const byColor = args.includes('--by-colour');
const configs = (args.find(a => !a.startsWith('--')) ?? '1x25000,4x25000,8x25000,1x100000,4x100000')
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

const heap = () => { (globalThis as { gc?: () => void }).gc?.(); return process.memoryUsage().heapUsed; };

interface Result {
    nodes: number; elements: number; batches: number; vertices: number;
    buildMs: number; heapPerElementB: number;
    heat: { share: number; applyMs: number; solidDraws: number }[];
    ghostHide: { applyMs: number; solidDraws: number; ghostDraws: number };
    binding: { recordsPerFrame: number; frameMs: number; worstMs: number; solidDraws: number; uploadKBPerFrame: number };
}

function run(nodeCount: number, perNode: number): Result {
    const scene = new Scene();
    const before = heap();
    const t0 = now();
    const nodes: ElementModelNode[] = [];
    let vertices = 0;
    for (let n = 0; n < nodeCount; n++) {
        const building = syntheticBuilding(perNode, n + 1, [n * 140, 0, 0]);
        const data = byColor ? syntheticElementDataByColor(building) : syntheticElementData(building);
        for (const m of data.models) vertices += m.geometry.positions.length / 3;
        const node = new ElementModelNode(`Building ${n}`);
        node.setElementData(data);
        scene.root.addChild(node);
        node.applyLooks();
        nodes.push(node);
    }
    const buildMs = now() - t0;
    const heapPerElementB = Math.round((heap() - before) / (nodeCount * perNode));
    const r = random(42);
    const color = () => [r(), r(), r()];
    const total = nodeCount * perNode;

    const heat = [0.01, 0.1, 1].map(share => {
        const applyMs = timed(5, () => {
            for (const node of nodes) {
                node.clearLooks();
                node.applyLooks();
                const k = Math.max(1, Math.round(perNode * share));
                for (let j = 0; j < k; j++) node.setColor(Math.floor(r() * perNode), color());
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
            for (let j = 0; j < perNode / 10; j++) node.setVisible(Math.floor(r() * perNode), false);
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
        nodes: nodeCount, elements: perNode, batches: draws(nodes).batches, vertices,
        buildMs: Math.round(buildMs), heapPerElementB,
        heat: heat.map(h => ({ ...h, applyMs: +h.applyMs.toFixed(2) })),
        ghostHide: { applyMs: +ghostMs.toFixed(2), solidDraws: ghostDraws.solid, ghostDraws: ghostDraws.ghost },
        binding: { recordsPerFrame: perFrame, frameMs: +median(frames).toFixed(2), worstMs: +Math.max(...frames).toFixed(2), solidDraws: draws(nodes).solid, uploadKBPerFrame },
    };
}

const results: Result[] = [];
for (const [n, e] of configs) {
    const res = run(n, e);
    results.push(res);
    if (!json) {
        console.log(`${n} x ${e.toLocaleString()} elements: ${res.batches} batches, ${(res.vertices / 1e6).toFixed(1)}M vertices, built in ${res.buildMs} ms, ~${res.heapPerElementB} B heap an element`);
        for (const h of res.heat) console.log(`  heat map over ${h.share * 100}%: looks applied in ${h.applyMs} ms, ${h.solidDraws} draws a pass`);
        console.log(`  10% hidden as ghosts: ${res.ghostHide.applyMs} ms, ${res.ghostHide.solidDraws} solid + ${res.ghostHide.ghostDraws} ghost draws`);
        console.log(`  binding, ${res.binding.recordsPerFrame} records a frame: ${res.binding.frameMs} ms a frame (worst ${res.binding.worstMs}), ${res.binding.solidDraws} draws a pass, ${res.binding.uploadKBPerFrame} KB of element states uploaded a frame`);
    }
}
if (json) console.log('BENCH ' + JSON.stringify(results));
