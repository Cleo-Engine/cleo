import React, { createContext, useContext } from 'react';
import { cn } from './cn';

// Marks after a property's value, keyed by what the property IS rather than by how a row draws it: Studio's material
// editor puts a lock toggle there for a parent material and a revert mark for a material instance
// (studio features/materials). A row names its keys (`PropertyRow marks`, `MarkedValue`); without a provider nothing
// changes, which is how every other inspector, and Cleo Creator, draw the same rows.

export interface RowMarks {
  /** The control after the value: a lock toggle, a "changed here" revert. Null for none. */
  render(keys: readonly string[]): React.ReactNode;
  /** True when the value cannot be edited here (the parent locks it). */
  disabled(keys: readonly string[]): boolean;
}

export const RowMarksContext = createContext<RowMarks | null>(null);

export function useRowMarks(): RowMarks | null {
  return useContext(RowMarksContext);
}

const keysOf = (marks: string | readonly string[]): readonly string[] => (typeof marks === 'string' ? [marks] : marks);

/**
 * A value with its marks: the value, disabled when the provider says so, and the provider's control after it. Without
 * a provider, or with no keys, just the value.
 */
export function MarkedValue({ marks, children, className }: {
  marks?: string | readonly string[];
  children?: React.ReactNode;
  className?: string;
}) {
  const ctx = useRowMarks();
  if (!ctx || !marks || !keysOf(marks).length) return <>{children}</>;
  const keys = keysOf(marks);
  const off = ctx.disabled(keys);
  return (
    <div className={cn('flex items-center gap-1 min-w-0', className)}>
      <fieldset disabled={off} className={cn('flex-1 min-w-0', off && 'opacity-60')}>{children}</fieldset>
      {ctx.render(keys)}
    </div>
  );
}
