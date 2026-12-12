import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jobCard } from '../src/feedback/jobCard';
import { cancelTask, dismissTask, getSnapshot, startTask, type Task } from '../src/feedback/progressStore';

// A job the Creator runs (a bake, an export, a preview) gets one card in the progress popup: only once it has run
// for a moment, following its fraction, gone on its own when it finishes and kept when it fails or is cancelled.
// These run against the real progress store, which is what the popup renders.

const card = (): Task | undefined => getSnapshot()[getSnapshot().length - 1];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  for (const t of getSnapshot()) dismissTask(t.id);
  vi.useRealTimers();
});

describe('a job card', () => {
  it('opens only once the job has run for its delay, with what it has reported meanwhile', () => {
    const job = jobCard({ title: 'Baking the flipbook', delayMs: 400 });
    job.progress(0.25, 'Frame 3 of 12');
    vi.advanceTimersByTime(399);
    expect(job.open).toBe(false);
    expect(getSnapshot()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(job.open).toBe(true);
    expect(card()?.title).toBe('Baking the flipbook');
    expect(card()?.steps[0]).toMatchObject({ status: 'running', progress: 0.25, detail: 'Frame 3 of 12' });
  });

  it('never opens for a job done within its delay', () => {
    const job = jobCard({ title: 'Exporting' });
    job.progress(0.5);
    job.done();
    vi.advanceTimersByTime(5000);
    expect(getSnapshot()).toHaveLength(0);
  });

  it('follows the fraction, then says it finished and goes away on its own', () => {
    const job = jobCard({ title: 'Exporting', delayMs: 0 });
    job.progress(0.6, 'Writing files');
    expect(card()?.steps[0]).toMatchObject({ progress: 0.6, detail: 'Writing files' });
    job.done();
    expect(card()?.running).toBe(false);
    expect(card()?.steps[0].status).toBe('done');
    vi.advanceTimersByTime(2000);
    expect(getSnapshot()).toHaveLength(0);
  });

  it('opens at once on a failure and stays with the message', () => {
    const job = jobCard({ title: 'Generating the world' });
    job.failed('Out of memory');
    expect(card()?.steps[0]).toMatchObject({ status: 'failed', error: 'Out of memory', detail: 'Out of memory' });
    vi.advanceTimersByTime(5000);
    expect(getSnapshot()).toHaveLength(1);
  });

  it('stays up as cancelled, and its Cancel reaches the job', () => {
    const onCancel = vi.fn();
    const job = jobCard({ title: 'Reading the face', delayMs: 0, onCancel });
    expect(card()?.cancellable).toBe(true);
    cancelTask(card()!.id);
    expect(onCancel).toHaveBeenCalledTimes(1);
    job.cancelled();
    expect(card()?.steps[0].status).toBe('skipped');
    vi.advanceTimersByTime(5000);
    expect(getSnapshot()).toHaveLength(1);
  });

  it('has no Cancel when the job cannot be stopped', () => {
    jobCard({ title: 'Opening the reference clip', delayMs: 0, indeterminate: true });
    expect(card()?.cancellable).toBe(false);
    expect(card()?.indeterminate).toBe(true);
  });

  it('is taken over by a restarted job: one card, its title, from the start', () => {
    const job = jobCard({ title: 'Updating the preview', delayMs: 0 });
    job.progress(0.8, 'Erosion');
    job.restart('Saving the world to the library', 'Starting');
    expect(getSnapshot()).toHaveLength(1);
    expect(card()?.title).toBe('Saving the world to the library');
    expect(card()?.steps[0]).toMatchObject({ progress: 0, detail: 'Starting', name: 'Saving the world to the library' });
  });

  it('goes without a word when dismissed, and ignores what is reported after it ended', () => {
    const job = jobCard({ title: 'Opening the reference clip', delayMs: 0 });
    job.dismiss();
    expect(getSnapshot()).toHaveLength(0);
    job.progress(0.5);
    job.failed('late');
    expect(getSnapshot()).toHaveLength(0);
  });

  it('does not republish the store for a report that changes nothing on the card', () => {
    const start = vi.fn(startTask);
    const job = jobCard({ title: 'Baking', delayMs: 0, start });
    const handle = start.mock.results[0].value;
    const setStep = vi.spyOn(handle, 'setStep');
    job.progress(0.501, 'Frame 6');
    job.progress(0.502, 'Frame 6');
    expect(setStep).toHaveBeenCalledTimes(1);
    job.progress(0.6, 'Frame 6');
    expect(setStep).toHaveBeenCalledTimes(2);
  });
});
