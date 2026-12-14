import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dismissTask, getSnapshot, minimizeTask, resetMinimizedGroups, restoreTask, setAllMinimized, startTask, subscribe,
} from '../src/feedback/progressStore';
import { tasksSummary } from '../src/feedback/TasksStatus';

// A progress card can be minimized into the bottom bar and brought back from it. The work goes on either way: a card
// finished while minimized still goes away on its own, and one that failed stays (in the bar) until it is seen. Work
// that comes back on its own (a group: the engine's shader builds) starts minimized once one of its cards was.

const task = (id: string) => getSnapshot().find(t => t.id === id);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  for (const t of getSnapshot()) dismissTask(t.id);
  resetMinimizedGroups();
  vi.useRealTimers();
});

describe('minimizing a progress card', () => {
  it('puts it away and brings it back, publishing only on a change', () => {
    const h = startTask({ title: 'Baking water flow', steps: ['Water'] });
    let publishes = 0;
    const off = subscribe(() => { publishes++; });
    expect(task(h.id)?.minimized).toBe(false);

    minimizeTask(h.id);
    expect(task(h.id)?.minimized).toBe(true);
    minimizeTask(h.id);
    expect(publishes, 'minimizing twice changes nothing').toBe(1);

    restoreTask(h.id);
    expect(task(h.id)?.minimized).toBe(false);
    restoreTask(h.id);
    expect(publishes).toBe(2);
    off();
  });

  it('keeps the work going: a finished one still goes away on its own, a failed one stays', () => {
    const ok = startTask({ title: 'Export', steps: ['Export'] });
    const bad = startTask({ title: 'Import', steps: ['crate.fbx'] });
    minimizeTask(ok.id);
    minimizeTask(bad.id);
    ok.setStep(0, { status: 'done' });
    ok.finish();
    bad.setStep(0, { status: 'failed', error: 'Unreadable' });
    bad.finish();
    vi.advanceTimersByTime(2000);
    expect(task(ok.id)).toBeUndefined();
    expect(task(bad.id)).toMatchObject({ minimized: true, running: false });
  });

  it('minimizes or restores every card at once', () => {
    const a = startTask({ title: 'A', steps: ['a'] });
    startTask({ title: 'B', steps: ['b'] });
    minimizeTask(a.id);
    let publishes = 0;
    const off = subscribe(() => { publishes++; });
    setAllMinimized(true);
    expect(getSnapshot().map(t => t.minimized)).toEqual([true, true]);
    expect(publishes, 'one publish for all of them').toBe(1);
    setAllMinimized(true);
    expect(publishes, 'nothing to change').toBe(1);
    setAllMinimized(false);
    expect(getSnapshot().map(t => t.minimized)).toEqual([false, false]);
    off();
  });
});

describe('work that comes back on its own', () => {
  it('starts minimized once a card of its group was, until one is restored', () => {
    const first = startTask({ title: 'Compiling shaders', steps: [], group: 'Compiling shaders' });
    expect(task(first.id)?.minimized).toBe(false);
    minimizeTask(first.id);
    first.finish();
    vi.advanceTimersByTime(2000);

    const second = startTask({ title: 'Compiling shaders', steps: [], group: 'Compiling shaders' });
    expect(task(second.id)?.minimized, 'the group was put away').toBe(true);
    // Another group, and work the user starts (no group), are not affected.
    expect(task(startTask({ title: 'Capturing GI', steps: [], group: 'Capturing GI' }).id)?.minimized).toBe(false);
    expect(task(startTask({ title: 'Compiling shaders', steps: [] }).id)?.minimized).toBe(false);

    restoreTask(second.id);
    const third = startTask({ title: 'Compiling shaders', steps: [], group: 'Compiling shaders' });
    expect(task(third.id)?.minimized, 'restored: its cards open again').toBe(false);
  });

  it('remembers every group the bar minimizes or restores at once', () => {
    startTask({ title: 'Capturing GI', steps: [], group: 'gi' });
    setAllMinimized(true);
    expect(task(startTask({ title: 'Capturing GI', steps: [], group: 'gi' }).id)?.minimized).toBe(true);
    setAllMinimized(false);
    expect(task(startTask({ title: 'Capturing GI', steps: [], group: 'gi' }).id)?.minimized).toBe(false);
  });
});

describe("the bottom bar's Tasks item", () => {
  it('says nothing with no work', () => {
    expect(tasksSummary([])).toBeNull();
  });

  it("shows one task's title and how far it is", () => {
    const h = startTask({ title: 'Publishing web build', steps: ['Pack', 'Write'] });
    h.setStep(0, { status: 'done' });
    expect(tasksSummary(getSnapshot())).toMatchObject({ label: 'Publishing web build', fraction: 0.5, running: true, failed: false, minimized: 0 });
  });

  it('counts several, averages the measured ones and leaves out a moving bar', () => {
    startTask({ title: 'Compiling shaders', steps: [], indeterminate: true });
    const h = startTask({ title: 'Import', steps: ['a', 'b', 'c', 'd'] });
    h.setStep(0, { status: 'done' });
    expect(tasksSummary(getSnapshot())).toMatchObject({ label: '2 tasks', fraction: 0.25, running: true });
    const only = getSnapshot().filter(t => t.indeterminate);
    expect(tasksSummary(only)?.fraction, 'nothing to measure').toBeNull();
  });

  it('marks a minimized card that failed or was cancelled', () => {
    const failed = startTask({ title: 'Import', steps: ['crate.fbx'] });
    failed.setStep(0, { status: 'failed', error: 'Unreadable' });
    failed.finish();
    expect(tasksSummary(getSnapshot())).toMatchObject({ failed: true, minimizedFailed: false, running: false });
    minimizeTask(failed.id);
    expect(tasksSummary(getSnapshot())).toMatchObject({ minimized: 1, minimizedFailed: true });
    dismissTask(failed.id);

    const cancelled = startTask({ title: 'Bake', steps: ['Bake'] });
    cancelled.setStep(0, { status: 'skipped' });
    cancelled.finish();
    minimizeTask(cancelled.id);
    expect(tasksSummary(getSnapshot())).toMatchObject({ failed: false, minimizedFailed: true });
  });
});
