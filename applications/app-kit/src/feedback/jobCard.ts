import { dismissTask, startTask, type StartTaskOptions, type TaskHandle } from './progressStore';

// One job's card in the progress popup (ProgressWindow), for work an app RUNS: a bake, an export, a preview being
// generated, a clip being read. A single step whose bar follows the job's fraction and whose line shows what it is
// doing now. The card opens only once the job has run for `delayMs`, so a job done in a blink never flashes one up;
// a failure opens it at once. Finished, it says so and goes away on its own; cancelled or failed, it stays until
// dismissed, as every card in the popup does. Work Studio only WATCHES (the engine's bakes and shader builds) has
// its own helper there, DelayedTask.

export interface JobCardOptions {
  title: string;
  /** How long the job must run before its card opens (default 400 ms). 0 opens it at once. */
  delayMs?: number;
  /** No fraction to show: the card's bar moves instead of filling. */
  indeterminate?: boolean;
  /** The card's Cancel. Without it the card has none. */
  onCancel?: () => void;
  /** Injected by the tests. */
  start?: (options: StartTaskOptions) => TaskHandle;
  dismiss?: (id: string) => void;
}

export interface JobCard {
  /** Whether the card is up. */
  readonly open: boolean;
  /** How far the job has got, 0..1, and what it is doing now. */
  progress(fraction: number, detail?: string): void;
  /** Another job takes the card over (a preview restarted): its title, from the start again. */
  restart(title: string, detail?: string): void;
  /** Finished: an open card says so (with `detail`, a summary, if given) and goes away on its own. */
  done(detail?: string): void;
  /** Stopped: an open card stays up as cancelled. */
  cancelled(detail?: string): void;
  /** Failed: the card opens if it was not up, and stays with the message. */
  failed(message: string): void;
  /** Dropped, because what it worked on went away (another clip opened): the card goes without a word. */
  dismiss(): void;
}

export function jobCard(options: JobCardOptions): JobCard {
  const start = options.start ?? startTask;
  const dismiss = options.dismiss ?? dismissTask;
  const indeterminate = !!options.indeterminate;
  let title = options.title;
  let fraction = 0;
  let detail: string | undefined;
  let handle: TaskHandle | null = null;
  let over = false;
  // What the card last showed: a report that changes nothing must not republish the progress store.
  let shown = '';

  const show = () => {
    if (!handle) return;
    const percent = indeterminate ? -1 : Math.round(fraction * 100);
    const look = `${title}\n${detail ?? ''}\n${percent}`;
    if (look === shown) return;
    shown = look;
    handle.setStep(0, { name: title, detail, ...(indeterminate ? {} : { progress: fraction }) });
  };
  const openCard = () => {
    if (handle) return;
    handle = start({
      title,
      steps: [{ name: title, status: 'running', detail, ...(indeterminate ? {} : { progress: fraction }) }],
      cancellable: !!options.onCancel,
      indeterminate,
      onCancel: options.onCancel,
    });
    shown = `${title}\n${detail ?? ''}\n${indeterminate ? -1 : Math.round(fraction * 100)}`;
  };
  const delay = options.delayMs ?? 400;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (delay <= 0) openCard();
  else timer = setTimeout(() => { timer = null; if (!over) openCard(); }, delay);
  const end = () => {
    over = true;
    if (timer !== null) { clearTimeout(timer); timer = null; }
  };

  return {
    get open() { return handle !== null; },
    progress(f, d) {
      if (over) return;
      fraction = Math.min(1, Math.max(0, f));
      if (d !== undefined) detail = d;
      show();
    },
    restart(t, d) {
      if (over) return;
      title = t;
      fraction = 0;
      detail = d;
      handle?.setTitle(t);
      show();
    },
    done(d) {
      if (over) return;
      end();
      if (!handle) return;
      handle.setStep(0, { status: 'done', progress: 1, detail: d ?? detail });
      handle.finish();
    },
    cancelled(d) {
      if (over) return;
      end();
      if (!handle) return;
      handle.setStep(0, { status: 'skipped', detail: d ?? 'Cancelled' });
      handle.finish();
    },
    failed(message) {
      if (over) return;
      end();
      openCard();
      // A one-step card shows its step's detail, not its error: the message goes in both.
      handle!.setStep(0, { status: 'failed', error: message, detail: message });
      handle!.finish();
    },
    dismiss() {
      if (over) return;
      end();
      if (!handle) return;
      handle.finish();
      dismiss(handle.id);
    },
  };
}
