import { useEffect, useMemo, useRef, useState } from 'react'
import type { CustomRenderMode } from 'cleo'
import { ContextMenu, TextInput, cn } from '@cleo/app-kit/ui'
import { CATEGORY_TITLE, addEntries, type AddEntry } from './nodeCatalog'
import type { SgCategory } from './types'

// The Shader Graph's Add menu (Shift+A, or a right-click on the canvas): every node the mode allows, by category,
// with a search box that has the keyboard as soon as the menu opens. Enter adds the first match.

const ORDER: SgCategory[] = ['input', 'parameter', 'math', 'vector', 'color', 'texture', 'converter', 'code']

function AddList({ mode, onPick }: { mode: CustomRenderMode; onPick: (entry: AddEntry) => void }) {
  const [query, setQuery] = useState('')
  const entries = useMemo(() => addEntries(mode), [mode])
  // The menu's panel is hidden until it has been placed, and a hidden field can't take focus (autoFocus fails):
  // focus once it shows.
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { const id = requestAnimationFrame(() => searchRef.current?.focus()); return () => cancelAnimationFrame(id) }, [])
  const q = query.trim().toLowerCase()
  const shown = q ? entries.filter(e => e.title.toLowerCase().includes(q) || CATEGORY_TITLE[e.category].toLowerCase().includes(q)) : entries
  return (
    <div className='w-[240px] max-h-[60vh] flex flex-col'>
      <div className='p-1.5 border-b border-border'>
        <TextInput ref={searchRef} placeholder='Search nodes' value={query} onChange={setQuery}
          onKeyDown={e => { if (e.key === 'Enter' && shown[0]) onPick(shown[0]) }} />
      </div>
      <div className='overflow-y-auto py-1'>
        {ORDER.map(cat => {
          const list = shown.filter(e => e.category === cat)
          if (!list.length) return null
          return (
            <div key={cat}>
              <div className='px-2 pt-1.5 pb-0.5 text-ui-2xs uppercase tracking-wide text-dim'>{CATEGORY_TITLE[cat]}</div>
              {list.map((e, i) => (
                <button key={e.id} type='button'
                  className={cn('w-full text-left px-3 py-0.5 text-ui hover:bg-control-hover', q && e === shown[0] && i === 0 && 'bg-control')}
                  onClick={() => onPick(e)}>{e.title}</button>
              ))}
            </div>
          )
        })}
        {!shown.length && <div className='px-3 py-2 text-ui-xs text-dim'>No node matches.</div>}
      </div>
    </div>
  )
}

export function AddShaderNodeMenu(props: {
  at: { x: number; y: number } | null
  mode: CustomRenderMode
  onPick: (entry: AddEntry) => void
  onClose: () => void
}) {
  return (
    <ContextMenu at={props.at} onClose={props.onClose} label='Add node'>
      {close => <AddList mode={props.mode} onPick={e => { close(); props.onPick(e) }} />}
    </ContextMenu>
  )
}
