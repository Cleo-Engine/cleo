import { useCallback, useRef, useState } from 'react';
import { jobCard, type JobCard } from '@cleo/app-kit/feedback/jobCard';
import { GenerationCancelled, type GenerateContext } from './generator';

export interface GenerationStatus {
  running: boolean;
  fraction: number;
  label: string;
}

export interface GenerationOptions {
  /** What the progress popup's card says the job is ("Baking the flipbook"); a run can name its own. */
  title: string;
  /** No fraction to show: the card's bar moves instead of filling. */
  indeterminate?: boolean;
}

/** A card and the run that reports to it now (a run that restarts another takes its card over). */
interface CardSlot {
  job: JobCard;
  owner: object;
}

/**
 * Run one generation at a time with progress and cancellation, reported in the progress popup (app-kit
 * ProgressWindow, as in Studio): a run that takes more than a moment gets a card with its bar, what it is doing and
 * a Cancel; a failure gets one that stays with the message. Starting a new run cancels the one in flight (the live
 * preview restarts on every parameter change) and takes its card over, so a run of restarts keeps one card; a
 * cancelled run's result is dropped. A run cancelled from its card keeps that card to end it, and the next run gets
 * a new one.
 */
export function useGeneration(options: GenerationOptions) {
  const [status, setStatus] = useState<GenerationStatus>({ running: false, fraction: 0, label: '' });
  const current = useRef<{ cancelled: boolean } | null>(null);
  const card = useRef<CardSlot | null>(null);
  const defaults = useRef(options);
  defaults.current = options;

  const cancel = useCallback(() => {
    if (!current.current) return;
    current.current.cancelled = true;
    card.current = null;
  }, []);

  const run = useCallback(async <T>(work: (ctx: GenerateContext) => Promise<T>, opts: { title?: string } = {}): Promise<T | null> => {
    if (current.current) current.current.cancelled = true;
    const token = { cancelled: false };
    current.current = token;
    const title = opts.title ?? defaults.current.title;
    if (card.current) {
      card.current.owner = token;
      card.current.job.restart(title, 'Starting');
    } else {
      card.current = { job: jobCard({ title, indeterminate: defaults.current.indeterminate, onCancel: cancel }), owner: token };
    }
    const slot = card.current;
    setStatus({ running: true, fraction: 0, label: 'Starting' });
    const ctx: GenerateContext = {
      progress: (fraction, label) => {
        if (token.cancelled) return;
        setStatus({ running: true, fraction, label: label ?? '' });
        slot.job.progress(fraction, label);
      },
      get cancelled() { return token.cancelled; },
    };
    let failure: string | null = null;
    let out: T | null = null;
    try {
      out = await work(ctx);
    } catch (e) {
      if (!(e instanceof GenerationCancelled)) {
        console.error(e);
        failure = String((e as Error)?.message ?? e);
      }
    } finally {
      if (current.current === token) {
        current.current = null;
        setStatus({ running: false, fraction: 1, label: '' });
      }
      // The card is this run's to end unless another run has taken it over.
      if (slot.owner === token) {
        if (card.current === slot) card.current = null;
        if (failure !== null) slot.job.failed(failure);
        else if (token.cancelled) slot.job.cancelled();
        else slot.job.done();
      }
    }
    return token.cancelled || failure !== null ? null : out;
  }, [cancel]);

  return { status, run, cancel };
}
