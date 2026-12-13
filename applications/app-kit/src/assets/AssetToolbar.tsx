import React, { useRef } from 'react';
import { buttonVariants } from '../ui/Button';
import { MenuItem } from '../ui/MenuItem';
import { Popover } from '../ui/Popover';
import { cn } from '../ui/cn';

// The two buttons that open an asset explorer's toolbar, in Studio and in Cleo Creator alike:
// "Add" creates things, the upload button imports files. The explorer sits in a bottom panel, so the
// Add menu opens UPWARD (it flips down only when there is no room above).
//
// Every control on the toolbar row shares one height (22 px, in a 30 px row) and the UI's own text size, as the
// other panels' toolbars do: these classes are that size, for the app's own items too.

/** A labelled button on the toolbar (with `buttonVariants`, size `sm`). */
export const TOOLBAR_BUTTON = 'shrink-0 gap-1 h-[22px] text-ui leading-none whitespace-nowrap';
/** An icon button on the toolbar (a ghost `Button`, size `icon`). */
export const TOOLBAR_ICON = 'shrink-0 w-[24px] h-[22px] p-0';
/** A text field or select on the toolbar. */
export const TOOLBAR_FIELD = 'shrink-0 h-[22px] py-0';

export interface AddMenuItem {
  label: string;
  icon?: React.ReactNode;
  title?: string;
  run: () => void;
}

export const PlusIcon = () => (
  <svg className='w-3 h-3' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2.4' strokeLinecap='round'>
    <path d='M12 5v14M5 12h14' />
  </svg>
);

const ChevronIcon = () => (
  <svg className='w-3 h-3 opacity-80' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2.4' strokeLinecap='round' strokeLinejoin='round'>
    <path d='m6 9 6 6 6-6' />
  </svg>
);

export function AddMenu({ items, title = 'Add a new asset or folder' }: { items: AddMenuItem[]; title?: string }) {
  return (
    <Popover
      side='above'
      title={title}
      rootClassName='shrink-0'
      triggerClassName={cn(buttonVariants({ variant: 'success', size: 'sm' }), TOOLBAR_BUTTON)}
      className='min-w-[180px] max-h-[70vh] overflow-y-auto'
      trigger={<><PlusIcon />Add<ChevronIcon /></>}
    >
      {close => items.map(item => (
        <MenuItem key={item.label}
          className='items-center whitespace-nowrap'
          icon={item.icon}
          title={item.title}
          onClick={() => { close(); item.run(); }}>
          {item.label}
        </MenuItem>
      ))}
    </Popover>
  );
}

export const UploadIcon = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
    <path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' /><path d='M17 8l-5-5-5 5M12 3v12' />
  </svg>
);

export interface ImportButtonProps {
  /** The file input's `accept` list. */
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  /** An import is running: the button is disabled and reads "Importing…". */
  busy?: boolean;
  title?: string;
}

/** "Import": picks files from disk and hands them over. Owns its hidden file input. */
export function ImportButton({ accept, multiple = true, onFiles, busy, title = 'Import files' }: ImportButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type='button' disabled={busy} title={title}
        className={cn(buttonVariants({ variant: 'default', size: 'sm' }), TOOLBAR_BUTTON)}
        onClick={() => input.current?.click()}>
        <UploadIcon className='w-3 h-3' />{busy ? 'Importing…' : 'Import'}
      </button>
      <input ref={input} className='hidden' type='file' multiple={multiple} accept={accept}
        onChange={e => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = ''; // picking the same file twice fires no change event otherwise
          if (files.length) onFiles(files);
        }} />
    </>
  );
}
