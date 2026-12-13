// A binary min-heap of (key, item) in typed arrays, growing as needed: the priority queue the geodesic weights
// run Dijkstra on, with lazy deletion (an item may be pushed again with a smaller key; the stale entry is
// skipped when it comes off).

export class MinHeap {
  private keys: Float64Array;
  private items: Int32Array;
  size = 0;

  constructor(capacity = 1024) {
    this.keys = new Float64Array(capacity);
    this.items = new Int32Array(capacity);
  }

  clear(): void { this.size = 0; }

  push(key: number, item: number): void {
    if (this.size === this.keys.length) {
      const k = new Float64Array(this.keys.length * 2); k.set(this.keys); this.keys = k;
      const it = new Int32Array(this.items.length * 2); it.set(this.items); this.items = it;
    }
    let i = this.size++;
    const keys = this.keys, items = this.items;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p]; items[i] = items[p];
      i = p;
    }
    keys[i] = key; items[i] = item;
  }

  /** The smallest key's item, taken off; its key is in `lastKey`. -1 when empty. */
  lastKey = 0;
  pop(): number {
    if (!this.size) return -1;
    const keys = this.keys, items = this.items;
    const top = items[0];
    this.lastKey = keys[0];
    const n = --this.size;
    if (n > 0) {
      const key = keys[n], item = items[n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r] < keys[l] ? r : l;
        if (keys[c] >= key) break;
        keys[i] = keys[c]; items[i] = items[c];
        i = c;
      }
      keys[i] = key; items[i] = item;
    }
    return top;
  }
}
