// The splat sort, in a worker of its own (the host makes it: core/workerFactories.ts, name 'splatSort'): it keeps a
// copy of the centres of every node of a capture it was sent, and answers each view with the back to front order of
// the nodes drawn (sort.ts), so a two-million-splat sort never holds up a frame.
//
// Messages in:  { type: 'node', node, centres: Float32Array (x y z opacity a splat) }
//               { type: 'drop', node }          a node let go of
//               { type: 'reset' }               another capture
//               { type: 'sort', id, eye: [x, y, z], forward: [x, y, z], sets: [{ node, count, pages: Uint32Array }] }
// Message out:  { id, order: Uint32Array, count } (the order's buffer transferred)

import { sortScratch, sortSplatSets, type SortScratch, type SortSet } from './sort';

const centres = new Map<number, Float32Array>();
let scratch: SortScratch | null = null;

const scope = self as unknown as {
    onmessage: ((e: MessageEvent) => void) | null;
    postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = (e: MessageEvent) => {
    const msg = e.data;
    if (msg?.type === 'node') { centres.set(msg.node, msg.centres); return; }
    if (msg?.type === 'drop') { centres.delete(msg.node); return; }
    if (msg?.type === 'reset') { centres.clear(); return; }
    if (msg?.type === 'sort') {
        const sets: SortSet[] = [];
        let total = 0;
        for (const s of msg.sets as { node: number; count: number; pages: Uint32Array }[]) {
            const c = centres.get(s.node);
            if (!c) continue;
            sets.push({ centres: c, count: s.count, pages: s.pages });
            total += s.count;
        }
        if (!scratch || scratch.keys.length < total) scratch = sortScratch(Math.max(total, 1024));
        const order = new Uint32Array(total);
        const count = sortSplatSets(sets, msg.eye, msg.forward, order, scratch);
        scope.postMessage({ id: msg.id, order, count }, [order.buffer]);
    }
};
