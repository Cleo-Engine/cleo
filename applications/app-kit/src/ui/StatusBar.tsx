import React from 'react';
import { cn } from './cn';

// The bottom bar of Studio and the Creator: a thin strip under everything, always up so the dock above never changes
// size. It says what is going on now and gives a way to it: the work running (the progress cards minimized into it),
// the console's errors and warnings, the notices raised lately, and each app's own items. An item with nothing to say
// renders nothing; the bar never shows an idle "Ready".

/** Its height, in px: the progress popup sits just above it. */
export const STATUS_BAR_HEIGHT = 22;

export interface StatusBarProps {
  /** Items from the left edge. */
  left?: React.ReactNode;
  /** Items against the right edge. */
  right?: React.ReactNode;
  className?: string;
}

export function StatusBar({ left, right, className }: StatusBarProps) {
  return (
    <div role='status' aria-label='Status bar'
      className={cn('relative z-30 shrink-0 w-full h-[22px] flex items-stretch justify-between gap-2 px-1 select-none',
        'bg-surface-sunken border-t border-border-subtle text-ui-xs text-muted', className)}>
      <div className='flex items-stretch gap-0.5 min-w-0 overflow-hidden'>{left}</div>
      <div className='flex items-stretch gap-0.5 min-w-0 shrink-0'>{right}</div>
    </div>
  );
}

/** The look of a bar item: a quiet, full-height control that lights on hover. */
export const STATUS_ITEM_CLASS = 'h-full flex items-center gap-1 px-1.5 rounded-none whitespace-nowrap text-ui-xs text-muted';
/** The look of a clickable one. */
export const STATUS_BUTTON_CLASS = cn(STATUS_ITEM_CLASS, 'hover:text-fg hover:bg-control transition-colors cursor-pointer');

export interface StatusItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** A glyph before the text, sized here (12 px). */
  icon?: React.ReactNode;
}

/** One item of the bar: a button when it has an `onClick`, else plain text. Its `title` says what it is. */
export const StatusItem = React.forwardRef<HTMLButtonElement, StatusItemProps>(function StatusItem(
  { icon, children, className, onClick, title, ...rest }, ref,
) {
  const body = <>
    {icon && <span className='w-3 h-3 shrink-0 flex items-center justify-center'>{icon}</span>}
    {children}
  </>;
  if (!onClick) return <span className={cn(STATUS_ITEM_CLASS, className)} title={title}>{body}</span>;
  return (
    <button ref={ref} type='button' className={cn(STATUS_BUTTON_CLASS, className)} title={title} onClick={onClick} {...rest}>
      {body}
    </button>
  );
});

/** A spinner sized for a bar item. */
export function StatusSpinner({ className }: { className?: string }) {
  return <span className={cn('inline-block w-2.5 h-2.5 rounded-full border-[1.5px] border-primary border-t-transparent animate-spin', className)} />;
}
