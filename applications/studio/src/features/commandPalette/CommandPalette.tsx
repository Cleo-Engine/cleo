import { useEffect, useMemo, useRef, useState } from 'react'
import type { MenuEntry } from '@cleo/app-kit/ui'
import { cn } from '@cleo/app-kit/ui'

// The command palette (Ctrl+Shift+P by default): every menu row, every action on the selection, every node the Add
// catalog makes and the gizmo and view switches, found by typing a few letters of their names. Enter runs the one
// highlighted; the arrow keys move; Esc closes.

export interface PaletteCommand {
  /** Unique within one opening (the path and label). */
  id: string
  label: string
  /** Where it lives, read before the label: "Edit", "Selection", "Add ▸ Lights". */
  path: string
  shortcut?: string
  disabled?: boolean
  /** Why it is off, or what it does. */
  title?: string
  run: () => void
}

/** Menu rows as commands: submenus become path steps, separators go, "More options" opens in place. */
export function commandsFromMenu(path: string, entries: readonly MenuEntry[]): PaletteCommand[] {
  const out: PaletteCommand[] = []
  const walk = (at: string, list: readonly MenuEntry[]) => {
    for (const e of list) {
      if (e.kind === 'separator') continue
      if (e.kind === 'more') { walk(at, e.items); continue }
      const label = typeof e.label === 'string' ? e.label : ''
      if (!label) continue
      if (e.kind === 'submenu') { if (!e.disabled) walk(`${at} ▸ ${label}`, e.items); continue }
      out.push({ id: `${at}/${label}`, label, path: at, shortcut: e.shortcut, disabled: e.disabled, title: e.title, run: e.onSelect })
    }
  }
  walk(path, entries)
  return out
}

/**
 * How well `query` finds `text`: every word of the query must be in it, in any order; earlier and word-start hits
 * score higher. -1 when a word is missing. Case-blind.
 */
export function paletteScore(text: string, query: string): number {
  const hay = text.toLowerCase()
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return 0
  let score = 0
  for (const w of words) {
    const at = hay.indexOf(w)
    if (at < 0) return -1
    const wordStart = at === 0 || /[\s▸›/(-]/.test(hay[at - 1])
    score += (wordStart ? 10 : 2) - Math.min(at, 50) * 0.05
  }
  return score
}

const MAX_SHOWN = 60

export default function CommandPalette({ commands, onClose }: { commands: PaletteCommand[]; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const shown = useMemo(() => {
    const scored = commands
      .map(c => ({ c, s: paletteScore(`${c.path} ${c.label}`, query) + (query ? paletteScore(c.label, query) * 0.5 : 0) }))
      .filter(x => x.s >= 0)
    if (query) scored.sort((a, b) => (Number(!!a.c.disabled) - Number(!!b.c.disabled)) || b.s - a.s)
    return scored.slice(0, MAX_SHOWN).map(x => x.c)
  }, [commands, query])

  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => { setActive(0) }, [query])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const run = (c: PaletteCommand | undefined) => {
    if (!c || c.disabled) return
    onClose()
    // After the palette is gone, so a command that opens a menu or a dialog takes the focus it wants.
    window.setTimeout(() => c.run(), 0)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(shown.length - 1, i + 1)); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)); return }
    if (e.key === 'Enter') { e.preventDefault(); run(shown[active]) }
  }

  return (
    <div className='fixed inset-0 z-[200] flex items-start justify-center bg-black/30 pt-[12vh]' onMouseDown={onClose}>
      <div role='dialog' aria-label='Command palette' onMouseDown={e => e.stopPropagation()} onKeyDown={onKey}
           className='w-[560px] max-w-[92vw] overflow-hidden rounded-lg border border-border-subtle bg-surface-raised text-fg shadow-xl'>
        <input ref={inputRef} value={query} onChange={e => setQuery(e.target.value)} spellCheck={false}
               placeholder='Type a command, an action on the selection, or a node to add'
               className='w-full border-b border-border-subtle bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-muted' />
        <div ref={listRef} role='listbox' className='max-h-[52vh] overflow-y-auto py-1'>
          {shown.length === 0 && <div className='px-3 py-2 text-xs text-muted'>Nothing by that name</div>}
          {shown.map((c, i) => (
            <div key={c.id} data-index={i} role='option' aria-selected={i === active} aria-disabled={c.disabled}
                 title={c.title}
                 onMouseEnter={() => setActive(i)} onClick={() => run(c)}
                 className={cn('flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm',
                   i === active && 'bg-primary/20', c.disabled && 'cursor-default opacity-45')}>
              <span className='shrink-0 text-xs text-muted'>{c.path}</span>
              <span className='min-w-0 flex-1 truncate'>{c.label}</span>
              {c.shortcut && <span className='shrink-0 text-xs tabular-nums text-muted'>{c.shortcut}</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
