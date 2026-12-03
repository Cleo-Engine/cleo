import React, { useEffect, useRef } from 'react';
import { cn } from './cn';

// A number field's step arrows: ‹ at the box's left edge takes a step off, › at its right edge adds one. They show while
// the pointer is over the box (or it has the keyboard), over a fade of the box's own colour, so they take none of the
// value's width. Held down, an arrow repeats. The field's own box must carry Tailwind's `group` and be `relative`.
// Under a disabled fieldset (a read-only section) they are not there at all.

export interface StepArrowsProps {
  /** One step down (-1) or up (+1). */
  onStep: (dir: 1 | -1) => void;
  disabled?: boolean;
}

/** Before an arrow held down starts repeating, and then between steps. */
const REPEAT_DELAY_MS = 400;
const REPEAT_EVERY_MS = 60;

function StepArrow({ dir, onStep }: { dir: 1 | -1; onStep: (dir: 1 | -1) => void }) {
  // The latest handler: a held arrow steps from the value as it is now, not the one it was pressed at.
  const step = useRef(onStep);
  step.current = onStep;
  const timers = useRef<{ delay?: number; repeat?: number }>({});
  const stop = () => {
    window.clearTimeout(timers.current.delay);
    window.clearInterval(timers.current.repeat);
    timers.current = {};
  };
  useEffect(() => stop, []);
  return (
    <button
      type='button'
      tabIndex={-1}
      aria-label={dir < 0 ? 'Decrease' : 'Increase'}
      className={cn(
        'absolute inset-y-0 z-[1] flex w-4 items-center justify-center text-muted hover:text-fg',
        'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100',
        'from-control via-control to-transparent [fieldset:disabled_&]:hidden',
        dir < 0 ? 'left-0 rounded-l bg-gradient-to-r' : 'right-0 rounded-r bg-gradient-to-l',
      )}
      // The field keeps the keyboard: a click on an arrow must not blur what is being typed.
      onMouseDown={(e) => {
        e.preventDefault();
        if (e.button !== 0) return;
        stop();
        step.current(dir);
        timers.current.delay = window.setTimeout(() => {
          timers.current.repeat = window.setInterval(() => step.current(dir), REPEAT_EVERY_MS);
        }, REPEAT_DELAY_MS);
      }}
      onMouseUp={stop}
      onMouseLeave={stop}
    >
      <svg viewBox='0 0 24 24' width='9' height='9' fill='none' stroke='currentColor' strokeWidth='3.2' strokeLinecap='round' strokeLinejoin='round' aria-hidden>
        <path d={dir < 0 ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} />
      </svg>
    </button>
  );
}

/** The two arrows, for a number field's `relative group` box. */
export function StepArrows({ onStep, disabled }: StepArrowsProps) {
  if (disabled) return null;
  return (
    <>
      <StepArrow dir={-1} onStep={onStep} />
      <StepArrow dir={1} onStep={onStep} />
    </>
  );
}

export default StepArrows;
