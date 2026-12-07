import React from 'react'
import { Button, cn } from '@cleo/app-kit/ui'
import { chordLabel, useKeyBindings, type KeyActionId } from '../features/keymap/studioKeymap'

// A painting mode's tools (Landscape, Tilemap), as a panel's grid of labelled buttons and as a floating toolbar's row of
// icons. Both read one catalog per mode, so a tool shows with the same name, glyph and key in both; the key is the
// keymap's, read live, so a key changed in Options ▸ Studio ▸ Keyboard shows at once.

export interface ToolInfo<T extends string> {
  id: T
  label: string
  /** One line, for the tooltip. Says what a stroke DOES and what the modifiers do. */
  hint: string
  /** The keymap action that selects it, or none. */
  keyAction?: KeyActionId
  icon: () => React.ReactElement
}

/** The key that selects a tool, as a badge shows it, or '' with none. */
export function toolKeyLabel(tool: { keyAction?: KeyActionId }): string {
  return tool.keyAction ? chordLabel(tool.keyAction) : ''
}

/** `Label (key): hint`, the tooltip of a tool's button. */
export function toolTitle(tool: ToolInfo<string>): string {
  const key = toolKeyLabel(tool)
  return `${tool.label}${key ? ` (${key})` : ''}: ${tool.hint}`
}

/** The tools as a grid of labelled buttons, the key in each one's corner; the chosen one tinted. */
export function ToolGrid<T extends string>({ tools, value, onChange, disabled }: {
  tools: readonly ToolInfo<T>[]
  value: T
  onChange: (t: T) => void
  /** Tools that cannot be used now, with why (shown as the tooltip). */
  disabled?: (t: T) => string | null
}) {
  useKeyBindings()
  return (
    <div className='grid grid-cols-4 gap-1'>
      {tools.map(t => {
        const key = toolKeyLabel(t)
        const why = disabled?.(t.id) ?? null
        return (
          <Button key={t.id} title={why ?? toolTitle(t)} active={t.id === value} disabled={!!why} aria-pressed={t.id === value}
            className={cn('relative flex-col gap-0.5 px-1 py-1.5 text-ui-xs font-normal', t.id !== value && 'border-control text-muted hover:text-fg')}
            onClick={() => onChange(t.id)}>
            <span className='w-6 h-6'><t.icon /></span>
            <span className='truncate max-w-full'>{t.label}</span>
            {key && <span className='absolute top-0.5 right-1 text-ui-2xs opacity-60'>{key}</span>}
          </Button>
        )
      })}
    </div>
  )
}

/** The tools as a toolbar's icon buttons (the chosen one tinted). */
export function ToolIcons<T extends string>({ tools, value, onChange }: { tools: readonly ToolInfo<T>[]; value: T; onChange: (t: T) => void }) {
  useKeyBindings()
  return <>
    {tools.map(t => (
      <ToolbarIconButton key={t.id} active={t.id === value} title={toolTitle(t)} onClick={() => onChange(t.id)}><t.icon /></ToolbarIconButton>
    ))}
  </>
}

/** One square icon button of a floating mode toolbar. */
export function ToolbarIconButton({ active, title, onClick, disabled, children }: {
  active: boolean; title: string; onClick: () => void; disabled?: boolean; children: React.ReactNode
}) {
  return (
    <Button title={title} onClick={onClick} size='icon' variant={active ? 'default' : 'ghost'} active={active} disabled={disabled}
      aria-pressed={active} className={cn('w-7 h-7 p-1', !active && 'hover:bg-control-hover')}>
      {children}
    </Button>
  )
}

export const ToolbarDivider = () => <span className='mx-0.5 h-5 w-px bg-fg/15' />

/**
 * The frame of a mode's toolbar floating at the bottom middle of the viewport (Landscape's, Tilemap's): clear of the
 * split view's pane headers and the top-right chrome. Both insets with auto margins centre it at its own width, up to
 * the viewport's, before it wraps. Neither mode shows the view axes, and Tilemap mode lifts the 2D zoom readout over
 * it (ZoomReadout `raised`).
 */
export const FLOATING_TOOLBAR_CLASS = 'absolute bottom-2 inset-x-0 mx-auto z-20 flex flex-wrap items-center justify-center gap-1'
  + ' rounded-md border border-control bg-surface-raised/95 px-1.5 py-1 text-fg shadow-lg select-none w-fit max-w-[calc(100%-1rem)]'
