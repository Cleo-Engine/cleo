import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  NOTICE_HISTORY_MAX, clearNotices, clearToasts, dismissToast, getNotices, getSnapshot, markNoticesRead, runToastAction, showToast,
  subscribe, subscribeNotices, toast,
} from '../src/feedback/toastStore';
import { noticeAge } from '../src/feedback/NoticesStatus';

// Toasts replaced the two window.alert() validation guards. They dismiss themselves on a timer, which is
// the whole risk surface: a timer that outlives its toast fires against an id that is gone, and a toast
// dropped by the stack cap without clearing its timer leaks one. Both are asserted here via
// vi.getTimerCount() rather than trusted.

beforeEach(() => { vi.useFakeTimers(); clearToasts(); clearNotices(); });
afterEach(() => { clearToasts(); vi.useRealTimers(); });

describe('toastStore', () => {
  it('appends a toast and dismisses it when its duration elapses', () => {
    toast.info('Saved', { duration: 1000 });
    expect(getSnapshot()).toHaveLength(1);
    expect(getSnapshot()[0].message).toBe('Saved');

    vi.advanceTimersByTime(999);
    expect(getSnapshot(), 'not yet').toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(getSnapshot()).toHaveLength(0);
    expect(vi.getTimerCount(), 'the timer is not left behind').toBe(0);
  });

  it('keeps a zero-duration toast up until the user closes it', () => {
    toast.error('Publish failed');
    vi.advanceTimersByTime(60_000);
    expect(getSnapshot(), 'an error waits for the user').toHaveLength(1);
  });

  // The reason dedupe exists: both converted call sites are validation guards on a button, so clicking
  // Add five times with nothing picked used to mean five identical dialogs.
  it('bumps a repeat rather than stacking it, and resets its clock', () => {
    toast.warning('Pick a texture for the grass billboard.', { duration: 1000 });
    vi.advanceTimersByTime(800);
    toast.warning('Pick a texture for the grass billboard.', { duration: 1000 });

    expect(getSnapshot()).toHaveLength(1);
    expect(getSnapshot()[0].count).toBe(2);

    vi.advanceTimersByTime(800);
    expect(getSnapshot(), 'the repeat restarted the clock').toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(getSnapshot()).toHaveLength(0);
  });

  it('treats a different tone or title as a different notice', () => {
    showToast({ message: 'Same words', tone: 'info' });
    showToast({ message: 'Same words', tone: 'warning' });
    showToast({ message: 'Same words', tone: 'info', title: 'Titled' });
    expect(getSnapshot()).toHaveLength(3);
  });

  it('drops the oldest past the cap without leaking its timer', () => {
    for (let i = 0; i < 7; i++) toast.info(`Notice ${i}`, { duration: 1000 });

    const live = getSnapshot();
    expect(live.length, 'capped').toBeLessThanOrEqual(4);
    expect(live[live.length - 1].message, 'the newest survives').toBe('Notice 6');
    expect(vi.getTimerCount(), 'one timer per live toast').toBe(live.length);
  });

  it('clears the pending timer when a toast is dismissed by hand', () => {
    const id = toast.info('Saved', { duration: 5000 });
    dismissToast(id);
    expect(getSnapshot()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    dismissToast(id); // already gone
    expect(getSnapshot()).toHaveLength(0);
  });

  it('clearToasts empties the stack and every timer with it', () => {
    toast.info('One', { duration: 5000 });
    toast.warning('Two', { duration: 5000 });
    clearToasts();
    expect(getSnapshot()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('notifies subscribers, and stops once unsubscribed', () => {
    let calls = 0;
    const unsubscribe = subscribe(() => { calls++; });
    toast.success('Published', { duration: 1000 });
    expect(calls).toBe(1);

    unsubscribe();
    toast.success('Published again', { duration: 1000 });
    expect(calls).toBe(1);
  });

  it('accepts a bare string, defaulting to an info notice', () => {
    showToast('Just so you know');
    expect(getSnapshot()[0].tone).toBe('info');
    expect(getSnapshot()[0].count).toBe(1);
  });

  it('replaces the snapshot array only on a real change', () => {
    toast.info('One', { duration: 5000 });
    const before = getSnapshot();
    expect(getSnapshot(), 'same array, or useSyncExternalStore spins').toBe(before);

    toast.info('Two', { duration: 5000 });
    expect(getSnapshot()).not.toBe(before);
  });

  // The recovery notice: "Discard all" runs from the toast, and answering it takes the notice down.
  it('runs an action and dismisses its toast', () => {
    const ran: string[] = [];
    const id = toast.info('Recovered unsaved changes in 2 tabs', {
      duration: 0,
      actions: [{ label: 'Show', run: () => ran.push('show') }, { label: 'Discard all', run: () => ran.push('discard') }],
    });
    expect(getSnapshot()[0].actions?.map(a => a.label)).toEqual(['Show', 'Discard all']);
    runToastAction(id, 1);
    expect(ran).toEqual(['discard']);
    expect(getSnapshot()).toHaveLength(0);
  });
});

// The bottom bar's Recent notices: what a toast said, kept after it is gone, newest first, with how many came since
// the list was last opened.
describe('the notices kept after their toast', () => {
  it('keeps a notice after its toast fades or is dismissed, newest first', () => {
    toast.info('Saved', { duration: 1000 });
    const id = toast.error('Publish failed', { title: 'Publish' });
    vi.advanceTimersByTime(1000);
    dismissToast(id);
    expect(getSnapshot()).toHaveLength(0);
    const { notices, unread } = getNotices();
    expect(notices.map(n => [n.tone, n.title, n.message])).toEqual([['error', 'Publish', 'Publish failed'], ['info', undefined, 'Saved']]);
    expect(unread).toBe(2);
    expect('actions' in notices[0], 'buttons are not kept').toBe(false);
  });

  it('counts a repeat on the same notice, moved to the top, not as a new one', () => {
    toast.warning('Pick a texture', { duration: 5000 });
    toast.info('Other', { duration: 5000 });
    vi.setSystemTime(Date.now() + 3000);
    toast.warning('Pick a texture', { duration: 5000 });
    const { notices, unread } = getNotices();
    expect(notices.map(n => [n.message, n.count])).toEqual([['Pick a texture', 2], ['Other', 1]]);
    expect(unread).toBe(2);
    expect(notices[0].at).toBeGreaterThan(notices[1].at);
  });

  it('forgets the oldest beyond its cap', () => {
    for (let i = 0; i < NOTICE_HISTORY_MAX + 5; i++) toast.info(`Notice ${i}`, { duration: 10 });
    const { notices } = getNotices();
    expect(notices).toHaveLength(NOTICE_HISTORY_MAX);
    expect(notices[0].message).toBe(`Notice ${NOTICE_HISTORY_MAX + 4}`);
  });

  it('reads and clears, telling listeners only of a change', () => {
    let calls = 0;
    const off = subscribeNotices(() => { calls++; });
    toast.info('One');
    expect(calls).toBe(1);
    markNoticesRead();
    expect(getNotices().unread).toBe(0);
    markNoticesRead();
    expect(calls, 'already read').toBe(2);
    clearNotices();
    expect(getNotices().notices).toHaveLength(0);
    clearNotices();
    expect(calls, 'already empty').toBe(3);
    off();
  });

  it('says how long ago a notice came', () => {
    const now = 10_000_000;
    expect(noticeAge(now - 5_000, now)).toBe('just now');
    expect(noticeAge(now - 4 * 60_000, now)).toBe('4 min ago');
    expect(noticeAge(now - 2 * 3_600_000, now)).toBe('2 h ago');
    expect(noticeAge(now - 3 * 86_400_000, now)).toBe('3 d ago');
  });
});