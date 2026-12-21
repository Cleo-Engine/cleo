// Memory an Element Model's batching needs (src/elements/batchElements.ts), measured: a reader's pieces held in a list
// to the end and then batched (how the IFC import worked), against pieces handed to an ElementBatcher, which lets
// each go once its batch holds a copy. Synthetic boxes of 24 vertices, the median of three runs: the most memory held
// once the pieces are made and once the batches are (what the garbage collector cannot take back).
//
//   node --expose-gc node_modules/vite-node/vite-node.mjs tools/elementBatchMemory.ts [elements = 200000]
import { batchElements, ElementBatcher, type ElementPiece } from '../src/elements/batchElements';

const elements = Number(process.argv.slice(2).find(a => !a.startsWith('--')) ?? 200_000);
const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) console.warn('Run with --expose-gc for steady numbers.');

function piece(e: number): ElementPiece {
    const x = (e % 500) * 2, z = Math.floor(e / 500) * 2;
    const positions = new Float32Array(24 * 3), normals = new Float32Array(24 * 3), indices = new Uint32Array(36);
    for (let v = 0; v < 24; v++) {
        positions[v * 3] = x + (v & 1); positions[v * 3 + 1] = (v >> 1) & 1; positions[v * 3 + 2] = z + ((v >> 2) & 1);
        normals[v * 3 + 1] = 1;
    }
    for (let i = 0; i < 36; i++) indices[i] = i % 24;
    return { element: e, color: [0.7, 0.7, 0.7, 1], positions, normals, indices };
}

const used = () => { const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };

function measure(run: (sample: () => void) => void): number {
    gc?.();
    const base = used();
    let peak = base;
    run(() => { const u = used(); if (u > peak) peak = u; });
    return (peak - base) / 1048576;
}

const listed = () => measure(sample => {
    const pieces: ElementPiece[] = [];
    for (let e = 0; e < elements; e++) pieces.push(piece(e));
    sample();
    const batches = batchElements(pieces);
    sample();
    void batches.length;
});

const streamed = () => measure(sample => {
    const batcher = new ElementBatcher();
    for (let e = 0; e < elements; e++) batcher.add(piece(e));
    sample();
    // Sampled as batches are built: the batcher lets pieces go along the way.
    gc?.();
    const batches = batcher.finish();
    gc?.();
    sample();
    void batches.length;
});

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const a = median([listed(), listed(), listed()]);
const b = median([streamed(), streamed(), streamed()]);
console.log(JSON.stringify({ elements, listedPeakMB: +a.toFixed(1), streamedPeakMB: +b.toFixed(1), saved: `${Math.round((1 - b / a) * 100)}%` }));
