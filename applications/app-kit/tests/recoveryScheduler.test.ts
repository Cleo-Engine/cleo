import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecoveryScheduler, type RecoveryClock, type RecoveryWeight } from '../src/recovery/scheduler';
import { isRecoverable } from '../src/recovery/session';

// The scheduler decides when a recovery copy of an open document is taken. Its promises: a copy waits for the
// document to settle, a document edited without pause is still copied, copies back off by what they cost,
// and a copy that lands after its document was saved or discarded is deleted again.

const clock: RecoveryClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>),
};

function harness(opts: { weight?: RecoveryWeight; cost?: number; blocked?: () => boolean } = {}) {
  const writes: string[] = [];
  const removes: string[] = [];
  let release: (() => void) | null = null;
  let hold = false;
  const scheduler = new RecoveryScheduler({
    clock,
    weightOf: () => opts.weight ?? 'light',
    blocked: opts.blocked,
    write: async key => {
      // What the copy cost: the clock moves on while it is taken.
      if (opts.cost) vi.setSystemTime(Date.now() + opts.cost);
      if (hold) await new Promise<void>(r => { release = r; });
      writes.push(key);
    },
    remove: key => { removes.push(key); },
  });
  return {
    scheduler, writes, removes,
    holdWrites: () => { hold = true; },
    releaseWrite: () => { hold = false; release?.(); },
  };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });

describe('RecoveryScheduler', () => {
  it('copies a light document once it has been quiet for 500 ms', async () => {
    const h = harness();
    h.scheduler.touch('script:a');
    await vi.advanceTimersByTimeAsync(300);
    h.scheduler.touch('script:a');
    await vi.advanceTimersByTimeAsync(400);
    expect(h.writes, 'a touch 300 ms in restarts the quiet time').toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.writes).toEqual(['script:a']);
    expect(h.scheduler.isPending('script:a')).toBe(false);
  });

  it('waits longer for a heavy document', async () => {
    const h = harness({ weight: 'heavy' });
    h.scheduler.touch('scene:main');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.writes).toEqual(['scene:main']);
  });

  it('still copies a document edited without a pause, every max-wait', async () => {
    const h = harness({ weight: 'heavy' });
    for (let t = 0; t < 16_000; t += 100) {
      h.scheduler.touch('scene:main');
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(h.writes.length, 'one copy forced at 15 s despite constant touches').toBe(1);
  });

  it('spaces copies by at least the minimum interval and by 25x their cost', async () => {
    const h = harness({ cost: 400 }); // 400 ms a copy -> 10 s apart
    h.scheduler.touch('scene:main');
    await vi.advanceTimersByTimeAsync(600);
    expect(h.writes).toHaveLength(1);
    h.scheduler.touch('scene:main');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.writes, 'not yet: the last copy cost 400 ms').toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.writes).toHaveLength(2);
  });

  it('deletes a copy that lands after its document was dropped', async () => {
    const h = harness();
    h.holdWrites();
    h.scheduler.touch('material:rock');
    await vi.advanceTimersByTimeAsync(600);
    expect(h.scheduler.isPending('material:rock'), 'being copied').toBe(true);
    void h.scheduler.drop('material:rock'); // saved while the copy was being taken
    expect(h.removes).toEqual(['material:rock']);
    h.releaseWrite();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.writes).toEqual(['material:rock']);
    expect(h.removes, 'removed again once the late copy landed').toEqual(['material:rock', 'material:rock']);
    expect(h.scheduler.pendingKeys()).toEqual([]);
  });

  it('a drop cancels a copy still waiting', async () => {
    const h = harness();
    h.scheduler.touch('material:rock');
    void h.scheduler.drop('material:rock');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.writes).toEqual([]);
  });

  it('waits while blocked, then copies', async () => {
    let blocked = true;
    const h = harness({ blocked: () => blocked });
    h.scheduler.touch('scene:main');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(h.writes).toEqual([]);
    blocked = false;
    await vi.advanceTimersByTimeAsync(500);
    expect(h.writes).toEqual(['scene:main']);
  });

  it('flushAll copies every waiting document at once, even when blocked', async () => {
    const h = harness({ blocked: () => true, weight: 'heavy' });
    h.scheduler.touch('scene:main');
    h.scheduler.touch('script:a');
    await h.scheduler.flushAll();
    expect([...h.writes].sort()).toEqual(['scene:main', 'script:a']);
    expect(h.scheduler.pendingKeys()).toEqual([]);
  });

  it('a failed copy is reported and tried again at the next touch', async () => {
    const errors: string[] = [];
    let fail = true;
    const writes: string[] = [];
    const scheduler = new RecoveryScheduler({
      clock, weightOf: () => 'light',
      write: key => { if (fail) throw new Error('nope'); writes.push(key); },
      remove: () => {},
      onError: key => errors.push(key),
    });
    scheduler.touch('a');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(errors).toEqual(['a']);
    fail = false;
    scheduler.touch('a');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writes).toEqual(['a']);
  });
});

describe('isRecoverable', () => {
  it("brings back this page's own copies and those of pages that are gone, never a live page's", () => {
    const live = new Set(['me', 'other']);
    expect(isRecoverable('me', 'me', live)).toBe(true);
    expect(isRecoverable('gone', 'me', live)).toBe(true);
    expect(isRecoverable('other', 'me', live)).toBe(false);
    expect(isRecoverable('other', 'me', null), 'no Locks API: anything not ours').toBe(true);
  });
});
