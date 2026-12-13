import { dismissTask, startTask, type TaskHandle } from '@cleo/app-kit/feedback/progressStore';

// A character import's card in the progress popup, as Studio shows a model import's (studio features/importStages.ts):
// one row per stage, the review a paused "Waiting for you", and nothing covering the app while it runs. The last
// stage, the character on the stage, ends in the Motion workspace (`characterShown`), which loads it after the
// import opens it.

const STEPS = ['Reading the model', 'Waiting for you', 'Making materials', 'Saving to the library', 'Loading on the stage'] as const;
type Step = typeof STEPS[number];

export interface ImportTask {
  /** A stage begins (the ones before it done). */
  begin(step: Step, detail?: string): void;
  /** A stage settled with what it produced. */
  done(step: Step, detail?: string): void;
  /** A stage that does not apply (no materials to make): settled, saying why, so the card still goes by itself. */
  skip(step: Step, why: string): void;
  /** The import stopped: the stage running failed, the rest are skipped. */
  failed(message: string): void;
  /** Cancelled at the review: the rest skipped, the card goes. */
  cancelled(): void;
  /** Hand the last stage to the stage loading `characterId` (see characterShown). */
  awaitStage(characterId: string): void;
}

/** Imports waiting for the stage to show their character, by character id. */
const waiting = new Map<string, ImportTask>();

export function importTask(title: string): ImportTask {
  const handle: TaskHandle = startTask({ title, steps: [...STEPS] });
  const index = (step: Step) => STEPS.indexOf(step);
  let current = -1;
  const settle = (upTo: number) => { for (let i = Math.max(0, current); i < upTo; i++) handle.setStep(i, { status: 'done' }); };
  const finishWith = (status: 'failed' | 'skipped', message?: string) => {
    for (let i = Math.max(0, current); i < STEPS.length; i++) {
      handle.setStep(i, i === current && status === 'failed' ? { status: 'failed', error: message } : { status: 'skipped' });
    }
    handle.finish();
  };
  const task: ImportTask = {
    begin(step, detail) {
      const i = index(step);
      settle(i);
      current = i;
      handle.setStep(i, { status: step === 'Waiting for you' ? 'paused' : 'running', ...(detail ? { detail } : {}) });
    },
    done(step, detail) {
      const i = index(step);
      handle.setStep(i, { status: 'done', ...(detail ? { detail } : {}) });
      if (i === STEPS.length - 1) handle.finish();
    },
    skip(step, why) { handle.setStep(index(step), { status: 'done', detail: why }); },
    failed(message) { finishWith('failed', message); },
    // Nothing went wrong: the card just goes.
    cancelled() { finishWith('skipped'); dismissTask(handle.id); },
    awaitStage(characterId) {
      task.begin('Loading on the stage');
      waiting.set(characterId, task);
    },
  };
  return task;
}

/** The Motion workspace showed `characterId` on its stage (or could not): its import's card, if any, ends. */
export function characterShown(characterId: string, error?: string): void {
  const task = waiting.get(characterId);
  if (!task) return;
  waiting.delete(characterId);
  if (error) task.failed(error);
  else task.done('Loading on the stage');
}
