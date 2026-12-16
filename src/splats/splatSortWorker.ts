// The splat sort, in a worker of its own (the host makes it: core/workerFactories.ts, name 'splatSort'): it keeps a
// copy of a capture's centres and answers each view with the back to front order (sort.ts), so a two-million-splat
// sort never holds up a frame.
//
// Messages in:  { type: 'centres', centres: Float32Array (x y z opacity), count }
//               { type: 'sort', id, eye: [x, y, z], forward: [x, y, z] }
// Message out:  { id, order: Uint32Array, ahead } (the order's buffer transferred)

import { sortScratch, sortSplats, type SortScratch } from './sort';

let centres = new Float32Array(0);
let count = 0;
let scratch: SortScratch | null = null;

const scope = self as unknown as {
    onmessage: ((e: MessageEvent) => void) | null;
    postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = (e: MessageEvent) => {
    const msg = e.data;
    if (msg?.type === 'centres') {
        centres = msg.centres;
        count = msg.count;
        if (!scratch || scratch.keys.length < count) scratch = sortScratch(count);
        return;
    }
    if (msg?.type === 'sort') {
        const order = new Uint32Array(count);
        const ahead = scratch ? sortSplats(centres, 4, count, msg.eye, msg.forward, order, scratch) : 0;
        scope.postMessage({ id: msg.id, order, ahead }, [order.buffer]);
    }
};
