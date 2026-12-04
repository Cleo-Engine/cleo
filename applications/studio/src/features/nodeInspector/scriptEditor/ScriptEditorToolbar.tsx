import React, { useState } from 'react'
import type { Node } from 'cleo'
import { Popover, BookIcon, cn, ACTIVE_TINT, JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS } from '@cleo/app-kit/ui'
import { codeEditorPrefsStore, useCodeEditorPrefs, type CodeEditorPrefs } from '@cleo/app-kit/code/codeEditorPrefs'
import { HELPER_CATEGORIES, SCRIPT_HELPERS, type ScriptHelper } from '@cleo/app-kit/code/scriptHelpers'
import { openDocs, type DocTarget } from '@cleo/app-kit/docs/viewer/docsViewerStore'
import {
  AnchorNodeIcon, BracketPairsIcon, ChevronDownIcon, FormatOnSaveIcon, HelpersIcon, MinimapIcon, ParamHintsIcon,
  StickyScrollIcon, WheelZoomIcon,
} from './scriptEditorIcons'

// The strip above the script editor, after the theme: which node the script's references start from ("Used
// by"), the helpers menu, the docs for the name at the caret, and the comfort switches. Icons with tooltips.

const ICON_BTN = 'flex items-center justify-center w-[26px] h-[22px] text-dim hover:text-fg hover:bg-control/50 transition-colors'

const SWITCHES: { key: keyof CodeEditorPrefs; icon: React.ComponentType; title: string }[] = [
  { key: 'stickyScroll', icon: StickyScrollIcon, title: 'Sticky scroll: the class and method you are in stay at the top while their body scrolls' },
  { key: 'bracketColors', icon: BracketPairsIcon, title: 'Bracket pairs: matching brackets share a colour, and a guide joins the pair the caret is in' },
  { key: 'paramHints', icon: ParamHintsIcon, title: "Parameter hints: the parameter's name before a literal argument, instantiate(name: 'Bullet')" },
  { key: 'minimap', icon: MinimapIcon, title: 'Minimap: the whole script in miniature down the right edge' },
  { key: 'wheelZoom', icon: WheelZoomIcon, title: 'Ctrl+wheel zoom: change the font size with the mouse wheel' },
  { key: 'formatOnSave', icon: FormatOnSaveIcon, title: 'Format on save: tidy the indentation and spacing each time the script is saved' },
]

function ComfortSwitches() {
  const prefs = useCodeEditorPrefs()
  return (
    <div className={JOINED_GROUP_CLASS}>
      {SWITCHES.map(({ key, icon: Icon, title }, i) => (
        <button key={key} type='button' title={title} aria-pressed={prefs[key]}
          className={cn(ICON_BTN, i > 0 && JOINED_DIVIDER_CLASS, prefs[key] && ACTIVE_TINT)}
          onClick={() => codeEditorPrefsStore.set({ [key]: !prefs[key] })}>
          <span className='block w-3.5 h-3.5'><Icon /></span>
        </button>
      ))}
    </div>
  )
}

/** Where the caret can take a helper, asked when the menu opens. */
export type CaretWhere = 'method' | 'class' | 'module'

const WHERE_HINT: Record<ScriptHelper['where'], string> = {
  method: 'Goes inside a method: put the caret in one (onStart, onUpdate)',
  class: 'Goes between the members of the class: put the caret on an empty line there',
}

function HelpersMenu(props: { caretWhere: () => Promise<CaretWhere>; onInsert: (h: ScriptHelper) => void }) {
  const [where, setWhere] = useState<CaretWhere | null>(null)
  return (
    <Popover
      title='Helpers: code for what scripts do most, each linked to the docs'
      triggerClassName={cn(ICON_BTN, 'w-auto px-1.5 gap-0.5')}
      trigger={<><span className='block w-3.5 h-3.5'><HelpersIcon /></span><span className='block w-3 h-3'><ChevronDownIcon /></span></>}
      align='right'
      className='w-[340px] max-h-[65vh] overflow-y-auto p-1'
      onOpenChange={open => { if (open) { setWhere(null); void props.caretWhere().then(setWhere) } }}
    >
      {close => HELPER_CATEGORIES.map(cat => {
        const list = SCRIPT_HELPERS.filter(h => h.category === cat)
        if (!list.length) return null
        return (
          <div key={cat} className='py-0.5'>
            <div className='px-2 pt-1 pb-0.5 text-ui-2xs uppercase tracking-wide text-dim'>{cat}</div>
            {list.map(h => {
              const fits = where !== null && h.where === where
              return (
                <div key={h.id} className='flex items-center gap-1 rounded hover:bg-control/50'>
                  <button type='button' disabled={!fits}
                    title={fits ? `Insert at the caret: ${h.snippet.replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\d/g, '')}` : WHERE_HINT[h.where]}
                    className={cn('flex-1 min-w-0 truncate text-left px-2 py-0.5 text-ui-sm', fits ? 'text-fg' : 'text-dim cursor-default')}
                    onClick={() => { props.onInsert(h); close() }}>
                    {h.label}
                  </button>
                  <button type='button' title='Read about it in the docs' className={cn(ICON_BTN, 'w-[22px] h-[20px] shrink-0 rounded')}
                    onClick={() => { openDocs(h.docs as DocTarget); close() }}>
                    <span className='block w-3 h-3'><BookIcon /></span>
                  </button>
                </div>
              )
            })}
          </div>
        )
      })}
    </Popover>
  )
}

/** The node references are written from, and the other nodes that run the script. */
function UsedByChip(props: { users: readonly Node[]; anchor: Node | null; onPin: (id: string) => void }) {
  const { users, anchor } = props
  if (!anchor) {
    return (
      <span className='flex items-center gap-1 px-1.5 h-[22px] rounded-md border border-fg/10 text-ui-xs text-dim'
        title="No node in the Scene panel runs this script, so a node dragged in becomes a field found by name, @find('Name'). Attach the script to a node to get paths from it.">
        <span className='block w-3 h-3'><AnchorNodeIcon /></span>no node
      </span>
    )
  }
  const trigger = (
    <span className='flex items-center gap-1 min-w-0'>
      <span className='block w-3 h-3 shrink-0'><AnchorNodeIcon /></span>
      <span className='truncate max-w-[140px]'>{anchor.name}</span>
      {users.length > 1 && <span className='text-dim tabular-nums'>+{users.length - 1}</span>}
      {users.length > 1 && <span className='block w-3 h-3 shrink-0'><ChevronDownIcon /></span>}
    </span>
  )
  const title = `References are written from ${anchor.name}, the node this script runs on: a node dragged in becomes a field holding the path from it.${users.length > 1 ? ` ${users.length} nodes run it: choose which one, or select one in the Scene panel.` : ''}`
  return (
    <Popover title={title} disabled={users.length < 2} trigger={trigger} align='right'
      triggerClassName='flex items-center px-1.5 h-[22px] rounded-md border border-fg/10 text-ui-xs text-muted hover:text-fg disabled:cursor-default'
      className='w-[260px] max-h-[50vh] overflow-y-auto p-1'>
      {close => users.map(n => (
        <button key={n.id} type='button' onClick={() => { props.onPin(n.id); close() }}
          className={cn('flex w-full items-center gap-2 rounded px-2 py-0.5 text-left text-ui-sm hover:bg-control/50', n === anchor && ACTIVE_TINT)}>
          <span className='truncate'>{n.name}</span>
          <span className='ml-auto truncate text-ui-2xs text-dim'>{n.parent ? `in ${n.parent.name}` : ''}</span>
        </button>
      ))}
    </Popover>
  )
}

export default function ScriptEditorToolbar(props: {
  users: readonly Node[]
  anchor: Node | null
  onPin: (id: string) => void
  caretWhere: () => Promise<CaretWhere>
  onInsertHelper: (h: ScriptHelper) => void
  onDocsAtCaret: () => void
}) {
  return (
    <div className='flex items-center gap-1.5'>
      <UsedByChip users={props.users} anchor={props.anchor} onPin={props.onPin} />
      <div className={JOINED_GROUP_CLASS}>
        <HelpersMenu caretWhere={props.caretWhere} onInsert={props.onInsertHelper} />
        <button type='button' title='Docs for the name at the caret (F1)' className={cn(ICON_BTN, JOINED_DIVIDER_CLASS)} onClick={props.onDocsAtCaret}>
          <span className='block w-3.5 h-3.5'><BookIcon /></span>
        </button>
      </div>
      <ComfortSwitches />
    </div>
  )
}
