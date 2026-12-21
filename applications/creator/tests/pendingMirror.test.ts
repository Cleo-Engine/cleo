import { describe, it, expect, beforeEach, vi } from 'vitest';

// Crash recovery in the Creator (core/pendingMirror.ts): each project's latest edit is written to localStorage as it
// is made, deleted once the library holds it, and brought back by the next open when the library never got it.
// A world's painted masks have their own pending copy (world/paintStore.ts), picked by the hash the document names.

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
    removeItem: (k: string) => { m.delete(k) },
    clear: () => m.clear(),
  };
}
(globalThis as any).localStorage = memoryStorage();
(globalThis as any).sessionStorage = memoryStorage();

const mirror = await import('../src/core/pendingMirror');
const { maskSource } = await import('../src/world/paintStore');

beforeEach(() => { (globalThis as any).localStorage.clear(); });

describe('the pending mirror', () => {
  it('keeps the latest edit of an asset until it is removed', () => {
    expect(mirror.writePendingMirror('fx_1', { speed: 2 })).toBe(true);
    expect(mirror.readPendingMirror('fx_1')?.doc).toEqual({ speed: 2 });
    expect(mirror.readPendingMirror('fx_2')).toBeNull();
    mirror.removePendingMirror('fx_1');
    expect(mirror.readPendingMirror('fx_1')).toBeNull();
  });

  it('skips a document too large for localStorage, dropping an older mirror of it', () => {
    mirror.writePendingMirror('world_1', { small: true });
    expect(mirror.writePendingMirror('world_1', { big: 'x'.repeat(1_100_000) })).toBe(false);
    expect(mirror.readPendingMirror('world_1'), 'an older mirror would bring back the wrong edit').toBeNull();
  });

  it("is this page's own, and recoverable, when written here", async () => {
    mirror.writePendingMirror('motion_1', { frame: 3 });
    const found = await mirror.recoverablePendingMirror('motion_1');
    expect(found && mirror.isOwnMirror(found)).toBe(true);
  });

  it('opens with the mirror only when the library does not already hold it', () => {
    const m = { v: 1 as const, id: 'a', session: 's', at: 1, doc: { n: 2 } };
    expect(mirror.resolveMirror({ n: 1 }, m)).toBe('recover');
    expect(mirror.resolveMirror({ n: 2 }, m)).toBe('stale');
    expect(mirror.resolveMirror({ n: 2 }, null)).toBe('none');
  });

  it('a reload made on purpose brings the work back without a notice', async () => {
    const reload = vi.fn();
    (globalThis as any).location = { reload };
    mirror.reloadKeepingWork();
    expect(reload).toHaveBeenCalled();
    vi.resetModules();
    const next = await import('../src/core/pendingMirror');
    expect(next.recoveringQuietly()).toBe(true);
    vi.resetModules();
    const after = await import('../src/core/pendingMirror');
    expect(after.recoveringQuietly(), 'once: the load after that is not quiet').toBe(false);
  });
});

describe('pending masks', () => {
  it('open with the pixels the document names', () => {
    expect(maskSource('h2', 'h2', 'h2')).toBe('kept');
    expect(maskSource('h2', 'h1', 'h2')).toBe('pending');
    expect(maskSource('h2', 'h1', 'h3')).toBe('none');
    expect(maskSource('h2', null, null)).toBe('none');
  });
});
