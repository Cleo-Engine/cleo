import { useEffect, useMemo, useState } from 'react'
import type { DialogueNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ComboSelect, DocScope, PlayIcon, StopIcon, JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS, cn, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../../EngineContext'
import { useEventBus } from '../../EventBusContext'
import { useAssetDrop } from '../../../utils/useAssetDrop'
import { DIALOGUE_DRAG_MIME } from '../../../utils/dialogueAssets'
import { DialogueIcon } from '../sectionIcons'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'

// The Dialogue node inspector: the dialogue it plays (a `.dialogue` asset, copied onto the node and kept in step when
// the asset is saved), a transport to hear it, and how it plays (declared rows, documented in dialogue.md). While it
// plays, the header shows the line being said.

const PencilGlyph = () => (
  <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' className='h-3.5 w-3.5'>
    <path d='M4 20h4L19 9l-4-4L4 16z' /><path d='M13.5 6.5l4 4' />
  </svg>
)

export default function DialogueNodeEditor(props: { node: DialogueNode }) {
  const { dialogueAssets, linkDialogueAssetToNode, enterDialogueEditor, isPlayMode } = useCleoEngine()
  const eventEmitter = useEventBus()
  useNodeTick(props.node)
  const node = props.node
  const [, force] = useState(0)
  const choices = useMemo(() => dialogueAssets.map(d => ({ value: d.id, label: d.name })), [dialogueAssets])
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); force(v => v + 1) }
  const link = (id: string) => { linkDialogueAssetToNode(node, id || null); changed() }
  const { dragOver, dropProps } = useAssetDrop(DIALOGUE_DRAG_MIME, link, { dropEffect: 'link', stopPropagation: true })

  // Driven here while it is heard outside Play (Studio's scene runs no audio pass); the header reads the line said.
  const [saying, setSaying] = useState('')
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!isPlayMode && node.isPlaying) node.frame(false)
      const line = node.currentLine
      setSaying(line ? line.text : '')
    }, 50)
    return () => window.clearInterval(id)
  }, [isPlayMode, node])
  useEffect(() => () => { if (!isPlayMode) node.stop(false) }, [isPlayMode, node])

  return (
    <DocScope page='studio/dialogue' section='the-dialogue-node'>
      <Collapsable title='Dialogue' doc='studio/dialogue#the-dialogue-node' icon={<DialogueIcon />} iconClassName={ICON_CATEGORY_TEXT.audio} persistKey='dialogueNodeEditor'
        right={saying ? <span className='max-w-[12rem] truncate text-ui-xs text-highlight' title='The line being said'>{saying}</span> : undefined}>
        <div className='w-full p-2 flex flex-col gap-2'>
          <div className={cn('flex items-center gap-1 rounded', dragOver && 'ring-1 ring-highlight')} {...dropProps}>
            <div className='min-w-0 flex-1'>
              <ComboSelect value={node.dialogueId ?? ''} choices={choices} noun='dialogue' allowCustom={false} onChange={link}
                title='The dialogue it plays: a .dialogue asset, copied onto the node (drop one from the Assets panel)' />
            </div>
            <button type='button' className='p-1 text-dim hover:text-fg' title={node.dialogueId ? 'Open the dialogue' : 'Make a new dialogue for it'}
              onClick={() => {
                if (node.dialogueId) { enterDialogueEditor(node.dialogueId); return }
                const made = enterDialogueEditor(undefined, undefined, `${node.name} Dialogue`)
                if (made) { linkDialogueAssetToNode(node, made.id); changed() }
              }}>
              <PencilGlyph />
            </button>
          </div>
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className='px-2 py-1 text-dim hover:text-fg' title='Play it (the first line on; a random one for barks)'
              onClick={() => { if (isPlayMode) node.play(); else node.audition(); force(v => v + 1) }}><span className='block h-3.5 w-3.5'><PlayIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Skip to the next line'
              onClick={() => node.skip()}>»</button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Stop'
              onClick={() => { node.stop(); force(v => v + 1) }}><span className='block h-3.5 w-3.5'><StopIcon /></span></button>
          </div>
          <DeclaredSections node={node} onChange={changed} />
        </div>
      </Collapsable>
    </DocScope>
  )
}
