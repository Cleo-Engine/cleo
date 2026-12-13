import React from 'react';
import { cn } from './cn';
import { labelClass, valueClass } from './typography';
import { DocHover } from './DocTooltip';
import { useDocEntry } from '../docs/DocScope';
import { reportShadowedHint } from '../docs/docIndex';
import { useDocTargetRef } from '../docs/docTargets';
import { MarkedValue } from './rowMarks';

export interface PropertyTableProps {
  /** Column widths, e.g. `['25%', '75%']` or `[25, 75]`. Defaults to a 40/60 split. */
  columns?: (string | number)[];
  head?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/** The label/value table scaffold shared by the property inspectors. */
export function PropertyTable({ columns = ['40%', '60%'], head, children, className }: PropertyTableProps) {
  return (
    <table className={cn('w-full border-collapse', className)}>
      <colgroup>
        {columns.map((w, i) => (
          <col key={i} span={1} style={{ width: typeof w === 'number' ? `${w}%` : w }} />
        ))}
      </colgroup>
      {head}
      <tbody>{children}</tbody>
    </table>
  );
}

export interface PropertyRowProps {
  label?: React.ReactNode;
  children?: React.ReactNode;
  /** The row ends a group of rows: a little space follows it (no rule, so sections stay free of lines). */
  divider?: boolean;
  className?: string;
  labelClassName?: string;
  valueClassName?: string;
  /**
   * Native tooltip on the label, used only when the docs have no row for it: a label that names a row
   * of its section's docs (features/docs) shows that row's card instead.
   */
  hint?: string;
  /** Docs key for the label when its text is not the term (see resolveDocKey); `false` opts out. */
  doc?: string | false;
  /**
   * What the row sets, for a `RowMarksContext` provider (rowMarks.tsx): its value is drawn with the provider's mark
   * after it, and disabled when the provider says so. Studio's material editor: serialized material keys.
   */
  marks?: string | readonly string[];
}

/** A two-cell inspector row (label + value). Use inside `PropertyTable`. */
export function PropertyRow({
  label,
  children,
  divider = false,
  className,
  labelClassName,
  valueClassName,
  hint,
  doc,
  marks,
}: PropertyRowProps) {
  const entry = useDocEntry(label, doc, 'field');
  if (entry && hint) reportShadowedHint(String(label), hint, `${entry.page}: ${entry.label}`);
  // The whole row answers What's This? / F1, the value cell included.
  const targetRef = useDocTargetRef<HTMLTableRowElement>(entry);
  return (
    <tr ref={targetRef} className={cn(divider && '[&>td]:pb-2', className)}>
      <td className={cn(labelClass, 'py-1 pr-2', labelClassName)}>
        <DocHover entry={entry} fallback={hint} affordance='field'>{label}</DocHover>
      </td>
      <td className={cn(valueClass, 'py-1', valueClassName)}>{marks ? <MarkedValue marks={marks}>{children}</MarkedValue> : children}</td>
    </tr>
  );
}

export default PropertyTable;
