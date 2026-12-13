// The strip above every code surface: a note about keys that behave unusually inside a code editor, plus the
// caller's own controls. The theme is not chosen here: every code editor follows Options ▸ Editor ▸ Code editor
// ▸ Theme (codeThemeStore), so one setting governs them all.
import React from 'react';

export default function CodeEditorHeader(props: { title?: string; right?: React.ReactNode }) {
  return (
    <div className='flex items-center gap-2 px-2 py-1 bg-surface-sunken border-b border-border-subtle'>
      {props.title && <span className='text-ui-sm font-semibold text-muted'>{props.title}</span>}
      <span className='text-ui-xs text-dim'>Ctrl+Space for suggestions</span>
      <span className='flex-1' />
      {props.right}
    </div>
  );
}
